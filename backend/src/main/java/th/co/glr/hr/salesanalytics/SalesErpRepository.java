package th.co.glr.hr.salesanalytics;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * The วิเคราะห์ยอดขาย figures computed LIVE from the sales tables on every request (spec 0020): read-only, no store, no job.
 * Money is the ex-VAT {@code analytics.stg_deal.deal_value} (V223) unless a figure says otherwise; test deals
 * ({@code stg_deal.is_test}: flagged, named as one, or worth 0 to 1 baht, V315) are left out of every figure; a rep is the deal's owner ({@code stg_deal.rep_id}); months and
 * "today" are Bangkok. One query per figure, each over the whole (small) sales data set: no per-rep or per-deal queries.
 */
@Repository
public class SalesErpRepository {
    public record ErpCount(long n, BigDecimal value) {}
    public record ErpMonthOrders(String month, long n, BigDecimal value) {}
    public record ErpConversion(long quoted, long ordered, Double medianDays, Double quotesPerDeal, long lostOrCancelled) {}
    /** toCollect = awaitingNotice (CUSTOMER_CONFIRMED, no deposit notice yet) + awaitingDeposit (DEPOSIT_NOTICE_ISSUED). */
    public record ErpRep(long repId, String repName, ErpCount ordersThisMonth, ErpCount ordersLastMonth, ErpCount pipeline,
                         ErpCount toCollect, ErpCount awaitingNotice, ErpCount awaitingDeposit, long activity30d,
                         long quoted, long ordered) {}
    public record ErpStage(String stage, Integer stageNo, long n, BigDecimal value, BigDecimal weight, BigDecimal weighted) {}
    public record ErpBrand(String brand, long lines, BigDecimal value) {}
    public record ErpReason(String reason, long n, BigDecimal value) {}
    public record ErpTopDeal(long ticketId, String code, String title, String repName, BigDecimal value, String stage) {}
    public record ErpDesigner(String name, long deals, BigDecimal openValue, BigDecimal orderedValue) {}
    public record ErpMoney(String paymentStatus, long n, BigDecimal value) {}
    /** totalPayable is the notice's VAT-INCLUSIVE amount, unlike every other figure here. */
    public record ErpNotice(long depositNoticeId, long ticketId, String docNumber, String customerName, String repName,
                            BigDecimal totalPayable, Integer days) {}
    public record ErpImportStep(String step, long n, Double avgDays) {}
    public record ErpWaitingBrand(String brand, long n, Integer oldestDays) {}
    public record ErpInsightDto(OffsetDateTime asOf, List<ErpMonthOrders> ordersByMonth, ErpConversion conversion,
                                List<ErpRep> reps, List<ErpStage> stages, List<ErpBrand> brands, List<ErpReason> lost,
                                List<ErpReason> cancelled, List<ErpTopDeal> topDeals, List<ErpDesigner> designers,
                                long openDeals, long openDealsWithDesigner, List<ErpMoney> money,
                                List<ErpNotice> unpaidNotices, long unpaidNoticeCount, BigDecimal unpaidNoticeTotal,
                                List<ErpImportStep> imports, List<ErpWaitingBrand> waitingBrands) {}

