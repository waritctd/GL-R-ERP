package th.co.glr.hr.deposit;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

/**
 * Prefill + preview payload for the ใบแจ้งหนี้ส่วนที่เหลือ download dialog
 * ({@code GET /api/tickets/{ticketId}/remaining-invoice/options}). Every field here is a
 * DEFAULT/SUGGESTION, never a stored choice — there is no table backing this document (owner
 * decision: stateless, one-click-capable). The dialog lets the caller override
 * {@code defaultReference}/{@code defaultDepositReference}/{@code defaultIssueDate} and the
 * {@code noteTemplates} selection before calling the {@code /file} endpoint with the same values
 * as query params; a bare {@code /file} call with no params reproduces exactly this preview.
 *
 * <p>{@code itemCount} is informational only: the printed sheet flows onto extra rows and pages, so there is
 * no item capacity to refuse.
 *
 * <p>{@code quotationOptions}/{@code defaultQuotationId} (owner ruling, 2026-09-17 — see
 * DepositNoticeService's own "Remaining Invoice" section header comment): a deal can have several
 * ACCEPTED quotations (designer asks first, owner/buyer makes the final one) that each qualify as
 * a remaining-invoice source. {@code quotationOptions} is non-empty ONLY when two or more qualify
 * — the dialog is meant to show the ใบเสนอราคา picker only in that case, never for the common
 * one-quotation deal. {@code blockingReason} reports (without throwing — see
 * DepositNoticeService#getRemainingInvoiceOptions's own Javadoc) the two states that make this
 * document currently un-downloadable: an accepted quotation with no matching issued deposit
 * notice yet, or a deposit that would make the net amount negative. (A third state — the matched
 * notice's own subtotal disagreeing with its quotation — used to block here too; owner ruling D11,
 * 2026-09-17, dropped it: items and the deduction now come from the matched notice's own item
 * snapshot, so an edited/re-issued notice's different amount IS the agreed amount, not a
 * mismatch.) The dialog disables the download button whenever this is non-null.
 */
public record RemainingInvoiceOptionsDto(
    String     docNumber,
    LocalDate  defaultIssueDate,
    String     defaultReference,
    List<ReferenceOption> referenceOptions,
    String     defaultDepositReference,
    List<ReferenceOption> depositReferenceOptions,
    List<DocumentNoteTemplateDto> noteTemplates,
    int        itemCount,
    BigDecimal itemsTotal,
    BigDecimal depositAmount,
    BigDecimal netAmount,
    BigDecimal vatAmount,
    BigDecimal totalPayable,
    List<QuotationOption> quotationOptions,
    Long       defaultQuotationId,
    String     blockingReason,
    /** Deposit taken outside the portal and no receipt recorded yet: the invoice would bill in full. A warning only. */
    boolean    outsideDepositMissing,
    /** Spec 0029: the quotation's goods lines for the partial picker (qty above 0 only). */
    List<PartialLine> lines,
    /** Spec 0029 rule 7: asked for with a delivery round, the round's lines that match no pickable line (or exceed what is left). */
    List<UnmatchedRoundLine> unmatchedRoundLines
) {
    /** A line of the round the invoice cannot bill as picked: its text and the quantity left over. */
    public record UnmatchedRoundLine(String description, BigDecimal qty) {}

    /** One pickable goods line: {@code seq} is the resolved line's own seq; billedQty = on other ISSUED partial notices. */
    public record PartialLine(int seq, String description, String unit, BigDecimal qty, BigDecimal amount, BigDecimal billedQty, BigDecimal leftQty,
                              /** With a delivery round: that round's quantity on this line (capped at leftQty), else null. */ BigDecimal roundQty) {}

    /** One selectable reference/deposit-reference suggestion: value is what the caller would send back as the query
     * param, label is what the dialog displays (identical today, kept separate so a future richer label — e.g.
     * amount alongside a receipt ref — does not require a shape change). */
    public record ReferenceOption(String value, String label) {}

    /** One selectable "final quotation" source: value is the quotation id the caller would send back as
     * quotationId, label is the quotation's own number plus its recipient type/label — e.g. "QT-2026-0042" — so
     * the dialog can tell a designer's early quotation apart from the buyer's final one. */
    public record QuotationOption(long value, String label) {}
}
