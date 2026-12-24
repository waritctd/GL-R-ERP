package th.co.glr.hr.goodsissue;

import static th.co.glr.hr.common.WarehousePaper.date;
import static th.co.glr.hr.common.WarehousePaper.esc;
import static th.co.glr.hr.common.WarehousePaper.fact;
import static th.co.glr.hr.common.WarehousePaper.money;
import static th.co.glr.hr.common.WarehousePaper.price4;
import static th.co.glr.hr.common.WarehousePaper.qty;
import static th.co.glr.hr.common.WarehousePaper.wrapLines;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.math.BigDecimal;
import org.apache.poi.ss.usermodel.Row;
import th.co.glr.hr.common.WarehousePaper;
import th.co.glr.hr.goodsissue.GoodsIssueDtos.GoodsIssueDto;
import th.co.glr.hr.goodsissue.GoodsIssueDtos.Line;

/**
 * The ใบจ่ายสินค้า paper, form F-WH-012(1): one A4 page of HTML printed by headless Chromium (which shapes Thai correctly)
 * and the same layout as a workbook. A long item list runs over more pages with the column heads repeated; the totals and the
 * three signature boxes follow the last row. A cancelled paper stays readable, marked ยกเลิก.
 */
public final class GoodsIssueDocument {
    private GoodsIssueDocument() {}

    static final String FORM_NO = "F-WH-012(1)";
    private static final String TITLE = "ใบจ่ายสินค้า";
    private static final String[] SIGNERS = {"ผู้รับ", "ผู้ส่ง", "จนท.คลังสินค้า/ผจก.คลังสินค้า"};

    public static byte[] pdf(GoodsIssueDto g) {
        return WarehousePaper.pdf(html(g));
    }

    public static String html(GoodsIssueDto g) {
        boolean cancelled = GoodsIssueDtos.CANCELLED.equals(g.status());
        StringBuilder rows = new StringBuilder();
        for (Line l : g.lines()) {
            rows.append("<tr><td class=c>").append(l.lineNo()).append("</td><td>").append(esc(l.itemCode()))
                .append("</td><td>").append(esc(l.description())).append("</td><td class=r>").append(money(l.boxes()))
                .append("</td><td class=r>").append(qty(l.qtyOrdered())).append("</td><td class=r>").append(qty(l.qtyIssued()))
                .append("</td><td class=r>").append(price4(l.unitPrice())).append("</td><td class=r>").append(money(l.packPrice()))
                .append("</td><td class=r>").append(money(l.amount())).append("</td><td>").append(esc(l.note())).append("</td></tr>");
        }
        // A short list still fills the sheet like the printed form; a long one runs over to the next page.
        // The filler is what is left of the sheet after the rows, each sized from the lines its text wraps to (about 24 characters
        // of description, 8 of code and 7 of note fit a line, 5.2 mm a line), so a long description never pushes the totals to a
        // second page when they would fit on the first.
        double used = 0;
        for (Line l : g.lines()) {
            int lines = Math.max(1, Math.max(wrapLines(l.description(), 24), Math.max(wrapLines(l.itemCode(), 8), wrapLines(l.note(), 7))));
            used += 2.2 + 5.2 * lines;
        }
        rows.append(WarehousePaper.filler(108 - used, 10));
        String cash = "CASH".equals(g.paymentTerms()) ? "&#9745;" : "&#9744;";
        String credit = "CREDIT".equals(g.paymentTerms()) ? "&#9745;" : "&#9744;";
        String days = "CREDIT".equals(g.paymentTerms()) && g.creditDays() != null ? "&nbsp;" + g.creditDays() + "&nbsp;" : "...........";
        return WarehousePaper.open(TITLE, g.docNumber(), g.issuedOn(), cancelled, "")
            + "<div class=box><div>" + fact("เลขประจำตัวผู้เสียภาษี", null, g.customerTaxId())
            + fact("ชื่อลูกค้า", null, g.customerName()) + fact("ที่อยู่", null, g.customerAddress())
            + fact("ผู้ติดต่อ", null, g.contactName()) + "</div>"
            + "<div>" + fact("เลขที่ใบส่งสินค้า Inv. No:", "38mm", g.invoiceNumber())
            + fact("วันที่:", "38mm", date(g.issuedOn())) + fact("เลขที่ใบสั่งซื้อ Po. No. / QT. No.:", "38mm", g.qtNumber())
            + fact("พนักงานขาย:", "38mm", g.salespersonName())
            + "<div><span class=k style='min-width:38mm'>เงื่อนไขการชำระเงิน:</span> " + cash + " เงินสด &nbsp; " + credit
            + " เครดิต" + days + "วัน</div></div></div>"
            + "<table><colgroup><col style='width:12mm'><col style='width:20mm'><col><col style='width:13mm'><col style='width:12mm'>"
            + "<col style='width:12mm'><col style='width:18mm'><col style='width:15mm'><col style='width:19mm'><col style='width:18mm'></colgroup>"
            + "<thead><tr><th>ลำดับ</th><th>รหัสสินค้า</th><th>รายละเอียด</th><th>จำนวน<br>กล่อง</th><th>จำนวน<br>สั่ง</th>"
            + "<th>จำนวน<br>จ่าย</th><th>ราคา/หน่วย</th><th>ราคา/แพค</th><th>ราคารวม</th><th>หมายเหตุ</th></tr></thead><tbody>"
            + rows + "</tbody></table>"
            + "<div class=end><div class=foot>" + WarehousePaper.note(g.note(), cancelled, g.cancelReason())
            + WarehousePaper.moneyTotals(g.netAmount(), g.vatAmount(), g.totalAmount()) + "</div>"
            + WarehousePaper.close(FORM_NO, SIGNERS);
    }

