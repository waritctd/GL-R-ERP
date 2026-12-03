package th.co.glr.hr.creditnote;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

/** Spec 0010 wire shapes. */
public record CreditNoteDto(long id, long ticketId, String ticketCode, String docNumber, String status,
                            String invoiceKind, String invoiceNumber, BigDecimal invoiceAmount, String reasonCode,
                            String reasonText, List<Line> lines, BigDecimal netAmount, BigDecimal vatAmount,
                            BigDecimal totalAmount, BigDecimal refundedAmount, String customerName,
                            String customerTaxId, String customerAddress, String createdByName, Instant createdAt,
                            String cancelReason) {

    public record Line(String description, BigDecimal quantity, String unit, BigDecimal unitPrice, BigDecimal amount) {}

    public record Invoice(String kind, String number, BigDecimal amount) {}

    /** {@code refundable}: money received above what the deal now owes. */
    public record Page(List<CreditNoteDto> creditNotes, List<Invoice> invoices, BigDecimal refundable,
                       BigDecimal vatPercent, boolean canManage) {}

    public record CreateRequest(String invoiceKind, String invoiceNumber, String reasonCode, String reasonText,
                                List<Line> lines) {}

    public record CancelRequest(String reason) {}

    public record RefundRequest(BigDecimal amount, LocalDate refundedOn, String note) {}
}
