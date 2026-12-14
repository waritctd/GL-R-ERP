package th.co.glr.hr.deliveryrequest;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;

/** Spec 0023 p12: the warehouse's column order, Buddhist era dates, the amount as a number, and empty cells for what the portal lacks. */
class ShippingReportExporterTest {

    @Test
    void writesTheWarehouseColumnsInOrder_withBuddhistEraDates_andTheAmountAsANumber() throws Exception {
        var full = new DeliveryRequestDtos.ReportExportRow(LocalDate.of(2026, 12, 14), "C0001", "บริษัท ตัวอย่าง จำกัด",
            "0105500000000", "สำนักงานใหญ่", "T-0001", "พนักงาน ทดสอบ", LocalDate.of(2026, 12, 16), "IV0000-001",
            "โครงการตัวอย่าง", new BigDecimal("1234.565"), "1 ถนนตัวอย่าง\nผู้ติดต่อ คุณเอ 0800000000");
        var empty = new DeliveryRequestDtos.ReportExportRow(null, null, "ร้าน ตัวอย่าง", null, null, "T-0002", null, null,
            null, null, null, null);

        try (var book = new XSSFWorkbook(new ByteArrayInputStream(ShippingReportExporter.write(List.of(full, empty))))) {
            var sheet = book.getSheetAt(0);
            assertThat(texts(sheet.getRow(0))).containsExactly("วันที่ออกเอกสาร", "รหัสลูกค้า", "ชื่อบริษัทฯ", "เลขที่ผู้เสียภาษี",
                "สาขา", "ใบจอง", "ผู้ขาย", "วดป.ส่ง", "ใบก/ก GL&R", "หน่วยงาน", "จำนวนเงินรวม vat", "สถานที่ส่งและผู้ติดต่อ");
            Row one = sheet.getRow(1);
            assertThat(one.getCell(0).getStringCellValue()).isEqualTo("14/12/2569");
            assertThat(one.getCell(1).getStringCellValue()).isEqualTo("C0001");
            assertThat(one.getCell(5).getStringCellValue()).isEqualTo("T-0001");
            assertThat(one.getCell(7).getStringCellValue()).isEqualTo("16/12/2569");
            assertThat(one.getCell(8).getStringCellValue()).isEqualTo("IV0000-001");
            assertThat(one.getCell(10).getCellType()).isEqualTo(CellType.NUMERIC);
            assertThat(one.getCell(10).getNumericCellValue()).as("HALF_UP to 2 places").isEqualTo(1234.57);
            Row two = sheet.getRow(2);
            assertThat(two.getCell(0).getCellType()).as("no value, empty cell").isEqualTo(CellType.BLANK);
            assertThat(two.getCell(10).getCellType()).as("no amount for a reader without money").isEqualTo(CellType.BLANK);
        }
    }

    private static List<String> texts(Row row) {
        List<String> out = new ArrayList<>();
        row.forEach(c -> out.add(c.getStringCellValue()));
        return out;
    }
}
