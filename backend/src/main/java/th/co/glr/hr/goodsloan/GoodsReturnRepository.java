package th.co.glr.hr.goodsloan;

import static th.co.glr.hr.goodsloan.GoodsLoanRepository.date;
import static th.co.glr.hr.goodsloan.GoodsLoanRepository.instant;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import th.co.glr.hr.goodsloan.GoodsLoanRepository.Sent;
import th.co.glr.hr.goodsloan.GoodsReturnDtos.Line;
import th.co.glr.hr.goodsloan.GoodsReturnDtos.LineInput;
import th.co.glr.hr.goodsloan.GoodsReturnDtos.ReturnDto;
import th.co.glr.hr.goodsloan.GoodsReturnDtos.ReturnRequest;
import th.co.glr.hr.goodsloan.GoodsReturnDtos.Row;
import th.co.glr.hr.goodsloan.WarehousePapers.Reader;

@Repository
public class GoodsReturnRepository {
    /** Every return the reader may see: the ones of their งาน and of the loans they borrowed. */
    private static final String VISIBLE = """
        WITH ret AS (
            SELECT r.*, g.doc_number AS loan_number, t.code AS ticket_code, s.good, s.damaged, s.stocked
              FROM sales.goods_return r
              LEFT JOIN sales.goods_loan g ON g.goods_loan_id = r.goods_loan_id
              LEFT JOIN sales.ticket t ON t.ticket_id = r.ticket_id
              CROSS JOIN LATERAL (SELECT sum(l.qty_good) AS good, sum(l.qty_damaged) AS damaged,
                                         COALESCE(sum(l.qty_good) FILTER (WHERE l.stock_model_id IS NOT NULL), 0) AS stocked
                                    FROM sales.goods_return_line l WHERE l.goods_return_id = r.goods_return_id) s
             WHERE %s)
        """.formatted(Reader.SQL);

    private final NamedParameterJdbcTemplate jdbc;

    public GoodsReturnRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    Optional<Sent> findByClientKey(UUID clientKey) {
        return jdbc.query("SELECT goods_return_id, request_hash FROM sales.goods_return WHERE client_key = :key",
            Map.of("key", clientKey), (rs, n) -> new Sent(rs.getLong(1), rs.getString(2))).stream().findFirst();
    }

    /** The loan a return belongs to, read before any lock: it never changes. Empty when there is no such return. */
    Optional<Optional<Long>> loanOf(long id) {
        return jdbc.query("SELECT goods_loan_id FROM sales.goods_return WHERE goods_return_id = :id", Map.of("id", id),
            (rs, n) -> Optional.ofNullable((Long) rs.getObject(1))).stream().findFirst();
    }

    record Locked(long id, String docNumber, String status, Long stockEventId) {}

    Locked lock(long id) {
        return jdbc.queryForObject("""
            SELECT goods_return_id, doc_number, status, stock_event_id FROM sales.goods_return WHERE goods_return_id = :id FOR UPDATE
            """, Map.of("id", id), (rs, n) -> new Locked(rs.getLong(1), rs.getString(2), rs.getString(3), (Long) rs.getObject(4)));
    }

    long insert(String docNumber, String hash, ReturnRequest r, long issuedBy) {
        return jdbc.queryForObject("""
            INSERT INTO sales.goods_return (doc_number, client_key, request_hash, source, goods_loan_id, ticket_id, customer_code,
                customer_name, address, contact_name, returned_by_name, stock_place_id, returned_on, note, issued_by)
            VALUES (:no, :key, :hash, :source, :loan, :ticket, :code, :customer, :address, :contact, :by_name, :place, :on, :note, :by)
            RETURNING goods_return_id
            """, new MapSqlParameterSource("no", docNumber).addValue("key", r.clientKey()).addValue("hash", hash)
            .addValue("source", r.source()).addValue("loan", r.loanId()).addValue("ticket", r.ticketId())
            .addValue("code", r.customerCode()).addValue("customer", r.customerName()).addValue("address", r.address())
            .addValue("contact", r.contactName()).addValue("by_name", r.returnedByName()).addValue("place", r.stockPlaceId())
            .addValue("on", r.returnedOn()).addValue("note", r.note()).addValue("by", issuedBy), Long.class);
    }

    void insertLine(long returnId, int lineNo, LineInput l) {
        jdbc.update("""
            INSERT INTO sales.goods_return_line (goods_return_id, line_no, goods_loan_line_id, stock_model_id, item_code, description,
                qty_good, qty_damaged, reason)
            VALUES (:id, :n, :loanLine, :model, :code, :descr, :good, :damaged, :reason)
            """, new MapSqlParameterSource("id", returnId).addValue("n", lineNo).addValue("loanLine", l.goodsLoanLineId())
            .addValue("model", l.stockModelId()).addValue("code", l.itemCode()).addValue("descr", l.description())
            .addValue("good", l.qtyGood()).addValue("damaged", l.qtyDamaged()).addValue("reason", l.reason()));
    }

    void setStockEvent(long id, long eventId) {
        jdbc.update("UPDATE sales.goods_return SET stock_event_id = :event WHERE goods_return_id = :id", Map.of("id", id, "event", eventId));
    }

