package th.co.glr.hr.salesdocuments;

import java.math.BigDecimal;
import java.sql.Date;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import th.co.glr.hr.deposit.DepositNoticeRepository;
import th.co.glr.hr.ticket.QuietRule;
import th.co.glr.hr.ticket.TicketRepository;
import th.co.glr.hr.salesdocuments.SalesDocumentsDtos.Money;
import th.co.glr.hr.salesdocuments.SalesDocumentsDtos.MoneyCounts;
import th.co.glr.hr.salesdocuments.SalesDocumentsDtos.MoneyRow;
import th.co.glr.hr.salesdocuments.SalesDocumentsDtos.TaxInvoiceRow;

@Repository
public class SalesDocumentsRepository {
    static final int LIMIT = 500;

    private final NamedParameterJdbcTemplate jdbc;
    private final TicketRepository tickets;
    private final QuietRule quietRule;

    /** The IV and AI numbers of the การเงิน lists, one row each; {@code src} says where it came from (DELIVERY, DEPOSIT, REMAINING). */
    private static final String TAX_INVOICE_UNION = """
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
                     r.invoice_attachment_id AS file_id, 'DELIVERY' AS src,
                     t.created_by AS owner_id, {NAME} AS owner_name
                FROM sales.delivery_request r
                JOIN sales.ticket t ON t.ticket_id = r.ticket_id
                LEFT JOIN hr.employee e ON e.employee_id = t.created_by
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
                     d.ai_attachment_id, 'DEPOSIT', t.created_by, {NAME}
                FROM sales.deposit_notice d
                JOIN sales.ticket t ON t.ticket_id = d.ticket_id
                LEFT JOIN hr.employee e ON e.employee_id = t.created_by
               WHERE d.ai_number IS NOT NULL AND d.status = 'ISSUED'
              UNION ALL
              SELECT 'AI', d.ai_number, d.ticket_id, t.code,
                     COALESCE(NULLIF(btrim(d.customer_name), ''), t.customer_name),
                     dr.round_no, d.ai_date, d.grand_total,
                     CASE WHEN %s
                       THEN 'AI_WAITING' ELSE 'PAID' END,
                     d.ai_attachment_id, 'REMAINING', t.created_by, {NAME}
                FROM sales.remaining_invoice d
                JOIN sales.ticket t ON t.ticket_id = d.ticket_id
                LEFT JOIN hr.employee e ON e.employee_id = t.created_by
                LEFT JOIN sales.delivery_request dr ON dr.delivery_request_id = d.delivery_request_id
               WHERE d.ai_number IS NOT NULL AND d.status = 'ISSUED'
        """.formatted(DepositNoticeRepository.AI_AWAITING_SQL, th.co.glr.hr.deposit.RemainingInvoiceRepository.aiAwaitingSql("d"))
        .replace("{NAME}", DepositNoticeRepository.PREPARER_NAME_SQL);

    public SalesDocumentsRepository(NamedParameterJdbcTemplate jdbc, TicketRepository tickets, QuietRule quietRule) {
        this.jdbc = jdbc;
        this.tickets = tickets;
        this.quietRule = quietRule;
    }

    /**
     * IV numbers of confirmed delivery rounds (a voided round has its number cleared). Money state, simply:
     * a receipt on the round or a confirmed slip made from the invoice = PAID; else the newest slip made from the invoice
     * (waiting = SLIP_WAITING, sent back = SLIP_SENT); else the issuer's note (AFTER_DELIVERY = PAY_AFTER_DELIVERY,
     * BILLING); else null. AI rows (S9): every ISSUED notice or remaining invoice holding an ai_number, AI_WAITING while no money is
     * confirmed (the same CASE the document lists use for aiAwaitingMoney), else PAID.
     */
    public List<TaxInvoiceRow> taxInvoices(LocalDate from, LocalDate to, String q) {
        StringBuilder sql = new StringBuilder("SELECT * FROM (" + TAX_INVOICE_UNION + ") x WHERE TRUE");
        MapSqlParameterSource params = new MapSqlParameterSource();
        filters(sql, params, from, to, q, "x.doc_date", "x.customer_name", "x.code", "x.number");
        sql.append(" ORDER BY x.doc_date DESC NULLS LAST, x.number DESC LIMIT ").append(LIMIT);
        return jdbc.query(sql.toString(), params, (rs, i) -> new TaxInvoiceRow(rs.getString("kind"),
            rs.getString("number"), rs.getLong("ticket_id"), rs.getString("code"), rs.getString("customer_name"),
            (Integer) rs.getObject("round_no"), localDate(rs.getDate("doc_date")), rs.getBigDecimal("amount"),
            rs.getString("money_state"), (Long) rs.getObject("file_id"),
            (Long) rs.getObject("owner_id"), rs.getString("owner_name")));
    }

