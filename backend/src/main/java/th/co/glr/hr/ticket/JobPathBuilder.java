package th.co.glr.hr.ticket;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import th.co.glr.hr.ticket.JobPathDto.Step;

/** Derives the eighteen steps (board RV1) from {@link JobPathFacts}. Pure: no database, no reader filtering. */
public final class JobPathBuilder {
    private JobPathBuilder() {
    }

    static final String AI_AWAITING = "ออก AI แล้ว รอรับเงิน";

    static final String[] PHASES = {"", "เสนอราคา", "ยืนยันสั่งซื้อ", "มัดจำ", "จัดหาสินค้า", "ขอส่ง / ใบกำกับ", "ส่งมอบ", "รับเงิน / ปิดงาน"};

    private record Def(String key, int phase, String label, String lane, String tab, String blocked) {
    }

    private static final List<Def> DEFS = List.of(
        new Def("open", 1, "เปิดงาน และขอราคา", "sales", "quote", null),
        new Def("factory-price", 1, "ขอราคาโรงงาน", "import", "quote", "รอฝ่ายนำเข้าขอราคาจากโรงงาน"),
        new Def("quotation", 1, "ทำใบเสนอราคา", "sales", "quote", "ยังไม่มีใบเสนอราคาที่อนุมัติ"),
        new Def("po", 2, "ลูกค้ายืนยัน แนบ PO", "sales", "quote", "รอลูกค้ายืนยันสั่งซื้อ"),
        new Def("deposit-notice", 3, "ออกใบแจ้งมัดจำ", "sales", "money", "ยังไม่มีใบแจ้งมัดจำ"),
        new Def("deposit-slip", 3, "แนบสลิปมัดจำ", "sales", "money", "รอสลิปมัดจำจากลูกค้า"),
        new Def("deposit-ai", 3, "ออก AI ใน Express", "sales", "money", "ยังไม่ได้ออก AI ใน Express"),
        new Def("deposit-confirm", 3, "ยืนยันรับมัดจำ", "account", "money", "รอฝ่ายบัญชียืนยันรับมัดจำ"),
        new Def("sourcing", 4, "จัดหาสินค้า / รับเข้าคลัง", "import", "ship", "รอสินค้าเข้าคลัง"),
        new Def("remaining-invoice", 5, "ออกใบแจ้งหนี้ส่วนที่เหลือ", "sales", "money", "ยังไม่มีใบแจ้งหนี้ส่วนที่เหลือ"),
        new Def("round-request", 5, "ขอส่งของเป็นรอบ", "sales", "ship", "ยังไม่ได้ขอส่งของ"),
        new Def("round-check", 5, "ตรวจรอบ ลงวันที่ส่ง", "warehouse", "ship", "รอคลังลงวันที่ส่ง"),
        new Def("tax-invoice", 5, "ออกใบกำกับภาษี", "sales", "ship", "ยังไม่ได้ออกใบกำกับภาษี"),
        new Def("ship", 6, "จัดของ ส่งของ", "warehouse", "ship", "รอคลังจัดของ ส่งของ"),
        new Def("proof", 6, "แนบหลักฐานส่งมอบ", "sales", "ship", "ยังไม่ได้แนบหลักฐานส่งมอบ"),
        new Def("pay-confirm", 7, "ยืนยันรับชำระ", "account", "money", "รอฝ่ายบัญชียืนยันรับชำระ"),
        new Def("pay-express", 7, "ทำใน Express แล้ว", "sales", "money", "ยังไม่ได้ทำใน Express"),
        new Def("close", 7, "ยืนยันพร้อมปิดงาน", "sales", "overview", "รอยืนยันพร้อมปิดงาน"));

    /** Last step (1-based) a stage proves done. Steps after it need their own evidence. */
    private static int floorOf(String stage) {
        return switch (stage == null ? "" : stage) {
            case DealStage.ORDER_RECEIVED -> 4;
            case DealStage.DEPOSIT_RECEIVED, DealStage.PROCUREMENT -> 8;
            case DealStage.DELIVERY_SCHEDULING -> 9;
            case DealStage.DELIVERED -> 14;
            case DealStage.CLOSED_PAID -> 18;
            default -> 1;
        };
    }

