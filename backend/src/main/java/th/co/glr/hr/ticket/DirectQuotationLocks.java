package th.co.glr.hr.ticket;

import org.springframework.http.HttpStatus;
import th.co.glr.hr.common.ApiException;

/** Quotation ↔ deal linking: what a LIVE direct quotation or pricing request on the deal refuses. The deal's own
 * lines are not edited while a direct quotation is live, and no new direct quotation starts beside a live pricing
 * request. The other way round is allowed (request #129): a pricing request may start beside a direct quotation. */
public final class DirectQuotationLocks {

    /** Shown verbatim to the rep (409). Says what to do, not only what is wrong. */
    public static final String REFUSAL_MESSAGE =
        "งานนี้มีใบเสนอราคาที่ยังใช้งานอยู่ — แก้ไขรายการที่ใบเสนอราคา หรือยกเลิกใบเสนอราคาก่อน";

    private DirectQuotationLocks() {}

    public static final String CANCELLED_JOB_MESSAGE =
        "งานนี้ถูกยกเลิกแล้ว จึงสร้าง แก้ไข ส่ง หรืออนุมัติใบเสนอราคาไม่ได้";
    public static final String LOST_JOB_MESSAGE =
        "งานนี้บันทึกว่าเสียงานแล้ว จึงสร้าง แก้ไข ส่ง หรืออนุมัติใบเสนอราคาไม่ได้ — ถ้าลูกค้ากลับมา ให้เปิดงานอีกครั้งก่อน";

    /**
     * 409 when the job is cancelled or lost; paused and completed jobs pass. Locks the job's row and re-reads it, so a
     * cancel running at the same time is either seen here or waits for the caller to commit. Callers run authz FIRST,
     * take any pricing-request and {@code DealQuotationRepository#lockTicket} lock before this, and write nothing to
     * the job's quotations before it (cancel holds this row while it supersedes them).
     */
    public static void requireJobNotClosed(TicketRepository tickets, long ticketId) {
        tickets.lockTicketAgainstClose(ticketId);
        TicketSummaryDto job = tickets.findById(ticketId)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบงานนี้"))
            .summary();
        if (DealLifecycle.CANCELLED.equals(job.lifecycle()) || TicketStatus.CANCELLED.equals(job.status())) {
            throw new ApiException(HttpStatus.CONFLICT, CANCELLED_JOB_MESSAGE);
        }
        if (DealLifecycle.CLOSED_LOST.equals(job.lifecycle())) {
            throw new ApiException(HttpStatus.CONFLICT, LOST_JOB_MESSAGE);
        }
    }

    /** 409 when ticketId has a live DEAL_DIRECT quotation; a no-op otherwise. Callers run their own authz check
     * FIRST, so a caller with no access gets the 403, never this 409. */
    public static void requireNoLiveDirectQuotation(TicketRepository tickets, long ticketId) {
        if (tickets.hasLiveDirectQuotation(ticketId)) {
            throw new ApiException(HttpStatus.CONFLICT, REFUSAL_MESSAGE);
        }
    }

    // ── Slice 2 — the two refusals on CREATING a direct quotation ─────────────────────────────────

    /** Shown verbatim to the rep (409) — word for word the frontend's
     * quotationMeta.LIVE_PRICING_REQUEST_BLOCK_MESSAGE, which disables บันทึกร่าง with it before the rep ever
     * reaches this refusal. */
    public static final String LIVE_PRICING_REQUEST_MESSAGE =
        "งานนี้มีคำขอราคาที่ยังดำเนินการอยู่ — ใช้ใบเสนอราคาจากคำขอราคา หรือยกเลิกคำขอราคาก่อน";

    /** A live pricing request is on its way to the deal's next quotation (owner ruling 2026-09-30): 409 when ticketId has a live pricing request (TicketRepository#hasLivePricingRequest — any
     * status but CANCELLED / SUPERSEDED); a no-op otherwise. */
    public static void requireNoLivePricingRequest(TicketRepository tickets, long ticketId) {
        if (tickets.hasLivePricingRequest(ticketId)) {
            throw new ApiException(HttpStatus.CONFLICT, LIVE_PRICING_REQUEST_MESSAGE);
        }
    }

    /** N6's sentence, with the live quotation's number filled in — word for word the frontend's
     * quotationMeta.liveDirectQuotationBlockMessage. */
    public static String liveDirectQuotationMessage(String number) {
        return "งานนี้มีใบเสนอราคาที่ใช้งานอยู่ (" + number + ") — แก้ไขฉบับนั้น หรือสร้างฉบับแก้ไขแทนการออกเลขใหม่";
    }

    /**
     * N6 (S2-B3): 409 when {@code ticketId} already has a live direct quotation, naming the NEWEST
     * blocking one (the newest live row that fails the exception below; with a single live row that is
     * the row {@link TicketSummaryDto#liveDirectQuotation} serves) in the error body's top-level
     * {@code liveQuotationId} / {@code number} / {@code docStatus}, so the client can offer
     * "แก้ไขฉบับนั้น" / "สร้างฉบับแก้ไข" instead of minting a second base number. A no-op otherwise.
     *
     * <p>Exception: a later party may be quoted once EVERY live direct quotation is APPROVED and addressed to a
     * party strictly earlier on {@link QuotationRecipient#ROUTE} than {@code recipientType}, and no order has been
     * confirmed from a quotation yet. Same "live" definition
     * as {@link #requireNoLiveDirectQuotation}; called ONLY by {@code DealQuotationService#create}.
     */
    /** {@link #requireNoLiveDirectQuotationForCreate} per deal party (V204): only THIS party's live
     * document blocks a new one for it; a sibling bidder's does not. */
    public static void requireNoLiveDirectQuotationForParty(TicketRepository tickets, long ticketId, long partyId) {
        tickets.findLiveDirectQuotationForParty(ticketId, partyId).ifPresent(live -> {
            java.util.Map<String, Object> details = new java.util.LinkedHashMap<>();
            details.put("liveQuotationId", live.id());
            details.put("number", live.number());
            details.put("docStatus", live.docStatus());
            throw new ApiException(HttpStatus.CONFLICT, liveDirectQuotationMessage(live.number()), details);
        });
    }

    public static void requireNoLiveDirectQuotationForCreate(TicketRepository tickets, long ticketId, String recipientType) {
        // Once the order is confirmed from a quotation the route is closed: a later-party draft could never be submitted.
        boolean routeClosed = tickets.hasPromotionFromQuotationEvent(ticketId);
        tickets.findLiveDirectQuotations(ticketId).stream()
            .filter(live -> routeClosed || !(QuotationStatus.APPROVED.equals(live.docStatus())
                && QuotationRecipient.isStrictlyEarlier(live.recipientType(), recipientType)))
            .findFirst()
            .ifPresent(live -> {
                java.util.Map<String, Object> details = new java.util.LinkedHashMap<>();
                details.put("liveQuotationId", live.id());
                details.put("number", live.number());
                details.put("docStatus", live.docStatus());
                throw new ApiException(HttpStatus.CONFLICT, liveDirectQuotationMessage(live.number()), details);
            });
    }
}
