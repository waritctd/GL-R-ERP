package th.co.glr.hr.goodsissue;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Repository;
import th.co.glr.hr.goodsissue.GoodsIssueDtos.GoodsIssueDto;
import th.co.glr.hr.goodsissue.GoodsIssueDtos.Line;
import th.co.glr.hr.goodsissue.GoodsIssueDtos.Row;

@Repository
public class GoodsIssueRepository {
    private final NamedParameterJdbcTemplate jdbc;

    public GoodsIssueRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** The job a ใบจ่าย hangs on: its ticket and state, and what the form is filled from. */
    public record JobRow(long requestId, long ticketId, String ticketCode, int roundNo, String status, String shipStatus,
                         String quotationNumber, String invoiceNumber, String customerName, String customerTaxId,
                         String customerAddress, String contactsJson, String ownerName,
                         /** Of the round's own quotation; null when the round names none. */ String quotationLanguage) {}

    public Optional<JobRow> job(long requestId) {
        return jdbc.query("""
            SELECT r.delivery_request_id, r.ticket_id, t.code, r.round_no, r.status, r.ship_status,
                   q.number AS qt,
                   r.invoice_number, COALESCE(r.invoice_customer_name, c.name) AS cname,
                   -- One source per paper: the request's invoice customer when it names another buyer; otherwise the request's
                   -- fields, and the customer record for what the request does not have yet (before the invoice).
                   CASE WHEN r.invoice_customer_name IS NULL OR r.invoice_customer_name = c.name
                        THEN COALESCE(NULLIF(r.invoice_customer_tax_id, ''), NULLIF(c.tax_id, '')) ELSE r.invoice_customer_tax_id END,
                   CASE WHEN r.invoice_customer_name IS NULL OR r.invoice_customer_name = c.name
                        THEN COALESCE(NULLIF(r.invoice_customer_address, ''),
                                      NULLIF(TRIM(CONCAT_WS(' ', c.address_line, c.subdistrict_name_th, c.district_name_th, c.province_name_th, c.postal_code)), ''),
                                      NULLIF(c.legacy_address, ''), NULLIF(c.address, ''))
                        ELSE r.invoice_customer_address END,
                   r.delivery_contacts::text AS contacts, NULLIF(TRIM(CONCAT_WS(' ', e.first_name_th, e.last_name_th)), '') AS owner,
                   CASE WHEN q.quotation_id IS NOT NULL THEN COALESCE(q.document_language, 'TH') END
              FROM sales.delivery_request r
              JOIN sales.ticket t ON t.ticket_id = r.ticket_id
              LEFT JOIN sales.quotation q ON q.quotation_id = r.quotation_id
              LEFT JOIN customers.customer c ON c.customer_id = t.customer_id
              LEFT JOIN hr.employee e ON e.employee_id = t.created_by
             WHERE r.delivery_request_id = :id
            """, Map.of("id", requestId), (rs, n) -> new JobRow(rs.getLong(1), rs.getLong(2), rs.getString(3), rs.getInt(4),
                rs.getString(5), rs.getString(6), rs.getString(7), rs.getString(8), rs.getString(9), rs.getString(10),
                rs.getString(11), rs.getString(12), rs.getString(13), rs.getString(14))).stream().findFirst();
    }

    /** The request's lines at the price they were sold for, in quotation order. The price is the quotation line's (amount over its
     * quantity, so it is per the unit the request counts in and before VAT); the ticket item's approved price is only the legacy
     * fallback when there is no quotation line. The code is a real product code (typed on the quotation line, or the catalogue's),
     * else blank: never the model, which the description already prints. */
    public List<GoodsIssueDtos.LineInput> jobLines(long requestId) {
        return jdbc.query("""
            SELECT l.item_id,
                   COALESCE(NULLIF(TRIM(qi.product_code), ''), NULLIF(TRIM(pp.product_code), ''), NULLIF(TRIM(ti.catalog_product_code), '')) AS code,
                   CONCAT_WS(' ', ti.brand, ti.model, ti.color, ti.texture, ti.size) AS descr, l.qty,
                   CASE WHEN qi.quotation_item_id IS NOT NULL AND qi.qty > 0 AND qi.amount IS NOT NULL
                        THEN ROUND(qi.amount / qi.qty, 4)
                        ELSE COALESCE(qi.final_unit_price, qi.unit_price, ti.approved_price) END AS price
              FROM sales.delivery_request_line l
              JOIN sales.delivery_request r ON r.delivery_request_id = l.delivery_request_id
              JOIN sales.ticket_item ti ON ti.item_id = l.item_id
              LEFT JOIN sales.quotation_item qi ON qi.quotation_item_id = ti.source_quotation_item_id AND qi.quotation_id = r.quotation_id
              LEFT JOIN price_catalog.product_prices pp ON pp.price_id = qi.catalog_price_id
             WHERE l.delivery_request_id = :id
             ORDER BY ti.sort_order, ti.item_id
            """, Map.of("id", requestId), (rs, n) -> new GoodsIssueDtos.LineInput(rs.getLong(1), rs.getString(2), rs.getString(3),
                null, rs.getBigDecimal(4), BigDecimal.ZERO, rs.getBigDecimal(5), null, null));
    }

