package th.co.glr.hr.creditnote;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

/** Spec 0010 wire shapes. */
public record CreditNoteDto(long id, long ticketId, String ticketCode, String docNumber, String status,
                            String invoiceKind, String invoiceNumber, BigDecimal invoiceAmount, String reasonCode,
                            String reasonText, List<CreditLine> lines, BigDecimal netAmount, BigDecimal vatAmount,
                            BigDecimal totalAmount, BigDecimal refundedAmount, String customerName,
                            String customerTaxId, String customerAddress, String createdByName, Instant createdAt,
                            String cancelReason) {

    public record CreditLine(String description, BigDecimal quantity, String unit, BigDecimal unitPrice, BigDecimal amount) {}

    public record CreditableInvoice(String kind, String number, BigDecimal amount) {}

    /** {@code refundable}: money received above what the deal now owes. */
    public record CreditNotePage(List<CreditNoteDto> creditNotes, List<CreditableInvoice> invoices, BigDecimal refundable,
                       BigDecimal vatPercent, boolean canManage) {}

    public record CreditNoteIssueRequest(String invoiceKind, String invoiceNumber, BigDecimal invoiceAmount, String reasonCode, String reasonText,
                                List<CreditLine> lines) {}

    public record CreditNoteCancelRequest(String reason) {}

    public record CreditNoteRefundRequest(BigDecimal amount, LocalDate refundedOn, String note) {}
}
