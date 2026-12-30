package th.co.glr.hr.ticket;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

/** One read of a job's progress facts (spec 0015 S7). Times and names only, never amounts. */
@Repository
public class JobPathRepository {
    private static final String WHO = "NULLIF(TRIM(CONCAT_WS(' ', e.first_name_th, e.last_name_th)), '')";
    private static final String DAY = "AT TIME ZONE 'Asia/Bangkok'";
    private final NamedParameterJdbcTemplate jdbc;

    public JobPathRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    private record When(Instant at, String who) {
        static final When NONE = new When(null, null);
    }

    /** The earliest row of {@code from} for the job: {@code atExpr} is the time, {@code actor} the employee id column. */
    private When first(String from, String where, String atExpr, String actor, long id) {
        String sql = "SELECT " + atExpr + " AS at, " + WHO + " AS who FROM " + from + " LEFT JOIN hr.employee e ON e.employee_id = "
            + actor + " WHERE " + where + " ORDER BY 1 LIMIT 1";
        List<When> rows = jdbc.query(sql, new MapSqlParameterSource("id", id), (rs, n) -> {
            java.sql.Timestamp ts = rs.getTimestamp("at");
            return new When(ts == null ? null : ts.toInstant(), rs.getString("who"));
        });
        return rows.isEmpty() ? When.NONE : rows.get(0);
    }

    private boolean exists(String sql, long id) {
        Boolean b = jdbc.queryForObject("SELECT EXISTS (" + sql + ")", new MapSqlParameterSource("id", id), Boolean.class);
        return Boolean.TRUE.equals(b);
    }

