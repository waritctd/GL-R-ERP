package th.co.glr.hr.salarydocument;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;
import org.junit.jupiter.api.Test;

/** The certificate wording is GL&R's own letter, reproduced verbatim: these pin the three sentences that vary
 * (latest month or an earlier one, commission clause or none, start date or none, Thai or English). Made up people
 * only. */
class SalaryCertificateHtmlTest {
    private static final SalarySignatory SIGNATORY = SalarySignatory.of(
        "นางสาวทดสอบ ผู้ลงนาม", "Miss Test Signer", "ผู้จัดการฝ่ายบุคคล", "Human Resources Manager",
        new byte[] {1, 2, 3}, new byte[] {4, 5, 6});

    private static final LocalDate HIRED = LocalDate.of(2019, 3, 1);

    private static String text(String lang, boolean latest, boolean commission) {
        return text(lang, latest, commission, HIRED);
    }

    private static String text(String lang, boolean latest, boolean commission, LocalDate hireDate) {
        SalaryCertificateData data = new SalaryCertificateData(
            lang,
            lang.equals("en") ? "Mr. Sommai Khaidee" : "นาย สมหมาย ขายดี",
            lang.equals("en") ? "Sales Officer" : "พนักงานขาย",
            new BigDecimal("28500"), YearMonth.of(2026, 11), latest, commission, LocalDate.of(2026, 12, 10),
            hireDate);
        return SalaryCertificateHtml.render(data, SIGNATORY, new byte[0])
            .replaceAll("(?s)<style>.*?</style>", "")
            .replaceAll("<[^>]+>", "");
    }

    @Test
    void latestPaidMonthUsesTheOriginalLetterWording() {
        assertThat(text("th", true, true))
            .contains("หนังสือรับรองฉบับนี้ออกให้ไว้เพื่อแสดงว่า นาย สมหมาย ขายดี เป็นพนักงานขาย ของ บริษัท จี แอล แอนด์ อาร์ แทปส์ แอนด์ ไทลส์ จำกัด "
                + "เริ่มปฏิบัติงานตั้งแต่วันที่ 1 มีนาคม พ.ศ. 2562 ปัจจุบันได้รับเงินเดือนๆละ 28,500.00 บาท (สองหมื่นแปดพันห้าร้อยบาทถ้วน) ยังไม่รวมค่าคอมมิชชั่นจากการขาย")
            .contains("ออกให้ ณ วันที่ 10 ธันวาคม พ.ศ. 2569")
            .contains("นางสาวทดสอบ ผู้ลงนาม")
            .contains("ผู้จัดการฝ่ายบุคคล");
    }

    @Test
    void anEarlierMonthIsNamedAndNeverCalledCurrent() {
        assertThat(text("th", false, true))
            .contains("พ.ศ. 2562 ในเดือน พฤศจิกายน 2569 ได้รับเงินเดือน 28,500.00 บาท")
            .doesNotContain("ปัจจุบัน");
    }

    @Test
    void someoneWithoutCommissionGetsNoCommissionClause() {
        assertThat(text("th", true, false)).doesNotContain("คอมมิชชั่น");
        assertThat(text("en", true, false)).doesNotContain("commission");
    }

    @Test
    void englishLetter() {
        assertThat(text("en", true, true))
            .contains("This is to certify that Mr. Sommai Khaidee is a Sales Officer of G.L.&amp;R. Taps and Tiles Co., Ltd., "
                + "employed since 1 March 2019, currently receiving a monthly salary of THB 28,500.00 (Twenty-Eight Thousand Five Hundred Baht Only), "
                + "excluding sales commission.")
            .contains("Issued on 10 December 2026")
            .contains("Miss Test Signer")
            .contains("Human Resources Manager");
        assertThat(text("en", false, false)).contains("received a salary of THB 28,500.00")
            .contains("for November 2026").doesNotContain("currently");
    }

    @Test
    void noStartDateOnFileLeavesTheClauseOut() {
        assertThat(text("th", true, true, null)).contains("จำกัด ปัจจุบันได้รับเงินเดือนๆละ").doesNotContain("เริ่มปฏิบัติงาน");
        assertThat(text("en", true, true, null)).contains("Ltd., currently receiving").doesNotContain("employed since");
    }

    @Test
    void theJobNamesTheDivisionExceptForExecutives() {
        assertThat(CertificateJob.describe("th", "พนักงาน", "sa", "ฝ่ายขาย")).isEqualTo("พนักงานฝ่ายขาย");
        assertThat(CertificateJob.describe("th", "พนักงาน", "ac", "AC-ฝ่ายบัญชี")).isEqualTo("พนักงานฝ่ายบัญชี");
        assertThat(CertificateJob.describe("th", "พนักงาน", "pcim", "จัดซื้อต่างประเทศ")).isEqualTo("พนักงานฝ่ายจัดซื้อต่างประเทศ");
        assertThat(CertificateJob.describe("th", "พนักงาน", "qc", "QC&ISO")).isEqualTo("พนักงานฝ่าย QC&ISO");
        assertThat(CertificateJob.describe("th", "กรรมการ", "md", "ผู้บริหารระดับสูง")).isEqualTo("กรรมการ");
        assertThat(CertificateJob.describe("th", "พนักงาน", null, null)).isEqualTo("พนักงาน");
        assertThat(CertificateJob.describe("en", "Employee", "sa", "ฝ่ายขาย")).isEqualTo("Employee in the Sales Department");
        assertThat(CertificateJob.describe("en", "Employee", "0011", "Sales Support 1")).isEqualTo("Employee");
    }

    @Test
    void theStampPrintsOnlyWhenOneIsConfigured() {
        SalaryCertificateData data = new SalaryCertificateData("th", "นาย สมหมาย ขายดี", "พนักงานขาย", BigDecimal.TEN,
            YearMonth.of(2026, 11), true, false, LocalDate.of(2026, 12, 10), null);

        assertThat(SalaryCertificateHtml.render(data, SIGNATORY, new byte[0]))
            .contains("<img class=\"stamp\" alt=\"\" src=\"data:image/png;base64,BAUG\">");
        assertThat(SalaryCertificateHtml.render(data, SalarySignatory.unconfigured(), new byte[0]))
            .doesNotContain("class=\"stamp\"");
    }

    @Test
    void valuesAreHtmlEscaped() {
        SalaryCertificateData data = new SalaryCertificateData("th", "นาย <img src=x>", "ตำแหน่ง", BigDecimal.TEN,
            YearMonth.of(2026, 11), true, false, LocalDate.of(2026, 12, 10), null);

        assertThat(SalaryCertificateHtml.render(data, SIGNATORY, new byte[0])).doesNotContain("<img src=x>");
    }
}
