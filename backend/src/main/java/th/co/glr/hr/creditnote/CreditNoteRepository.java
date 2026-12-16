package th.co.glr.hr.creditnote;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Repository;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.json.JsonMapper;

@Repository
public class CreditNoteRepository {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String SELECT = """
        SELECT cn.*, t.code AS ticket_code,
               TRIM(CONCAT(e.first_name_th, ' ', e.last_name_th)) AS created_by_name,
               COALESCE((SELECT SUM(r.amount) FROM sales.payment_receipt r
                          WHERE r.credit_note_id = cn.credit_note_id), 0) AS refunded
          FROM sales.credit_note cn
          JOIN sales.ticket t ON t.ticket_id = cn.ticket_id
          LEFT JOIN hr.employee e ON e.employee_id = cn.created_by
        """;

    private final NamedParameterJdbcTemplate jdbc;

    public CreditNoteRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public List<CreditNoteDto> findByTicket(long ticketId) {
        return jdbc.query(SELECT + " WHERE cn.ticket_id = :t ORDER BY cn.credit_note_id DESC",
            Map.of("t", ticketId), (rs, n) -> map(rs));
    }

    public Optional<CreditNoteDto> find(long id) {
        return jdbc.query(SELECT + " WHERE cn.credit_note_id = :id", Map.of("id", id), (rs, n) -> map(rs))
            .stream().findFirst();
    }

    /** CN<yy><5 digits> per Buddhist year, from the shared sales.document_sequence. */
    public String nextDocNumber(int yearTh) {
        jdbc.update("""
            INSERT INTO sales.document_sequence (doc_type, year_th, last_seq)
            VALUES ('CN_GLR', :y, 0) ON CONFLICT DO NOTHING
            """, Map.of("y", yearTh));
        Integer seq = jdbc.queryForObject("""
            UPDATE sales.document_sequence SET last_seq = last_seq + 1
             WHERE doc_type = 'CN_GLR' AND year_th = :y
            RETURNING last_seq
            """, Map.of("y", yearTh), Integer.class);
        return String.format("CN%02d%05d", yearTh % 100, seq);
    }

    public record Customer(String name, String taxId, String address) {}

    public Customer remainingInvoiceCustomer(long ticketId, String number) {
        return jdbc.query("""
            SELECT customer_name, customer_tax_id, customer_address FROM sales.remaining_invoice
             WHERE ticket_id = :t AND doc_number = :n AND status = 'ISSUED'
            """, Map.of("t", ticketId, "n", number),
            (rs, i) -> new Customer(rs.getString(1), rs.getString(2), rs.getString(3))).stream().findFirst().orElse(null);
    }

    /** The buyer copy frozen on the delivery round of this tax invoice (spec 0014), the number matched as its uniqueness
     * is; empty for a round invoiced before the copy existed. */
    public java.util.Optional<Frozen> roundFrozenCustomer(long ticketId, String invoiceNumber) {
        return jdbc.query("""
            SELECT invoice_customer_name, invoice_customer_tax_id, invoice_customer_branch, invoice_customer_address
              FROM sales.delivery_request
             WHERE ticket_id = :t AND removed_at IS NULL AND upper(btrim(invoice_number)) = upper(btrim(:n)) AND status = 'INVOICED'
               AND invoice_customer_name IS NOT NULL
            """, Map.of("t", ticketId, "n", invoiceNumber), (rs, i) -> new Frozen(rs.getString(1), rs.getString(2),
                rs.getString(3), rs.getString(4))).stream().findFirst();
    }

    public record Frozen(String name, String taxId, String branch, String address) {}

    /** The quotation number of the delivery round whose tax invoice this is, or null. */
    public String roundQuotationNumber(long ticketId, String invoiceNumber) {
        return jdbc.query("""
            SELECT q.number FROM sales.delivery_request r JOIN sales.quotation q ON q.quotation_id = r.quotation_id
             WHERE r.ticket_id = :t AND upper(btrim(r.invoice_number)) = upper(btrim(:n)) AND r.status = 'INVOICED'
            """, Map.of("t", ticketId, "n", invoiceNumber), (rs, i) -> rs.getString(1)).stream().findFirst().orElse(null);
    }

