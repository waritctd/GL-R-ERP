package th.co.glr.hr.leave;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.temporal.TemporalAdjusters;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import th.co.glr.hr.attachment.FileStorageService;
import th.co.glr.hr.attendance.schedule.CompanyWideWorkScheduleResolver;
import th.co.glr.hr.attendance.schedule.DbHolidayCalendar;
import th.co.glr.hr.attendance.schedule.HolidayCalendar;
import th.co.glr.hr.attendance.schedule.HolidayRepository;
import th.co.glr.hr.attendance.schedule.TieredWorkScheduleResolver;
import th.co.glr.hr.attendance.schedule.WorkScheduleAssignmentRepository;
import th.co.glr.hr.attendance.schedule.WorkScheduleResolver;
import th.co.glr.hr.attendance.daily.AttendanceDailyCalculator;
import th.co.glr.hr.attendance.daily.AttendanceDailyDto;
import th.co.glr.hr.attendance.daily.AttendanceDailyFilter;
import th.co.glr.hr.attendance.daily.AttendanceDailyRepository;
import th.co.glr.hr.attendance.daily.AttendanceDailyService;
import th.co.glr.hr.attendance.daily.AttendanceDayStatus;
import th.co.glr.hr.audit.AuditService;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.config.AppProperties;
import th.co.glr.hr.employee.EmployeeRepository;
import th.co.glr.hr.employee.ManagerApproverRepository;
import th.co.glr.hr.notification.CeoApproverRepository;
import th.co.glr.hr.notification.NotificationService;
import th.co.glr.hr.overtime.OvertimeRepository;
import th.co.glr.hr.overtime.OvertimeService;
import th.co.glr.hr.overtime.SubmitOvertimeRequest;
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;

/**
 * Feedback #92: Saturday 5 Dec 2026 is the public holiday and Monday 7 Dec its substitute. Six-day staff are off
 * on the 5th and work the 7th; five-day staff get the 7th. Every case checks both groups.
 */
class HolidayByWorkWeekIntegrationTest extends AbstractPostgresIntegrationTest {
    private static final ZoneId BANGKOK = ZoneId.of("Asia/Bangkok");
    private static final LocalDate FRI = LocalDate.of(2026, 12, 4);
    private static final LocalDate SAT = LocalDate.of(2026, 12, 5);
    private static final LocalDate MON = LocalDate.of(2026, 12, 7);

    private LeaveRepository leaveRepository;
    private LeaveService leaveService;
    private LeaveCalendarContextService calendarContext;
    private OvertimeService overtimeService;
    private AttendanceDailyService attendance;
    private long six;
    private long five;
    private long hr;

    @BeforeEach
    void wire() {
        AppProperties properties = new AppProperties();
        WorkScheduleResolver resolver = new TieredWorkScheduleResolver(
            new WorkScheduleAssignmentRepository(jdbc, properties),
            new CompanyWideWorkScheduleResolver(properties), properties);
        HolidayCalendar calendar = new DbHolidayCalendar(jdbc);
        leaveRepository = new LeaveRepository(jdbc, resolver, calendar);
        leaveService = new LeaveService(leaveRepository, mock(LeaveAttachmentRepository.class),
            mock(FileStorageService.class), mock(AuditService.class), mock(NotificationService.class),
            mock(EmployeeRepository.class), Clock.fixed(Instant.parse("2026-12-03T02:00:00Z"), BANGKOK));
        calendarContext = new LeaveCalendarContextService(leaveRepository, new HolidayRepository(jdbc));
        overtimeService = new OvertimeService(new OvertimeRepository(jdbc), new ManagerApproverRepository(jdbc),
            mock(AuditService.class), mock(NotificationService.class), properties,
            mock(AttendanceDailyService.class), calendar, resolver, new CeoApproverRepository(jdbc));
        attendance = new AttendanceDailyService(
            new AttendanceDailyRepository(jdbc), new AttendanceDailyCalculator(), resolver, calendar);

        hr = insertEmployee("HR-REVIEWER", null);
        six = insertEmployee("SIX", insertDepartmentOnSchedule("SIX-D", "OPS_6D"));
        five = insertEmployee("FIVE", insertDepartmentOnSchedule("FIVE-D", "OFFICE_5D"));
        insertHoliday(SAT, "วันพ่อแห่งชาติ", "SIX_DAY");
        insertHoliday(MON, "ชดเชยวันพ่อแห่งชาติ", "FIVE_DAY");
    }

    // --- leave --------------------------------------------------------------

    @Test
    void sixDayStaffCanTakeLeaveOnTheSubstituteMonday() {
        assertThat(submitLeave(six, MON, MON).totalDays()).isEqualByComparingTo("1.00");
    }