    // ponytail: about twenty small queries per read, one job at a time; fold into one statement if this read gets hot.
    public Optional<JobPathFacts> load(long id) {
        List<Map<String, Object>> t = jdbc.queryForList(
            "SELECT t.sales_stage, t.lifecycle, t.deposit_policy, t.payment_status, t.created_at, t.close_confirmed_at, t.close_confirmed_by, t.created_by, t.fulfillment_status, t.procurement_source_decided_at, t.pre_portal,"
                + " NULLIF(TRIM(CONCAT_WS(' ', e.first_name_th, e.last_name_th)), '') AS creator"
                + " FROM sales.ticket t LEFT JOIN hr.employee e ON e.employee_id = t.created_by WHERE t.ticket_id = :id",
            new MapSqlParameterSource("id", id));
        if (t.isEmpty()) {
            return Optional.empty();
        }
        Map<String, Object> r = t.get(0);
        When closed = r.get("close_confirmed_at") == null ? When.NONE
            : first("sales.ticket x", "x.ticket_id = :id", "x.close_confirmed_at", "x.close_confirmed_by", id);
        When pricing = first("sales.pricing_decision x JOIN sales.pricing_request pr ON pr.pricing_request_id = x.pricing_request_id",
            "pr.ticket_id = :id AND x.approved_at IS NOT NULL", "x.approved_at", "x.approved_by", id);
        When quote = first("sales.quotation x", "x.ticket_id = :id AND x.doc_status IN ('APPROVED','ISSUED','SENT','ACCEPTED')",
            "COALESCE(x.approved_at, x.issued_at, x.sent_at, x.updated_at)", "COALESCE(x.approved_by, x.issued_by)", id);
        When order = first("sales.quotation x", "x.ticket_id = :id AND x.accepted_at IS NOT NULL", "x.accepted_at",
            "x.outcome_recorded_by", id);
        When dn = first("sales.deposit_notice x", "x.ticket_id = :id AND x.status NOT IN ('DRAFT','CANCELLED')",
            "COALESCE(x.issue_date::timestamp " + DAY + ", x.created_at)", "x.issued_by_id", id);
        When slip = first("sales.payment_slip x", "x.ticket_id = :id AND x.status IN ('PENDING','CONFIRMED')",
            "x.submitted_at", "x.submitted_by", id);
        When dx = first("sales.payment_receipt x", "x.ticket_id = :id AND x.kind = 'DEPOSIT' AND (x.express_doc_no IS NOT NULL OR x.source = 'EXPRESS')",
            "x.created_at", "x.recorded_by", id);
        // The AI number typed on the deposit notice is step 7 (spec 0015 S9); an Express receipt covers older jobs.
        When ai = first("sales.notice_ai_event x JOIN sales.deposit_notice d ON x.notice_kind = 'DEPOSIT' AND x.notice_id = d.deposit_notice_id",
            "d.ticket_id = :id AND d.status = 'ISSUED' AND x.ai_number = d.ai_number", "x.created_at", "x.actor_id", id);
        if (ai.at() == null) {
            // spec 0037: a deposit with no notice holds the number on the payment itself
            ai = first("sales.notice_ai_event x JOIN sales.payment_receipt p ON x.notice_kind = 'RECEIPT' AND x.notice_id = p.receipt_id",
                "p.ticket_id = :id AND p.kind = 'DEPOSIT' AND x.ai_number = p.ai_number", "x.created_at", "x.actor_id", id);
        }
        if (ai.at() != null) {
            dx = ai;
        }
        boolean depositAiAwaiting = exists("SELECT 1 FROM sales.deposit_notice d WHERE d.ticket_id = :id AND "
            + th.co.glr.hr.deposit.DepositNoticeRepository.AI_AWAITING_SQL, id);
        boolean remainingAiAwaiting = exists("SELECT 1 FROM sales.remaining_invoice r WHERE r.ticket_id = :id AND "
            + th.co.glr.hr.deposit.RemainingInvoiceRepository.AI_AWAITING_SQL, id);
        When dr = first("sales.payment_receipt x", "x.ticket_id = :id AND x.kind = 'DEPOSIT'", "x.received_at", "x.recorded_by", id);
        When gr = first("sales.import_request x", "x.ticket_id = :id AND x.status = 'ISSUED' AND x.import_step = 'RECEIVED'",
            "COALESCE(x.import_step_at::timestamp " + DAY + ", x.step_advanced_at)", "x.import_step_by_id", id);
        When ri = first("sales.remaining_invoice x", "x.ticket_id = :id AND x.status = 'ISSUED'", "x.issued_at", "x.issued_by_id", id);
        String live = "x.ticket_id = :id AND x.ship_status IS DISTINCT FROM 'CANCELLED'";
        When rq = first("sales.delivery_request x", live + " AND x.status <> 'DRAFT'", "x.sent_at", "x.requested_by", id);
        When rc = first("sales.delivery_request x",
            live + " AND (x.warehouse_checked_at IS NOT NULL OR (NOT x.invoiced_outside"
                + " AND (x.planned_ship_date IS NOT NULL OR x.status IN ('FORWARDED','INVOICED'))))",
            "COALESCE(x.warehouse_checked_at, x.forwarded_at, x.sent_at)", "x.forwarded_by", id);
        When ti = first("sales.delivery_request x", live + " AND x.status = 'INVOICED'", "x.invoiced_at", "x.invoiced_by", id);
        When dv = first("sales.delivery_record x", "x.ticket_id = :id", "x.delivered_at", "x.delivered_by", id);
        When pf = first("sales.delivery_record x", "x.ticket_id = :id AND x.recipient_name IS NOT NULL", "x.delivered_at", "x.delivered_by", id);
        When br = first("sales.payment_receipt x", "x.ticket_id = :id AND x.kind = 'BALANCE'", "x.received_at", "x.recorded_by", id);
        When bx = first("sales.payment_receipt x", "x.ticket_id = :id AND x.kind = 'BALANCE' AND (x.express_doc_no IS NOT NULL OR x.source = 'EXPRESS')",
            "x.created_at", "x.recorded_by", id);
        boolean hasPricing = exists("SELECT 1 FROM sales.pricing_request pr WHERE pr.ticket_id = :id AND pr.status <> 'CANCELLED'", id);
        boolean hasIr = exists("SELECT 1 FROM sales.import_request ir WHERE ir.ticket_id = :id AND ir.status = 'ISSUED'", id);
        Instant created = ((java.sql.Timestamp) r.get("created_at")).toInstant();
        return Optional.of(new JobPathFacts((String) r.get("sales_stage"), (String) r.get("lifecycle"),
            (String) r.get("deposit_policy"), (String) r.get("payment_status"), created, (String) r.get("creator"),
            hasPricing, pricing.at(), pricing.who(), quote.at(), quote.who(), order.at(), order.who(),
            dn.at(), dn.who(), slip.at(), slip.who(), dx.at(), dx.who(), dr.at(), dr.who(),
            hasIr, gr.at(), gr.who(), ri.at(), ri.who(), rq.at(), rq.who(), rc.at(), rc.who(), ti.at(), ti.who(),
            dv.at(), dv.who(), pf.at(), pf.who(), br.at(), br.who(), bx.at(), bx.who(), closed.at(), closed.who(),
            depositAiAwaiting, remainingAiAwaiting, r.get("fulfillment_status") == null
                && r.get("procurement_source_decided_at") == null && !Boolean.TRUE.equals(r.get("pre_portal"))));
    }

    /** Does the job have a delivery request the warehouse has been given (sent, not cancelled)? */
    public boolean hasWarehouseRound(long id) {
        return exists("SELECT 1 FROM sales.delivery_request x WHERE x.ticket_id = :id AND x.status <> 'DRAFT'"
            + " AND x.ship_status IS DISTINCT FROM 'CANCELLED'", id);
    }
}
