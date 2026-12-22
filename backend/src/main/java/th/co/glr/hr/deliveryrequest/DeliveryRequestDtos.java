package th.co.glr.hr.deliveryrequest;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

public final class DeliveryRequestDtos {
    public static final String DRAFT = "DRAFT";
    public static final String SENT = "SENT";
    public static final String RETURNED = "RETURNED";
    public static final String FORWARDED = "FORWARDED";
    public static final String INVOICED = "INVOICED";

    private DeliveryRequestDtos() {}

    /** {@code unconfirmed}: an old or pre-portal deal with no order lines yet; its first send confirms the order from the
     * chosen quotation, so a draft round has no lines to show until then. */
    public record OrderRef(long ticketId, String code, String displayCode, int orderNo, String customerName,
                           String projectName, String parentCode, String ownerName, boolean prePortal,
                           boolean unconfirmed, boolean asksPreDeposit) {}

    /** {@code preDepositMax}: only while the send asks for the pre-portal deposit: the most the rep may enter, the
     * quotation total (VAT included) less the money already on the deal; null otherwise. {@code depositBlockedReason}: why a deposit notice cannot be drafted from this quotation (DepositNoticeRepository's
     * own rule), null when it can. */
    public record ApprovedQuotationDto(long id, String number, BigDecimal total, String docStatus, String depositBlockedReason,
                                       BigDecimal preDepositMax, boolean legacy) {}

    /** On a round the rep may still edit: {@code coveredQty} is the pick (0 = not in this round), {@code remainingQty} the
     * most it may be, {@code availableQty} what could leave today (a hint). While the order is unconfirmed,
     * {@code itemId} is the quotation line's id. */
    public record LineDto(long itemId, String description, String unit, BigDecimal coveredQty, BigDecimal deliveredQty,
                          BigDecimal remainingQty, BigDecimal availableQty) {
        public LineDto(long itemId, String description, String unit, BigDecimal coveredQty, BigDecimal deliveredQty) {
            this(itemId, description, unit, coveredQty, deliveredQty, null, null);
        }
    }

    public record PickLine(long itemId, BigDecimal qty) {}

    /** What the round's IV is expected to total: goods value less the deposit share. */
    public record ExpectedDto(BigDecimal amount, BigDecimal goodsValue, BigDecimal depositShare) {}

    /** {@code uploaderSide}: SALES, WAREHOUSE, ISSUER or SYSTEM, fixed when the file was attached. */
    public record FileDto(long attachmentId, String fileName, String mimeType, Long fileSize, String kind,
                          String uploaderSide, Long uploadedById, String uploadedByName, Instant uploadedAt) {}

    /** {@code canVoid}: the order's latest INVOICED round with no delivery against it, for an issuer-grant holder or an
     * account person in scope; {@code voidBlockedReason} says in Thai why an INVOICED round cannot be voided (null otherwise).
     * {@code canRecordDelivery} also needs the goods to be able to leave (what the record path enforces); when only that is
     * missing, {@code recordBlockedReason} says why in Thai. */
    public record ViewerDto(boolean canEdit, boolean canSend, boolean canReview, boolean canIssue,
                            boolean canRecordDelivery, boolean canVoid, String voidBlockedReason,
                            String recordBlockedReason, boolean canEditTotal, boolean slipPending) {}

    /** The confirmed tax invoice of a round: {@code total} is the invoice, {@code recordedAmount} the part of it counted as
     * received (the rest was already recorded). Both null for the warehouse, which never sees money. */
    public record InvoiceDto(String number, java.time.LocalDate date, BigDecimal total, BigDecimal recordedAmount,
                             Long receiptId, Long attachmentId, String invoicedByName, Instant invoicedAt,
                             String paymentState, boolean slipSent) {}

    /** What the issuer's upload read from the PDF (any field may be null). */
    public record InvoiceRead(String invoiceNumber, java.time.LocalDate invoiceDate, BigDecimal total) {}

    /** The attached PDF names someone other than the round's buyer (spec 0014, AC-9): a warning only, never stored.
     * Either PDF value may be null when the file did not give it. */
    public record BuyerMismatch(String pdfName, String pdfTaxId, String roundName, String roundTaxId) {}

