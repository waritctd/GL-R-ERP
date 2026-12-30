package th.co.glr.hr.dashboard;

import java.time.LocalDate;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import th.co.glr.hr.dashboard.CeoDashboardDto.Bucket;
import th.co.glr.hr.deliveryrequest.DeliveryRequestRepository;
import th.co.glr.hr.salesanalytics.SalesErpRepository;
import th.co.glr.hr.salesboard.CashRepository;
import th.co.glr.hr.ticket.DealStage;
import th.co.glr.hr.ticket.TicketRepository;

/** The queries only ภาพรวมผู้บริหาร needs (spec 0039). Money rules are borrowed from their owners, never restated. */
@Repository
public class CeoDashboardRepository {
    public record Deliveries(long planned, long done) {}

    public record InvoiceQueue(long waiting, Integer oldestDays) {}

    private final NamedParameterJdbcTemplate jdbc;
    private final LocalDate moneyFrom;

    @Autowired
    public CeoDashboardRepository(NamedParameterJdbcTemplate jdbc, CashRepository cash) {
        this.jdbc = jdbc;
        this.moneyFrom = cash.moneyFrom();
    }

    /** งาน and money still to come of OPEN expected payments whose week starts in [from, to]; a null {@code from} is unbounded. */
    public Bucket expectedOpen(LocalDate from, LocalDate to) {
        MapSqlParameterSource p = new MapSqlParameterSource().addValue("to", to);
        String since = "";
        if (from != null) {
            p.addValue("from", from);
            since = " AND ep.expected_week >= :from";
        }
        String cutoff = CashRepository.moneyPredicate(moneyFrom, p, "t");
        return jdbc.queryForObject("""
            SELECT count(DISTINCT ep.ticket_id) AS n, COALESCE(SUM(ep.amount - ep.received_amount), 0) AS value
              FROM sales.expected_payment ep
              JOIN sales.ticket t ON t.ticket_id = ep.ticket_id
             WHERE ep.status = 'OPEN' AND t.lifecycle = 'ACTIVE' AND ep.expected_week <= :to
            """ + since + SalesErpRepository.andNotTest("ep.ticket_id") + cutoff, p, (rs, i) -> new Bucket(rs.getLong("n"), rs.getBigDecimal("value")));
    }

    /** Confirmed orders (ORDER_RECEIVED on) that still owe money and have no OPEN expected payment. */
    public Bucket owedWithoutExpectedWeek() {
        MapSqlParameterSource p = new MapSqlParameterSource().addValue("ordered",
            DealStage.ORDER.subList(DealStage.indexOf(DealStage.ORDER_RECEIVED), DealStage.ORDER.size()));
        String cutoff = CashRepository.moneyPredicate(moneyFrom, p, "t");
        return jdbc.queryForObject("SELECT count(*) AS n, COALESCE(SUM(x.owed), 0) AS value FROM (SELECT ("
            + TicketRepository.payableAmountSelect("t.ticket_id") + ") - (" + TicketRepository.paidAmountSelect("t.ticket_id") + ") AS owed"
            + " FROM sales.ticket t WHERE t.lifecycle = 'ACTIVE' AND t.status NOT IN ('closed', 'cancelled') AND t.sales_stage IN (:ordered)"
            + " AND NOT EXISTS (SELECT 1 FROM sales.expected_payment ep WHERE ep.ticket_id = t.ticket_id AND ep.status = 'OPEN')"
            + SalesErpRepository.andNotTest("t.ticket_id") + cutoff + ") x WHERE x.owed > 0", p, (rs, i) -> new Bucket(rs.getLong("n"), rs.getBigDecimal("value")));
    }

    /** Delivery rounds planned to ship in [from, to], and how many of those have a delivery recorded. */
    public Deliveries deliveries(LocalDate from, LocalDate to) {
        return jdbc.queryForObject("""
            SELECT count(*) AS planned,
                   count(*) FILTER (WHERE EXISTS (SELECT 1 FROM sales.delivery_record dr
                                                   WHERE dr.delivery_request_id = r.delivery_request_id)) AS done
              FROM sales.delivery_request r
              JOIN sales.ticket t ON t.ticket_id = r.ticket_id
             WHERE r.status IN ('FORWARDED', 'INVOICED') AND r.planned_ship_date BETWEEN :from AND :to
               AND t.lifecycle NOT IN ('CLOSED_LOST', 'CANCELLED')
            """ + SalesErpRepository.andNotTest("t.ticket_id"),
            new MapSqlParameterSource().addValue("from", from).addValue("to", to),
            (rs, i) -> new Deliveries(rs.getLong("planned"), rs.getLong("done")));
    }

    /** Rounds waiting for their tax invoice, by the issuer queue's own rule. */
    public InvoiceQueue taxInvoiceQueue(LocalDate today) {
        return jdbc.queryForObject("SELECT count(*) AS n, max(:today - (r.forwarded_at AT TIME ZONE 'Asia/Bangkok')::date) AS oldest"
            + " FROM sales.delivery_request r JOIN sales.ticket t ON t.ticket_id = r.ticket_id WHERE " + DeliveryRequestRepository.WAITING,
            new MapSqlParameterSource("today", today), (rs, i) -> new InvoiceQueue(rs.getLong("n"), (Integer) rs.getObject("oldest")));
    }

    /** Active employees with an approved leave covering the day. */
    public long onLeave(LocalDate day) {
        Long n = jdbc.queryForObject("""
            SELECT count(DISTINCT lr.employee_id)
              FROM hr.leave_request lr
              JOIN hr.employee e ON e.employee_id = lr.employee_id
             WHERE lr.status = 'APPROVED' AND e.is_active AND :day BETWEEN lr.start_date AND lr.end_date
            """, new MapSqlParameterSource("day", day), Long.class);
        return n == null ? 0 : n;
    }
}
