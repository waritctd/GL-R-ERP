package th.co.glr.hr.salesdocuments;

import java.sql.Date;
import java.time.LocalDate;
import java.util.List;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import th.co.glr.hr.deposit.DepositNoticeRepository;
import th.co.glr.hr.salesdocuments.SalesDocumentsDtos.ReceivedRow;
import th.co.glr.hr.salesdocuments.SalesDocumentsDtos.TaxInvoiceRow;

@Repository
public class SalesDocumentsRepository {
    static final int LIMIT = 500;

    private final NamedParameterJdbcTemplate jdbc;

    public SalesDocumentsRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * IV numbers of confirmed delivery rounds (a voided round has its number cleared). Money state, simply:
     * a receipt on the round or a confirmed slip made from the invoice = PAID; else the newest slip made from the invoice
     * (waiting = SLIP_WAITING, sent back = SLIP_SENT); else the issuer's note (AFTER_DELIVERY = PAY_AFTER_DELIVERY,
     * BILLING); else null. AI rows (S9): every ISSUED notice or remaining invoice holding an ai_number, AI_WAITING while no money is
     * confirmed (the same CASE the document lists use for aiAwaitingMoney), else PAID.
     */
    public List<TaxInvoiceRow> taxInvoices(LocalDate from, LocalDate to, String q) {
        StringBuilder sql = new StringBuilder("""
            SELECT * FROM (
              SELECT 'IV' AS kind, r.invoice_number AS number, r.ticket_id, t.code,
                     COALESCE(NULLIF(btrim(r.invoice_customer_name), ''), t.customer_name) AS customer_name,
                     r.round_no, r.invoice_date AS doc_date, r.invoice_total AS amount,
                     CASE
                       WHEN r.receipt_id IS NOT NULL OR s.status = 'CONFIRMED' THEN 'PAID'
                       WHEN s.status = 'PENDING' THEN 'SLIP_WAITING'
                       WHEN s.status = 'RETURNED' THEN 'SLIP_SENT'
                       WHEN r.payment_state = 'AFTER_DELIVERY' THEN 'PAY_AFTER_DELIVERY'
                       WHEN r.payment_state = 'BILLING' THEN 'BILLING'
                     END AS money_state,
                     r.invoice_attachment_id AS file_id
                FROM sales.delivery_request r
                JOIN sales.ticket t ON t.ticket_id = r.ticket_id
                LEFT JOIN LATERAL (SELECT status FROM sales.payment_slip
                                    WHERE ticket_id = r.ticket_id AND source_invoice_number = r.invoice_number
                                      AND status <> 'WITHDRAWN'
                                    ORDER BY slip_id DESC LIMIT 1) s ON TRUE
               WHERE r.invoice_number IS NOT NULL
              UNION ALL
              SELECT 'AI', d.ai_number, d.ticket_id, t.code,
                     COALESCE(NULLIF(btrim(d.customer_name), ''), t.customer_name),
                     NULL::int, d.ai_date, d.total_payable,
                     CASE WHEN %s THEN 'AI_WAITING' ELSE 'PAID' END,
                     d.ai_attachment_id
                FROM sales.deposit_notice d
                JOIN sales.ticket t ON t.ticket_id = d.ticket_id
               WHERE d.ai_number IS NOT NULL AND d.status = 'ISSUED'
              UNION ALL
              SELECT 'AI', d.ai_number, d.ticket_id, t.code,
                     COALESCE(NULLIF(btrim(d.customer_name), ''), t.customer_name),
                     dr.round_no, d.ai_date, d.grand_total,
                     CASE WHEN (d.ai_number IS NOT NULL AND d.status = 'ISSUED' AND CASE WHEN d.delivery_request_id IS NOT NULL
                       THEN NOT EXISTS (SELECT 1 FROM sales.delivery_request x2 WHERE x2.delivery_request_id = d.delivery_request_id AND x2.receipt_id IS NOT NULL)
                       ELSE (SELECT COALESCE(SUM(CASE WHEN p.kind = 'ADJUSTMENT' THEN -p.amount ELSE p.amount END), 0)
                       FROM sales.payment_receipt p WHERE p.ticket_id = d.ticket_id AND p.kind IN ('BALANCE', 'ADJUSTMENT')) <= 0 END)
                       THEN 'AI_WAITING' ELSE 'PAID' END,
                     d.ai_attachment_id
                FROM sales.remaining_invoice d
                JOIN sales.ticket t ON t.ticket_id = d.ticket_id
                LEFT JOIN sales.delivery_request dr ON dr.delivery_request_id = d.delivery_request_id
               WHERE d.ai_number IS NOT NULL AND d.status = 'ISSUED'
            ) x WHERE TRUE
            """.formatted(DepositNoticeRepository.AI_AWAITING_SQL));
        MapSqlParameterSource params = new MapSqlParameterSource();
        filters(sql, params, from, to, q, "x.doc_date", "x.customer_name", "x.code", "x.number");
        sql.append(" ORDER BY x.doc_date DESC NULLS LAST, x.number DESC LIMIT ").append(LIMIT);
        return jdbc.query(sql.toString(), params, (rs, i) -> new TaxInvoiceRow(rs.getString("kind"),
            rs.getString("number"), rs.getLong("ticket_id"), rs.getString("code"), rs.getString("customer_name"),
            (Integer) rs.getObject("round_no"), localDate(rs.getDate("doc_date")), rs.getBigDecimal("amount"),
            rs.getString("money_state"), (Long) rs.getObject("file_id")));
    }

    /** One row per incoming receipt (deposit or balance, THB) on any source. The row's document: a DEPOSIT receipt takes the
     * deal's ISSUED deposit notice (its AI number); a BALANCE receipt takes the delivery round it paid (its IV number) and
     * that round's ISSUED remaining invoice (its AI number). {@code express}: "done" (a number or the S9 "ทำใน Express แล้ว"
     * tick) or "pending" (neither); anything else (null) keeps all. */
    public List<ReceivedRow> received(LocalDate from, LocalDate to, String q, String express) {
        StringBuilder sql = new StringBuilder("""
            SELECT * FROM (
              SELECT pr.receipt_id, pr.ticket_id, t.code, t.customer_name, pr.kind, pr.receipt_ref, pr.amount,
                     (pr.received_at AT TIME ZONE 'Asia/Bangkok')::date AS doc_date,
                     pr.express_done_at, NULLIF(TRIM(CONCAT_WS(' ', xe.first_name_th, xe.last_name_th)), '') AS express_done_by_name,
                     CASE WHEN dr.invoice_number IS NOT NULL THEN 'IV' WHEN COALESCE(dn.ai_number, rn.ai_number) IS NOT NULL THEN 'AI' END AS doc_kind,
                     COALESCE(dr.invoice_number, dn.ai_number, rn.ai_number) AS doc_number,
                     CASE WHEN dr.invoice_number IS NOT NULL THEN dr.invoice_date ELSE COALESCE(dn.ai_date, rn.ai_date) END AS doc_date_of,
                     CASE WHEN dn.id IS NOT NULL THEN 'deposit' WHEN rn.id IS NOT NULL THEN 'remaining' END AS notice_kind,
                     COALESCE(dn.id, rn.id) AS notice_id, COALESCE(dn.ai_number, rn.ai_number) AS ai_number,
                     COALESCE(dn.ai_date, rn.ai_date) AS ai_date, COALESCE(dn.ai_attachment_id, rn.ai_attachment_id) AS ai_attachment_id
                FROM sales.payment_receipt pr
                JOIN sales.ticket t ON t.ticket_id = pr.ticket_id
                LEFT JOIN hr.employee xe ON xe.employee_id = pr.express_done_by
                LEFT JOIN LATERAL (SELECT d.invoice_number, d.invoice_date, d.delivery_request_id
                                     FROM sales.delivery_request d
                                    WHERE pr.kind = 'BALANCE' AND d.receipt_id = pr.receipt_id
                                    ORDER BY d.delivery_request_id LIMIT 1) dr ON TRUE
                LEFT JOIN LATERAL (SELECT d.deposit_notice_id AS id, d.ai_number, d.ai_date, d.ai_attachment_id
                                     FROM sales.deposit_notice d
                                    WHERE pr.kind = 'DEPOSIT' AND d.ticket_id = pr.ticket_id AND d.status = 'ISSUED'
                                    ORDER BY (d.deposit_notice_id = pr.deposit_notice_id) DESC, d.version DESC, d.deposit_notice_id DESC
                                    LIMIT 1) dn ON TRUE
                LEFT JOIN LATERAL (SELECT r.id, r.ai_number, r.ai_date, r.ai_attachment_id
                                     FROM sales.remaining_invoice r
                                    WHERE pr.kind = 'BALANCE' AND r.ticket_id = pr.ticket_id AND r.status = 'ISSUED'
                                      AND r.delivery_request_id IS NOT DISTINCT FROM dr.delivery_request_id
                                    ORDER BY r.id DESC LIMIT 1) rn ON TRUE
               WHERE pr.kind IN ('DEPOSIT', 'BALANCE') AND pr.currency = 'THB'
            ) x WHERE TRUE
            """);
        MapSqlParameterSource params = new MapSqlParameterSource();
        if ("done".equals(express)) {
            sql.append(" AND (x.express_done_at IS NOT NULL OR x.doc_number IS NOT NULL)");
        } else if ("pending".equals(express)) {
            sql.append(" AND x.express_done_at IS NULL AND x.doc_number IS NULL");
        }
        filters(sql, params, from, to, q, "x.doc_date", "x.customer_name", "x.code", "x.receipt_ref", "x.doc_number");
        sql.append(" ORDER BY x.doc_date DESC, x.receipt_id DESC LIMIT ").append(LIMIT);
        return jdbc.query(sql.toString(), params, (rs, i) -> new ReceivedRow(rs.getLong("receipt_id"),
            rs.getLong("ticket_id"), rs.getString("code"), rs.getString("customer_name"), rs.getString("kind"),
            rs.getString("receipt_ref"), rs.getBigDecimal("amount"), localDate(rs.getDate("doc_date")),
            rs.getTimestamp("express_done_at") == null ? null : rs.getTimestamp("express_done_at").toInstant(),
            rs.getString("express_done_by_name"), rs.getString("doc_kind"), rs.getString("doc_number"),
            localDate(rs.getDate("doc_date_of")), rs.getString("notice_kind"), (Long) rs.getObject("notice_id"),
            rs.getString("ai_number"), localDate(rs.getDate("ai_date")), (Long) rs.getObject("ai_attachment_id")));
    }

    /** strpos, not LIKE: a typed % _ or backslash is plain text. */
    private static void filters(StringBuilder sql, MapSqlParameterSource params, LocalDate from, LocalDate to, String q,
                                String date, String... searched) {
        if (from != null) {
            sql.append(" AND ").append(date).append(" >= :from");
            params.addValue("from", Date.valueOf(from));
        }
        if (to != null) {
            sql.append(" AND ").append(date).append(" <= :to");
            params.addValue("to", Date.valueOf(to));
        }
        if (q != null && !q.isBlank()) {
            StringBuilder any = new StringBuilder();
            for (String column : searched) {
                any.append(any.length() == 0 ? "" : " OR ").append("strpos(lower(COALESCE(").append(column).append(", '')), lower(:q)) > 0");
            }
            sql.append(" AND (").append(any).append(")");
            params.addValue("q", q.trim());
        }
    }

    private static LocalDate localDate(Date date) {
        return date == null ? null : date.toLocalDate();
    }
}
