package th.co.glr.hr.importrequest;

import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

/** V293: the product code typed for a deal line ({@code sales.ir_line_code}) and the corrections of a code on an IR line
 * ({@code sales.import_request_item_code_edit}). */
@Repository
public class IrLineCodeRepository {
    private final NamedParameterJdbcTemplate jdbc;

    public IrLineCodeRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** One deal line: a {@code sales.ticket_item}, or before the order is confirmed the quotation line that stands in for it. */
    record DealLine(long ticketId, Long ticketItemId, Long quotationItemId) {}

    /** The quotation line wins as the key: it survives an item edit and the confirm / undo of the order. Null when the id is
     * not a line of this deal. */
    DealLine ticketLine(long ticketId, long ticketItemId) {
        return jdbc.query("SELECT source_quotation_item_id FROM sales.ticket_item WHERE item_id = :i AND ticket_id = :t",
            Map.of("i", ticketItemId, "t", ticketId),
            (rs, n) -> new DealLine(ticketId, ticketItemId, (Long) rs.getObject("source_quotation_item_id"))).stream().findFirst().orElse(null);
    }

    void saveCode(DealLine line, String code, long actorId) {
        upsert(line, "code = :v, code_by = :by, code_at = now()", "code, code_by, code_at", code, actorId);
    }

    void ask(DealLine line, long actorId) {
        upsert(line, "asked_by = :by, asked_at = now()", "asked_by, asked_at", null, actorId);
    }

    private void upsert(DealLine line, String set, String columns, String code, long actorId) {
        MapSqlParameterSource p = new MapSqlParameterSource().addValue("t", line.ticketId()).addValue("ti", line.ticketItemId())
            .addValue("qi", line.quotationItemId()).addValue("v", code).addValue("by", actorId);
        int updated = jdbc.update("UPDATE sales.ir_line_code SET " + set + " WHERE ir_line_code_id = (SELECT x.ir_line_code_id FROM sales.ir_line_code x"
            + " WHERE x.ticket_item_id = CAST(:ti AS BIGINT) OR x.quotation_item_id = CAST(:qi AS BIGINT)"
            + " ORDER BY x.code IS NULL, x.ir_line_code_id DESC LIMIT 1)", p);
        if (updated == 0) {
            p.addValue("ti", line.quotationItemId() == null ? line.ticketItemId() : null);
            jdbc.update("INSERT INTO sales.ir_line_code (ticket_id, ticket_item_id, quotation_item_id, " + columns + ") VALUES (:t, :ti, :qi, "
                + (code == null ? "" : ":v, ") + ":by, now())", p);
        }
    }

    /** Locks the IR of a line together with the open revision drafts of the same deal and factory, in ascending id. */
    void lockIrAndDrafts(long importRequestId) {
        jdbc.queryForList("""
            SELECT d.import_request_id FROM sales.import_request d
             WHERE d.import_request_id = :id
                OR (d.status = 'DRAFT' AND (d.ticket_id, d.factory_id) = (SELECT ir.ticket_id, ir.factory_id
                      FROM sales.import_request ir WHERE ir.import_request_id = :id))
             ORDER BY d.import_request_id FOR UPDATE
            """, Map.of("id", importRequestId));
    }

    /** Sets the code on the line alone, and on the same line of an open revision draft that still carries the old code. A
     * line that is not a deal line is the same one only at the same position: its look-alikes keep their own code. */
    void changeLineCode(long lineId, String oldCode, String newCode, long actorId) {
        List<Long> ids = jdbc.queryForList("""
            SELECT d.import_request_item_id
              FROM sales.import_request_item i
              JOIN sales.import_request ir ON ir.import_request_id = i.import_request_id
              JOIN sales.import_request r ON r.import_request_id = ir.import_request_id
                OR (r.status = 'DRAFT' AND r.ticket_id = ir.ticket_id AND r.factory_id = ir.factory_id)
              JOIN sales.import_request_item d ON d.import_request_id = r.import_request_id
               AND (d.import_request_item_id = i.import_request_item_id
                    OR (r.import_request_id <> ir.import_request_id AND d.code = i.code
                        AND (d.ticket_item_id = i.ticket_item_id
                             OR (d.ticket_item_id IS NULL AND i.ticket_item_id IS NULL AND d.seq = i.seq))
                        AND d.size IS NOT DISTINCT FROM i.size AND d.model IS NOT DISTINCT FROM i.model))
             WHERE i.import_request_item_id = :line
            """, Map.of("line", lineId), Long.class);
        for (Long id : ids) {
            var p = Map.of("id", id, "old", oldCode, "new", newCode, "by", actorId);
            jdbc.update("UPDATE sales.import_request_item SET code = :new WHERE import_request_item_id = :id", p);
            jdbc.update("INSERT INTO sales.import_request_item_code_edit (import_request_item_id, old_code, new_code, edited_by)"
                + " VALUES (:id, :old, :new, :by)", p);
        }
    }
}
