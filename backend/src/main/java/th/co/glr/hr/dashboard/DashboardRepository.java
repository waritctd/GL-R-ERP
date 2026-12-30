package th.co.glr.hr.dashboard;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import th.co.glr.hr.employee.ManagerApproverRepository;
import th.co.glr.hr.salesboard.CashRepository;
import th.co.glr.hr.ticket.TicketRepository;

@Repository
public class DashboardRepository {
    private final NamedParameterJdbcTemplate jdbc;
    /** {@code app.sales.money-from}: the cash-received figures follow the same cutoff as CashRepository (spec 0003 D2). */
    private final LocalDate moneyFrom;

    /** No cutoff: hand-wired tests. */
    public DashboardRepository(NamedParameterJdbcTemplate jdbc) {
        this(jdbc, (LocalDate) null);
    }

    public DashboardRepository(NamedParameterJdbcTemplate jdbc, LocalDate moneyFrom) {
        this.jdbc = jdbc;
        this.moneyFrom = moneyFrom;
    }

    @Autowired
    DashboardRepository(NamedParameterJdbcTemplate jdbc, @Value("${app.sales.money-from:}") String moneyFrom) {
        this(jdbc, CashRepository.parseMoneyFrom(moneyFrom));
    }

    public HeadcountSummaryDto headcount(DashboardQueryScope scope) {
        if (scope.isNone() || scope.isSelf()) {
            return HeadcountSummaryDto.empty(scope.label());
        }

        MapSqlParameterSource params = new MapSqlParameterSource();
        String where = " WHERE 1 = 1" + whereEmployeeScope("e", scope, params);
        HeadcountTotals totals = jdbc.queryForObject("""
            SELECT COUNT(*) FILTER (WHERE e.is_active = TRUE) AS active,
                   COUNT(*) FILTER (WHERE e.is_active = FALSE) AS inactive,
                   COUNT(*) AS total
              FROM hr.employee e
            """ + where,
            params,
            (rs, rowNum) -> new HeadcountTotals(
                rs.getLong("active"),
                rs.getLong("inactive"),
                rs.getLong("total")
            ));

        List<DivisionHeadcountDto> byDivision = jdbc.query("""
            SELECT e.division_id,
                   d.source_code AS division_code,
                   COALESCE(d.name_th, 'Unassigned') AS division_name,
                   COUNT(*) FILTER (WHERE e.is_active = TRUE) AS active,
                   COUNT(*) FILTER (WHERE e.is_active = FALSE) AS inactive,
                   COUNT(*) AS total
              FROM hr.employee e
              LEFT JOIN hr.division d ON d.division_id = e.division_id
            """ + where + """
             GROUP BY e.division_id, d.source_code, d.name_th
             ORDER BY COALESCE(d.name_th, 'Unassigned')
            """,
            params,
            (rs, rowNum) -> new DivisionHeadcountDto(
                nullableLong(rs.getObject("division_id")),
                rs.getString("division_code"),
                rs.getString("division_name"),
                rs.getLong("active"),
                rs.getLong("inactive"),
                rs.getLong("total")
            ));

        return new HeadcountSummaryDto(
            scope.label(),
            totals == null ? 0L : totals.active(),
            totals == null ? 0L : totals.inactive(),
            totals == null ? 0L : totals.total(),
            byDivision
        );
    }

    public PendingApprovalsSummaryDto pendingApprovals(
            DashboardQueryScope employeeScope,
            DashboardPendingVisibility visibility,
            DashboardQueryScope commissionScope,
            DashboardQueryScope ticketScope,
            DashboardQueryScope leaveScope) {
        long profileRequests = visibility.profileRequests()
            ? countProfileRequests(employeeScope)
            : 0;
        long overtime = visibility.overtime()
            ? countOvertime(employeeScope)
            : 0;
        // leaveScope is deliberately NOT employeeScope -- see countLeave below and DashboardService#leaveScope for why
        // leave review authority does not follow division_id.
        long leave = visibility.leave()
            ? countLeave(leaveScope)
            : 0;
        long commissions = visibility.commissions()
            ? countCommissions(commissionScope)
            : 0;
        long tickets = visibility.tickets()
            ? countPendingTickets(ticketScope)
            : 0;
        return PendingApprovalsSummaryDto.of(
            employeeScope.label(),
            profileRequests,
            overtime,
            leave,
            commissions,
            tickets
        );
    }

