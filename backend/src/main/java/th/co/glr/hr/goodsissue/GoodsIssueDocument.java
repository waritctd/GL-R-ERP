package th.co.glr.hr.goodsissue;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.math.BigDecimal;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.time.format.DateTimeFormatter;
import java.util.Base64;
import java.util.Locale;
import org.apache.poi.ss.usermodel.BorderStyle;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.HorizontalAlignment;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.VerticalAlignment;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.web.util.HtmlUtils;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.common.ChromiumPdfPrinter;
import th.co.glr.hr.common.PdfDocumentWriter;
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
    private static final String COMPANY = "บริษัท จี แอล แอนด์ อาร์ แทปส์ แอนด์ ไทลส์ จำกัด";
    private static final String ADDRESS = "201 ซอยสุขุมวิท 63 ถ.สุขุมวิท แขวงคลองตันเหนือ เขตวัฒนา กทม.10110";
    private static final String PHONES = "โทรศัพท์ 0-2711-5995, 0-2392-1494, 0-2392-1495 e-mail : info@glr.co.th";
    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("dd/MM/yyyy");
    private static final DecimalFormatSymbols SYMBOLS = DecimalFormatSymbols.getInstance(Locale.US);

    static String money(BigDecimal v) {
        return new DecimalFormat("#,##0.00", SYMBOLS).format(v == null ? BigDecimal.ZERO : v);
    }

    private static String qty(BigDecimal v) {
        return v == null ? "0" : v.stripTrailingZeros().toPlainString();
    }

    private static String price4(BigDecimal v) {
        return new DecimalFormat("#,##0.0000", SYMBOLS).format(v == null ? BigDecimal.ZERO : v);
    }

    public static byte[] pdf(GoodsIssueDto g) {
        if (!ChromiumPdfPrinter.isAvailable()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "ระบบสร้าง PDF ยังไม่พร้อม กรุณาลองใหม่");
        }
        return ChromiumPdfPrinter.print(html(g));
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
        int fill = (int) Math.max(0, Math.floor(108 - used));
        rows.append("<tr class=fill><td style='height:").append(fill).append("mm'></td>").append("<td></td>".repeat(9)).append("</tr>");
        String cash = "CASH".equals(g.paymentTerms()) ? "&#9745;" : "&#9744;";
        String credit = "CREDIT".equals(g.paymentTerms()) ? "&#9745;" : "&#9744;";
        String days = "CREDIT".equals(g.paymentTerms()) && g.creditDays() != null ? "&nbsp;" + g.creditDays() + "&nbsp;" : "...........";
        return "<!doctype html><html lang=th><head><meta charset=utf-8><style>"
            + font(PdfDocumentWriter.FONT_REGULAR, 400) + font(PdfDocumentWriter.FONT_BOLD, 700)
            + "@page{size:A4;margin:10mm 10mm 12mm}body{font-family:CN,sans-serif;font-size:9pt;margin:0;position:relative}"
            + ".head{display:flex;gap:14px;align-items:center}.head img{width:34mm}.co{font-size:14pt;font-weight:700}"
            + "h1{text-align:center;font-size:13pt;margin:10px 0 0}.no{text-align:right;font-size:8pt;margin:2px 0 3px}"
            + ".box{display:flex;border:1px solid #000}.box>div{padding:2mm 3mm;line-height:1.55}.box>div:first-child{width:50%;border-right:0}"
            + ".box b{font-weight:700}.k{display:inline-block;min-width:24mm;font-weight:700}"
            + "table{width:100%;border-collapse:collapse;margin-top:2mm;table-layout:fixed}"
            + "th,td{border:1px solid #000;padding:1mm 1.5mm;vertical-align:top;overflow-wrap:anywhere}"
            + "th{text-align:center;font-weight:700;font-size:8pt;white-space:nowrap}tbody td{border-top:0;border-bottom:0}"
            + "thead{display:table-header-group}tr{page-break-inside:avoid}tbody tr:last-child td{border-bottom:1px solid #000}"
            + ".r{text-align:right}.c{text-align:center}.fill td{padding:0}"
            + ".foot{display:flex;border:1px solid #000;border-top:0;page-break-inside:avoid}.foot .n{flex:1;padding:1.5mm 2mm}"
            + ".foot .t{width:62mm;border-left:1px solid #000}.t div{display:flex;justify-content:space-between;padding:1mm 2mm}"
            + ".end{page-break-inside:avoid}.sig{display:flex;gap:6mm;margin-top:4mm;page-break-inside:avoid}.sig div{flex:1;border:1px solid #000;height:30mm;"
            + "text-align:center;padding-top:8mm;box-sizing:border-box;font-size:8pt;line-height:1.7}"
            + ".fn{font-size:7.5pt;margin-top:3mm}.void{position:fixed;top:105mm;left:0;right:0;text-align:center;font-size:90pt;"
            + "font-weight:700;color:rgba(200,0,0,.18);transform:rotate(-20deg);z-index:2}"
            + "</style></head><body>"
            + (cancelled ? "<div class=void>ยกเลิก</div>" : "")
            + "<div class=head><img src='" + logo() + "' alt=''><div><div class=co>" + COMPANY + "</div><div>" + ADDRESS
            + "</div><div>" + PHONES + "</div></div></div>"
            + "<h1>ใบจ่ายสินค้า" + (cancelled ? " (ยกเลิก)" : "") + "</h1><div class=no>เลขที่: " + esc(g.docNumber()) + " &nbsp; วันที่: "
            + g.issuedOn().format(DATE) + "</div>"
            + "<div class=box><div><div><span class=k>เลขประจำตัวผู้เสียภาษี</span> " + esc(g.customerTaxId()) + "</div>"
            + "<div><span class=k>ชื่อลูกค้า</span> " + esc(g.customerName()) + "</div>"
            + "<div><span class=k>ที่อยู่</span> " + esc(g.customerAddress()) + "</div>"
            + "<div><span class=k>ผู้ติดต่อ</span> " + esc(g.contactName()) + "</div></div>"
            + "<div><div><span class=k style='min-width:38mm'>เลขที่ใบส่งสินค้า Inv. No:</span> " + esc(g.invoiceNumber()) + "</div>"
            + "<div><span class=k style='min-width:38mm'>วันที่:</span> " + g.issuedOn().format(DATE) + "</div>"
            + "<div><span class=k style='min-width:38mm'>เลขที่ใบสั่งซื้อ Po. No. / QT. No.:</span> " + esc(g.qtNumber()) + "</div>"
            + "<div><span class=k style='min-width:38mm'>พนักงานขาย:</span> " + esc(g.salespersonName()) + "</div>"
            + "<div><span class=k style='min-width:38mm'>เงื่อนไขการชำระเงิน:</span> " + cash + " เงินสด &nbsp; " + credit
            + " เครดิต" + days + "วัน</div></div></div>"
            + "<table><colgroup><col style='width:12mm'><col style='width:20mm'><col><col style='width:13mm'><col style='width:12mm'>"
            + "<col style='width:12mm'><col style='width:18mm'><col style='width:15mm'><col style='width:19mm'><col style='width:18mm'></colgroup>"
            + "<thead><tr><th>ลำดับ</th><th>รหัสสินค้า</th><th>รายละเอียด</th><th>จำนวน<br>กล่อง</th><th>จำนวน<br>สั่ง</th>"
            + "<th>จำนวน<br>จ่าย</th><th>ราคา/หน่วย</th><th>ราคา/แพค</th><th>ราคารวม</th><th>หมายเหตุ</th></tr></thead><tbody>"
            + rows + "</tbody></table>"
            + "<div class=end><div class=foot><div class=n><b>หมายเหตุ:</b> " + esc(g.note()) + (cancelled
                ? "<br><b>ยกเลิก:</b> " + esc(g.cancelReason()) : "") + "</div><div class=t><div><b>มูลค่ารวม</b><span>"
            + money(g.netAmount()) + "</span></div><div><b>ภาษีมูลค่าเพิ่ม</b><span>" + money(g.vatAmount())
            + "</span></div><div><b>สุทธิ</b><span>" + money(g.totalAmount()) + "</span></div></div></div>"
            + "<div class=sig>" + sign("ผู้รับ") + sign("ผู้ส่ง") + sign("จนท.คลังสินค้า/ผจก.คลังสินค้า") + "</div></div>"
            + "<div class=fn>" + FORM_NO + "</div></body></html>";
    }

    /** How many lines a text takes at {@code perLine} characters a line; a line break starts a new one. */
    private static int wrapLines(String text, int perLine) {
        if (text == null || text.isBlank()) {
            return 1;
        }
        int n = 0;
        for (String part : text.split("\\R", -1)) {
            n += Math.max(1, (part.length() + perLine - 1) / perLine);
        }
        return n;
    }

    private static String sign(String who) {
        return "<div>ลงชื่อ......................................................<br>" + who
            + "<br>วันที่ ........../................/............</div>";
    }

    /** The same paper as a workbook: header block, the ten columns, totals, signatures. */
    public static byte[] xlsx(GoodsIssueDto g) {
        try (Workbook wb = new XSSFWorkbook(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            Sheet sh = wb.createSheet("ใบจ่ายสินค้า");
            var bold = wb.createFont();
            bold.setBold(true);
            CellStyle title = wb.createCellStyle();
            title.setFont(bold);
            title.setAlignment(HorizontalAlignment.CENTER);
            CellStyle head = wb.createCellStyle();
            head.setFont(bold);
            head.setAlignment(HorizontalAlignment.CENTER);
            head.setVerticalAlignment(VerticalAlignment.CENTER);
            head.setWrapText(true);
            border(head);
            CellStyle text = wb.createCellStyle();
            text.setWrapText(true);
            text.setVerticalAlignment(VerticalAlignment.TOP);
            border(text);
            CellStyle num = wb.createCellStyle();
            num.cloneStyleFrom(text);
            num.setAlignment(HorizontalAlignment.RIGHT);
            num.setDataFormat(wb.createDataFormat().getFormat("#,##0.00"));
            CellStyle num4 = wb.createCellStyle();
            num4.cloneStyleFrom(num);
            num4.setDataFormat(wb.createDataFormat().getFormat("#,##0.0000"));
            CellStyle qtyStyle = wb.createCellStyle();
            qtyStyle.cloneStyleFrom(num);
            qtyStyle.setDataFormat(wb.createDataFormat().getFormat("#,##0.##"));
            CellStyle label = wb.createCellStyle();
            label.setFont(bold);
            int r = 0;
            put(sh, r++, 0, COMPANY, label);
            put(sh, r++, 0, ADDRESS, null);
            put(sh, r++, 0, PHONES, null);
            boolean cancelled = GoodsIssueDtos.CANCELLED.equals(g.status());
            Row t = sh.createRow(r++);
            put(t, 0, "ใบจ่ายสินค้า" + (cancelled ? " (ยกเลิก)" : ""), title);
            sh.addMergedRegion(new CellRangeAddress(t.getRowNum(), t.getRowNum(), 0, 9));
            put(sh, r++, 8, "เลขที่: " + g.docNumber() + "  วันที่: " + g.issuedOn().format(DATE), null);
            String[][] info = {
                {"เลขประจำตัวผู้เสียภาษี", nz(g.customerTaxId()), "เลขที่ใบส่งสินค้า Inv. No:", nz(g.invoiceNumber())},
                {"ชื่อลูกค้า", nz(g.customerName()), "วันที่:", g.issuedOn().format(DATE)},
                {"ที่อยู่", nz(g.customerAddress()), "เลขที่ใบสั่งซื้อ Po. No. / QT. No.:", nz(g.qtNumber())},
                {"ผู้ติดต่อ", nz(g.contactName()), "พนักงานขาย:", nz(g.salespersonName())},
                {"", "", "เงื่อนไขการชำระเงิน:", terms(g)}};
            for (String[] row : info) {
                Row x = sh.createRow(r++);
                put(x, 0, row[0], label);
                put(x, 2, row[1], null);
                put(x, 5, row[2], label);
                sh.addMergedRegion(new CellRangeAddress(x.getRowNum(), x.getRowNum(), 5, 7));
                put(x, 8, row[3], null);
                sh.addMergedRegion(new CellRangeAddress(x.getRowNum(), x.getRowNum(), 8, 9));
            }
            r++;
            String[] heads = {"ลำดับ", "รหัสสินค้า", "รายละเอียด", "จำนวนกล่อง", "จำนวนสั่ง", "จำนวนจ่าย", "ราคา/หน่วย", "ราคา/แพค",
                "ราคารวม", "หมายเหตุ"};
            Row h = sh.createRow(r++);
            for (int c = 0; c < heads.length; c++) {
                put(h, c, heads[c], head);
            }
            for (Line l : g.lines()) {
                Row x = sh.createRow(r++);
                num(x, 0, BigDecimal.valueOf(l.lineNo()), qtyStyle);
                put(x, 1, nz(l.itemCode()), text);
                put(x, 2, nz(l.description()), text);
                num(x, 3, l.boxes() == null ? BigDecimal.ZERO : l.boxes(), num);
                num(x, 4, l.qtyOrdered(), qtyStyle);
                num(x, 5, l.qtyIssued(), qtyStyle);
                num(x, 6, l.unitPrice() == null ? BigDecimal.ZERO : l.unitPrice(), num4);
                num(x, 7, l.packPrice() == null ? BigDecimal.ZERO : l.packPrice(), num);
                num(x, 8, l.amount(), num);
                put(x, 9, nz(l.note()), text);
            }
            r++;
            put(sh, r++, 0, "หมายเหตุ: " + nz(g.note()) + (cancelled ? "  ยกเลิก: " + nz(g.cancelReason()) : ""), null);
            for (String[] tot : new String[][] {{"มูลค่ารวม", money(g.netAmount())}, {"ภาษีมูลค่าเพิ่ม", money(g.vatAmount())},
                {"สุทธิ", money(g.totalAmount())}}) {
                Row x = sh.createRow(r++);
                put(x, 7, tot[0], label);
                num(x, 8, tot[0].equals("มูลค่ารวม") ? g.netAmount() : tot[0].equals("สุทธิ") ? g.totalAmount() : g.vatAmount(), num);
            }
            r++;
            Row s1 = sh.createRow(r++);
            put(s1, 0, "ลงชื่อ.......................................  ผู้รับ", null);
            put(s1, 3, "ลงชื่อ.......................................  ผู้ส่ง", null);
            put(s1, 6, "ลงชื่อ.......................................  จนท.คลังสินค้า/ผจก.คลังสินค้า", null);
            Row s2 = sh.createRow(r++);
            for (int c : new int[] {0, 3, 6}) {
                put(s2, c, "วันที่ ........../................/............", null);
            }
            put(sh, r + 1, 0, FORM_NO, null);
            int[] widths = {8, 16, 46, 13, 12, 12, 16, 15, 18, 22};
            for (int c = 0; c < widths.length; c++) {
                sh.setColumnWidth(c, widths[c] * 256);
            }
            sh.getPrintSetup().setPaperSize(org.apache.poi.ss.usermodel.PrintSetup.A4_PAPERSIZE);
            sh.getPrintSetup().setFitWidth((short) 1);
            sh.getPrintSetup().setFitHeight((short) 0);
            sh.setFitToPage(true);
            sh.setRepeatingRows(new CellRangeAddress(h.getRowNum(), h.getRowNum(), 0, 9));
            wb.write(out);
            return out.toByteArray();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static String terms(GoodsIssueDto g) {
        return "CASH".equals(g.paymentTerms()) ? "เงินสด" : "CREDIT".equals(g.paymentTerms())
            ? "เครดิต " + g.creditDays() + " วัน" : "";
    }

    private static void border(CellStyle s) {
        s.setBorderTop(BorderStyle.THIN);
        s.setBorderBottom(BorderStyle.THIN);
        s.setBorderLeft(BorderStyle.THIN);
        s.setBorderRight(BorderStyle.THIN);
    }

    private static void put(Sheet sh, int row, int col, String value, CellStyle style) {
        put(sh.createRow(row), col, value, style);
    }

    private static void put(Row row, int col, String value, CellStyle style) {
        var cell = row.createCell(col);
        cell.setCellValue(value);
        if (style != null) {
            cell.setCellStyle(style);
        }
    }

    private static void num(Row row, int col, BigDecimal value, CellStyle style) {
        var cell = row.createCell(col);
        cell.setCellValue(value.doubleValue());
        cell.setCellStyle(style);
    }

    private static String nz(String s) {
        return s == null ? "" : s;
    }

    private static String logo() {
        return "data:image/png;base64," + resource("static/brand/glr-logo.png");
    }

    private static String font(String resource, int weight) {
        return "@font-face{font-family:CN;font-weight:" + weight + ";src:url(data:font/ttf;base64," + resource(resource) + ")}";
    }

    private static String resource(String path) {
        try (InputStream in = new ClassPathResource(path).getInputStream()) {
            return Base64.getEncoder().encodeToString(in.readAllBytes());
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static String esc(String value) {
        return value == null ? "" : HtmlUtils.htmlEscape(value, "UTF-8");
    }
}