    @Test
    void fiveDayStaffStillCannotTakeLeaveOnTheSubstituteMonday() {
        assertThatThrownBy(() -> submitLeave(five, MON, MON))
            .isInstanceOf(ApiException.class).hasMessageContaining("วันทำงานอย่างน้อย");
    }

    @Test
    void sixDayStaffCannotTakeLeaveOnTheSaturdayHoliday() {
        assertThatThrownBy(() -> submitLeave(six, SAT, SAT))
            .isInstanceOf(ApiException.class).hasMessageContaining("วันทำงานอย่างน้อย");
    }

    @Test
    void unpaidLeaveReachingPayrollCountsEachGroupsOwnWorkingDays() {
        for (long employee : new long[] {six, five}) {
            leaveService.approve(submitLeave(employee, FRI, MON).id(), new ReviewLeaveRequest("ok"), hrUser());
        }

        Map<Long, BigDecimal> unpaid = leaveRepository.findUnpaidLeaveDaysByEmployeeForMonth(
            LocalDate.of(2026, 12, 1));

        assertThat(unpaid)
            .as("six-day: Fri + Mon; five-day: Fri only")
            .containsEntry(six, new BigDecimal("2.00"))
            .containsEntry(five, new BigDecimal("1.00"));
    }

    @Test
    void calendarContextShowsOnlyTheCallersOwnHoliday() {
        LeaveCalendarContextDto sixView = calendarContext.get(six, FRI, MON);
        LeaveCalendarContextDto fiveView = calendarContext.get(five, FRI, MON);

        assertThat(sixView.holidays()).extracting("holidayDate").containsExactly(SAT);
        assertThat(sixView.nonWorkingDates()).contains(SAT).doesNotContain(MON);
        assertThat(fiveView.holidays()).extracting("holidayDate").containsExactly(MON);
        assertThat(fiveView.nonWorkingDates()).contains(SAT, MON);
    }

    // --- attendance ---------------------------------------------------------

    @Test
    void dayViewMarksTheHolidayForTheRightGroup() {
        insertPunch(SAT.minusDays(1), 8, six, "SIX");
        insertPunch(SAT.minusDays(1), 8, five, "FIVE");
        attendance.recalculateRange(FRI, FRI, null);

        assertThat(statusOn(six, MON)).isEqualTo(AttendanceDayStatus.NO_RECORD);
        assertThat(statusOn(six, SAT)).isEqualTo(AttendanceDayStatus.HOLIDAY);
        assertThat(statusOn(five, MON)).isEqualTo(AttendanceDayStatus.HOLIDAY);
        assertThat(statusOn(five, SAT)).isEqualTo(AttendanceDayStatus.NON_WORKDAY);
    }

    @Test
    void bothRecalculationPathsStoreLatenessOnlyForTheGroupThatWorksThatDay() {
        long sixPunch = insertPunch(MON, 10, six, "SIX");
        long fivePunch = insertPunch(MON, 10, five, "FIVE");

        attendance.recalculateRange(MON, MON, null);
        assertThat(storedLateMinutes(six)).isPositive();
        assertThat(storedLateMinutes(five)).isZero();

        jdbc.update("DELETE FROM hr.attendance_daily", Map.of());
        attendance.recalculateForPunches(List.of(sixPunch, fivePunch));
        assertThat(storedLateMinutes(six)).isPositive();
        assertThat(storedLateMinutes(five)).isZero();
    }

    // --- overtime -----------------------------------------------------------

    /** Dates are relative to today because OvertimeService reads the real clock. */
    @Test
    void overtimeDayTypeFollowsEachGroupsHoliday() {
        LocalDate saturday = LocalDate.now(BANGKOK).plusDays(7).with(TemporalAdjusters.nextOrSame(DayOfWeek.SATURDAY));
        LocalDate monday = saturday.plusDays(2);
        jdbc.update("DELETE FROM hr.holiday WHERE holiday_date IN (:s, :m)", Map.of("s", saturday, "m", monday));
        insertHoliday(saturday, "ทดสอบเสาร์", "SIX_DAY");
        insertHoliday(monday, "ทดสอบชดเชย", "FIVE_DAY");

        assertThat(submitOvertime(six, monday)).isEqualTo("WORKDAY");
        assertThat(submitOvertime(six, saturday)).isEqualTo("HOLIDAY");
        assertThat(submitOvertime(five, monday)).isEqualTo("HOLIDAY");
        assertThat(overtimeService.list(hrUser(), saturday, monday, null, null))
            .allSatisfy(row -> assertThat(row.suggestedDayType()).isEqualTo(row.dayType()));
    }

    // --- stored data --------------------------------------------------------

