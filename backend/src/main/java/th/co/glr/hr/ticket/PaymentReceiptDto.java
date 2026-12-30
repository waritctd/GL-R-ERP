package th.co.glr.hr.ticket;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;

public record PaymentReceiptDto(
    long receiptId,
    long ticketId,
    String kind,
    BigDecimal amount,
    String currency,
    Instant receivedAt,
    long recordedById,
    String recordedByName,
    String note,
    Long depositNoticeId,
    String receiptRef,
    Instant createdAt,
    // V213: MANUAL (typed by account) or EXPRESS (uploaded; receiptRef is then the Express document number), and the
    // payer name as the Express file printed it (null for MANUAL).
    String source,
    String customerName,
    // V272 (S9): ticked "ทำใน Express แล้ว" by Sales Support or accounting; all null while not ticked
    Instant expressDoneAt,
    Long expressDoneById,
    String expressDoneByName,
    // V295: the deposit receipt this goods receipt was split out of (same transfer); null otherwise
    Long splitFromReceiptId,
    // V311 (spec 0037): the Express AI number the payment holds itself
    String aiNumber,
    LocalDate aiDate,
    Long aiAttachmentId,
    // a deposit or goods payment with no issued notice and no tax invoice: a number may be set
    boolean aiOpen,
    // a tax invoice, or a numbered notice, takes precedence over the payment's own number
    boolean aiSuperseded
) {}
