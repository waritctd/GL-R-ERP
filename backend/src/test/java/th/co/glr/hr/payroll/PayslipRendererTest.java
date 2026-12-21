package th.co.glr.hr.payroll;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.Test;
import th.co.glr.hr.salarydocument.SalarySignatory;

class PayslipRendererTest {
    private final PayslipRenderer renderer = new PayslipRenderer();

    /** The HR signature block: the signer's name from configuration and ผู้จ่ายเงิน, on every payslip. */
    @Test
    void thePaymasterSignatureBlockNamesTheConfiguredSignerAndCarriesTheirSignature() throws Exception {
        byte[] signature = getClass().getResourceAsStream("/salary/test-signature.png").readAllBytes();
        PayslipRenderer signed = new PayslipRenderer(SalarySignatory.of(
            "นางสาวทดสอบ ผู้ลงนาม", "Miss Test Signer", "ผู้จัดการฝ่ายบุคคล", "Human Resources Manager", signature, null));
        PayrollLineDto line = lineWithExcessWithheld(BigDecimal.ZERO);

        byte[] pdf = signed.toPdf(line, periodFor(line));

        assertThat(extractText(pdf)).contains("(นางสาวทดสอบ ผู้ลงนาม)").contains("ผู้จัดการฝ่ายบุคคล")
            .contains("ผู้จ่ายเงิน").contains("ผู้รับเงิน");
        try (PDDocument doc = Loader.loadPDF(pdf)) {
            assertThat(doc.getPage(0).getResources().getXObjectNames()).hasSize(1);
        }
    }

    private String extractText(byte[] pdf) throws Exception {
        try (PDDocument doc = Loader.loadPDF(pdf)) {
            return new PDFTextStripper().getText(doc);
        }
    }

    private PayrollPeriodDto periodFor(PayrollLineDto line) {
        return new PayrollPeriodDto(
            99L,
            LocalDate.of(2026, 6, 1),
            LocalDate.of(2026, 6, 1),
            LocalDate.of(2026, 6, 30),
            LocalDate.of(2026, 6, 30),
            "PROCESSED",
            OffsetDateTime.now(),
            7L,
            1,
            money("42000.00"),
            money("10000.00"),
            money("32000.00"),
            money("750.00"),
            money("500.00"),
            List.of(line)
        );
    }

    /** The over-withholding notice must reach the RENDERED PDF, not merely the DTO. Review found
     * `excessWithheldToDate` computed correctly and consumed by nothing at the time — the only signal of the
     * branch's largest defect, visible to no one. */
    /** DECEMBER: the over-withholding is final, so the payslip may state plainly that payroll cannot return it and
     * name the ภ.ง.ด.91 route. Reading it back out of the rendered PDF is the only thing that proves an employee
     * can see it. */
    @Test
    void anOverWithheldEmployeeIsToldSoOnTheFinalPayslipOfTheYear() throws Exception {
        PayrollLineDto line = lineWithExcessWithheld(new BigDecimal("17527.51"));
        String text = extractText(renderer.toPdf(line, periodForMonth(line, 12)));

        // F3 re-activated a payslip line the owner forbade at spec section 8: "Do not print the excess amount." The
        // notice is short Thai and states no figure.
        assertThat(text).contains("ภาษีเดือนธันวาคมเป็นการปรับยอดปลายปี");
        assertThat(text)
            .as("spec section 8 forbids printing the excess baht figure, even in the final period")
            .doesNotContain("17,527.51");
        assertThat(text)
            .as("the employee must be told the route to reclaim any excess, since payroll cannot return it")
            .contains("ภ.ง.ด.90")
            .contains("ภ.ง.ด.91");
    }

    /** The calculator's English working note never reaches the employee: only short Thai lines do. */
    @Test
    void theCalculatorsNoteIsPrintedInShortThai() throws Exception {
        PayrollLineDto line = line("Classified per-component withholding (ป.96/2543 ข้อ 1(4)/(5)/(6)), SSO 5% cap by "
            + "inclusion matrix, and garnishment cap by payment type applied. WARNING: ค่าลดหย่อนบุตร 90000.00 > cap "
            + "30000.00 (per ล.ย.01 head count). Withholding tax overridden by HR to 0.00 (computed projection "
            + "retained for transparency). Net set to the amount actually transferred (KBank file); the difference "
            + "was repaid separately.");

        assertThat(PayslipRenderer.notes(line, periodFor(line))).containsExactly(
            "คำนวณภาษีและประกันสังคมตามเกณฑ์ที่กฎหมายกำหนด",
            "ค่าลดหย่อนบุตรคิดให้ไม่เกิน 30,000.00 บาท ตามจำนวนคนที่แจ้งใน ล.ย.01",
            "ภาษีงวดนี้ฝ่ายบุคคลเป็นผู้กำหนด",
            "เงินรับสุทธิแสดงตามยอดที่โอนจริง ส่วนต่างจ่ายคืนแยกแล้ว");
        assertThat(extractText(renderer.toPdf(line, periodFor(line)))).contains("หมายเหตุ").doesNotContain("withholding");
        assertThat(PayslipRenderer.notes(line("ข้อมูลย้อนหลัง จ่ายนอกระบบ"), periodFor(line)))
            .containsExactly("ข้อมูลย้อนหลัง จ่ายนอกระบบ");
    }