    public AttendanceSummaryDto attendance(DashboardQueryScope scope, LocalDate today, LocalDate monthStart) {
        if (scope.isNone()) {
            return AttendanceSummaryDto.empty(scope.label());
        }
        if (scope.isSelf()) {
            return selfAttendance(scope, today, monthStart);
        }
        return broadAttendance(scope, today, monthStart);
    }

    public TicketSummaryDto tickets(
            DashboardQueryScope scope,
            LocalDate monthStart,
            OffsetDateTime overdueBefore) {
        if (scope.isNone()) {
            return TicketSummaryDto.empty(scope.label());
        }

        MapSqlParameterSource params = new MapSqlParameterSource()
            .addValue("monthStart", monthStart)
            .addValue("overdueBefore", overdueBefore);
        String from = " FROM sales.ticket t";
        String where = whereTicketScope(scope, params);
        if (scope.isDivision()) {
            from += " JOIN hr.employee e ON e.employee_id = t.created_by";
        }

        TicketSummaryDto summary = jdbc.queryForObject("""
            WITH visible_tickets AS (
                SELECT t.*
            """ + from + where + """
            )
            SELECT COUNT(*) FILTER (WHERE status = 'draft') AS draft,
                   COUNT(*) FILTER (WHERE status = 'submitted') AS submitted,
                   COUNT(*) FILTER (WHERE status = 'in_review') AS in_review,
                   COUNT(*) FILTER (WHERE status = 'price_proposed') AS price_proposed,
                   COUNT(*) FILTER (WHERE status = 'approved') AS approved,
                   COUNT(*) FILTER (WHERE status = 'quotation_issued') AS quotation_issued,
                   COUNT(*) FILTER (WHERE status = 'document_issued') AS document_issued,
                   COUNT(*) FILTER (WHERE status = 'closed') AS closed,
                   COUNT(*) FILTER (WHERE status = 'cancelled') AS cancelled,
                   COUNT(*) AS total,
                   COUNT(*) FILTER (WHERE status NOT IN ('closed','cancelled')) AS total_open,
                   COUNT(*) FILTER (WHERE status = 'closed' AND closed_at >= :monthStart) AS closed_this_month,
                   COUNT(*) FILTER (WHERE status = 'cancelled' AND updated_at >= :monthStart) AS cancelled_this_month,
                   COUNT(*) FILTER (
                       WHERE status NOT IN ('closed','cancelled','draft')
                         AND created_at < :overdueBefore
                   ) AS overdue_over_3days,
                   COUNT(*) FILTER (WHERE lifecycle = 'ON_HOLD') AS on_hold,
                   COUNT(*) FILTER (WHERE lifecycle = 'DORMANT') AS dormant,
                   COUNT(*) FILTER (WHERE """ + TicketRepository.paymentOverduePredicate("vt.ticket_id") + """
                   ) AS payment_overdue,
                   COUNT(*) FILTER (WHERE fulfillment_status = 'PARTIALLY_DELIVERED') AS partially_delivered
              FROM visible_tickets vt
            """,
            params,
            (rs, rowNum) -> new TicketSummaryDto(
                scope.label(),
                rs.getLong("draft"),
                rs.getLong("submitted"),
                rs.getLong("in_review"),
                rs.getLong("price_proposed"),
                rs.getLong("approved"),
                rs.getLong("quotation_issued"),
                rs.getLong("document_issued"),
                rs.getLong("closed"),
                rs.getLong("cancelled"),
                rs.getLong("total"),
                rs.getLong("total_open"),
                rs.getLong("closed_this_month"),
                rs.getLong("cancelled_this_month"),
                rs.getLong("overdue_over_3days"),
                rs.getLong("on_hold"),
                rs.getLong("dormant"),
                rs.getLong("payment_overdue"),
                rs.getLong("partially_delivered")
            ));
        return summary == null ? TicketSummaryDto.empty(scope.label()) : summary;
    }

    private static final java.time.ZoneId BANGKOK = java.time.ZoneId.of("Asia/Bangkok");
    /** The Bangkok month window on receipts, shared by every "cash received this month" figure. */
    private static final String RECEIVED_IN_MONTH = "received_at >= :from AND received_at < :to";