    /**
     * Chance that an open deal at this stage becomes an order: the owner-approved defaults of spec 0020, the ONE place
     * they live. A step function along th.co.glr.hr.ticket.DealStage's order: every stage takes the weight of the last
     * named stage at or before it (so OWNER_SIGNOFF and AWAITING_BUYER stay at QUOTE_OWNER's 30%, NEGOTIATION at
     * QUOTE_BUYER's 40%). A stage missing here weighs 0.
     */
    static final Map<String, BigDecimal> STAGE_WEIGHTS = Map.ofEntries(
        Map.entry("LEAD_APPROACH", new BigDecimal("0.05")),
        Map.entry("PRESENTATION", new BigDecimal("0.05")),
        Map.entry("SPEC_APPROVED", new BigDecimal("0.10")),
        Map.entry("QUOTE_DESIGN_SIDE", new BigDecimal("0.20")),
        Map.entry("QUOTE_OWNER", new BigDecimal("0.30")),
        Map.entry("OWNER_SIGNOFF", new BigDecimal("0.30")),
        Map.entry("AWAITING_BUYER", new BigDecimal("0.30")),
        Map.entry("QUOTE_BUYER", new BigDecimal("0.40")),
        Map.entry("NEGOTIATION", new BigDecimal("0.40")),
        Map.entry("ORDER_RECEIVED", new BigDecimal("0.90")),
        Map.entry("DEPOSIT_RECEIVED", new BigDecimal("0.90")),
        Map.entry("PROCUREMENT", new BigDecimal("0.90")),
        Map.entry("DELIVERY_SCHEDULING", new BigDecimal("0.90")),
        Map.entry("DELIVERED", new BigDecimal("0.90")),
        Map.entry("CLOSED_PAID", new BigDecimal("0.90")));

    static final List<String> PAYMENT_STEPS =
        List.of("CUSTOMER_CONFIRMED", "DEPOSIT_NOTICE_ISSUED", "DEPOSIT_PAID", "AWAITING_FINAL_PAYMENT", "FULLY_PAID");
    static final List<String> IMPORT_STEPS =
        List.of("CONTACTED", "ORDERED", "IN_TRANSIT", "AWAITING_CUSTOMS", "PICKED_UP", "RECEIVED");

    /**
     * {@code " AND <ticket id>"} is not a test งาน, for queries that do not read stg_deal themselves. Uncorrelated on
     * purpose: the view's window function would otherwise be computed again for every row.
     */
    public static String andNotTest(String ticketIdExpr) {
        return " AND " + ticketIdExpr + " NOT IN (SELECT xd.ticket_id FROM analytics.stg_deal xd WHERE xd.is_test)";
    }

    /**
     * The shared definitions. An ORDER is a non-test, not-cancelled deal with a CUSTOMER_CONFIRMED event; it is ordered
     * on the Bangkok date of its FIRST such event. A QUOTED deal is a non-test deal not ordered before the portal
     * (pre_portal) with at least one quotation. Every figure that says "order" or "quoted" reads these two CTEs.
     */
    private static final String BASE = """
        WITH deal AS (
            SELECT d.ticket_id, d.code, d.rep_id, d.sales_stage, d.stage_no, d.lifecycle, d.is_open, d.deal_value,
                   d.is_project_headline, d.has_designer, t.title, t.payment_status, t.pre_portal, t.designer_name,
                   t.lost_reason, t.cancel_reason
              FROM analytics.stg_deal d
              JOIN sales.ticket t ON t.ticket_id = d.ticket_id
             WHERE NOT d.is_test
        ),
        first_confirmed AS (
            SELECT ticket_id, min(created_at) AS confirmed_at
              FROM sales.ticket_event WHERE kind = 'CUSTOMER_CONFIRMED' GROUP BY ticket_id
        ),
        orders AS (
            SELECT d.ticket_id, d.rep_id, d.deal_value, f.confirmed_at,
                   (f.confirmed_at AT TIME ZONE 'Asia/Bangkok')::date AS ordered_on
              FROM deal d JOIN first_confirmed f ON f.ticket_id = d.ticket_id
             WHERE d.lifecycle <> 'CANCELLED'
        ),
        quoted AS (
            SELECT d.ticket_id, d.rep_id, d.lifecycle, min(q.issued_at) AS first_issued_at, count(*) AS quotations,
                   bool_or(o.ticket_id IS NOT NULL) AS ordered, max(o.confirmed_at) AS confirmed_at
              FROM deal d
              JOIN sales.quotation q ON q.ticket_id = d.ticket_id AND q.issued_at IS NOT NULL
              LEFT JOIN orders o ON o.ticket_id = d.ticket_id
             WHERE NOT d.pre_portal
             GROUP BY d.ticket_id, d.rep_id, d.lifecycle
        ),
        rep_name AS (
            SELECT e.employee_id,
                   COALESCE(NULLIF(btrim(e.nickname), ''), NULLIF(btrim(concat_ws(' ', e.first_name_th, e.last_name_th)), ''),
                            '#' || e.employee_id) AS name
              FROM hr.employee e
        )
        """;

