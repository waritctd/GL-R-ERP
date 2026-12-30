package th.co.glr.hr.paymentslip;

import java.math.BigDecimal;
import java.sql.Date;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Repository;
import th.co.glr.hr.ticket.TicketRepository;

@Repository
public class PaymentSlipRepository {
    private static final String SELECT = """
        SELECT s.slip_id, s.ticket_id, t.code, t.customer_name, p.name AS project_name, s.amount, s.transfer_date,
               s.note, s.status, s.submitted_by,
               NULLIF(TRIM(CONCAT_WS(' ', e.first_name_th, e.last_name_th)), '') AS submitted_by_name,
               s.submitted_at, s.return_reason, s.receipt_id, s.attachment_id, a.file_name, a.mime_type,
               s.source_invoice_number, s.submitted_amount,
               -- a deposit split (V295) moves money to a second receipt; the slip still stands for the whole transfer
               rc.amount + COALESCE((SELECT SUM(sp.amount) FROM sales.payment_receipt sp
                                      WHERE sp.split_from_receipt_id = rc.receipt_id), 0) AS receipt_amount,
               CASE WHEN rc.receipt_id IS NULL THEN 0 ELSE 1 + (SELECT COUNT(*) FROM sales.payment_receipt sp
                                      WHERE sp.split_from_receipt_id = rc.receipt_id) END AS receipt_count,
               -- what PaymentSlipService#submit accepts
               (t.lifecycle IS NOT DISTINCT FROM 'ACTIVE' AND t.status IS DISTINCT FROM 'cancelled') AS deal_open,
               s.money_kind, s.ai_customer_id, s.ai_customer_source, s.ai_name, s.ai_tax_id, s.ai_branch, s.ai_address,
               s.ai_address_attachment_id, aa.file_name AS ai_file_name, aa.mime_type AS ai_mime_type
          FROM sales.payment_slip s
          LEFT JOIN sales.payment_receipt rc ON rc.receipt_id = s.receipt_id
          JOIN sales.ticket t ON t.ticket_id = s.ticket_id
          JOIN sales.attachment a ON a.attachment_id = s.attachment_id
          LEFT JOIN sales.attachment aa ON aa.attachment_id = s.ai_address_attachment_id
          JOIN hr.employee e ON e.employee_id = s.submitted_by
          LEFT JOIN customers.project p ON p.project_id = t.project_id
        """;
    /** A sales rep's own reach: what they sent, and the slips of deals they own or keyed. */
    private static final String OWN = " (s.submitted_by = :me OR t.created_by = :me OR t.keyed_by = :me) ";

    private final NamedParameterJdbcTemplate jdbc;

    public PaymentSlipRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public long insert(long ticketId, long attachmentId, BigDecimal amount, LocalDate transferDate, String note,
                       long submittedBy, String sourceInvoiceNumber, String moneyKind, PaymentSlipDto.AiName ai) {
        GeneratedKeyHolder key = new GeneratedKeyHolder();
        jdbc.update("""
            INSERT INTO sales.payment_slip (ticket_id, attachment_id, amount, transfer_date, note, submitted_by, source_invoice_number,
                money_kind, ai_customer_id, ai_customer_source, ai_name, ai_tax_id, ai_branch, ai_address, ai_address_attachment_id)
            VALUES (:t, :a, :amount, :date, :note, :by, :inv,
                :kind, :aiId, :aiSource, :aiName, :aiTax, :aiBranch, :aiAddress, :aiFile)
            """, kindParams(moneyKind, ai).addValue("t", ticketId).addValue("a", attachmentId)
            .addValue("amount", amount).addValue("date", Date.valueOf(transferDate)).addValue("note", note)
            .addValue("by", submittedBy).addValue("inv", sourceInvoiceNumber), key, new String[]{"slip_id"});
        return key.getKey().longValue();
    }

    private static MapSqlParameterSource kindParams(String moneyKind, PaymentSlipDto.AiName ai) {
        return new MapSqlParameterSource().addValue("kind", moneyKind)
            .addValue("aiId", ai == null ? null : ai.customerId()).addValue("aiSource", ai == null ? null : ai.source())
            .addValue("aiName", ai == null ? null : ai.name()).addValue("aiTax", ai == null ? null : ai.taxId())
            .addValue("aiBranch", ai == null ? null : ai.branch()).addValue("aiAddress", ai == null ? null : ai.address())
            .addValue("aiFile", ai == null ? null : ai.addressAttachmentId());
    }