    /** The customer block is frozen at issue time: the referenced invoice's customer, else the deal's. */
    public long insert(long ticketId, Customer customer, String docNumber, String invoiceKind, String invoiceNumber,
                       BigDecimal invoiceAmount, String reasonCode, String reasonText, List<CreditNoteDto.CreditLine> lines,
                       BigDecimal net, BigDecimal vat, BigDecimal total, long createdBy) {
        GeneratedKeyHolder keys = new GeneratedKeyHolder();
        jdbc.update("""
            INSERT INTO sales.credit_note (ticket_id, doc_number, invoice_kind, invoice_number, invoice_amount,
                reason_code, reason_text, lines, net_amount, vat_amount, total_amount,
                customer_name, customer_tax_id, customer_address, created_by)
            SELECT t.ticket_id, :doc, :kind, :invoice, CAST(:invoiceAmount AS numeric), :reasonCode, :reasonText,
                   CAST(:lines AS jsonb), :net, :vat, :total,
                   COALESCE(:customerName, c.name, t.customer_name),
                   CASE WHEN :customerName::text IS NULL THEN c.tax_id ELSE :customerTaxId END,
                   CASE WHEN :customerName::text IS NULL THEN c.address ELSE :customerAddress END, :by
              FROM sales.ticket t LEFT JOIN customers.customer c ON c.customer_id = t.customer_id
             WHERE t.ticket_id = :t
            """,
            new MapSqlParameterSource().addValue("t", ticketId).addValue("doc", docNumber)
                .addValue("kind", invoiceKind).addValue("invoice", invoiceNumber)
                .addValue("invoiceAmount", invoiceAmount).addValue("reasonCode", reasonCode)
                .addValue("reasonText", reasonText).addValue("lines", JSON.writeValueAsString(lines))
                .addValue("net", net).addValue("vat", vat).addValue("total", total).addValue("by", createdBy)
                .addValue("customerName", customer == null ? null : customer.name(), java.sql.Types.VARCHAR)
                .addValue("customerTaxId", customer == null ? null : customer.taxId(), java.sql.Types.VARCHAR)
                .addValue("customerAddress", customer == null ? null : customer.address(), java.sql.Types.VARCHAR),
            keys, new String[]{"credit_note_id"});
        return keys.getKey().longValue();
    }

    public int cancel(long id, long actorId, String reason) {
        return jdbc.update("""
            UPDATE sales.credit_note SET status = 'CANCELLED', cancelled_by = :by, cancelled_at = now(),
                   cancel_reason = :reason
             WHERE credit_note_id = :id AND status = 'ISSUED'
            """, new MapSqlParameterSource().addValue("id", id).addValue("by", actorId).addValue("reason", reason));
    }

    public void markRefund(long receiptId, long creditNoteId) {
        jdbc.update("UPDATE sales.payment_receipt SET credit_note_id = :cn WHERE receipt_id = :r",
            Map.of("cn", creditNoteId, "r", receiptId));
    }

    /** The invoices a credit note can name: issued remaining invoices, then confirmed round tax invoices. */
    public List<CreditNoteDto.CreditableInvoice> invoices(long ticketId) {
        return jdbc.query("""
            SELECT 'REMAINING_INVOICE' AS kind, doc_number AS number, grand_total AS amount, 0 AS ord
              FROM sales.remaining_invoice WHERE ticket_id = :t AND status = 'ISSUED'
            UNION ALL
            SELECT 'TAX_INVOICE', invoice_number, invoice_total, 1
              FROM sales.delivery_request WHERE ticket_id = :t AND removed_at IS NULL AND status = 'INVOICED'
             ORDER BY ord, number
            """, Map.of("t", ticketId),
            (rs, n) -> new CreditNoteDto.CreditableInvoice(rs.getString("kind"), rs.getString("number"), rs.getBigDecimal("amount")));
    }

    private static CreditNoteDto map(ResultSet rs) throws SQLException {
        return new CreditNoteDto(rs.getLong("credit_note_id"), rs.getLong("ticket_id"), rs.getString("ticket_code"),
            rs.getString("doc_number"), rs.getString("status"), rs.getString("invoice_kind"),
            rs.getString("invoice_number"), rs.getBigDecimal("invoice_amount"), rs.getString("reason_code"),
            rs.getString("reason_text"),
            JSON.readValue(rs.getString("lines"), new TypeReference<List<CreditNoteDto.CreditLine>>() {}),
            rs.getBigDecimal("net_amount"), rs.getBigDecimal("vat_amount"), rs.getBigDecimal("total_amount"),
            rs.getBigDecimal("refunded"), rs.getString("customer_name"), rs.getString("customer_tax_id"),
            rs.getString("customer_address"), rs.getString("created_by_name"),
            rs.getTimestamp("created_at").toInstant(), rs.getString("cancel_reason"));
    }
}
