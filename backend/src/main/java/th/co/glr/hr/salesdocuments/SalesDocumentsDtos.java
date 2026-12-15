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
                                Integer roundNo, LocalDate date, BigDecimal amount, String moneyState, Long fileId) {
    }

    /** One receipt. {@code kind} DEPOSIT (ใบแจ้งมัดจำ) or BALANCE (ใบแจ้งหนี้ส่วนที่เหลือ); {@code docCode} is the Express
     * document number when the receipt has one. {@code expressDoneAt} / {@code expressDoneByName}: the S9 "ทำใน Express แล้ว"
     * tick, null while not ticked. {@code docKind}/{@code docNumber}/{@code docDate}: the row's own document, IV (the paid delivery
     * round's tax invoice) when it has one, else AI (the issued notice's Express number), else null. {@code noticeKind}
     * ("deposit" | "remaining") and {@code noticeId}: the ISSUED notice a number can be typed on, null when none;
     * {@code aiNumber}/{@code aiDate}/{@code aiAttachmentId}: that notice's own AI fields (kept even when an IV wins). */
    public record ReceivedRow(long receiptId, long ticketId, String ticketCode, String customerName, String kind,
                              String docCode, BigDecimal amount, LocalDate receivedDate, Instant expressDoneAt,
                              String expressDoneByName, String docKind, String docNumber, LocalDate docDate,
                              String noticeKind, Long noticeId, String aiNumber, LocalDate aiDate, Long aiAttachmentId) {
    }

    public record TaxInvoices(List<TaxInvoiceRow> rows) {
    }

    public record Received(List<ReceivedRow> rows) {
    }
}
