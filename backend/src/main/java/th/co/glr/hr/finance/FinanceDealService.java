package th.co.glr.hr.finance;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import th.co.glr.hr.attachment.AttachmentDto;
import th.co.glr.hr.attachment.AttachmentRepository;
import th.co.glr.hr.audit.AuditService;
import th.co.glr.hr.auth.MoneyRecorder;
import th.co.glr.hr.auth.OversightReader;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.deliveryrequest.DeliveryRequestService;
import th.co.glr.hr.deposit.DepositNoticeDto;
import th.co.glr.hr.deposit.DepositNoticeRepository;
import th.co.glr.hr.deposit.RemainingInvoiceDocumentDto;
import th.co.glr.hr.deposit.RemainingInvoiceRepository;
import th.co.glr.hr.paymentreversal.PaymentReversalDtos;
import th.co.glr.hr.paymentreversal.PaymentReversalRepository;
import th.co.glr.hr.paymentreversal.PaymentReversalService;
import th.co.glr.hr.paymentslip.PaymentSlipDto;
import th.co.glr.hr.paymentslip.PaymentSlipRepository;
import th.co.glr.hr.ticket.AttachType;
import th.co.glr.hr.ticket.CommentRequest;
import th.co.glr.hr.ticket.DealStage;
import th.co.glr.hr.ticket.MoneyMilestone;
import th.co.glr.hr.ticket.RecordPaymentRequest;
import th.co.glr.hr.ticket.TicketRepository;
import th.co.glr.hr.ticket.TicketResponses.TicketActionDto;
import th.co.glr.hr.ticket.TicketService;
import th.co.glr.hr.ticket.TicketSummaryDto;

/** Finance deal read and money actions (H1, owner decisions A2 + part 2). Roles: account and ceo, plus Sales Support
 * (MoneyRecorder) for the money actions only -- NOT TicketAccessPolicy.VIEWER_ROLES, so a deal's own sales rep,
 * sales_manager, import, hr and employee are refused. */
@Service
public class FinanceDealService {
    private static final Set<String> ALLOWED_ROLES = Set.of("account", "ceo");
    private static final Set<String> CONTRACT_TYPES = Set.of(AttachType.SIGNED_QUOTATION, AttachType.OTHER);
    /** The ticket actions that are money actions -- the only ones the finance view offers. */
    private static final Set<String> MONEY_ACTIONS = Set.of(
        "DEPOSIT_PAID", "RECORD_PAYMENT", "FINAL_PAYMENT", "CONFIRM_CLOSE", "REVOKE_CLOSE_CONFIRM");

    private final TicketRepository tickets;
    private final FinanceDealRepository finance;
    private final DepositNoticeRepository depositNotices;
    private final RemainingInvoiceRepository remainingInvoices;
    private final AttachmentRepository attachments;
    private final TicketService ticketService;
    private final AuditService audit;
    private final PaymentSlipRepository slips;
    private final DeliveryRequestService deliveryRequests;
    private final PaymentReversalService reversals;
    private final PaymentReversalRepository reversalRows;

    public FinanceDealService(TicketRepository tickets, FinanceDealRepository finance,
                              DepositNoticeRepository depositNotices, RemainingInvoiceRepository remainingInvoices,
                              AttachmentRepository attachments, TicketService ticketService, AuditService audit,
                              PaymentSlipRepository slips, DeliveryRequestService deliveryRequests,
                              PaymentReversalService reversals, PaymentReversalRepository reversalRows) {
        this.tickets = tickets;
        this.finance = finance;
        this.depositNotices = depositNotices;
        this.remainingInvoices = remainingInvoices;
        this.attachments = attachments;
        this.ticketService = ticketService;
        this.audit = audit;
        this.slips = slips;
        this.deliveryRequests = deliveryRequests;
        this.reversals = reversals;
        this.reversalRows = reversalRows;
    }

    // ── read ────────────────────────────────────────────────────────────────────────────────

