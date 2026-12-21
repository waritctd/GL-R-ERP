package th.co.glr.hr.creditnote;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import th.co.glr.hr.audit.AuditService;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.common.ThaiText;
import th.co.glr.hr.deposit.DepositNoticeService;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.ticket.DealLifecycle;
import th.co.glr.hr.ticket.DealOwnership;
import th.co.glr.hr.ticket.PaymentTrack;
import th.co.glr.hr.ticket.RelatedDocumentType;
import th.co.glr.hr.ticket.TicketEventKind;
import th.co.glr.hr.ticket.TicketRepository;
import th.co.glr.hr.ticket.TicketSummaryDto;

/**
 * Spec 0010: account's credit notes. An ISSUED note lowers the deal's payable ({@code TicketRepository
 * #payableAmountSelect}); nothing here moves the payment status or the stage.
 */
@Service
public class CreditNoteService {
    private static final Set<String> READERS = Set.of("account", "ceo", "sales_manager", "sales");
    private static final Set<String> REASONS = Set.of("SHORT", "DAMAGED", "OTHER");
    private static final Set<String> INVOICE_KINDS = Set.of("REMAINING_INVOICE", "TAX_INVOICE", "OTHER");
    private static final ZoneId BANGKOK = ZoneId.of("Asia/Bangkok");
    private static final BigDecimal MAX_AMOUNT = new BigDecimal("999999999999.99");

    private final CreditNoteRepository notes;
    private final TicketRepository tickets;
    private final NotificationRepository notifications;
    private final AuditService audit;
    private final DepositNoticeService depositNotices;

    public CreditNoteService(CreditNoteRepository notes, TicketRepository tickets,
                             NotificationRepository notifications, AuditService audit,
                             DepositNoticeService depositNotices) {
        this.notes = notes;
        this.tickets = tickets;
        this.notifications = notifications;
        this.audit = audit;
        this.depositNotices = depositNotices;
    }

    public CreditNoteDto.CreditNotePage list(long ticketId, UserPrincipal actor) {
        TicketSummaryDto s = requireReadable(ticketId, actor);
        boolean manage = "account".equals(actor.role()) && !dead(s);
        return new CreditNoteDto.CreditNotePage(notes.findByTicket(ticketId), manage ? notes.invoices(ticketId) : List.of(),
            refundable(ticketId), vatRate(ticketId).movePointRight(2), manage);
    }

    /** The note behind a PDF download, with the same read rule as the list. */
    public CreditNoteDto get(long id, UserPrincipal actor) {
        CreditNoteDto note = require(id);
        requireReadable(note.ticketId(), actor);
        return note;
    }