    /** {@code totalWeak}: the total is a guess (no grand-total label), so the screen asks the issuer to check it. */
    public record TaxInvoiceUpload(long attachmentId, InvoiceRead read, boolean readOk, boolean totalWeak,
                                   BuyerMismatch buyerMismatch) {}

    /** The round after its confirmed invoice's file was swapped, with the same warning an upload gives. */
    public record ReplacedInvoiceFile(RoundDto round, BuyerMismatch buyerMismatch) {}

    /** A first file for a confirmed invoice that has none (an imported one), compared with what is recorded. A
     * {@code numberMismatch} refuses the file; the other differences only warn. Each is false when the PDF or the record
     * gives nothing to compare. {@code buyerName} is the invoice's buyer when the PDF names the same one, else null. */
    public record CheckedInvoiceFile(InvoiceRead read, boolean numberMismatch, boolean dateMismatch, boolean totalMismatch,
                                     String buyerName, BuyerMismatch buyerMismatch) {}

    public record VoidInvoiceRequest(String reason) {}

    /** A corrected grand total for a confirmed invoice, with why. */
    public record InvoiceTotalRequest(java.math.BigDecimal total, String reason) {}

    /** The issuer sends a FORWARDED round back to sales (spec 0014). */
    public record IssuerReturnRequest(String reason) {}

    /** {@code paymentState}: optional record of how it is paid, PAID, AFTER_DELIVERY or BILLING. It gates nothing. */
    public record ConfirmInvoiceRequest(String invoiceNumber, java.time.LocalDate invoiceDate, BigDecimal total,
                                        String paymentState) {
        public ConfirmInvoiceRequest(String invoiceNumber, java.time.LocalDate invoiceDate, BigDecimal total) {
            this(invoiceNumber, invoiceDate, total, null);
        }
    }

    public static final java.util.Set<String> PAYMENT_STATES = java.util.Set.of("PAID", "AFTER_DELIVERY", "BILLING");

    /** One confirmed invoice in the issuer's list. {@code fileName}/{@code attachmentId}: the attached invoice file. */
    public record IssuedInvoiceItem(long roundId, long ticketId, int roundNo, String displayCode, String buyerName,
                                    String projectName, String invoiceNumber, java.time.LocalDate invoiceDate,
                                    Long attachmentId, String fileName, BigDecimal invoiceTotal, BigDecimal recordedAmount,
                                    String paymentState, Instant invoicedAt, boolean canVoid,
                                    boolean hasPaymentProof, int invoiceIssuance, InvoiceRowFacts facts, InvoiceMoney money,
                                    boolean canEditTotal, ExpectedDto expected, boolean slipPending) {}

    /** What every row of the ใบกำกับภาษี page shows besides its buyer (spec 0030). {@code irNumber}: the deal's first issued import
     * request, {@code irCount} how many there are. {@code itemName}: the round's first line, {@code itemCount} all of them.
     * {@code shipDate}: the trip's date, else the planned one, else the one the customer asked for. {@code voidedBefore}: an
     * earlier invoice of this round was cancelled. */
    public record InvoiceRowFacts(String quotationNumber, String irNumber, int irCount, String itemName, BigDecimal itemQty,
                                  int itemCount, String note, String taxId, String branch, Long repId, String repName,
                                  java.time.LocalDate shipDate, boolean voidedBefore) {}

    /** Columns 4 and 5. {@code state}: SLIP_PENDING, PAID, UNPAID, AFTER_DELIVERY, BILLING, or null when none was stated.
     * {@code slipId}: a slip the reader may open, null for the warehouse. {@code amount}: null when a line has no reliable price. */
    public record InvoiceMoney(String state, Long slipId, BigDecimal amount, BigDecimal depositAmount, String depositNumber) {}

    /** One cancelled invoice (sales.invoice_void), as it was issued. {@code roundId} is null once the round itself is gone. */
    public record CancelledInvoiceItem(long voidId, Long roundId, long ticketId, Integer roundNo, String displayCode, String buyerName,
                                       String projectName, String invoiceNumber, java.time.LocalDate invoiceDate, BigDecimal invoiceTotal,
                                       String paymentState, String reason, String voidedByName, Instant voidedAt, InvoiceRowFacts facts) {}