    @Test
    void bankRefreshKeepsWhoAHolidayAppliesTo() {
        // The refresh only rewrites BANK rows, as production's 7 Dec row is.
        jdbc.update("UPDATE hr.holiday SET source = 'BANK' WHERE holiday_date = :d", Map.of("d", MON));

        new HolidayRepository(jdbc).reconcileBankHolidaysForYear(
            2026, List.of(new HolidayRepository.BankHoliday(MON, "ชื่อใหม่จากธนาคาร")));

        assertThat(appliesTo(MON)).isEqualTo("FIVE_DAY");
        assertThat(appliesTo(SAT)).as("company row survives the refresh").isEqualTo("SIX_DAY");
    }

    @Test
    void firstBankLoadOf2026SplitsTheDecemberHoliday() {
        jdbc.update("DELETE FROM hr.holiday", Map.of());
        // Overlapping loads serialize only if the lock is already held when the first-load check runs.
        HolidayRepository locked = new HolidayRepository(jdbc) {
            @Override
            public boolean existsForDate(LocalDate date) {
                assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM pg_locks WHERE locktype = 'advisory' "
                    + "AND pid = pg_backend_pid()", Map.of(), Long.class)).isEqualTo(1);
                return super.existsForDate(date);
            }
        };

        transactional(locked).reconcileBankHolidaysForYear(2026, java.util.stream.Stream.of(MON, LocalDate.of(2026, 12, 10))
            .map(date -> new HolidayRepository.BankHoliday(date, "วันหยุด")).toList());

        assertThat(appliesTo(MON)).isEqualTo("FIVE_DAY");
        assertThat(appliesTo(SAT)).isEqualTo("SIX_DAY");
        assertThat(appliesTo(LocalDate.of(2026, 12, 10))).isEqualTo("ALL");
        assertThat(holidayCount()).isEqualTo(3);
    }

    @Test
    void failedSplitRollsBackTheWholeLoadSoARetryCompletesIt() {
        jdbc.update("DELETE FROM hr.holiday", Map.of());
        jdbc.getJdbcOperations().execute("ALTER TABLE hr.holiday ADD CONSTRAINT no_six CHECK (applies_to <> 'SIX_DAY')");

        assertThatThrownBy(() -> reconcile(2026, MON)).isInstanceOf(DataIntegrityViolationException.class);
        assertThat(holidayCount()).isZero();

        jdbc.getJdbcOperations().execute("ALTER TABLE hr.holiday DROP CONSTRAINT no_six");
        reconcile(2026, MON);

        assertThat(appliesTo(MON)).isEqualTo("FIVE_DAY");
        assertThat(appliesTo(SAT)).isEqualTo("SIX_DAY");
    }

    @Test
    void firstBankLoadLeavesAHandEnteredDecember7Alone() {
        jdbc.update("DELETE FROM hr.holiday", Map.of());
        insertHoliday(MON, "วันหยุดบริษัท", "ALL");
        // HR's row lands after the existence check and before the upsert.
        HolidayRepository racing = new HolidayRepository(jdbc) {
            @Override
            public boolean existsForDate(LocalDate date) {
                return false;
            }
        };

        racing.reconcileBankHolidaysForYear(2026, List.of(new HolidayRepository.BankHoliday(MON, "วันหยุด")));

        assertThat(appliesTo(MON)).isEqualTo("ALL");
        assertThat(holidayCount()).isEqualTo(1);
    }

    @Test
    void bankRefreshDoesNotBringBackARemovedSaturday() {
        jdbc.update("UPDATE hr.holiday SET source = 'BANK' WHERE holiday_date = :d", Map.of("d", MON));
        jdbc.update("DELETE FROM hr.holiday WHERE holiday_date = :d", Map.of("d", SAT));
        long before = holidayCount();

        reconcile(2026, MON);

        assertThat(appliesTo(MON)).isEqualTo("FIVE_DAY");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM hr.holiday WHERE holiday_date = :d",
            Map.of("d", SAT), Long.class)).isZero();
        assertThat(holidayCount()).isLessThanOrEqualTo(before);
    }

    @Test
    void firstBankLoadOfAnotherYearStaysCompanyWide() {
        jdbc.update("DELETE FROM hr.holiday", Map.of());
        LocalDate nextDecember = LocalDate.of(2027, 12, 7);

        reconcile(2027, nextDecember);

        assertThat(appliesTo(nextDecember)).isEqualTo("ALL");
        assertThat(holidayCount()).isEqualTo(1);
    }

    @Test
    void migrationSplitsTheDecember2026Holiday() throws IOException {
        jdbc.update("DELETE FROM hr.holiday", Map.of());
        jdbc.update("INSERT INTO hr.holiday (holiday_date, name_th, source) VALUES (:d, 'ชดเชย', 'BANK')",
            Map.of("d", MON));

        runMigration();

        assertThat(appliesTo(MON)).isEqualTo("FIVE_DAY");
        assertThat(appliesTo(SAT)).isEqualTo("SIX_DAY");
    }

    @Test
    void migrationAddsNothingWhereTheCalendarWasNeverLoaded() throws IOException {
        jdbc.update("DELETE FROM hr.holiday", Map.of());

        runMigration();

        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM hr.holiday", Map.of(), Long.class)).isZero();
    }

    // --- helpers ------------------------------------------------------------

    private void reconcile(int year, LocalDate... dates) {
        transactional(new HolidayRepository(jdbc)).reconcileBankHolidaysForYear(year, java.util.Arrays.stream(dates)
            .map(date -> new HolidayRepository.BankHoliday(date, "วันหยุด")).toList());
    }

    private long holidayCount() {
        return jdbc.queryForObject("SELECT COUNT(*) FROM hr.holiday", Map.of(), Long.class);
    }

    private void runMigration() throws IOException {
        jdbc.getJdbcOperations().execute(new ClassPathResource(
            "db/migration/V256__holiday_applies_to_work_week.sql").getContentAsString(StandardCharsets.UTF_8));
    }

    private LeaveRequestDto submitLeave(long employee, LocalDate from, LocalDate to) {
        return leaveService.submit(
            new SubmitLeaveRequest(employee, "LEAVE_WITHOUT_PAY", from, to, "ทดสอบ"), user(employee, "employee"));
    }

    private String submitOvertime(long employee, LocalDate date) {
        OffsetDateTime start = date.atTime(18, 0).atOffset(ZoneOffset.ofHours(7));
        return overtimeService.submit(
            new SubmitOvertimeRequest(employee, date, start, start.plusHours(2), null, "ทดสอบ"),
            user(employee, "employee")).dayType();
    }

    private UserPrincipal user(long employee, String role) {
        return new UserPrincipal(employee, employee + "@glr.co.th", "U", role, employee, true,
            LocalDate.now(), false, null, false);
    }

    private UserPrincipal hrUser() {
        return user(hr, "hr");
    }

    private AttendanceDayStatus statusOn(long employee, LocalDate date) {
        return attendance.list(new AttendanceDailyFilter(employee, null, date, date)).stream()
            .map(AttendanceDailyDto::status).findFirst().orElseThrow();
    }

    private int storedLateMinutes(long employee) {
        return jdbc.queryForObject(
            "SELECT late_minutes FROM hr.attendance_daily WHERE employee_id = :e AND work_date = :d",
            Map.of("e", employee, "d", MON), Integer.class);
    }

    private String appliesTo(LocalDate date) {
        return jdbc.queryForObject("SELECT applies_to FROM hr.holiday WHERE holiday_date = :d",
            Map.of("d", date), String.class);
    }

    private void insertHoliday(LocalDate date, String name, String appliesTo) {
        jdbc.update("""
            INSERT INTO hr.holiday (holiday_date, name_th, source, applies_to)
            VALUES (:d, :n, 'COMPANY', :a)
            """, Map.of("d", date, "n", name, "a", appliesTo));
    }

    private long insertPunch(LocalDate date, int hour, long employee, String badge) {
        return jdbc.queryForObject("""
            INSERT INTO hr.attendance_punch (site_code, badge_code, punch_time, work_date, employee_id)
            VALUES ('SHOWROOM', :badge, :at, :date, :employee)
            RETURNING punch_id
            """, new MapSqlParameterSource()
                .addValue("badge", badge)
                .addValue("at", date.atTime(hour, 0).atOffset(ZoneOffset.ofHours(7)))
                .addValue("date", date)
                .addValue("employee", employee), Long.class);
    }

    private long insertDepartmentOnSchedule(String code, String scheduleCode) {
        long department = jdbc.queryForObject("""
            INSERT INTO hr.department (source_code, name_th, is_active)
            VALUES (:code, :code, TRUE) RETURNING department_id
            """, Map.of("code", code), Long.class);
        jdbc.update("""
            INSERT INTO hr.work_schedule_assignment (scope_type, scope_id, work_schedule_id, effective_from)
            SELECT 'DEPARTMENT', :department, work_schedule_id, DATE '2024-10-01'
              FROM hr.work_schedule WHERE code = :code
            """, Map.of("department", department, "code", scheduleCode));
        return department;
    }

    private long insertEmployee(String code, Long department) {
        return jdbc.queryForObject("""
            INSERT INTO hr.employee (employee_code, first_name_th, last_name_th, department_id, current_salary,
                                     is_active, hire_date)
            VALUES (:code, :code, 'ทดสอบ', :department, 30000, TRUE, DATE '2015-01-01')
            RETURNING employee_id
            """, new MapSqlParameterSource().addValue("code", code).addValue("department", department), Long.class);
    }
}
