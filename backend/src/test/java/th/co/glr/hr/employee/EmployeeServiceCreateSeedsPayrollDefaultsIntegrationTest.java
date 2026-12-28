package th.co.glr.hr.employee;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import th.co.glr.hr.attendance.daily.AttendanceDailyCalculator;
import th.co.glr.hr.attendance.daily.AttendanceDailyRepository;
import th.co.glr.hr.attendance.daily.AttendanceDailyService;
import th.co.glr.hr.attendance.schedule.CompanyWideWorkScheduleResolver;
import th.co.glr.hr.attendance.schedule.DbHolidayCalendar;
import th.co.glr.hr.audit.AuditService;
import th.co.glr.hr.auth.EmployeeAuthRepository;
import th.co.glr.hr.auth.TemporaryPasswordGenerator;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.config.AppProperties;
import th.co.glr.hr.payroll.PayrollComponent;
import th.co.glr.hr.payroll.PayrollRepository;
import th.co.glr.hr.payroll.PayrollTaxTreatment;
import th.co.glr.hr.profile.ProfileRequestRepository;
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;

/** P0 fix (Opus review, 2026-07-30), layer 2: EmployeeService#create must seed a default withholding-tax
 * classification for a new employee, the exact same shape as its existing
 * PayrollRepository#seedSsoInclusionDefaults call (task 1's known risk 3, wired long before this task). */
class EmployeeServiceCreateSeedsPayrollDefaultsIntegrationTest extends AbstractPostgresIntegrationTest {
    private EmployeeService employeeService;
    private PayrollRepository payrollRepository;