    public record CancelledInvoicesResponse(List<CancelledInvoiceItem> items, int page, int size, int total) {}

    public record InvoiceRep(long id, String name) {}

    /** The three cards. The numbers follow the search and the rep; {@code reps} is every rep the reader can filter by. */
    public record InvoiceCounts(int waiting, int issued, int cancelled, List<InvoiceRep> reps) {}

    /** {@code slip}: what attaching a slip to a confirmed invoice did, SENT, ALREADY_WAITING or NONE; null when the round is not confirmed yet. */
    public record PaymentProofResponse(RoundDto round, String slip) {}

    public record IssuedInvoicesResponse(List<IssuedInvoiceItem> items, int page, int size, int total) {}

    /** {@code customerName}/{@code taxId}/{@code branch}: the buyer, read from the chosen quotation's party (owner rule #65);
     * {@code customerFromDeal} is true when the quotation has no party and the deal's own customer stands in.
     * {@code invoice} is null until the issuer confirms the tax invoice (the attached file shows in {@code files}).
     *
     * <p>Spec 0014: the buyer is the round's own tax invoice customer. {@code customerName} is null while an editable round
     * has no pick. {@code customerAddress} is without the branch. {@code invoiceNameChoices} is filled only for a viewer who
     * may edit the round. The warehouse gets the name and address, never the tax id, branch or choices (feedback #119
     * changed AC-13 to add the address).
     *
     * <p>Feedback #119: {@code deliveryAddress} (with where it came from, {@code deliveryAddressSource}),
     * {@code deliveryMapUrl} and {@code deliveryContacts} are the round's own, read by everyone who reads the round.
     * {@code deliveryContactChoices}, the job's contacts to pick from, is filled only for a viewer who may edit it. */
    public record RoundDto(long id, int roundNo, String status, Long quotationId, String quotationNumber, String note,
                           List<String> returnReasonCodes, String returnReasonText, String requestedByName,
                           Instant sentAt, String forwardedByName, Instant forwardedAt, InvoiceDto invoice,
                           List<LineDto> lines, List<FileDto> files, List<String> untickedDocs, ViewerDto viewer,
                           String customerName, String taxId, String branch, boolean customerFromDeal, TripPlanDto trip,
                           java.time.LocalDate requestedDate, boolean customerPickup, HandoverDto collected,
                           // Which invoice issuance the screen is looking at; a payment-proof upload sends it back.
                           int invoiceIssuance,
                           // pieces of the order no sent round covers (spec 0007), and the expected IV (never for the warehouse)
                           BigDecimal laterQty, ExpectedDto expected,
                           Long invoiceCustomerId, String invoiceCustomerSource, String customerAddress,
                           List<InvoiceNameChoice> invoiceNameChoices,
                           String deliveryAddressSource, String deliveryAddress, String deliveryMapUrl,
                           List<DeliveryContact> deliveryContacts, List<DeliveryContact> deliveryContactChoices,
                           // Feedback #120: the warehouse's planned ship date, entered when it forwards the round.
                           java.time.LocalDate plannedShipDate,
                           // S2: the delivery status (null = not chosen), the drivers' remark, and what the viewer may do with it.
                           String shipStatus, String shipRemark, boolean canSetShipStatus, boolean canCancelShip,
                           int correctionCount,
                           // V280 (spec 0022): the round's รหัสลูกค้า, optional everywhere. customerCodeName is the register
                           // name; set-by/at are null for a backfilled code. canEdit: pick, change or clear it;
                           // canCreate: also add a code to the register (warehouse manager, Sales Support).
                           String customerCode, String customerCodeName, String customerCodeSetByName,
                           Instant customerCodeSetAt, boolean canEditCustomerCode, boolean canCreateCustomerCode,
                           // V290 (spec 0028): the rep marked the tax invoice as already issued outside; the warehouse check is recorded on its own.
                           boolean invoicedOutside, Instant warehouseCheckedAt) {}

    /** PATCH /delivery-requests/{rid}/customer-code: null or blank clears the code. */
    public record CustomerCodeRequest(String customerCode) {}

    /** POST /delivery-requests/{rid}/customer-codes: a new register code; {@code apply} true also sets it on the round. */
    public record CreateCustomerCodeRequest(String code, String name, String taxId, String branch, Boolean apply) {}