    /** The next number of this month's run, taken atomically: two issuers at once never get the same one. */
    public String nextDocNumber(String yearMonth) {
        Integer seq = jdbc.queryForObject("""
            INSERT INTO sales.goods_issue_counter (ym, last_seq) VALUES (:ym, 1)
            ON CONFLICT (ym) DO UPDATE SET last_seq = sales.goods_issue_counter.last_seq + 1
            RETURNING last_seq
            """, Map.of("ym", yearMonth), Integer.class);
        return String.format("GI-%s-%04d", yearMonth, seq);
    }

    public int lastSeq(String yearMonth) {
        return jdbc.query("SELECT last_seq FROM sales.goods_issue_counter WHERE ym = :ym", Map.of("ym", yearMonth),
            (rs, n) -> rs.getInt(1)).stream().findFirst().orElse(0);
    }

    /** Makes the next number {@code next}; only ever upward, so a number already used is never handed out again. */
    public void setNext(String yearMonth, int next) {
        jdbc.update("""
            INSERT INTO sales.goods_issue_counter (ym, last_seq) VALUES (:ym, :seq)
            ON CONFLICT (ym) DO UPDATE SET last_seq = GREATEST(sales.goods_issue_counter.last_seq, :seq)
            """, Map.of("ym", yearMonth, "seq", next - 1));
    }

    public long insert(String docNumber, GoodsIssueDtos.GoodsIssueRequest r, JobRow job, LocalDate issuedOn, BigDecimal net,
                       BigDecimal vat, BigDecimal total, long issuedBy) {
        var keys = new GeneratedKeyHolder();
        jdbc.update("""
            INSERT INTO sales.goods_issue (doc_number, delivery_request_id, ticket_id, issued_on, customer_name, customer_tax_id,
                customer_address, contact_name, project_ref, qt_number, salesperson_name, invoice_number, payment_terms, credit_days,
                note, net_amount, vat_amount, total_amount, issued_by)
            VALUES (:no, :rid, :tid, :on, :cn, :tax, :addr, :contact, :proj, :qt, :sales, :inv, :pay, :days, :note, :net, :vat, :tot, :by)
            """, new MapSqlParameterSource().addValue("no", docNumber).addValue("rid", job == null ? null : job.requestId())
            .addValue("tid", job == null ? null : job.ticketId()).addValue("on", issuedOn).addValue("cn", r.customerName())
            .addValue("tax", r.customerTaxId()).addValue("addr", r.customerAddress()).addValue("contact", r.contactName())
            .addValue("proj", r.projectRef()).addValue("qt", r.qtNumber()).addValue("sales", r.salespersonName())
            .addValue("inv", r.invoiceNumber()).addValue("pay", r.paymentTerms()).addValue("days", r.creditDays())
            .addValue("note", r.note()).addValue("net", net).addValue("vat", vat).addValue("tot", total).addValue("by", issuedBy),
            keys, new String[] {"goods_issue_id"});
        return keys.getKey().longValue();
    }

    public void insertLine(long id, int lineNo, GoodsIssueDtos.LineInput l, BigDecimal amount) {
        jdbc.update("""
            INSERT INTO sales.goods_issue_line (goods_issue_id, line_no, item_id, item_code, description, boxes, qty_ordered,
                qty_issued, unit_price, pack_price, amount, line_note)
            VALUES (:id, :n, :item, :code, :descr, :boxes, :ord, :iss, :price, :pack, :amt, :note)
            """, new MapSqlParameterSource().addValue("id", id).addValue("n", lineNo).addValue("item", l.itemId())
            .addValue("code", l.itemCode()).addValue("descr", l.description()).addValue("boxes", l.boxes())
            .addValue("ord", l.qtyOrdered()).addValue("iss", l.qtyIssued()).addValue("price", l.unitPrice())
            .addValue("pack", l.packPrice()).addValue("amt", amount).addValue("note", l.note()));
    }

