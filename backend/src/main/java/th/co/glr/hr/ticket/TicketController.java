package th.co.glr.hr.ticket;

import jakarta.servlet.http.HttpSession;
import jakarta.validation.Valid;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.deliveryrequest.OrderAutoConfirm;
import th.co.glr.hr.common.Page;
import th.co.glr.hr.common.PageRequest;
import org.springframework.web.bind.annotation.PutMapping;
import th.co.glr.hr.ticket.TicketResponses.TicketDetailResponse;
import th.co.glr.hr.ticket.TicketResponses.TicketListResponse;
import th.co.glr.hr.ticket.TicketResponses.TicketActionsResponse;

@RestController
@RequestMapping("/api/tickets")
public class TicketController {
    private final TicketService ticketService;
    private final SessionContext sessions;
    private OrderAutoConfirm orderAutoConfirm;

    /** Setter-injected so hand-wired tests are unaffected. */
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void wireOrderAutoConfirm(OrderAutoConfirm orderAutoConfirm) {
        this.orderAutoConfirm = orderAutoConfirm;
    }

    public TicketController(TicketService ticketService, SessionContext sessions) {
        this.ticketService = ticketService;
        this.sessions      = sessions;
    }

    private Map<Long, Long> autoConfirmOrder(long id, UserPrincipal user) {
        return orderAutoConfirm == null ? Map.of() : orderAutoConfirm.ensureOrderConfirmed(id, user);
    }

    /**
     * Every TicketDto response goes out through here: mutation responses are built from the raw deal (not through
     * requireViewAccess), so the activity facts are redacted for roles that cannot read activities on this one path.
     */
    /** Request #141: only the warehouse manager records goods, and these legacy routes answer with the whole (priced) deal, which
     * the warehouse never reads. The manager records through POST /delivery-requests/{rid}/deliveries, which is price free. */
    private static void requireNotWarehouseBody(UserPrincipal user) {
        if (th.co.glr.hr.auth.WarehouseStaff.is(user)) {
            throw new th.co.glr.hr.common.ApiException(org.springframework.http.HttpStatus.FORBIDDEN,
                "ผู้จัดการคลังบันทึกการส่งสินค้าที่หน้าส่งของออก");
        }
    }

    private TicketDetailResponse detail(UserPrincipal user, TicketDto ticket) {
        return new TicketDetailResponse(ticketService.withoutUnreadableActivity(ticket, user));
    }

    @GetMapping
    TicketListResponse list(
        @RequestParam(required = false) String status,
        // Step 9 addition: additive filter on the deal pipeline stage (e.g. CLOSED_PAID) — lets the commission "Linked
        // Deal" picker ask for only deals eligible for a commission submission.
        @RequestParam(required = false) String salesStage,
        // Movement range (inclusive Asia/Bangkok days): adds stageChangedInRange / activityInRange to every row.
        @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate movementFrom,
        @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate movementTo,
        // fold=project: one row per project (add-on orders folded in), served whole; sales / sales_manager / ceo only.
        @RequestParam(required = false) String fold,
        @RequestParam(required = false) String q,
        // Spec 0036: period=YYYY-Qn keeps the งาน not finished plus those finished in that quarter;
        // periodScope=older keeps those finished before it. The response then carries olderCount.
        @RequestParam(required = false) String period,
        @RequestParam(required = false) String periodScope,
        @RequestParam(required = false) Integer page,
        @RequestParam(required = false) Integer size,
        HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        TicketService.Listed listed = ticketService.listWithOlder(status, salesStage, movementFrom, movementTo, fold, q,
            period, periodScope, user, PageRequest.resolve(page, size));
        Page<TicketSummaryDto> result = listed.page();
        return new TicketListResponse(result.items(), result.page(), result.size(), result.total(), listed.olderCount());
    }