    public FinanceDealDto get(long ticketId, UserPrincipal actor) {
        // Sales Support works the deal inside account's scope; outside it they keep the read only view they had before.
        if (isReadOnlyViewer(actor) && !(isSupportRecorder(actor) && tickets.isInAccountScope(ticketId))) {
            // D6/D7: sales_manager by role, flag holders by grant. Read gate only: no money action uses it, the view
            // offers no actions and no commission-invoice data (D11).
            tickets.findSummaryById(ticketId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบงานนี้"));
            return build(ticketId, actor, false, true);
        }
        boolean deadDealOnly = requireFinanceAccess(ticketId, actor, true);
        return build(ticketId, actor, deadDealOnly);
    }

    /** A money recorder who is not account/ceo (Sales Support): works the deal like account, money actions only. */
    private boolean isSupportRecorder(UserPrincipal actor) {
        return !ALLOWED_ROLES.contains(actor.role()) && MoneyRecorder.holder(actor, tickets::holdsTaxInvoiceGrant);
    }

    /** Oversight readers (sales_manager role or read-all holder) that are NOT finance roles themselves. */
    private boolean isReadOnlyViewer(UserPrincipal actor) {
        return actor != null && !ALLOWED_ROLES.contains(actor.role())
            && (OversightReader.is(actor, tickets::holdsReadAllSalesGrant)
                // Sales Support opens the Express documents set from เอกสารขาย › การเงิน (spec 0015 S8): same read only view.
                || tickets.holdsManageAllSalesDocuments(actor));
    }

    // ── money actions (each delegates, then returns the finance view) ───────────────────────

    public FinanceDealDto addComment(long ticketId, CommentRequest request, UserPrincipal actor) {
        requireAccountOrCeo(actor);
        requireFinanceAccess(ticketId, actor);
        ticketService.financeComment(ticketId, request, actor);
        return build(ticketId, actor);
    }

    // Spec 0006: every incoming amount is recorded from a waiting slip, consumed in this transaction. This is the only
    // HTTP path to the three money writes. Role refusals stay TicketService's (403 before any slip message).

    @Transactional
    public FinanceDealDto confirmDepositPaid(long ticketId, UserPrincipal actor, boolean confirmPossibleDuplicate,
                                             BigDecimal receivedAmount, Long slipId) {
        requireFinanceAccess(ticketId, actor);
        PaymentSlipDto slip = claimSlip(ticketId, actor, slipId, true);
        ticketService.confirmDepositPaid(ticketId, actor, confirmPossibleDuplicate,
            // Left blank, the amount is what the slip says.
            receivedAmount != null || slip == null ? receivedAmount : slip.amount(), slipDate(slip));
        settleSlip(slip, actor);
        return build(ticketId, actor);
    }

    /** Corrects the confirmed deposit's amount (TicketService#editDepositAmount), audited in the same transaction. */
    @Transactional
    public FinanceDealDto editDepositAmount(long ticketId, UserPrincipal actor, BigDecimal amount) {
        return editDepositAmount(ticketId, actor, amount, false, null, null);
    }

    /** {@code splitRemainder} and the two fields after it: see TicketService#editDepositAmount. */
    @Transactional
    public FinanceDealDto editDepositAmount(long ticketId, UserPrincipal actor, BigDecimal amount,
                                            boolean splitRemainder, Long invoiceDeliveryRequestId, String reason) {
        requireFinanceAccess(ticketId, actor);
        var edit = ticketService.editDepositAmount(ticketId, actor, amount, splitRemainder, invoiceDeliveryRequestId, reason);
        // Even when the receipt was already right: a slip left on the wrong figure is fixed by saving the amount again.
        slips.confirmedForReceipt(edit.receiptId()).forEach(slip ->
            followReceipt(slips.find(slip.id()).orElseThrow(), actor, "DEPOSIT_EDIT"));
        if (edit.split() != null) {
            // HashMap: the receipt id and invoice number may be null.
            var after = new java.util.HashMap<String, Object>();
            after.put("ticketId", ticketId);
            after.put("deposit", edit.after());
            after.put("goods", edit.split().amount());
            after.put("goodsReceiptId", edit.split().receiptId());
            after.put("invoiceNumber", edit.split().invoiceNumber());
            after.put("reason", edit.split().reason());
            audit.record(actor, "DEPOSIT_AMOUNT_SPLIT", "payment_receipt", edit.receiptId(),
                Map.of("ticketId", ticketId, "deposit", edit.before(), "goods", edit.split().amountBefore()), after);
        } else if (edit.before().compareTo(edit.after()) != 0) {
            audit.record(actor, "DEPOSIT_AMOUNT_EDITED", "payment_receipt", edit.receiptId(),
                Map.of("ticketId", ticketId, "amount", edit.before()), Map.of("ticketId", ticketId, "amount", edit.after()));
        }
        return build(ticketId, actor);
    }

    @Transactional
    public FinanceDealDto confirmFinalPayment(long ticketId, UserPrincipal actor, boolean confirmPossibleDuplicate,
                                              Long slipId) {
        requireFinanceAccess(ticketId, actor);
        tickets.lockTicketForUpdate(ticketId);
        BigDecimal outstanding = zeroIfNull(tickets.payableAmount(ticketId)).subtract(zeroIfNull(tickets.sumPaid(ticketId)));
        // Nothing left to receive records no money, so there is nothing to show a slip for.
        PaymentSlipDto slip = claimSlip(ticketId, actor, slipId, outstanding.signum() > 0);
        if (slip != null && slip.amount().add(BigDecimal.ONE).compareTo(outstanding) < 0) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ยอดในสลิปน้อยกว่ายอดคงค้าง ให้ใช้ \"บันทึกรับชำระ\" ตามยอดในสลิป");
        }
        ticketService.confirmFinalPayment(ticketId, actor, confirmPossibleDuplicate, slipDate(slip));
        settleSlip(slip, actor);
        return build(ticketId, actor);
    }

    @Transactional
    public FinanceDealDto recordPayment(long ticketId, RecordPaymentRequest request, UserPrincipal actor,
                                        boolean confirmPossibleDuplicate, Long slipId) {
        requireFinanceAccess(ticketId, actor);
        // An adjustment takes money out, so there is no customer slip for it.
        boolean incoming = !"ADJUSTMENT".equalsIgnoreCase(request.kind().trim());
        PaymentSlipDto slip = claimSlip(ticketId, actor, slipId, incoming);
        RecordPaymentRequest dated = slip == null || request.receivedAt() != null ? request
            : new RecordPaymentRequest(request.kind(), request.amount(), slipDate(slip), request.note(),
                request.depositNoticeId(), request.receiptRef(), request.allowOverpayment(), request.slipId());
        ticketService.recordPayment(ticketId, dated, actor, confirmPossibleDuplicate);
        settleSlip(slip, actor);
        return build(ticketId, actor);
    }

    /** What reversing one payment would do, and what stands in the way (drawing UP1). */
    public PaymentReversalDtos.ReversalPreview reversalPreview(long ticketId, long receiptId, UserPrincipal actor) {
        requireFinanceAccess(ticketId, actor);
        return reversals.preview(ticketId, receiptId, actor);
    }

    @Transactional
    public FinanceDealDto reversePayment(long ticketId, long receiptId, PaymentReversalDtos.ReverseRequest request,
                                         UserPrincipal actor) {
        requireFinanceAccess(ticketId, actor);
        reversals.reverse(ticketId, receiptId, request.reason(), request.note(), actor);
        return build(ticketId, actor);
    }

    /** The waiting slip this money is recorded from; null when none is needed (or the caller will be refused anyway). */
    private PaymentSlipDto claimSlip(long ticketId, UserPrincipal actor, Long slipId, boolean needed) {
        // Every money recorder needs the slip; a caller who is none is refused by TicketService after this.
        if (!needed || !MoneyRecorder.is(actor, tickets::holdsTaxInvoiceGrant)) {
            return null;
        }
        if (slipId == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ต้องเลือกสลิปการชำระเงินก่อนยืนยันรับเงิน");
        }
        tickets.lockTicketForUpdate(ticketId);
        return slips.find(slipId)
            .filter(s -> s.ticketId() == ticketId && "PENDING".equals(s.status()))
            .orElseThrow(() -> new ApiException(HttpStatus.CONFLICT, "สลิปนี้ใช้ไม่ได้แล้ว กรุณาโหลดใหม่"));
    }

    private void settleSlip(PaymentSlipDto slip, UserPrincipal actor) {
        if (slip == null) {
            return;
        }
        Long receiptId = slips.latestManualReceiptId(slip.ticketId());
        if (receiptId == null || slips.decide(slip.id(), "CONFIRMED", actor.id(), null, receiptId) == 0) {
            throw new ApiException(HttpStatus.CONFLICT, "สลิปนี้ใช้ไม่ได้แล้ว กรุณาโหลดใหม่");
        }
        audit.record(actor, "PAYMENT_SLIP_CONFIRMED", "payment_slip", slip.id(),
            Map.of("status", "PENDING"), Map.of("status", "CONFIRMED", "receiptId", receiptId));
        // The slip shows what was received, not what sales typed; the typed figure stays in submitted_amount.
        followReceipt(slips.find(slip.id()).orElseThrow(), actor, "CONFIRM");
    }

    /** Moves a confirmed slip's shown amount to its receipt's amount, logged. Never touches the money. */
    private void followReceipt(PaymentSlipDto slip, UserPrincipal actor, String source) {
        if (slip.receiptAmount() != null && slips.changeAmount(slip, slip.receiptAmount(), actor.id(), source, true) > 0) {
            audit.record(actor, "PAYMENT_SLIP_AMOUNT_FOLLOWED", "payment_slip", slip.id(),
                Map.of("amount", slip.amount()), Map.of("amount", slip.receiptAmount()));
        }
    }

    private static Instant slipDate(PaymentSlipDto slip) {
        if (slip == null) {
            return null;
        }
        // Noon of the transfer day, but never later than now (a same-day slip confirmed in the morning).
        Instant noon = slip.transferDate().atTime(12, 0).atZone(ZoneId.of("Asia/Bangkok")).toInstant();
        Instant now = Instant.now();
        return noon.isAfter(now) ? now : noon;
    }

    private static BigDecimal zeroIfNull(BigDecimal value) {
        return value == null ? BigDecimal.ZERO : value;
    }

    public FinanceDealDto confirmCloseReady(long ticketId, UserPrincipal actor) {
        requireAccountOrCeo(actor);
        requireFinanceAccess(ticketId, actor);
        ticketService.confirmCloseReady(ticketId, actor);
        return build(ticketId, actor);
    }

    public FinanceDealDto revokeCloseConfirmation(long ticketId, String note, UserPrincipal actor) {
        requireAccountOrCeo(actor);
        requireFinanceAccess(ticketId, actor);
        ticketService.financeRevokeCloseConfirmation(ticketId, note, actor);
        return build(ticketId, actor);
    }

    public FinanceDealDto updateStage(long ticketId, String stage, String note, UserPrincipal actor) {
        requireAccountOrCeo(actor);
        requireFinanceAccess(ticketId, actor);
        ticketService.financeUpdateStage(ticketId, stage, note, actor);
        return build(ticketId, actor);
    }

    // ── access + assembly ───────────────────────────────────────────────────────────────────

    /** The close and comment paths stay account/ceo: Sales Support only records money. */
    private static void requireAccountOrCeo(UserPrincipal actor) {
        if (actor == null || !ALLOWED_ROLES.contains(actor.role())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
    }

    /** Writes: role (403), existence (404), then account's strict list scope (403) -- in that order. */
    private void requireFinanceAccess(long ticketId, UserPrincipal actor) {
        requireFinanceAccess(ticketId, actor, false);
    }

    private FinanceDealDto build(long ticketId, UserPrincipal actor) {
        return build(ticketId, actor, false);
    }

    /**
     * {@code readOnly} additionally lets account OPEN a lost/cancelled deal that still has an ISSUED deposit notice
     * (the link in its notice; owner ruling 2026-11-04). Every money action keeps the strict scope.
     *
     * @return true when account was admitted ONLY through that dead-deal branch (outside its list scope)
     */
    private boolean requireFinanceAccess(long ticketId, UserPrincipal actor, boolean readOnly) {
        if (actor == null || !ALLOWED_ROLES.contains(actor.role()) && !isSupportRecorder(actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        tickets.findSummaryById(ticketId)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบงานนี้"));
        if (!"ceo".equals(actor.role()) && !tickets.isInAccountScope(ticketId)) {
            if (readOnly && tickets.isDeadDealWithIssuedDepositNotice(ticketId)) {
                return true;
            }
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        return false;
    }

    /**
     * @param deadDealOnly account reached this deal only through the dead-deal read branch: the quotation PDF gates
     *                     stay strict, so no quotation link is offered (it would only 403)
     */
    private FinanceDealDto build(long ticketId, UserPrincipal actor, boolean deadDealOnly) {
        return build(ticketId, actor, deadDealOnly, false);
    }

    private FinanceDealDto build(long ticketId, UserPrincipal actor, boolean deadDealOnly, boolean readOnlyViewer) {
        TicketSummaryDto s = tickets.findSummaryById(ticketId)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบงานนี้"));
        // Sales Support works the money but, like the read only viewer, sees no commission data and no draft round files.
        boolean support = isSupportRecorder(actor);

        var current = MoneyMilestone.of(s.salesStage(), s.noDeposit());
        List<FinanceDealDto.Milestone> track = MoneyMilestone.TRACK.stream()
            .map(step -> toMilestone(step, s.depositPolicy(), current.isPresent() && current.get().index() == step.index()))
            .toList();
        FinanceDealDto.Milestone currentMilestone = track.stream().filter(FinanceDealDto.Milestone::current)
            .findFirst().orElse(null);

        var quotation = finance.findPayableQuotation(ticketId);
        List<FinanceDealDto.Item> items = quotation.map(q -> finance.findQuotationItems(q.id()))
            .filter(list -> !list.isEmpty())
            .orElseGet(() -> finance.findTicketItemsAtApprovedPrice(ticketId));

        var receipts = reversalRows.rows(ticketId);
        var payments = receipts.stream().filter(p -> p.reversedAt() == null).toList();
        var money = new FinanceDealDto.Money(s.amountPayable(), tickets.payableAmountExVat(ticketId), s.amountPaid(), s.amountOutstanding(),
            s.depositPolicy(), s.paymentStatus(), s.paymentStage(), s.fulfillmentStatus(),
            s.paymentDueDate(), s.paymentDueBasis(), s.paymentDueCreditDays(), s.overdue(),
            s.closeConfirmedAt(), s.invoiceOnFile(), s.commissionRecorded(), FinanceDealDto.INCLUDING_VAT,
            tickets.depositTakenOutsidePortal(ticketId), payments,
            receipts.stream().filter(p -> p.reversedAt() != null).toList(),
            !readOnlyViewer && reversals.mayReverse(ticketId, actor));

        var notices = depositNotices.findByTicket(ticketId);
        var invoices = remainingInvoices.findByTicket(ticketId);

        List<AttachmentDto> files = attachments.findByTicketId(ticketId, true, !(readOnlyViewer || support) || "sales_manager".equals(actor.role()));
        var documents = new FinanceDealDto.Documents(
            quotation.map(q -> new FinanceDealDto.QuotationDoc(q.id(), q.number(), q.status(), q.totalAmount(),
                FinanceDealDto.EXCLUDING_VAT, q.currency(), q.issuedAt(), q.acceptedAt(),
                deadDealOnly ? null : quotationPath(ticketId, q))).orElse(null),
            notices.stream().filter(d -> !"DRAFT".equals(d.status()))
                .map(d -> new FinanceDealDto.DepositNoticeDoc(d.id(), d.docNumber(), d.version(), d.status(),
                    d.issueDate(), d.depositAmount(), d.totalPayable(), FinanceDealDto.INCLUDING_VAT,
                    "/api/deposit-notices/" + d.id() + "/file", d.customerName()))
                .toList(),
            invoices.stream().filter(r -> !"DRAFT".equals(r.status()))
                .map(r -> new FinanceDealDto.RemainingInvoiceDoc(r.id(), r.docNumber(), r.version(), r.status(),
                    r.docDate(), r.grandTotal(), FinanceDealDto.INCLUDING_VAT,
                    "/api/remaining-invoices/" + r.id() + "/file?format=pdf"))
                .toList(),
            files.stream().filter(a -> AttachType.INVOICE.equals(a.attachType())).map(FinanceDealService::toFileDoc).toList(),
            finance.findLiveBillingNotesForTicket(ticketId),
            files.stream().filter(a -> AttachType.PO.equals(a.attachType())).map(FinanceDealService::toFileDoc).toList(),
            files.stream().filter(a -> CONTRACT_TYPES.contains(a.attachType())).map(FinanceDealService::toFileDoc).toList());

        List<FinanceDealDto.Action> actions = readOnlyViewer ? List.of() : availableActions(ticketId, actor, s);
        var issuedInvoices = actions.stream().anyMatch(a -> "EDIT_DEPOSIT_AMOUNT".equals(a.action()))
            ? tickets.issuedTaxInvoices(ticketId) : List.<TicketRepository.IssuedTaxInvoice>of();

        return new FinanceDealDto(s.id(), s.code(), s.title(), s.salesStage(), s.lifecycle(), s.status(),
            currentMilestone, track, s.customerName(), s.customerId(), s.projectName(), s.contactName(),
            items, money, documents, finance.findComments(ticketId), actions,
            readOnlyViewer || support ? null : finance.findCommissionInvoice(ticketId).orElse(null),
            documentNames(s, quotation.orElse(null), notices, invoices), issuedInvoices);
    }

    private List<FinanceDealDto.DocumentName> documentNames(TicketSummaryDto s,
            FinanceDealRepository.QuotationHeader quotation, List<DepositNoticeDto> notices,
            List<RemainingInvoiceDocumentDto> invoices) {
        List<FinanceDealDto.DocumentName> names = new java.util.ArrayList<>();
        if (quotation != null) {
            // A quotation with no party is addressed to the job's customer.
            String name = quotation.partyCustomerName() != null ? quotation.partyCustomerName() : s.customerName();
            addName(names, s, "QUOTATION", quotation.number(), name, quotation.partyCustomerId());
        }
        for (var d : notices) {
            if (!"ISSUED".equals(d.status())) continue;
            addName(names, s, "DEPOSIT_NOTICE", d.docNumber(), d.customerName(),
                addresseeOrParty(s.id(), d.addresseeCustomerId(), d.reference()));
        }
        for (var r : invoices) {
            if (!"ISSUED".equals(r.status())) continue;
            // the reference may be a typed customer PO, so the linked quotation's number comes first
            String number = r.customerQuotationId() == null ? r.reference()
                : finance.findQuotationNumber(r.customerQuotationId()).orElse(r.reference());
            addName(names, s, "REMAINING_INVOICE", r.docNumber(), r.customerName(),
                addresseeOrParty(s.id(), r.addresseeCustomerId(), number));
        }
        for (var round : deliveryRequests.roundNames(s)) {
            addName(names, s, "DELIVERY_ROUND", round.label(), round.name(), round.customerId());
        }
        return names;
    }

    private Long addresseeOrParty(long ticketId, Long addresseeCustomerId, String quotationNumber) {
        if (addresseeCustomerId != null || quotationNumber == null) return addresseeCustomerId;
        return depositNotices.findQuotationPartyCustomerId(ticketId, quotationNumber).orElse(null);
    }

    /** Differs by customer id when both are known, else by name with runs of spaces collapsed. */
    private static void addName(List<FinanceDealDto.DocumentName> names, TicketSummaryDto s, String kind,
            String label, String name, Long customerId) {
        if (name == null || name.isBlank()) return;
        boolean differs = customerId != null && s.customerId() != null ? !customerId.equals(s.customerId())
            : !collapsed(name).equals(collapsed(s.customerName()));
        names.add(new FinanceDealDto.DocumentName(kind, label, name, differs));
    }

    private static String collapsed(String name) {
        return name == null ? "" : name.strip().replaceAll("\\s+", " ");
    }

    /** The money actions this caller can take right now: the ticket action list (TicketService. financeActions --
     * the same gate/readiness logic, not a second copy) narrowed to money actions, and to ADVANCE_STAGE /
     * UPDATE_STAGE only for the two money stages. */
    private List<FinanceDealDto.Action> availableActions(long ticketId, UserPrincipal actor, TicketSummaryDto s) {
        // Scope was enforced up front (requireFinanceAccess); an authorised action may have moved the deal out of it.
        var all = ticketService.financeActionsAlreadyScoped(ticketId, actor).availableActions();
        if (isSupportRecorder(actor)) {
            List<FinanceDealDto.Action> mine = new java.util.ArrayList<>(all.stream()
                .filter(a -> Set.of("DEPOSIT_PAID", "RECORD_PAYMENT", "FINAL_PAYMENT").contains(a.action()))
                .map(FinanceDealService::toAction).toList());
            if (ticketService.depositAmountEditable(ticketId, s)) {
                mine.add(new FinanceDealDto.Action("EDIT_DEPOSIT_AMOUNT", "ปรับยอดรับเงิน", null, List.of()));
            }
            return mine;
        }
        // QA-19: a manual money-stage move only ever goes FORWARD (a closed deal is not offered "move to S11").
        int current = DealStage.indexOf(s.salesStage());
        boolean anyMoneyStage = all.stream().anyMatch(a -> "ADVANCE_STAGE".equals(a.action())
            && DealStage.ACCOUNT_TARGET_STAGES.contains(a.targetStage())
            && DealStage.indexOf(a.targetStage()) > current);
        List<FinanceDealDto.Action> actions = new java.util.ArrayList<>(all.stream()
            .filter(a -> MONEY_ACTIONS.contains(a.action())
                || ("ADVANCE_STAGE".equals(a.action()) && DealStage.ACCOUNT_TARGET_STAGES.contains(a.targetStage())
                    && DealStage.indexOf(a.targetStage()) > current)
                || ("UPDATE_STAGE".equals(a.action()) && anyMoneyStage))
            .map(FinanceDealService::toAction)
            .toList());
        // Recording the invoice goes through CommissionService#createFromDeal, which is account-only and needs
        // CLOSED_PAID with no active commission -- so never offered to ceo.
        if ("account".equals(actor.role()) && ticketService.depositAmountEditable(ticketId, s)) {
            actions.add(new FinanceDealDto.Action("EDIT_DEPOSIT_AMOUNT", "ปรับยอดรับเงิน", null, List.of()));
        }
        if ("account".equals(actor.role()) && DealStage.CLOSED_PAID.equals(s.salesStage())
                && !s.commissionRecorded()) {
            actions.add(new FinanceDealDto.Action("RECORD_INVOICE", "บันทึกใบกำกับ", null, List.of()));
        }
        return actions;
    }

    private static FinanceDealDto.Action toAction(TicketActionDto a) {
        return new FinanceDealDto.Action(a.action(), a.label(), a.targetStage(), a.requiredFields());
    }

    private static FinanceDealDto.Milestone toMilestone(MoneyMilestone.Step step, String depositPolicy, boolean current) {
        return new FinanceDealDto.Milestone(step.key(), step.index(), step.label(),
            // The current step is never skipped: a งาน still on the deposit step has or had a deposit.
            !current && MoneyMilestone.isSkipped(step, depositPolicy), current);
    }

    /** Points at the existing download endpoint for the quotation's chain; that endpoint enforces its own authz. */
    private static String quotationPath(long ticketId, FinanceDealRepository.QuotationHeader q) {
        if (q.origin() != null) {
            return "/api/deal-quotations/" + q.id() + "/file?format=pdf";
        }
        if (q.pricingRequestId() != null) {
            return "/api/customer-quotations/" + q.id() + "/file?format=pdf";
        }
        return "/api/tickets/" + ticketId + "/quotations/" + q.id() + "/file?format=pdf";
    }

    private static FinanceDealDto.FileDoc toFileDoc(AttachmentDto a) {
        return new FinanceDealDto.FileDoc(a.id(), a.fileName(), a.attachType(), a.uploadedAt(), a.fileSize(),
            "/api/attachments/" + a.id() + "/file");
    }
}
