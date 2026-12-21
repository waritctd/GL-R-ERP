package th.co.glr.hr.attendance.schedule;

import java.time.LocalDate;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.core.namedparam.SqlParameterSource;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/** Writes hr.holiday (V115) on behalf of BotHolidayFetchService (bank reconcile) and HolidayAdminService
 * (manual HR/CEO CRUD). DbHolidayCalendar stays read-only on purpose — this class is the one place that ever
 * mutates hr.holiday. */
@Repository
public class HolidayRepository {

    private final NamedParameterJdbcTemplate jdbc;

    // 5 Dec 2026 is a Saturday: staff who work Saturdays are off that day, everyone else gets the substitute
    // Monday. V256 applies this to a calendar already loaded; the reconcile applies it to one loaded afterwards.
    private static final LocalDate SATURDAY_HOLIDAY_2026 = LocalDate.of(2026, 12, 5);
    private static final LocalDate SUBSTITUTE_HOLIDAY_2026 = LocalDate.of(2026, 12, 7);

    public HolidayRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** One {@code hr.holiday} row, for the manual admin CRUD surface. */
    public record HolidayRow(LocalDate holidayDate, String nameTh, String source) {}

    /** All holidays between {@code from} and {@code to} (inclusive both ends), for the admin list view. */
    public List<HolidayRow> listBetween(LocalDate from, LocalDate to) {
        return jdbc.query("""
            SELECT holiday_date, name_th, source
              FROM hr.holiday
             WHERE holiday_date BETWEEN :from AND :to
             ORDER BY holiday_date
            """,
            new MapSqlParameterSource().addValue("from", from).addValue("to", to),
            (rs, rowNum) -> new HolidayRow(
                rs.getObject("holiday_date", LocalDate.class), rs.getString("name_th"), rs.getString("source")));
    }

    public Optional<HolidayRow> findByDate(LocalDate date) {
        List<HolidayRow> rows = jdbc.query(
            "SELECT holiday_date, name_th, source FROM hr.holiday WHERE holiday_date = :date",
            new MapSqlParameterSource("date", date),
            (rs, rowNum) -> new HolidayRow(
                rs.getObject("holiday_date", LocalDate.class), rs.getString("name_th"), rs.getString("source")));
        return rows.stream().findFirst();
    }

    public boolean existsForDate(LocalDate date) {
        Boolean exists = jdbc.queryForObject(
            "SELECT EXISTS(SELECT 1 FROM hr.holiday WHERE holiday_date = :date)",
            new MapSqlParameterSource("date", date), Boolean.class);
        return Boolean.TRUE.equals(exists);
    }

    /** Inserts a new, HR/CEO-authored holiday. Callers must check #existsForDate first (the PK would reject a
     * duplicate anyway, but a caller-facing 409/400 with a Thai message is what HolidayAdminService wants, not a
     * raw constraint violation). */
    public void createManual(LocalDate date, String nameTh) {
        jdbc.update("""
            INSERT INTO hr.holiday (holiday_date, name_th, source)
            VALUES (:date, :name, 'COMPANY')
            """,
            new MapSqlParameterSource().addValue("date", date).addValue("name", nameTh));
    }

    /** Updates an existing row's name and forces source = 'COMPANY' regardless of what it was before — once HR
     * edits a row by hand (even one BOT originally created), it is HR's row from then on and must stay immune to
     * the next bank reconcile, exactly like a fresh manual create. */
    public boolean updateManual(LocalDate date, String nameTh) {
        int updated = jdbc.update("""
            UPDATE hr.holiday
               SET name_th = :name,
                   source  = 'COMPANY'
             WHERE holiday_date = :date
            """,
            new MapSqlParameterSource().addValue("date", date).addValue("name", nameTh));
        return updated > 0;
    }