    private static MapSqlParameterSource monthWindow(LocalDate monthStart) {
        return new MapSqlParameterSource()
            .addValue("from", monthStart.atStartOfDay(BANGKOK).toOffsetDateTime())
            .addValue("to", monthStart.plusMonths(1).atStartOfDay(BANGKOK).toOffsetDateTime());
    }

    /**
     * Cash received in the Bangkok calendar month starting {@code monthStart} ([start, next month start) on
     * {@code received_at}, signed by {@link TicketRepository#SIGNED_RECEIPT_SUM}), split by the creator of the
     * deal each receipt belongs to. The service totals the rows for the month figure. Grouped by creator id,
     * labelled with the creator's name ({@code ไม่ระบุผู้ขาย} when blank), so two reps with the same name stay separate.
     */
    public java.util.List<CashByRepDto> cashReceivedByRep(LocalDate monthStart) {
        MapSqlParameterSource p = monthWindow(monthStart);
        String cutoff = CashRepository.moneyPredicate(moneyFrom, p, "t");
        return jdbc.query(
            "SELECT COALESCE(NULLIF(TRIM(CONCAT_WS(' ', e.first_name_th, e.last_name_th)), ''), 'ไม่ระบุผู้ขาย') AS rep_name, "
                + "SUM(x.amount) AS amount "
                + "FROM (SELECT ticket_id, " + TicketRepository.SIGNED_RECEIPT_SUM + " AS amount "
                + "FROM sales.payment_receipt WHERE " + RECEIVED_IN_MONTH + " GROUP BY ticket_id) x "
                + "JOIN sales.ticket t ON t.ticket_id = x.ticket_id "
                + "LEFT JOIN hr.employee e ON e.employee_id = t.created_by "
                + "WHERE TRUE" + cutoff + " "
                + "GROUP BY t.created_by, e.first_name_th, e.last_name_th",
            p,
            (rs, n) -> new CashByRepDto(rs.getString("rep_name"), rs.getBigDecimal("amount")));
    }

    /**
     * ฝ่ายบัญชี has something to do on the deal: the SQL twin of {@code nextAccountAction} for an account
     * viewer (accountActions.js) -- overdue; a deposit or final payment to take; or CLOSED_PAID with no
     * commission recorded yet. Close-ready deals owe nothing, so they add nothing to an outstanding total.
     * {@code dashboard/money-cases.json} pins this against the JS rule.
     */
    /** The money half of {@link #ACCOUNT_HAS_TODO}: a deposit or final payment to take, or an overdue balance.
     * Also what the weekly account digest lists. Needs {@code :bypassPolicies} bound to DepositPolicy.NON_REQUIRED. */
    public static final String ACCOUNT_MONEY_TODO = "("
        + "(t.status = 'quotation_issued' AND ("
        + "t.payment_status IN ('DEPOSIT_NOTICE_ISSUED', 'AWAITING_FINAL_PAYMENT', 'DEPOSIT_PAID') "
        + "OR (t.deposit_policy IN (:bypassPolicies) AND (t.payment_status IS NULL OR t.payment_status = 'CUSTOMER_CONFIRMED')))) "
        + "OR " + TicketRepository.paymentOverduePredicate("t.ticket_id") + ")";

    private static final String ACCOUNT_HAS_TODO = "(" + ACCOUNT_MONEY_TODO
        + " OR (t.sales_stage = 'CLOSED_PAID' AND NOT " + TicketRepository.hasRecordedCommission("t.ticket_id") + "))";

    /** /finance's คงค้างรวม: outstanding on every deal in account's list scope that has an account to-do. */
    public java.math.BigDecimal financeOutstanding() {
        return jdbc.queryForObject("SELECT COALESCE(SUM(" + OWED + "), 0)" + FINANCE_DEALS, financeParams(), java.math.BigDecimal.class);
    }

    private static final String OWED = "GREATEST((" + TicketRepository.payableAmountSelect("t.ticket_id")
        + ") - (" + TicketRepository.paidAmountSelect("t.ticket_id") + "), 0)";
    private static final String FINANCE_DEALS = " FROM sales.ticket t WHERE " + TicketRepository.accountScopePredicate()
        + " AND " + ACCOUNT_HAS_TODO;

    private static MapSqlParameterSource financeParams() {
        MapSqlParameterSource params = new MapSqlParameterSource()
            .addValue("bypassPolicies", th.co.glr.hr.ticket.DepositPolicy.NON_REQUIRED);
        TicketRepository.addAccountScopeParams(params);
        return params;
    }

