package th.co.glr.hr.ticket;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonProperty;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Set;

public record TicketSummaryDto(
    long id,
    String code,
    String type,
    String title,
    String status,
    String priority,
    long createdById,
    String createdByName,
    Long assignedToId,
    String assignedToName,
    String customerName,
    Long customerId,
    Long projectId,
    String projectName,
    Long contactId,
    String contactName,
    String note,
    Instant createdAt,
    Instant updatedAt,
    Instant closedAt,
    int itemCount,
    boolean hasEdits,
    String paymentStatus,
    String fulfillmentStatus,
    // Deal pipeline (V50): one ticket = one deal running the 14-stage journey.
    String salesStage,
    String lostReason,
    Instant lostAt,
    Instant stageUpdatedAt,
    // Deal lifecycle and policy fields (V51): lifecycle gates mutations, policy fields drive
    // tender/deposit/entry-channel workflow choices.
    String lifecycle,
    String tenderRequirement,
    String depositPolicy,
    String depositPolicyReason,
    String entryChannel,
    LocalDate billingDate,
    LocalDate dueDate,
    Integer creditTermDays,
    LocalDate lastFollowUpAt,
    LocalDate nextFollowUpAt,
    String paymentStage,
    BigDecimal amountPayable,
    BigDecimal amountPaid,
    BigDecimal amountOutstanding,
    boolean overdue,
    /** ฝ่ายบัญชี's close confirmation; non-null means the deal is awaiting CEO verification. */
    Instant closeConfirmedAt,
    String closeConfirmedByName,
    /** An INVOICE attachment is on file — a prerequisite for confirming the close. */
    boolean invoiceOnFile,
    /** Why the opportunity went away (V57). Distinct from lostReason. */
    String cancelReason,
    Instant cancelledAt,
    // Deal tracking fields (V83, Slice B1 "kill the weekly report" — handoff 103).
    /** Rep-set override, or null to use {@link WinProbabilityDefaults#defaultFor(String)}. */
    Integer winProbabilityOverride,
    String designerName,
    String ownerName,
    String buyerName,
    /**
     * Computed, not stored: true when this deal is quiet under {@code ticket.QuietRule} — ACTIVE, not in
     * deliver &amp; collect, and untouched (activity, stage change, quotation issue) for 14 days by default.
     */
    boolean stale,
    /**
     * A live {@code SALE} commission already exists for this deal — the same question {@code
     * CommissionService.createFromDeal}'s duplicate guard asks ({@code
     * CommissionRepository.hasActiveCommissionForTicket}), served here so the accountant's
     * worklist ({@code accountActions.js#nextAccountAction}) stops guessing whether a {@code
     * CLOSED_PAID} deal still needs its commission recorded and permanently over-counting its
     * backlog.
     *
     * <p>Deliberate disclosure decision: this exposes only the EXISTENCE of a commission to any
     * ticket reader, never an amount — amounts stay behind {@code CommissionController's}
     * role check, which the {@code account} role has no route through ({@code
     * canListCommissionRecords = ['sales','sales_manager','ceo']}). {@link #invoiceOnFile} is
     * the existing precedent for a boolean derived from a related table on this DTO.
     */
    boolean commissionRecorded,
    /**
     * When this deal was last reopened after being marked lost, or {@code null} if it has never
     * been lost (V58, {@code sales.ticket.reopened_at}). Written by {@link
     * TicketRepository#clearDealLost}, which — per its own Javadoc and {@code
     * V58__audit_trail_integrity.sql} — deliberately leaves {@link #lostReason} readable across a
     * reopen instead of nulling it out, so {@code lostReason != null} no longer means "currently
     * lost". {@code reopenedAt != null} (equivalently {@code reopenCount > 0}) is what actually
     * distinguishes a live reopened deal from one still sitting CLOSED_LOST; {@link #lifecycle} is
     * the authoritative current state either way.
     */
    Instant reopenedAt,
    /** Times this deal has been reopened after being marked lost (V58, sales.ticket.reopen_count, INTEGER NOT NULL
     * DEFAULT 0). 0 for a deal that has never been lost-then-reopened. See #reopenedAt. */
    int reopenCount,
    /**
     * V193 {@code sales.ticket.quotation_only} — PROVENANCE ONLY: {@code true} when the deal was
     * created from {@code /quotations/new} (quotation first). It does not hide the deal from the
     * pipeline — the deal is listed, counted and movable like any other, and nothing in the backend
     * reads this flag. Cleared best-effort when the order is confirmed from a direct quotation
     * ({@code DealQuotationService#confirmOrderFromDirectQuotation}).
     */
    boolean quotationOnly,
    /**
     * The date the balance is DUE, derived from the payable quotation's own terms — NOT the stored
     * billing {@link #dueDate} column, which stays as the CEO's billing-tab value. {@code null}
     * when there is no structured term (legacy / PCR / no quotation) OR the deal has not been fully
     * delivered yet (then {@link #paymentDueBasis} still says which term applies, so a UI can say
     * "waiting for delivery"). Basis: credit N days counted from the date the deal became FULLY
     * delivered, or that delivery date itself for "ชำระเมื่อ/ก่อนส่งมอบ". Bangkok calendar date.
     * {@link #overdue} is computed from this, never from {@link #dueDate}; an unpaid deposit is
     * never overdue.
     */
    LocalDate paymentDueDate,
    /** {@code CREDIT_FROM_DELIVERY} or {@code ON_DELIVERY}; {@code null} exactly when the quotation has no structured term. */
    String paymentDueBasis,
    /** The N of {@code CREDIT_FROM_DELIVERY}; {@code null} for any other basis. */
    Integer paymentDueCreditDays,
    /**
     * The NEWEST live {@code DEAL_DIRECT} quotation on this deal ({@code {id, number, docStatus,
     * recipientType}}), or {@code null} when there is none. Filled by {@code
     * TicketRepository#enrichSummaries} for list rows AND the single-deal read — the deal page's CTA
     * cascade and the {@code /quotations/new} deal picker key on it. See
     * {@link LiveDirectQuotationDto} for the one "live" definition.
     */
    LiveDirectQuotationDto liveDirectQuotation,
    /**
     * The recipients this deal has a quotation addressed to (a subset of
     * {@code QuotationRecipient.ADDRESSABLE}, plus legacy {@code UNSPECIFIED}); never null, empty
     * when nobody has been quoted. Filled by {@code TicketRepository#enrichSummaries}.
     *
     * <p>The fact behind the three quote stages. It rides on the summary rather than being read
     * inside the gate because {@code TicketService#stageDecisions} loops every gate over all
     * fifteen stages — a repository call in a gate turns one query into fifteen, which {@code
     * TicketActionsQueryCountIntegrationTest}'s statement budget catches. Carried by the statement
     * that already fetches {@link #commissionRecorded} and {@link #liveDirectQuotation}, so it costs
     * no extra round trip.
     *
     * <p>Server-side fact only, hidden from JSON: un-ignore it when a screen needs it and mirror it
     * in {@code mockApi.js}'s ticket summary at the same time.
     */
    @JsonIgnore
    Set<String> quotedRecipients,
    /**
     * What the customer is asked to pay NOW as the deposit: the VAT-inclusive {@code total_payable}
     * of the newest ISSUED deposit notice, while the deal is waiting on it
     * ({@code paymentStatus = DEPOSIT_NOTICE_ISSUED}); {@code null} otherwise. Account's รอรับมัดจำ
     * tile shows this rather than the whole-deal {@link #amountOutstanding}. Filled by
     * {@code TicketRepository#enrichSummaries} in the same statement as {@link #commissionRecorded};
     * nulled by {@link #withoutMoney()} (it is customer pricing).
     */
    BigDecimal depositDue,
    /**
     * Who typed the deal in ({@code sales.ticket.keyed_by}, V202): the actor on every new deal, equal
     * to {@link #createdById} when the owner keyed it herself; null only on rows from before V202. The keyer passes every owner access check
     * ({@link DealOwnership}); commission and notifications stay on {@link #createdById}.
     */
    Long keyedById,
    /**
     * Movement-range facts for {@code GET /api/tickets?movementFrom&movementTo} (Bangkok calendar days, inclusive):
     * a STAGE_CHANGED ticket_event / a deal_activity falls inside the range. Both false when the range is absent.
     * {@link #lastActivityAt} is the latest deal_activity date (null if none) and is always served.
     */
    boolean stageChangedInRange,
    boolean activityInRange,
    LocalDate lastActivityAt,
    /**
     * V220 {@code sales.ticket.pause_return_on} — วันที่จะกลับมาดู, the date a paused (ON_HOLD / DORMANT) deal comes
     * back into its owner's ควรตามต่อ (Asia/Bangkok date, {@code QuietRule#returningSql}). Null when the pause named
     * no date, and cleared on resume. Only meaningful while the deal is paused.
     */
    LocalDate pauseReturnOn,
    /**
     * V220 {@code sales.ticket.estimated_value} — มูลค่าโดยประมาณ (THB) the rep typed (create dialog / tracking edit).
     * The board and forecast fall back to it last (quotation → imported_value → this). Nulled by
     * {@link #withoutMoney()}: it is a selling figure.
     */
    BigDecimal estimatedValue,
    /**
     * V209 {@code sales.ticket.expected_quarter} — คาดปิด, the quarter the rep expects to close ({@code YYYY-Qn}): the
     * same column the board already serves as {@code BoardDeal.expectedQuarter}. Null when the rep never set one.
     * Withheld by {@link #withoutMoney()} (slice 6.3): the import role could not read it anywhere before, so its view is
     * not widened.
     */
    String expectedQuarter,
    /**
     * Where this deal's money came from, for the finance worklist's chip (slice 6.3): {@code EXPRESS} when EVERY
     * {@code sales.payment_receipt} row came from account's Express file ({@code source = 'EXPRESS'}, V213) or was typed
     * by hand and later linked to an Express document ({@code express_doc_no}, V214); {@code MANUAL} when none did;
     * {@code TAX_INVOICE} when every receipt is the money of a confirmed round tax invoice (V236); with a tax invoice
     * among other sources the sources present joined by '+' ({@code MANUAL+TAX_INVOICE}); {@code MIXED} when
     * Express and hand-typed receipts mix; {@code null} when the deal has no receipt at all. Computed by
     * {@code TicketRepository#enrichSummaries} in the statement that already carries the rest of the enrichment (no
     * query per row). Withheld by {@link #withoutMoney()}: it describes received money.
     */
    String receiptSource,
    /**
     * V204 {@code sales.ticket.parent_ticket_id} (kind: V231): the root deal this one is linked under (a bid-split child or an
     * add-on order), or null for a top-level deal. {@link #parentCode} is that deal's code, {@link #childKind} is
     * {@code BID_SPLIT} or {@code ADD_ON} (null exactly when there is no parent).
     */
    Long parentTicketId,
    String parentCode,
    String childKind,
    /**
     * How many add-on orders (สั่งเพิ่ม) the deal's root already has: the confirm sheet names the next one
     * {@code <root code>-<addOnCount + 2>}; the server still assigns the number. 0 on a deal with none.
     */
    int addOnCount,
    /**
     * The project fold ({@code ProjectFold}, {@code GET /api/tickets?fold=project}): orders the row stands for, how many
     * are open, and every order's code (root first). 1 / 1 / empty on a row that is not folded.
     */
    int orderCount,
    int openOrderCount,
    List<String> orderCodes,
    /**
     * The AWARDED buyer (owner rule #65: the customer comes from the quotation): the customer of the party of the deal's
     * live quotation whose party is AWARDED, read at list time ({@link TicketRepository#AWARDED_BUYER_SQL}); null when
     * no party is awarded yet (the row then shows {@link #customerName}). On a project row ({@code ProjectFold}) it is
     * the first order's awarded buyer, with " +N" when the project's other orders were awarded to N other buyers.
     */
    String awardedBuyerName,
    /**
     * งานไม่เก็บมัดจำ: a policy that bypasses the deposit notice, no deposit taken outside the portal
     * ({@link TicketRepository#depositTakenOutsidePortal}) AND no DEPOSIT receipt. Policy alone is not enough. The one
     * server definition, filled by {@code TicketRepository#enrichSummaries}; {@code MoneyMilestone#of} reads it.
     * False on a {@link #withoutMoney()} copy (it depends on received money).
     */
    boolean noDeposit,
    /**
     * The Asia/Bangkok date this งาน finished (spec 0035, {@link FinishedRule}): lost, cancelled, or delivered / closed
     * (its latest tax invoice date). Null while it is still work to do. Derived in the list and detail statement, never
     * stored. A date only, so {@link #withoutMoney()} keeps it.
     */
    LocalDate finishedOn
) {
    /** The shape before the project fold: one order, no codes. */
    public TicketSummaryDto(
        long id,
        String code,
        String type,
        String title,
        String status,
        String priority,
        long createdById,
        String createdByName,
        Long assignedToId,
        String assignedToName,
        String customerName,
        Long customerId,
        Long projectId,
        String projectName,
        Long contactId,
        String contactName,
        String note,
        Instant createdAt,
        Instant updatedAt,
        Instant closedAt,
        int itemCount,
        boolean hasEdits,
        String paymentStatus,
        String fulfillmentStatus,
        String salesStage,
        String lostReason,
        Instant lostAt,
        Instant stageUpdatedAt,
        String lifecycle,
        String tenderRequirement,
        String depositPolicy,
        String depositPolicyReason,
        String entryChannel,
        LocalDate billingDate,
        LocalDate dueDate,
        Integer creditTermDays,
        LocalDate lastFollowUpAt,
        LocalDate nextFollowUpAt,
        String paymentStage,
        BigDecimal amountPayable,
        BigDecimal amountPaid,
        BigDecimal amountOutstanding,
        boolean overdue,
        Instant closeConfirmedAt,
        String closeConfirmedByName,
        boolean invoiceOnFile,
        String cancelReason,
        Instant cancelledAt,
        Integer winProbabilityOverride,
        String designerName,
        String ownerName,
        String buyerName,
        boolean stale,
        boolean commissionRecorded,
        Instant reopenedAt,
        int reopenCount,
        boolean quotationOnly,
        LocalDate paymentDueDate,
        String paymentDueBasis,
        Integer paymentDueCreditDays,
        LiveDirectQuotationDto liveDirectQuotation,
        Set<String> quotedRecipients,
        BigDecimal depositDue,
        Long keyedById,
        boolean stageChangedInRange,
        boolean activityInRange,
        LocalDate lastActivityAt,
        LocalDate pauseReturnOn,
        BigDecimal estimatedValue,
        String expectedQuarter,
        String receiptSource,
        Long parentTicketId,
        String parentCode,
        String childKind,
        int addOnCount
    ) {
        this(id, code, type, title, status, priority, createdById, createdByName, assignedToId, assignedToName, customerName, customerId, projectId, projectName, contactId, contactName, note, createdAt, updatedAt, closedAt, itemCount, hasEdits, paymentStatus, fulfillmentStatus, salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle, tenderRequirement, depositPolicy, depositPolicyReason, entryChannel, billingDate, dueDate, creditTermDays, lastFollowUpAt, nextFollowUpAt, paymentStage, amountPayable, amountPaid, amountOutstanding, overdue, closeConfirmedAt, closeConfirmedByName, invoiceOnFile, cancelReason, cancelledAt, winProbabilityOverride, designerName, ownerName, buyerName, stale, commissionRecorded, reopenedAt, reopenCount, quotationOnly, paymentDueDate, paymentDueBasis, paymentDueCreditDays, liveDirectQuotation, quotedRecipients, depositDue, keyedById, stageChangedInRange, activityInRange, lastActivityAt, pauseReturnOn, estimatedValue, expectedQuarter, receiptSource, parentTicketId, parentCode, childKind, addOnCount, 1, 1, List.of(), null, false, null);
    }

    /** The shape before {@link #addOnCount}: it defaults to 0. */
    public TicketSummaryDto(
        long id, String code, String type, String title, String status, String priority,
        long createdById, String createdByName, Long assignedToId, String assignedToName,
        String customerName, Long customerId, Long projectId, String projectName,
        Long contactId, String contactName, String note,
        Instant createdAt, Instant updatedAt, Instant closedAt, int itemCount, boolean hasEdits,
        String paymentStatus, String fulfillmentStatus,
        String salesStage, String lostReason, Instant lostAt, Instant stageUpdatedAt,
        String lifecycle, String tenderRequirement, String depositPolicy, String depositPolicyReason,
        String entryChannel, LocalDate billingDate, LocalDate dueDate, Integer creditTermDays,
        LocalDate lastFollowUpAt, LocalDate nextFollowUpAt, String paymentStage,
        BigDecimal amountPayable, BigDecimal amountPaid, BigDecimal amountOutstanding, boolean overdue,
        Instant closeConfirmedAt, String closeConfirmedByName, boolean invoiceOnFile,
        String cancelReason, Instant cancelledAt,
        Integer winProbabilityOverride, String designerName, String ownerName, String buyerName,
        boolean stale, boolean commissionRecorded, Instant reopenedAt, int reopenCount,
        boolean quotationOnly, LocalDate paymentDueDate, String paymentDueBasis,
        Integer paymentDueCreditDays, LiveDirectQuotationDto liveDirectQuotation,
        Set<String> quotedRecipients, BigDecimal depositDue, Long keyedById,
        boolean stageChangedInRange, boolean activityInRange, LocalDate lastActivityAt, LocalDate pauseReturnOn,
        BigDecimal estimatedValue, String expectedQuarter, String receiptSource,
        Long parentTicketId, String parentCode, String childKind
    ) {
        this(id, code, type, title, status, priority, createdById, createdByName, assignedToId,
            assignedToName, customerName, customerId, projectId, projectName, contactId, contactName,
            note, createdAt, updatedAt, closedAt, itemCount, hasEdits, paymentStatus, fulfillmentStatus,
            salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle, tenderRequirement, depositPolicy,
            depositPolicyReason, entryChannel, billingDate, dueDate, creditTermDays, lastFollowUpAt,
            nextFollowUpAt, paymentStage, amountPayable, amountPaid, amountOutstanding, overdue,
            closeConfirmedAt, closeConfirmedByName, invoiceOnFile, cancelReason, cancelledAt,
            winProbabilityOverride, designerName, ownerName, buyerName, stale, commissionRecorded,
            reopenedAt, reopenCount, quotationOnly, paymentDueDate, paymentDueBasis,
            paymentDueCreditDays, liveDirectQuotation, quotedRecipients, depositDue, keyedById,
            stageChangedInRange, activityInRange, lastActivityAt, pauseReturnOn, estimatedValue,
            expectedQuarter, receiptSource, parentTicketId, parentCode, childKind, 0, 1, 1, List.of(), null, false, null);
    }

    /** The shape before {@link #parentTicketId} / {@link #parentCode} / {@link #childKind}: all default to {@code null}. */
    public TicketSummaryDto(
        long id, String code, String type, String title, String status, String priority,
        long createdById, String createdByName, Long assignedToId, String assignedToName,
        String customerName, Long customerId, Long projectId, String projectName,
        Long contactId, String contactName, String note,
        Instant createdAt, Instant updatedAt, Instant closedAt, int itemCount, boolean hasEdits,
        String paymentStatus, String fulfillmentStatus,
        String salesStage, String lostReason, Instant lostAt, Instant stageUpdatedAt,
        String lifecycle, String tenderRequirement, String depositPolicy, String depositPolicyReason,
        String entryChannel, LocalDate billingDate, LocalDate dueDate, Integer creditTermDays,
        LocalDate lastFollowUpAt, LocalDate nextFollowUpAt, String paymentStage,
        BigDecimal amountPayable, BigDecimal amountPaid, BigDecimal amountOutstanding, boolean overdue,
        Instant closeConfirmedAt, String closeConfirmedByName, boolean invoiceOnFile,
        String cancelReason, Instant cancelledAt,
        Integer winProbabilityOverride, String designerName, String ownerName, String buyerName,
        boolean stale, boolean commissionRecorded, Instant reopenedAt, int reopenCount,
        boolean quotationOnly, LocalDate paymentDueDate, String paymentDueBasis,
        Integer paymentDueCreditDays, LiveDirectQuotationDto liveDirectQuotation,
        Set<String> quotedRecipients, BigDecimal depositDue, Long keyedById,
        boolean stageChangedInRange, boolean activityInRange, LocalDate lastActivityAt, LocalDate pauseReturnOn,
        BigDecimal estimatedValue, String expectedQuarter, String receiptSource
    ) {
        this(id, code, type, title, status, priority, createdById, createdByName, assignedToId,
            assignedToName, customerName, customerId, projectId, projectName, contactId, contactName,
            note, createdAt, updatedAt, closedAt, itemCount, hasEdits, paymentStatus, fulfillmentStatus,
            salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle, tenderRequirement, depositPolicy,
            depositPolicyReason, entryChannel, billingDate, dueDate, creditTermDays, lastFollowUpAt,
            nextFollowUpAt, paymentStage, amountPayable, amountPaid, amountOutstanding, overdue,
            closeConfirmedAt, closeConfirmedByName, invoiceOnFile, cancelReason, cancelledAt,
            winProbabilityOverride, designerName, ownerName, buyerName, stale, commissionRecorded,
            reopenedAt, reopenCount, quotationOnly, paymentDueDate, paymentDueBasis,
            paymentDueCreditDays, liveDirectQuotation, quotedRecipients, depositDue, keyedById,
            stageChangedInRange, activityInRange, lastActivityAt, pauseReturnOn, estimatedValue,
            expectedQuarter, receiptSource, null, null, null, 0);
    }

    /** The shape before {@link #expectedQuarter} / {@link #receiptSource}: both default to {@code null}. */
    public TicketSummaryDto(
        long id, String code, String type, String title, String status, String priority,
        long createdById, String createdByName, Long assignedToId, String assignedToName,
        String customerName, Long customerId, Long projectId, String projectName,
        Long contactId, String contactName, String note,
        Instant createdAt, Instant updatedAt, Instant closedAt, int itemCount, boolean hasEdits,
        String paymentStatus, String fulfillmentStatus,
        String salesStage, String lostReason, Instant lostAt, Instant stageUpdatedAt,
        String lifecycle, String tenderRequirement, String depositPolicy, String depositPolicyReason,
        String entryChannel, LocalDate billingDate, LocalDate dueDate, Integer creditTermDays,
        LocalDate lastFollowUpAt, LocalDate nextFollowUpAt, String paymentStage,
        BigDecimal amountPayable, BigDecimal amountPaid, BigDecimal amountOutstanding, boolean overdue,
        Instant closeConfirmedAt, String closeConfirmedByName, boolean invoiceOnFile,
        String cancelReason, Instant cancelledAt,
        Integer winProbabilityOverride, String designerName, String ownerName, String buyerName,
        boolean stale, boolean commissionRecorded, Instant reopenedAt, int reopenCount,
        boolean quotationOnly, LocalDate paymentDueDate, String paymentDueBasis,
        Integer paymentDueCreditDays, LiveDirectQuotationDto liveDirectQuotation,
        Set<String> quotedRecipients, BigDecimal depositDue, Long keyedById,
        boolean stageChangedInRange, boolean activityInRange, LocalDate lastActivityAt, LocalDate pauseReturnOn,
        BigDecimal estimatedValue
    ) {
        this(id, code, type, title, status, priority, createdById, createdByName, assignedToId,
            assignedToName, customerName, customerId, projectId, projectName, contactId, contactName,
            note, createdAt, updatedAt, closedAt, itemCount, hasEdits, paymentStatus, fulfillmentStatus,
            salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle, tenderRequirement, depositPolicy,
            depositPolicyReason, entryChannel, billingDate, dueDate, creditTermDays, lastFollowUpAt,
            nextFollowUpAt, paymentStage, amountPayable, amountPaid, amountOutstanding, overdue,
            closeConfirmedAt, closeConfirmedByName, invoiceOnFile, cancelReason, cancelledAt,
            winProbabilityOverride, designerName, ownerName, buyerName, stale, commissionRecorded,
            reopenedAt, reopenCount, quotationOnly, paymentDueDate, paymentDueBasis,
            paymentDueCreditDays, liveDirectQuotation, quotedRecipients, depositDue, keyedById,
            stageChangedInRange, activityInRange, lastActivityAt, pauseReturnOn, estimatedValue, null, null);
    }

    /** The shape before {@link #estimatedValue}: it defaults to {@code null}. */
    public TicketSummaryDto(
        long id, String code, String type, String title, String status, String priority,
        long createdById, String createdByName, Long assignedToId, String assignedToName,
        String customerName, Long customerId, Long projectId, String projectName,
        Long contactId, String contactName, String note,
        Instant createdAt, Instant updatedAt, Instant closedAt, int itemCount, boolean hasEdits,
        String paymentStatus, String fulfillmentStatus,
        String salesStage, String lostReason, Instant lostAt, Instant stageUpdatedAt,
        String lifecycle, String tenderRequirement, String depositPolicy, String depositPolicyReason,
        String entryChannel, LocalDate billingDate, LocalDate dueDate, Integer creditTermDays,
        LocalDate lastFollowUpAt, LocalDate nextFollowUpAt, String paymentStage,
        BigDecimal amountPayable, BigDecimal amountPaid, BigDecimal amountOutstanding, boolean overdue,
        Instant closeConfirmedAt, String closeConfirmedByName, boolean invoiceOnFile,
        String cancelReason, Instant cancelledAt,
        Integer winProbabilityOverride, String designerName, String ownerName, String buyerName,
        boolean stale, boolean commissionRecorded, Instant reopenedAt, int reopenCount,
        boolean quotationOnly, LocalDate paymentDueDate, String paymentDueBasis,
        Integer paymentDueCreditDays, LiveDirectQuotationDto liveDirectQuotation,
        Set<String> quotedRecipients, BigDecimal depositDue, Long keyedById,
        boolean stageChangedInRange, boolean activityInRange, LocalDate lastActivityAt, LocalDate pauseReturnOn
    ) {
        this(id, code, type, title, status, priority, createdById, createdByName, assignedToId,
            assignedToName, customerName, customerId, projectId, projectName, contactId, contactName,
            note, createdAt, updatedAt, closedAt, itemCount, hasEdits, paymentStatus, fulfillmentStatus,
            salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle, tenderRequirement, depositPolicy,
            depositPolicyReason, entryChannel, billingDate, dueDate, creditTermDays, lastFollowUpAt,
            nextFollowUpAt, paymentStage, amountPayable, amountPaid, amountOutstanding, overdue,
            closeConfirmedAt, closeConfirmedByName, invoiceOnFile, cancelReason, cancelledAt,
            winProbabilityOverride, designerName, ownerName, buyerName, stale, commissionRecorded,
            reopenedAt, reopenCount, quotationOnly, paymentDueDate, paymentDueBasis,
            paymentDueCreditDays, liveDirectQuotation, quotedRecipients, depositDue, keyedById,
            stageChangedInRange, activityInRange, lastActivityAt, pauseReturnOn, null);
    }

    /** The shape before {@link #pauseReturnOn}: it defaults to {@code null}. */
    public TicketSummaryDto(
        long id, String code, String type, String title, String status, String priority,
        long createdById, String createdByName, Long assignedToId, String assignedToName,
        String customerName, Long customerId, Long projectId, String projectName,
        Long contactId, String contactName, String note,
        Instant createdAt, Instant updatedAt, Instant closedAt, int itemCount, boolean hasEdits,
        String paymentStatus, String fulfillmentStatus,
        String salesStage, String lostReason, Instant lostAt, Instant stageUpdatedAt,
        String lifecycle, String tenderRequirement, String depositPolicy, String depositPolicyReason,
        String entryChannel, LocalDate billingDate, LocalDate dueDate, Integer creditTermDays,
        LocalDate lastFollowUpAt, LocalDate nextFollowUpAt, String paymentStage,
        BigDecimal amountPayable, BigDecimal amountPaid, BigDecimal amountOutstanding, boolean overdue,
        Instant closeConfirmedAt, String closeConfirmedByName, boolean invoiceOnFile,
        String cancelReason, Instant cancelledAt,
        Integer winProbabilityOverride, String designerName, String ownerName, String buyerName,
        boolean stale, boolean commissionRecorded, Instant reopenedAt, int reopenCount,
        boolean quotationOnly, LocalDate paymentDueDate, String paymentDueBasis,
        Integer paymentDueCreditDays, LiveDirectQuotationDto liveDirectQuotation,
        Set<String> quotedRecipients, BigDecimal depositDue, Long keyedById,
        boolean stageChangedInRange, boolean activityInRange, LocalDate lastActivityAt
    ) {
        this(id, code, type, title, status, priority, createdById, createdByName, assignedToId,
            assignedToName, customerName, customerId, projectId, projectName, contactId, contactName,
            note, createdAt, updatedAt, closedAt, itemCount, hasEdits, paymentStatus, fulfillmentStatus,
            salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle, tenderRequirement, depositPolicy,
            depositPolicyReason, entryChannel, billingDate, dueDate, creditTermDays, lastFollowUpAt,
            nextFollowUpAt, paymentStage, amountPayable, amountPaid, amountOutstanding, overdue,
            closeConfirmedAt, closeConfirmedByName, invoiceOnFile, cancelReason, cancelledAt,
            winProbabilityOverride, designerName, ownerName, buyerName, stale, commissionRecorded,
            reopenedAt, reopenCount, quotationOnly, paymentDueDate, paymentDueBasis,
            paymentDueCreditDays, liveDirectQuotation, quotedRecipients, depositDue, keyedById,
            stageChangedInRange, activityInRange, lastActivityAt, null);
    }

    /** The shape before {@link #keyedById}: it defaults to {@code null}. */
    public TicketSummaryDto(
        long id, String code, String type, String title, String status, String priority,
        long createdById, String createdByName, Long assignedToId, String assignedToName,
        String customerName, Long customerId, Long projectId, String projectName,
        Long contactId, String contactName, String note,
        Instant createdAt, Instant updatedAt, Instant closedAt, int itemCount, boolean hasEdits,
        String paymentStatus, String fulfillmentStatus,
        String salesStage, String lostReason, Instant lostAt, Instant stageUpdatedAt,
        String lifecycle, String tenderRequirement, String depositPolicy, String depositPolicyReason,
        String entryChannel, LocalDate billingDate, LocalDate dueDate, Integer creditTermDays,
        LocalDate lastFollowUpAt, LocalDate nextFollowUpAt, String paymentStage,
        BigDecimal amountPayable, BigDecimal amountPaid, BigDecimal amountOutstanding, boolean overdue,
        Instant closeConfirmedAt, String closeConfirmedByName, boolean invoiceOnFile,
        String cancelReason, Instant cancelledAt,
        Integer winProbabilityOverride, String designerName, String ownerName, String buyerName,
        boolean stale, boolean commissionRecorded, Instant reopenedAt, int reopenCount,
        boolean quotationOnly, LocalDate paymentDueDate, String paymentDueBasis,
        Integer paymentDueCreditDays, LiveDirectQuotationDto liveDirectQuotation,
        Set<String> quotedRecipients, BigDecimal depositDue
    ) {
        this(id, code, type, title, status, priority, createdById, createdByName, assignedToId,
            assignedToName, customerName, customerId, projectId, projectName, contactId, contactName,
            note, createdAt, updatedAt, closedAt, itemCount, hasEdits, paymentStatus, fulfillmentStatus,
            salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle, tenderRequirement, depositPolicy,
            depositPolicyReason, entryChannel, billingDate, dueDate, creditTermDays, lastFollowUpAt,
            nextFollowUpAt, paymentStage, amountPayable, amountPaid, amountOutstanding, overdue,
            closeConfirmedAt, closeConfirmedByName, invoiceOnFile, cancelReason, cancelledAt,
            winProbabilityOverride, designerName, ownerName, buyerName, stale, commissionRecorded,
            reopenedAt, reopenCount, quotationOnly, paymentDueDate, paymentDueBasis,
            paymentDueCreditDays, liveDirectQuotation, quotedRecipients, depositDue, null, false, false, null);
    }

    /** The shape before {@link #depositDue}: it defaults to {@code null}. */
    public TicketSummaryDto(
        long id, String code, String type, String title, String status, String priority,
        long createdById, String createdByName, Long assignedToId, String assignedToName,
        String customerName, Long customerId, Long projectId, String projectName,
        Long contactId, String contactName, String note,
        Instant createdAt, Instant updatedAt, Instant closedAt, int itemCount, boolean hasEdits,
        String paymentStatus, String fulfillmentStatus,
        String salesStage, String lostReason, Instant lostAt, Instant stageUpdatedAt,
        String lifecycle, String tenderRequirement, String depositPolicy, String depositPolicyReason,
        String entryChannel, LocalDate billingDate, LocalDate dueDate, Integer creditTermDays,
        LocalDate lastFollowUpAt, LocalDate nextFollowUpAt, String paymentStage,
        BigDecimal amountPayable, BigDecimal amountPaid, BigDecimal amountOutstanding, boolean overdue,
        Instant closeConfirmedAt, String closeConfirmedByName, boolean invoiceOnFile,
        String cancelReason, Instant cancelledAt,
        Integer winProbabilityOverride, String designerName, String ownerName, String buyerName,
        boolean stale, boolean commissionRecorded, Instant reopenedAt, int reopenCount,
        boolean quotationOnly, LocalDate paymentDueDate, String paymentDueBasis,
        Integer paymentDueCreditDays, LiveDirectQuotationDto liveDirectQuotation,
        Set<String> quotedRecipients
    ) {
        this(id, code, type, title, status, priority, createdById, createdByName, assignedToId,
            assignedToName, customerName, customerId, projectId, projectName, contactId, contactName,
            note, createdAt, updatedAt, closedAt, itemCount, hasEdits, paymentStatus, fulfillmentStatus,
            salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle, tenderRequirement, depositPolicy,
            depositPolicyReason, entryChannel, billingDate, dueDate, creditTermDays, lastFollowUpAt,
            nextFollowUpAt, paymentStage, amountPayable, amountPaid, amountOutstanding, overdue,
            closeConfirmedAt, closeConfirmedByName, invoiceOnFile, cancelReason, cancelledAt,
            winProbabilityOverride, designerName, ownerName, buyerName, stale, commissionRecorded,
            reopenedAt, reopenCount, quotationOnly, paymentDueDate, paymentDueBasis,
            paymentDueCreditDays, liveDirectQuotation, quotedRecipients, null, null, false, false, null);
    }

    /** The shape before the derived payment-due fields existed: they default to "no structured term". */
    public TicketSummaryDto(
        long id, String code, String type, String title, String status, String priority,
        long createdById, String createdByName, Long assignedToId, String assignedToName,
        String customerName, Long customerId, Long projectId, String projectName,
        Long contactId, String contactName, String note,
        Instant createdAt, Instant updatedAt, Instant closedAt, int itemCount, boolean hasEdits,
        String paymentStatus, String fulfillmentStatus,
        String salesStage, String lostReason, Instant lostAt, Instant stageUpdatedAt,
        String lifecycle, String tenderRequirement, String depositPolicy, String depositPolicyReason,
        String entryChannel, LocalDate billingDate, LocalDate dueDate, Integer creditTermDays,
        LocalDate lastFollowUpAt, LocalDate nextFollowUpAt, String paymentStage,
        BigDecimal amountPayable, BigDecimal amountPaid, BigDecimal amountOutstanding, boolean overdue,
        Instant closeConfirmedAt, String closeConfirmedByName, boolean invoiceOnFile,
        String cancelReason, Instant cancelledAt,
        Integer winProbabilityOverride, String designerName, String ownerName, String buyerName,
        boolean stale, boolean commissionRecorded, Instant reopenedAt, int reopenCount,
        boolean quotationOnly
    ) {
        this(id, code, type, title, status, priority, createdById, createdByName, assignedToId,
            assignedToName, customerName, customerId, projectId, projectName, contactId, contactName,
            note, createdAt, updatedAt, closedAt, itemCount, hasEdits, paymentStatus, fulfillmentStatus,
            salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle, tenderRequirement, depositPolicy,
            depositPolicyReason, entryChannel, billingDate, dueDate, creditTermDays, lastFollowUpAt,
            nextFollowUpAt, paymentStage, amountPayable, amountPaid, amountOutstanding, overdue,
            closeConfirmedAt, closeConfirmedByName, invoiceOnFile, cancelReason, cancelledAt,
            winProbabilityOverride, designerName, ownerName, buyerName, stale, commissionRecorded,
            reopenedAt, reopenCount, quotationOnly, null, null, null, null, Set.of());
    }

    /**
     * The canonical shape with the payment-due fields but no {@link #liveDirectQuotation}, kept so
     * every call site that builds that shape compiles unchanged. {@code liveDirectQuotation}
     * defaults to {@code null}; only {@code TicketRepository#enrichSummaries} computes the real
     * value.
     */
    public TicketSummaryDto(
        long id, String code, String type, String title, String status, String priority,
        long createdById, String createdByName, Long assignedToId, String assignedToName,
        String customerName, Long customerId, Long projectId, String projectName,
        Long contactId, String contactName, String note,
        Instant createdAt, Instant updatedAt, Instant closedAt, int itemCount, boolean hasEdits,
        String paymentStatus, String fulfillmentStatus,
        String salesStage, String lostReason, Instant lostAt, Instant stageUpdatedAt,
        String lifecycle, String tenderRequirement, String depositPolicy, String depositPolicyReason,
        String entryChannel, LocalDate billingDate, LocalDate dueDate, Integer creditTermDays,
        LocalDate lastFollowUpAt, LocalDate nextFollowUpAt, String paymentStage,
        BigDecimal amountPayable, BigDecimal amountPaid, BigDecimal amountOutstanding, boolean overdue,
        Instant closeConfirmedAt, String closeConfirmedByName, boolean invoiceOnFile,
        String cancelReason, Instant cancelledAt,
        Integer winProbabilityOverride, String designerName, String ownerName, String buyerName,
        boolean stale, boolean commissionRecorded, Instant reopenedAt, int reopenCount,
        boolean quotationOnly, LocalDate paymentDueDate, String paymentDueBasis,
        Integer paymentDueCreditDays
    ) {
        this(id, code, type, title, status, priority, createdById, createdByName, assignedToId,
            assignedToName, customerName, customerId, projectId, projectName, contactId, contactName,
            note, createdAt, updatedAt, closedAt, itemCount, hasEdits, paymentStatus, fulfillmentStatus,
            salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle, tenderRequirement, depositPolicy,
            depositPolicyReason, entryChannel, billingDate, dueDate, creditTermDays, lastFollowUpAt,
            nextFollowUpAt, paymentStage, amountPayable, amountPaid, amountOutstanding, overdue,
            closeConfirmedAt, closeConfirmedByName, invoiceOnFile, cancelReason, cancelledAt,
            winProbabilityOverride, designerName, ownerName, buyerName, stale, commissionRecorded,
            reopenedAt, reopenCount, quotationOnly, paymentDueDate, paymentDueBasis,
            paymentDueCreditDays, null, Set.of());
    }

    /**
     * The full-arity shape without {@link #quotationOnly}, kept so every existing {@code new
     * TicketSummaryDto(...)} call site (mostly test fixtures) keeps compiling unchanged — they all
     * describe ordinary pipeline deals, so {@link #quotationOnly} defaults to {@code false}. Only
     * {@code TicketRepository#mapSummary} reads the real column.
     */
    public TicketSummaryDto(
        long id, String code, String type, String title, String status, String priority,
        long createdById, String createdByName, Long assignedToId, String assignedToName,
        String customerName, Long customerId, Long projectId, String projectName,
        Long contactId, String contactName, String note,
        Instant createdAt, Instant updatedAt, Instant closedAt, int itemCount, boolean hasEdits,
        String paymentStatus, String fulfillmentStatus,
        String salesStage, String lostReason, Instant lostAt, Instant stageUpdatedAt,
        String lifecycle, String tenderRequirement, String depositPolicy, String depositPolicyReason,
        String entryChannel, LocalDate billingDate, LocalDate dueDate, Integer creditTermDays,
        LocalDate lastFollowUpAt, LocalDate nextFollowUpAt, String paymentStage,
        BigDecimal amountPayable, BigDecimal amountPaid, BigDecimal amountOutstanding, boolean overdue,
        Instant closeConfirmedAt, String closeConfirmedByName, boolean invoiceOnFile,
        String cancelReason, Instant cancelledAt,
        Integer winProbabilityOverride, String designerName, String ownerName, String buyerName,
        boolean stale, boolean commissionRecorded, Instant reopenedAt, int reopenCount
    ) {
        this(id, code, type, title, status, priority, createdById, createdByName, assignedToId,
            assignedToName, customerName, customerId, projectId, projectName, contactId, contactName,
            note, createdAt, updatedAt, closedAt, itemCount, hasEdits, paymentStatus, fulfillmentStatus,
            salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle, tenderRequirement, depositPolicy,
            depositPolicyReason, entryChannel, billingDate, dueDate, creditTermDays, lastFollowUpAt,
            nextFollowUpAt, paymentStage, amountPayable, amountPaid, amountOutstanding, overdue,
            closeConfirmedAt, closeConfirmedByName, invoiceOnFile, cancelReason, cancelledAt,
            winProbabilityOverride, designerName, ownerName, buyerName, stale, commissionRecorded,
            reopenedAt, reopenCount, false);
    }

    /**
     * Override wins when set, else the {@link DealStage}-derived default. Never a blocker.
     *
     * <p><b>{@code @JsonProperty} is what makes this reach the client, and it is the point.</b>
     * Jackson serializes a record's COMPONENTS; an extra method is invisible to it unless
     * annotated. Without it the number would be computed here and never sent, and the frontend
     * would re-derive it from a hand-copied table (`features/tickets/dealTrackingMeta.js`) to
     * render the win-weighted pipeline forecast, which silently goes wrong when a stage is added
     * (a new stage missing from the copy contributes 0% to a money-shaped forecast).
     *
     * <p>{@code READ_ONLY} because there is no matching record component to deserialize into:
     * this record is serialize-only on the wire, and the access mode says so rather than relying
     * on nobody ever pointing Jackson at it in the other direction.
     */
    @JsonProperty(value = "effectiveWinProbability", access = JsonProperty.Access.READ_ONLY)
    public int effectiveWinProbability() {
        return WinProbabilityDefaults.effective(winProbabilityOverride, salesStage);
    }

    public TicketSummaryDto(
        long id, String code, String type, String title, String status, String priority,
        long createdById, String createdByName, Long assignedToId, String assignedToName,
        String customerName, Long customerId, Long projectId, String projectName,
        Long contactId, String contactName, String note,
        Instant createdAt, Instant updatedAt, Instant closedAt, int itemCount, boolean hasEdits,
        String paymentStatus, String fulfillmentStatus,
        String salesStage, String lostReason, Instant lostAt, Instant stageUpdatedAt,
        String lifecycle, String tenderRequirement, String depositPolicy, String depositPolicyReason,
        String entryChannel
    ) {
        this(id, code, type, title, status, priority, createdById, createdByName, assignedToId,
            assignedToName, customerName, customerId, projectId, projectName, contactId, contactName,
            note, createdAt, updatedAt, closedAt, itemCount, hasEdits, paymentStatus, fulfillmentStatus,
            salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle, tenderRequirement, depositPolicy,
            depositPolicyReason, entryChannel, null, null, null, null, null, PaymentStage.NOT_REQUIRED,
            BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO, false, null, null, false, null, null,
            null, null, null, null, false, false, null, 0);
    }

    /**
     * Copy with only {@code customerName}/{@code projectName} overridden — every other field
     * unchanged. Used to render a document (e.g. a customer quotation) against a FROZEN
     * customer/project header snapshot instead of the ticket's current live values, the same
     * substitution {@code TicketService.loadQuotationContext}'s own private
     * {@code withCustomerAndProject} already performs for the legacy quotation flow — exposed
     * here as a record method so other packages (e.g.
     * {@code th.co.glr.hr.customerquotation}) can reuse the exact same pattern without a second,
     * hand-copied field list to keep in sync as this record grows.
     */
    public TicketSummaryDto withCustomerAndProject(String frozenCustomerName, String frozenProjectName) {
        return new TicketSummaryDto(id, code, type, title, status, priority, createdById, createdByName,
            assignedToId, assignedToName, frozenCustomerName, customerId, projectId, frozenProjectName,
            contactId, contactName, note, createdAt, updatedAt, closedAt, itemCount, hasEdits,
            paymentStatus, fulfillmentStatus, salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle,
            tenderRequirement, depositPolicy, depositPolicyReason, entryChannel, billingDate, dueDate,
            creditTermDays, lastFollowUpAt, nextFollowUpAt, paymentStage, amountPayable, amountPaid,
            amountOutstanding, overdue, closeConfirmedAt, closeConfirmedByName, invoiceOnFile,
            cancelReason, cancelledAt, winProbabilityOverride, designerName, ownerName, buyerName, stale,
            commissionRecorded, reopenedAt, reopenCount, quotationOnly, paymentDueDate, paymentDueBasis,
            paymentDueCreditDays, liveDirectQuotation, quotedRecipients, depositDue, keyedById,
            stageChangedInRange, activityInRange, lastActivityAt, pauseReturnOn, estimatedValue,
            expectedQuarter, receiptSource, parentTicketId, parentCode, childKind, addOnCount, orderCount, openOrderCount, orderCodes, awardedBuyerName, noDeposit, finishedOn);
    }

    /**
     * Copy for the {@code import} role, wherever it receives a summary (import must not be handed pricing, and the
     * deal's payable/received totals are the customer price). Nulled: the customer money totals ({@code amountPayable},
     * {@code amountPaid}, {@code amountOutstanding}); the payment-due and deposit-due facts; the live direct quotation
     * (and {@code quotedRecipients} emptied); {@code estimatedValue} (V220 — a selling figure); and {@code pauseReturnOn}. Every
     * other field is unchanged. Null rather than zero, so a client cannot mistake "not disclosed" for "nothing owed".
     *
     * <p>{@code pauseReturnOn} is not money. Withholding it is a deliberate choice, not a pricing rule: the import
     * role did not see a deal's return date before V220 (the field did not exist) and still does not, so this slice
     * widens nothing it may see. Import keeps seeing {@code lifecycle} and gets the pause notice. Showing it the date
     * is an owner decision for a later change, not a side effect of this one.
     *
     * <p>Slice 6.3 adds two more, on the same reasoning: {@code receiptSource} (it describes received money) and
     * {@code expectedQuarter} (not money, but import could not read {@code expected_quarter} anywhere before — the board
     * that serves it is sales / sales_manager / ceo only — so serving it here would widen import's view). What this view
     * already showed it keeps showing: {@code buyerName}, the win probability, the follow-up dates.
     *
     * <p>Known, pre-existing gap (unchanged here): import's OWN action responses built straight from
     * {@code TicketService#requireTicket} (e.g. markIrSent / markShipping / markGoodsReceived) are not projected — see
     * {@code TicketService#projectForRole} — so they carry the full summary, money totals and these two fields included.
     */
    public TicketSummaryDto withoutMoney() {
        return new TicketSummaryDto(id, code, type, title, status, priority, createdById, createdByName,
            assignedToId, assignedToName, customerName, customerId, projectId, projectName,
            contactId, contactName, note, createdAt, updatedAt, closedAt, itemCount, hasEdits,
            paymentStatus, fulfillmentStatus, salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle,
            tenderRequirement, depositPolicy, depositPolicyReason, entryChannel, billingDate, dueDate,
            creditTermDays, lastFollowUpAt, nextFollowUpAt, paymentStage, null, null,
            null, overdue, closeConfirmedAt, closeConfirmedByName, invoiceOnFile,
            cancelReason, cancelledAt, winProbabilityOverride, designerName, ownerName, buyerName, stale,
            commissionRecorded, reopenedAt, reopenCount, quotationOnly, null, null, null, null, Set.of(),
            null, keyedById, stageChangedInRange, activityInRange, lastActivityAt,
            null /* pauseReturnOn: withheld here exactly as in the reviewed slice (afe6acbd) — not widened */,
            null /* estimatedValue: a selling figure */,
            null /* expectedQuarter: never readable by import before slice 6.3 — not widened */,
            null /* receiptSource: describes received money */,
            parentTicketId, parentCode, childKind, addOnCount, orderCount, openOrderCount, orderCodes, awardedBuyerName, false /* noDeposit: depends on received money */, finishedOn);
    }

    /** Copy with {@link #keyedById} set (the row mapper builds the summary through a shorter shape). */
    public TicketSummaryDto withKeyedById(Long keyedById) {
        return new TicketSummaryDto(id, code, type, title, status, priority, createdById, createdByName,
            assignedToId, assignedToName, customerName, customerId, projectId, projectName,
            contactId, contactName, note, createdAt, updatedAt, closedAt, itemCount, hasEdits,
            paymentStatus, fulfillmentStatus, salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle,
            tenderRequirement, depositPolicy, depositPolicyReason, entryChannel, billingDate, dueDate,
            creditTermDays, lastFollowUpAt, nextFollowUpAt, paymentStage, amountPayable, amountPaid,
            amountOutstanding, overdue, closeConfirmedAt, closeConfirmedByName, invoiceOnFile,
            cancelReason, cancelledAt, winProbabilityOverride, designerName, ownerName, buyerName, stale,
            commissionRecorded, reopenedAt, reopenCount, quotationOnly, paymentDueDate, paymentDueBasis,
            paymentDueCreditDays, liveDirectQuotation, quotedRecipients, depositDue, keyedById,
            stageChangedInRange, activityInRange, lastActivityAt, pauseReturnOn, estimatedValue,
            expectedQuarter, receiptSource, parentTicketId, parentCode, childKind, addOnCount, orderCount, openOrderCount, orderCodes, awardedBuyerName, noDeposit, finishedOn);
    }

    /** Copy with the movement-range facts set (the row mapper builds the summary through a shorter shape). */
    public TicketSummaryDto withMovement(boolean stageChangedInRange, boolean activityInRange, LocalDate lastActivityAt) {
        return new TicketSummaryDto(id, code, type, title, status, priority, createdById, createdByName,
            assignedToId, assignedToName, customerName, customerId, projectId, projectName,
            contactId, contactName, note, createdAt, updatedAt, closedAt, itemCount, hasEdits,
            paymentStatus, fulfillmentStatus, salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle,
            tenderRequirement, depositPolicy, depositPolicyReason, entryChannel, billingDate, dueDate,
            creditTermDays, lastFollowUpAt, nextFollowUpAt, paymentStage, amountPayable, amountPaid,
            amountOutstanding, overdue, closeConfirmedAt, closeConfirmedByName, invoiceOnFile,
            cancelReason, cancelledAt, winProbabilityOverride, designerName, ownerName, buyerName, stale,
            commissionRecorded, reopenedAt, reopenCount, quotationOnly, paymentDueDate, paymentDueBasis,
            paymentDueCreditDays, liveDirectQuotation, quotedRecipients, depositDue, keyedById,
            stageChangedInRange, activityInRange, lastActivityAt, pauseReturnOn, estimatedValue,
            expectedQuarter, receiptSource, parentTicketId, parentCode, childKind, addOnCount, orderCount, openOrderCount, orderCodes, awardedBuyerName, noDeposit, finishedOn);
    }

    /** Copy with {@link #estimatedValue} set (the row mapper builds the summary through a shorter shape). */
    public TicketSummaryDto withEstimatedValue(BigDecimal estimatedValue) {
        return new TicketSummaryDto(id, code, type, title, status, priority, createdById, createdByName,
            assignedToId, assignedToName, customerName, customerId, projectId, projectName,
            contactId, contactName, note, createdAt, updatedAt, closedAt, itemCount, hasEdits,
            paymentStatus, fulfillmentStatus, salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle,
            tenderRequirement, depositPolicy, depositPolicyReason, entryChannel, billingDate, dueDate,
            creditTermDays, lastFollowUpAt, nextFollowUpAt, paymentStage, amountPayable, amountPaid,
            amountOutstanding, overdue, closeConfirmedAt, closeConfirmedByName, invoiceOnFile,
            cancelReason, cancelledAt, winProbabilityOverride, designerName, ownerName, buyerName, stale,
            commissionRecorded, reopenedAt, reopenCount, quotationOnly, paymentDueDate, paymentDueBasis,
            paymentDueCreditDays, liveDirectQuotation, quotedRecipients, depositDue, keyedById,
            stageChangedInRange, activityInRange, lastActivityAt, pauseReturnOn, estimatedValue,
            expectedQuarter, receiptSource, parentTicketId, parentCode, childKind, addOnCount, orderCount, openOrderCount, orderCodes, awardedBuyerName, noDeposit, finishedOn);
    }

    /** Copy with {@link #pauseReturnOn} set (the row mapper builds the summary through a shorter shape). */
    public TicketSummaryDto withPauseReturnOn(LocalDate pauseReturnOn) {
        return new TicketSummaryDto(id, code, type, title, status, priority, createdById, createdByName,
            assignedToId, assignedToName, customerName, customerId, projectId, projectName,
            contactId, contactName, note, createdAt, updatedAt, closedAt, itemCount, hasEdits,
            paymentStatus, fulfillmentStatus, salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle,
            tenderRequirement, depositPolicy, depositPolicyReason, entryChannel, billingDate, dueDate,
            creditTermDays, lastFollowUpAt, nextFollowUpAt, paymentStage, amountPayable, amountPaid,
            amountOutstanding, overdue, closeConfirmedAt, closeConfirmedByName, invoiceOnFile,
            cancelReason, cancelledAt, winProbabilityOverride, designerName, ownerName, buyerName, stale,
            commissionRecorded, reopenedAt, reopenCount, quotationOnly, paymentDueDate, paymentDueBasis,
            paymentDueCreditDays, liveDirectQuotation, quotedRecipients, depositDue, keyedById,
            stageChangedInRange, activityInRange, lastActivityAt, pauseReturnOn, estimatedValue,
            expectedQuarter, receiptSource, parentTicketId, parentCode, childKind, addOnCount, orderCount, openOrderCount, orderCodes, awardedBuyerName, noDeposit, finishedOn);
    }

    /** Copy with {@link #expectedQuarter} set (the row mapper builds the summary through a shorter shape). */
    public TicketSummaryDto withExpectedQuarter(String expectedQuarter) {
        return withDrawnDetails(expectedQuarter, receiptSource);
    }

    /**
     * The project's row (ProjectFold): this lead order's state under the root's identity, with the folded money and
     * order facts. {@code linkId} is the id the row opens; it is no add-on itself, so the link facts are cleared.
     */
    public TicketSummaryDto asProject(long linkId, TicketSummaryDto root, BigDecimal payable, BigDecimal paid,
                                      BigDecimal outstanding, int count, int openCount, List<String> codes,
                                      String awardedBuyer) {
        return new TicketSummaryDto(linkId, root.code, type, root.title, status, priority, createdById, createdByName, assignedToId, assignedToName, root.customerName, root.customerId, root.projectId, root.projectName, contactId, contactName, note, createdAt, updatedAt, closedAt, itemCount, hasEdits, paymentStatus, fulfillmentStatus, salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle, tenderRequirement, depositPolicy, depositPolicyReason, entryChannel, billingDate, dueDate, creditTermDays, lastFollowUpAt, nextFollowUpAt, paymentStage, payable, paid, outstanding, overdue, closeConfirmedAt, closeConfirmedByName, invoiceOnFile, cancelReason, cancelledAt, winProbabilityOverride, designerName, ownerName, buyerName, stale, commissionRecorded, reopenedAt, reopenCount, quotationOnly, paymentDueDate, paymentDueBasis, paymentDueCreditDays, liveDirectQuotation, quotedRecipients, depositDue, keyedById, stageChangedInRange, activityInRange, lastActivityAt, pauseReturnOn, estimatedValue, expectedQuarter, receiptSource, null, null, null, addOnCount, count, openCount, codes, awardedBuyer, noDeposit, finishedOn);
    }


    /** Copy with the V231 link facts set (the row mapper builds the summary through a shorter shape). */
    public TicketSummaryDto withParent(Long parentTicketId, String parentCode, String childKind, int addOnCount) {
        return new TicketSummaryDto(id, code, type, title, status, priority, createdById, createdByName,
            assignedToId, assignedToName, customerName, customerId, projectId, projectName,
            contactId, contactName, note, createdAt, updatedAt, closedAt, itemCount, hasEdits,
            paymentStatus, fulfillmentStatus, salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle,
            tenderRequirement, depositPolicy, depositPolicyReason, entryChannel, billingDate, dueDate,
            creditTermDays, lastFollowUpAt, nextFollowUpAt, paymentStage, amountPayable, amountPaid,
            amountOutstanding, overdue, closeConfirmedAt, closeConfirmedByName, invoiceOnFile,
            cancelReason, cancelledAt, winProbabilityOverride, designerName, ownerName, buyerName, stale,
            commissionRecorded, reopenedAt, reopenCount, quotationOnly, paymentDueDate, paymentDueBasis,
            paymentDueCreditDays, liveDirectQuotation, quotedRecipients, depositDue, keyedById,
            stageChangedInRange, activityInRange, lastActivityAt, pauseReturnOn, estimatedValue,
            expectedQuarter, receiptSource, parentTicketId, parentCode, childKind, addOnCount, orderCount, openOrderCount, orderCodes, awardedBuyerName, noDeposit, finishedOn);
    }

    /** Copy with {@link #awardedBuyerName} set (the row mapper and the enrichment build through shorter shapes). */
    public TicketSummaryDto withAwardedBuyerName(String awardedBuyerName) {
        return new TicketSummaryDto(id, code, type, title, status, priority, createdById, createdByName,
            assignedToId, assignedToName, customerName, customerId, projectId, projectName,
            contactId, contactName, note, createdAt, updatedAt, closedAt, itemCount, hasEdits,
            paymentStatus, fulfillmentStatus, salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle,
            tenderRequirement, depositPolicy, depositPolicyReason, entryChannel, billingDate, dueDate,
            creditTermDays, lastFollowUpAt, nextFollowUpAt, paymentStage, amountPayable, amountPaid,
            amountOutstanding, overdue, closeConfirmedAt, closeConfirmedByName, invoiceOnFile,
            cancelReason, cancelledAt, winProbabilityOverride, designerName, ownerName, buyerName, stale,
            commissionRecorded, reopenedAt, reopenCount, quotationOnly, paymentDueDate, paymentDueBasis,
            paymentDueCreditDays, liveDirectQuotation, quotedRecipients, depositDue, keyedById,
            stageChangedInRange, activityInRange, lastActivityAt, pauseReturnOn, estimatedValue,
            expectedQuarter, receiptSource, parentTicketId, parentCode, childKind, addOnCount, orderCount, openOrderCount, orderCodes, awardedBuyerName, noDeposit, finishedOn);
    }

    /** Copy with {@link #noDeposit} set. */
    public TicketSummaryDto withNoDeposit(boolean noDeposit) {
        return new TicketSummaryDto(id, code, type, title, status, priority, createdById, createdByName,
            assignedToId, assignedToName, customerName, customerId, projectId, projectName,
            contactId, contactName, note, createdAt, updatedAt, closedAt, itemCount, hasEdits,
            paymentStatus, fulfillmentStatus, salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle,
            tenderRequirement, depositPolicy, depositPolicyReason, entryChannel, billingDate, dueDate,
            creditTermDays, lastFollowUpAt, nextFollowUpAt, paymentStage, amountPayable, amountPaid,
            amountOutstanding, overdue, closeConfirmedAt, closeConfirmedByName, invoiceOnFile,
            cancelReason, cancelledAt, winProbabilityOverride, designerName, ownerName, buyerName, stale,
            commissionRecorded, reopenedAt, reopenCount, quotationOnly, paymentDueDate, paymentDueBasis,
            paymentDueCreditDays, liveDirectQuotation, quotedRecipients, depositDue, keyedById,
            stageChangedInRange, activityInRange, lastActivityAt, pauseReturnOn, estimatedValue,
            expectedQuarter, receiptSource, parentTicketId, parentCode, childKind, addOnCount, orderCount, openOrderCount, orderCodes, awardedBuyerName, noDeposit, finishedOn);
    }

    /** Copy with {@link #finishedOn} set. */
    public TicketSummaryDto withFinishedOn(LocalDate finishedOn) {
        return new TicketSummaryDto(id, code, type, title, status, priority, createdById, createdByName,
            assignedToId, assignedToName, customerName, customerId, projectId, projectName,
            contactId, contactName, note, createdAt, updatedAt, closedAt, itemCount, hasEdits,
            paymentStatus, fulfillmentStatus, salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle,
            tenderRequirement, depositPolicy, depositPolicyReason, entryChannel, billingDate, dueDate,
            creditTermDays, lastFollowUpAt, nextFollowUpAt, paymentStage, amountPayable, amountPaid,
            amountOutstanding, overdue, closeConfirmedAt, closeConfirmedByName, invoiceOnFile,
            cancelReason, cancelledAt, winProbabilityOverride, designerName, ownerName, buyerName, stale,
            commissionRecorded, reopenedAt, reopenCount, quotationOnly, paymentDueDate, paymentDueBasis,
            paymentDueCreditDays, liveDirectQuotation, quotedRecipients, depositDue, keyedById,
            stageChangedInRange, activityInRange, lastActivityAt, pauseReturnOn, estimatedValue,
            expectedQuarter, receiptSource, parentTicketId, parentCode, childKind, addOnCount, orderCount, openOrderCount, orderCodes, awardedBuyerName, noDeposit, finishedOn);
    }

    /** Copy with {@link #receiptSource} set. */
    public TicketSummaryDto withReceiptSource(String receiptSource) {
        return withDrawnDetails(expectedQuarter, receiptSource);
    }

    private TicketSummaryDto withDrawnDetails(String expectedQuarter, String receiptSource) {
        return new TicketSummaryDto(id, code, type, title, status, priority, createdById, createdByName,
            assignedToId, assignedToName, customerName, customerId, projectId, projectName,
            contactId, contactName, note, createdAt, updatedAt, closedAt, itemCount, hasEdits,
            paymentStatus, fulfillmentStatus, salesStage, lostReason, lostAt, stageUpdatedAt, lifecycle,
            tenderRequirement, depositPolicy, depositPolicyReason, entryChannel, billingDate, dueDate,
            creditTermDays, lastFollowUpAt, nextFollowUpAt, paymentStage, amountPayable, amountPaid,
            amountOutstanding, overdue, closeConfirmedAt, closeConfirmedByName, invoiceOnFile,
            cancelReason, cancelledAt, winProbabilityOverride, designerName, ownerName, buyerName, stale,
            commissionRecorded, reopenedAt, reopenCount, quotationOnly, paymentDueDate, paymentDueBasis,
            paymentDueCreditDays, liveDirectQuotation, quotedRecipients, depositDue, keyedById,
            stageChangedInRange, activityInRange, lastActivityAt, pauseReturnOn, estimatedValue,
            expectedQuarter, receiptSource, parentTicketId, parentCode, childKind, addOnCount, orderCount, openOrderCount, orderCodes, awardedBuyerName, noDeposit, finishedOn);
    }

    /** Copy without the activity facts (lastActivityAt and the range flags), for roles that cannot read deal activities. */
    public TicketSummaryDto withoutActivity() {
        return withMovement(false, false, null);
    }
}