    /** Spec 0038 correction; {@code invoiceNumber} links the slip to an invoice, null keeps its link. 0 rows: it was returned or withdrawn meanwhile. */
    public int changeKind(long id, String moneyKind, PaymentSlipDto.AiName ai, String invoiceNumber) {
        return jdbc.update("""
            UPDATE sales.payment_slip
               SET money_kind = :kind, ai_customer_id = :aiId, ai_customer_source = :aiSource, ai_name = :aiName,
                   ai_tax_id = :aiTax, ai_branch = :aiBranch, ai_address = :aiAddress, ai_address_attachment_id = :aiFile,
                   source_invoice_number = COALESCE(:inv, source_invoice_number)
             WHERE slip_id = :id AND status IN ('PENDING', 'CONFIRMED')
            """, kindParams(moneyKind, ai).addValue("id", id).addValue("inv", invoiceNumber));
    }

    /** The newest sent-back slip no later live slip has replaced. */
    public Optional<PaymentSlipDto> latestReturned(long ticketId) {
        return jdbc.query(SELECT + """
             WHERE s.ticket_id = :t AND s.status = 'RETURNED'
               AND NOT EXISTS (SELECT 1 FROM sales.payment_slip n WHERE n.ticket_id = :t AND n.slip_id > s.slip_id
                                  AND n.status NOT IN ('WITHDRAWN', 'RETURNED'))
             ORDER BY s.slip_id DESC LIMIT 1
            """, new MapSqlParameterSource("t", ticketId), this::map).stream().findFirst();
    }

    public Optional<PaymentSlipDto> find(long id) {
        return withEdits(jdbc.query(SELECT + " WHERE s.slip_id = :id", new MapSqlParameterSource("id", id), this::map))
            .stream().findFirst();
    }

    /** The confirmed slips standing for this receipt. */
    public List<PaymentSlipDto> confirmedForReceipt(long receiptId) {
        return jdbc.query(SELECT + " WHERE s.receipt_id = :r AND s.status = 'CONFIRMED'",
            new MapSqlParameterSource("r", receiptId), this::map);
    }

    /** {@code ownOnlyFor} null = every slip. Waiting slips oldest first (the queue), then the rest newest first. */
    public List<PaymentSlipDto> list(Long ticketId, String status, Long ownOnlyFor) {
        StringBuilder sql = new StringBuilder(SELECT).append(" WHERE TRUE ");
        MapSqlParameterSource params = new MapSqlParameterSource();
        if (ticketId != null) {
            sql.append(" AND s.ticket_id = :t ");
            params.addValue("t", ticketId);
        }
        if (status != null) {
            sql.append(" AND s.status = :status ");
            params.addValue("status", status);
        }
        if (ownOnlyFor != null) {
            sql.append(" AND ").append(OWN);
            params.addValue("me", ownOnlyFor);
        }
        sql.append(" ORDER BY (s.status = 'PENDING') DESC, CASE WHEN s.status = 'PENDING' THEN s.submitted_at END,"
            + " s.submitted_at DESC LIMIT 200");
        return withEdits(jdbc.query(sql.toString(), params, this::map));
    }

    /** Fills each slip's amount history, one query for the whole page. */
    private List<PaymentSlipDto> withEdits(List<PaymentSlipDto> rows) {
        if (rows.isEmpty()) {
            return rows;
        }
        java.util.Map<Long, List<PaymentSlipDto.AmountEdit>> byId = new java.util.HashMap<>();
        jdbc.query("""
            SELECT x.slip_id, x.edited_by, NULLIF(TRIM(CONCAT_WS(' ', e.first_name_th, e.last_name_th)), '') AS name,
                   x.edited_at, x.old_amount, x.new_amount, x.source
              FROM sales.payment_slip_amount_edit x
              JOIN hr.employee e ON e.employee_id = x.edited_by
             WHERE x.slip_id IN (:ids) ORDER BY x.edit_id
            """, new MapSqlParameterSource("ids", rows.stream().map(PaymentSlipDto::id).toList()), rs -> {
            byId.computeIfAbsent(rs.getLong("slip_id"), k -> new java.util.ArrayList<>()).add(
                new PaymentSlipDto.AmountEdit(rs.getLong("edited_by"), rs.getString("name"),
                    rs.getTimestamp("edited_at").toInstant(), rs.getBigDecimal("old_amount"),
                    rs.getBigDecimal("new_amount"), rs.getString("source")));
        });
        return rows.stream().map(r -> r.withEdits(byId.getOrDefault(r.id(), List.of()))).toList();
    }

