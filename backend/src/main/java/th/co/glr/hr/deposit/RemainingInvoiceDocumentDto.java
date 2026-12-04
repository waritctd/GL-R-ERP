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

    List<RemainingInvoiceDocumentItemDto> items
) {
    public IssueNames names() {
        return new IssueNames(addresseeCustomerId);
    }
}
