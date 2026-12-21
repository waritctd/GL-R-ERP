package th.co.glr.hr.payroll;

import java.io.IOException;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.apache.pdfbox.pdmodel.font.PDFont;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import th.co.glr.hr.common.PdfDocumentWriter;
import th.co.glr.hr.salarydocument.SalarySignatory;

/** Employee-facing payslip PDF. This class only renders. Every figure is read verbatim from the
 * already-computed PayrollLineDto; no payroll math happens here. */
@Component
public class PayslipRenderer {
    private static final String COMPANY_NAME = "บริษัท จีแอลแอนด์อาร์แทปส์แอนด์ไทลส์ จำกัด";

    private static final String[] THAI_MONTHS_ABBR = {
        "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.",
        "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."
    };

    /** The calculator's warning that a declared allowance was cut to its cap: label, then cap. */
    private static final Pattern CLAMPED_ALLOWANCE =
        Pattern.compile("WARNING: (\\S+) [\\d.]+ > cap ([\\d.]+) \\(per");

    private static final float BODY = 10f;
    private static final float COL_GAP = 20f;
    private static final float ROW_H = 15f;

    private final SalarySignatory signatory;

    /** No signer configured: the signature block prints blank. */
    public PayslipRenderer() {
        this(SalarySignatory.unconfigured());
    }

    @Autowired
    public PayslipRenderer(SalarySignatory signatory) {
        this.signatory = signatory;
    }