    private PayrollPeriodDto periodForMonth(PayrollLineDto line, int month) {
        PayrollPeriodDto base = periodFor(line);
        LocalDate payrollMonth = LocalDate.of(2026, month, 1);
        return new PayrollPeriodDto(
            base.id(), payrollMonth, payrollMonth,
            payrollMonth.withDayOfMonth(payrollMonth.lengthOfMonth()),
            payrollMonth.withDayOfMonth(payrollMonth.lengthOfMonth()),
            base.status(), base.processedAt(), base.processedById(), base.lineCount(),
            base.totalGross(), base.totalDeductions(), base.totalNet(),
            base.totalSocialSecurity(), base.totalWithholdingTax(), base.lines());
    }

    private PayrollLineDto lineWithExcessWithheld(BigDecimal excess) {
        PayrollLineDto base = line();
        return new PayrollLineDto(
            base.id(), base.employeeId(), base.employeeCode(), base.employeeName(),
            base.departmentName(), base.bankName(), base.bankAccount(), base.baseSalary(),
            base.dailyRate(), base.hourlyRate(), base.specialPays(), base.specialPayTotal(),
            base.overtimePay(), base.commissionPay(), base.grossEarnings(), base.nonTaxableIncome(),
            base.unpaidLeaveDays(), base.unpaidLeaveDeduction(), base.grossTaxableIncome(),
            base.ssoWageBase(), base.socialSecurity(), base.projectedAnnualIncome(),
            base.taxExpenseDeduction(), base.taxAllowanceTotal(), base.taxableAnnualIncome(),
            base.annualTax(), base.withholdingTax(), base.studentLoanDeduction(),
            base.legalExecutionDeduction(), base.otherPostTaxDeductions(), base.totalDeductions(),
            base.netPay(), base.calculationNote(), base.directorRemuneration(),
            base.warningLetterDeduction(), base.customerReturnDeduction(), base.otherPretaxDeduction(),
            base.leaveRefundDays(), base.leaveDeductionRefund(), base.withholdingTaxOverride(),
            base.regularTaxableIncome(), base.variableTaxableIncome(), base.regularWithholdingTax(),
            base.variableWithholdingTax(), base.bonusPay(), base.otherOneOffPay(), excess);
    }

    private PayrollLineDto line() {
        return line("calculated");
    }

    private PayrollLineDto line(String calculationNote) {
        return new PayrollLineDto(
            123L,
            42L,
            "GLR-42",
            "สมชาย ทดสอบ",
            "บุคคล",
            "ธนาคาร",
            "001-234-5678",
            money("40000.00"),
            money("1333.33"),
            money("166.67"),
            List.of(new PayrollSpecialPayDto("specialPay1", "พิเศษ 1 (ค่าครองชีพ)", money("1000.00"))),
            money("1000.00"),
            money("500.00"),
            money("500.00"),
            money("42000.00"),
            BigDecimal.ZERO,
            BigDecimal.ZERO,
            BigDecimal.ZERO,
            money("42000.00"),
            money("15000.00"),
            money("750.00"),
            money("504000.00"),
            money("100000.00"),
            BigDecimal.ZERO,
            money("404000.00"),
            money("9500.00"),
            money("500.00"),
            BigDecimal.ZERO,
            BigDecimal.ZERO,
            money("8750.00"),
            money("10000.00"),
            money("32000.00"),
            calculationNote,
            BigDecimal.ZERO,
            BigDecimal.ZERO,
            BigDecimal.ZERO,
            BigDecimal.ZERO
        );
    }

    private BigDecimal money(String value) {
        return new BigDecimal(value);
    }

    /** A wrong file configured as the signature is ignored, so payslips keep printing. */
    @org.junit.jupiter.api.Test
    void aSignatureFileThatIsNotAnImageIsIgnored() {
        SalarySignatory signatory = new SalarySignatory("ก", "a", "ข", "b", "classpath:fonts/Sarabun-Regular.ttf", "",
            new org.springframework.core.io.DefaultResourceLoader());

        org.assertj.core.api.Assertions.assertThat(signatory.signature()).isEmpty();
    }
}
