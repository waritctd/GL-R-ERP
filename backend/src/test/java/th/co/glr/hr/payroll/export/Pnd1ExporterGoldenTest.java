package th.co.glr.hr.payroll.export;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;
import th.co.glr.hr.config.AppProperties;

/** Pins the ภ.ง.ด.1 line assembler to a real GL&R Pnd1.txt byte-for-byte, line by line. */
class Pnd1ExporterGoldenTest {
    private final Pnd1Exporter exporter = new Pnd1Exporter();

    @Test
    void reproducesEachGoldenLineByteForByte() throws IOException {
        byte[] golden = readGolden();
        String[] lines = new String(golden, Cp874.CHARSET).split("\r\n", -1);

        int dataLines = 0;
        for (String line : lines) {
            if (line.isEmpty()) {
                continue;
            }
            dataLines++;
            String[] t = line.split("\\|", -1);
            assertThat(t).as("21 tokens per line").hasSize(21);

            PayrollExportRow row = new PayrollExportRow(
                dataLines, "E" + dataLines, t[7], t[8], t[9], null,
                t[5], t[6], null, null,
                t[10], t[11], t[12],
                BigDecimal.ZERO, new BigDecimal(t[18]), new BigDecimal(t[19]), BigDecimal.ZERO, null, BigDecimal.ZERO, null,
                BigDecimal.ZERO);

            byte[] produced = exporter.formatLine(
                row, Integer.parseInt(t[1]), t[15], t[3], t[4], t[13], t[14], t[16]);

            assertThat(new String(produced, Cp874.CHARSET))
                .as("golden line %d", dataLines)
                .isEqualTo(line);
        }
        assertThat(dataLines).isEqualTo(31);
    }

    @Test
    void splitsDirectorPayIntoIncomeTypeFourAndKeepsTotals() {
        List<String[]> lines = tokens(exporter.export(List.of(
            row("30000.00", "500.00", "0"),
            row("80000.00", "9000.00", "80000.00"),
            row("100000.00", "7000.00", "40000.00")), employer(), LocalDate.of(2026, 12, 1), LocalDate.of(2026, 12, 25)));

        // seq, month, year, income type, pay date, income, tax
        assertThat(lines).extracting(t -> String.join(" ", t[1], t[13], t[14], t[15], t[16], t[18], t[19]))
            .containsExactly(
                "00001 12 2569 1 25122569 30000.00 500.00",
                "00002 12 2569 4 25122569 80000.00 9000.00",
                "00003 12 2569 1 25122569 60000.00 7000.00",
                "00004 12 2569 4 25122569 40000.00 0.00");
        assertThat(total(lines, 18)).isEqualByComparingTo("210000.00");
        assertThat(total(lines, 19)).isEqualByComparingTo("16500.00");
    }

    @Test
    void annualFileUsesMonthZeroAndThirtyFirstDecember() {
        List<String[]> lines = tokens(exporter.exportAnnual(
            List.of(row("360000.00", "6000.00", "120000.00")), employer(), 2026));

        assertThat(lines).allSatisfy(t -> assertThat(t).hasSize(21));
        assertThat(lines).extracting(t -> String.join(" ", t[13], t[14], t[15], t[16], t[18], t[19]))
            .containsExactly(
                "00 2569 1 31122569 240000.00 6000.00",
                "00 2569 4 31122569 120000.00 0.00");
    }

    private PayrollExportRow row(String gross, String tax, String director) {
        return new PayrollExportRow(1, "E1", "นาย", "ทดสอบ", "ระบบ", null, "0000000000001", null, null, null,
            "1", "ถนนสมมติ", "10000", BigDecimal.ZERO, new BigDecimal(gross), new BigDecimal(tax), BigDecimal.ZERO,
            null, BigDecimal.ZERO, null, new BigDecimal(director));
    }

    private AppProperties.Employer employer() {
        AppProperties.Employer employer = new AppProperties.Employer();
        employer.setCompanyTaxId("0000000000000");
        employer.setPnd1Branch("0000");
        return employer;
    }

    private List<String[]> tokens(byte[] file) {
        return new String(file, Cp874.CHARSET).lines().map(line -> line.split("\\|", -1)).toList();
    }

    private BigDecimal total(List<String[]> lines, int token) {
        return lines.stream().map(t -> new BigDecimal(t[token])).reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    private byte[] readGolden() throws IOException {
        try (var in = getClass().getResourceAsStream("/payroll-export/Pnd1.golden.txt")) {
            assertThat(in).as("golden resource present").isNotNull();
            return in.readAllBytes();
        }
    }
}