    /** The issued import requests of a job (ticket id reference {@code %1$s}): the first number, how many, all numbers for search. */
    private static final String IR_COLUMNS = """
        (SELECT ir.doc_number FROM sales.import_request ir WHERE ir.ticket_id = %1$s AND ir.status = 'ISSUED'
            AND ir.doc_number IS NOT NULL ORDER BY ir.import_request_id LIMIT 1) AS ir_number,
        (SELECT count(*) FROM sales.import_request ir WHERE ir.ticket_id = %1$s AND ir.status = 'ISSUED') AS ir_count,
        (SELECT string_agg(ir.doc_number, ' ') FROM sales.import_request ir WHERE ir.ticket_id = %1$s AND ir.status = 'ISSUED') AS ir_all
        """;

    /** For a payment receipt aliased {@code pr}: the delivery round whose tax invoice it paid ({@code dr}), and the ISSUED deposit
     * notice ({@code dn}) or remaining invoice ({@code rn}) that covers it. The one rule, also read by the เงิน tab and by the AI
     * number a payment holds itself (spec 0037). A compile-time constant, so using it elsewhere loads nothing. */
    public static final String RECEIPT_COVER_JOINS = """
                LEFT JOIN LATERAL (SELECT d.invoice_number, d.invoice_date, d.delivery_request_id, d.invoice_attachment_id
                                     FROM sales.delivery_request d
                                    WHERE pr.kind = 'BALANCE' AND d.ticket_id = pr.ticket_id AND (d.receipt_id = pr.receipt_id
                                       OR EXISTS (SELECT 1 FROM sales.payment_slip s
                                                   WHERE s.receipt_id = pr.receipt_id AND s.status = 'CONFIRMED'
                                                     AND s.ticket_id = d.ticket_id AND s.source_invoice_number = d.invoice_number))
                                    ORDER BY d.delivery_request_id LIMIT 1) dr ON TRUE
                LEFT JOIN LATERAL (SELECT d.deposit_notice_id AS id, d.doc_number, d.ai_number, d.ai_date, d.ai_attachment_id
                                     FROM sales.deposit_notice d
                                    WHERE pr.kind = 'DEPOSIT' AND d.ticket_id = pr.ticket_id AND d.status = 'ISSUED'
                                    ORDER BY (d.deposit_notice_id = pr.deposit_notice_id) DESC, d.version DESC, d.deposit_notice_id DESC
                                    LIMIT 1) dn ON TRUE
                LEFT JOIN LATERAL (SELECT r.id, r.doc_number, r.ai_number, r.ai_date, r.ai_attachment_id
                                     FROM sales.remaining_invoice r
                                    WHERE pr.kind = 'BALANCE' AND r.ticket_id = pr.ticket_id AND r.status = 'ISSUED'
                                      AND r.delivery_request_id IS NOT DISTINCT FROM dr.delivery_request_id
                                    ORDER BY r.id DESC LIMIT 1) rn ON TRUE
        """;

