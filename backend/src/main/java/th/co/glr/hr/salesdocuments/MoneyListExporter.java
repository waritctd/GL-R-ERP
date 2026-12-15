package th.co.glr.hr.salesdocuments;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.List;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.FillPatternType;
import org.apache.poi.ss.usermodel.Font;
import org.apache.poi.ss.usermodel.IndexedColors;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import th.co.glr.hr.salesdocuments.SalesDocumentsDtos.MoneyRow;

/** การรับเงิน as an Excel workbook (request #136): the screen's columns, one row per line, dates as Buddhist era text. */
final class MoneyListExporter {
    static final List<String> HEADERS = List.of("วันที่รับเงิน/ครบกำหนด", "ลูกค้า", "เลขที่งาน", "เอกสารต้นทาง", "เลขที่ IR", "สถานะ",
        "ยอดรวม VAT", "ทำใน Express แล้ว");
    private static final int[] WIDTHS = {18, 36, 14, 22, 14, 34, 16, 16};

    private MoneyListExporter() {}

    static byte[] write(List<MoneyRow> rows) {
        try (XSSFWorkbook book = new XSSFWorkbook(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            Sheet sheet = book.createSheet("การรับเงิน");
            CellStyle head = book.createCellStyle();
            Font bold = book.createFont();
            bold.setBold(true);
            head.setFont(bold);
            head.setFillForegroundColor(IndexedColors.GREY_25_PERCENT.getIndex());
            head.setFillPattern(FillPatternType.SOLID_FOREGROUND);
            CellStyle money = book.createCellStyle();
            money.setDataFormat(book.createDataFormat().getFormat("#,##0.00"));
            Row header = sheet.createRow(0);
            for (int i = 0; i < HEADERS.size(); i++) {
                var cell = header.createCell(i);
                cell.setCellValue(HEADERS.get(i));
                cell.setCellStyle(head);
                sheet.setColumnWidth(i, WIDTHS[i] * 256);
            }
            int r = 1;
            for (MoneyRow row : rows) {
                Row line = sheet.createRow(r++);
                String[] text = {date(row.dueDate() != null ? row.dueDate() : row.date()), row.customerName(), row.ticketCode(),
                    ((row.docType() == null ? "" : row.docType() + " ") + (row.docNumber() == null ? "" : row.docNumber())).trim(),
                    row.irNumber(), statusLabel(row), null, "COMPLETE".equals(row.status()) ? "ใช่" : null};
                for (int i = 0; i < text.length; i++) {
                    if (text[i] != null && !text[i].isBlank()) {
                        line.createCell(i).setCellValue(text[i]);
                    }
                }
                if (row.amount() != null) {
                    var cell = line.createCell(6);
                    cell.setCellValue(row.amount().setScale(2, RoundingMode.HALF_UP).doubleValue());
                    cell.setCellStyle(money);
                }
            }
            sheet.createFreezePane(0, 1);
            book.write(out);
            return out.toByteArray();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** The same wording as the badge on the screen. */
    static String statusLabel(MoneyRow r) {
        return switch (r.status()) {
            case "AWAITING_NUMBER" -> "รับเงินแล้ว · รอออก AI/IV";
            case "COMPLETE" -> "รับเงินแล้ว · ออกเอกสารแล้ว";
            default -> "SLIP_WAITING".equals(r.moneyState()) ? "ออก IV แล้ว · สลิปรอยืนยัน"
                : "ออก " + r.docType() + " แล้ว · ยังไม่จ่าย" + (r.overdue() ? " (เกินกำหนด)" : "");
        };
    }

    private static String date(LocalDate d) {
        return d == null ? null : d.getDayOfMonth() + "/" + d.getMonthValue() + "/" + (d.getYear() + 543);
    }
}
