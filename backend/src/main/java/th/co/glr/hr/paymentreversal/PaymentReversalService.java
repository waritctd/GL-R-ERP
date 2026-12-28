package th.co.glr.hr.paymentreversal;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import th.co.glr.hr.audit.AuditService;
import th.co.glr.hr.auth.MoneyRecorder;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.commission.CommissionStatus;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.common.ThaiText;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.ticket.DealLifecycle;
import th.co.glr.hr.notification.DealNoticeText;
import th.co.glr.hr.ticket.DealStage;
import th.co.glr.hr.ticket.DepositPolicy;
import th.co.glr.hr.ticket.PaymentTrack;
import th.co.glr.hr.ticket.TicketEventKind;
import th.co.glr.hr.ticket.TicketRepository;
import th.co.glr.hr.ticket.TicketSummaryDto;

/**
 * Takes a recorded payment back (drawing UP1, owner rulings 2026-12-27). The receipt is kept and marked reversed, the
 * money figures are worked out again, and this is the only thing that moves a payment status back from FULLY_PAID.
 *
 * <p>Who: exactly the money recorders ({@link MoneyRecorder}: account, and tax invoice issuers except ceo and import),
 * on a job inside account's list scope. No approval step. Refused while anything was already worked out from the money.
 */
@Service
public class PaymentReversalService {

    private static final Map<String, String> REASONS = Map.of(
        "RECORDED_WRONG_JOB", "บันทึกผิดงาน", "WRONG_AMOUNT", "ยอดผิด", "MONEY_NOT_RECEIVED", "เงินไม่เข้า",
        "OTHER", "อื่น ๆ");

    private final PaymentReversalRepository reversals;
    private final TicketRepository tickets;
    private final NotificationRepository notifications;
    private final AuditService audit;

    public PaymentReversalService(PaymentReversalRepository reversals, TicketRepository tickets,
                                  NotificationRepository notifications, AuditService audit) {
        this.reversals = reversals;
        this.tickets = tickets;
        this.notifications = notifications;
        this.audit = audit;
    }

    public boolean mayReverse(long ticketId, UserPrincipal actor) {
        return MoneyRecorder.is(actor, tickets::holdsTaxInvoiceGrant) && tickets.isInAccountScope(ticketId);
    }

    @Transactional(readOnly = true)
    public PaymentReversalDtos.ReversalPreview preview(long ticketId, long receiptId, UserPrincipal actor) {
        requireAllowed(ticketId, actor);
        return plan(ticketId, receiptId, summary(ticketId)).preview();
    }