    /** One row per incoming receipt (deposit or balance, THB) on any source, with the number it is filed under: a BALANCE receipt
     * takes the delivery round it paid (its IV number; linked by the round's receipt_id or by the confirmed slip that carried it) and that round's ISSUED remaining invoice; a DEPOSIT receipt takes the job's
     * ISSUED deposit notice (its AI number). {@code express_done_at} is the "ทำใน Express แล้ว" tick. */
    private static final String RECEIPT_SELECT = ("""
              SELECT pr.receipt_id, pr.ticket_id, t.code, t.customer_name, pr.kind, pr.receipt_ref, pr.amount, pr.received_at,
                     (pr.received_at AT TIME ZONE 'Asia/Bangkok')::date AS doc_date,
                     pr.express_done_at, NULLIF(TRIM(CONCAT_WS(' ', xe.first_name_th, xe.last_name_th)), '') AS express_done_by_name,
                     CASE WHEN dr.invoice_number IS NOT NULL THEN 'IV' WHEN COALESCE(dn.ai_number, rn.ai_number, pr.ai_number) IS NOT NULL THEN 'AI' END AS doc_kind,
                     COALESCE(dr.invoice_number, dn.ai_number, rn.ai_number, pr.ai_number) AS doc_number,
                     CASE WHEN dr.invoice_number IS NOT NULL THEN dr.invoice_date WHEN COALESCE(dn.ai_number, rn.ai_number) IS NOT NULL
                          THEN COALESCE(dn.ai_date, rn.ai_date) ELSE pr.ai_date END AS doc_date_of,
                     -- 'receipt' = the payment holds the number, or would (spec 0037); noticeId stays the covering notice's
                     CASE WHEN dr.invoice_number IS NULL AND COALESCE(dn.ai_number, rn.ai_number) IS NULL
                               AND (pr.ai_number IS NOT NULL OR COALESCE(dn.id, rn.id) IS NULL) THEN 'receipt'
                          WHEN dn.id IS NOT NULL THEN 'deposit' WHEN rn.id IS NOT NULL THEN 'remaining' END AS notice_kind,
                     COALESCE(dn.id, rn.id) AS notice_id, COALESCE(dn.ai_number, rn.ai_number, pr.ai_number) AS ai_number,
                     CASE WHEN COALESCE(dn.ai_number, rn.ai_number) IS NOT NULL THEN COALESCE(dn.ai_date, rn.ai_date) ELSE pr.ai_date END AS ai_date,
                     CASE WHEN COALESCE(dn.ai_number, rn.ai_number) IS NOT NULL THEN COALESCE(dn.ai_attachment_id, rn.ai_attachment_id)
                          ELSE pr.ai_attachment_id END AS ai_attachment_id,
                     CASE WHEN dr.invoice_number IS NOT NULL THEN dr.invoice_attachment_id END AS iv_file_id,
                     (pr.kind = 'DEPOSIT' AND dn.id IS NULL AND pr.ai_number IS NULL AND OUTSIDE_DEPOSIT) AS outside_deposit
                FROM sales.payment_receipt pr
                JOIN sales.ticket t ON t.ticket_id = pr.ticket_id
                LEFT JOIN hr.employee xe ON xe.employee_id = pr.express_done_by
        """ + RECEIPT_COVER_JOINS + """
               WHERE pr.kind IN ('DEPOSIT', 'BALANCE') AND pr.currency = 'THB'
        """).replace("OUTSIDE_DEPOSIT", TicketRepository.outsideDepositSql("t"));

    /** The receipts of {@link #RECEIPT_SELECT} plus the IR columns and the job's answered quotation number (the source document
     * of a receipt that holds no AI / IV). COMPLETE = a number or the tick, else AWAITING_NUMBER. */
    private static final String MONEY_RECEIPTS = """
        SELECT * FROM (
          SELECT r.*, COALESCE(r.doc_kind, 'QT') AS doc_type,
                 COALESCE(r.doc_number, qt.number) AS shown_number, qt.quotation_id, qt.legacy,
                 CASE WHEN r.doc_number IS NOT NULL OR r.express_done_at IS NOT NULL OR r.outside_deposit THEN 'COMPLETE' ELSE 'AWAITING_NUMBER' END AS status,
                 r.receipt_ref AS doc_code,
                 IR_COLUMNS
            FROM (SELECT_RECEIPTS) r
            LEFT JOIN LATERAL (SELECT q.number, q.quotation_id, (q.origin IS NULL) AS legacy FROM sales.quotation q
                                WHERE r.doc_number IS NULL AND q.ticket_id = r.ticket_id AND ANSWERED
                                ORDER BY CASE WHEN q.doc_status = 'ACCEPTED' THEN 0 ELSE 1 END,
                                         CASE q.recipient_type WHEN 'BUYER' THEN 0 WHEN 'OWNER' THEN 1 ELSE 2 END,
                                         q.accepted_at DESC NULLS LAST, q.issued_at DESC, q.quotation_id DESC LIMIT 1) qt ON TRUE) x WHERE TRUE
        """.replace("ANSWERED", TicketRepository.ANSWERED_QUOTATION_SQL).replace("IR_COLUMNS", IR_COLUMNS.formatted("r.ticket_id"))
           .replace("SELECT_RECEIPTS", RECEIPT_SELECT);

