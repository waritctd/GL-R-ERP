package th.co.glr.hr.common;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.Base64;
import java.util.Locale;
import org.apache.poi.ss.usermodel.BorderStyle;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.HorizontalAlignment;
import org.apache.poi.ss.usermodel.PrintSetup;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.VerticalAlignment;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.util.HtmlUtils;

/**
 * What the warehouse's paper forms (ใบจ่าย, ใบยืม, ใบรับคืน) share: the page, the company header, the ยกเลิก mark, the signature
 * boxes, the number formats and the workbook. Each form writes its own boxes, columns and totals. Years on paper are Gregorian.
 */
public final class WarehousePaper {
    private WarehousePaper() {}

    private static final String COMPANY = "บริษัท จี แอล แอนด์ อาร์ แทปส์ แอนด์ ไทลส์ จำกัด";
    private static final String ADDRESS = "201 ซอยสุขุมวิท 63 ถ.สุขุมวิท แขวงคลองตันเหนือ เขตวัฒนา กทม.10110";
    private static final String PHONES = "โทรศัพท์ 0-2711-5995, 0-2392-1494, 0-2392-1495 e-mail : info@glr.co.th";
    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("dd/MM/yyyy");
    private static final DecimalFormatSymbols SYMBOLS = DecimalFormatSymbols.getInstance(Locale.US);

    public static String money(BigDecimal v) {
        return new DecimalFormat("#,##0.00", SYMBOLS).format(v == null ? BigDecimal.ZERO : v);
    }

    public static String price4(BigDecimal v) {
        return new DecimalFormat("#,##0.0000", SYMBOLS).format(v == null ? BigDecimal.ZERO : v);
    }

    public static String qty(BigDecimal v) {
        return v == null ? "0" : v.stripTrailingZeros().toPlainString();
    }

    public static String date(LocalDate d) {
        return d.format(DATE);
    }

    public static String esc(String value) {
        return value == null ? "" : HtmlUtils.htmlEscape(value, "UTF-8");
    }

