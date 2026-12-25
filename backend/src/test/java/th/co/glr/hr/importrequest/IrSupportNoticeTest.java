package th.co.glr.hr.importrequest;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.util.List;
import org.junit.jupiter.api.Test;
import th.co.glr.hr.importrequest.ImportRequestDtos.ImportRequestItemDto;

class IrSupportNoticeTest {
    @Test
    void changesPairLinesByTheirDealLine_thenByCodeAndSize() {
        assertThat(IrSupportNotice.changes(
            List.of(line(1L, "A", "60x60", "10"), line(2L, "B", "60x60", "5"), line(null, "C", "20x20", "3"), line(4L, "E", null, "1")),
            List.of(line(1L, "A2", "60x60", "12"), line(null, "C", "20x20", "3.00"), line(3L, "D", null, "7"),
                colored(4L, "E", "2", "เทา"))))
            .containsExactly("แก้รหัสสินค้า: A → A2", "แก้จำนวน: A2 · 60x60 · 10 → 12 แผ่น", "เพิ่ม: D · 7 แผ่น",
                "แก้จำนวน: E · 1 → 2 แผ่น", "แก้สี ผิว หรือหมายเหตุ: E", "ตัดออก: B · 60x60 · 5 แผ่น");
    }

    private static ImportRequestItemDto colored(Long dealLine, String code, String qty, String color) {
        return new ImportRequestItemDto(0, 0, dealLine, 0, code, null, new BigDecimal(qty), "แผ่น", color, null, null, null, null, null,
            false, null, null, null);
    }

    private static ImportRequestItemDto line(Long dealLine, String code, String size, String qty) {
        return new ImportRequestItemDto(0, 0, dealLine, 0, code, size, new BigDecimal(qty), "แผ่น", null, null, null, null, null, null,
            false, null, null, null);
    }
}
