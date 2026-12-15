package th.co.glr.hr.dealquotation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.dealquotation.DealQuotationDtos.DealQuotationDto;
import th.co.glr.hr.dealquotation.DealQuotationDtos.PromoteToDealResultDto;
import th.co.glr.hr.dealquotation.DealQuotationRequests.ApproveRequest;
import th.co.glr.hr.deposit.DepositNoticeDraftRequest;
import th.co.glr.hr.ticket.DealStage;
import th.co.glr.hr.ticket.QuotationStatus;
import th.co.glr.hr.ticket.TicketEventKind;
import th.co.glr.hr.ticket.TicketResponses;
import th.co.glr.hr.ticket.TicketStatus;
import th.co.glr.hr.ticket.TicketSummaryDto;

/**
 * Quotation ↔ deal linking — real-DB,
 * real-service proof for "ยืนยันคำสั่งซื้อ" on a direct quotation
 * ({@link DealQuotationService#confirmOrderFromDirectQuotation}, {@code POST
 * /api/deal-quotations/{id}/confirm-order}; {@code …/promote-to-deal} is kept as an alias for one
 * release). A quotation-first deal is NOT hidden from the pipeline.
 *
 * <p>Pinned here: the owner-only authz, the 409 preconditions, replay idempotence, the zero-deposit
 * no-deposit path, cancelling the deal's other open quotations, and revision/clone refusal after
 * confirmation. Every service is the production class, hand-wired against real Postgres (no Mockito).
 *
 * <p>Authz cases are written wrong-way-round per CLAUDE.md: every refusal asserts that NOTHING was
 * written (still {@code draft}, still at the lead stage, no items, no event).
 */
class DealQuotationConfirmOrderIntegrationTest extends DirectQuotationDealTestBase {
    @Test
    void replay_isIdempotent_returnsTheDeal_andWritesNothingMore() {
        long ghost = quotationOnlyTicket(salesActor);
        DealQuotationDto approved = approvedDirectQuotation(ghost, salesActor);
        confirmer.confirmOrderFromDirectQuotation(approved.id(), salesActor);
        int eventsBefore = eventCount(ghost);
        int itemsBefore = itemCount(ghost);

        PromoteToDealResultDto replay = confirmer.confirmOrderFromDirectQuotation(approved.id(), salesActor);

        assertThat(replay.ticketId()).isEqualTo(ghost);
        assertThat(replay.ticket().status()).isEqualTo(TicketStatus.QUOTATION_ISSUED);
        assertThat(eventCount(ghost)).isEqualTo(eventsBefore);
        assertThat(itemCount(ghost)).isEqualTo(itemsBefore);
    }

