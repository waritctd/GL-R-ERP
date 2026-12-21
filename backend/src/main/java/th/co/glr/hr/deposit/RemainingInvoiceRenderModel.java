package th.co.glr.hr.deposit;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

/** Everything {@link RemainingInvoicePdfRenderer} prints: the STORED document, nothing recomputed. */
public record RemainingInvoiceRenderModel(
    LocalDate docDate,
    String docNumber,
    String customerName,
    String customerBranch,
    String customerTaxId,
    String customerAddress,
    String projectName,
    String reference,
    String depositReference,
    List<RemainingInvoiceItemDto> items,
    BigDecimal depositDeduction,
    BigDecimal netAmount,
    BigDecimal vatAmount,
    BigDecimal grandTotal,
    String preparerName,
    // the chosen preparer's own signature image (hr.employee_signature), or null when none is on file
    byte[] preparerSignature,
    // feedback #88: net minus (items - deposit) on a typed total, printed as a ส่วนลด / ปรับยอด line; null = none
    BigDecimal adjustment,
    // what that line is called; null = ส่วนลด / ปรับยอด. A round's invoice must not read as a discount (spec 0007).
    String adjustmentLabel,
    // spec 0029: n of "ใบแจ้งหนี้บางส่วน ครั้งที่ n"; null = not a partial notice
    Integer partialNo
) {
    public RemainingInvoiceRenderModel(LocalDate docDate, String docNumber, String customerName, String customerBranch,
                                       String customerTaxId, String customerAddress, String projectName, String reference,
                                       String depositReference, List<RemainingInvoiceItemDto> items,
                                       BigDecimal depositDeduction, BigDecimal netAmount, BigDecimal vatAmount,
                                       BigDecimal grandTotal, String preparerName, byte[] preparerSignature,
                                       BigDecimal adjustment, String adjustmentLabel) {
        this(docDate, docNumber, customerName, customerBranch, customerTaxId, customerAddress, projectName, reference,
            depositReference, items, depositDeduction, netAmount, vatAmount, grandTotal, preparerName, preparerSignature,
            adjustment, adjustmentLabel, null);
    }

    public RemainingInvoiceRenderModel(LocalDate docDate, String docNumber, String customerName, String customerBranch,
                                       String customerTaxId, String customerAddress, String projectName, String reference,
                                       String depositReference, List<RemainingInvoiceItemDto> items,
                                       BigDecimal depositDeduction, BigDecimal netAmount, BigDecimal vatAmount,
                                       BigDecimal grandTotal, String preparerName, byte[] preparerSignature) {
        this(docDate, docNumber, customerName, customerBranch, customerTaxId, customerAddress, projectName, reference,
            depositReference, items, depositDeduction, netAmount, vatAmount, grandTotal, preparerName, preparerSignature, null, null, null);
    }

    /** A document with no signature image. */
    public RemainingInvoiceRenderModel(LocalDate docDate, String docNumber, String customerName, String customerBranch,
                                       String customerTaxId, String customerAddress, String projectName, String reference,
                                       String depositReference, List<RemainingInvoiceItemDto> items,
                                       BigDecimal depositDeduction, BigDecimal netAmount, BigDecimal vatAmount,
                                       BigDecimal grandTotal, String preparerName) {
        this(docDate, docNumber, customerName, customerBranch, customerTaxId, customerAddress, projectName, reference,
            depositReference, items, depositDeduction, netAmount, vatAmount, grandTotal, preparerName, null);
    }
}