    @PostMapping
    TicketDetailResponse create(@Valid @RequestBody CreateTicketRequest request, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.create(request, user));
    }

    @GetMapping("/{id}")
    TicketDetailResponse get(@PathVariable long id, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.get(id, user));
    }

    @GetMapping("/{id}/actions")
    TicketActionsResponse actions(@PathVariable long id, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return ticketService.actions(id, user);
    }

    // H1 lockdown (2026-09-30): the four routes that only `account` could call -- POST /{id}/payments,
    // /{id}/deposit-paid, /{id}/final-payment and /{id}/close/confirm -- were REMOVED from this controller (their
    // allowed role sets became empty once account was refused here).
    @GetMapping("/{id}/payments")
    Map<String, List<PaymentReceiptDto>> payments(@PathVariable long id, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return Map.of("items", ticketService.listPayments(id, user));
    }

    @PostMapping("/{id}/billing")
    TicketDetailResponse setBilling(
        @PathVariable long id,
        @Valid @RequestBody BillingRequest request,
        HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.setBilling(id, request, user));
    }

    @GetMapping("/{id}/deliveries")
    Map<String, List<DeliveryRecordDto>> deliveries(@PathVariable long id, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return Map.of("items", ticketService.listDeliveries(id, user));
    }

    @PostMapping("/{id}/reserve-stock")
    TicketDetailResponse reserveStock(
        @PathVariable long id,
        @Valid @RequestBody StockReservationRequest request,
        HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        ticketService.requireCanDeclareStock(id, user, true);
        Map<Long, Long> remap = autoConfirmOrder(id, user);
        if (!remap.isEmpty()) {
            request = new StockReservationRequest(request.lines().stream().map(l -> new StockReservationRequest.Line(
                OrderAutoConfirm.remap(remap, l.itemId()), l.qtyFromStock(), l.note())).toList());
        }
        return detail(user, ticketService.reserveStock(id, request, user));
    }

    @GetMapping("/{id}/procurement-source")
    ProcurementSourceDto procurementSource(@PathVariable long id, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return ticketService.getProcurementSource(id, user);
    }

    @PostMapping("/{id}/procurement-source")
    TicketDetailResponse decideProcurementSource(
        @PathVariable long id,
        @Valid @RequestBody ProcurementSourceRequest request,
        HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        ticketService.requireCanDeclareStock(id, user, false);
        Map<Long, Long> remap = autoConfirmOrder(id, user);
        if (!remap.isEmpty()) {
            request = new ProcurementSourceRequest(request.lines().stream().map(l -> new ProcurementSourceRequest.Line(
                OrderAutoConfirm.remap(remap, l.itemId()), l.fromStock())).toList());
        }
        return detail(user, ticketService.decideProcurementSource(id, request, user));
    }

    // V148 (per-item stock-commission weighting): the sales_manager/CEO-approved counterpart to reserve-stock
    // above. Authorization is enforced in TicketService.setItemWeightMultipliers, not here -- see that method's
    // Javadoc.
    @PostMapping("/{id}/item-weight-multipliers")
    TicketDetailResponse setItemWeightMultipliers(
        @PathVariable long id,
        @Valid @RequestBody ItemWeightMultiplierRequest request,
        HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.setItemWeightMultipliers(id, request, user));
    }

    @PostMapping("/{id}/deliveries")
    TicketDetailResponse recordDelivery(
        @PathVariable long id,
        @Valid @RequestBody RecordDeliveryRequest request,
        HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        requireNotWarehouseBody(user);
        return detail(user, ticketService.recordPartialDelivery(id, request, user));
    }

    /** What the warehouse can still deliver per line right now (the shared cap rule), for the delivery dialogs to default to. */
    @GetMapping("/{id}/delivery-allowance")
    Map<String, Object> deliveryAllowance(@PathVariable long id, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return Map.of("lines", ticketService.warehouseRemaining(id, user).entrySet().stream()
            .map(e -> Map.of("itemId", e.getKey(), "remaining", e.getValue())).toList());
    }

    @PostMapping("/{id}/deliveries/complete")
    TicketDetailResponse completeDelivery(
        @PathVariable long id,
        @RequestBody(required = false) CompleteDeliveryRequest request,
        HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        requireNotWarehouseBody(user);
        return detail(user, ticketService.completeDelivery(id, request, user));
    }

    // Slice S1 "engine collapse": the legacy ticket-native
    // submit/pickup/propose-price/approve/reject/quotation-generate/mark-quotation-lifecycle routes are RETIRED.

    @GetMapping("/{id}/quotations/{quotationId}/file")
    ResponseEntity<byte[]> quotationFile(
        @PathVariable long id,
        @PathVariable long quotationId,
        @RequestParam(defaultValue = "xlsx") String format,
        HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        String normalized = format == null ? "xlsx" : format.trim().toLowerCase();
        if ("pdf".equals(normalized)) {
            byte[] bytes = ticketService.getQuotationPdf(id, quotationId, user);
            return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"quotation-" + quotationId + ".pdf\"")
                .contentType(MediaType.APPLICATION_PDF)
                .body(bytes);
        }
        byte[] bytes = ticketService.getQuotationXlsx(id, quotationId, user);
        return ResponseEntity.ok()
            .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"quotation-" + quotationId + ".xls\"")
            .contentType(MediaType.parseMediaType("application/vnd.ms-excel"))
            .body(bytes);
    }

    @PostMapping("/{id}/close/revoke")
    TicketDetailResponse revokeCloseConfirmation(@PathVariable long id,
                                                 @RequestBody(required = false) NoteRequest body,
                                                 HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, 
            ticketService.revokeCloseConfirmation(id, body == null ? null : body.note(), user));
    }

    @PostMapping("/{id}/close/verify")
    TicketDetailResponse verifyClose(@PathVariable long id, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.verifyClose(id, user));
    }

    @PostMapping("/{id}/cancel")
    TicketDetailResponse cancel(@PathVariable long id,
                                @Valid @RequestBody CancelRequest request,
                                HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.cancel(id, request.reason(), request.note(), user));
    }

    @GetMapping("/{id}/cancel-undo")
    TicketService.CancelUndoPreview cancelUndoPreview(@PathVariable long id, HttpSession session) {
        return ticketService.cancelUndoPreview(id, sessions.requireUser(session));
    }

    @PostMapping("/{id}/cancel-undo")
    TicketDetailResponse undoCancel(@PathVariable long id,
                                    @Valid @RequestBody CancelRequest request,
                                    HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.undoCancel(id, request.reason(), request.note(), user));
    }

    // ── Deal pipeline (V50) ─────────────────────────────────────────────────

    @PostMapping("/{id}/stage")
    TicketDetailResponse updateStage(@PathVariable long id,
                                     @Valid @RequestBody UpdateStageRequest request,
                                     HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.updateStage(id, request.stage(), request.note(), user));
    }

    @PostMapping("/{id}/lost")
    TicketDetailResponse markLost(@PathVariable long id,
                                  @Valid @RequestBody MarkLostRequest request,
                                  HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.markLost(id, request.reason(), request.note(), user));
    }

    @PostMapping("/{id}/reopen")
    TicketDetailResponse reopen(@PathVariable long id,
                                @RequestBody(required = false) ReopenRequest request,
                                HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, 
            ticketService.reopenDeal(id, request == null ? null : request.note(), user));
    }

    @PostMapping("/{id}/hold")
    TicketDetailResponse hold(@PathVariable long id,
                              @RequestBody(required = false) PauseRequest request,
                              HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.placeOnHold(id, request == null ? null : request.note(),
            request == null ? null : request.pauseReturnOn(), user));
    }

    @PostMapping("/{id}/dormant")
    TicketDetailResponse dormant(@PathVariable long id,
                                 @RequestBody(required = false) PauseRequest request,
                                 HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.markDormant(id, request == null ? null : request.note(),
            request == null ? null : request.pauseReturnOn(), user));
    }

    @PostMapping("/{id}/resume")
    TicketDetailResponse resume(@PathVariable long id,
                                @RequestBody(required = false) NoteRequest request,
                                HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, 
            ticketService.resume(id, request == null ? null : request.note(), user));
    }

    @PostMapping("/{id}/tender-requirement")
    TicketDetailResponse tenderRequirement(@PathVariable long id,
                                           @Valid @RequestBody PolicyValueRequest request,
                                           HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.setTenderRequirement(id, request.value(), user));
    }

    @PostMapping("/{id}/entry-channel")
    TicketDetailResponse entryChannel(@PathVariable long id,
                                      @Valid @RequestBody EntryChannelRequest request,
                                      HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.setEntryChannel(id, request.value(), request.note(), user));
    }

    @PostMapping("/{id}/deposit-policy")
    TicketDetailResponse depositPolicy(@PathVariable long id,
                                       @Valid @RequestBody DepositPolicyRequest request,
                                       HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.waiveDeposit(id, request.policy(), request.reason(), user));
    }

    @GetMapping("/{id}/deposit-waiver")
    DepositWaiverResponse depositWaiver(@PathVariable long id, HttpSession session) {
        return new DepositWaiverResponse(ticketService.getDepositWaiver(id, sessions.requireUser(session)));
    }

    @PostMapping("/{id}/deposit-waiver")
    TicketDetailResponse requestDepositWaiver(@PathVariable long id,
                                              @Valid @RequestBody DealReasonRequest request,
                                              HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.requestDepositWaiver(id, request.reason(), user));
    }

    @PostMapping("/{id}/deposit-waiver/decision")
    TicketDetailResponse decideDepositWaiver(@PathVariable long id,
                                             @Valid @RequestBody DepositWaiverDecisionRequest request,
                                             HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.decideDepositWaiver(id, request.requestId(), request.approve(), request.note(), user));
    }

    // Order before the deposit, by CEO approval (docs/specs/0034).
    @GetMapping("/{id}/ir-before-deposit")
    TicketService.IrBeforeDepositView irBeforeDeposit(@PathVariable long id, HttpSession session) {
        return ticketService.getIrBeforeDeposit(id, sessions.requireUser(session));
    }

    @PostMapping("/{id}/ir-before-deposit")
    TicketDetailResponse requestIrBeforeDeposit(@PathVariable long id,
                                                @Valid @RequestBody DealReasonRequest request,
                                                HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.requestIrBeforeDeposit(id, request.reason(), user));
    }

    @PostMapping("/{id}/ir-before-deposit/decision")
    TicketDetailResponse decideIrBeforeDeposit(@PathVariable long id,
                                               @Valid @RequestBody IrBeforeDepositDecisionRequest request,
                                               HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.decideIrBeforeDeposit(id, request.requestId(), request.approve(), request.note(), user));
    }

    @PostMapping("/{id}/ir-before-deposit/cancel")
    TicketDetailResponse cancelIrBeforeDeposit(@PathVariable long id,
                                               @Valid @RequestBody IrBeforeDepositCancelRequest request,
                                               HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.cancelIrBeforeDeposit(id, request.requestId(), user));
    }

    @GetMapping("/{id}/stage-correction")
    StageCorrectionResponse stageCorrection(@PathVariable long id, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return new StageCorrectionResponse(ticketService.getStageCorrection(id, user),
            ticketService.getRevertibleStageCorrection(id, user));
    }

    @PostMapping("/{id}/stage-correction")
    TicketDetailResponse requestStageCorrection(@PathVariable long id,
                                                @Valid @RequestBody StageCorrectionRequest request,
                                                HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.requestStageCorrection(id, request.kase(), request.newOwnerId(), request.reason(), user));
    }

    @PostMapping("/{id}/stage-correction/decision")
    TicketDetailResponse decideStageCorrection(@PathVariable long id,
                                               @Valid @RequestBody DepositWaiverDecisionRequest request,
                                               HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.decideStageCorrection(id, request.requestId(), request.approve(), request.note(), user));
    }

    @PostMapping("/{id}/stage-correction/revert")
    TicketDetailResponse revertStageCorrection(@PathVariable long id,
                                               @Valid @RequestBody StageCorrectionRevertRequest request,
                                               HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.revertStageCorrection(id, request.requestId(), request.reason(), user));
    }

    record StageCorrectionResponse(StageCorrectionDto request, StageCorrectionDto revertible) {}

    record StageCorrectionRequest(@jakarta.validation.constraints.NotBlank String kase,
                                  Long newOwnerId,
                                  @jakarta.validation.constraints.NotBlank
                                  @jakarta.validation.constraints.Size(max = 2000) String reason) {}

    record StageCorrectionRevertRequest(@jakarta.validation.constraints.NotNull Long requestId,
                                        @jakarta.validation.constraints.NotBlank
                                        @jakarta.validation.constraints.Size(max = 2000) String reason) {}

    @PostMapping("/{id}/goods-without-order")
    TicketDetailResponse goodsWithoutOrder(@PathVariable long id,
                                           @Valid @RequestBody DealReasonRequest request,
                                           HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.receiveGoodsWithoutOrder(id, request.reason(), user));
    }

    record DepositWaiverResponse(DepositWaiverDto request) {}

    record DealReasonRequest(@jakarta.validation.constraints.NotBlank
                             @jakarta.validation.constraints.Size(max = 2000) String reason) {}

    /** {@code requestId} null: the CEO approves a blocked deal nobody asked about, {@code note} is the reason. */
    record IrBeforeDepositDecisionRequest(Long requestId, @jakarta.validation.constraints.NotNull Boolean approve,
                                          @jakarta.validation.constraints.Size(max = 2000) String note) {}

    record IrBeforeDepositCancelRequest(@jakarta.validation.constraints.NotNull Long requestId) {}

    record DepositWaiverDecisionRequest(@jakarta.validation.constraints.NotNull Long requestId,
                                        @jakarta.validation.constraints.NotNull Boolean approve,
                                        @jakarta.validation.constraints.Size(max = 2000) String note) {}

    // ── Deal tracking + activity (V83, Slice B1 "kill the weekly report") ───────────────────

    @PostMapping("/{id}/activities")
    DealActivityDto addActivity(@PathVariable long id,
                                @Valid @RequestBody DealActivityRequest request,
                                HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return ticketService.addActivity(id, request, user);
    }

    @GetMapping("/{id}/activities")
    Map<String, List<DealActivityDto>> activities(@PathVariable long id, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return Map.of("items", ticketService.listActivities(id, user));
    }

    @PutMapping("/{id}/tracking")
    TicketDetailResponse updateTracking(@PathVariable long id,
                                        @Valid @RequestBody TrackingUpdateRequest request,
                                        HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.updateTracking(id, request, user));
    }

    @PutMapping("/{id}/customer")
    TicketDetailResponse changeCustomer(@PathVariable long id,
                                        @Valid @RequestBody ChangeCustomerRequest request,
                                        HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.changeCustomer(id, request, user));
    }

    record UpdateStageRequest(@jakarta.validation.constraints.NotBlank String stage,
                              @jakarta.validation.constraints.Size(max = 2000) String note) {}

    record MarkLostRequest(@jakarta.validation.constraints.NotBlank String reason,
                           @jakarta.validation.constraints.Size(max = 2000) String note) {}

    /** Same shape as MarkLostRequest — cancel now carries a structured reason too (V57). */
    record CancelRequest(@jakarta.validation.constraints.NotBlank String reason,
                         @jakarta.validation.constraints.Size(max = 2000) String note) {}

    record ReopenRequest(@jakarta.validation.constraints.Size(max = 2000) String note) {}

    record NoteRequest(@jakarta.validation.constraints.Size(max = 2000) String note) {}

    /** hold / dormant (the one พักงาน dialog, 2026-11-16): NoteRequest plus the optional วันที่จะกลับมาดู (V220). */
    record PauseRequest(@jakarta.validation.constraints.Size(max = 2000) String note,
                        java.time.LocalDate pauseReturnOn) {}

    record PolicyValueRequest(@jakarta.validation.constraints.NotBlank String value) {}

    record EntryChannelRequest(@jakarta.validation.constraints.NotBlank String value,
                               @jakarta.validation.constraints.Size(max = 2000) String note) {}

    record DepositPolicyRequest(@jakarta.validation.constraints.NotBlank String policy,
                                @jakarta.validation.constraints.NotBlank
                                @jakarta.validation.constraints.Size(max = 2000) String reason) {}

    // POST /{id}/factory-emails/send is retired: factory RFQ email is manual-only now — a human copies the draft
    // FactoryQuoteService generates and sends it from their own mail client, then marks it sent via POST
    // /api/factory-quotes/{factoryQuoteId}/contacted.

    // calculate-prices and items/{itemId}/price-override are retired too — same Slice S1 rationale as above
    // (legacy price_proposed-only CEO tooling; see TicketService.calculatePrices/overrideItemPrice's own
    // @Deprecated Javadoc).

    @PatchMapping("/{id}/items")
    TicketDetailResponse editItems(
        @PathVariable long id,
        @Valid @RequestBody EditItemsRequest request,
        HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.editItems(id, request, user));
    }

    @PostMapping("/{id}/comments")
    TicketDetailResponse comment(
        @PathVariable long id,
        @Valid @RequestBody CommentRequest request,
        HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.comment(id, request, user));
    }

    // ── Dual-track post-quotation endpoints (ข้อ 13) ─────────────────────────

    @PostMapping("/{id}/confirm-customer")
    TicketDetailResponse confirmCustomer(@PathVariable long id, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.confirmCustomer(id, user));
    }

    @PostMapping("/{id}/import-request")
    TicketDetailResponse issueImportRequest(@PathVariable long id, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.issueImportRequest(id, user));
    }

    @PostMapping("/{id}/ir-sent")
    TicketDetailResponse markIrSent(@PathVariable long id, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.markIrSent(id, user));
    }

    @PostMapping("/{id}/shipping")
    TicketDetailResponse markShipping(@PathVariable long id, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.markShipping(id, user));
    }

    @PostMapping("/{id}/goods-received")
    TicketDetailResponse markGoodsReceived(@PathVariable long id, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return detail(user, ticketService.markGoodsReceived(id, user));
    }
}
