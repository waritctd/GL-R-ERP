package th.co.glr.hr.finance;

import java.math.BigDecimal;

import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import th.co.glr.hr.attachment.AttachmentDto;
import th.co.glr.hr.attachment.AttachmentRepository;
import th.co.glr.hr.audit.AuditService;
import th.co.glr.hr.auth.OversightReader;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.deposit.DepositNoticeRepository;
import th.co.glr.hr.deposit.RemainingInvoiceRepository;
import th.co.glr.hr.ticket.AttachType;
import th.co.glr.hr.ticket.CommentRequest;
import th.co.glr.hr.ticket.DealStage;
import th.co.glr.hr.ticket.MoneyMilestone;
import th.co.glr.hr.ticket.RecordPaymentRequest;
import th.co.glr.hr.ticket.TicketRepository;
import th.co.glr.hr.ticket.TicketResponses.TicketActionDto;
import th.co.glr.hr.ticket.TicketService;
import th.co.glr.hr.ticket.TicketSummaryDto;

/** Finance-only deal read and money actions (H1, owner decisions A2 + part 2). Roles: account and ceo only --
 * NOT TicketAccessPolicy.VIEWER_ROLES, so a deal's own sales rep, sales_manager, import, hr and employee are
 * all refused. */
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

    public FinanceDealService(TicketRepository tickets, FinanceDealRepository finance,
                              DepositNoticeRepository depositNotices, RemainingInvoiceRepository remainingInvoices,
                              AttachmentRepository attachments, TicketService ticketService, AuditService audit) {
        this.tickets = tickets;
        this.finance = finance;
        this.depositNotices = depositNotices;
        this.remainingInvoices = remainingInvoices;
        this.attachments = attachments;
        this.ticketService = ticketService;
        this.audit = audit;
    }

    // ── read ────────────────────────────────────────────────────────────────────────────────

    public FinanceDealDto get(long ticketId, UserPrincipal actor) {
        if (isReadOnlyViewer(actor)) {
            // D6/D7: sales_manager by role, flag holders by grant. Read gate only: no money action uses it, the view
            // offers no actions and no commission-invoice data (D11).
            tickets.findSummaryById(ticketId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบงานนี้"));
            return build(ticketId, actor, false, true);
        }
        boolean deadDealOnly = requireFinanceAccess(ticketId, actor, true);
        return build(ticketId, actor, deadDealOnly);
    }

    /** Oversight readers (sales_manager role or read-all holder) that are NOT finance roles themselves. */
    private boolean isReadOnlyViewer(UserPrincipal actor) {
        return actor != null && !ALLOWED_ROLES.contains(actor.role())
            && OversightReader.is(actor, tickets::holdsReadAllSalesGrant);
    }

    // ── money actions (each delegates, then returns the finance view) ───────────────────────

    public FinanceDealDto addComment(long ticketId, CommentRequest request, UserPrincipal actor) {
        requireFinanceAccess(ticketId, actor);
        ticketService.financeComment(ticketId, request, actor);
        return build(ticketId, actor);
    }

    public FinanceDealDto confirmDepositPaid(long ticketId, UserPrincipal actor) {
        return confirmDepositPaid(ticketId, actor, false);
    }

    public FinanceDealDto confirmDepositPaid(long ticketId, UserPrincipal actor, boolean confirmPossibleDuplicate) {
        return confirmDepositPaid(ticketId, actor, confirmPossibleDuplicate, null);
    }

    public FinanceDealDto confirmDepositPaid(long ticketId, UserPrincipal actor, boolean confirmPossibleDuplicate,
                                             BigDecimal receivedAmount) {
        requireFinanceAccess(ticketId, actor);
        ticketService.confirmDepositPaid(ticketId, actor, confirmPossibleDuplicate, receivedAmount);
        return build(ticketId, actor);
    }

    /** Corrects the confirmed deposit's amount (TicketService#editDepositAmount), audited in the same transaction. */
    @Transactional
    public FinanceDealDto editDepositAmount(long ticketId, UserPrincipal actor, BigDecimal amount) {
        requireFinanceAccess(ticketId, actor);
        var edit = ticketService.editDepositAmount(ticketId, actor, amount);
        if (edit.before().compareTo(edit.after()) != 0) {
            audit.record(actor, "DEPOSIT_AMOUNT_EDITED", "payment_receipt", edit.receiptId(),
                Map.of("ticketId", ticketId, "amount", edit.before()), Map.of("ticketId", ticketId, "amount", edit.after()));
        }
        return build(ticketId, actor);
    }

    public FinanceDealDto confirmFinalPayment(long ticketId, UserPrincipal actor) {
        return confirmFinalPayment(ticketId, actor, false);
    }

    public FinanceDealDto confirmFinalPayment(long ticketId, UserPrincipal actor, boolean confirmPossibleDuplicate) {
        requireFinanceAccess(ticketId, actor);
        ticketService.confirmFinalPayment(ticketId, actor, confirmPossibleDuplicate);
        return build(ticketId, actor);
    }

    public FinanceDealDto recordPayment(long ticketId, RecordPaymentRequest request, UserPrincipal actor) {
        return recordPayment(ticketId, request, actor, false);
    }

    public FinanceDealDto recordPayment(long ticketId, RecordPaymentRequest request, UserPrincipal actor,
                                        boolean confirmPossibleDuplicate) {
        requireFinanceAccess(ticketId, actor);
        ticketService.recordPayment(ticketId, request, actor, confirmPossibleDuplicate);
        return build(ticketId, actor);
    }

    public FinanceDealDto confirmCloseReady(long ticketId, UserPrincipal actor) {
        requireFinanceAccess(ticketId, actor);
        ticketService.confirmCloseReady(ticketId, actor);
        return build(ticketId, actor);
    }

    public FinanceDealDto revokeCloseConfirmation(long ticketId, String note, UserPrincipal actor) {
        requireFinanceAccess(ticketId, actor);
        ticketService.financeRevokeCloseConfirmation(ticketId, note, actor);
        return build(ticketId, actor);
    }

    public FinanceDealDto updateStage(long ticketId, String stage, String note, UserPrincipal actor) {
        requireFinanceAccess(ticketId, actor);
        ticketService.financeUpdateStage(ticketId, stage, note, actor);
        return build(ticketId, actor);
    }

    // ── access + assembly ───────────────────────────────────────────────────────────────────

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
        if (actor == null || !ALLOWED_ROLES.contains(actor.role())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        tickets.findSummaryById(ticketId)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบงานนี้"));
        if ("account".equals(actor.role()) && !tickets.isInAccountScope(ticketId)) {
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

        var current = MoneyMilestone.of(s.salesStage());
        List<FinanceDealDto.Milestone> track = MoneyMilestone.TRACK.stream()
            .map(step -> toMilestone(step, s.depositPolicy(), current.isPresent() && current.get().index() == step.index()))
            .toList();
        FinanceDealDto.Milestone currentMilestone = track.stream().filter(FinanceDealDto.Milestone::current)
            .findFirst().orElse(null);

        var quotation = finance.findPayableQuotation(ticketId);
        List<FinanceDealDto.Item> items = quotation.map(q -> finance.findQuotationItems(q.id()))
            .filter(list -> !list.isEmpty())
            .orElseGet(() -> finance.findTicketItemsAtApprovedPrice(ticketId));

        var payments = tickets.findReceiptsByTicket(ticketId).stream()
            .map(r -> new FinanceDealDto.Payment(r.receiptId(), r.kind(), r.amount(), r.currency(), r.receivedAt(),
                r.receiptRef(), r.note(), r.depositNoticeId(), r.recordedByName(), r.source()))
            .toList();
        var money = new FinanceDealDto.Money(s.amountPayable(), tickets.payableAmountExVat(ticketId), s.amountPaid(), s.amountOutstanding(),
            s.depositPolicy(), s.paymentStatus(), s.paymentStage(), s.fulfillmentStatus(),
            s.paymentDueDate(), s.paymentDueBasis(), s.paymentDueCreditDays(), s.overdue(),
            s.closeConfirmedAt(), s.invoiceOnFile(), s.commissionRecorded(), FinanceDealDto.INCLUDING_VAT, payments);

        List<AttachmentDto> files = attachments.findByTicketId(ticketId, true, !readOnlyViewer || "sales_manager".equals(actor.role()));
        var documents = new FinanceDealDto.Documents(
            quotation.map(q -> new FinanceDealDto.QuotationDoc(q.id(), q.number(), q.status(), q.totalAmount(),
                FinanceDealDto.EXCLUDING_VAT, q.currency(), q.issuedAt(), q.acceptedAt(),
                deadDealOnly ? null : quotationPath(ticketId, q))).orElse(null),
            depositNotices.findByTicket(ticketId).stream().filter(d -> !"DRAFT".equals(d.status()))
                .map(d -> new FinanceDealDto.DepositNoticeDoc(d.id(), d.docNumber(), d.version(), d.status(),
                    d.issueDate(), d.depositAmount(), d.totalPayable(), FinanceDealDto.INCLUDING_VAT,
                    "/api/deposit-notices/" + d.id() + "/file", d.customerName()))
                .toList(),
            remainingInvoices.findByTicket(ticketId).stream().filter(r -> !"DRAFT".equals(r.status()))
                .map(r -> new FinanceDealDto.RemainingInvoiceDoc(r.id(), r.docNumber(), r.version(), r.status(),
                    r.docDate(), r.grandTotal(), FinanceDealDto.INCLUDING_VAT,
                    "/api/remaining-invoices/" + r.id() + "/file?format=pdf"))
                .toList(),
            files.stream().filter(a -> AttachType.INVOICE.equals(a.attachType())).map(FinanceDealService::toFileDoc).toList(),
            finance.findLiveBillingNotesForTicket(ticketId),
            files.stream().filter(a -> AttachType.PO.equals(a.attachType())).map(FinanceDealService::toFileDoc).toList(),
            files.stream().filter(a -> CONTRACT_TYPES.contains(a.attachType())).map(FinanceDealService::toFileDoc).toList());

        return new FinanceDealDto(s.id(), s.code(), s.title(), s.salesStage(), s.lifecycle(), s.status(),
            currentMilestone, track, s.customerName(), s.customerId(), s.projectName(), s.contactName(),
            items, money, documents, finance.findComments(ticketId), readOnlyViewer ? List.of() : availableActions(ticketId, actor, s),
            readOnlyViewer ? null : finance.findCommissionInvoice(ticketId).orElse(null));
    }

    /** The money actions this caller can take right now: the ticket action list (TicketService. financeActions --
     * the same gate/readiness logic, not a second copy) narrowed to money actions, and to ADVANCE_STAGE /
     * UPDATE_STAGE only for the two money stages. */
    private List<FinanceDealDto.Action> availableActions(long ticketId, UserPrincipal actor, TicketSummaryDto s) {
        // Scope was enforced up front (requireFinanceAccess); an authorised action may have moved the deal out of it.
        var all = ticketService.financeActionsAlreadyScoped(ticketId, actor).availableActions();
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
            actions.add(new FinanceDealDto.Action("EDIT_DEPOSIT_AMOUNT", "แก้ยอดรับมัดจำ", null, List.of()));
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
            MoneyMilestone.isSkipped(step, depositPolicy), current);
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
