package th.co.glr.hr.payroll.export;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.springframework.stereotype.Component;
import th.co.glr.hr.config.AppProperties;

/** Builds the Revenue Department ภ.ง.ด.1 / ภ.ง.ด.1ก withholding-tax files: pipe-delimited lines of 21 tokens,
 * one per employee and income type, CP874-encoded with CRLF line endings. Only already-computed gross_taxable_income and
 * withholding_tax are rendered — no tax math here. */
@Component
public class Pnd1Exporter {
    private static final String SALARY_TYPE = "1"; // 40(1) salary
    private static final String DIRECTOR_TYPE = "4"; // director pay
    private static final String WITHHOLDING_CONDITION = "1"; // หัก ณ ที่จ่าย

    /** Selects affected frontend tests, including readers outside the import graph. */
    public byte[] export(List<PayrollExportRow> rows, AppProperties.Employer employer,
                         LocalDate payrollMonth, LocalDate payDate) {
        String month = String.format(Locale.US, "%02d", payrollMonth.getMonthValue());
        return build(rows, employer, month, payrollMonth.getYear(), payDate);
    }

    /** ภ.ง.ด.1ก: same layout, rows already summed for the year; month "00", pay date 31 December. */
    public byte[] exportAnnual(List<PayrollExportRow> rows, AppProperties.Employer employer, int year) {
        return build(rows, employer, "00", year, LocalDate.of(year, 12, 31));
    }

    private byte[] build(List<PayrollExportRow> rows, AppProperties.Employer employer,
                         String month, int year, LocalDate payDate) {
        String companyTaxId = digits(employer.getCompanyTaxId());
        String branch = employer.getPnd1Branch();
        String buddhistYear = Integer.toString(year + 543);
        // ddMMyyyy in Buddhist Era, e.g. 26 Jun 2026 -> "26062569".
        String payDateThai = String.format(Locale.US, "%02d%02d%04d",
            payDate.getDayOfMonth(), payDate.getMonthValue(), payDate.getYear() + 543);

        List<byte[]> lines = new ArrayList<>();
        for (PayrollExportRow row : rows) {
            BigDecimal gross = row.grossTaxableIncome();
            BigDecimal director = row.directorIncome();
            if (director.signum() <= 0) {
                lines.add(formatLine(row, lines.size() + 1, SALARY_TYPE, companyTaxId, branch, month, buddhistYear,
                    payDateThai));
            } else if (director.compareTo(gross) >= 0) {
                lines.add(formatLine(row, lines.size() + 1, DIRECTOR_TYPE, companyTaxId, branch, month, buddhistYear,
                    payDateThai));
            } else {
                // Two adjacent lines, all the tax on the salary one (as the accountant files it).
                lines.add(formatLine(row, lines.size() + 1, SALARY_TYPE, gross.subtract(director), row.withholdingTax(),
                    companyTaxId, branch, month, buddhistYear, payDateThai));
                lines.add(formatLine(row, lines.size() + 1, DIRECTOR_TYPE, director, BigDecimal.ZERO,
                    companyTaxId, branch, month, buddhistYear, payDateThai));
            }
        }
        return Cp874.file(lines);
    }

    /** Assemble one ภ.ง.ด.1 line (21 pipe-delimited tokens) as CP874 bytes. Package-private so the golden-file test
     * can drive seq and incomeType from the sample (the two values the business layer decides) while still
     * exercising the real token/decimal/date formatting. */
    byte[] formatLine(PayrollExportRow row, int seq, String incomeType, String companyTaxId,
                      String branch, String month, String buddhistYear, String payDateThai) {
        return formatLine(row, seq, incomeType, row.grossTaxableIncome(), row.withholdingTax(), companyTaxId,
            branch, month, buddhistYear, payDateThai);
    }

    private byte[] formatLine(PayrollExportRow row, int seq, String incomeType, BigDecimal income, BigDecimal tax,
                              String companyTaxId, String branch, String month, String buddhistYear,
                              String payDateThai) {
        String line = String.join("|",
            "00",
            String.format(Locale.US, "%05d", seq),
            "0000000000000",
            companyTaxId,
            branch,
            clean(digits(row.nationalId())),
            payeeAltId(row.taxId()),
            clean(row.titleTh()),
            clean(row.firstNameTh()),
            clean(row.lastNameTh()),
            clean(row.houseNo()),
            clean(row.addressRest()),
            clean(nullToEmpty(row.postalCode())),
            month,
            buddhistYear,
            incomeType,
            payDateThai,
            "0",
            Cp874.decimal2(income),
            Cp874.decimal2(tax),
            WITHHOLDING_CONDITION);
        return Cp874.line(line);
    }

    /** Field 7 (payee alternate id): the legacy 10-digit tax id, or ten zeros when absent. */
    private String payeeAltId(String taxId) {
        String d = digits(taxId);
        if (d.isEmpty()) {
            return "0000000000";
        }
        if (d.length() > 10) {
            d = d.substring(0, 10);
        }
        return String.format(Locale.US, "%010d", Long.parseLong(d));
    }

    private String digits(String value) {
        return value == null ? "" : value.replaceAll("\\D", "");
    }

    /** Strip the pipe delimiter from free-text fields so it can never break parsing. */
    private String clean(String value) {
        return value == null ? "" : value.replace("|", " ");
    }

    private String nullToEmpty(String value) {
        return value == null ? "" : value;
    }
}
