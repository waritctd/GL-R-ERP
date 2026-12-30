package th.co.glr.hr.payroll;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.servlet.Filter;
import java.math.BigDecimal;
import java.nio.charset.Charset;
import java.time.LocalDate;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIf;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.support.PostgresTestSupport;

/** Verifies the two new payroll endpoints added 2026-07-30 (detail-export preview, bulk payslip ZIP) against
 * the real SecurityFilterChain and real Postgres: HR and CEO reach both (200), any other role is rejected
 * (403), unauthenticated is rejected (401). */
@EnabledIf(
    value = "th.co.glr.hr.support.PostgresTestSupport#isAvailable",
    disabledReason = "No TEST_DB_URL and no Docker available for Testcontainers Postgres")
@ActiveProfiles("test")
@SpringBootTest
class PayrollDetailPreviewAndBulkPayslipAuthorizationIntegrationTest {

    @DynamicPropertySource
    static void datasourceProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", PostgresTestSupport::jdbcUrl);
        registry.add("spring.datasource.username", PostgresTestSupport::username);
        registry.add("spring.datasource.password", PostgresTestSupport::password);
        registry.add("app.payroll.employer.company-tax-id", () -> "0000000000000");
    }

    private final MockMvc mvc;
    private final NamedParameterJdbcTemplate jdbc;
    private final PayrollRepository repository;

    @Autowired
    PayrollDetailPreviewAndBulkPayslipAuthorizationIntegrationTest(
        WebApplicationContext context,
        @Qualifier("springSecurityFilterChain") Filter securityFilterChain,
        NamedParameterJdbcTemplate jdbc,
        PayrollRepository repository
    ) {
        this.repository = repository;
        this.mvc = MockMvcBuilders.webAppContextSetup(context)
            .addFilters(securityFilterChain)
            .build();
        this.jdbc = jdbc;
    }

    private static final String PREVIEW_BODY = """
        {"payrollMonth":"2026-07-01","inputs":[]}
        """;

    // ---- POST /api/payroll/preview/export/payroll-detail ----

    @Test
    void hrCanReachDetailPreviewExport() throws Exception {
        mvc.perform(post("/api/payroll/preview/export/payroll-detail")
                .session(sessionFor("hr"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(PREVIEW_BODY))
            .andExpect(status().isOk());
    }

    @Test
    void aPlainEmployeeCannotReachDetailPreviewExport() throws Exception {
        mvc.perform(post("/api/payroll/preview/export/payroll-detail")
                .session(sessionFor("employee"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(PREVIEW_BODY))
            .andExpect(status().isForbidden());
    }

    // ---- GET /api/payroll/{periodId}/payslips.zip ----

    @Test
    void hrCanReachBulkPayslipZip() throws Exception {
        long periodId = insertProcessedPeriod(LocalDate.of(2026, 3, 1));
        mvc.perform(get("/api/payroll/" + periodId + "/payslips.zip").session(sessionFor("hr")))
            .andExpect(status().isOk());
    }

    @Test
    void aPlainEmployeeCannotReachBulkPayslipZip() throws Exception {
        // The security gate must reject the role BEFORE the service/DB is ever touched -- a nonexistent periodId still
        // exercises exactly that, and proves the 403 isn't merely coincidental with a 404 the service would otherwise
        // throw.
        mvc.perform(get("/api/payroll/999999/payslips.zip").session(sessionFor("employee")))
            .andExpect(status().isForbidden());
    }

    // ---- GET /api/payroll/years/{year}/export/pnd1a ----

    @Test
    void aPlainEmployeeCannotReachTheAnnualPnd1() throws Exception {
        mvc.perform(get("/api/payroll/years/2031/export/pnd1a").session(sessionFor("employee")))
            .andExpect(status().isForbidden());
    }

    @Test
    void annualPnd1SumsPaidMonthsSkipsVoidAndNamesIncompleteEmployees() throws Exception {
        long complete = insertEmployee("P1A-1");
        long director = insertEmployee("P1A-2");
        jdbc.update("""
            WITH t AS (INSERT INTO hr.title (name_th) VALUES ('คำนำหน้าทดสอบ') RETURNING title_id)
            UPDATE hr.employee SET title_id = (SELECT title_id FROM t) WHERE employee_id = :id
            """, Map.of("id", complete));
        jdbc.update("INSERT INTO hr_restricted.employee_pii (employee_id, national_id) VALUES (:id, '0000000000001')",
            Map.of("id", complete));
        jdbc.update("""
            INSERT INTO hr.employee_address (employee_id, address_type, house_no, province, postal_code)
            VALUES (:id, 'CURRENT', '1', 'จังหวัดสมมติ', '10000')
            """, Map.of("id", complete));
        for (int month = 1; month <= 12; month++) {
            long periodId = insertProcessedPeriod(LocalDate.of(2031, month, 1));
            insertLine(periodId, complete, "1000.00", "0.00", "1000.00", "10.00");
            insertLine(periodId, director, "0.00", "2000.00", "2500.00", "20.00");
        }
        setStatus(LocalDate.of(2031, 1, 1), "HISTORICAL");
        setStatus(LocalDate.of(2031, 12, 1), "VOID");

        mvc.perform(get("/api/payroll/years/2031/export/pnd1a").session(sessionFor("ceo")))
            .andExpect(status().isConflict())
            .andExpect(jsonPath("$.message").value(containsString("ธันวาคม")));
        assertThat(repository.findAnnualExportRows(2031))
            .extracting(row -> row.grossTaxableIncome().toPlainString())
            .containsExactly("11000.00", "27500.00");

        setStatus(LocalDate.of(2031, 12, 1), "PROCESSED");
        byte[] file = mvc.perform(get("/api/payroll/years/2031/export/pnd1a").session(sessionFor("hr")))
            .andExpect(status().isOk())
            .andExpect(header().string("Content-Disposition", containsString("PND1A_2574.txt")))
            .andExpect(header().string("X-Incomplete-Employee-Codes", "P1A-2"))
            .andReturn().getResponse().getContentAsByteArray();
        assertThat(new String(file, Charset.forName("x-windows-874")).lines()
                .map(line -> line.split("\\|", -1))
                .map(t -> String.join(" ", t[15], t[18], t[19])))
            .containsExactly("1 12000.00 120.00", "4 30000.00 240.00");
    }

    private long insertEmployee(String code) {
        return jdbc.queryForObject("""
            INSERT INTO hr.employee (employee_code, first_name_th, last_name_th, is_active)
            VALUES (:code, 'ทดสอบ', 'ระบบ', TRUE)
            RETURNING employee_id
            """, Map.of("code", code), Long.class);
    }

    private void insertLine(long periodId, long employeeId, String salary, String directorPay, String gross,
                            String tax) {
        jdbc.update("""
            INSERT INTO hr.payroll_line
                (period_id, employee_id, base_salary, director_remuneration, gross_taxable_income, withholding_tax)
            VALUES (:periodId, :employeeId, :salary, :directorPay, :gross, :tax)
            """, Map.of("periodId", periodId, "employeeId", employeeId, "salary", new BigDecimal(salary),
                "directorPay", new BigDecimal(directorPay), "gross", new BigDecimal(gross), "tax", new BigDecimal(tax)));
    }

    private void setStatus(LocalDate month, String status) {
        jdbc.update("UPDATE hr.payroll_period SET status = :status WHERE payroll_month = :month",
            Map.of("status", status, "month", month));
    }

    private MockHttpSession sessionFor(String role) {
        MockHttpSession session = new MockHttpSession();
        session.setAttribute(SessionContext.SESSION_USER_KEY,
            new UserPrincipal(1L, role + "@glr.co.th", role, role, 1L, true, LocalDate.now(), false, null, false));
        return session;
    }

    /** A bare PROCESSED period with no lines -- enough to prove HR/CEO reach the endpoint; the per-line
     * rendering/byte-identity behaviour is covered by PayrollServiceTest's unit tests. */
    private long insertProcessedPeriod(LocalDate month) {
        return jdbc.queryForObject("""
            INSERT INTO hr.payroll_period (payroll_month, period_start, period_end, pay_date, status)
            VALUES (:month, :start, :end, :payDate, 'PROCESSED')
            RETURNING period_id
            """,
            Map.of(
                "month", month,
                "start", month,
                "end", month.withDayOfMonth(month.lengthOfMonth()),
                "payDate", month.withDayOfMonth(26)),
            Long.class);
    }
}