    /** The dates in the range whose holiday applies to {@code audience} only (V256). */
    public Set<LocalDate> datesLimitedTo(HolidayAudience audience, LocalDate from, LocalDate to) {
        return new LinkedHashSet<>(jdbc.query("""
            SELECT holiday_date FROM hr.holiday
             WHERE holiday_date BETWEEN :from AND :to AND applies_to = :audience
            """,
            new MapSqlParameterSource()
                .addValue("from", from)
                .addValue("to", to)
                .addValue("audience", audience.name()),
            (rs, rowNum) -> rs.getObject("holiday_date", LocalDate.class)));
    }

    /** Returns {@code false} if no row existed for {@code date} (caller turns that into 404). */
    public boolean delete(LocalDate date) {
        int deleted = jdbc.update(
            "DELETE FROM hr.holiday WHERE holiday_date = :date",
            new MapSqlParameterSource("date", date));
        return deleted > 0;
    }

    /** Upserts holidays as source = 'BANK' rows and deletes any existing source = 'BANK' row for year that holidays
     * no longer contains. Deliberately refuses to reconcile when holidays is empty, rather than trusting the
     * caller to have already checked.
     *
     * <p>Transactional here, not on BotHolidayFetchService: its call into processResponse is a self-invocation, which
     * no proxy sees. A half-done first load would never be split, because the retry finds 7 December present. */
    @Transactional
    public void reconcileBankHolidaysForYear(int year, List<BankHoliday> holidays) {
        if (holidays == null || holidays.isEmpty()) {
            return;
        }

        // Held to commit, so an overlapping load (scheduled and manual) checks only after this one's rows are visible.
        jdbc.queryForObject("SELECT 1 FROM (SELECT pg_advisory_xact_lock(hashtext('hr.holiday_bank_reconcile'))) l",
            new MapSqlParameterSource(), Integer.class);

        // Only the first load of the substitute splits it, so a later refresh leaves the rows as they are.
        boolean splitDecember2026 = holidays.stream().anyMatch(h -> SUBSTITUTE_HOLIDAY_2026.equals(h.date()))
            && !existsForDate(SUBSTITUTE_HOLIDAY_2026);

        SqlParameterSource[] upsertParams = holidays.stream()
            .map(h -> new MapSqlParameterSource()
                .addValue("date", h.date())
                .addValue("name", h.nameTh()))
            .toArray(SqlParameterSource[]::new);
        jdbc.batchUpdate("""
            INSERT INTO hr.holiday (holiday_date, name_th, source)
            VALUES (:date, :name, 'BANK')
            ON CONFLICT (holiday_date) DO UPDATE
               SET name_th = EXCLUDED.name_th,
                   source  = 'BANK'
             WHERE hr.holiday.source = 'BANK'
            """, upsertParams);

        Set<LocalDate> fetchedDates = new LinkedHashSet<>();
        holidays.forEach(h -> fetchedDates.add(h.date()));
        jdbc.update("""
            DELETE FROM hr.holiday
             WHERE source = 'BANK'
               AND EXTRACT(YEAR FROM holiday_date) = :year
               AND holiday_date NOT IN (:fetchedDates)
            """,
            new MapSqlParameterSource()
                .addValue("year", year)
                .addValue("fetchedDates", fetchedDates));

        if (splitDecember2026) {
            splitDecember2026Holiday();
        }
    }

    private void splitDecember2026Holiday() {
        // A 7 December that HR entered by hand stays theirs, for everyone, with no Saturday added.
        int claimed = jdbc.update(
            "UPDATE hr.holiday SET applies_to = 'FIVE_DAY' WHERE holiday_date = :date AND source = 'BANK'",
            new MapSqlParameterSource("date", SUBSTITUTE_HOLIDAY_2026));
        if (claimed == 0) {
            return;
        }
        jdbc.update("""
            INSERT INTO hr.holiday (holiday_date, name_th, source, applies_to)
            VALUES (:date, 'วันพ่อแห่งชาติ (พนักงานทำงานจันทร์-เสาร์)', 'COMPANY', 'SIX_DAY')
            ON CONFLICT (holiday_date) DO NOTHING
            """, new MapSqlParameterSource("date", SATURDAY_HOLIDAY_2026));
    }

    /** One day off, as published by the Bank of Thailand for a given calendar year. */
    public record BankHoliday(LocalDate date, String nameTh) {}
}