    public byte[] toPdf(PayrollLineDto line, PayrollPeriodDto period) {
        try (PdfDocumentWriter pdf = new PdfDocumentWriter()) {
            PDFont regular = pdf.loadFont(PdfDocumentWriter.FONT_REGULAR);
            PDFont bold = pdf.loadFont(PdfDocumentWriter.FONT_BOLD);

            float left = pdf.left();
            float right = pdf.right();
            float mid = (left + right) / 2f;

            // --- Header -------------------------------------------------------------------
            pdf.textCenter(bold, 15, COMPANY_NAME);
            pdf.textCenter(regular, 13, "สลิปเงินเดือน");
            pdf.gap(14);

            // --- Meta rows ----------------------------------------------------------------
            pdf.textAt(regular, BODY, left, "เลขประจำตัวพนักงาน   " + nullSafe(line.employeeCode(), "-"));
            pdf.textRight(regular, BODY, right, "วันที่   " + thaiDate(period.periodEnd()));
            pdf.newLine(BODY);
            pdf.textAt(regular, BODY, left, "ชื่อ - นามสกุล   " + nullSafe(line.employeeName(), "-"));
            pdf.textRight(regular, BODY, right, "แผนก   " + nullSafe(line.departmentName(), "-"));
            pdf.newLine(BODY);
            pdf.gap(10);

            // --- Earnings / deductions rows ----------------------------------------------
            List<String[]> earnings = new ArrayList<>();
            earnings.add(row("เงินเดือน", line.baseSalary()));
            if (line.specialPays() != null) {
                for (PayrollSpecialPayDto item : line.specialPays()) {
                    if (nonZero(item.amount())) {
                        earnings.add(new String[] {nullSafe(item.label(), "เงินพิเศษ"), fmt2(item.amount())});
                    }
                }
            }
            addIfNonZero(earnings, "ค่าล่วงเวลา", line.overtimePay());
            addIfNonZero(earnings, "ค่าคอมมิชชั่น", line.commissionPay());
            // เงินโบนัส / อื่นๆ -- payroll_line columns. Without these two rows the printed
            // รวมรายได้ (which reads grossEarnings directly, not a re-sum of this list) would
            // exceed the sum of the itemized
            // earnings above whenever either is non-zero, breaking this class's own documented
            // invariant that every money-in component gets a row.
            addIfNonZero(earnings, "เงินโบนัส", line.bonusPay());
            addIfNonZero(earnings, "รายได้อื่นๆ", line.otherOneOffPay());
            // ค่าอาหาร / เบี้ยเลี้ยง ส่วนเกิน -- payroll_line columns. Both are taxable (part of
            // grossEarnings), same reasoning as bonusPay/otherOneOffPay above: without a row here, รวมรายได้ would silently exceed the
            // sum of the itemised lines whenever either is non-zero. The exempt portion of เบี้ยเลี้ยง
            // is deliberately NOT itemised separately here -- it is already folded into
            // nonTaxableIncome (which IS itemised below as "รายได้ไม่คิดภาษี") because it shares that
            // figure's tax treatment exactly (see PayrollComponent's javadoc).
            addIfNonZero(earnings, "ค่าอาหาร", line.mealAllowance());
            // Itemised for the same reason as ค่าอาหาร above: welfare is taxable and inside
            // grossEarnings, so omitting the row would make รวมรายได้ exceed the sum of the lines
            // printed beneath it -- and this is the one earning the employee can check against a
            // claim they filed themselves, so a payslip that hides it invites exactly the query it
            // should answer.
            addIfNonZero(earnings, "สวัสดิการ", line.welfarePay());
            addIfNonZero(earnings, "เบี้ยเลี้ยง (ส่วนเกิน)", line.perDiemTaxable());
            addIfNonZero(earnings, "ค่าตอบแทนกรรมการ", line.directorRemuneration());
            addIfNonZero(earnings, "รายได้ไม่คิดภาษี", line.nonTaxableIncome());

            List<String[]> deductions = new ArrayList<>();
            addIfNonZero(deductions, "ประกันสังคม", line.socialSecurity());
            addIfNonZero(deductions, "ภาษี", line.withholdingTax());
            addIfNonZero(deductions, "หัก กยศ", line.studentLoanDeduction());
            addIfNonZero(deductions, "หักลาไม่รับค่าจ้าง", line.unpaidLeaveDeduction());
            if (nonZero(line.leaveDeductionRefund())) {
                deductions.add(new String[] {"คืนหักลาย้อนหลัง", "-" + fmt2(line.leaveDeductionRefund())});
            }
            addIfNonZero(deductions, "หักตามใบเตือน", line.warningLetterDeduction());
            addIfNonZero(deductions, "หักลูกค้าคืนสินค้า", line.customerReturnDeduction());
            addIfNonZero(deductions, "หักอื่นๆ ก่อนภาษี", line.otherPretaxDeduction());
            addIfNonZero(deductions, "หักอายัดกรมบังคับคดี", line.legalExecutionDeduction());
            addIfNonZero(deductions, "หักอื่นๆ หลังภาษี", line.otherPostTaxDeductions());

            // --- Column headers -------------------------------------------------------------
            float headerBaseline = pdf.cursorY();
            pdf.textAt(bold, 11, left, "รายการได้");
            pdf.textAt(bold, 11, mid + COL_GAP, "รายการหัก");
            pdf.moveTo(headerBaseline - 18f);

            // --- Earnings / deductions rows --------------------------------------------------
            int maxRows = Math.max(earnings.size(), deductions.size());
            float rowBaseline = pdf.cursorY();
            for (int i = 0; i < maxRows; i++) {
                pdf.moveTo(rowBaseline);
                if (i < earnings.size()) {
                    pdf.textAt(regular, BODY, left, earnings.get(i)[0]);
                    pdf.textRight(regular, BODY, mid - COL_GAP, earnings.get(i)[1]);
                }
                if (i < deductions.size()) {
                    pdf.textAt(regular, BODY, mid + COL_GAP, deductions.get(i)[0]);
                    pdf.textRight(regular, BODY, right, deductions.get(i)[1]);
                }
                rowBaseline -= ROW_H;
            }

            // --- Totals row -------------------------------------------------------------------
            BigDecimal earningsTotal = nz(line.grossEarnings()).add(nz(line.nonTaxableIncome()));
            pdf.moveTo(rowBaseline - 4f);
            pdf.textAt(bold, BODY, left, "รวมรายได้");
            pdf.textRight(bold, BODY, mid - COL_GAP, fmt2(earningsTotal));
            pdf.textAt(bold, BODY, mid + COL_GAP, "รวมรายหัก");
            pdf.textRight(bold, BODY, right, fmt2(line.totalDeductions()));
            pdf.moveTo(pdf.cursorY() - 30f);

            // --- Net -----------------------------------------------------------------------
            pdf.textAt(bold, 14, left, "เงินรับสุทธิ");
            pdf.textRight(bold, 14, right, fmt2(line.netPay()) + " บาท");
            pdf.moveTo(pdf.cursorY() - 55f);

            // --- Signature ----------------------------------------------------------------
            // Left: the employee signs. Right: the paymaster's signature, stamped from configuration.
            float leftCentre = (left + mid) / 2f;
            float rightCentre = (mid + right) / 2f;
            float signingLine = pdf.cursorY() - 8f;
            String dots = "……………………………………";
            pdf.moveTo(signingLine);
            centred(pdf, regular, leftCentre, dots);
            if (signatory.signature().isPresent()) {
                pdf.image(signatory.signature().get(), rightCentre, signingLine, 140f, 38f);
            } else {
                centred(pdf, regular, rightCentre, dots);
            }
            float signerLine = signingLine - 15f;
            pdf.moveTo(signerLine);
            centred(pdf, regular, leftCentre, "ผู้รับเงิน");
            if (!signatory.name("th").isBlank()) {
                centred(pdf, regular, rightCentre, "(" + signatory.name("th") + ")");
                signerLine -= 14f;
                pdf.moveTo(signerLine);
                if (!signatory.title("th").isBlank()) {
                    centred(pdf, regular, rightCentre, signatory.title("th"));
                    signerLine -= 14f;
                    pdf.moveTo(signerLine);
                }
            }
            centred(pdf, regular, rightCentre, "ผู้จ่ายเงิน");
            pdf.moveTo(signerLine - 23f);

            // --- Notes --------------------------------------------------------------------
            // Wrapped: PDFBox draws past the page edge without complaining, and text off the edge is gone.
            List<String> notes = notes(line, period);
            if (!notes.isEmpty()) {
                pdf.textAt(regular, 9, left, "หมายเหตุ");
                pdf.moveTo(pdf.cursorY() - 12f);
                for (String note : notes) {
                    for (String noteLine : wrapToWidth(pdf, regular, 9, right - left, "- " + note)) {
                        pdf.textAt(regular, 9, left, noteLine);
                        pdf.moveTo(pdf.cursorY() - 12f);
                    }
                }
            }

            return pdf.toBytes();
        } catch (IOException e) {
            throw new RuntimeException("Payslip PDF render failed: " + e.getMessage(), e);
        }
    }

