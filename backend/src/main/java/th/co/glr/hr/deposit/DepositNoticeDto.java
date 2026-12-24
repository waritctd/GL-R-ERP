package th.co.glr.hr.deposit;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;

public record DepositNoticeDto(
    long              id,
    long              ticketId,
    String            docType,
    int               version,
    String            docNumber,
    LocalDate         issueDate,
    String            status,
    String            customerName,
    String            customerTaxId,
    String            customerAddress,
    String            projectName,
    String            reference,
    String            currency,
    BigDecimal        depositPercent,
    BigDecimal        subtotal,
    BigDecimal        depositAmount,
    BigDecimal        vatPercent,
    BigDecimal        vatAmount,
    BigDecimal        totalPayable,
    List<String>      notes,
    // One-render gap (issue #752): DepositNoticeService.issue defers the PDF/XLSX render to an afterCommit
    // callback (renderAfterCommit, PR #721), so the DTO returned by issue() itself still reports these false —
    // built before the render runs — even though the document is otherwise fully ISSUED.
    boolean           hasPdf,
    boolean           hasXlsx,
    String            issuedByName,
    String            preparerName,
    Long              preparerId,
    OffsetDateTime    createdAt,
    OffsetDateTime    updatedAt,
    List<DepositNoticeItemDto> items,
    // true when customerName/TaxId/Address are the quotation party's (read-only in the editor), false for stored values
    boolean           customerFromQuotation,
    // เรียน picked from the customer list instead of the quotation's customer (feedback #74); null = the quotation's
    Long              addresseeCustomerId,
    // V252: set only on a CANCELLED notice (#77)
    String            cancelReason,
    OffsetDateTime    cancelledAt,
    String            cancelledByName,
    // V255 (feedback #88): the VAT-inclusive total the rep typed; null = computed from depositPercent
    BigDecimal        typedTotal,
    // V272 (S9): the Express AI number, its date and file; aiAwaitingMoney = an AI number is set and no money is confirmed yet
    String            aiNumber,
    LocalDate         aiDate,
    Long              aiAttachmentId,
    boolean           aiAwaitingMoney,
    // V299 (request #153). printedBranch is the rep's stored choice: null = never chosen (the notice prints as before:
    // the branch joined to the end of customerAddress), "" = print none, else the name. customerBranch is what prints in
    // brackets after the name; on a never-chosen notice it is instead the branch joined to the end of customerAddress,
    // so the form can show the address without it. customerId is the customer-list row the header came from, if any.
    String            customerBranch,
    String            printedBranch,
    Long              customerId
) {
    /** The pre-V299 shape (no printed branch) -- kept so every existing construction site compiles unchanged. */
    public DepositNoticeDto(long id, long ticketId, String docType, int version, String docNumber, LocalDate issueDate,
                            String status, String customerName, String customerTaxId, String customerAddress,
                            String projectName, String reference, String currency, BigDecimal depositPercent,
                            BigDecimal subtotal, BigDecimal depositAmount, BigDecimal vatPercent, BigDecimal vatAmount,
                            BigDecimal totalPayable, List<String> notes, boolean hasPdf, boolean hasXlsx,
                            String issuedByName, String preparerName, Long preparerId, OffsetDateTime createdAt,
                            OffsetDateTime updatedAt, List<DepositNoticeItemDto> items, boolean customerFromQuotation,
                            Long addresseeCustomerId, String cancelReason, OffsetDateTime cancelledAt,
                            String cancelledByName, BigDecimal typedTotal, String aiNumber, LocalDate aiDate,
                            Long aiAttachmentId, boolean aiAwaitingMoney) {
        this(id, ticketId, docType, version, docNumber, issueDate, status, customerName, customerTaxId,
            customerAddress, projectName, reference, currency, depositPercent, subtotal, depositAmount, vatPercent,
            vatAmount, totalPayable, notes, hasPdf, hasXlsx, issuedByName, preparerName, preparerId, createdAt,
            updatedAt, items, customerFromQuotation, addresseeCustomerId, cancelReason, cancelledAt, cancelledByName,
            typedTotal, aiNumber, aiDate, aiAttachmentId, aiAwaitingMoney, null, null, null);
    }

    /** The pre-V272 shape (no AI number) -- kept so every existing construction site compiles unchanged. */
    public DepositNoticeDto(long id, long ticketId, String docType, int version, String docNumber, LocalDate issueDate,
                            String status, String customerName, String customerTaxId, String customerAddress,
                            String projectName, String reference, String currency, BigDecimal depositPercent,
                            BigDecimal subtotal, BigDecimal depositAmount, BigDecimal vatPercent, BigDecimal vatAmount,
                            BigDecimal totalPayable, List<String> notes, boolean hasPdf, boolean hasXlsx,
                            String issuedByName, String preparerName, Long preparerId, OffsetDateTime createdAt,
                            OffsetDateTime updatedAt, List<DepositNoticeItemDto> items, boolean customerFromQuotation,
                            Long addresseeCustomerId, String cancelReason, OffsetDateTime cancelledAt,
                            String cancelledByName, BigDecimal typedTotal) {
        this(id, ticketId, docType, version, docNumber, issueDate, status, customerName, customerTaxId,
            customerAddress, projectName, reference, currency, depositPercent, subtotal, depositAmount, vatPercent,
            vatAmount, totalPayable, notes, hasPdf, hasXlsx, issuedByName, preparerName, preparerId, createdAt,
            updatedAt, items, customerFromQuotation, addresseeCustomerId, cancelReason, cancelledAt, cancelledByName,
            typedTotal, null, null, null, false);
    }

    /** The pre-V252 shape (never cancelled) -- kept so every existing construction site compiles unchanged. */
    public DepositNoticeDto(long id, long ticketId, String docType, int version, String docNumber, LocalDate issueDate,
                            String status, String customerName, String customerTaxId, String customerAddress,
                            String projectName, String reference, String currency, BigDecimal depositPercent,
                            BigDecimal subtotal, BigDecimal depositAmount, BigDecimal vatPercent, BigDecimal vatAmount,
                            BigDecimal totalPayable, List<String> notes, boolean hasPdf, boolean hasXlsx,
                            String issuedByName, String preparerName, Long preparerId, OffsetDateTime createdAt,
                            OffsetDateTime updatedAt, List<DepositNoticeItemDto> items, boolean customerFromQuotation,
                            Long addresseeCustomerId) {
        this(id, ticketId, docType, version, docNumber, issueDate, status, customerName, customerTaxId,
            customerAddress, projectName, reference, currency, depositPercent, subtotal, depositAmount, vatPercent,
            vatAmount, totalPayable, notes, hasPdf, hasXlsx, issuedByName, preparerName, preparerId, createdAt,
            updatedAt, items, customerFromQuotation, addresseeCustomerId, null, null, null, null, null, null, null, false);
    }

    public IssueNames names() {
        return new IssueNames(addresseeCustomerId);
    }
}
