package th.co.glr.hr.dealquotation;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;
import th.co.glr.hr.dealquotation.DealQuotationDtos.DealQuotationItemDto;

class DealQuotationLeadTimeNoteTest {

    private static DealQuotationItemDto item(int seq, int min, int max, String note) {
        return new DealQuotationItemDto(seq, seq, null, null, null, null, null, null, null, null,
            null, null, null, null, null, null, null, null, null, null, null, min, max, null,
            null, 0, 0, 0, null, null, null, null, null, null,
            "TILE", null, null, null, null, null, null, null,
            false, null, null, null, false, false, null, null, null, null, null, null, null,
            null, null, null, note, null);
    }

    @Test
    void noteIsPrintedAfterItsDaysAndSplitsGroupsWithDifferentNotes() {
        List<String> groups = DealQuotationRenderAdapter.leadTimeGroups(List.of(
            item(1, 75, 90, "ไม่รวมระยะเวลาผลิต"), item(2, 75, 90, "ไม่รวมระยะเวลาผลิต"),
            item(3, 75, 90, null), item(4, 75, 90, " ")), false);
        assertThat(groups).containsExactly(
            "รายการที่ 1-2 ประมาณ 75-90 วัน (ไม่รวมระยะเวลาผลิต)",
            "รายการที่ 3-4 ประมาณ 75-90 วัน");
        assertThat(DealQuotationRenderAdapter.leadTimeGroups(List.of(item(1, 30, 30, "x")), true))
            .containsExactly("item 1 approximately 30 days (x)");
    }

    @Test
    void thaiStockRowsAreNamedSoNoRowLooksForgotten() {
        List<DealQuotationItemDto> items = List.of(
            item(1, 75, 90, null), item(2, 30, 45, null), item(3, 30, 45, null),
            item(4, 30, 45, null).withStockSource("IN_THAILAND"), item(5, 30, 45, null).withStockSource("IN_THAILAND"),
            item(6, 30, 45, null));
        assertThat(DealQuotationRenderAdapter.leadTimeGroups(items, false)).containsExactly(
            "รายการที่ 1 ประมาณ 75-90 วัน", "รายการที่ 2-3 ประมาณ 30-45 วัน",
            "รายการที่ 4-5 สินค้าจากสต็อก", "รายการที่ 6 ประมาณ 30-45 วัน");
        assertThat(DealQuotationRenderAdapter.leadTimeGroups(items.subList(2, 4), true))
            .containsExactly("item 3 approximately 30-45 days", "item 4 from stock");
    }
}
