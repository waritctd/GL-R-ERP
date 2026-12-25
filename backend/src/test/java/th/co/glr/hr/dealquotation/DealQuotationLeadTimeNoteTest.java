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
}