    /** The AI / IV numbers whose money is not confirmed yet: the {@link #TAX_INVOICE_UNION} rows that are not PAID, minus jobs that are draft or fully paid. */
    private static final String MONEY_DOCUMENTS = """
        SELECT * FROM (
          SELECT u.kind AS doc_type, u.number AS doc_number, u.ticket_id, u.code, u.customer_name, u.doc_date, u.amount,
                 u.money_state, u.file_id, u.src, u.number AS shown_number, NULL::text AS doc_code,
                 IR_COLUMNS
            FROM (UNION) u
           WHERE u.money_state IS DISTINCT FROM 'PAID'
             AND NOT EXISTS (SELECT 1 FROM sales.ticket mt WHERE mt.ticket_id = u.ticket_id
                             AND (mt.status = 'draft' OR mt.payment_status = 'FULLY_PAID' OR mt.sales_stage = 'CLOSED_PAID'))) x WHERE TRUE
        """.replace("UNION", TAX_INVOICE_UNION).replace("IR_COLUMNS", IR_COLUMNS.formatted("u.ticket_id"));

    /** A DOCUMENT row with the source it came from, so a deposit AI can be kept out of the due-date rule. */
    private record Doc(MoneyRow row, String src) {
    }

    /**
     * การรับเงิน: every receipt plus every AI / IV that is recorded but not paid. The counts follow q, from, to and docType
     * (never status, never the cap). A draft or fully paid job has no money to chase, so its documents are not listed. Overdue is {@link TicketRepository#paymentDueStates} only; a deposit AI has no due date.
     * {@code cap} null = every row (the Excel export).
     */
    public Money money(LocalDate from, LocalDate to, String q, String docType, String status, Integer cap) {
        List<MoneyRow> rows = new ArrayList<>(receiptRows(from, to, q, docType));
        List<Doc> docs = documentRows(from, to, q, docType);
        Map<Long, TicketRepository.PaymentDueState> due = tickets.paymentDueStates(
            docs.stream().filter(d -> !"DEPOSIT".equals(d.src())).map(d -> d.row().ticketId()).distinct().toList());
        for (Doc d : docs) {
            var state = "DEPOSIT".equals(d.src()) ? null : due.get(d.row().ticketId());
            rows.add(state == null ? d.row() : d.row().due(state.dueDate(), state.overdue()));
        }
        long waiting = rows.stream().filter(r -> "AWAITING_MONEY".equals(r.status())).count();
        long overdue = rows.stream().filter(MoneyRow::overdue).count();
        long noDue = rows.stream().filter(r -> "AWAITING_MONEY".equals(r.status()) && r.dueDate() == null).count();
        var today = jdbc.queryForMap("""
            SELECT count(*) AS n, COALESCE(SUM(amount), 0) AS total FROM sales.payment_receipt
             WHERE kind IN ('DEPOSIT', 'BALANCE') AND currency = 'THB'
               AND (received_at AT TIME ZONE 'Asia/Bangkok')::date = :today
            """, new MapSqlParameterSource("today", Date.valueOf(quietRule.bangkokToday())));
        MoneyCounts counts = new MoneyCounts(rows.size(), (int) rows.stream().filter(r -> "AWAITING_NUMBER".equals(r.status())).count(),
            (int) waiting, (int) rows.stream().filter(r -> "COMPLETE".equals(r.status())).count(), (int) overdue,
            (int) (waiting - overdue - noDue), (int) noDue, ((Number) today.get("n")).intValue(), (BigDecimal) today.get("total"));
        var out = rows.stream().filter(r -> status == null || status.equals(r.status())).sorted(MONEY_ORDER);
        return new Money((cap == null ? out : out.limit(cap)).toList(), counts);
    }

