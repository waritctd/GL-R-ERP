package th.co.glr.hr.goodsloan;

import static th.co.glr.hr.common.WarehousePaper.esc;
import static th.co.glr.hr.common.WarehousePaper.fact;
import static th.co.glr.hr.common.WarehousePaper.money;
import static th.co.glr.hr.common.WarehousePaper.qty;
import static th.co.glr.hr.common.WarehousePaper.wrapLines;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.math.BigDecimal;
import org.apache.poi.ss.usermodel.Row;
import th.co.glr.hr.common.WarehousePaper;
import th.co.glr.hr.goodsloan.GoodsLoanDtos.Line;
import th.co.glr.hr.goodsloan.GoodsLoanDtos.LoanDto;

/** The ใบยืมสินค้า paper, form F-WH-012(1), as board DD12 has it. An extension does not change it. */
public final class GoodsLoanDocument {
    private GoodsLoanDocument() {}

    static final String FORM_NO = "F-WH-012(1)";
    private static final String TITLE = "ใบยืมสินค้า";
    private static final String[] SIGNERS = {"ผู้รับ", "ผู้ส่ง", "จนท.คลังสินค้า/ผจก.คลังสินค้า"};
    private static final String[] TERMS = {"เงื่อนไขการยืม",
        "1. กำหนดระยะเวลาในการยืมสินค้า ภายใน 7 วัน นับจากวันที่ออกเอกสาร",
        "2. สินค้าที่ยืมไปต้องนำกลับมาในสภาพเดิม หากสูญหายหรือชำรุด ทางบริษัทจะเรียกเก็บเงินตามมูลค่าของสินค้านั้นๆ",
        "3. หากต้องการยืมสินค้า เกินจากระยะเวลาที่กำหนด ให้แจ้งกับทางบริษัททราบเพื่อดำเนินการต่ออายุระยะเวลาในการยืมสินค้า"};
    private static final String CSS = ".box>div:first-child{width:auto;flex:1}.box>div+div{width:38.8%;box-sizing:border-box;border-left:1px solid #000}"
        + ".terms{border:1px solid #000;margin-top:2mm;padding:2mm 3mm;line-height:1.5;font-size:8.5pt}"
        + "tbody td{border:1px solid #000}.foot .t{width:29.9%;box-sizing:border-box}";

    public static byte[] pdf(LoanDto g) {
        return WarehousePaper.pdf(html(g));
    }

    public static String html(LoanDto g) {
        boolean cancelled = GoodsLoanDtos.CANCELLED.equals(g.status());
        StringBuilder rows = new StringBuilder();
        double used = 0;
        for (Line l : g.lines()) {
            rows.append("<tr><td class=c>").append(l.lineNo()).append("</td><td>").append(esc(l.itemCode()))
                .append("</td><td>").append(esc(l.description())).append("</td><td class=r>").append(qty(l.qtyRequested()))
                .append("</td><td class=r>").append(qty(l.qtyLent())).append("</td><td class=r>").append(price(l.unitPrice()))
                .append("</td><td class=r>").append(money(l.amount())).append("</td><td>").append(esc(l.note())).append("</td></tr>");
            used += 2.4 + 5.2 * Math.max(wrapLines(l.description(), 30), Math.max(wrapLines(l.itemCode(), 11), wrapLines(l.note(), 9)));
        }
        rows.append(WarehousePaper.filler(112 - used, 8));
        return WarehousePaper.open(TITLE, g.docNumber(), g.loanedOn(), cancelled, CSS)
            + "<div class=box><div>" + fact("รหัสลูกค้า", null, g.customerCode()) + fact("ชื่อลูกค้า", null, holder(g))
            + fact("ที่อยู่", null, g.address()) + fact("ผู้ติดต่อ", null, g.contactName()) + "</div><div>"
            + fact("พนักงานผู้ยืม:", null, g.borrowerName()) + fact("โทร:", null, g.borrowerPhone())
            + fact("QT. No.:", null, g.qtNumber()) + fact("เลขที่อ้างอิง :", null, g.reference()) + "</div></div>"
            + "<div class=terms>" + String.join("<br>", TERMS) + "</div>"
            + "<table><colgroup><col style='width:5.2%'><col style='width:13.2%'><col style='width:32.8%'><col style='width:9.2%'>"
            + "<col style='width:9.7%'><col style='width:9.7%'><col style='width:9.7%'><col style='width:10.5%'></colgroup>"
            + "<thead><tr><th>ลำดับ</th><th>รหัสสินค้า</th><th>รายละเอียด / Serial</th><th>จำนวน<br>ขอยืม</th><th>จำนวนยืม</th>"
            + "<th>ราคา</th><th>ราคารวม</th><th>หมายเหตุ</th></tr></thead><tbody>" + rows + "</tbody></table>"
            + "<div class=end><div class=foot>" + WarehousePaper.note(g.note(), cancelled, g.cancelReason())
            + WarehousePaper.moneyTotals(g.netAmount(), g.vatAmount(), g.totalAmount()) + "</div>"
            + WarehousePaper.close(FORM_NO, SIGNERS);
    }