    @Transactional
    public CreditNoteDto issue(long ticketId, CreditNoteDto.CreditNoteIssueRequest req, UserPrincipal actor) {
        TicketSummaryDto s = lockForManage(ticketId, actor);
        String reasonText = text(req.reasonText(), 500, "ระบุรายละเอียดสาเหตุ");
        String typedNumber = text(req.invoiceNumber(), 60, "ระบุเลขที่ใบแจ้งหนี้หรือใบกำกับ");
        if (req.reasonCode() == null || req.invoiceKind() == null || !REASONS.contains(req.reasonCode())
                || !INVOICE_KINDS.contains(req.invoiceKind())) {
            throw bad("ข้อมูลสาเหตุหรือเอกสารอ้างอิงไม่ถูกต้อง");
        }
        // A typed number that is one of the deal's own invoices counts as that invoice, so its cap applies.
        boolean typed = "OTHER".equals(req.invoiceKind());
        var known = notes.invoices(ticketId).stream()
            .filter(v -> (typed || v.kind().equals(req.invoiceKind())) && v.number().trim().equalsIgnoreCase(typedNumber))
            .findFirst().orElse(null);
        if (known == null && !typed) {
            throw bad("ไม่พบเอกสารอ้างอิงนี้ในงาน");
        }
        String invoiceKind = known == null ? req.invoiceKind() : known.kind();
        String invoiceNumber = known == null ? typedNumber : known.number();
        // A typed (Express) invoice carries its amount only when account knows it.
        BigDecimal invoiceAmount = known != null ? known.amount()
            : req.invoiceAmount() == null ? null : money(req.invoiceAmount(), "ยอดตามใบแจ้งหนี้ต้องมากกว่า 0");
        if (req.lines() == null || req.lines().isEmpty() || req.lines().size() > 50
                || req.lines().stream().anyMatch(java.util.Objects::isNull)) {
            throw bad("ต้องมีรายการลดหนี้ 1 ถึง 50 รายการ");
        }
        List<CreditNoteDto.CreditLine> lines = new ArrayList<>();
        BigDecimal net = BigDecimal.ZERO;
        for (CreditNoteDto.CreditLine line : req.lines()) {
            BigDecimal qty = positive(line.quantity(), "จำนวนต้องมากกว่า 0");
            BigDecimal price = positive(line.unitPrice(), "ราคาต่อหน่วยต้องมากกว่า 0");
            BigDecimal amount = money(qty.multiply(price), "ยอดของรายการต้องมากกว่า 0");
            lines.add(new CreditNoteDto.CreditLine(text(line.description(), 300, "ระบุสินค้าในรายการ"), qty,
                text(line.unit(), 20, "ระบุหน่วย"), price, amount));
            net = net.add(amount);
        }
        BigDecimal vat = net.multiply(vatRate(ticketId)).setScale(2, RoundingMode.HALF_UP);
        BigDecimal total = net.add(vat);
        BigDecimal payable = tickets.payableAmount(ticketId);
        if (total.compareTo(payable) > 0) {
            throw bad("ยอดลดหนี้เกินยอดที่งานต้องชำระ (" + ThaiText.money(payable) + " บาท)");
        }
        if (invoiceAmount != null) {
            BigDecimal credited = notes.findByTicket(ticketId).stream()
                .filter(n -> "ISSUED".equals(n.status()) && n.invoiceNumber().trim().equalsIgnoreCase(invoiceNumber.trim()))
                .map(CreditNoteDto::totalAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
            if (credited.add(total).compareTo(invoiceAmount) > 0) {
                throw bad("ยอดลดหนี้รวมเกินยอดของ " + invoiceNumber + " (" + ThaiText.money(invoiceAmount) + " บาท)");
            }
        }
        String number = notes.nextDocNumber(LocalDate.now(BANGKOK).getYear() + 543);
        long id = notes.insert(ticketId, buyer(s, invoiceKind, invoiceNumber), number, invoiceKind, invoiceNumber, invoiceAmount, req.reasonCode(),
            reasonText, lines, net, vat, total, actor.id());
        audit.record(actor, "CREDIT_NOTE_ISSUED", "credit_note", id, null,
            Map.of("ticketId", ticketId, "docNumber", number, "total", total));
        String message = "ฝ่ายบัญชีออกใบลดหนี้ " + number + " ยอด " + ThaiText.money(total) + " บาท: " + reasonText
            + "\n" + s.code() + " · " + s.customerName();
        Set<Long> to = new LinkedHashSet<>();
        to.add(s.createdById());
        if (s.keyedById() != null) {
            to.add(s.keyedById());
        }
        to.remove(actor.id());
        to.forEach(employeeId -> notifications.notifyEmployeeAtLink(employeeId, TicketEventKind.CREDIT_NOTE_ISSUED,
            message, "/tickets/" + ticketId));
        return require(id);
    }

    @Transactional
    public CreditNoteDto cancel(long id, String reason, UserPrincipal actor) {
        CreditNoteDto peek = require(id);
        TicketSummaryDto s = lockForManage(peek.ticketId(), actor);
        String why = text(reason, 500, "ระบุเหตุผลที่ยกเลิก");
        CreditNoteDto note = require(id);
        if (note.refundedAmount().signum() > 0) {
            throw conflict("ใบนี้บันทึกคืนเงินแล้ว จึงยกเลิกไม่ได้");
        }
        // The payment status never moves back, so a cancel may not leave a FULLY_PAID deal short.
        // From the pre-credit amount: the payable is floored at 0, so adding this note back to it can overstate.
        BigDecimal otherCredits = notes.findByTicket(note.ticketId()).stream()
            .filter(n -> n.id() != id && "ISSUED".equals(n.status()))
            .map(CreditNoteDto::totalAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal after = tickets.payableBeforeCredits(note.ticketId()).subtract(otherCredits).max(BigDecimal.ZERO);
        if (PaymentTrack.FULLY_PAID.equals(s.paymentStatus()) && zero(tickets.sumPaid(note.ticketId())).compareTo(after) < 0) {
            throw conflict("งานนี้ชำระครบแล้ว ยกเลิกใบลดหนี้จะทำให้ยอดรับไม่ครบ");
        }
        if (notes.cancel(id, actor.id(), why) == 0) {
            throw conflict("ใบลดหนี้นี้ถูกยกเลิกแล้ว");
        }
        audit.record(actor, "CREDIT_NOTE_CANCELLED", "credit_note", id, Map.of("status", "ISSUED"),
            Map.of("status", "CANCELLED", "reason", why));
        return require(id);
    }

    /** Money paid back: an ordinary ADJUSTMENT receipt (money out) pointing at the note. */
    @Transactional
    public CreditNoteDto refund(long id, CreditNoteDto.CreditNoteRefundRequest req, UserPrincipal actor) {
        CreditNoteDto peek = require(id);
        TicketSummaryDto s = lockForManage(peek.ticketId(), actor);
        BigDecimal amount = money(req.amount(), "ยอดคืนเงินต้องมากกว่า 0");
        LocalDate today = LocalDate.now(BANGKOK);
        if (req.refundedOn() != null && req.refundedOn().isAfter(today)) {
            throw bad("วันที่คืนเงินต้องไม่เป็นวันในอนาคต");
        }
        String memo = req.note() == null ? "" : req.note().trim();
        if (memo.length() > 300) {
            throw bad("หมายเหตุยาวเกิน 300 ตัวอักษร");
        }
        CreditNoteDto note = require(id);
        if (!"ISSUED".equals(note.status())) {
            throw conflict("ใบลดหนี้นี้ถูกยกเลิกแล้ว");
        }
        BigDecimal limit = refundable(note.ticketId()).min(note.totalAmount().subtract(note.refundedAmount()))
            .max(BigDecimal.ZERO);
        if (amount.compareTo(limit) > 0) {
            throw bad("คืนเงินได้ไม่เกิน " + ThaiText.money(limit) + " บาท");
        }
        Instant at = req.refundedOn() == null || req.refundedOn().equals(today) ? null
            : req.refundedOn().atTime(12, 0).atZone(BANGKOK).toInstant();
        String receiptNote = "คืนเงินตามใบลดหนี้ " + note.docNumber() + (memo.isEmpty() ? "" : ": " + memo);
        long receiptId = tickets.insertPaymentReceipt(note.ticketId(), "ADJUSTMENT", amount, actor.id(), at,
            receiptNote, null, null);
        notes.markRefund(receiptId, id);
        tickets.applyReceiptRecordingDeltas(note.ticketId(), "ADJUSTMENT", amount,
            req.refundedOn() == null ? today : req.refundedOn(), receiptId);
        tickets.addEventWithDocument(note.ticketId(), actor.id(), actor.name(), TicketEventKind.PAYMENT_RECORDED,
            s.status(), s.status(), receiptNote + " " + ThaiText.money(amount) + " บาท",
            RelatedDocumentType.PAYMENT_RECEIPT, receiptId);
        audit.record(actor, "CREDIT_NOTE_REFUNDED", "credit_note", id, null,
            Map.of("receiptId", receiptId, "amount", amount));
        return require(id);
    }

    private BigDecimal refundable(long ticketId) {
        return zero(tickets.sumPaid(ticketId)).subtract(tickets.payableAmount(ticketId)).max(BigDecimal.ZERO);
    }

    /** 7%, or nothing when the quotation the deal's total comes from carries no VAT (English). */
    private BigDecimal vatRate(long ticketId) {
        return tickets.payableIsVatFree(ticketId) ? BigDecimal.ZERO : new BigDecimal("0.07");
    }

    private TicketSummaryDto requireReadable(long ticketId, UserPrincipal actor) {
        if (actor == null || !READERS.contains(actor.role())) {
            throw forbidden();
        }
        TicketSummaryDto s = tickets.findSummaryById(ticketId)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบงานนี้"));
        if ("account".equals(actor.role()) && !tickets.isInAccountScope(ticketId)) {
            throw forbidden();
        }
        // Sales Support reads every job's sales documents (spec 0015); writing stays account only.
        if ("sales".equals(actor.role()) && !DealOwnership.isOwnerOrKeyer(s, actor.id())
                && !tickets.holdsAllSalesDocumentsGrant(actor)) {
            throw forbidden();
        }
        return s;
    }

    private TicketSummaryDto requireManage(long ticketId, UserPrincipal actor) {
        if (actor == null || !"account".equals(actor.role())) {
            throw forbidden();
        }
        TicketSummaryDto s = requireReadable(ticketId, actor);
        if (dead(s)) {
            throw conflict("งานนี้ปิดไม่สำเร็จหรือยกเลิกแล้ว");
        }
        return s;
    }

    /** Authorises, locks the deal row, then reads it again: nothing decided on a pre-lock read. */
    private TicketSummaryDto lockForManage(long ticketId, UserPrincipal actor) {
        requireManage(ticketId, actor);
        tickets.lockTicketForUpdate(ticketId);
        return requireManage(ticketId, actor);
    }

    /** The customer the named invoice was issued to (owner rule #65); null for a typed invoice: the deal's customer. */
    private CreditNoteRepository.Customer buyer(TicketSummaryDto s, String kind, String invoiceNumber) {
        if ("REMAINING_INVOICE".equals(kind)) {
            return notes.remainingInvoiceCustomer(s.id(), invoiceNumber);
        }
        if (!"TAX_INVOICE".equals(kind)) {
            return null;
        }
        var frozen = notes.roundFrozenCustomer(s.id(), invoiceNumber).orElse(null);
        if (frozen != null) {
            return new CreditNoteRepository.Customer(frozen.name(), frozen.taxId(),
                th.co.glr.hr.customer.CustomerPrintRule.addressWithBranch(frozen.address(), frozen.branch(), frozen.taxId()));
        }
        String quotationNumber = notes.roundQuotationNumber(s.id(), invoiceNumber);
        var buyer = depositNotices.quotationBuyer(s, quotationNumber);
        return buyer.fromDeal() ? null : new CreditNoteRepository.Customer(buyer.name(), buyer.taxId(), buyer.address());
    }

    private static boolean dead(TicketSummaryDto s) {
        return "cancelled".equals(s.status()) || DealLifecycle.CANCELLED.equals(s.lifecycle())
            || DealLifecycle.CLOSED_LOST.equals(s.lifecycle());
    }

    private CreditNoteDto require(long id) {
        return notes.find(id).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบใบลดหนี้"));
    }

    private static String text(String value, int max, String message) {
        String v = value == null ? "" : value.trim();
        if (v.isEmpty() || v.length() > max) {
            throw bad(message + " (ไม่เกิน " + max + " ตัวอักษร)");
        }
        return v;
    }

    private static BigDecimal money(BigDecimal value, String message) {
        return positive(value == null ? null : value.setScale(2, RoundingMode.HALF_UP), message);
    }

    private static BigDecimal positive(BigDecimal v, String message) {
        if (v == null || v.signum() <= 0 || v.compareTo(MAX_AMOUNT) > 0) {
            throw bad(message);
        }
        return v;
    }

    private static BigDecimal zero(BigDecimal value) {
        return value == null ? BigDecimal.ZERO : value;
    }

    private static ApiException bad(String message) {
        return new ApiException(HttpStatus.BAD_REQUEST, message);
    }

    private static ApiException conflict(String message) {
        return new ApiException(HttpStatus.CONFLICT, message);
    }

    private static ApiException forbidden() {
        return new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
    }
}
