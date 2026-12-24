package th.co.glr.hr.goodsloan;

import static th.co.glr.hr.common.WarehousePaper.esc;
import static th.co.glr.hr.common.WarehousePaper.fact;
import static th.co.glr.hr.common.WarehousePaper.qty;
import static th.co.glr.hr.common.WarehousePaper.wrapLines;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import org.apache.poi.ss.usermodel.Row;
import th.co.glr.hr.common.WarehousePaper;
import th.co.glr.hr.goodsloan.GoodsReturnDtos.Line;
import th.co.glr.hr.goodsloan.GoodsReturnDtos.ReturnDto;

/** The ใบรับคืนสินค้า paper, form F-WH-001(2), as board DD12 has it. Damaged pieces are a line of their own. */
public final class GoodsReturnDocument {
    private GoodsReturnDocument() {}

    static final String FORM_NO = "F-WH-001(2)";
    private static final String TITLE = "ใบรับคืนสินค้า";
    private static final String[] SIGNERS = {"ผู้ส่งคืน", "ผู้รับคืน"};
    private static final String CSS = ".box>div:first-child{width:auto;flex:1}tbody td{border:1px solid #000}"
        + ".foot .t{width:46.8%;box-sizing:border-box}";

    private record Printed(String code, String description, BigDecimal qty, String reason, String note) {}

    private static List<Printed> printed(ReturnDto g) {
        List<Printed> rows = new ArrayList<>();
        for (Line l : g.lines()) {
            if (l.qtyGood().signum() > 0) {
                rows.add(new Printed(l.itemCode(), l.description(), l.qtyGood(), l.reason(), ""));
            }
            if (l.qtyDamaged().signum() > 0) {
                rows.add(new Printed(l.itemCode(), l.description(), l.qtyDamaged(), l.reason(), "ชำรุด"));
            }
        }
        return rows;
    }

    public static byte[] pdf(ReturnDto g) {
        return WarehousePaper.pdf(html(g));
    }

    public static String html(ReturnDto g) {
        boolean cancelled = GoodsLoanDtos.CANCELLED.equals(g.status());
        StringBuilder rows = new StringBuilder();
        double used = 0;
        int n = 0;
        for (Printed l : printed(g)) {
            rows.append("<tr><td class=c>").append(++n).append("</td><td>").append(esc(l.code())).append("</td><td>")
                .append(esc(l.description())).append("</td><td class=r>").append(qty(l.qty())).append("</td><td>")
                .append(esc(l.reason())).append("</td><td>").append(l.note()).append("</td></tr>");
            used += 2.4 + 5.2 * Math.max(wrapLines(l.description(), 32), Math.max(wrapLines(l.code(), 11), wrapLines(l.reason(), 16)));
        }
        rows.append(WarehousePaper.filler(156 - used, 6));
        return WarehousePaper.open(TITLE, g.docNumber(), g.returnedOn(), cancelled, CSS)
            + "<div class=box><div>" + fact("รหัสลูกค้า", null, g.customerCode()) + fact("ชื่อลูกค้า", null, customer(g))
            + fact("ที่อยู่", null, g.address()) + fact("ผู้ติดต่อ", null, contact(g)) + "</div></div>"
            + "<table><colgroup><col style='width:5.2%'><col style='width:13.7%'><col style='width:34.3%'><col style='width:9.7%'>"
            + "<col style='width:18.4%'><col style='width:18.7%'></colgroup>"
            + "<thead><tr><th>ลำดับ</th><th>รหัสสินค้า</th><th>รายละเอียด</th><th>จำนวน</th><th>เนื่องจาก</th><th>หมายเหตุ</th></tr></thead>"
            + "<tbody>" + rows + "</tbody></table>"
            + "<div class=end><div class=foot>" + WarehousePaper.note(note(g), cancelled, g.cancelReason())
            + "<div class=t><div><b>รวม</b><b>" + qty(g.qtyGood().add(g.qtyDamaged())) + "</b></div></div></div>"
            + WarehousePaper.close(FORM_NO, SIGNERS);
    }

    public static byte[] xlsx(ReturnDto g) {
        boolean cancelled = GoodsLoanDtos.CANCELLED.equals(g.status());
        try (var book = new WarehousePaper.Book(TITLE, g.docNumber(), g.returnedOn(), cancelled, 6, 4)) {
            String[][] info = {{"รหัสลูกค้า", g.customerCode()}, {"ชื่อลูกค้า", customer(g)}, {"ที่อยู่", g.address()},
                {"ผู้ติดต่อ", contact(g)}};
            for (String[] row : info) {
                Row x = book.row();
                book.put(x, 0, row[0], book.label);
                book.put(x, 2, row[1], null);
            }
            book.gap();
            book.heads("ลำดับ", "รหัสสินค้า", "รายละเอียด", "จำนวน", "เนื่องจาก", "หมายเหตุ");
            int n = 0;
            for (Printed l : printed(g)) {
                Row x = book.row();
                book.num(x, 0, BigDecimal.valueOf(++n), book.qty);
                book.put(x, 1, l.code(), book.text);
                book.put(x, 2, l.description(), book.text);
                book.num(x, 3, l.qty(), book.qty);
                book.put(x, 4, l.reason(), book.text);
                book.put(x, 5, l.note(), book.text);
            }
            book.gap();
            book.note(note(g), cancelled, g.cancelReason());
            book.total(2, "รวม", g.qtyGood().add(g.qtyDamaged()), book.qty);
            return book.finish(FORM_NO, new int[] {0, 3}, SIGNERS, 8, 18, 48, 14, 28, 28);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static String customer(ReturnDto g) {
        return GoodsReturnDtos.PILE.equals(g.source()) && WarehousePapers.blank(g.customerName()) ? "ลูกค้าทั่วไป" : g.customerName();
    }

    private static String contact(ReturnDto g) {
        return WarehousePapers.blank(g.returnedByName()) ? g.contactName() : g.returnedByName();
    }

    private static String note(ReturnDto g) {
        String note = g.note() == null ? "" : g.note();
        return g.loanNumber() == null ? note : ("อ้างอิงใบยืม " + g.loanNumber() + " " + note).trim();
    }
}