    @Transactional
    public void reverse(long ticketId, long receiptId, String reason, String note, UserPrincipal actor) {
        requireAllowed(ticketId, actor);
        String reasonLabel = reason == null ? null : REASONS.get(reason);
        if (reasonLabel == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ต้องเลือกเหตุผลที่ยกเลิกการรับเงิน");
        }
        String cleanNote = note == null || note.isBlank() ? null : note.strip();
        if (cleanNote != null && cleanNote.length() > 2000) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "หมายเหตุยาวเกิน 2000 ตัวอักษร");
        }
        // Held to the end: a second reversal waits here, then finds the receipt already gone.
        tickets.lockTicketForUpdate(ticketId);
        TicketSummaryDto s = summary(ticketId);
        Plan plan = plan(ticketId, receiptId, s);
        var preview = plan.preview();
        if (!preview.blockers().isEmpty()) {
            var first = preview.blockers().get(0);
            throw new ApiException(HttpStatus.CONFLICT, "ยังยกเลิกไม่ได้: " + first.title() + " · " + first.detail());
        }
        List<Long> ids = plan.group().stream().map(PaymentReversalRepository.Receipt::receiptId).toList();
        for (var receipt : plan.group()) {
            if (receipt.expectedDeltas() != null) {
                tickets.reverseExpectedDeltas(ticketId, receipt.receiptId(), receipt.expectedDeltas());
            } else {
                reversals.reopenExpectedFilledBy(ticketId, receipt.receiptId(), receipt.amount());
            }
        }
        reversals.returnSlips(ids);
        reversals.releaseExpressRows(ids);
        for (var receipt : plan.group()) {
            if (reversals.markReversed(receipt.receiptId(), actor.id(), reason, cleanNote) != 1) {
                throw gone();
            }
        }
        if (preview.paymentStatusBefore() != null
                && !preview.paymentStatusBefore().equals(preview.paymentStatusAfter())
                && tickets.retreatPaymentStatus(ticketId, preview.paymentStatusBefore(), preview.paymentStatusAfter()) != 1) {
            throw new ApiException(HttpStatus.CONFLICT, "สถานะเงินเปลี่ยนไปแล้ว กรุณาโหลดใหม่");
        }
        String stage = s.salesStage();
        // A job stands at ปิดการขาย · ชำระครบ only while it is paid in full, and at รับมัดจำแล้ว only while money is in.
        if (DealStage.CLOSED_PAID.equals(stage) && preview.outstandingAfter().signum() > 0) {
            stage = reversals.stageBefore(ticketId, DealStage.CLOSED_PAID).orElse(DealStage.DELIVERED);
        }
        if (DealStage.DEPOSIT_RECEIVED.equals(stage) && preview.paidAfter().signum() <= 0) {
            stage = reversals.stageBefore(ticketId, DealStage.DEPOSIT_RECEIVED).orElse(DealStage.ORDER_RECEIVED);
        }
        if (!java.util.Objects.equals(stage, s.salesStage())) {
            tickets.updateSalesStage(ticketId, stage);
            tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.STAGE_CHANGED, s.salesStage(), stage,
                "ยกเลิกการรับเงิน");
        }
        String what = kindLabel(preview.kind()) + " " + ThaiText.money(preview.amount()) + " บาท";
        tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.PAYMENT_REVERSED, s.status(), s.status(),
            what + " · " + reasonLabel + (cleanNote == null ? "" : " · " + cleanNote));
        audit.record(actor, "REVERSE_PAYMENT", "payment_receipt", receiptId,
            Map.of("ticketId", ticketId, "receiptIds", ids, "paid", preview.paidBefore(),
                "paymentStatus", String.valueOf(preview.paymentStatusBefore())),
            Map.of("ticketId", ticketId, "paid", preview.paidAfter(),
                "paymentStatus", String.valueOf(preview.paymentStatusAfter()), "reason", reason));
        notifyTeams(s, actor, what, reasonLabel, preview.outstandingAfter());
    }

    private void notifyTeams(TicketSummaryDto s, UserPrincipal actor, String what, String reason, BigDecimal outstanding) {
        String text = actor.name() + " ยกเลิกการรับเงิน " + what + " (" + reason + ")\n"
            + DealNoticeText.dealLabel(s.code(), s.customerName()) + " · ยอดค้างชำระ " + ThaiText.money(outstanding)
            + " บาท\n" + DealNoticeText.FYI;
        notifications.notifyEmployeeAtLink(s.createdById(), TicketEventKind.PAYMENT_REVERSED, text, "/tickets/" + s.id());
        // Accounting is told when someone outside it took the money back.
        if (!"account".equals(actor.role())) {
            notifications.notifyByRoleAtLink("account", TicketEventKind.PAYMENT_REVERSED, text,
                "/finance/deals/" + s.id(), actor.id());
        }
    }

    private record Plan(List<PaymentReversalRepository.Receipt> group, PaymentReversalDtos.ReversalPreview preview) {}

    private Plan plan(long ticketId, long receiptId, TicketSummaryDto s) {
        var group = reversals.group(ticketId, receiptId);
        var chosen = group.stream().filter(r -> r.receiptId() == receiptId).findFirst().orElseThrow(this::gone);
        BigDecimal amount = group.stream().map(PaymentReversalRepository.Receipt::amount)
            .reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal payable = zeroIfNull(tickets.payableAmount(ticketId));
        BigDecimal paid = zeroIfNull(tickets.sumPaid(ticketId));
        BigDecimal after = paid.subtract(amount);
        String status = s.paymentStatus();
        String statusAfter = statusAfter(ticketId, s, payable, after);
        var blockers = blockers(ticketId, s, group, after);
        var preview = new PaymentReversalDtos.ReversalPreview(receiptId, chosen.kind(), amount, paid, after,
            payable.subtract(paid).max(BigDecimal.ZERO), payable.subtract(after).max(BigDecimal.ZERO), status, statusAfter,
            reversals.hasConfirmedSlip(group.stream().map(PaymentReversalRepository.Receipt::receiptId).toList()),
            blockers);
        return new Plan(group, preview);
    }

    /** Only ever backwards: the status never advances because money was taken away. */
    private String statusAfter(long ticketId, TicketSummaryDto s, BigDecimal payable, BigDecimal paid) {
        String status = s.paymentStatus();
        boolean fullyPaid = PaymentTrack.FULLY_PAID.equals(status);
        boolean movedByMoney = fullyPaid || PaymentTrack.DEPOSIT_PAID.equals(status)
            || PaymentTrack.AWAITING_FINAL_PAYMENT.equals(status);
        if (!movedByMoney || payable.signum() > 0 && paid.compareTo(payable) >= 0) {
            return status;
        }
        boolean bypass = DepositPolicy.bypassesDepositNotice(s.depositPolicy());
        if (paid.signum() <= 0) {
            return !bypass && tickets.latestIssuedDepositNotice(ticketId).isPresent()
                ? PaymentTrack.DEPOSIT_NOTICE_ISSUED : PaymentTrack.CUSTOMER_CONFIRMED;
        }
        if (!fullyPaid) {
            return status;
        }
        return bypass || tickets.hasReceivedGoods(ticketId)
            ? PaymentTrack.AWAITING_FINAL_PAYMENT : PaymentTrack.DEPOSIT_PAID;
    }

    /** Everything standing on this money, in the order to deal with it, with who can clear it. */
    private List<PaymentReversalDtos.ReversalBlocker> blockers(long ticketId, TicketSummaryDto s,
                                                       List<PaymentReversalRepository.Receipt> group, BigDecimal after) {
        List<PaymentReversalDtos.ReversalBlocker> out = new ArrayList<>();
        // Money with its own way back is pointed there, and nothing else is worth listing.
        if (group.stream().anyMatch(r -> "TAX_INVOICE".equals(r.source()))) {
            out.add(new PaymentReversalDtos.ReversalBlocker("TAX_INVOICE", "ใบกำกับภาษีของรอบส่งของ",
                "เงินรายการนี้มาจากใบกำกับภาษี ถ้ายังไม่ส่งของ ยกเลิกใบกำกับที่รอบส่งของแทน ถ้าส่งของแล้ว ให้ฝ่ายบัญชีปรับยอด", "/tickets/" + ticketId + "?tab=ship",
                "ดูรอบส่งของ"));
            return out;
        }
        if (group.stream().anyMatch(r -> "PRE_PORTAL".equals(r.source()))) {
            out.add(new PaymentReversalDtos.ReversalBlocker("PRE_PORTAL", "เงินที่รับก่อนใช้ระบบ",
                "บันทึกมาพร้อมการยืนยันคำสั่งซื้อ ต้องเลิกการยืนยันคำสั่งซื้อที่หน้างาน", "/tickets/" + ticketId + "?tab=quote",
                "ดูหน้างาน"));
            return out;
        }
        if (group.stream().anyMatch(r -> "ADJUSTMENT".equals(r.kind()))) {
            out.add(new PaymentReversalDtos.ReversalBlocker("ADJUSTMENT", "รายการคืนเงิน / ปรับยอด",
                "ยกเลิกรายการชนิดนี้ในระบบยังไม่ได้ ให้แจ้งผู้ดูแลระบบ", null, null));
            return out;
        }
        if (!DealLifecycle.ACTIVE.equals(s.lifecycle())) {
            out.add(new PaymentReversalDtos.ReversalBlocker("JOB_NOT_ACTIVE",
                DealLifecycle.COMPLETED.equals(s.lifecycle()) ? "งานปิดแล้ว" : "งานไม่ได้กำลังดำเนินการ",
                DealLifecycle.COMPLETED.equals(s.lifecycle())
                    ? "งานที่ปิดแล้วเปิดกลับในระบบไม่ได้ ให้แจ้งผู้ดูแลระบบ" : "เปิดงานกลับมาก่อนที่หน้างาน",
                "/tickets/" + ticketId, "ดูหน้างาน"));
        }
        if (s.closeConfirmedAt() != null) {
            out.add(new PaymentReversalDtos.ReversalBlocker("CLOSE_CONFIRMED", "การยืนยันปิดงาน",
                "ยืนยันแล้ว · ฝ่ายบัญชีหรือ CEO ถอนการยืนยันก่อน", null, null));
        }
        for (var commission : reversals.liveCommissions(ticketId)) {
            out.add(new PaymentReversalDtos.ReversalBlocker("COMMISSION", "ค่าคอมมิชชัน", switch (commission.status()) {
                case CommissionStatus.APPROVED -> "อนุมัติแล้ว · ผู้จัดการฝ่ายขายหรือ CEO เรียกคืน";
                case CommissionStatus.MANAGER_APPROVED -> "รอ CEO อนุมัติ · CEO ตีกลับก่อน";
                default -> "รออนุมัติ · ผู้จัดการฝ่ายขายตีกลับก่อน";
            }, "/commissions", "ดูรายการ"));
        }
        boolean deposit = group.stream().anyMatch(r -> "DEPOSIT".equals(r.kind()));
        boolean balance = group.stream().anyMatch(r -> "BALANCE".equals(r.kind()));
        if (deposit) {
            reversals.invoiceDeductingDeposit(ticketId).ifPresent(number -> out.add(new PaymentReversalDtos.ReversalBlocker(
                "REMAINING_INVOICE", "ใบแจ้งหนี้ส่วนที่เหลือ " + number,
                "ออกแล้วโดยหักมัดจำก้อนนี้ไว้ ระบบยังยกเลิกใบนี้ไม่ได้ ให้แจ้งผู้ดูแลระบบ",
                "/finance/deals/" + ticketId, "ดูเอกสาร")));
        }
        for (var note : reversals.settledBillingNotes(ticketId, deposit, balance)) {
            out.add(new PaymentReversalDtos.ReversalBlocker("BILLING_NOTE", "ใบวางบิล " + note.docNumber(),
                "ปิดยอดแล้ว ระบบยังเปิดใบวางบิลที่ปิดยอดกลับไม่ได้ ให้แจ้งผู้ดูแลระบบ",
                "/finance/deals/" + ticketId, "ดูเอกสาร"));
        }
        if (after.signum() < 0) {
            out.add(new PaymentReversalDtos.ReversalBlocker("REFUNDED", "มีการคืนเงินบันทึกไว้แล้ว",
                "ยกเลิกแล้วยอดคืนจะมากกว่ายอดรับ ให้แจ้งผู้ดูแลระบบ", null, null));
        }
        return out;
    }

    private void requireAllowed(long ticketId, UserPrincipal actor) {
        if (actor == null || !mayReverse(ticketId, actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
    }

    private TicketSummaryDto summary(long ticketId) {
        return tickets.findSummaryById(ticketId)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบงานนี้"));
    }

    private ApiException gone() {
        return new ApiException(HttpStatus.CONFLICT, "รายการนี้ถูกยกเลิกไปแล้ว กรุณาโหลดใหม่");
    }

    private static String kindLabel(String kind) {
        return "DEPOSIT".equals(kind) ? "รับมัดจำ" : "BALANCE".equals(kind) ? "รับส่วนที่เหลือ" : "ปรับยอด";
    }

    private static BigDecimal zeroIfNull(BigDecimal value) {
        return value == null ? BigDecimal.ZERO : value;
    }
}