    public static byte[] pdf(String html) {
        if (!ChromiumPdfPrinter.isAvailable()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "ระบบสร้าง PDF ยังไม่พร้อม กรุณาลองใหม่");
        }
        return ChromiumPdfPrinter.print(html);
    }

    public static boolean isXlsx(String format) {
        return "xlsx".equalsIgnoreCase(format);
    }

    public static ResponseEntity<byte[]> file(String docNumber, boolean xlsx, byte[] body) {
        MediaType type = xlsx ? MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            : MediaType.APPLICATION_PDF;
        return ResponseEntity.ok().contentType(type)
            .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.inline()
                .filename(docNumber + (xlsx ? ".xlsx" : ".pdf"), StandardCharsets.UTF_8).build().toString())
            .body(body);
    }

    /** The page up to the number line; {@code css} is the form's own, after the shared one. */
    public static String open(String title, String docNumber, LocalDate on, boolean cancelled, String css) {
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
            + css + "</style></head><body>"
            + (cancelled ? "<div class=void>ยกเลิก</div>" : "")
            + "<div class=head><img src='" + logo() + "' alt=''><div><div class=co>" + COMPANY + "</div><div>" + ADDRESS
            + "</div><div>" + PHONES + "</div></div></div>"
            + "<h1>" + title + (cancelled ? " (ยกเลิก)" : "") + "</h1><div class=no>เลขที่: " + esc(docNumber) + " &nbsp; วันที่: "
            + date(on) + "</div>";
    }

    /** One fact of a header box. {@code width} is the label's, as CSS; null keeps the form's own. */
    public static String fact(String label, String width, String value) {
        return "<div><span class=k" + (width == null ? "" : " style='min-width:" + width + "'") + ">" + label + "</span> " + esc(value)
            + "</div>";
    }

    /** The empty rest of the item table, so a short list still fills the sheet like the printed form. */
    public static String filler(double mm, int columns) {
        return "<tr class=fill><td style='height:" + (int) Math.max(0, Math.floor(mm)) + "mm'></td>" + "<td></td>".repeat(columns - 1)
            + "</tr>";
    }

    /** The note under the items, with why the paper was cancelled. */
    public static String note(String note, boolean cancelled, String cancelReason) {
        return "<div class=n><b>หมายเหตุ:</b> " + esc(note) + (cancelled ? "<br><b>ยกเลิก:</b> " + esc(cancelReason) : "") + "</div>";
    }

    public static String moneyTotals(BigDecimal net, BigDecimal vat, BigDecimal total) {
        return "<div class=t><div><b>มูลค่ารวม</b><span>" + money(net) + "</span></div><div><b>ภาษีมูลค่าเพิ่ม</b><span>" + money(vat)
            + "</span></div><div><b>สุทธิ</b><span>" + money(total) + "</span></div></div>";
    }

    /** The signature boxes, the form number and the end of the page. */
    public static String close(String formNo, String... signers) {
        StringBuilder boxes = new StringBuilder();
        for (String who : signers) {
            boxes.append("<div>ลงชื่อ......................................................<br>").append(who)
                .append("<br>วันที่ ........../................/............</div>");
        }
        return "<div class=sig>" + boxes + "</div></div><div class=fn>" + formNo + "</div></body></html>";
    }

    /** How many lines a text takes at {@code perLine} characters a line; a line break starts a new one. */
    public static int wrapLines(String text, int perLine) {
        if (text == null || text.isBlank()) {
            return 1;
        }
        int n = 0;
        for (String part : text.split("\\R", -1)) {
            n += Math.max(1, (part.length() + perLine - 1) / perLine);
        }
        return n;
    }

    /** A form as a workbook, written from the top down: the same header, columns, totals and signatures as the page. */
    public static final class Book implements AutoCloseable {
        public final CellStyle text;
        public final CellStyle num;
        public final CellStyle num4;
        public final CellStyle qty;
        public final CellStyle label;
        private final CellStyle head;
        private final Workbook wb = new XSSFWorkbook();
        private final Sheet sheet;
        private final int columns;
        private int next;
        private int headRow;

        /** {@code numberColumn}: where the number and date line starts. */
        public Book(String title, String docNumber, LocalDate on, boolean cancelled, int columns, int numberColumn) {
            this.columns = columns;
            sheet = wb.createSheet(title);
            var bold = wb.createFont();
            bold.setBold(true);
            CellStyle titleStyle = wb.createCellStyle();
            titleStyle.setFont(bold);
            titleStyle.setAlignment(HorizontalAlignment.CENTER);
            head = wb.createCellStyle();
            head.setFont(bold);
            head.setAlignment(HorizontalAlignment.CENTER);
            head.setVerticalAlignment(VerticalAlignment.CENTER);
            head.setWrapText(true);
            border(head);
            text = wb.createCellStyle();
            text.setWrapText(true);
            text.setVerticalAlignment(VerticalAlignment.TOP);
            border(text);
            num = wb.createCellStyle();
            num.cloneStyleFrom(text);
            num.setAlignment(HorizontalAlignment.RIGHT);
            num.setDataFormat(wb.createDataFormat().getFormat("#,##0.00"));
            num4 = wb.createCellStyle();
            num4.cloneStyleFrom(num);
            num4.setDataFormat(wb.createDataFormat().getFormat("#,##0.0000"));
            qty = wb.createCellStyle();
            qty.cloneStyleFrom(num);
            qty.setDataFormat(wb.createDataFormat().getFormat("#,##0.##"));
            label = wb.createCellStyle();
            label.setFont(bold);
            put(row(), 0, COMPANY, label);
            put(row(), 0, ADDRESS, null);
            put(row(), 0, PHONES, null);
            Row t = row();
            put(t, 0, title + (cancelled ? " (ยกเลิก)" : ""), titleStyle);
            merge(t, 0, columns - 1);
            put(row(), numberColumn, "เลขที่: " + docNumber + "  วันที่: " + date(on), null);
        }

        public Row row() {
            return sheet.createRow(next++);
        }

        public void gap() {
            next++;
        }

        public void merge(Row row, int from, int to) {
            sheet.addMergedRegion(new CellRangeAddress(row.getRowNum(), row.getRowNum(), from, to));
        }

        public void heads(String... names) {
            Row h = row();
            headRow = h.getRowNum();
            for (int c = 0; c < names.length; c++) {
                put(h, c, names[c], head);
            }
        }

        public void put(Row row, int col, String value, CellStyle style) {
            var cell = row.createCell(col);
            cell.setCellValue(value == null ? "" : value);
            if (style != null) {
                cell.setCellStyle(style);
            }
        }

        public void num(Row row, int col, BigDecimal value, CellStyle style) {
            var cell = row.createCell(col);
            cell.setCellValue(value == null ? 0 : value.doubleValue());
            cell.setCellStyle(style);
        }

        public void note(String note, boolean cancelled, String cancelReason) {
            put(row(), 0, "หมายเหตุ: " + (note == null ? "" : note)
                + (cancelled ? "  ยกเลิก: " + (cancelReason == null ? "" : cancelReason) : ""), null);
        }

        public void total(int labelColumn, String name, BigDecimal value, CellStyle style) {
            Row x = row();
            put(x, labelColumn, name, label);
            num(x, labelColumn + 1, value, style);
        }

        /** The signatures at {@code at} (one column each), the form number, the widths in characters, and the file itself. */
        public byte[] finish(String formNo, int[] at, String[] signers, int... widths) throws IOException {
            next++;
            Row s1 = row();
            Row s2 = row();
            for (int i = 0; i < at.length; i++) {
                put(s1, at[i], "ลงชื่อ.......................................  " + signers[i], null);
                put(s2, at[i], "วันที่ ........../................/............", null);
            }
            next++;
            put(row(), 0, formNo, null);
            for (int c = 0; c < widths.length; c++) {
                sheet.setColumnWidth(c, widths[c] * 256);
            }
            sheet.getPrintSetup().setPaperSize(PrintSetup.A4_PAPERSIZE);
            sheet.getPrintSetup().setFitWidth((short) 1);
            sheet.getPrintSetup().setFitHeight((short) 0);
            sheet.setFitToPage(true);
            sheet.setRepeatingRows(new CellRangeAddress(headRow, headRow, 0, columns - 1));
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            wb.write(out);
            return out.toByteArray();
        }

        @Override
        public void close() throws IOException {
            wb.close();
        }

        private static void border(CellStyle s) {
            s.setBorderTop(BorderStyle.THIN);
            s.setBorderBottom(BorderStyle.THIN);
            s.setBorderLeft(BorderStyle.THIN);
            s.setBorderRight(BorderStyle.THIN);
        }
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
}