    /** What the employee reads under หมายเหตุ: short Thai lines. The stored calculation note is the calculator's own
     * English working note, kept for HR, so only the parts that matter to the employee are said here. A note the
     * calculator did not write (an imported month) is printed as it is. */
    static List<String> notes(PayrollLineDto line, PayrollPeriodDto period) {
        List<String> notes = new ArrayList<>();
        String stored = line.calculationNote() == null ? "" : line.calculationNote().trim();
        if (stored.startsWith("Classified per-component withholding") || stored.startsWith("ป.96/2543 withholding")) {
            notes.add("คำนวณภาษีและประกันสังคมตามเกณฑ์ที่กฎหมายกำหนด");
            Matcher clamp = CLAMPED_ALLOWANCE.matcher(stored);
            while (clamp.find()) {
                notes.add(clamp.group(1) + "คิดให้ไม่เกิน " + String.format(Locale.US, "%,.2f", new BigDecimal(clamp.group(2)))
                    + " บาท ตามจำนวนคนที่แจ้งใน ล.ย.01");
            }
            if (stored.contains("Withholding tax overridden by HR")) {
                notes.add("ภาษีงวดนี้ฝ่ายบุคคลเป็นผู้กำหนด");
            }
            if (stored.contains("Net set to the amount actually transferred")) {
                notes.add("เงินรับสุทธิแสดงตามยอดที่โอนจริง ส่วนต่างจ่ายคืนแยกแล้ว");
            }
        } else if (!stored.isEmpty()) {
            notes.add(stored);
        }
        // More tax remitted this year than the year is assessed at. The amount is never printed (owner's rule). Before
        // December it is an estimate later periods can still absorb; December is final, and names both forms because
        // the employee's other income is unknown here.
        if (line.excessWithheldToDate() != null && line.excessWithheldToDate().signum() != 0) {
            boolean finalPeriodOfYear = period.payrollMonth() != null && period.payrollMonth().getMonthValue() >= 12;
            notes.add(finalPeriodOfYear
                ? "ภาษีเดือนธันวาคมเป็นการปรับยอดปลายปี พนักงานยังต้องยื่น ภ.ง.ด.90 หรือ ภ.ง.ด.91 ด้วยตนเอง"
                : "ภาษีงวดนี้เป็นยอดประมาณการ อาจเปลี่ยนตามเงินได้และค่าลดหย่อน");
        }
        return notes;
    }

    private void centred(PdfDocumentWriter pdf, PDFont font, float centre, String value) throws IOException {
        pdf.textAt(font, BODY, centre - pdf.width(font, BODY, value) / 2f, value);
    }

    /** Greedy word wrap to a pixel width, measured with the real font rather than guessed from a character count —
     * Sarabun is proportional and Thai has no inter-word spaces, so a character budget would be wrong in both
     * directions. */
    List<String> wrapToWidth(PdfDocumentWriter pdf, PDFont font, float size, float maxWidth, String text)
        throws IOException {
        List<String> lines = new ArrayList<>();
        StringBuilder current = new StringBuilder();
        for (String word : text.split(" ")) {
            String candidate = current.isEmpty() ? word : current + " " + word;
            if (!current.isEmpty() && pdf.width(font, size, candidate) > maxWidth) {
                lines.add(current.toString());
                current = new StringBuilder(word);
            } else {
                current = new StringBuilder(candidate);
            }
        }
        if (!current.isEmpty()) {
            lines.add(current.toString());
        }
        return lines;
    }

    private void addIfNonZero(List<String[]> rows, String label, BigDecimal amount) {
        if (nonZero(amount)) {
            rows.add(row(label, amount));
        }
    }

    private String[] row(String label, BigDecimal amount) {
        return new String[] {label, fmt2(amount)};
    }

    private String thaiDate(LocalDate date) {
        if (date == null) {
            return "";
        }
        return date.getDayOfMonth() + "/" + THAI_MONTHS_ABBR[date.getMonthValue() - 1] + "/" + (date.getYear() + 543);
    }

    private String nullSafe(String value, String fallback) {
        return value == null || value.isBlank() ? fallback : value;
    }

    private boolean nonZero(BigDecimal value) {
        return value != null && value.signum() != 0;
    }

    private BigDecimal nz(BigDecimal value) {
        return value == null ? BigDecimal.ZERO : value;
    }

    private String fmt2(BigDecimal value) {
        if (value == null) {
            return "0.00";
        }
        return String.format(Locale.US, "%,.2f", value);
    }
}
