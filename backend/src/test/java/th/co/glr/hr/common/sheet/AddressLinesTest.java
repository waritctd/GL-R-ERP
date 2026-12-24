package th.co.glr.hr.common.sheet;

import static org.assertj.core.api.Assertions.assertThat;

import org.apache.poi.hssf.usermodel.HSSFWorkbook;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.Font;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.junit.jupiter.api.Test;

/** Request #153: the end of a long customer address was cut off. "Dialog" is measurable on every host. */
class AddressLinesTest {
    private static final String LONG = "999/13-15 Soi Example 77 (Test 1), Example Road, North Test, Test District, Bangkok 10999 Head Office";

    private static Sheet write(String address, int columnChars) {
        Workbook wb = new HSSFWorkbook();
        Sheet sh = wb.createSheet();
        sh.setColumnWidth(1, columnChars * 256);
        Font font = wb.createFont();
        font.setFontName("Dialog");
        font.setFontHeightInPoints((short) 14);
        CellStyle style = wb.createCellStyle();
        style.setFont(font);
        sh.createRow(0).createCell(1).setCellStyle(style);
        AddressLines.write(sh, 0, 1, 1, 1, address);
        return sh;
    }

    private static String text(Sheet sh, int row) {
        return sh.getRow(row) == null ? "" : sh.getRow(row).getCell(1).getStringCellValue();
    }

    private static int fontSize(Sheet sh, int row) {
        return sh.getWorkbook().getFontAt(sh.getRow(row).getCell(1).getCellStyle().getFontIndexAsInt()).getFontHeightInPoints();
    }

    @Test
    void aLongAddressContinuesOnTheNextRow_brokenAtASpace_withNothingLost() {
        Sheet sh = write(LONG, 100);
        assertThat(text(sh, 1)).isNotEmpty();
        assertThat(text(sh, 0) + " " + text(sh, 1)).isEqualTo(LONG);
        assertThat(fontSize(sh, 1)).isEqualTo(14);
    }

    @Test
    void anEndlessAddressWithNoSpacesStillUsesBothRows() {
        Sheet sh = write("ก".repeat(400), 60);
        assertThat(text(sh, 1)).isNotEmpty();
        assertThat(text(sh, 0) + text(sh, 1)).isEqualTo("ก".repeat(400));
        assertThat(fontSize(sh, 0)).isEqualTo(14).isEqualTo(fontSize(sh, 1));
    }

    @Test
    void anAddressLongerThanTwoRowsLosesOnlyItsTail() {
        String tooLong = String.join(" ", LONG, LONG, LONG);
        Sheet sh = write(tooLong, 100);
        assertThat(text(write(text(sh, 0), 100), 1)).as("line 1 fits its row").isEmpty();
        assertThat(text(sh, 0) + " " + text(sh, 1)).isEqualTo(tooLong);
    }

    @Test
    void anAddressThatFitsStaysOnOneRow_andATypedNewlineIsKept() {
        assertThat(text(write("99 ถนนทดสอบ", 100), 1)).isEmpty();
        Sheet typed = write("99 ถนนทดสอบ\nกรุงเทพฯ 10000", 100);
        assertThat(text(typed, 0)).isEqualTo("99 ถนนทดสอบ");
        assertThat(text(typed, 1)).isEqualTo("กรุงเทพฯ 10000");
    }
}