    public static List<Step> build(long ticketId, JobPathFacts f) {
        int n = DEFS.size();
        Instant[] at = new Instant[n];
        String[] by = new String[n];
        boolean[] done = new boolean[n];
        boolean[] skip = new boolean[n];
        set(at, by, done, 0, f.createdAt(), f.createdByName(), true);
        set(at, by, done, 1, f.pricingDoneAt(), f.pricingDoneByName(), f.pricingDoneAt() != null);
        set(at, by, done, 2, f.quoteDoneAt(), f.quoteDoneByName(), f.quoteDoneAt() != null);
        set(at, by, done, 3, f.orderConfirmedAt(), f.orderConfirmedByName(), f.orderConfirmedAt() != null);
        set(at, by, done, 4, f.depositNoticeAt(), f.depositNoticeByName(), f.depositNoticeAt() != null);
        set(at, by, done, 5, f.depositSlipAt(), f.depositSlipByName(), f.depositSlipAt() != null);
        set(at, by, done, 6, f.depositExpressAt(), f.depositExpressByName(), f.depositExpressAt() != null);
        set(at, by, done, 7, f.depositReceivedAt(), f.depositReceivedByName(), f.depositReceivedAt() != null);
        set(at, by, done, 8, f.goodsReceivedAt(), f.goodsReceivedByName(), f.goodsReceivedAt() != null);
        set(at, by, done, 9, f.remainingInvoiceAt(), f.remainingInvoiceByName(), f.remainingInvoiceAt() != null);
        set(at, by, done, 10, f.roundRequestedAt(), f.roundRequestedByName(), f.roundRequestedAt() != null);
        set(at, by, done, 11, f.roundCheckedAt(), f.roundCheckedByName(), f.roundCheckedAt() != null);
        set(at, by, done, 12, f.taxInvoiceAt(), f.taxInvoiceByName(), f.taxInvoiceAt() != null);
        set(at, by, done, 13, f.deliveredAt(), f.deliveredByName(), f.deliveredAt() != null);
        set(at, by, done, 14, f.proofAt(), f.proofByName(), f.proofAt() != null);
        set(at, by, done, 15, f.balanceReceivedAt(), f.balanceReceivedByName(), f.balanceReceivedAt() != null);
        set(at, by, done, 16, f.balanceExpressAt(), f.balanceExpressByName(), f.balanceExpressAt() != null);
        set(at, by, done, 17, f.closedAt(), f.closedByName(), f.closedAt() != null);

        // The stage proves the steps before its floor done, even when this job never recorded them (older jobs).
        int floor = floorOf(f.salesStage());
        // Since spec 0024 the stage no longer proves the deposit, so the payment track decides when it says not in.
        boolean depositNotIn = (PaymentTrack.CUSTOMER_CONFIRMED.equals(f.paymentStatus())
            || PaymentTrack.DEPOSIT_NOTICE_ISSUED.equals(f.paymentStatus())) && f.depositReceivedAt() == null;
        for (int i = 0; i < n; i++) {
            if (i < floor && !(depositNotIn && i >= 4 && i <= 7)) {
                done[i] = true;
            }
        }
        boolean bypass = DepositPolicy.bypassesDepositNotice(f.depositPolicy());
        boolean stageSettled = DealStage.ORDER.indexOf(f.salesStage()) >= DealStage.ORDER.indexOf(DealStage.DELIVERY_SCHEDULING);
        boolean noDepositWork = bypass && f.depositNoticeAt() == null && f.depositSlipAt() == null
            && f.depositReceivedAt() == null;
        for (int i = 4; i <= 7; i++) {
            skip[i] = noDepositWork;
        }
        // A price request waiting beside an approved quotation holds nothing up: the customer can order on it (request #129).
        skip[1] = (!f.hasPricingRequest() || f.orderConfirmedAt() == null) && f.pricingDoneAt() == null && f.quoteDoneAt() != null;
        skip[8] = !f.hasImportRequest() && f.goodsReceivedAt() == null && stageSettled;
        for (int i = 0; i < n; i++) {
            if (skip[i]) {
                done[i] = false;
            }
        }

        boolean live = !("CLOSED_LOST".equals(f.lifecycle()) || "CANCELLED".equals(f.lifecycle()));
        int current = -1;
        for (int i = 0; i < n && current < 0; i++) {
            if (!done[i] && !skip[i]) {
                current = i;
            }
        }
        List<Step> out = new ArrayList<>(n);
        for (int i = 0; i < n; i++) {
            Def d = DEFS.get(i);
            String state = skip[i] ? "SKIPPED" : done[i] ? "DONE" : (i == current && live) ? "CURRENT" : "WAITING";
            String blocked = "CURRENT".equals(state) ? blockedText(d, f.lifecycle()) : null;
            // AC-13: a notice with an AI number and no confirmed money says so on its step, done or not.
            // A dead job expects no money, and a held or quiet job keeps its own blocker.
            boolean held = "CURRENT".equals(state) && ("ON_HOLD".equals(f.lifecycle()) || "DORMANT".equals(f.lifecycle()));
            if (live && !held && (("deposit-ai".equals(d.key()) && f.depositAiAwaiting())
                    || ("remaining-invoice".equals(d.key()) && f.remainingAiAwaiting()))) {
                blocked = AI_AWAITING;
            }
            // Past the deposit with no goods source chosen, the next move is the rep's "จัดซื้อสินค้า", not the import team's (request #133).
            boolean pickSource = "sourcing".equals(d.key()) && "CURRENT".equals(state) && !held && f.sourceUndecided()
                && !f.hasImportRequest() && f.goodsReceivedAt() == null;
            if (pickSource) {
                blocked = "ยังไม่ได้เลือกที่มาสินค้า กด \"จัดซื้อสินค้า\"";
            }
            String link = "/tickets/" + ticketId + ("overview".equals(d.tab()) ? "" : "?tab=" + d.tab());
            out.add(new Step(d.key(), i + 1, d.phase(), "เฟส " + d.phase() + " " + PHASES[d.phase()], d.label(), pickSource ? "sales" : d.lane(),
                state, "DONE".equals(state) ? at[i] : null, "DONE".equals(state) ? by[i] : null, blocked, link));
        }
        return out;
    }

    private static String blockedText(Def d, String lifecycle) {
        if ("ON_HOLD".equals(lifecycle)) {
            return "งานพักอยู่";
        }
        if ("DORMANT".equals(lifecycle)) {
            return "งานเงียบ";
        }
        return d.blocked();
    }

    private static void set(Instant[] at, String[] by, boolean[] done, int i, Instant when, String who, boolean d) {
        at[i] = when;
        by[i] = who;
        done[i] = d;
    }
}