    /** AWAITING_NUMBER, then AWAITING_MONEY (overdue, then due date ascending, then no due date by date), then COMPLETE. */
    private static final Comparator<MoneyRow> MONEY_ORDER = Comparator
        .comparingInt((MoneyRow r) -> List.of("AWAITING_NUMBER", "AWAITING_MONEY", "COMPLETE").indexOf(r.status()))
        .thenComparingInt(r -> !"AWAITING_MONEY".equals(r.status()) ? 0 : r.overdue() ? 0 : r.dueDate() != null ? 1 : 2)
        .thenComparing(r -> r.dueDate() == null || !"AWAITING_MONEY".equals(r.status()) ? LocalDate.MAX : r.dueDate())
        .thenComparing(MoneyRow::date, Comparator.nullsLast(Comparator.reverseOrder()))
        .thenComparing(r -> r.receiptId() == null ? 0L : -r.receiptId())
        .thenComparing(r -> r.docNumber() == null ? "" : r.docNumber());

    private List<MoneyRow> receiptRows(LocalDate from, LocalDate to, String q, String docType) {
        StringBuilder sql = new StringBuilder(MONEY_RECEIPTS);
        MapSqlParameterSource params = new MapSqlParameterSource();
        moneyFilters(sql, params, from, to, q, docType);
        return jdbc.query(sql.toString(), params, (rs, i) -> {
            var received = rs.getTimestamp("received_at");
            var done = rs.getTimestamp("express_done_at");
            return new MoneyRow("RECEIPT", rs.getString("status"), rs.getString("doc_type"), rs.getString("shown_number"),
                rs.getString("kind"), rs.getLong("ticket_id"), rs.getString("code"), rs.getString("customer_name"),
                rs.getString("ir_number"), rs.getInt("ir_count"), rs.getBigDecimal("amount"), localDate(rs.getDate("doc_date")),
                received == null ? null : received.toInstant(), null, false, null, rs.getLong("receipt_id"),
                rs.getString("doc_code"), done == null ? null : done.toInstant(), rs.getString("express_done_by_name"), (Long) rs.getObject("iv_file_id"),
                localDate(rs.getDate("doc_date_of")), rs.getString("notice_kind"), (Long) rs.getObject("notice_id"),
                rs.getString("ai_number"), localDate(rs.getDate("ai_date")), (Long) rs.getObject("ai_attachment_id"),
                (Long) rs.getObject("quotation_id"), rs.getBoolean("outside_deposit"), (Boolean) rs.getObject("legacy"));
        });
    }

    private List<Doc> documentRows(LocalDate from, LocalDate to, String q, String docType) {
        StringBuilder sql = new StringBuilder(MONEY_DOCUMENTS);
        MapSqlParameterSource params = new MapSqlParameterSource();
        moneyFilters(sql, params, from, to, q, docType);
        return jdbc.query(sql.toString(), params, (rs, i) -> new Doc(new MoneyRow("DOCUMENT", "AWAITING_MONEY",
            rs.getString("doc_type"), rs.getString("doc_number"), null, rs.getLong("ticket_id"), rs.getString("code"),
            rs.getString("customer_name"), rs.getString("ir_number"), rs.getInt("ir_count"), rs.getBigDecimal("amount"),
            localDate(rs.getDate("doc_date")), null, null, false, rs.getString("money_state"), null, null, null, null,
            (Long) rs.getObject("file_id"), null, noticeKind(rs.getString("src")), null, null, null, null, null, false, null), rs.getString("src")));
    }

    /** A DOCUMENT row's noticeKind, from where its number came from; a delivery IV has none. */
    private static String noticeKind(String src) {
        return switch (src) {
            case "DEPOSIT" -> "deposit";
            case "REMAINING" -> "remaining";
            default -> null;
        };
    }

    private static void moneyFilters(StringBuilder sql, MapSqlParameterSource params, LocalDate from, LocalDate to, String q,
                                     String docType) {
        filters(sql, params, from, to, q, "x.doc_date", "x.customer_name", "x.code", "x.shown_number", "x.doc_code", "x.ir_all");
        if (docType != null) {
            sql.append(" AND x.doc_type = :docType");
            params.addValue("docType", docType);
        }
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
