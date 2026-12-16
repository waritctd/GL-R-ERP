package th.co.glr.hr.paymentslip;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;

public record PaymentSlipDto(long id, long ticketId, String ticketCode, String customerName, String projectName,
                             BigDecimal amount, LocalDate transferDate, String note, String status,
                             long submittedById, String submittedByName, Instant submittedAt, String returnReason,
                             Long receiptId, long attachmentId, String fileName, String mimeType,
                             String sourceInvoiceNumber) {

    /** A deal that money can be sent for. Carries no price beyond what is still owed (owner ruling 2026-12-03). */
    public record OpenDeal(long ticketId, String code, String customerName, String projectName, BigDecimal amountDue) {}

    /** Recorded money with no confirmed slip. */
    public record MissingReceipt(long receiptId, long ticketId, String ticketCode, String customerName, String kind,
                                 BigDecimal amount, Instant receivedAt, String source, boolean pendingSlip) {}
}
