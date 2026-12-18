package th.co.glr.hr.salesdocuments;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

/** Wire shapes of the เอกสารขาย › การเงิน lists (spec 0015 S8). */
public final class SalesDocumentsDtos {
    private SalesDocumentsDtos() {
    }

    /**
     * One AI or IV number. {@code kind} is IV (a delivery round's tax invoice) or AI (a notice's Express document, S9). {@code moneyState}: PAID, SLIP_WAITING, SLIP_SENT (the slip was sent back), PAY_AFTER_DELIVERY,
     * BILLING, AI_WAITING (AI issued, money not confirmed: S9) or null when nothing is known. {@code amount} is null
     * when the document has none. {@code fileId} is the attached IV or AI file (read it at /api/attachments/{id}/file,
     * which applies its own access rules), null when nothing is attached.
     */
    public record TaxInvoiceRow(String kind, String number, long ticketId, String ticketCode, String customerName,
                                Integer roundNo, LocalDate date, BigDecimal amount, String moneyState, Long fileId, Long ownerId,
                                String ownerName) {
    }

    public record TaxInvoices(List<TaxInvoiceRow> rows) {
    }

    /**
     * One line of การรับเงิน (request #136): a RECEIPT (money in) or a DOCUMENT (an AI/IV recorded but not yet paid).
     * {@code status}: AWAITING_NUMBER, AWAITING_MONEY or COMPLETE. {@code docType}: QT, AI or IV. {@code date}: the Bangkok
     * received date of a receipt, the AI/IV date of a document. {@code dueDate} / {@code overdue} come from
     * TicketRepository#paymentDueStates and are never set on a deposit AI. A RECEIPT's {@code docType} is IV or AI when it holds
     * that number, else QT (the job's quotation number); {@code docCode}: the Express receipt number. {@code docDate}, {@code noticeKind}
     * ("deposit" | "remaining"; a DOCUMENT AI row carries it too, with no noticeId), {@code noticeId} (the ISSUED notice a number can be typed on, null when none) and {@code aiNumber},
     * {@code aiDate}, {@code aiAttachmentId} (that notice's own AI fields, kept even when an IV wins) are the receipt's number cells.
     */
    public record MoneyRow(String rowType, String status, String docType, String docNumber, String receiptKind,
                           long ticketId, String ticketCode, String customerName, String irNumber, int irCount,
                           BigDecimal amount, LocalDate date, Instant receivedAt, LocalDate dueDate, boolean overdue,
                           String moneyState, Long receiptId, String docCode, Instant expressDoneAt,
                           String expressDoneByName, Long fileId, LocalDate docDate, String noticeKind, Long noticeId,
                           String aiNumber, LocalDate aiDate, Long aiAttachmentId,
                           /** The answered quotation behind a QT receipt row, else null. */ Long quotationId,
                           /** A deposit receipt on a job whose deposit was taken outside the portal: no AI to number. */ boolean outsidePortal,
                           /** True when that quotation came from the pricing request flow (no origin); null with no quotationId. */ Boolean quotationLegacy) {
        MoneyRow due(LocalDate dueDate, boolean overdue) {
            return new MoneyRow(rowType, status, docType, docNumber, receiptKind, ticketId, ticketCode, customerName, irNumber, irCount,
                amount, date, receivedAt, dueDate, overdue, moneyState, receiptId, docCode, expressDoneAt, expressDoneByName, fileId,
                docDate, noticeKind, noticeId, aiNumber, aiDate, aiAttachmentId, quotationId, outsidePortal, quotationLegacy);
        }
    }

    /** Status counts follow q/from/to/docType but not status, and not the row cap. {@code todayCount/todayTotal}: receipts
     * of the Bangkok today, ignoring every filter. */
    public record MoneyCounts(int all, int awaitingNumber, int awaitingMoney, int complete, int overdue, int notDue,
                              int noDueDate, int todayCount, BigDecimal todayTotal) {
    }

    public record Money(List<MoneyRow> rows, MoneyCounts counts) {
    }
}