    /** A ไม่รับมัดจำ (0%) direct quotation confirms onto the no-deposit
     * payment path, so final payment is not blocked by a deposit that will never exist. */
    @Test
    void zeroDepositDirectQuotation_confirmsOntoTheNoDepositPath_andFinalPaymentIsNoLongerBlocked() {
        long deal = pipelineTicket(salesActor);
        DealQuotationDto created = quotationService.create(deal, zeroDepositDirectDraft(), salesActor);
        DealQuotationDto submitted = quotationService.submit(created.id(), salesActor);
        DealQuotationDto approved = quotationService.approve(submitted.id(), new ApproveRequest(null), salesManagerActor);
        assertThat(approved.depositPercent()).isZero();

        confirmer.confirmOrderFromDirectQuotation(approved.id(), salesActor);

        TicketSummaryDto after = summary(deal);
        assertThat(after.depositPolicy()).isEqualTo("NOT_REQUIRED");
        assertThat(after.depositPolicyReason()).contains(approved.number()).contains("ไม่รับมัดจำ");
        assertThat(eventCount(deal, TicketEventKind.POLICY_CHANGED)).isEqualTo(1);
        assertThat(after.paymentStatus()).isEqualTo("CUSTOMER_CONFIRMED");
        // A notice is still a document the rep may draft on a no-deposit deal.
        var draft = depositNoticeService.createDraft(deal,
            new DepositNoticeDraftRequest(null, null, null, null, null, null, null, null), salesActor);
        assertThat(draft.status()).isEqualTo("DRAFT");
        // ...but a 0 baht notice still cannot be issued.
        assertConflict(() -> depositNoticeService.issue(draft.id(), salesActor), "เปอร์เซ็นต์มัดจำ 0%");
        assertThat(ticketService.actions(deal, salesActor).availableActions())
            .extracting(TicketResponses.TicketActionDto::action).contains("ISSUE_DEPOSIT_NOTICE");
        // The 0% walk never touches DEPOSIT_RECEIVED: check BEFORE the stage bump below (stage still
        // ORDER_RECEIVED, no events), so these assertions are not vacuous.
        assertThat(summary(deal).salesStage()).isNotEqualTo(DealStage.DEPOSIT_RECEIVED);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sales.ticket_event WHERE ticket_id = :id"
            + " AND (to_status = 'DEPOSIT_RECEIVED' OR from_status = 'DEPOSIT_RECEIVED')",
            Map.of("id", deal), Integer.class)).isZero();
        // canConfirmFinalPaymentNow refuses a REQUIRED deal at CUSTOMER_CONFIRMED.
        // Owner ruling 2026-11-07: final payment opens at DELIVERY_SCHEDULING.
        tickets.updateSalesStage(deal, DealStage.DELIVERY_SCHEDULING);
        assertThat(ticketService.confirmFinalPayment(deal, accountActor).summary().paymentStatus())
            .isEqualTo("FULLY_PAID");
    }

    /**
     * Once the order is confirmed from a direct quotation, THAT quotation can no longer
     * be revised (a revision's approval would supersede the agreed order and move the payable).
     */
    @Test
    void confirmedDirectQuotation_cannotBeRevised_409_andNoRowIsWritten() {
        long deal = pipelineTicket(salesActor);
        DealQuotationDto fifty = approvedDirectQuotation(deal, salesActor);
        confirmer.confirmOrderFromDirectQuotation(fifty.id(), salesActor);
        int rowsBefore = quotationRows(deal);

        assertConflict(() -> quotationService.createRevision(fifty.id(), salesActor), "ยืนยันคำสั่งซื้อแล้ว");

        assertThat(quotationRows(deal)).isEqualTo(rowsBefore);
        assertThat(quotationService.get(fifty.id(), salesActor).docStatus()).isEqualTo(QuotationStatus.APPROVED);
    }

    @Test
    void afterConfirm_aCloneOrRevisionDraftOpenedBeforeConfirm_cannotBeSubmitted() {
        long deal = pipelineTicket(salesActor);
        DealQuotationDto v1 = approvedDirectQuotation(deal, salesActor);
        DealQuotationDto clone = quotationService.createReorder(v1.id(), salesActor);
        DealQuotationDto revisionDraft = quotationService.createRevision(v1.id(), salesActor);
        confirmer.confirmOrderFromDirectQuotation(v1.id(), salesActor);

        assertConflict(() -> quotationService.submit(clone.id(), salesActor), "ยืนยันคำสั่งซื้อจากใบเสนอราคาอื่นแล้ว");
        assertConflict(() -> quotationService.submit(revisionDraft.id(), salesActor), "ยืนยันคำสั่งซื้อจากใบเสนอราคาอื่นแล้ว");

        assertStillTheAgreedOrder(deal, v1);
    }

    private void assertStillTheAgreedOrder(long deal, DealQuotationDto v1) {
        assertThat(quotationService.get(v1.id(), salesActor).docStatus()).isEqualTo(QuotationStatus.APPROVED);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sales.quotation WHERE ticket_id = :id AND doc_status = 'APPROVED'",
            Map.of("id", deal), Integer.class)).isEqualTo(1);
        assertThat(summary(deal).depositPolicy()).isEqualTo("REQUIRED");
    }

    /** Confirming the order must not strand the deal's other open direct quotations. */
    @Test
    void confirmOrder_cancelsTheDealsOtherOpenDirectQuotations_andLeavesTheConfirmedOneAlone() {
        long deal = pipelineTicket(salesActor);
        DealQuotationDto v1 = approvedDirectQuotation(deal, salesActor);
        DealQuotationDto clone = quotationService.createReorder(v1.id(), salesActor);          // DRAFT clone
        DealQuotationDto pending = quotationService.createRevision(v1.id(), salesActor);        // revision ...
        quotationService.update(pending.id(), zeroDepositDirectDraft(), salesActor);
        quotationService.submit(pending.id(), salesActor);                                      // ... PENDING_APPROVAL
        assertThat(quotationService.get(pending.id(), salesActor).docStatus()).isEqualTo(QuotationStatus.PENDING_APPROVAL);

        confirmer.confirmOrderFromDirectQuotation(v1.id(), salesActor);

        assertThat(quotationService.get(v1.id(), salesActor).docStatus()).isEqualTo(QuotationStatus.APPROVED);
        assertThat(quotationService.get(clone.id(), salesActor).docStatus()).isEqualTo(QuotationStatus.CANCELLED);
        assertThat(quotationService.get(pending.id(), salesActor).docStatus()).isEqualTo(QuotationStatus.CANCELLED);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sales.ticket_event WHERE ticket_id = :id AND kind = :k",
            Map.of("id", deal, "k", TicketEventKind.CANCELLED), Integer.class)).isEqualTo(2);
        // Only the quotation that was WAITING on approval had told the SM and CEO "รออนุมัติ", so only that
        // cancellation un-tells them (FYI); the DRAFT clone never reached them. Link = the cancelled document.
        TicketSummaryDto d = summary(deal);
        String message = salesActor.name() + " ยกเลิกใบเสนอราคา " + pending.number()
            + " ที่รออนุมัติ เพราะยืนยันคำสั่งซื้อจากใบเสนอราคา " + v1.number() + " แล้ว\nงาน " + d.code() + " · ลูกค้า "
            + d.customerName() + "\nแจ้งเพื่อทราบ ไม่ต้องอนุมัติแล้ว";
        String title = "ใบเสนอราคาถูกยกเลิก — ไม่ต้องอนุมัติแล้ว";
        mailer.assertNoticeFor(salesManagerActor.id(), "DEAL_QUOTATION_CANCELLED", title, message, "/quotations/" + pending.id());
        mailer.assertNoticeFor(ceoActor.id(), "DEAL_QUOTATION_CANCELLED", title, message, "/quotations/" + pending.id());
        mailer.assertBellRecipients("DEAL_QUOTATION_CANCELLED", salesManagerActor.id(), ceoActor.id());
    }

    // Automatic confirm for the steps that need lines (spec 0024, AC-5) and the catch-up of money paid earlier (AC-14).

    @Test
    void autoConfirm_oneApprovedDirectQuotation_confirmsTheOrder_forTheActingUser() {
        long deal = pipelineTicket(salesActor);
        approvedDirectQuotation(deal, salesActor);
        var auto = new th.co.glr.hr.deliveryrequest.OrderAutoConfirm(tickets, confirmer, ticketService);
        assertThat(auto.awaitsConfirm(deal)).isTrue();

        auto.ensureOrderConfirmed(deal, salesActor);

        assertThat(auto.awaitsConfirm(deal)).isFalse();
        assertThat(summary(deal).paymentStatus()).isEqualTo("CUSTOMER_CONFIRMED");
        assertThat(itemCount(deal)).isPositive();
        assertThat(jdbc.queryForObject("SELECT actor_id FROM sales.ticket_event WHERE ticket_id = :id AND kind = :k",
            Map.of("id", deal, "k", TicketEventKind.CUSTOMER_CONFIRMED), Long.class)).isEqualTo(salesActor.id());
    }

    /** The UI sends the stand-in quotation line ids it saw before the confirm; the step maps them to the new lines. */
    @Test
    void autoConfirm_procurementSourceWithQuotationLineIds_succeedsThroughTheController() throws Exception {
        long deal = pipelineTicket(salesActor);
        DealQuotationDto approved = approvedDirectQuotation(deal, salesActor);
        java.util.List<Long> quotationLineIds = jdbc.queryForList(
            "SELECT quotation_item_id FROM sales.quotation_item WHERE quotation_id = :q AND line_type IS DISTINCT FROM 'ADJUSTMENT' AND qty > 0 ORDER BY seq",
            Map.of("q", approved.id()), Long.class);
        assertThat(quotationLineIds).isNotEmpty();
        var controller = new th.co.glr.hr.ticket.TicketController(ticketService, new th.co.glr.hr.auth.SessionContext());
        controller.wireOrderAutoConfirm(new th.co.glr.hr.deliveryrequest.OrderAutoConfirm(tickets, confirmer, ticketService));
        var mvc = org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup(controller)
            .setControllerAdvice(new th.co.glr.hr.common.ApiExceptionHandler()).build();
        var session = new org.springframework.mock.web.MockHttpSession();
        session.setAttribute(th.co.glr.hr.auth.SessionContext.SESSION_USER_KEY, salesActor);
        String lines = quotationLineIds.stream().map(id -> "{\"itemId\":" + id + ",\"fromStock\":false}")
            .collect(java.util.stream.Collectors.joining(","));

        var response = mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                .post("/api/tickets/" + deal + "/procurement-source").session(session)
                .contentType("application/json").content("{\"lines\":[" + lines + "]}"))
            .andReturn().getResponse();

        assertThat(response.getStatus()).as(response.getContentAsString()).isEqualTo(200);
        assertThat(summary(deal).paymentStatus()).isEqualTo("CUSTOMER_CONFIRMED");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sales.ticket_item WHERE ticket_id = :t AND NOT sourced_from_stock",
            Map.of("t", deal), Integer.class)).isEqualTo(itemCount(deal));
    }

    @Test
    void autoConfirm_twoApprovedQuotations_refusesWithTheMessage_andWritesNothing() {
        long deal = pipelineTicket(salesActor);
        DealQuotationDto first = approvedDirectQuotation(deal, salesActor);
        jdbc.update("UPDATE sales.quotation SET doc_status = 'APPROVED' WHERE quotation_id = :id",
            Map.of("id", quotationService.createReorder(first.id(), salesActor).id()));
        int events = eventCount(deal);
        assertThat(new th.co.glr.hr.deliveryrequest.OrderAutoConfirm(tickets, confirmer, ticketService).awaitsConfirm(deal)).isTrue();

        assertConflict(() -> new th.co.glr.hr.deliveryrequest.OrderAutoConfirm(tickets, confirmer, ticketService)
            .ensureOrderConfirmed(deal, salesActor), "ยืนยันคำสั่งซื้อที่หน้ารายละเอียดงานก่อน (เลือกใบเสนอราคาที่ลูกค้าสั่งซื้อ)");

        assertThat(summary(deal).paymentStatus()).isNull();
        assertThat(itemCount(deal)).isZero();
        assertThat(eventCount(deal)).isEqualTo(events);
    }

    @Test
    void autoConfirm_onAConfirmedDeal_leavesItsLinesAlone() {
        long deal = pipelineTicket(salesActor);
        DealQuotationDto approved = approvedDirectQuotation(deal, salesActor);
        confirmer.confirmOrderFromDirectQuotation(approved.id(), salesActor);
        int events = eventCount(deal);
        int items = itemCount(deal);

        new th.co.glr.hr.deliveryrequest.OrderAutoConfirm(tickets, confirmer, ticketService).ensureOrderConfirmed(deal, salesActor);

        assertThat(eventCount(deal)).isEqualTo(events);
        assertThat(itemCount(deal)).isEqualTo(items);
    }

    @Test
    void paymentRecordedBeforeTheOrderIsConfirmed_endsFullyPaidOnConfirmation() {
        long deal = pipelineTicket(salesActor);
        DealQuotationDto approved = approvedDirectQuotation(deal, salesActor);
        tickets.updateSalesStage(deal, DealStage.ORDER_RECEIVED); // account sees the deal from here
        ticketService.recordPayment(deal, new th.co.glr.hr.ticket.RecordPaymentRequest("BALANCE", approved.grandTotal(),
            null, "รับเงินก่อนยืนยันคำสั่งซื้อ", null, null, true), accountActor);
        assertThat(summary(deal).paymentStatus()).isNull();

        confirmer.confirmOrderFromDirectQuotation(approved.id(), salesActor);

        assertThat(summary(deal).paymentStatus()).isEqualTo("FULLY_PAID");

        // The automatic confirm (caller-authorized) catches up the same way.
        long auto = pipelineTicket(salesActor);
        DealQuotationDto autoQuotation = approvedDirectQuotation(auto, salesActor);
        tickets.updateSalesStage(auto, DealStage.ORDER_RECEIVED);
        ticketService.recordPayment(auto, new th.co.glr.hr.ticket.RecordPaymentRequest("BALANCE", autoQuotation.grandTotal(),
            null, "รับเงินก่อนยืนยันคำสั่งซื้อ", null, null, true), accountActor);
        new th.co.glr.hr.deliveryrequest.OrderAutoConfirm(tickets, confirmer, ticketService).ensureOrderConfirmed(auto, salesActor);
        assertThat(summary(auto).paymentStatus()).isEqualTo("FULLY_PAID");
    }

    private int quotationRows(long ticketId) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM sales.quotation WHERE ticket_id = :id",
            Map.of("id", ticketId), Integer.class);
    }

    // Authz — WRONG-WAY-ROUND. Each refusal asserts nothing was written.

    @Test
    void nonOwningSales_isRefused_403_andNothingIsWritten() {
        long ghost = quotationOnlyTicket(salesActor);
        DealQuotationDto approved = approvedDirectQuotation(ghost, salesActor);
        assertForbidden(() -> confirmer.confirmOrderFromDirectQuotation(approved.id(), otherSalesActor));
        assertNothingPromoted(ghost);
    }

    @Test
    void importRole_isRefused_403_andNothingIsWritten() {
        long ghost = quotationOnlyTicket(salesActor);
        DealQuotationDto approved = approvedDirectQuotation(ghost, salesActor);
        assertForbidden(() -> confirmer.confirmOrderFromDirectQuotation(approved.id(), importActor));
        assertNothingPromoted(ghost);
    }

    /** ceo APPROVES direct quotations but does not write them — promotion is the writer's action. */
    @Test
    void ceoRole_isRefused_403_andNothingIsWritten() {
        long ghost = quotationOnlyTicket(salesActor);
        DealQuotationDto approved = approvedDirectQuotation(ghost, salesActor);
        assertForbidden(() -> confirmer.confirmOrderFromDirectQuotation(approved.id(), ceoActor));
        assertNothingPromoted(ghost);
    }

    @Test
    void accountRole_isRefused_403_andNothingIsWritten() {
        long ghost = quotationOnlyTicket(salesActor);
        DealQuotationDto approved = approvedDirectQuotation(ghost, salesActor);
        assertForbidden(() -> confirmer.confirmOrderFromDirectQuotation(approved.id(), accountActor));
        assertNothingPromoted(ghost);
    }

    // Preconditions — 409, nothing written.

    @Test
    void draftDirectQuotation_isRefused_409() {
        long ghost = quotationOnlyTicket(salesActor);
        DealQuotationDto draft = quotationService.create(ghost, directDraft(), salesActor);
        assertConflict(() -> confirmer.confirmOrderFromDirectQuotation(draft.id(), salesActor), "อนุมัติแล้ว");
        assertNothingPromoted(ghost);
    }

    @Test
    void pendingApprovalDirectQuotation_isRefused_409() {
        long ghost = quotationOnlyTicket(salesActor);
        DealQuotationDto pending = quotationService.submit(
            quotationService.create(ghost, directDraft(), salesActor).id(), salesActor);
        assertThat(pending.docStatus()).isEqualTo(QuotationStatus.PENDING_APPROVAL);
        assertConflict(() -> confirmer.confirmOrderFromDirectQuotation(pending.id(), salesActor), "อนุมัติแล้ว");
        assertNothingPromoted(ghost);
    }

    /** R10 / separation: a PRICING_REQUEST-origin quotation is never promoted by this route — it has its own
     * confirmOrder. Its row is produced here by re-tagging an approved direct one (the origin column is the only
     * thing the guard reads), linked to a real pricing_request row. */
    @Test
    void pricingRequestOriginQuotation_isRefused_409() {
        long ghost = quotationOnlyTicket(salesActor);
        DealQuotationDto approved = approvedDirectQuotation(ghost, salesActor);
        long pricingRequestId = insertPricingRequest(ghost, salesActor.id());
        jdbc.update("""
            UPDATE sales.quotation SET origin = 'PRICING_REQUEST', pricing_request_id = :pr
             WHERE quotation_id = :id
            """, Map.of("pr", pricingRequestId, "id", approved.id()));
        assertConflict(() -> confirmer.confirmOrderFromDirectQuotation(approved.id(), salesActor), "ไม่ผ่านคำขอราคา");
        assertNothingPromoted(ghost);
    }

    // Helpers

    /**
     * Every refusal above asserts through here: the promotion wrote NOTHING.
     *
     * <p><b>The stage assertion is QUOTE_OWNER, not LEAD_APPROACH</b>
     * ({@code .design/quote-stage-gates} D-2). {@code isEqualTo(LEAD_APPROACH)} would conflate two
     * different claims: "the promotion did not happen" (what this helper is for) and "nothing
     * whatsoever has moved this deal's stage" (an accident of the fixture). Creating the quotation
     * moves the ghost deal onto its recipient's stage — {@code directDraft()} addresses the
     * OWNER, so ขั้น 5.
     *
     * <p>Asserted as QUOTE_OWNER rather than merely "not ORDER_RECEIVED" deliberately: that is the
     * STRONGER statement. It says the refused promotion moved the stage neither forward nor back,
     * and that the only thing which ever moved it was the create. A loose
     * {@code isNotEqualTo(ORDER_RECEIVED)} would stay green if a refusal silently dragged the deal
     * somewhere else entirely.
     */
    private void assertNothingPromoted(long ticketId) {
        TicketSummaryDto s = summary(ticketId);
        assertThat(s.quotationOnly()).as("still quotation-only").isTrue();
        assertThat(s.status()).isEqualTo(TicketStatus.DRAFT);
        assertThat(s.salesStage()).as("the quotation's own recipient stage, untouched by the refusal")
            .isEqualTo(DealStage.QUOTE_OWNER);
        assertThat(itemCount(ticketId)).isZero();
        assertThat(eventCount(ticketId, TicketEventKind.DEAL_PROMOTED_FROM_QUOTATION)).isZero();
    }
    private static void assertConflict(org.assertj.core.api.ThrowableAssert.ThrowingCallable call, String messagePart) {
        assertThatThrownBy(call)
            .isInstanceOfSatisfying(ApiException.class, e -> {
                assertThat(e.getStatus()).isEqualTo(HttpStatus.CONFLICT);
                assertThat(e.getMessage()).contains(messagePart);
            });
    }
    private int eventCount(long ticketId) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM sales.ticket_event WHERE ticket_id = :id",
            Map.of("id", ticketId), Integer.class);
    }
    private long insertPricingRequest(long ticketId, long requestedBy) {
        return jdbc.queryForObject("""
            INSERT INTO sales.pricing_request (request_code, ticket_id, recipient_type, requested_by)
            VALUES (:code, :ticketId, 'DESIGNER', :by)
            RETURNING pricing_request_id
            """, new MapSqlParameterSource()
                .addValue("code", "PCR-136-" + ticketId)
                .addValue("ticketId", ticketId)
                .addValue("by", requestedBy), Long.class);
    }

}