    /** The same paper as a workbook: header block, the ten columns, totals, signatures. */
    public static byte[] xlsx(GoodsIssueDto g) {
        boolean cancelled = GoodsIssueDtos.CANCELLED.equals(g.status());
        try (var book = new WarehousePaper.Book(TITLE, g.docNumber(), g.issuedOn(), cancelled, 10, 8)) {
            String[][] info = {
                {"เลขประจำตัวผู้เสียภาษี", g.customerTaxId(), "เลขที่ใบส่งสินค้า Inv. No:", g.invoiceNumber()},
                {"ชื่อลูกค้า", g.customerName(), "วันที่:", date(g.issuedOn())},
                {"ที่อยู่", g.customerAddress(), "เลขที่ใบสั่งซื้อ Po. No. / QT. No.:", g.qtNumber()},
                {"ผู้ติดต่อ", g.contactName(), "พนักงานขาย:", g.salespersonName()},
                {"", "", "เงื่อนไขการชำระเงิน:", terms(g)}};
            for (String[] row : info) {
                Row x = book.row();
                book.put(x, 0, row[0], book.label);
                book.put(x, 2, row[1], null);
                book.put(x, 5, row[2], book.label);
                book.merge(x, 5, 7);
                book.put(x, 8, row[3], null);
                book.merge(x, 8, 9);
            }
            book.gap();
            book.heads("ลำดับ", "รหัสสินค้า", "รายละเอียด", "จำนวนกล่อง", "จำนวนสั่ง", "จำนวนจ่าย", "ราคา/หน่วย", "ราคา/แพค", "ราคารวม",
                "หมายเหตุ");
            for (Line l : g.lines()) {
                Row x = book.row();
                book.num(x, 0, BigDecimal.valueOf(l.lineNo()), book.qty);
                book.put(x, 1, l.itemCode(), book.text);
                book.put(x, 2, l.description(), book.text);
                book.num(x, 3, l.boxes(), book.num);
                book.num(x, 4, l.qtyOrdered(), book.qty);
                book.num(x, 5, l.qtyIssued(), book.qty);
                book.num(x, 6, l.unitPrice(), book.num4);
                book.num(x, 7, l.packPrice(), book.num);
                book.num(x, 8, l.amount(), book.num);
                book.put(x, 9, l.note(), book.text);
            }
            book.gap();
            book.note(g.note(), cancelled, g.cancelReason());
            book.total(7, "มูลค่ารวม", g.netAmount(), book.num);
            book.total(7, "ภาษีมูลค่าเพิ่ม", g.vatAmount(), book.num);
            book.total(7, "สุทธิ", g.totalAmount(), book.num);
            return book.finish(FORM_NO, new int[] {0, 3, 6}, SIGNERS, 8, 16, 46, 13, 12, 12, 16, 15, 18, 22);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static String terms(GoodsIssueDto g) {
        return "CASH".equals(g.paymentTerms()) ? "เงินสด" : "CREDIT".equals(g.paymentTerms())
            ? "เครดิต " + g.creditDays() + " วัน" : "";
    }
}