    void cancel(long id, String reason, long by) {
        jdbc.update("""
            UPDATE sales.goods_return SET status = 'CANCELLED', cancelled_by = :by, cancelled_at = now(), cancel_reason = :reason
             WHERE goods_return_id = :id
            """, Map.of("id", id, "by", by, "reason", reason));
    }

    /** {@code withStock}: also what each model has at the paper's place now, for the manager. */
    Optional<ReturnDto> find(long id, Reader reader, boolean withStock) {
        List<Line> lines = lines(id, withStock);
        return jdbc.query(VISIBLE + "SELECT ret.*, p.name AS place_name, " + GoodsLoanRepository.name("ib") + " AS issued_name, "
                + GoodsLoanRepository.name("cb") + """
             AS cancelled_name
              FROM ret
              JOIN sales.stock_place p USING (stock_place_id)
              LEFT JOIN hr.employee ib ON ib.employee_id = ret.issued_by
              LEFT JOIN hr.employee cb ON cb.employee_id = ret.cancelled_by
             WHERE ret.goods_return_id = :id
            """, reader.params().addValue("id", id), (rs, n) -> new ReturnDto(id, rs.getString("doc_number"), rs.getString("status"),
                rs.getString("source"), (Long) rs.getObject("goods_loan_id"), rs.getString("loan_number"),
                (Long) rs.getObject("ticket_id"), rs.getString("ticket_code"), rs.getString("customer_code"),
                rs.getString("customer_name"), rs.getString("address"), rs.getString("contact_name"), rs.getString("returned_by_name"),
                rs.getLong("stock_place_id"), rs.getString("place_name"), date(rs, "returned_on"), rs.getString("note"), lines,
                rs.getBigDecimal("good"), rs.getBigDecimal("damaged"), rs.getString("issued_name"), instant(rs, "issued_at"),
                rs.getString("cancelled_name"), instant(rs, "cancelled_at"), rs.getString("cancel_reason"))).stream().findFirst();
    }

    private List<Line> lines(long id, boolean withStock) {
        return jdbc.query("""
            SELECT l.*, CASE WHEN l.stock_model_id IS NOT NULL THEN COALESCE(o.qty, 0) END AS at_place
              FROM sales.goods_return_line l
              JOIN sales.goods_return r USING (goods_return_id)
              LEFT JOIN sales.stock_on_hand o ON o.stock_model_id = l.stock_model_id AND o.stock_place_id = r.stock_place_id
             WHERE l.goods_return_id = :id ORDER BY l.line_no
            """, Map.of("id", id), (rs, n) -> new Line(rs.getInt("line_no"), (Long) rs.getObject("goods_loan_line_id"),
                (Long) rs.getObject("stock_model_id"), rs.getString("item_code"), rs.getString("description"),
                rs.getBigDecimal("qty_good"), rs.getBigDecimal("qty_damaged"), rs.getString("reason"),
                withStock ? rs.getBigDecimal("at_place") : null));
    }

    boolean exists(long id) {
        return loanOf(id).isPresent();
    }

    GoodsReturnDtos.Page list(String q, Long loanId, Long ticketId, LocalDate from, LocalDate to, int page, int size, Reader reader) {
        var p = reader.params().addValue("limit", size).addValue("offset", (long) page * size);
        List<String> where = new ArrayList<>(List.of("TRUE"));
        if (!WarehousePapers.blank(q)) {
            where.add("""
                (doc_number ILIKE :q OR loan_number ILIKE :q OR customer_name ILIKE :q OR ticket_code ILIKE :q
                 OR EXISTS (SELECT 1 FROM sales.goods_return_line l WHERE l.goods_return_id = ret.goods_return_id
                               AND (l.item_code ILIKE :q OR l.description ILIKE :q)))""");
            p.addValue("q", WarehousePapers.likePattern(q));
        }
        if (loanId != null) {
            where.add("goods_loan_id = :loan");
            p.addValue("loan", loanId);
        }
        if (ticketId != null) {
            where.add("ticket_id = :ticket");
            p.addValue("ticket", ticketId);
        }
        if (from != null) {
            where.add("returned_on >= :from");
            p.addValue("from", from);
        }
        if (to != null) {
            where.add("returned_on <= :to");
            p.addValue("to", to);
        }
        String cond = String.join(" AND ", where);
        int total = jdbc.queryForObject(VISIBLE + "SELECT count(*) FROM ret WHERE " + cond, p, Integer.class);
        List<Row> rows = jdbc.query(VISIBLE + "SELECT * FROM ret WHERE " + cond + " ORDER BY goods_return_id DESC LIMIT :limit OFFSET :offset",
            p, (rs, n) -> new Row(rs.getLong("goods_return_id"), rs.getString("doc_number"), rs.getString("status"),
                rs.getString("source"), date(rs, "returned_on"), (Long) rs.getObject("goods_loan_id"), rs.getString("loan_number"),
                rs.getString("customer_name"), (Long) rs.getObject("ticket_id"), rs.getString("ticket_code"),
                rs.getBigDecimal("good"), rs.getBigDecimal("damaged"), rs.getBigDecimal("stocked")));
        return new GoodsReturnDtos.Page(rows, total, page, size);
    }

    /** The good stock pieces of a paper. */
    static boolean movesStock(LineInput l) {
        return l.stockModelId() != null && l.qtyGood().compareTo(BigDecimal.ZERO) > 0;
    }
}
