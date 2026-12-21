package th.co.glr.hr.salarydocument;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.after;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.servlet.Filter;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIf;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.mail.Mailer;
import th.co.glr.hr.support.PostgresTestSupport;

/** Who may download whose payslip and salary certificate, through the real security chain against real Postgres.
 * Every employee here is made up. */
@EnabledIf(
    value = "th.co.glr.hr.support.PostgresTestSupport#isAvailable",
    disabledReason = "No TEST_DB_URL and no Docker available for Testcontainers Postgres")
@ActiveProfiles("test")
@SpringBootTest
class SalaryDocumentAuthorizationIntegrationTest {

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", PostgresTestSupport::jdbcUrl);
        registry.add("spring.datasource.username", PostgresTestSupport::username);
        registry.add("spring.datasource.password", PostgresTestSupport::password);
        registry.add("app.salary-documents.signer-name-th", () -> "นางสาวทดสอบ ผู้ลงนาม");
        registry.add("app.salary-documents.signer-name-en", () -> "Miss Test Signer");
        registry.add("app.salary-documents.signature-location", () -> "classpath:salary/test-signature.png");
        registry.add("app.salary-documents.stamp-location", () -> "classpath:salary/test-signature.png");
        registry.add("glr.view-as.owner-employee-code", () -> "SALDOC-OWNER");
    }

    @MockitoBean
    private Mailer mailer;

    private final MockMvc mvc;
    private final NamedParameterJdbcTemplate jdbc;

    private long alice;
    private long bob;
    private long hrStaff;
    private long director;
    private long october;
    private long november;
    private long voided;
    private String aliceEmail;
    private String hrEmail;
    private String directorEmail;

    @Autowired
    SalaryDocumentAuthorizationIntegrationTest(
        WebApplicationContext context,
        @Qualifier("springSecurityFilterChain") Filter securityFilterChain,
        NamedParameterJdbcTemplate jdbc
    ) {
        this.mvc = MockMvcBuilders.webAppContextSetup(context).addFilters(securityFilterChain).build();
        this.jdbc = jdbc;
    }

    @BeforeEach
    void seed() {
        jdbc.update("UPDATE hr.employee SET employee_code = employee_code || '-x' || employee_id WHERE employee_code = 'SALDOC-OWNER'",
            Map.of());
        jdbc.update("DELETE FROM hr.payroll_period", Map.of());
        String tag = UUID.randomUUID().toString().substring(0, 8);
        aliceEmail = "alice-" + tag + "@example.test";
        hrEmail = "hr-" + tag + "@example.test";
        directorEmail = "md-" + tag + "@example.test";
        alice = employee("A" + tag, "อลิส", "SA", "พนักงานขาย", aliceEmail);
        bob = employee("B" + tag, "บ็อบ", "WH", "เจ้าหน้าที่คลังสินค้า", "bob-" + tag + "@example.test");
        hrStaff = employee("H" + tag, "ฮันนา", "HR", "เจ้าหน้าที่บุคคล", hrEmail);
        director = employee("C" + tag, "ชาติ", "MD", "กรรมการผู้จัดการ", directorEmail);
        october = period(LocalDate.of(2026, 10, 1), "PROCESSED");
        november = period(LocalDate.of(2026, 11, 1), "PROCESSED");
        voided = period(LocalDate.of(2026, 9, 1), "VOID");
        line(october, alice, "28000.00");
        line(november, alice, "28500.00");
        line(voided, alice, "27000.00");
        line(november, bob, "19000.00");
    }

    /** Other classes share this database and expect no payroll months in it. */
    @AfterEach
    void removePayrollMonths() {
        jdbc.update("DELETE FROM hr.payroll_period", Map.of());
    }

    // ---- own documents ----

    @Test
    void anEmployeeSeesOnlyTheirOwnPaidMonths() throws Exception {
        mvc.perform(get("/api/salary-documents/me/months").session(session("sales", alice)))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.employeeId").value(alice))
            .andExpect(jsonPath("$.months.length()").value(2))
            .andExpect(jsonPath("$.months[0].month").value("2026-11"))
            .andExpect(jsonPath("$.months[1].month").value("2026-10"))
            .andExpect(jsonPath("$.signer").isEmpty());
    }

    @Test
    void anEmployeeDownloadsTheirOwnCertificateAndAnyPaidPayslip() throws Exception {
        String certificate = pdfText(download("/api/salary-documents/me/certificate?periodId=" + november + "&lang=th", "sales", alice));
        assertThat(certificate).contains("28,500.00").doesNotContain("19,000.00");

        String olderPayslip = pdfText(download("/api/payroll/" + october + "/payslip/me", "sales", alice));
        assertThat(olderPayslip).contains("28,000.00");
    }

    /** The letter states the base salary: never the gross, and never what was paid after commission and OT. */
    @Test
    void theCertificateStatesTheBaseSalaryOnly() throws Exception {
        jdbc.update("""
            UPDATE hr.payroll_line
               SET commission_pay = 7000, overtime_pay = 1200, gross_amount = 36700, net_amount = 35000
             WHERE employee_id = :id AND period_id = :period
            """, Map.of("id", alice, "period", november));

        String certificate = pdfText(download("/api/salary-documents/me/certificate?periodId=" + november + "&lang=th", "sales", alice));

        assertThat(certificate).contains("28,500.00")
            .doesNotContain("36,700.00", "35,000.00", "7,000.00");
    }

    /** HR using their own employee page is still an employee downloading their own document. */
    @Test
    void hrDownloadingTheirOwnPayslipFromTheEmployeePageStillSendsTheNotice() throws Exception {
        line(november, hrStaff, "30000.00");

        download("/api/salary-documents/employees/" + hrStaff + "/payslip?periodId=" + november, "hr", hrStaff);

        verify(mailer, timeout(5000).atLeastOnce()).send(any(Mailer.OutgoingEmail.class));
    }

    @Test
    void anEmployeeIdSmuggledIntoTheSelfRouteIsIgnored() throws Exception {
        String certificate = pdfText(download(
            "/api/salary-documents/me/certificate?periodId=" + november + "&lang=th&employeeId=" + bob, "sales", alice));

        assertThat(certificate).contains("28,500.00").doesNotContain("19,000.00");
    }

    @Test
    void aMonthWithoutMyOwnPaidLineIsNotFound() throws Exception {
        mvc.perform(get("/api/salary-documents/me/certificate?periodId=" + october + "&lang=th").session(session("warehouse", bob)))
            .andExpect(status().isNotFound());
        mvc.perform(get("/api/payroll/" + october + "/payslip/me").session(session("warehouse", bob)))
            .andExpect(status().isNotFound());
    }

    @Test
    void aVoidedMonthCannotBeDownloaded() throws Exception {
        mvc.perform(get("/api/salary-documents/me/certificate?periodId=" + voided + "&lang=th").session(session("sales", alice)))
            .andExpect(status().isNotFound());
        mvc.perform(get("/api/payroll/" + voided + "/payslip/me").session(session("sales", alice)))
            .andExpect(status().isConflict());
        mvc.perform(get("/api/salary-documents/employees/" + alice + "/payslip?periodId=" + voided).session(session("hr", hrStaff)))
            .andExpect(status().isConflict());
    }

    // ---- other people's documents ----

    @Test
    void anEmployeeCannotFetchAnotherEmployeesDocuments() throws Exception {
        for (String url : onBehalfUrls(bob)) {
            mvc.perform(get(url).session(session("sales", alice))).andExpect(status().isForbidden());
        }
        verify(mailer, after(500).never()).send(any(Mailer.OutgoingEmail.class));
    }

    @Test
    void noRoleOtherThanHrAndCeoCanIssueForSomeoneElseOrUseTheIssuingRoutesAtAll() throws Exception {
        for (String role : List.of("employee", "sales", "sales_manager", "account", "import", "warehouse", "qc")) {
            for (String url : onBehalfUrls(bob)) {
                mvc.perform(get(url).session(session(role, alice))).andExpect(status().isForbidden());
            }
            for (String url : onBehalfUrls(alice)) {
                mvc.perform(get(url).session(session(role, alice))).andExpect(status().isForbidden());
            }
        }
    }

    @Test
    void hrAndCeoCanIssueBothDocumentsForAnyEmployeeWithoutANotice() throws Exception {
        for (UserCase issuer : List.of(new UserCase("hr", hrStaff), new UserCase("ceo", director))) {
            mvc.perform(get("/api/salary-documents/employees/" + bob + "/months").session(session(issuer.role(), issuer.employeeId())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.employeeId").value(bob))
                .andExpect(jsonPath("$.signer.nameTh").value("นางสาวทดสอบ ผู้ลงนาม"));
            assertThat(pdfText(download("/api/salary-documents/employees/" + bob + "/certificate?periodId=" + november + "&lang=th",
                issuer.role(), issuer.employeeId()))).contains("19,000.00");
            assertThat(pdfText(download("/api/salary-documents/employees/" + bob + "/payslip?periodId=" + november,
                issuer.role(), issuer.employeeId()))).contains("19,000.00");
        }
        verify(mailer, after(1000).never()).send(any(Mailer.OutgoingEmail.class));
    }

    @Test
    void nobodySignedInGetsNothing() throws Exception {
        mvc.perform(get("/api/salary-documents/me/months")).andExpect(status().isUnauthorized());
        for (String url : onBehalfUrls(bob)) {
            mvc.perform(get(url)).andExpect(status().isUnauthorized());
        }
    }

    // ---- the notice to HR and CEO ----

    @Test
    void aSelfDownloadTellsHrAndTheManagingDirectorWithoutAnySalaryFigure() throws Exception {
        download("/api/salary-documents/me/certificate?periodId=" + november + "&lang=th", "sales", alice);

        ArgumentCaptor<Mailer.OutgoingEmail> sent = ArgumentCaptor.forClass(Mailer.OutgoingEmail.class);
        verify(mailer, timeout(5000).atLeastOnce()).send(sent.capture());
        verify(mailer, after(500).atLeastOnce()).send(sent.capture());
        assertThat(sent.getAllValues()).extracting(Mailer.OutgoingEmail::to)
            .contains(hrEmail, directorEmail)
            .doesNotContain(aliceEmail);
        for (Mailer.OutgoingEmail email : sent.getAllValues()) {
            assertThat(email.subject()).contains("อลิส").contains("หนังสือรับรองเงินเดือน").contains("พ.ย. 2569");
            assertThat(email.htmlBody() + email.textBody()).doesNotContain("28,500").doesNotContain("28500");
            assertThat(email.attachments()).isEmpty();
        }
    }

    @Test
    void aSelfPayslipDownloadSendsTheSameNotice() throws Exception {
        download("/api/payroll/" + november + "/payslip/me", "sales", alice);

        ArgumentCaptor<Mailer.OutgoingEmail> sent = ArgumentCaptor.forClass(Mailer.OutgoingEmail.class);
        verify(mailer, timeout(5000).atLeastOnce()).send(sent.capture());
        assertThat(sent.getValue().subject()).contains("สลิปเงินเดือน");
        assertThat(sent.getValue().htmlBody()).doesNotContain("28,500");
    }

    @Test
    void aMailOutageNeverBlocksTheDownload() throws Exception {
        doThrow(new IllegalStateException("mail down")).when(mailer).send(any(Mailer.OutgoingEmail.class));

        download("/api/salary-documents/me/certificate?periodId=" + november + "&lang=en", "sales", alice);
        download("/api/payroll/" + november + "/payslip/me", "sales", alice);
    }

    @Test
    void lookingWhileViewingAsAnEmployeeSendsNoNotice() throws Exception {
        jdbc.update("UPDATE hr.employee SET employee_code = 'SALDOC-OWNER' WHERE employee_id = :id",
            Map.of("id", director));
        MockHttpSession session = session("ceo", director);
        session.setAttribute(SessionContext.VIEW_AS_USER_KEY, principal("sales", alice));

        mvc.perform(get("/api/payroll/" + november + "/payslip/me").session(session)).andExpect(status().isOk());

        verify(mailer, after(1000).never()).send(any(Mailer.OutgoingEmail.class));
    }

    // ---- certificates that must not be issued ----

    @Test
    void aCertificateIsRefusedWhenItWouldBeWrong() throws Exception {
        jdbc.update("UPDATE hr.payroll_line SET pay_type = 'D' WHERE employee_id = :id", Map.of("id", bob));
        refusedCertificate(bob, "th");

        jdbc.update("UPDATE hr.employee SET first_name_en = NULL WHERE employee_id = :id", Map.of("id", alice));
        refusedCertificate(alice, "en");

        jdbc.update("UPDATE hr.employee SET is_active = FALSE WHERE employee_id = :id", Map.of("id", alice));
        refusedCertificate(alice, "th");

        mvc.perform(get("/api/salary-documents/employees/" + alice + "/certificate?periodId=" + november + "&lang=fr")
                .session(session("hr", hrStaff)))
            .andExpect(status().isBadRequest());
    }

    private void refusedCertificate(long employeeId, String lang) throws Exception {
        mvc.perform(get("/api/salary-documents/employees/" + employeeId + "/certificate?periodId=" + november + "&lang=" + lang)
                .session(session("hr", hrStaff)))
            .andExpect(status().isConflict());
    }

    private record UserCase(String role, long employeeId) {}

    private List<String> onBehalfUrls(long employeeId) {
        String base = "/api/salary-documents/employees/" + employeeId;
        return List.of(
            base + "/months",
            base + "/payslip?periodId=" + november,
            base + "/certificate?periodId=" + november + "&lang=th");
    }

    private byte[] download(String url, String role, long employeeId) throws Exception {
        byte[] body = mvc.perform(get(url).session(session(role, employeeId)))
            .andExpect(status().isOk())
            .andReturn().getResponse().getContentAsByteArray();
        assertThat(new String(body, 0, 4, StandardCharsets.US_ASCII)).isEqualTo("%PDF");
        return body;
    }

    private static String pdfText(byte[] pdf) throws Exception {
        try (PDDocument document = Loader.loadPDF(pdf)) {
            return new PDFTextStripper().getText(document);
        }
    }

    private static UserPrincipal principal(String role, long employeeId) {
        return new UserPrincipal(employeeId, role + "@example.test", role, role, employeeId, true, LocalDate.now(), false, null, false);
    }

    private static MockHttpSession session(String role, long employeeId) {
        MockHttpSession session = new MockHttpSession();
        session.setAttribute(SessionContext.SESSION_USER_KEY, principal(role, employeeId));
        return session;
    }

    private long employee(String code, String firstName, String division, String position, String email) {
        Long divisionId = jdbc.queryForObject("""
            INSERT INTO hr.division (source_code, name_th) VALUES (:code, :code)
            ON CONFLICT (source_code) DO UPDATE SET source_code = EXCLUDED.source_code
            RETURNING division_id
            """, Map.of("code", division), Long.class);
        List<Long> positions = jdbc.queryForList(
            "SELECT position_id FROM hr.position WHERE name_th = :name", Map.of("name", position), Long.class);
        Long positionId = positions.isEmpty()
            ? jdbc.queryForObject("INSERT INTO hr.position (name_th, name_en) VALUES (:name, 'Officer') RETURNING position_id",
                Map.of("name", position), Long.class)
            : positions.get(0);
        jdbc.update("INSERT INTO hr.title (name_th) VALUES ('นาย') ON CONFLICT (name_th) DO NOTHING", Map.of());
        return jdbc.queryForObject("""
            INSERT INTO hr.employee (employee_code, title_id, first_name_th, last_name_th, first_name_en, last_name_en,
                                     email, division_id, position_id, is_active)
            VALUES (:code, (SELECT title_id FROM hr.title WHERE name_th = 'นาย'), :first, 'ทดสอบ', 'Test', 'Person',
                    :email, :division, :position, TRUE)
            RETURNING employee_id
            """, Map.of("code", code, "first", firstName, "email", email, "division", divisionId, "position", positionId), Long.class);
    }

    private long period(LocalDate month, String periodStatus) {
        return jdbc.queryForObject("""
            INSERT INTO hr.payroll_period (payroll_month, period_start, period_end, pay_date, status)
            VALUES (:month, :month, :end, :end, :status)
            RETURNING period_id
            """, Map.of("month", month, "end", month.withDayOfMonth(month.lengthOfMonth()), "status", periodStatus), Long.class);
    }

    private void line(long periodId, long employeeId, String baseSalary) {
        jdbc.update("""
            INSERT INTO hr.payroll_line (period_id, employee_id, base_salary, gross_amount, net_amount)
            VALUES (:period, :employee, :salary, :salary, :salary)
            """, Map.of("period", periodId, "employee", employeeId, "salary", new java.math.BigDecimal(baseSalary)));
    }
}