    /** One deal of {@link #financeOutstanding}; {@code daysOverdue} is 0 when nothing is past due. */
    public record OutstandingRow(long ticketId, String customerName, java.math.BigDecimal owed, int daysOverdue) {}

    /** The deals {@link #financeOutstanding} sums, less the test ones, each with its days past due by the one overdue rule. */
    public java.util.List<OutstandingRow> outstandingRows(LocalDate today) {
        return jdbc.query("SELECT * FROM (SELECT t.ticket_id, t.customer_name, " + OWED + " AS owed, CASE WHEN "
            + TicketRepository.paymentOverduePredicate("t.ticket_id") + " THEN GREATEST(:today - "
            + TicketRepository.paymentDueDateScalarSql("t.ticket_id") + ", 0) ELSE 0 END AS days_overdue"
            + FINANCE_DEALS + th.co.glr.hr.salesanalytics.SalesErpRepository.andNotTest("t.ticket_id") + ") x WHERE x.owed > 0",
            financeParams().addValue("today", today), (rs, n) -> new OutstandingRow(rs.getLong("ticket_id"),
                rs.getString("customer_name"), rs.getBigDecimal("owed"), rs.getInt("days_overdue")));
    }

    /** เกินกำหนดชำระ: unpaid balance of every deal the ticket list flags {@code overdue} (same predicate, no page cap). */
    public java.math.BigDecimal overdueOutstanding() {
        return jdbc.queryForObject("SELECT COALESCE(SUM(GREATEST((" + TicketRepository.payableAmountSelect("t.ticket_id")
            + ") - (" + TicketRepository.paidAmountSelect("t.ticket_id") + "), 0)), 0) FROM sales.ticket t WHERE "
            + TicketRepository.paymentOverduePredicate("t.ticket_id"), new MapSqlParameterSource(), java.math.BigDecimal.class);
    }

    /** ยอดคาดการณ์: payable of live deals that have not reached ORDER_RECEIVED. A deal with no customer-facing
     * quotation yet (none in APPROVED/ISSUED/SENT/ACCEPTED/EXPIRED — the board's value statuses) counts its
     * pipeline-import value ({@code imported_value}, V215, THB) instead, exactly as SalesBoardRepository's board
     * value falls back; with no imported value the payable expression is used unchanged. */
    public java.math.BigDecimal forecastValue() {
        MapSqlParameterSource params = new MapSqlParameterSource().addValue("beforeOrder",
            th.co.glr.hr.ticket.DealStage.ORDER.subList(0,
                th.co.glr.hr.ticket.DealStage.indexOf(th.co.glr.hr.ticket.DealStage.ORDER_RECEIVED)));
        String payable = "(" + TicketRepository.payableAmountSelect("t.ticket_id") + ")";
        // V220: with no imported value the rep's own estimate (estimated_value) is the last fallback, exactly as on the
        // board: quotation → imported_value → estimated_value.
        String stated = "COALESCE(t.imported_value, t.estimated_value)";
        String value = "CASE WHEN " + stated + " IS NOT NULL AND NOT EXISTS (SELECT 1 FROM sales.quotation vq"
            + " WHERE vq.ticket_id = t.ticket_id AND vq.doc_status IN ('APPROVED', 'ISSUED', 'SENT', 'ACCEPTED',"
            + " 'EXPIRED')) THEN " + stated + " ELSE " + payable + " END";
        return jdbc.queryForObject("SELECT COALESCE(SUM(" + value
            + "), 0) FROM sales.ticket t WHERE t.lifecycle = 'ACTIVE' AND t.sales_stage IN (:beforeOrder) "
            + "AND t.status NOT IN ('closed', 'cancelled')", params, java.math.BigDecimal.class);
    }

    public NotificationSummaryDto notifications(long employeeId) {
        NotificationSummaryDto summary = jdbc.queryForObject("""
            SELECT COUNT(*) FILTER (WHERE is_read = FALSE) AS unread,
                   COUNT(*) FILTER (WHERE is_read = TRUE) AS read,
                   COUNT(*) AS total
              FROM hr.notification
             WHERE employee_id = :employeeId
            """,
            Map.of("employeeId", employeeId),
            (rs, rowNum) -> new NotificationSummaryDto(
                rs.getLong("unread"),
                rs.getLong("read"),
                rs.getLong("total")
            ));
        return summary == null ? NotificationSummaryDto.empty() : summary;
    }