    @BeforeEach
    void wireService() {
        payrollRepository = new PayrollRepository(jdbc);
        employeeService = new EmployeeService(
            new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc), new EmployeeCodeGenerator(jdbc)),
            mock(ProfileRequestRepository.class),
            mock(AuditService.class),
            mock(EmployeeAuthRepository.class),
            mock(TemporaryPasswordGenerator.class),
            org.mockito.Mockito.mock(org.springframework.security.crypto.password.PasswordEncoder.class),
            payrollRepository,
            new AttendanceDailyService(
                new AttendanceDailyRepository(jdbc),
                new AttendanceDailyCalculator(),
                new CompanyWideWorkScheduleResolver(new AppProperties()),
                new DbHolidayCalendar(jdbc)));
    }

    @Test
    void theCardNumberIsSavedOnEditKeptWhenOmittedRefusedWhenTakenAndPullsInItsWaitingScans() {
        long id = employeeService.create(req("บัตร ตัวอย่าง", "SALES", "card@example.invalid", BigDecimal.ONE), hr()).id();
        long other = employeeService.create(req("คนที่สอง ตัวอย่าง", "SALES", "other@example.invalid", BigDecimal.ONE), hr()).id();
        scan("00012345", "2026-07-06T08:05:00+07:00");
        scan("00012345", "2026-07-07T08:05:00+07:00");
        // HR has already corrected the second day by hand.
        jdbc.update("""
            INSERT INTO hr.attendance_daily (employee_id, work_date, site_code, punch_count, is_absent, is_manual_override)
            VALUES (:id, DATE '2026-07-07', 'SHOWROOM', 0, FALSE, TRUE)
            """, Map.of("id", id));

        employeeService.update(id, badge("00012345"), hr());

        assertThat(jdbc.queryForList(
                "SELECT punch_count FROM hr.attendance_daily WHERE employee_id = :id ORDER BY work_date",
                Map.of("id", id), Integer.class))
            .containsExactly(1, 0);
        assertThat(employeeService.update(id, badge(null), hr()).badge()).isEqualTo("00012345");
        assertThatThrownBy(() -> employeeService.update(other, badge("00012345"), hr()))
            .isInstanceOf(ApiException.class)
            .hasMessageContaining("บัตร ตัวอย่าง");
        assertThat(employeeService.update(id, badge("  "), hr()).badge()).isNull();
        assertThat(employeeService.update(other, badge("00012345"), hr()).badge()).isEqualTo("00012345");
        // The scans stay with the person who held the card when they were made.
        assertThat(jdbc.queryForList(
                "SELECT DISTINCT employee_id FROM hr.attendance_punch WHERE badge_code = '00012345'", Map.of(), Long.class))
            .containsExactly(id);
    }

    private void scan(String badge, String at) {
        OffsetDateTime time = OffsetDateTime.parse(at);
        jdbc.update("""
            INSERT INTO hr.attendance_punch (site_code, badge_code, punch_time, work_date)
            VALUES ('SHOWROOM', :badge, :at, :workDate)
            """, Map.of("badge", badge, "at", time, "workDate", time.toLocalDate()));
    }

    private UpsertEmployeeRequest badge(String badge) {
        return new UpsertEmployeeRequest(
            null, badge, null, null, null, null, null, null, null, null,
            null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null);
    }

    @Test
    void creatingAnEmployeeSeedsADefaultTaxTreatmentForEveryClassificationEligibleComponent() {
        EmployeeDto created = employeeService.create(req("อาทิตยา ใหม่เอี่ยม", "SALES", "aataya@glr.co.th", new BigDecimal("28000")), hr());

        int taxYear = LocalDate.now(java.time.ZoneId.of("Asia/Bangkok")).getYear();
        Map<PayrollComponent, PayrollTaxTreatment> treatments =
            payrollRepository.findComponentTaxTreatmentsByEmployee(taxYear).get(created.id());

        assertThat(treatments)
            .withFailMessage("EmployeeService#create must seed a default tax-treatment row for every "
                + "classification-eligible component, exactly like it already does for SSO inclusion -- "
                + "otherwise a brand-new employee hits the classification 409 on their first non-zero, "
                + "non-salary payroll component")
            .isNotNull();

        // Handoff-explicit defaults (spec's own table): bonus/one-off -> EXTRA_KNOWN_FREQUENCY.
        assertThat(treatments.get(PayrollComponent.BONUS_PAY)).isEqualTo(PayrollTaxTreatment.EXTRA_KNOWN_FREQUENCY);
        assertThat(treatments.get(PayrollComponent.OTHER_ONE_OFF_PAY)).isEqualTo(PayrollTaxTreatment.EXTRA_KNOWN_FREQUENCY);
        // Handoff-explicit defaults: OT / irregular commission -> EXTRA_CUMULATIVE_ACTUAL.
        assertThat(treatments.get(PayrollComponent.OVERTIME_PAY)).isEqualTo(PayrollTaxTreatment.EXTRA_CUMULATIVE_ACTUAL);
        assertThat(treatments.get(PayrollComponent.COMMISSION_PAY)).isEqualTo(PayrollTaxTreatment.EXTRA_CUMULATIVE_ACTUAL);
        // No V98 evidence exists for a brand-new employee -- the safe unknown-recurrence default.
        assertThat(treatments.get(PayrollComponent.SPECIAL_PAY_1)).isEqualTo(PayrollTaxTreatment.EXTRA_CUMULATIVE_ACTUAL);
        // Correction (owner, 2026-07-29, caught in review before merge): DIRECTOR_REMUNERATION is RESOLVED, not
        // defaulted -- "director remuneration is every month but the pay may change once in a while" (owner).
        assertThat(treatments.get(PayrollComponent.DIRECTOR_REMUNERATION)).isEqualTo(PayrollTaxTreatment.REGULAR_REPROJECT);

        // SALARY and NON_TAXABLE_INCOME are deliberately never seeded -- SALARY needs no row (locked in Java without
        // one) and NON_TAXABLE_INCOME is out of scope for tax treatment entirely.
        assertThat(treatments).doesNotContainKey(PayrollComponent.SALARY);
        assertThat(treatments).doesNotContainKey(PayrollComponent.NON_TAXABLE_INCOME);
    }

    private UpsertEmployeeRequest req(String nameTh, String divisionCode, String email, BigDecimal salary) {
        return new UpsertEmployeeRequest(
            null, null, nameTh, null, null, null, null, null, null, null,
            email, null, divisionCode, divisionCode + " Division", "แผนกทดสอบ",
            null, null, null, "ACT", salary, BigDecimal.ZERO, null, null, null, null, null, null);
    }

    private UserPrincipal hr() {
        return new UserPrincipal(1L, "hr@glr.co.th", "HR", "hr", 1L, true, LocalDate.now(), false, null, false);
    }
}
