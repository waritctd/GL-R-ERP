package th.co.glr.hr.goodsloan;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import th.co.glr.hr.goodsloan.GoodsLoanDtos.HistoryRow;
import th.co.glr.hr.goodsloan.GoodsLoanDtos.Line;
import th.co.glr.hr.goodsloan.GoodsLoanDtos.LoanDto;
import th.co.glr.hr.goodsloan.GoodsLoanDtos.LoanRequest;
import th.co.glr.hr.goodsloan.GoodsLoanDtos.Row;
import th.co.glr.hr.goodsloan.GoodsLoanDtos.State;
import th.co.glr.hr.goodsloan.WarehousePapers.Reader;

@Repository
public class GoodsLoanRepository {
    /** What came back on a loan line {@code l}: every return that is not cancelled, damaged pieces included. */
    private static final String RETURNED = """
        COALESCE((SELECT sum(rl.qty_good + rl.qty_damaged) FROM sales.goods_return_line rl
                    JOIN sales.goods_return r USING (goods_return_id)
                   WHERE rl.goods_loan_line_id = l.goods_loan_line_id AND r.status = 'ISSUED'), 0)
        """;

    /** Every loan the reader may see, with its totals and what is still out (0 once closed or cancelled). */
    private static final String VISIBLE = """
        WITH loan AS (
            SELECT g.*, t.code AS ticket_code, s.lent, s.returned, s.line_count,
                   CASE WHEN g.status = 'ISSUED' THEN s.lent - s.returned ELSE 0 END AS out_qty
              FROM sales.goods_loan g
              LEFT JOIN sales.ticket t ON t.ticket_id = g.ticket_id
              CROSS JOIN LATERAL (SELECT sum(l.qty_lent) AS lent, sum(%s) AS returned, count(*) AS line_count
                                    FROM sales.goods_loan_line l WHERE l.goods_loan_id = g.goods_loan_id) s
             WHERE %s)
        """.formatted(RETURNED, Reader.SQL);

    static String name(String alias) {
        return "NULLIF(btrim(CONCAT_WS(' ', " + alias + ".first_name_th, " + alias + ".last_name_th)), '')";
    }

    private final NamedParameterJdbcTemplate jdbc;

    public GoodsLoanRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** A paper found by the form's key. */
    record Sent(long id, String requestHash) {}

    Optional<Sent> findByClientKey(UUID clientKey) {
        return jdbc.query("SELECT goods_loan_id, request_hash FROM sales.goods_loan WHERE client_key = :key",
            Map.of("key", clientKey), (rs, n) -> new Sent(rs.getLong(1), rs.getString(2))).stream().findFirst();
    }

    /** The loan as every write sees it, with its row locked: taken before the ledger locks any model. */
    record Locked(long id, String docNumber, String status, LocalDate loanedOn, LocalDate dueOn, Long stockEventId, BigDecimal lent,
                  BigDecimal returned) {
        BigDecimal unreturned() {
            return lent.subtract(returned);
        }
    }

    Optional<Locked> lock(long id) {
        // Lock first, add up second: the sums must be read after another return has let go of the row.
        if (jdbc.queryForList("SELECT goods_loan_id FROM sales.goods_loan WHERE goods_loan_id = :id FOR UPDATE", Map.of("id", id)).isEmpty()) {
            return Optional.empty();
        }
        return jdbc.query("SELECT g.goods_loan_id, g.doc_number, g.status, g.loaned_on, g.due_on, g.stock_event_id, sum(l.qty_lent), sum("
            + RETURNED + ") FROM sales.goods_loan g JOIN sales.goods_loan_line l USING (goods_loan_id)"
            + " WHERE g.goods_loan_id = :id GROUP BY g.goods_loan_id", Map.of("id", id), (rs, n) -> new Locked(rs.getLong(1),
                rs.getString(2), rs.getString(3), rs.getObject(4, LocalDate.class), rs.getObject(5, LocalDate.class),
                (Long) rs.getObject(6), rs.getBigDecimal(7), rs.getBigDecimal(8))).stream().findFirst();
    }

    record Amounts(BigDecimal net, BigDecimal vat, BigDecimal total) {}