    public Optional<Long> latestPayrollPeriodId(long employeeId) {
        try {
            Long periodId = jdbc.queryForObject("""
                SELECT pp.period_id
                  FROM hr.payroll_period pp
                  JOIN hr.payroll_line pl ON pl.period_id = pp.period_id
                 WHERE pl.employee_id = :employeeId
                   AND pp.status <> 'VOID'
                 ORDER BY pp.payroll_month DESC, pp.processed_at DESC NULLS LAST, pp.period_id DESC
                 LIMIT 1
                """,
                Map.of("employeeId", employeeId),
                Long.class);
            return Optional.ofNullable(periodId);
        } catch (EmptyResultDataAccessException e) {
            return Optional.empty();
        }
    }

    private AttendanceSummaryDto broadAttendance(DashboardQueryScope scope, LocalDate today, LocalDate monthStart) {
        MapSqlParameterSource todayParams = new MapSqlParameterSource()
            .addValue("today", today);
        String todayWhere = whereAttendanceScope("e", scope, todayParams);
        AttendanceDailyTotals todayTotals = jdbc.queryForObject("""
            SELECT COUNT(DISTINCT ad.employee_id) FILTER (
                       WHERE ad.is_absent = FALSE
                         AND (ad.check_in IS NOT NULL OR ad.punch_count > 0)
                   ) AS today_present,
                   COUNT(*) FILTER (WHERE ad.late_minutes > 0) AS late_today,
                   COUNT(*) FILTER (
                       WHERE ad.check_in IS NOT NULL
                         AND ad.check_out IS NULL
                         AND ad.is_absent = FALSE
                   ) AS missing_checkout,
                   COALESCE(SUM(ad.punch_count), 0) AS punch_count_today
              FROM hr.attendance_daily ad
              JOIN hr.employee e ON e.employee_id = ad.employee_id
             WHERE ad.work_date = :today
            """ + todayWhere,
            todayParams,
            (rs, rowNum) -> new AttendanceDailyTotals(
                rs.getLong("today_present"),
                rs.getLong("late_today"),
                rs.getLong("missing_checkout"),
                rs.getLong("punch_count_today")
            ));

        long monthlyAttendanceDays = countMonthlyAttendanceDays(scope, monthStart, today);
        AttendanceDailyTotals safeTotals = todayTotals == null
            ? new AttendanceDailyTotals(0, 0, 0, 0)
            : todayTotals;
        return new AttendanceSummaryDto(
            scope.label(),
            safeTotals.todayPresent(),
            safeTotals.lateToday(),
            safeTotals.missingCheckout(),
            safeTotals.punchCountToday(),
            monthlyAttendanceDays,
            null,
            null,
            null,
            null
        );
    }

    private AttendanceSummaryDto selfAttendance(DashboardQueryScope scope, LocalDate today, LocalDate monthStart) {
        MapSqlParameterSource params = new MapSqlParameterSource()
            .addValue("employeeId", scope.employeeId())
            .addValue("today", today);
        List<AttendanceDailyRow> rows = jdbc.query("""
            SELECT check_in,
                   check_out,
                   late_minutes,
                   punch_count,
                   is_absent
              FROM hr.attendance_daily
             WHERE employee_id = :employeeId
               AND work_date = :today
            """,
            params,
            (rs, rowNum) -> new AttendanceDailyRow(
                rs.getObject("check_in", OffsetDateTime.class),
                rs.getObject("check_out", OffsetDateTime.class),
                rs.getInt("late_minutes"),
                rs.getInt("punch_count"),
                rs.getBoolean("is_absent")
            ));

        long monthlyAttendanceDays = countMonthlyAttendanceDays(scope, monthStart, today);
        AttendanceDailyRow row = rows.stream().findFirst().orElse(null);
        if (row == null) {
            return new AttendanceSummaryDto(
                scope.label(), null, null, null, null, monthlyAttendanceDays,
                "NO_RECORD", null, null, null);
        }
        String status = row.isAbsent()
            ? "ABSENT"
            : row.checkIn() != null || row.punchCount() > 0 ? "PRESENT" : "NO_RECORD";
        return new AttendanceSummaryDto(
            scope.label(),
            null,
            null,
            null,
            null,
            monthlyAttendanceDays,
            status,
            row.checkIn(),
            row.checkOut(),
            row.lateMinutes()
        );
    }