    /** One register row. */
    public record RegisterCodeDto(String code, String name, String taxId, String branch) {}

    /** A code already used on other rounds of the same customer: how often, and the last day it was used. */
    public record UsedCodeDto(String code, String name, String taxId, int uses, java.time.LocalDate lastUsedOn) {}

    /** The picker's lists. {@code suggested}: the code this customer used last (else the customer's own code), for a new
     * request's prefill; null when there is none. */
    public record CustomerCodeOptions(String suggested, List<UsedCodeDto> used, List<RegisterCodeDto> matches,
                                      boolean canCreate) {}

    public record CreatedCustomerCode(RegisterCodeDto code, RoundDto round) {}

    /** {@code shipStatus}: one of {@link #SHIP_STATUSES}. {@code reason}: 5 to 1000 characters, required for DOC_CORRECTED and CANCELLED.
     * {@code remark}: for the drivers, at most 500; null clears it. */
    public record ShipStatusRequest(String shipStatus, String reason, String remark) {}

    /** POST /delivery-requests/ship-statuses: a status of her own. {@code group}: QUEUE or DELIVERED. */
    public record NewShipStatusRequest(String label, String group) {}

    /** PATCH /delivery-requests/ship-statuses/{code}: rename, stop or resume, or (while unused) move to the other group. */
    public record ShipStatusUpdateRequest(String label, Boolean active, String group) {}

    public record ShipStatusesResponse(List<ShipStatusCatalog.Status> statuses) {}

    /** The eight built-in statuses (also what a hand-wired test sees); the live list is {@link ShipStatusCatalog}. */
    public static final java.util.Set<String> SHIP_STATUSES = java.util.Set.of("BY_ROUND", "PICKUP_WAREHOUSE",
        "PICKUP_SHOWROOM", "DELIVERED", "DAMAGED", "DOC_CORRECTED", "CANCELLED", "OTHER");

    /** {@code plannedShipDate}: optional, today (Asia/Bangkok) or later. */
    public record ForwardRequest(java.time.LocalDate plannedShipDate) {}

    /** {@code plannedShipDate}: today (Asia/Bangkok) or later; null clears it. */
    public record PlannedShipDateRequest(java.time.LocalDate plannedShipDate) {}

    /** Whom to call when the goods arrive (feedback #119). {@code contactId}: the customers.contact row it was picked from,
     * null when sales typed the person in. Stored on the round as a snapshot. */
    public record DeliveryContact(String name, String role, String phone, Long contactId) {}

    /** Where a round's delivery address came from (feedback #119). "ลูกค้ามารับเอง" is {@code customerPickup}, not a source. */
    public static final java.util.Set<String> DELIVERY_ADDRESS_SOURCES = java.util.Set.of("INVOICE_ADDRESS", "PREVIOUS_ROUND", "TYPED");

    /** One tap choice for the tax invoice customer; {@code source}: one of {@link #PICK_SOURCES} (never LIST). */
    public record InvoiceNameChoice(long customerId, String name, String source) {}

    /** Where a pick came from (spec 0014, the AC-5 clearing rule reads it). */
    public static final java.util.Set<String> PICK_SOURCES =
        java.util.Set.of("DEAL", "QUOTATION", "DEPOSIT_NOTICE", "PREVIOUS_ROUND", "LIST");

    /** The last goods recorded against a round: the day, and for a customer pickup who collected them ({@code by} is null
     * for a delivery). */
    public record HandoverDto(java.time.LocalDate on, String by) {}

    /** The delivery record an undo would take back (request #141): its day, pieces, who recorded it and who received it. */
    public record LatestDeliveryDto(long deliveryId, java.time.LocalDate deliveredOn, java.math.BigDecimal qty, String recordedBy,
                                    String recipientName, boolean onlyRecord, List<LatestDeliveryLineDto> lines) {}

    public record LatestDeliveryLineDto(String model, java.math.BigDecimal qty) {}

    /** The warehouse's plan for this round (V248), null when it was never on a trip. {@code state}: PLANNED, DELAYED,
     * REMOVED or DELIVERED. */
    public record TripPlanDto(String state, java.time.LocalDate deliveryDate, String route, String timeSlot,
                              String vehicle, String note, String vehicleType, String driver) {}