    public static byte[] xlsx(LoanDto g) {
        boolean cancelled = GoodsLoanDtos.CANCELLED.equals(g.status());
        try (var book = new WarehousePaper.Book(TITLE, g.docNumber(), g.loanedOn(), cancelled, 8, 5)) {
            String[][] info = {{"รหัสลูกค้า", g.customerCode(), "พนักงานผู้ยืม:", g.borrowerName()},
                {"ชื่อลูกค้า", holder(g), "โทร:", g.borrowerPhone()}, {"ที่อยู่", g.address(), "QT. No.:", g.qtNumber()},
                {"ผู้ติดต่อ", g.contactName(), "เลขที่อ้างอิง :", g.reference()}};
            for (String[] row : info) {
                Row x = book.row();
                book.put(x, 0, row[0], book.label);
                book.put(x, 2, row[1], null);
                book.put(x, 3, row[2], book.label);
                book.merge(x, 3, 4);
                book.put(x, 5, row[3], null);
                book.merge(x, 5, 7);
            }
            book.gap();
            for (int i = 0; i < TERMS.length; i++) {
                book.put(book.row(), 0, TERMS[i], i == 0 ? book.label : null);
            }
            book.gap();
            book.heads("ลำดับ", "รหัสสินค้า", "รายละเอียด / Serial", "จำนวนขอยืม", "จำนวนยืม", "ราคา", "ราคารวม", "หมายเหตุ");
            for (Line l : g.lines()) {
                Row x = book.row();
                book.num(x, 0, BigDecimal.valueOf(l.lineNo()), book.qty);
                book.put(x, 1, l.itemCode(), book.text);
                book.put(x, 2, l.description(), book.text);
                book.num(x, 3, l.qtyRequested(), book.qty);
                book.num(x, 4, l.qtyLent(), book.qty);
                book.num(x, 5, l.unitPrice(), fine(l.unitPrice()) ? book.num4 : book.num);
                book.num(x, 6, l.amount(), book.num);
                book.put(x, 7, l.note(), book.text);
            }
            book.gap();
            book.note(g.note(), cancelled, g.cancelReason());
            book.total(5, "มูลค่ารวม", g.netAmount(), book.num);
            book.total(5, "ภาษีมูลค่าเพิ่ม", g.vatAmount(), book.num);
            book.total(5, "สุทธิ", g.totalAmount(), book.num);
            return book.finish(FORM_NO, new int[] {0, 3, 5}, SIGNERS, 8, 18, 48, 14, 14, 16, 16, 24);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static String holder(LoanDto g) {
        return "INTERNAL".equals(g.holderKind()) && WarehousePapers.blank(g.holderName()) ? "ใช้ภายใน" : g.holderName();
    }

    /** Two decimals as on the board; the finer ones only when the price was typed with them, so the sum can be checked. */
    private static String price(BigDecimal v) {
        return fine(v) ? WarehousePaper.price4(v) : money(v);
    }

    private static boolean fine(BigDecimal v) {
        return v != null && v.stripTrailingZeros().scale() > 2;
    }
}