    private long countMonthlyAttendanceDays(DashboardQueryScope scope, LocalDate monthStart, LocalDate today) {
        MapSqlParameterSource params = new MapSqlParameterSource()
            .addValue("monthStart", monthStart)
            .addValue("today", today);
        String where = whereAttendanceScope("e", scope, params);
        Long count = jdbc.queryForObject("""
            SELECT COUNT(*) AS monthly_attendance_days
              FROM hr.attendance_daily ad
              JOIN hr.employee e ON e.employee_id = ad.employee_id
             WHERE ad.work_date BETWEEN :monthStart AND :today
               AND ad.is_absent = FALSE
               AND (ad.check_in IS NOT NULL OR ad.punch_count > 0)
            """ + where,
            params,
            Long.class);
        return count == null ? 0 : count;
    }

    private long countProfileRequests(DashboardQueryScope scope) {
        return countEmployeeScoped("""
            SELECT COUNT(*)
              FROM hr.profile_change_request r
              JOIN hr.employee e ON e.employee_id = r.employee_id
             WHERE r.status = 'pending'
            """, scope);
    }

    /**
     * Division scope gets one extra exclusion: an employee who reports straight to an active
     * executive has no manager stage at all (see {@code ManagerApproverRepository}'s rule 3 /
     * {@code OvertimeRepository#findRequests}, which this badge must agree with -- it links to
     * {@code /overtime}), so a division manager cannot act on their request and it must not
     * inflate the manager's badge either. The counter stays division-scoped on purpose, just
     * minus rows with no manager stage in that division.
     *
     * <p>Deliberately scoped to {@code scope.isDivision()} only -- {@code whereEmployeeScope} is
     * shared by every {@code countEmployeeScoped} caller (leave, profile requests, commissions
     * too), so the exclusion is spliced into THIS method's own SQL text rather than into that
     * shared helper, or it would incorrectly narrow those unrelated counters as well. hr/ceo's
     * {@code isAll()} scope (both share {@code employeeScope} with {@link #countProfileRequests},
     * which hr genuinely does act on -- see {@link DashboardService#pendingEmployeeScope}) is left
     * untouched on purpose, but the two roles get there for DIFFERENT reasons: ceo genuinely can
     * act on a manager-less request directly ({@code OvertimeService#ceoDirectApprove}), so
     * excluding it would undercount their real queue. hr has NO overtime-approval reach at all
     * ({@code OvertimeService} has no hr bypass -- see {@code canReviewOvertime}'s mirror in
     * {@code mockApi.js}); hr's overtime badge is informational, matching their
     * {@code VIEW_ALL_ROLES} read-only visibility into the full list, so this exclusion would not
     * "correct" anything for hr either way -- it is left alone because scoping it division-only
     * would be the wrong shape for a badge that was never division-scoped.
     */
    private long countOvertime(DashboardQueryScope scope) {
        String sql = """
            SELECT COUNT(*)
              FROM hr.overtime_request r
              JOIN hr.employee e ON e.employee_id = r.employee_id
             WHERE r.status = 'SUBMITTED'
            """;
        if (scope.isDivision()) {
            sql += " AND NOT " + ManagerApproverRepository.reportsToExecutiveSql("e");
        }
        return countEmployeeScoped(sql, scope);
    }

    /**
     * Deliberately scoped by "own row OR an ACTIVE direct report's" (an
     * {@code OWN_OR_DIRECT_REPORTS} scope, keyed off {@code reports_to_employee_id}), NOT
     * {@code division_id} -- unlike {@link #countOvertime}, which is genuinely division-scoped
     * because overtime really does route ฝ่าย manager -> CEO. A division can hold far more members
     * than a manager's direct reports, so scoping this counter by division overcounts what
     * {@code /leave} would actually let that manager act on. Do not "consolidate" this back onto
     * {@code employeeScope}/division scoping; that would reintroduce the overcount.
     *
     * <p>The scope is intentionally NOT gated behind {@code isDivisionManager} (a position-title
     * match) either -- see {@link DashboardService#leaveScope}'s Javadoc for why that gate was
     * removed rather than repaired, why the {@code is_active} guard is required, and why this
     * predicate deliberately includes the caller's OWN requests even though
     * {@code LeaveRepository#countReviewableSubmitted} -- the reviewer-eligibility count, a
     * different question -- deliberately excludes them. See {@link DashboardService#leaveScope}
     * for why ceo still lands in the {@code all()} branch -- that branch is
     * {@code DashboardService}'s OWN {@code HR_APPROVAL_ROLES} constant (still {@code {"hr"}}
     * only) needing an explicit extra ceo disjunct alongside it, a decision independent of
     * {@code LeaveService#canReviewAll}, which this class does not read from.
     */
    private long countLeave(DashboardQueryScope scope) {
        return countEmployeeScoped("""
            SELECT COUNT(*)
              FROM hr.leave_request r
              JOIN hr.employee e ON e.employee_id = r.employee_id
             WHERE r.status = 'SUBMITTED'
            """, scope);
    }