    long insert(String docNumber, String hash, LoanRequest r, String borrowerName, Amounts a, long issuedBy) {
        return jdbc.queryForObject("""
            INSERT INTO sales.goods_loan (doc_number, client_key, request_hash, ticket_id, borrower_id, borrower_name, borrower_phone,
                holder_kind, customer_code, holder_name, address, contact_name, qt_number, reference, stock_place_id, loaned_on,
                original_due_on, due_on, note, net_amount, vat_amount, total_amount, issued_by)
            VALUES (:no, :key, :hash, :ticket, :borrower, :borrowerName, :phone, :kind, :code, :holder, :address, :contact, :qt, :ref,
                :place, :on, :due, :due, :note, :net, :vat, :total, :by)
            RETURNING goods_loan_id
            """, new MapSqlParameterSource("no", docNumber).addValue("key", r.clientKey()).addValue("hash", hash)
            .addValue("ticket", r.ticketId()).addValue("borrower", r.borrowerId()).addValue("borrowerName", borrowerName)
            .addValue("phone", r.borrowerPhone()).addValue("kind", r.holderKind()).addValue("code", r.customerCode())
            .addValue("holder", r.holderName()).addValue("address", r.address()).addValue("contact", r.contactName())
            .addValue("qt", r.qtNumber()).addValue("ref", r.reference()).addValue("place", r.stockPlaceId())
            .addValue("on", r.loanedOn()).addValue("due", r.dueOn()).addValue("note", r.note()).addValue("net", a.net())
            .addValue("vat", a.vat()).addValue("total", a.total()).addValue("by", issuedBy), Long.class);
    }

    void insertLine(long loanId, int lineNo, GoodsLoanDtos.LineInput l, BigDecimal amount) {
        jdbc.update("""
            INSERT INTO sales.goods_loan_line (goods_loan_id, line_no, stock_model_id, item_code, description, qty_requested, qty_lent,
                unit_price, amount, line_note)
            VALUES (:id, :n, :model, :code, :descr, :asked, :lent, :price, :amount, :note)
            """, new MapSqlParameterSource("id", loanId).addValue("n", lineNo).addValue("model", l.stockModelId())
            .addValue("code", l.itemCode()).addValue("descr", l.description()).addValue("asked", l.qtyRequested())
            .addValue("lent", l.qtyLent()).addValue("price", l.unitPrice()).addValue("amount", amount).addValue("note", l.note()));
    }

    void setStockEvent(long id, long eventId) {
        jdbc.update("UPDATE sales.goods_loan SET stock_event_id = :event WHERE goods_loan_id = :id", Map.of("id", id, "event", eventId));
    }

    void setStatus(long id, String status) {
        jdbc.update("UPDATE sales.goods_loan SET status = :status WHERE goods_loan_id = :id", Map.of("id", id, "status", status));
    }

    void setDueOn(long id, LocalDate dueOn) {
        jdbc.update("UPDATE sales.goods_loan SET due_on = :due WHERE goods_loan_id = :id", Map.of("id", id, "due", dueOn));
    }

    void cancel(long id, String reason, long by) {
        jdbc.update("""
            UPDATE sales.goods_loan SET status = 'CANCELLED', cancelled_by = :by, cancelled_at = now(), cancel_reason = :reason
             WHERE goods_loan_id = :id
            """, Map.of("id", id, "by", by, "reason", reason));
    }

    void log(long loanId, String kind, LocalDate oldDue, LocalDate newDue, String writeOffKind, BigDecimal qty, String reason, long actorId) {
        jdbc.update("""
            INSERT INTO sales.goods_loan_log (goods_loan_id, kind, old_due_on, new_due_on, write_off_kind, qty, reason, actor_id)
            VALUES (:id, :kind, :old, :new, :writeOff, :qty, :reason, :actor)
            """, new MapSqlParameterSource("id", loanId).addValue("kind", kind).addValue("old", oldDue).addValue("new", newDue)
            .addValue("writeOff", writeOffKind).addValue("qty", qty).addValue("reason", reason).addValue("actor", actorId));
    }