    /** A request with no deal (stock, showroom, samples) counts; one on a test deal does not. */
    private static final String LIVE_IMPORTS = """
          FROM sales.import_request ir
          LEFT JOIN analytics.stg_deal sd ON sd.ticket_id = ir.ticket_id
         WHERE ir.status NOT IN ('SUPERSEDED', 'CANCELLED') AND ir.import_step IS NOT NULL
           AND NOT COALESCE(sd.is_test, FALSE)
        """;
    /** Days since the import reached its step. */
    private static final String STEP_DAYS = """
        (CAST(:today AS date) - COALESCE(ir.import_step_at, (ir.issued_at AT TIME ZONE 'Asia/Bangkok')::date,
                                         (ir.created_at AT TIME ZONE 'Asia/Bangkok')::date))""";

    private final NamedParameterJdbcTemplate jdbc;

    public SalesErpRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public ErpInsightDto compute(LocalDate today, OffsetDateTime now) {
        LocalDate thisMonth = today.withDayOfMonth(1);
        MapSqlParameterSource p = new MapSqlParameterSource()
            .addValue("today", today)
            .addValue("thisMonth", thisMonth)
            .addValue("nextMonth", thisMonth.plusMonths(1))
            .addValue("lastMonth", thisMonth.minusMonths(1))
            .addValue("since", now.minusDays(30));

        List<ErpMonthOrders> ordersByMonth = jdbc.query(BASE + """
            SELECT to_char(ordered_on, 'YYYY-MM') AS month, count(*) AS n, COALESCE(sum(deal_value), 0) AS value
              FROM orders GROUP BY 1 ORDER BY 1
            """, p, (rs, i) -> new ErpMonthOrders(rs.getString("month"), rs.getLong("n"), rs.getBigDecimal("value")));

        ErpConversion conversion = jdbc.queryForObject(BASE + """
            SELECT count(*) AS quoted,
                   count(*) FILTER (WHERE ordered) AS ordered,
                   percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (confirmed_at - first_issued_at)) / 86400)
                       FILTER (WHERE ordered AND confirmed_at >= first_issued_at) AS median_days,
                   avg(quotations) AS quotes_per_deal,
                   count(*) FILTER (WHERE lifecycle IN ('CLOSED_LOST', 'CANCELLED')) AS lost_or_cancelled
              FROM quoted
            """, p, (rs, i) -> new ErpConversion(rs.getLong("quoted"), rs.getLong("ordered"), dbl(rs, "median_days"),
                dbl(rs, "quotes_per_deal"), rs.getLong("lost_or_cancelled")));

        List<ErpRep> reps = jdbc.query(BASE + """
            , per_deal AS (
                SELECT rep_id,
                       count(*) FILTER (WHERE is_open) AS pipe_n, COALESCE(sum(deal_value) FILTER (WHERE is_open), 0) AS pipe_v,
                       count(*) FILTER (WHERE lifecycle = 'ACTIVE' AND payment_status = 'CUSTOMER_CONFIRMED') AS an_n,
                       COALESCE(sum(deal_value) FILTER (WHERE lifecycle = 'ACTIVE' AND payment_status = 'CUSTOMER_CONFIRMED'), 0) AS an_v,
                       count(*) FILTER (WHERE lifecycle = 'ACTIVE' AND payment_status = 'DEPOSIT_NOTICE_ISSUED') AS ad_n,
                       COALESCE(sum(deal_value) FILTER (WHERE lifecycle = 'ACTIVE' AND payment_status = 'DEPOSIT_NOTICE_ISSUED'), 0) AS ad_v
                  FROM deal GROUP BY rep_id
            ), per_order AS (
                SELECT rep_id,
                       count(*) FILTER (WHERE ordered_on >= :thisMonth AND ordered_on < :nextMonth) AS m0_n,
                       COALESCE(sum(deal_value) FILTER (WHERE ordered_on >= :thisMonth AND ordered_on < :nextMonth), 0) AS m0_v,
                       count(*) FILTER (WHERE ordered_on >= :lastMonth AND ordered_on < :thisMonth) AS m1_n,
                       COALESCE(sum(deal_value) FILTER (WHERE ordered_on >= :lastMonth AND ordered_on < :thisMonth), 0) AS m1_v
                  FROM orders GROUP BY rep_id
            ), per_activity AS (
                SELECT d.rep_id, count(*) AS n
                  FROM sales.deal_activity a JOIN deal d ON d.ticket_id = a.ticket_id
                 WHERE a.created_at >= :since GROUP BY d.rep_id
            ), per_quote AS (
                SELECT rep_id, count(*) AS quoted, count(*) FILTER (WHERE ordered) AS ordered FROM quoted GROUP BY rep_id
            )
            SELECT pd.*, rn.name, COALESCE(po.m0_n, 0) AS m0_n, COALESCE(po.m0_v, 0) AS m0_v, COALESCE(po.m1_n, 0) AS m1_n,
                   COALESCE(po.m1_v, 0) AS m1_v, COALESCE(pa.n, 0) AS act, COALESCE(pq.quoted, 0) AS quoted,
                   COALESCE(pq.ordered, 0) AS ordered
              FROM per_deal pd
              LEFT JOIN rep_name rn ON rn.employee_id = pd.rep_id
              LEFT JOIN per_order po ON po.rep_id = pd.rep_id
              LEFT JOIN per_activity pa ON pa.rep_id = pd.rep_id
              LEFT JOIN per_quote pq ON pq.rep_id = pd.rep_id
             ORDER BY rn.name, pd.rep_id
            """, p, (rs, i) -> {
                ErpCount awaitingNotice = count(rs, "an_n", "an_v");
                ErpCount awaitingDeposit = count(rs, "ad_n", "ad_v");
                return new ErpRep(rs.getLong("rep_id"), rs.getString("name"), count(rs, "m0_n", "m0_v"),
                    count(rs, "m1_n", "m1_v"), count(rs, "pipe_n", "pipe_v"),
                    new ErpCount(awaitingNotice.n() + awaitingDeposit.n(), awaitingNotice.value().add(awaitingDeposit.value())),
                    awaitingNotice, awaitingDeposit, rs.getLong("act"), rs.getLong("quoted"), rs.getLong("ordered"));
            });

        List<ErpStage> stages = jdbc.query(BASE + """
            SELECT sales_stage, max(stage_no) AS stage_no, count(*) AS n, COALESCE(sum(deal_value), 0) AS value
              FROM deal WHERE is_open GROUP BY sales_stage ORDER BY max(stage_no) NULLS LAST, sales_stage
            """, p, (rs, i) -> {
                BigDecimal weight = STAGE_WEIGHTS.getOrDefault(rs.getString("sales_stage"), BigDecimal.ZERO);
                BigDecimal value = rs.getBigDecimal("value");
                return new ErpStage(rs.getString("sales_stage"), (Integer) rs.getObject("stage_no"), rs.getLong("n"), value,
                    weight, value.multiply(weight).setScale(2, RoundingMode.HALF_UP));
            });

        List<ErpBrand> brands = jdbc.query(BASE + """
            SELECT analytics.norm_brand(i.brand) AS brand, count(*) AS lines, COALESCE(sum(i.amount), 0) AS value
              FROM sales.quotation_item i
              JOIN sales.quotation q ON q.quotation_id = i.quotation_id
              JOIN deal d ON d.ticket_id = q.ticket_id
             WHERE i.line_type = 'TILE' AND q.doc_status = 'APPROVED' AND analytics.norm_brand(i.brand) IS NOT NULL
             GROUP BY 1 ORDER BY value DESC, brand LIMIT 8
            """, p, (rs, i) -> new ErpBrand(rs.getString("brand"), rs.getLong("lines"), rs.getBigDecimal("value")));

        List<ErpReason> lost = jdbc.query(BASE + """
            SELECT lost_reason AS reason, count(*) AS n, COALESCE(sum(deal_value), 0) AS value
              FROM deal WHERE lifecycle = 'CLOSED_LOST' GROUP BY 1 ORDER BY n DESC, value DESC, reason
            """, p, SalesErpRepository::reason);
        List<ErpReason> cancelled = jdbc.query(BASE + """
            SELECT COALESCE(cancel_reason, lost_reason) AS reason, count(*) AS n, COALESCE(sum(deal_value), 0) AS value
              FROM deal WHERE lifecycle = 'CANCELLED' GROUP BY 1 ORDER BY n DESC, value DESC, reason
            """, p, SalesErpRepository::reason);

        List<ErpTopDeal> topDeals = jdbc.query(BASE + """
            SELECT d.ticket_id, d.code, d.title, rn.name, d.deal_value, d.sales_stage
              FROM deal d LEFT JOIN rep_name rn ON rn.employee_id = d.rep_id
             WHERE d.is_project_headline AND d.deal_value IS NOT NULL
             ORDER BY d.deal_value DESC, d.ticket_id LIMIT 5
            """, p, (rs, i) -> new ErpTopDeal(rs.getLong("ticket_id"), rs.getString("code"), rs.getString("title"),
                rs.getString("name"), rs.getBigDecimal("deal_value"), rs.getString("sales_stage")));

        List<ErpDesigner> designers = jdbc.query(BASE + """
            SELECT btrim(d.designer_name) AS name, count(*) AS deals,
                   COALESCE(sum(d.deal_value) FILTER (WHERE d.is_open), 0) AS open_value,
                   COALESCE(sum(d.deal_value) FILTER (WHERE o.ticket_id IS NOT NULL), 0) AS ordered_value
              FROM deal d LEFT JOIN orders o ON o.ticket_id = d.ticket_id
             WHERE btrim(COALESCE(d.designer_name, '')) <> ''
             GROUP BY 1 ORDER BY open_value DESC, ordered_value DESC, name LIMIT 6
            """, p, (rs, i) -> new ErpDesigner(rs.getString("name"), rs.getLong("deals"), rs.getBigDecimal("open_value"),
                rs.getBigDecimal("ordered_value")));
        Map<String, Object> open = jdbc.queryForMap(BASE + """
            SELECT count(*) FILTER (WHERE is_open) AS open_deals, count(*) FILTER (WHERE is_open AND has_designer) AS with_designer
              FROM deal
            """, p);

        Map<String, ErpMoney> moneyByStep = jdbc.query(BASE + """
            SELECT payment_status, count(*) AS n, COALESCE(sum(deal_value), 0) AS value
              FROM deal WHERE lifecycle = 'ACTIVE' AND payment_status IS NOT NULL GROUP BY 1
            """, p, (rs, i) -> new ErpMoney(rs.getString("payment_status"), rs.getLong("n"), rs.getBigDecimal("value")))
            .stream().collect(Collectors.toMap(ErpMoney::paymentStatus, Function.identity()));
        List<ErpMoney> money = PAYMENT_STEPS.stream()
            .map(s -> moneyByStep.getOrDefault(s, new ErpMoney(s, 0, BigDecimal.ZERO))).toList();

        // Every ISSUED notice of a non-test deal with no receipt recorded against it; the list is short, so the count and
        // total are taken here rather than in a second query.
        List<ErpNotice> notices = jdbc.query(BASE + """
            SELECT n.deposit_notice_id, n.ticket_id, n.doc_number, n.customer_name, rn.name, n.total_payable,
                   (CAST(:today AS date) - n.issue_date) AS days
              FROM sales.deposit_notice n
              JOIN deal d ON d.ticket_id = n.ticket_id
              LEFT JOIN rep_name rn ON rn.employee_id = d.rep_id
             WHERE n.status = 'ISSUED'
               AND NOT EXISTS (SELECT 1 FROM sales.payment_receipt r WHERE r.deposit_notice_id = n.deposit_notice_id)
             ORDER BY n.total_payable DESC NULLS LAST, n.deposit_notice_id
            """, p, (rs, i) -> new ErpNotice(rs.getLong("deposit_notice_id"), rs.getLong("ticket_id"),
                rs.getString("doc_number"), rs.getString("customer_name"), rs.getString("name"),
                rs.getBigDecimal("total_payable"), (Integer) rs.getObject("days")));
        BigDecimal noticeTotal = notices.stream().map(ErpNotice::totalPayable).filter(v -> v != null)
            .reduce(BigDecimal.ZERO, BigDecimal::add);

        Map<String, ErpImportStep> byStep = jdbc.query("""
            SELECT ir.import_step, count(*) AS n, round(avg(%s), 1) AS avg_days
            """.formatted(STEP_DAYS) + LIVE_IMPORTS + " GROUP BY 1", p,
            (rs, i) -> new ErpImportStep(rs.getString("import_step"), rs.getLong("n"),
                "RECEIVED".equals(rs.getString("import_step")) ? null : dbl(rs, "avg_days")))
            .stream().collect(Collectors.toMap(ErpImportStep::step, Function.identity()));
        List<ErpImportStep> imports = IMPORT_STEPS.stream()
            .map(s -> byStep.getOrDefault(s, new ErpImportStep(s, 0, null))).toList();
        List<ErpWaitingBrand> waitingBrands = jdbc.query("""
            SELECT analytics.norm_brand(ir.brand) AS brand, count(*) AS n,
                   max(CAST(:today AS date) - COALESCE(ir.first_issued_date, ir.issue_date)) AS oldest
            """ + LIVE_IMPORTS + """
               AND ir.import_step IN ('CONTACTED', 'ORDERED')
             GROUP BY 1 ORDER BY oldest DESC NULLS LAST, brand LIMIT 5
            """, p, (rs, i) -> new ErpWaitingBrand(rs.getString("brand"), rs.getLong("n"), (Integer) rs.getObject("oldest")));

        return new ErpInsightDto(now, ordersByMonth, conversion, reps, stages, brands, lost, cancelled, topDeals, designers,
            ((Number) open.get("open_deals")).longValue(), ((Number) open.get("with_designer")).longValue(), money,
            notices.stream().limit(5).toList(), notices.size(), noticeTotal, imports, waitingBrands);
    }

