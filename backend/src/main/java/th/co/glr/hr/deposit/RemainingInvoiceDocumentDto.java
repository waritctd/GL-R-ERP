package th.co.glr.hr.deposit;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;

/** A STORED, versioned ใบแจ้งหนี้ส่วนที่เหลือ — DRAFT -> ISSUED -> SUPERSEDED, replacing the old
 * fully-stateless computation. Both are null while status is DRAFT. */
public record RemainingInvoiceDocumentDto(
    long              id,
    long              ticketId,
    Long              customerQuotationId,
    Long              depositNoticeId,
    String            baseNumber,
    int               version,
    String            docNumber,
    String            status,
    Long              supersededById,

    String            reference,
    String            depositReference,
    LocalDate         docDate,
    List<String>      notes,

    String            customerName,
    String            customerTaxId,
    String            customerBranch,
    String            customerAddress,
    String            projectName,

    BigDecimal        itemsTotal,
    BigDecimal        depositDeduction,
    BigDecimal        netAmount,
    BigDecimal        vatAmount,
    BigDecimal        grandTotal,

    Long              createdById,
    String            createdByName,
    Long              preparerId,
    String            preparerName,
    OffsetDateTime    createdAt,
    OffsetDateTime    updatedAt,
    Long              issuedById,
    String            issuedByName,
    OffsetDateTime    issuedAt,
    // เรียน picked from the customer list instead of the quotation's customer (feedback #74); null = the quotation's
    Long              addresseeCustomerId,

    // V255 (feedback #88): the VAT-inclusive grand total the rep typed; null = computed
    BigDecimal        typedTotal,

    // V259: set = this invoice bills that delivery round only
    Long              deliveryRequestId,

    List<RemainingInvoiceDocumentItemDto> items,

    // V272 (S9): the Express AI number, its date and file; aiAwaitingMoney = an AI number is set and no balance money is confirmed yet
    String            aiNumber,
    LocalDate         aiDate,
    Long              aiAttachmentId,
    boolean           aiAwaitingMoney,

    // V289 (spec 0029): bills picked lines and quantities only; never defines what is owed
    boolean           partial,

    // spec 0029 slice 2, display only (nothing stored): the pooled balance receipts allocated oldest notice first.
    // Set on ISSUED partial and round rows by RemainingInvoiceService#list; null everywhere else.
    BigDecimal        paidAmount,
    BigDecimal        outstanding,

    // V289: the ISSUED partial notice this draft revises; null = a first issue (its own new chain)
    Long              revisesId,

    // V299 (request #153). printedBranch is the rep's stored choice: null = never chosen (customerBranch is then the
    // customer's own branch, as before), "" = print none, else the name. customerBranch is what prints either way.
    // customerId is the customer-list row the header came from, if any.
    String            printedBranch,
    Long              customerId
) {
    /** The pre-V299 shape (no printed branch). */
    public RemainingInvoiceDocumentDto(long id, long ticketId, Long customerQuotationId, Long depositNoticeId,
            String baseNumber, int version, String docNumber, String status, Long supersededById, String reference,
            String depositReference, LocalDate docDate, List<String> notes, String customerName, String customerTaxId,
            String customerBranch, String customerAddress, String projectName, BigDecimal itemsTotal,
            BigDecimal depositDeduction, BigDecimal netAmount, BigDecimal vatAmount, BigDecimal grandTotal,
            Long createdById, String createdByName, Long preparerId, String preparerName, OffsetDateTime createdAt,
            OffsetDateTime updatedAt, Long issuedById, String issuedByName, OffsetDateTime issuedAt,
            Long addresseeCustomerId, BigDecimal typedTotal, Long deliveryRequestId,
            List<RemainingInvoiceDocumentItemDto> items, String aiNumber, LocalDate aiDate, Long aiAttachmentId,
            boolean aiAwaitingMoney, boolean partial, BigDecimal paidAmount, BigDecimal outstanding, Long revisesId) {
        this(id, ticketId, customerQuotationId, depositNoticeId, baseNumber, version, docNumber, status, supersededById,
            reference, depositReference, docDate, notes, customerName, customerTaxId, customerBranch, customerAddress,
            projectName, itemsTotal, depositDeduction, netAmount, vatAmount, grandTotal, createdById, createdByName,
            preparerId, preparerName, createdAt, updatedAt, issuedById, issuedByName, issuedAt, addresseeCustomerId,
            typedTotal, deliveryRequestId, items, aiNumber, aiDate, aiAttachmentId, aiAwaitingMoney, partial,
            paidAmount, outstanding, revisesId, null, null);
    }

    /** The pre-revisesId shape. */
    public RemainingInvoiceDocumentDto(long id, long ticketId, Long customerQuotationId, Long depositNoticeId,
            String baseNumber, int version, String docNumber, String status, Long supersededById, String reference,
            String depositReference, LocalDate docDate, List<String> notes, String customerName, String customerTaxId,
            String customerBranch, String customerAddress, String projectName, BigDecimal itemsTotal,
            BigDecimal depositDeduction, BigDecimal netAmount, BigDecimal vatAmount, BigDecimal grandTotal,
            Long createdById, String createdByName, Long preparerId, String preparerName, OffsetDateTime createdAt,
            OffsetDateTime updatedAt, Long issuedById, String issuedByName, OffsetDateTime issuedAt,
            Long addresseeCustomerId, BigDecimal typedTotal, Long deliveryRequestId,
            List<RemainingInvoiceDocumentItemDto> items, String aiNumber, LocalDate aiDate, Long aiAttachmentId,
            boolean aiAwaitingMoney, boolean partial, BigDecimal paidAmount, BigDecimal outstanding) {
        this(id, ticketId, customerQuotationId, depositNoticeId, baseNumber, version, docNumber, status, supersededById,
            reference, depositReference, docDate, notes, customerName, customerTaxId, customerBranch, customerAddress,
            projectName, itemsTotal, depositDeduction, netAmount, vatAmount, grandTotal, createdById, createdByName,
            preparerId, preparerName, createdAt, updatedAt, issuedById, issuedByName, issuedAt, addresseeCustomerId,
            typedTotal, deliveryRequestId, items, aiNumber, aiDate, aiAttachmentId, aiAwaitingMoney, partial,
            paidAmount, outstanding, (Long) null);
    }

    /** The pre-slice-2 shape (no paid / outstanding). */
    public RemainingInvoiceDocumentDto(long id, long ticketId, Long customerQuotationId, Long depositNoticeId,
            String baseNumber, int version, String docNumber, String status, Long supersededById, String reference,
            String depositReference, LocalDate docDate, List<String> notes, String customerName, String customerTaxId,
            String customerBranch, String customerAddress, String projectName, BigDecimal itemsTotal,
            BigDecimal depositDeduction, BigDecimal netAmount, BigDecimal vatAmount, BigDecimal grandTotal,
            Long createdById, String createdByName, Long preparerId, String preparerName, OffsetDateTime createdAt,
            OffsetDateTime updatedAt, Long issuedById, String issuedByName, OffsetDateTime issuedAt,
            Long addresseeCustomerId, BigDecimal typedTotal, Long deliveryRequestId,
            List<RemainingInvoiceDocumentItemDto> items, String aiNumber, LocalDate aiDate, Long aiAttachmentId,
            boolean aiAwaitingMoney, boolean partial) {
        this(id, ticketId, customerQuotationId, depositNoticeId, baseNumber, version, docNumber, status, supersededById,
            reference, depositReference, docDate, notes, customerName, customerTaxId, customerBranch, customerAddress,
            projectName, itemsTotal, depositDeduction, netAmount, vatAmount, grandTotal, createdById, createdByName,
            preparerId, preparerName, createdAt, updatedAt, issuedById, issuedByName, issuedAt, addresseeCustomerId,
            typedTotal, deliveryRequestId, items, aiNumber, aiDate, aiAttachmentId, aiAwaitingMoney, partial, null, null, null);
    }

    public RemainingInvoiceDocumentDto withPaid(BigDecimal paid, BigDecimal outstanding) {
        return new RemainingInvoiceDocumentDto(id, ticketId, customerQuotationId, depositNoticeId, baseNumber, version,
            docNumber, status, supersededById, reference, depositReference, docDate, notes, customerName, customerTaxId,
            customerBranch, customerAddress, projectName, itemsTotal, depositDeduction, netAmount, vatAmount, grandTotal,
            createdById, createdByName, preparerId, preparerName, createdAt, updatedAt, issuedById, issuedByName,
            issuedAt, addresseeCustomerId, typedTotal, deliveryRequestId, items, aiNumber, aiDate, aiAttachmentId,
            aiAwaitingMoney, partial, paid, outstanding, revisesId, printedBranch, customerId);
    }

    /** The pre-V289 shape (no partial flag). */
    public RemainingInvoiceDocumentDto(long id, long ticketId, Long customerQuotationId, Long depositNoticeId,
            String baseNumber, int version, String docNumber, String status, Long supersededById, String reference,
            String depositReference, LocalDate docDate, List<String> notes, String customerName, String customerTaxId,
            String customerBranch, String customerAddress, String projectName, BigDecimal itemsTotal,
            BigDecimal depositDeduction, BigDecimal netAmount, BigDecimal vatAmount, BigDecimal grandTotal,
            Long createdById, String createdByName, Long preparerId, String preparerName, OffsetDateTime createdAt,
            OffsetDateTime updatedAt, Long issuedById, String issuedByName, OffsetDateTime issuedAt,
            Long addresseeCustomerId, BigDecimal typedTotal, Long deliveryRequestId,
            List<RemainingInvoiceDocumentItemDto> items, String aiNumber, LocalDate aiDate, Long aiAttachmentId,
            boolean aiAwaitingMoney) {
        this(id, ticketId, customerQuotationId, depositNoticeId, baseNumber, version, docNumber, status, supersededById,
            reference, depositReference, docDate, notes, customerName, customerTaxId, customerBranch, customerAddress,
            projectName, itemsTotal, depositDeduction, netAmount, vatAmount, grandTotal, createdById, createdByName,
            preparerId, preparerName, createdAt, updatedAt, issuedById, issuedByName, issuedAt, addresseeCustomerId,
            typedTotal, deliveryRequestId, items, aiNumber, aiDate, aiAttachmentId, aiAwaitingMoney, false);
    }

    /** The pre-V272 shape (no AI number) -- kept so every existing construction site compiles unchanged. */
    public RemainingInvoiceDocumentDto(long id, long ticketId, Long customerQuotationId, Long depositNoticeId,
            String baseNumber, int version, String docNumber, String status, Long supersededById, String reference,
            String depositReference, LocalDate docDate, List<String> notes, String customerName, String customerTaxId,
            String customerBranch, String customerAddress, String projectName, BigDecimal itemsTotal,
            BigDecimal depositDeduction, BigDecimal netAmount, BigDecimal vatAmount, BigDecimal grandTotal,
            Long createdById, String createdByName, Long preparerId, String preparerName, OffsetDateTime createdAt,
            OffsetDateTime updatedAt, Long issuedById, String issuedByName, OffsetDateTime issuedAt,
            Long addresseeCustomerId, BigDecimal typedTotal, Long deliveryRequestId,
            List<RemainingInvoiceDocumentItemDto> items) {
        this(id, ticketId, customerQuotationId, depositNoticeId, baseNumber, version, docNumber, status, supersededById,
            reference, depositReference, docDate, notes, customerName, customerTaxId, customerBranch, customerAddress,
            projectName, itemsTotal, depositDeduction, netAmount, vatAmount, grandTotal, createdById, createdByName,
            preparerId, preparerName, createdAt, updatedAt, issuedById, issuedByName, issuedAt, addresseeCustomerId,
            typedTotal, deliveryRequestId, items, null, null, null, false, false);
    }

    public IssueNames names() {
        return new IssueNames(addresseeCustomerId);
    }
}