    /** The numbers of the returns that still count on a loan. */
    List<String> activeReturns(long loanId) {
        return jdbc.queryForList("SELECT doc_number FROM sales.goods_return WHERE goods_loan_id = :id AND status = 'ISSUED' ORDER BY doc_number",
            Map.of("id", loanId), String.class);
    }

    boolean exists(long id) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM sales.goods_loan WHERE goods_loan_id = :id)",
            Map.of("id", id), Boolean.class));
    }

    Optional<LoanDto> find(long id, Reader reader, LocalDate today) {
        List<Line> lines = lines(id);
        List<HistoryRow> history = history(id);
        return jdbc.query(VISIBLE + "SELECT loan.*, p.name AS place_name, " + name("ib") + " AS issued_name, " + name("cb") + """
             AS cancelled_name,
                   EXISTS (SELECT 1 FROM sales.goods_return r WHERE r.goods_loan_id = loan.goods_loan_id AND r.status = 'ISSUED') AS has_return
              FROM loan
              JOIN sales.stock_place p USING (stock_place_id)
              LEFT JOIN hr.employee ib ON ib.employee_id = loan.issued_by
              LEFT JOIN hr.employee cb ON cb.employee_id = loan.cancelled_by
             WHERE loan.goods_loan_id = :id
            """, reader.params().addValue("id", id), (rs, n) -> {
                BigDecimal out = rs.getBigDecimal("out_qty");
                BigDecimal lent = rs.getBigDecimal("lent");
                BigDecimal returned = rs.getBigDecimal("returned");
                LocalDate due = date(rs, "due_on");
                int late = daysLate(out, due, today);
                String status = rs.getString("status");
                return new LoanDto(id, rs.getString("doc_number"), status, State.of(status, out, late), late,
                    (Long) rs.getObject("ticket_id"), rs.getString("ticket_code"), rs.getLong("borrower_id"),
                    rs.getString("borrower_name"), rs.getString("borrower_phone"), rs.getString("holder_kind"),
                    rs.getString("customer_code"), rs.getString("holder_name"), rs.getString("address"), rs.getString("contact_name"),
                    rs.getString("qt_number"), rs.getString("reference"), rs.getLong("stock_place_id"), rs.getString("place_name"),
                    date(rs, "loaned_on"), date(rs, "original_due_on"), due, rs.getString("note"), lines, lent, returned,
                    GoodsLoanDtos.WRITTEN_OFF.equals(status) ? lent.subtract(returned) : BigDecimal.ZERO, out,
                    rs.getBigDecimal("net_amount"), rs.getBigDecimal("vat_amount"), rs.getBigDecimal("total_amount"),
                    rs.getBoolean("has_return"), history, rs.getString("issued_name"), instant(rs, "issued_at"),
                    rs.getString("cancelled_name"), instant(rs, "cancelled_at"), rs.getString("cancel_reason"));
            }).stream().findFirst();
    }

    List<Line> lines(long loanId) {
        return jdbc.query("SELECT l.*, g.status, " + RETURNED + """
             AS returned
              FROM sales.goods_loan_line l JOIN sales.goods_loan g USING (goods_loan_id)
             WHERE l.goods_loan_id = :id ORDER BY l.line_no
            """, Map.of("id", loanId), (rs, n) -> {
                BigDecimal left = rs.getBigDecimal("qty_lent").subtract(rs.getBigDecimal("returned"));
                String status = rs.getString("status");
                return new Line(rs.getLong("goods_loan_line_id"), rs.getInt("line_no"), (Long) rs.getObject("stock_model_id"),
                    rs.getString("item_code"), rs.getString("description"), rs.getBigDecimal("qty_requested"),
                    rs.getBigDecimal("qty_lent"), rs.getBigDecimal("unit_price"), rs.getBigDecimal("amount"), rs.getString("line_note"),
                    rs.getBigDecimal("returned"), GoodsLoanDtos.WRITTEN_OFF.equals(status) ? left : BigDecimal.ZERO,
                    GoodsLoanDtos.ISSUED.equals(status) ? left : BigDecimal.ZERO);
            });
    }

    /** The paper's own issue and cancel, its returns, and the log, newest first. */
    private List<HistoryRow> history(long loanId) {
        String returnQty = "(SELECT sum(rl.qty_good + rl.qty_damaged) FROM sales.goods_return_line rl WHERE rl.goods_return_id = r.goods_return_id)";
        String returnStock = "(SELECT COALESCE(sum(rl.qty_good), 0) FROM sales.goods_return_line rl"
            + " WHERE rl.goods_return_id = r.goods_return_id AND rl.stock_model_id IS NOT NULL)";
        String lent = "(SELECT sum(l.qty_lent) FROM sales.goods_loan_line l WHERE l.goods_loan_id = g.goods_loan_id)";
        String lentStock = "(SELECT COALESCE(sum(l.qty_lent), 0) FROM sales.goods_loan_line l"
            + " WHERE l.goods_loan_id = g.goods_loan_id AND l.stock_model_id IS NOT NULL)";
        return jdbc.query("""
            SELECT h.*, """ + name("e") + """
             AS actor, p.name AS place_name
              FROM (
                SELECT 0 AS ord, 'ISSUED' AS kind, g.issued_at AS at, g.issued_by AS actor_id, NULL::text AS reason, """ + lent + """
             AS qty,
                       NULL::date AS old_due_on, NULL::date AS new_due_on, NULL::text AS write_off_kind, NULL::bigint AS return_id,
                       NULL::text AS return_number, g.stock_place_id AS place_id, -""" + lentStock + """
             AS stock_delta
                  FROM sales.goods_loan g WHERE g.goods_loan_id = :id
                UNION ALL
                SELECT 9, 'CANCELLED', g.cancelled_at, g.cancelled_by, g.cancel_reason, """ + lent + """
            , NULL, NULL, NULL, NULL, NULL, g.stock_place_id, """ + lentStock + """

                  FROM sales.goods_loan g WHERE g.goods_loan_id = :id AND g.status = 'CANCELLED'
                UNION ALL
                SELECT 3, x.kind, x.created_at, x.actor_id, x.reason, x.qty, x.old_due_on, x.new_due_on, x.write_off_kind, NULL, NULL, NULL, 0
                  FROM sales.goods_loan_log x WHERE x.goods_loan_id = :id
                UNION ALL
                SELECT 1, 'RETURNED', r.issued_at, r.issued_by, r.note, """ + returnQty + """
            , NULL, NULL, NULL, r.goods_return_id, r.doc_number, r.stock_place_id, """ + returnStock + """

                  FROM sales.goods_return r WHERE r.goods_loan_id = :id
                UNION ALL
                SELECT 2, 'RETURN_CANCELLED', r.cancelled_at, r.cancelled_by, r.cancel_reason, """ + returnQty + """
            , NULL, NULL, NULL, r.goods_return_id, r.doc_number, r.stock_place_id, -""" + returnStock + """

                  FROM sales.goods_return r WHERE r.goods_loan_id = :id AND r.status = 'CANCELLED'
              ) h
              LEFT JOIN hr.employee e ON e.employee_id = h.actor_id
              LEFT JOIN sales.stock_place p ON p.stock_place_id = h.place_id
             ORDER BY h.at DESC, h.ord DESC
            """, Map.of("id", loanId), (rs, n) -> new HistoryRow(rs.getString("kind"), instant(rs, "at"), rs.getString("actor"),
                rs.getString("reason"), rs.getBigDecimal("qty"), date(rs, "old_due_on"), date(rs, "new_due_on"),
                rs.getString("write_off_kind"), (Long) rs.getObject("return_id"), rs.getString("return_number"),
                rs.getString("place_name"), rs.getBigDecimal("stock_delta")));
    }

    /** {@code view}: out (late ones included), overdue, or all. The two counts ignore the search, the งาน and the dates. */
    GoodsLoanDtos.Page list(String view, String q, Long ticketId, LocalDate from, LocalDate to, int page, int size, Reader reader,
                            LocalDate today) {
        var p = reader.params().addValue("today", today).addValue("limit", size).addValue("offset", (long) page * size);
        List<String> where = new ArrayList<>(List.of("TRUE"));
        if (!"all".equals(view)) {
            where.add("out_qty > 0" + ("overdue".equals(view) ? " AND due_on < :today" : ""));
        }
        if (!WarehousePapers.blank(q)) {
            where.add("""
                (doc_number ILIKE :q OR borrower_name ILIKE :q OR holder_name ILIKE :q OR ticket_code ILIKE :q
                 OR EXISTS (SELECT 1 FROM sales.goods_loan_line l WHERE l.goods_loan_id = loan.goods_loan_id
                               AND (l.item_code ILIKE :q OR l.description ILIKE :q)))""");
            p.addValue("q", WarehousePapers.likePattern(q));
        }
        if (ticketId != null) {
            where.add("ticket_id = :ticket");
            p.addValue("ticket", ticketId);
        }
        if (from != null) {
            where.add("loaned_on >= :from");
            p.addValue("from", from);
        }
        if (to != null) {
            where.add("loaned_on <= :to");
            p.addValue("to", to);
        }
        String cond = String.join(" AND ", where);
        int[] counts = jdbc.queryForObject(VISIBLE + "SELECT count(*) FILTER (WHERE " + cond + "), count(*) FILTER (WHERE out_qty > 0),"
            + " count(*) FILTER (WHERE out_qty > 0 AND due_on < :today) FROM loan", p,
            (rs, n) -> new int[] {rs.getInt(1), rs.getInt(2), rs.getInt(3)});
        String order = "all".equals(view) ? "goods_loan_id DESC" : "due_on, goods_loan_id";
        List<Row> rows = jdbc.query(VISIBLE + "SELECT * FROM loan WHERE " + cond + " ORDER BY " + order + " LIMIT :limit OFFSET :offset", p,
            (rs, n) -> {
                BigDecimal out = rs.getBigDecimal("out_qty");
                LocalDate due = date(rs, "due_on");
                int late = daysLate(out, due, today);
                return new Row(rs.getLong("goods_loan_id"), rs.getString("doc_number"), State.of(rs.getString("status"), out, late),
                    date(rs, "loaned_on"), rs.getString("borrower_name"), rs.getString("holder_kind"), rs.getString("holder_name"),
                    (Long) rs.getObject("ticket_id"), rs.getString("ticket_code"), rs.getInt("line_count"), rs.getBigDecimal("lent"),
                    rs.getBigDecimal("returned"), out, due, late);
            });
        return new GoodsLoanDtos.Page(rows, counts[0], page, size, counts[1], counts[2]);
    }

    // ── pickers (the manager's form) ───────────────────────────────────────────────────────

    /** Up to 30 งาน, newest first, with what a paper is filled from. The quotation is the newest one the customer was given. */
    List<GoodsLoanDtos.JobChoice> jobs(String q, boolean forLoan) {
        var p = new MapSqlParameterSource();
        String filter = "";
        if (!WarehousePapers.blank(q)) {
            filter = " AND (t.code ILIKE :q OR t.customer_name ILIKE :q OR c.name ILIKE :q OR c.customer_code ILIKE :q OR p.name ILIKE :q OR qt.number ILIKE :q)";
            p.addValue("q", WarehousePapers.likePattern(q));
        }
        return jdbc.query("""
            SELECT t.ticket_id, t.code, p.name AS project, c.customer_code, COALESCE(c.name, t.customer_name) AS customer,
                   COALESCE(NULLIF(btrim(CONCAT_WS(' ', c.address_line, c.subdistrict_name_th, c.district_name_th, c.province_name_th,
                                                   c.postal_code)), ''), NULLIF(c.legacy_address, ''), NULLIF(c.address, '')) AS address,
                   NULLIF(btrim(CONCAT_WS(' ', ct.first_name, ct.last_name, ct.phone)), '') AS contact, qt.number AS qt, inv.invoice_number
              FROM sales.ticket t
              LEFT JOIN customers.customer c ON c.customer_id = t.customer_id
              LEFT JOIN customers.project p ON p.project_id = t.project_id
              LEFT JOIN customers.contact ct ON ct.contact_id = t.contact_id
              LEFT JOIN LATERAL (SELECT q.number FROM sales.quotation q
                                  WHERE q.ticket_id = t.ticket_id AND (q.doc_status IN ('ISSUED', 'SENT', 'ACCEPTED')
                                        OR (q.origin = 'DEAL_DIRECT' AND q.doc_status = 'APPROVED'))
                                  ORDER BY q.issued_at DESC NULLS LAST, q.quotation_id DESC LIMIT 1) qt ON TRUE
              LEFT JOIN LATERAL (SELECT r.invoice_number FROM sales.delivery_request r
                                  WHERE r.ticket_id = t.ticket_id AND r.invoice_number IS NOT NULL
                                  ORDER BY r.delivery_request_id DESC LIMIT 1) inv ON TRUE
             WHERE\s""" + WarehousePapers.openJobSql(forLoan) + filter + " ORDER BY t.ticket_id DESC LIMIT 30", p,
            (rs, n) -> new GoodsLoanDtos.JobChoice(rs.getLong("ticket_id"), rs.getString("code"), rs.getString("project"),
                rs.getString("customer_code"), rs.getString("customer"), rs.getString("address"), rs.getString("contact"),
                rs.getString("qt"), rs.getString("invoice_number")));
    }

    List<GoodsLoanDtos.BorrowerChoice> borrowers(String q) {
        return jdbc.query("SELECT e.employee_id, " + name("e") + " AS name, NULLIF(btrim(e.phone), '') FROM hr.employee e WHERE e.is_active AND "
                + name("e") + " ILIKE :q ORDER BY 2, 1 LIMIT 30", Map.of("q", WarehousePapers.likePattern(q == null ? "" : q)),
            (rs, n) -> new GoodsLoanDtos.BorrowerChoice(rs.getLong(1), rs.getString(2), rs.getString(3)));
    }

    Optional<String> activeEmployeeName(long id) {
        return jdbc.query("SELECT " + name("e") + " FROM hr.employee e WHERE e.employee_id = :id AND e.is_active", Map.of("id", id),
            (rs, n) -> Optional.ofNullable(rs.getString(1)).orElse("")).stream().filter(s -> !s.isBlank()).findFirst();
    }

    List<GoodsLoanDtos.PlaceChoice> places() {
        return jdbc.query("""
            SELECT stock_place_id, name, kind FROM sales.stock_place
             WHERE archived_at IS NULL AND kind IN ('WAREHOUSE', 'SHOWROOM') ORDER BY sort_order, name
            """, Map.of(), (rs, n) -> new GoodsLoanDtos.PlaceChoice(rs.getLong(1), rs.getString(2), rs.getString(3)));
    }

    /** Models in use, the ones that have something at the place first. */
    List<GoodsLoanDtos.ModelChoice> models(String q, long placeId) {
        return jdbc.query("""
            SELECT m.stock_model_id, NULLIF(btrim(m.code), ''), m.name, NULLIF(btrim(m.size_label), ''), COALESCE(o.qty, 0) AS qty
              FROM sales.stock_model m
              LEFT JOIN sales.stock_on_hand o ON o.stock_model_id = m.stock_model_id AND o.stock_place_id = :place
             WHERE m.archived_at IS NULL AND (m.code ILIKE :q OR m.name ILIKE :q OR m.brand ILIKE :q)
             ORDER BY (COALESCE(o.qty, 0) > 0) DESC, m.code, m.name LIMIT 30
            """, Map.of("place", placeId, "q", WarehousePapers.likePattern(q == null ? "" : q)),
            (rs, n) -> new GoodsLoanDtos.ModelChoice(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getBigDecimal(5)));
    }

    static int daysLate(BigDecimal out, LocalDate due, LocalDate today) {
        return out.signum() > 0 && due.isBefore(today) ? (int) ChronoUnit.DAYS.between(due, today) : 0;
    }

    static LocalDate date(ResultSet rs, String column) throws SQLException {
        return rs.getObject(column, LocalDate.class);
    }

    static Instant instant(ResultSet rs, String column) throws SQLException {
        Timestamp t = rs.getTimestamp(column);
        return t == null ? null : t.toInstant();
    }
}
