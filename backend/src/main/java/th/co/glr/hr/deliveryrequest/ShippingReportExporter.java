package th.co.glr.hr.deliveryrequest;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.List;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.FillPatternType;
import org.apache.poi.ss.usermodel.Font;
import org.apache.poi.ss.usermodel.IndexedColors;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.VerticalAlignment;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;

/**
 * รายงานขนส่ง as an Excel workbook (spec 0023 p12). One sheet, the columns in the warehouse's own order, one row per
 * delivery request. Dates are Buddhist era text ("14/12/2569", as the payroll export writes years); the amount is a number
 * cell rounded HALF_UP to 2 places. A value the portal does not have stays an empty cell.
 */
public final class ShippingReportExporter {
    /** The column headers, in order. */
    public static final List<String> HEADERS = List.of("วันที่ออกเอกสาร", "รหัสลูกค้า", "ชื่อบริษัทฯ", "เลขที่ผู้เสียภาษี", "สาขา",
        "ใบจอง", "ผู้ขาย", "วดป.ส่ง", "ใบก/ก GL&R", "หน่วยงาน", "จำนวนเงินรวม vat", "สถานที่ส่งและผู้ติดต่อ");
    private static final int[] WIDTHS = {14, 12, 36, 16, 10, 14, 20, 12, 14, 28, 16, 48};
    private static final int AMOUNT = 10;

    private ShippingReportExporter() {}

    public static byte[] write(List<DeliveryRequestDtos.ReportExportRow> rows) {
        try (XSSFWorkbook book = new XSSFWorkbook(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            Sheet sheet = book.createSheet("รายงานขนส่ง");
            CellStyle head = book.createCellStyle();
            Font bold = book.createFont();
            bold.setBold(true);
            head.setFont(bold);
            head.setFillForegroundColor(IndexedColors.GREY_25_PERCENT.getIndex());
            head.setFillPattern(FillPatternType.SOLID_FOREGROUND);
            CellStyle text = book.createCellStyle();
            text.setVerticalAlignment(VerticalAlignment.TOP);
            CellStyle wrap = book.createCellStyle();
            wrap.cloneStyleFrom(text);
            wrap.setWrapText(true);
            CellStyle money = book.createCellStyle();
            money.cloneStyleFrom(text);
            money.setDataFormat(book.createDataFormat().getFormat("#,##0.00"));

            Row header = sheet.createRow(0);
            for (int i = 0; i < HEADERS.size(); i++) {
                var cell = header.createCell(i);
                cell.setCellValue(HEADERS.get(i));
                cell.setCellStyle(head);
                sheet.setColumnWidth(i, WIDTHS[i] * 256);
            }
            int r = 1;
            for (var row : rows) {
                Row line = sheet.createRow(r++);
                Object[] values = {date(row.invoiceDate()), row.customerCode(), row.customerName(), row.taxId(), row.branch(),
                    row.jobCode(), row.ownerName(), date(row.shipDate()), row.invoiceNumber(), row.projectName(), row.amount(),
                    row.placeAndContact()};
                for (int i = 0; i < values.length; i++) {
                    Object v = values[i];
                    var cell = line.createCell(i);
                    if (i == AMOUNT && v instanceof BigDecimal amount) {
                        cell.setCellValue(amount.setScale(2, RoundingMode.HALF_UP).doubleValue());
                        cell.setCellStyle(money);
                    } else {
                        if (v != null && !v.toString().isBlank()) {
                            cell.setCellValue(v.toString());
                        }
                        cell.setCellStyle(i == HEADERS.size() - 1 ? wrap : text);
                    }
                }
            }
            sheet.createFreezePane(0, 1);
            book.write(out);
            return out.toByteArray();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** d/m/yyyy in the Buddhist era, or null. */
    static String date(LocalDate d) {
        return d == null ? null : d.getDayOfMonth() + "/" + d.getMonthValue() + "/" + (d.getYear() + 543);
    }
}
