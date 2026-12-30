package th.co.glr.hr.paymentslip;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

public record PaymentSlipDto(long id, long ticketId, String ticketCode, String customerName, String projectName,
                             BigDecimal amount, LocalDate transferDate, String note, String status,
                             long submittedById, String submittedByName, Instant submittedAt, String returnReason,
                             Long receiptId, long attachmentId, String fileName, String mimeType,
                             String sourceInvoiceNumber, BigDecimal submittedAmount, BigDecimal receiptAmount,
                             /* recorded receipts this slip stands for: its own plus those split out of it (0 = none) */
                             int receiptCount, List<AmountEdit> edits,
                             /* a new slip would be accepted: the job is active and not cancelled */
                             boolean dealOpen,
                             /* spec 0038: DEPOSIT (AI), BALANCE (IV), or null on an older slip */
                             String moneyKind,
                             /* whose name and address the AI is issued in; only on a DEPOSIT slip */
                             AiName ai) {

    /** The copy taken when the slip was sent or corrected, never read from the customer record again. */
    public record AiName(long customerId, String source, String name, String taxId, String branch, String address,
                         Long addressAttachmentId, String addressFileName, String addressMimeType) {}

    /** One tap choice for the AI customer, with what the record says now. */
    public record AiChoice(long customerId, String name, String taxId, String branch, String address, String source) {}

    /** What the last sent-back slip said, so the next one starts from it. */
    public record AiStart(String moneyKind, Long customerId, String source) {}

    /** {@code canSearch}: the viewer may also search the customer list and add a customer. */
    public record AiCustomers(List<AiChoice> choices, AiStart returned, boolean canSearch) {}

    /** One change to the slip's shown amount: a sales or money recorder correction, or the slip following the money. */
    public record AmountEdit(long editedById, String editedByName, Instant editedAt, BigDecimal oldAmount,
                             BigDecimal newAmount, String source) {}

    public PaymentSlipDto withEdits(List<AmountEdit> list) {
        return new PaymentSlipDto(id, ticketId, ticketCode, customerName, projectName, amount, transferDate, note,
            status, submittedById, submittedByName, submittedAt, returnReason, receiptId, attachmentId, fileName,
            mimeType, sourceInvoiceNumber, submittedAmount, receiptAmount, receiptCount, list, dealOpen, moneyKind, ai);
    }

    /** A deal that money can be sent for. Carries no price beyond what is still owed (owner ruling 2026-12-03). */
    public record OpenDeal(long ticketId, String code, String customerName, String projectName, BigDecimal amountDue) {}

    /** Recorded money with no confirmed slip. */
    public record MissingReceipt(long receiptId, long ticketId, String ticketCode, String customerName, String kind,
                                 BigDecimal amount, Instant receivedAt, String source, boolean pendingSlip) {}
}