    private static final String SELECT = """
        SELECT g.goods_issue_id, g.doc_number, g.status, g.delivery_request_id, g.ticket_id, t.code, g.issued_on, g.customer_name,
               g.customer_tax_id, g.customer_address, g.contact_name, g.project_ref, g.qt_number, g.salesperson_name, g.invoice_number,
               g.payment_terms, g.credit_days, g.note, g.net_amount, g.vat_amount, g.total_amount, NULLIF(TRIM(CONCAT_WS(' ', ib.first_name_th, ib.last_name_th)), ''), g.issued_at,
               NULLIF(TRIM(CONCAT_WS(' ', cb.first_name_th, cb.last_name_th)), ''), g.cancelled_at, g.cancel_reason
          FROM sales.goods_issue g
          LEFT JOIN sales.ticket t ON t.ticket_id = g.ticket_id
          LEFT JOIN hr.employee ib ON ib.employee_id = g.issued_by
          LEFT JOIN hr.employee cb ON cb.employee_id = g.cancelled_by
        """;

    public Optional<GoodsIssueDto> find(long id) {
        var found = jdbc.query(SELECT + " WHERE g.goods_issue_id = :id", Map.of("id", id), (rs, n) -> new GoodsIssueDto(
            rs.getLong(1), rs.getString(2), rs.getString(3), (Long) rs.getObject(4), (Long) rs.getObject(5), rs.getString(6),
            rs.getObject(7, LocalDate.class), rs.getString(8), rs.getString(9), rs.getString(10), rs.getString(11),
            rs.getString(12), rs.getString(13), rs.getString(14), rs.getString(15), rs.getString(16), (Integer) rs.getObject(17),
            rs.getString(18), List.of(), rs.getBigDecimal(19), rs.getBigDecimal(20), rs.getBigDecimal(21), rs.getString(22),
            rs.getTimestamp(23).toInstant(), rs.getString(24), rs.getTimestamp(25) == null ? null : rs.getTimestamp(25).toInstant(),
            rs.getString(26)));
        if (found.isEmpty()) {
            return Optional.empty();
        }
        GoodsIssueDto g = found.get(0);
        List<Line> lines = jdbc.query("""
            SELECT line_no, item_id, item_code, description, boxes, qty_ordered, qty_issued, unit_price, pack_price, amount, line_note
              FROM sales.goods_issue_line WHERE goods_issue_id = :id ORDER BY line_no
            """, Map.of("id", id), (rs, n) -> new Line(rs.getInt(1), (Long) rs.getObject(2), rs.getString(3), rs.getString(4),
                rs.getBigDecimal(5), rs.getBigDecimal(6), rs.getBigDecimal(7), rs.getBigDecimal(8), rs.getBigDecimal(9),
                rs.getBigDecimal(10), rs.getString(11)));
        return Optional.of(new GoodsIssueDto(g.id(), g.docNumber(), g.status(), g.deliveryRequestId(), g.ticketId(), g.ticketCode(),
            g.issuedOn(), g.customerName(), g.customerTaxId(), g.customerAddress(), g.contactName(), g.projectRef(), g.qtNumber(),
            g.salespersonName(), g.invoiceNumber(), g.paymentTerms(), g.creditDays(), g.note(), lines, g.netAmount(), g.vatAmount(),
            g.totalAmount(), g.issuedByName(), g.issuedAt(), g.cancelledByName(), g.cancelledAt(), g.cancelReason()));
    }

    /** A search word as a LIKE pattern: % _ and \\ typed by the user mean themselves. */
    static String likePattern(String term) {
        return "%" + term.trim().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
    }