    private long countCommissions(DashboardQueryScope scope) {
        return countEmployeeScoped("""
            SELECT COUNT(*)
              FROM sales.commission_record r
              JOIN hr.employee e ON e.employee_id = r.sales_rep_id
             WHERE r.status IN ('SUBMITTED', 'MANAGER_APPROVED')
            """, scope);
    }

    private long countEmployeeScoped(String sql, DashboardQueryScope scope) {
        if (scope.isNone()) {
            return 0;
        }
        MapSqlParameterSource params = new MapSqlParameterSource();
        Long count = jdbc.queryForObject(sql + whereEmployeeScope("e", scope, params), params, Long.class);
        return count == null ? 0 : count;
    }

    private long countPendingTickets(DashboardQueryScope scope) {
        if (scope.isNone()) {
            return 0;
        }
        MapSqlParameterSource params = new MapSqlParameterSource();
        String from = " FROM sales.ticket t";
        String where = whereTicketScope(scope, params);
        if (scope.isDivision()) {
            from += " JOIN hr.employee e ON e.employee_id = t.created_by";
        }
        Long count = jdbc.queryForObject("""
            SELECT COUNT(*)
            """ + from + where + """
              AND t.status IN ('submitted', 'in_review', 'price_proposed')
            """, params, Long.class);
        return count == null ? 0 : count;
    }

    private String whereEmployeeScope(String employeeAlias, DashboardQueryScope scope, MapSqlParameterSource params) {
        if (scope.isAll()) {
            return "";
        }
        if (scope.isDivision()) {
            params.addValue("divisionId", scope.divisionId());
            return " AND " + employeeAlias + ".division_id = :divisionId";
        }
        if (scope.isOwnOrDirectReports()) {
            // Own row OR an ACTIVE direct report -- mirrors the /leave LIST predicate (LeaveRepository's `lr.employee_id =
            // :me OR e.reports_to_employee_id = :me`) plus the is_active guard countReviewableSubmitted also requires.
            params.addValue("callerId", scope.employeeId());
            return " AND (" + employeeAlias + ".employee_id = :callerId OR ("
                + employeeAlias + ".reports_to_employee_id = :callerId AND "
                + employeeAlias + ".is_active = TRUE))";
        }
        if (scope.isSelf()) {
            params.addValue("employeeId", scope.employeeId());
            return " AND " + employeeAlias + ".employee_id = :employeeId";
        }
        return " AND 1 = 0";
    }

    private String whereAttendanceScope(String employeeAlias, DashboardQueryScope scope, MapSqlParameterSource params) {
        return whereEmployeeScope(employeeAlias, scope, params);
    }

    private String whereTicketScope(DashboardQueryScope scope, MapSqlParameterSource params) {
        if (scope.isAll()) {
            return " WHERE 1 = 1";
        }
        if (scope.isDivision()) {
            params.addValue("divisionId", scope.divisionId());
            return " WHERE e.division_id = :divisionId";
        }
        if (scope.isSelf()) {
            params.addValue("employeeId", scope.employeeId());
            return " WHERE t.created_by = :employeeId";
        }
        return " WHERE 1 = 0";
    }

    private Long nullableLong(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof Number number) {
            return number.longValue();
        }
        return Long.valueOf(value.toString());
    }

    private record HeadcountTotals(long active, long inactive, long total) {
    }

    private record AttendanceDailyTotals(
        long todayPresent,
        long lateToday,
        long missingCheckout,
        long punchCountToday
    ) {
    }

    private record AttendanceDailyRow(
        OffsetDateTime checkIn,
        OffsetDateTime checkOut,
        int lateMinutes,
        int punchCount,
        boolean isAbsent
    ) {
    }
}