    /**
     * Sets the slip's shown amount and logs it; never touches the receipt. {@code keepSubmitted}: the first time a confirm
     * or deposit edit moves the amount, what sales typed is kept in submitted_amount. 0 rows: the amount was already this.
     */
    public int changeAmount(PaymentSlipDto slip, BigDecimal amount, long actorId, String source, boolean keepSubmitted) {
        int rows = jdbc.update("""
            UPDATE sales.payment_slip
               SET amount = :amount, submitted_amount = CASE WHEN :keep THEN COALESCE(submitted_amount, amount) ELSE submitted_amount END
             WHERE slip_id = :id AND amount <> :amount
            """, new MapSqlParameterSource().addValue("id", slip.id()).addValue("amount", amount).addValue("keep", keepSubmitted));
        if (rows > 0) {
            jdbc.update("""
                INSERT INTO sales.payment_slip_amount_edit (slip_id, edited_by, old_amount, new_amount, source)
                VALUES (:id, :by, :old, :new, :source)
                """, new MapSqlParameterSource().addValue("id", slip.id()).addValue("by", actorId)
                .addValue("old", slip.amount()).addValue("new", amount).addValue("source", source));
        }
        return rows;
    }

    /** Moves a waiting slip on. 0 rows: somebody else already did. */
    public int decide(long id, String status, long actorId, String reason, Long receiptId) {
        return jdbc.update("""
            UPDATE sales.payment_slip
               SET status = :status, decided_by = :by, decided_at = now(), return_reason = :reason, receipt_id = :receipt
             WHERE slip_id = :id AND status = 'PENDING'
            """, new MapSqlParameterSource().addValue("id", id).addValue("status", status).addValue("by", actorId)
            .addValue("reason", reason).addValue("receipt", receiptId));
    }