    /** The jobs the picker offers: every sent request that is not cancelled, delivered ones too, newest first. */
    public List<GoodsIssueDtos.JobChoice> jobs(String query, int limit) {
        var p = new MapSqlParameterSource().addValue("limit", limit);
        String filter = "";
        if (query != null && !query.isBlank()) {
            filter = """
                 AND (COALESCE(r.invoice_customer_name, c.name) ILIKE :q OR c.name ILIKE :q OR t.code ILIKE :q
                      OR r.invoice_number ILIKE :q OR p.name ILIKE :q OR CONCAT(t.code, '-', r.round_no) ILIKE :q)
                """;
            p.addValue("q", likePattern(query));
        }
        return jdbc.query("""
            SELECT r.delivery_request_id, r.ticket_id, t.code, r.round_no, COALESCE(r.invoice_customer_name, c.name), r.invoice_number,
                   p.name, r.status
              FROM sales.delivery_request r
              JOIN sales.ticket t ON t.ticket_id = r.ticket_id
              LEFT JOIN customers.customer c ON c.customer_id = t.customer_id
              LEFT JOIN customers.project p ON p.project_id = t.project_id
             WHERE r.status IN ('SENT', 'FORWARDED', 'INVOICED') AND COALESCE(r.ship_status, '') <> 'CANCELLED'
            """ + filter + " ORDER BY r.delivery_request_id DESC LIMIT :limit", p,
            (rs, n) -> new GoodsIssueDtos.JobChoice(rs.getLong(1), rs.getLong(2), rs.getString(3), rs.getInt(4), rs.getString(5),
                rs.getString(6), rs.getString(7), rs.getString(8)));
    }

    /** {@code withJob}: ใบจ่าย tied to a job; {@code withoutJob}: the ones with none. Both false lists nothing. {@code from}/{@code to}
     * cut on the issue date; the page is {@code page} (from 0) of {@code size}; the total is over the same filters. */
    public GoodsIssueDtos.Page list(String query, String status, LocalDate from, LocalDate to, boolean withJob, boolean withoutJob,
                                    Long ownerId, Long requestId, int page, int size) {
        var p = new MapSqlParameterSource().addValue("limit", size).addValue("offset", (long) page * size);
        List<String> where = new ArrayList<>();
        where.add("(" + (withJob ? "g.ticket_id IS NOT NULL" : "FALSE") + " OR " + (withoutJob ? "g.ticket_id IS NULL" : "FALSE") + ")");
        if (query != null && !query.isBlank()) {
            where.add("(g.doc_number ILIKE :q OR g.customer_name ILIKE :q OR g.invoice_number ILIKE :q OR t.code ILIKE :q)");
            p.addValue("q", likePattern(query));
        }
        if (status != null && !status.isBlank()) {
            where.add("g.status = :status");
            p.addValue("status", status);
        }
        if (from != null) {
            where.add("g.issued_on >= :from");
            p.addValue("from", from);
        }
        if (to != null) {
            where.add("g.issued_on <= :to");
            p.addValue("to", to);
        }
        if (requestId != null) {
            where.add("g.delivery_request_id = :rid");
            p.addValue("rid", requestId);
        }
        if (ownerId != null) {
            where.add("t.created_by = :owner");
            p.addValue("owner", ownerId);
        }
        String cond = String.join(" AND ", where);
        int total = jdbc.queryForObject("SELECT COUNT(*) FROM sales.goods_issue g LEFT JOIN sales.ticket t ON t.ticket_id = g.ticket_id WHERE " + cond,
            p, Integer.class);
        List<Row> rows = jdbc.query("""
            SELECT g.goods_issue_id, g.doc_number, g.status, g.issued_on, g.customer_name, g.ticket_id, t.code, g.delivery_request_id,
                   g.invoice_number, g.total_amount, NULLIF(TRIM(CONCAT_WS(' ', ib.first_name_th, ib.last_name_th)), '')
              FROM sales.goods_issue g
              LEFT JOIN sales.ticket t ON t.ticket_id = g.ticket_id
              LEFT JOIN hr.employee ib ON ib.employee_id = g.issued_by
             WHERE """ + cond + " ORDER BY g.doc_number DESC LIMIT :limit OFFSET :offset", p,
            (rs, n) -> new Row(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getObject(4, LocalDate.class), rs.getString(5),
                (Long) rs.getObject(6), rs.getString(7), (Long) rs.getObject(8), rs.getString(9), rs.getBigDecimal(10), rs.getString(11)));
        return new GoodsIssueDtos.Page(rows, total, page, size);
    }

    public boolean cancel(long id, long by, String reason) {
        return jdbc.update("""
            UPDATE sales.goods_issue SET status = 'CANCELLED', cancelled_by = :by, cancelled_at = now(), cancel_reason = :reason
             WHERE goods_issue_id = :id AND status = 'ISSUED'
            """, Map.of("id", id, "by", by, "reason", reason)) == 1;
    }
}
