package th.co.glr.hr.paymentreversal;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

public final class PaymentReversalDtos {

    private PaymentReversalDtos() {}

    /** Something that was worked out from this money and has to be dealt with first. {@code link}: where to see it. */
    public record ReversalBlocker(String code, String title, String detail, String link, String linkLabel) {}

    /** What reversing one payment would do. With any {@code blockers}, nothing can be reversed yet. */
    public record ReversalPreview(long receiptId, String kind, BigDecimal amount, BigDecimal paidBefore, BigDecimal paidAfter,
                          BigDecimal outstandingBefore, BigDecimal outstandingAfter, String paymentStatusBefore,
                          String paymentStatusAfter, boolean slipReturns, List<ReversalBlocker> blockers) {}

    /** One row of the finance page's payment list, reversed rows included. */
    public record ReversalReceipt(long id, String kind, BigDecimal amount, String currency, Instant receivedAt, String receiptRef,
                      String note, Long depositNoticeId, String recordedByName, String source, Long splitFromReceiptId,
                      boolean fromSlip, Instant reversedAt, String reversedByName, String reversalReason,
                      String reversalNote) {}

    public record ReverseRequest(String reason, String note) {}
}