    /** True when the deal has a slip still waiting for account. */
    public boolean hasPending(long ticketId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM sales.payment_slip WHERE ticket_id = :t AND status = 'PENDING')",
            new MapSqlParameterSource("t", ticketId), Boolean.class));
    }

    public boolean hasConfirmedForInvoice(long ticketId, String invoiceNumber) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM sales.payment_slip WHERE ticket_id = :t AND source_invoice_number = :n AND status = 'CONFIRMED')",
            new MapSqlParameterSource().addValue("t", ticketId).addValue("n", invoiceNumber), Boolean.class));
    }

    /** Whether this ticket holds a live (not voided) invoice with this number. */
    public boolean isLiveInvoice(long ticketId, String invoiceNumber) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM sales.delivery_request WHERE ticket_id = :t AND invoice_number = :n)",
            new MapSqlParameterSource("t", ticketId).addValue("n", invoiceNumber), Boolean.class));
    }

    /**
     * The invoice a sent-back slip stood for, when no newer live slip has replaced it: the next slip takes its place.
     * {@code forSlipId}: the slip taking it (only an older sent-back slip counts, and it does not block itself).
     */
    public String returnedInvoiceNumber(long ticketId, long forSlipId) {
        return jdbc.query("""
            SELECT source_invoice_number FROM sales.payment_slip r
             WHERE r.ticket_id = :t AND r.status = 'RETURNED' AND r.source_invoice_number IS NOT NULL AND r.slip_id < :self
               AND EXISTS (SELECT 1 FROM sales.delivery_request d WHERE d.ticket_id = :t AND d.invoice_number = r.source_invoice_number)
               AND NOT EXISTS (SELECT 1 FROM sales.payment_slip n WHERE n.ticket_id = :t AND n.slip_id > r.slip_id
                                  AND n.slip_id <> :self AND n.status NOT IN ('WITHDRAWN', 'RETURNED')
                                  AND n.money_kind IS DISTINCT FROM 'DEPOSIT') -- a deposit slip never stands for an invoice
             ORDER BY r.slip_id DESC LIMIT 1
            """, new MapSqlParameterSource("t", ticketId).addValue("self", forSlipId), rs -> rs.next() ? rs.getString(1) : null);
    }

    /** Withdraws the deal's waiting slips made from this invoice, decided by the actor like {@link #decide}. */
    public int withdrawPendingForInvoice(long ticketId, String invoiceNumber, long actorId) {
        return jdbc.update("""
            UPDATE sales.payment_slip SET status = 'WITHDRAWN', decided_by = :by, decided_at = now()
             WHERE ticket_id = :t AND source_invoice_number = :n AND status = 'PENDING'
            """, new MapSqlParameterSource().addValue("t", ticketId).addValue("n", invoiceNumber).addValue("by", actorId));
    }

    /** The newest on-screen receipt of the deal: under the ticket lock, the one this transaction just inserted. */
    public Long latestManualReceiptId(long ticketId) {
        return jdbc.queryForObject(
            "SELECT MAX(receipt_id) FROM sales.payment_receipt WHERE ticket_id = :t AND source = 'MANUAL'",
            new MapSqlParameterSource("t", ticketId), Long.class);
    }

    public boolean isIncomingReceipt(long ticketId, long receiptId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS (SELECT 1 FROM sales.payment_receipt
                            WHERE receipt_id = :r AND ticket_id = :t AND kind IN ('DEPOSIT', 'BALANCE'))
            """, new MapSqlParameterSource().addValue("r", receiptId).addValue("t", ticketId), Boolean.class));
    }

    /** Ids of deals money is still expected on, newest first; {@code q} matches code, customer or project. */
    public List<Long> openDealIds(String q) {
        return jdbc.queryForList("""
            SELECT t.ticket_id FROM sales.ticket t
              LEFT JOIN customers.project p ON p.project_id = t.project_id
             WHERE t.lifecycle = 'ACTIVE' AND t.status <> 'cancelled'
               AND t.payment_status IS NOT NULL AND t.payment_status <> 'FULLY_PAID'
               AND (:q = '' OR t.code ILIKE :like OR t.customer_name ILIKE :like OR p.name ILIKE :like)
             ORDER BY t.ticket_id DESC LIMIT 20
            """, new MapSqlParameterSource().addValue("q", q).addValue("like", "%" + q + "%"), Long.class);
    }

    public List<PaymentSlipDto.MissingReceipt> missing() {
        return jdbc.query("""
            SELECT r.receipt_id, r.ticket_id, t.code, t.customer_name, r.kind, r.amount, r.received_at, r.source,
                   EXISTS (SELECT 1 FROM sales.payment_slip s
                            WHERE s.ticket_id = r.ticket_id AND s.status = 'PENDING') AS pending
              FROM sales.payment_receipt r
              JOIN sales.ticket t ON t.ticket_id = r.ticket_id
             WHERE r.kind IN ('DEPOSIT', 'BALANCE') AND r.source <> 'PRE_PORTAL'
               AND NOT\s""" + TicketRepository.DEAD_DEAL_SQL + """

               AND NOT EXISTS (SELECT 1 FROM sales.payment_slip s
                                WHERE s.receipt_id IN (r.receipt_id, r.split_from_receipt_id) AND s.status = 'CONFIRMED')
             ORDER BY r.received_at DESC, r.receipt_id DESC LIMIT 300
            """, new MapSqlParameterSource(), (rs, i) -> new PaymentSlipDto.MissingReceipt(
            rs.getLong("receipt_id"), rs.getLong("ticket_id"), rs.getString("code"), rs.getString("customer_name"),
            rs.getString("kind"), rs.getBigDecimal("amount"), rs.getTimestamp("received_at").toInstant(),
            rs.getString("source"), rs.getBoolean("pending")));
    }

    private PaymentSlipDto map(ResultSet rs, int row) throws SQLException {
        return new PaymentSlipDto(rs.getLong("slip_id"), rs.getLong("ticket_id"), rs.getString("code"),
            rs.getString("customer_name"), rs.getString("project_name"), rs.getBigDecimal("amount"),
            rs.getDate("transfer_date").toLocalDate(), rs.getString("note"), rs.getString("status"),
            rs.getLong("submitted_by"), rs.getString("submitted_by_name"), rs.getTimestamp("submitted_at").toInstant(),
            rs.getString("return_reason"), rs.getObject("receipt_id", Long.class), rs.getLong("attachment_id"),
            rs.getString("file_name"), rs.getString("mime_type"), rs.getString("source_invoice_number"),
            rs.getBigDecimal("submitted_amount"), rs.getBigDecimal("receipt_amount"), rs.getInt("receipt_count"),
            List.of(), rs.getBoolean("deal_open"), rs.getString("money_kind"), aiName(rs));
    }

    private static PaymentSlipDto.AiName aiName(ResultSet rs) throws SQLException {
        Long customerId = rs.getObject("ai_customer_id", Long.class);
        return customerId == null ? null : new PaymentSlipDto.AiName(customerId, rs.getString("ai_customer_source"),
            rs.getString("ai_name"), rs.getString("ai_tax_id"), rs.getString("ai_branch"), rs.getString("ai_address"),
            rs.getObject("ai_address_attachment_id", Long.class), rs.getString("ai_file_name"), rs.getString("ai_mime_type"));
    }
}