    /** Orders ({@code orders} above) confirmed on Bangkok days [from, toInclusive]. */
    public ErpCount ordersBetween(LocalDate from, LocalDate toInclusive) {
        return jdbc.queryForObject(BASE + """
            SELECT count(*) AS n, COALESCE(sum(deal_value), 0) AS value FROM orders WHERE ordered_on BETWEEN :from AND :to
            """, new MapSqlParameterSource().addValue("from", from).addValue("to", toInclusive), (rs, i) -> count(rs, "n", "value"));
    }

    public record LateImports(long n, Integer oldestDays) {}

    /** Imports still at ORDERED (waiting for the factory) more than {@code days} days after reaching it. */
    public LateImports lateImports(LocalDate today, int days) {
        return jdbc.queryForObject("SELECT count(*) AS n, max(" + STEP_DAYS + ") AS oldest " + LIVE_IMPORTS
            + " AND ir.import_step = 'ORDERED' AND " + STEP_DAYS + " > :days",
            new MapSqlParameterSource().addValue("today", today).addValue("days", days),
            (rs, i) -> new LateImports(rs.getLong("n"), (Integer) rs.getObject("oldest")));
    }

    private static ErpReason reason(ResultSet rs, int i) throws SQLException {
        return new ErpReason(rs.getString("reason"), rs.getLong("n"), rs.getBigDecimal("value"));
    }

    private static ErpCount count(ResultSet rs, String n, String value) throws SQLException {
        return new ErpCount(rs.getLong(n), rs.getBigDecimal(value));
    }

    private static Double dbl(ResultSet rs, String column) throws SQLException {
        BigDecimal v = rs.getBigDecimal(column);
        return v == null ? null : v.doubleValue();
    }
}
