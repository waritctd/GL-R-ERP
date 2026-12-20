package th.co.glr.hr.salarydocument;

import java.time.LocalDate;
import java.time.YearMonth;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.RowCallbackHandler;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import th.co.glr.hr.notification.CeoApproverRule;
import th.co.glr.hr.salarydocument.SalaryDocumentDtos.CertificateRow;
import th.co.glr.hr.salarydocument.SalaryDocumentDtos.NoticeSubject;
import th.co.glr.hr.salarydocument.SalaryDocumentDtos.PaidMonth;

/** "Paid" means the payroll period is PROCESSED, or HISTORICAL (paid outside the ERP, loaded for its documents).
 * Read only. */
@Repository
public class SalaryDocumentRepository {
    /** The HR division rule of the HR bell (NotificationRepository), with aliases d and p. */
    private static final String IS_HR = """
        (LOWER(TRIM(COALESCE(NULLIF(TRIM(d.source_code), ''), split_part(COALESCE(d.name_th, ''), '-', 1)))) = 'hr'
         AND regexp_replace(COALESCE(p.name_th, ''), '\\s+', '', 'g') NOT LIKE '%กรรมการ%')
        """;

    private final NamedParameterJdbcTemplate jdbc;

    public SalaryDocumentRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public List<PaidMonth> findPaidMonths(long employeeId) {
        return jdbc.query("""
            SELECT pp.period_id, pp.payroll_month
              FROM hr.payroll_line pl
              JOIN hr.payroll_period pp ON pp.period_id = pl.period_id
             WHERE pl.employee_id = :employeeId AND pp.status IN ('PROCESSED', 'HISTORICAL')
             ORDER BY pp.payroll_month DESC
            """, Map.of("employeeId", employeeId),
            (rs, i) -> new PaidMonth(rs.getLong("period_id"),
                YearMonth.from(rs.getObject("payroll_month", LocalDate.class)).toString()));
    }

    Optional<CertificateRow> findCertificateRow(long employeeId, long periodId) {
        return jdbc.query("""
            SELECT e.is_active, t.name_th AS title_th, t.name_en AS title_en,
                   e.first_name_th, e.last_name_th, e.first_name_en, e.last_name_en,
                   p.name_th AS position_th, p.name_en AS position_en,
                   LOWER(TRIM(COALESCE(NULLIF(TRIM(d.source_code), ''), split_part(COALESCE(d.name_th, ''), '-', 1))))
                       AS division_code, d.name_th AS division_th,
                   pl.base_salary, pl.pay_type, pp.payroll_month, e.hire_date
              FROM hr.payroll_line pl
              JOIN hr.payroll_period pp ON pp.period_id = pl.period_id
              JOIN hr.employee e ON e.employee_id = pl.employee_id
              LEFT JOIN hr.title t ON t.title_id = e.title_id
              LEFT JOIN hr.position p ON p.position_id = e.position_id
              LEFT JOIN hr.division d ON d.division_id = e.division_id
             WHERE pl.employee_id = :employeeId AND pp.period_id = :periodId
               AND pp.status IN ('PROCESSED', 'HISTORICAL')
            """, Map.of("employeeId", employeeId, "periodId", periodId),
            (rs, i) -> new CertificateRow(
                rs.getBoolean("is_active"), rs.getString("title_th"), rs.getString("title_en"),
                rs.getString("first_name_th"), rs.getString("last_name_th"), rs.getString("first_name_en"),
                rs.getString("last_name_en"), rs.getString("position_th"), rs.getString("position_en"),
                rs.getString("division_code"), rs.getString("division_th"), rs.getBigDecimal("base_salary"), rs.getString("pay_type"),
                rs.getObject("payroll_month", LocalDate.class), rs.getObject("hire_date", LocalDate.class)))
            .stream().findFirst();
    }

    /** The newest month run in the ERP. PROCESSED only, on purpose: a HISTORICAL month is always in the past, so its
     * certificate keeps the past-month wording. */
    public LocalDate findLatestPaidMonth() {
        return jdbc.queryForObject(
            "SELECT MAX(payroll_month) FROM hr.payroll_period WHERE status = 'PROCESSED'", Map.of(), LocalDate.class);
    }

    /** Whether any paid month in the twelve ending at {@code month} carried sales commission. */
    public boolean hasRecentCommission(long employeeId, LocalDate month) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS (
              SELECT 1 FROM hr.payroll_line pl
                JOIN hr.payroll_period pp ON pp.period_id = pl.period_id
               WHERE pl.employee_id = :employeeId AND pp.status IN ('PROCESSED', 'HISTORICAL')
                 AND pl.commission_pay > 0
                 AND pp.payroll_month > :after AND pp.payroll_month <= :upTo)
            """, Map.of("employeeId", employeeId, "after", month.minusMonths(12), "upTo", month), Boolean.class));
    }

    Optional<NoticeSubject> findNoticeSubject(long employeeId, long periodId) {
        return jdbc.query("""
            SELECT e.employee_code, t.name_th AS title_th, e.first_name_th, e.last_name_th,
                   d.name_th AS division_th, pp.payroll_month
              FROM hr.employee e
              JOIN hr.payroll_period pp ON pp.period_id = :periodId
              LEFT JOIN hr.title t ON t.title_id = e.title_id
              LEFT JOIN hr.division d ON d.division_id = e.division_id
             WHERE e.employee_id = :employeeId
            """, Map.of("employeeId", employeeId, "periodId", periodId),
            (rs, i) -> new NoticeSubject(rs.getString("employee_code"), rs.getString("title_th"),
                rs.getString("first_name_th"), rs.getString("last_name_th"), rs.getString("division_th"),
                rs.getObject("payroll_month", LocalDate.class)))
            .stream().findFirst();
    }

    /** Active HR staff and the managing director, by email. The value says whether the address is HR's, who
     * alone can open the employee page. */
    public Map<String, Boolean> findNoticeRecipients() {
        Map<String, Boolean> recipients = new LinkedHashMap<>();
        RowCallbackHandler collect = rs -> recipients.put(rs.getString("email"), rs.getBoolean("is_hr"));
        jdbc.query("""
            SELECT BTRIM(e.email) AS email, %1$s AS is_hr
              FROM hr.employee e
              LEFT JOIN hr.division d ON d.division_id = e.division_id
              LEFT JOIN hr.position p ON p.position_id = e.position_id
             WHERE e.is_active = TRUE AND NULLIF(BTRIM(e.email), '') IS NOT NULL
               AND (%1$s OR %2$s)
             ORDER BY e.employee_id
            """.formatted(IS_HR, CeoApproverRule.SQL_PREDICATE), collect);
        return recipients;
    }
}