    /** {@code invoiceable}: what the order may still be invoiced for (payable minus confirmed invoices); null for the
     * warehouse and import, which never see money. */
    public record RoundsResponse(OrderRef order, List<RoundDto> rounds, List<ApprovedQuotationDto> approvedQuotations,
                                 boolean canStart, String startBlockedReason, BigDecimal invoiceable) {}

    public record RoundResponse(RoundDto round) {}

    /** One round waiting for its tax invoice. {@code money}: the expected amount, for every reader of the page (spec 0030).
     * {@code invoiceFileUnconfirmed}: the tax invoice file is saved since the latest forward but the invoice is not confirmed yet (request #135). */
    public record InvoiceQueueItem(long roundId, long ticketId, int roundNo, String displayCode, String buyerName,
                                   String projectName, String ownerName, Instant forwardedAt,
                                   java.time.LocalDate requestedDate, BigDecimal laterQty,
                                   java.time.LocalDate plannedShipDate, boolean invoiceFileUnconfirmed,
                                   InvoiceRowFacts facts, InvoiceMoney money) {}

    public record InvoiceQueueResponse(List<InvoiceQueueItem> items) {}

    /** One round in the shipping report (spec 0015 S3). {@code sheet}: the twelve columns of the Excel export, the invoice total included for every reader. {@code shipDate} is the trip date when planned, else the
     * planned ship date. {@code shipStatus}: one of {@link #SHIP_STATUSES}, null when none is chosen. */
    public record ReportItem(long deliveryRequestId, long ticketId, int roundNo, String displayCode, String invoiceNumber,
                             String customerName, String projectName, java.time.LocalDate sentOn, String shipStatus,
                             java.time.LocalDate plannedShipDate, java.time.LocalDate tripDate, java.time.LocalDate shipDate,
                             String shipRemark, int correctionCount, boolean cancelled, ReportExportRow sheet) {}

    public record ReportResponse(List<ReportItem> items, int page, int size, int total) {}

    /** One row of the round's history (S2): {@code kind} STATUS_SET, DOC_CORRECTION or CANCEL; since V282 (spec 0023) also
     * TRIP_PLANNED, TRIP_DELAYED, TRIP_EDITED, TRIP_CANCELLED, PROOF_REPLACED and PROOF_REMOVED, whose {@code reason} is the
     * description of what changed. Oldest first. */
    public record EventDto(String kind, String shipStatus, String reason, String actorName, Instant at) {}

    /** The round page (spec 0015 S4). {@code round} is the round as a reader sees it (no prices for the warehouse, lines
     * exactly as sent); {@code paymentState} (PAID, AFTER_DELIVERY, BILLING or null) is a state, never an amount, so the
     * warehouse reads it too; {@code canAttachProof}: the viewer may add the delivery proof file to this round;
     * {@code canChangeProof}: the viewer may replace or remove a proof attached by mistake (spec 0023). */
    public record DetailResponse(RoundDto round, OrderRef order, List<EventDto> events, String paymentState,
                                 boolean canAttachProof, boolean canChangeProof) {}

    /** One row of the shipping report's Excel export (spec 0023 p12), in the export's column order. {@code amount} is the stored
     * invoice total, null when the round has none. */
    public record ReportExportRow(java.time.LocalDate invoiceDate, String customerCode, String customerName, String taxId,
                                  String branch, String jobCode, String ownerName, java.time.LocalDate shipDate,
                                  String invoiceNumber, String projectName, BigDecimal amount, String placeAndContact) {}

    /** {@code customerCode}: optional รหัสลูกค้า for a new draft (ignored when an open round already exists). */
    public record CreateRequest(Long quotationId, String customerCode) {
        public CreateRequest(Long quotationId) {
            this(quotationId, null);
        }
    }

    /** {@code kind}: QUOTATION, DEPOSIT_NOTICE, REMAINING_INVOICE or IMPORT_REQUEST. */
    public record SystemDocRef(String kind, long id) {}

    /** {@code preDeposit}: the deposit already received outside the portal, required only when the send makes the deal pre-portal. */
    /** {@code customerCode} (spec 0022): optional; null leaves the round's code as it is, blank clears it. */
    public record SendRequest(List<SystemDocRef> systemDocs, BigDecimal preDeposit, java.time.LocalDate preDepositDate,
                              String customerCode) {
        public SendRequest(List<SystemDocRef> systemDocs, BigDecimal preDeposit, java.time.LocalDate preDepositDate) {
            this(systemDocs, preDeposit, preDepositDate, null);
        }
    }

    /** {@code reasonCodes}: ADDRESS_TAX_ID, PAYMENT_PROOF, DELIVERY_DATE_PLACE; {@code detail}: free text. One of the two is required. */
    public record ReturnRequest(List<String> reasonCodes, String detail) {}

    /** {@code requestedDate}: when sales would like the goods delivered; null keeps what is stored, so a save from an old
     * screen never wipes it. {@code clearRequestedDate} true removes it. */
    public record UpdateRequest(Long quotationId, String note, List<String> untickedDocs, java.time.LocalDate requestedDate,
                                Boolean clearRequestedDate, Boolean customerPickup,
                                // null keeps the picks; empty = everything left; else exactly these (qty 0 = not this round)
                                List<PickLine> lines,
                                // the tax invoice customer (spec 0014): both null keeps the pick; clearInvoiceCustomer removes it
                                Long invoiceCustomerId, String invoiceCustomerSource, Boolean clearInvoiceCustomer,
                                // feedback #119: null keeps what is stored; a blank text clears it, an empty list clears the contacts
                                String deliveryAddressSource, String deliveryAddress, String deliveryMapUrl,
                                List<DeliveryContact> deliveryContacts,
                                // spec 0028: null keeps what is stored
                                Boolean invoicedOutside) {
        public UpdateRequest(Long quotationId, String note, List<String> untickedDocs, java.time.LocalDate requestedDate,
                             Boolean clearRequestedDate, Boolean customerPickup, List<PickLine> lines,
                             Long invoiceCustomerId, String invoiceCustomerSource, Boolean clearInvoiceCustomer,
                             String deliveryAddressSource, String deliveryAddress, String deliveryMapUrl,
                             List<DeliveryContact> deliveryContacts) {
            this(quotationId, note, untickedDocs, requestedDate, clearRequestedDate, customerPickup, lines, invoiceCustomerId,
                invoiceCustomerSource, clearInvoiceCustomer, deliveryAddressSource, deliveryAddress, deliveryMapUrl,
                deliveryContacts, null);
        }

        public UpdateRequest(Long quotationId, String note, List<String> untickedDocs, java.time.LocalDate requestedDate,
                             Boolean clearRequestedDate, Boolean customerPickup, List<PickLine> lines,
                             Long invoiceCustomerId, String invoiceCustomerSource, Boolean clearInvoiceCustomer) {
            this(quotationId, note, untickedDocs, requestedDate, clearRequestedDate, customerPickup, lines, invoiceCustomerId,
                invoiceCustomerSource, clearInvoiceCustomer, null, null, null, null);
        }

        public UpdateRequest(Long quotationId, String note, List<String> untickedDocs, java.time.LocalDate requestedDate,
                             Boolean clearRequestedDate, Boolean customerPickup, List<PickLine> lines) {
            this(quotationId, note, untickedDocs, requestedDate, clearRequestedDate, customerPickup, lines, null, null, null);
        }

        public UpdateRequest(Long quotationId, String note, List<String> untickedDocs, java.time.LocalDate requestedDate,
                             Boolean clearRequestedDate, Boolean customerPickup) {
            this(quotationId, note, untickedDocs, requestedDate, clearRequestedDate, customerPickup, null);
        }

        public UpdateRequest(Long quotationId, String note, List<String> untickedDocs) {
            this(quotationId, note, untickedDocs, null, null, null);
        }

        public UpdateRequest(Long quotationId, String note, List<String> untickedDocs, java.time.LocalDate requestedDate,
                             Boolean clearRequestedDate) {
            this(quotationId, note, untickedDocs, requestedDate, clearRequestedDate, null);
        }
    }

    /** PATCH /delivery-requests/{rid}/pickup: the warehouse manager switches an invoiced round between pickup and delivery. */
    public record PickupRequest(Boolean customerPickup) {}
}
