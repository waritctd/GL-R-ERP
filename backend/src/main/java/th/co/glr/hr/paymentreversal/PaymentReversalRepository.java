package th.co.glr.hr.paymentreversal;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import th.co.glr.hr.commission.CommissionRepository;

/**
 * SQL of a payment reversal (V310). {@code sales.payment_receipt} shows only the rows that still count;
 * {@code sales.payment_receipt_all} holds every row, and only this class and the Express duplicate check read it.
 */
@Repository
public class PaymentReversalRepository {

    private final NamedParameterJdbcTemplate jdbc;

    public PaymentReversalRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** A receipt that still counts. */
    public record Receipt(long receiptId, String kind, BigDecimal amount, String source, String expectedDeltas,
                          Long splitFromReceiptId) {}

    public record Commission(long id, String status) {}

    public record SettledNote(long id, String docNumber) {}

    /** The receipt and everything split out of the same transfer (V295): they are one payment and reverse together. */
    public List<Receipt> group(long ticketId, long receiptId) {
        return jdbc.query("""
            WITH root AS (
                SELECT COALESCE(split_from_receipt_id, receipt_id) AS id FROM sales.payment_receipt
                 WHERE receipt_id = :r AND ticket_id = :t)
            SELECT p.receipt_id, p.kind, p.amount, p.source, p.expected_deltas::text, p.split_from_receipt_id
              FROM sales.payment_receipt p, root
             WHERE p.ticket_id = :t AND (p.receipt_id = root.id OR p.split_from_receipt_id = root.id)
             ORDER BY p.receipt_id
            """, Map.of("t", ticketId, "r", receiptId), (rs, n) -> new Receipt(rs.getLong(1), rs.getString(2),
                rs.getBigDecimal(3), rs.getString(4), rs.getString(5), (Long) rs.getObject(6)));
    }

    public List<PaymentReversalDtos.ReversalReceipt> rows(long ticketId) {
        return jdbc.query("""
            SELECT r.receipt_id, r.kind, r.amount, r.currency, r.received_at, r.receipt_ref, r.note, r.deposit_notice_id,
                   NULLIF(TRIM(CONCAT_WS(' ', e.first_name_th, e.last_name_th)), '') AS recorded_by_name, r.source,
                   r.split_from_receipt_id,
                   EXISTS (SELECT 1 FROM sales.payment_slip s WHERE s.receipt_id = r.receipt_id) AS from_slip,
                   r.reversed_at,
                   NULLIF(TRIM(CONCAT_WS(' ', x.first_name_th, x.last_name_th)), '') AS reversed_by_name,
                   r.reversal_reason, r.reversal_note
              FROM sales.payment_receipt_all r
              JOIN hr.employee e ON e.employee_id = r.recorded_by
              LEFT JOIN hr.employee x ON x.employee_id = r.reversed_by
             WHERE r.ticket_id = :t
             ORDER BY r.received_at, r.receipt_id
            """, Map.of("t", ticketId), (rs, n) -> {
                Timestamp reversed = rs.getTimestamp("reversed_at");
                return new PaymentReversalDtos.ReversalReceipt(rs.getLong("receipt_id"), rs.getString("kind"),
                    rs.getBigDecimal("amount"), rs.getString("currency"), rs.getTimestamp("received_at").toInstant(),
                    rs.getString("receipt_ref"), rs.getString("note"), (Long) rs.getObject("deposit_notice_id"),
                    rs.getString("recorded_by_name"), rs.getString("source"),
                    (Long) rs.getObject("split_from_receipt_id"), rs.getBoolean("from_slip"),
                    reversed == null ? null : reversed.toInstant(), rs.getString("reversed_by_name"),
                    rs.getString("reversal_reason"), rs.getString("reversal_note"));
            });
    }

    /** SALE commissions of this job that still stand: not void or rejected, not pre-ERP, not clawed back. */
    public List<Commission> liveCommissions(long ticketId) {
        return jdbc.query("""
            SELECT c.commission_id, c.status FROM sales.commission_record c
             WHERE c.source_ticket_id = :t AND c.kind = 'SALE' AND c.status NOT IN ('VOID', 'REJECTED')
               AND NOT %s
               AND NOT EXISTS (SELECT 1 FROM sales.commission_record k
                                WHERE k.cancellation_of_id = c.commission_id AND k.kind = 'CLAWBACK' AND k.status <> 'VOID')
             ORDER BY c.commission_id
            """.formatted(CommissionRepository.isPreErpLine("c.invoice_id")), Map.of("t", ticketId),
            (rs, n) -> new Commission(rs.getLong(1), rs.getString(2)));
    }

    /** An issued remaining-balance invoice that already takes a deposit off what the customer owes. */
    public Optional<String> invoiceDeductingDeposit(long ticketId) {
        return jdbc.query("""
            SELECT COALESCE(doc_number, '') FROM sales.remaining_invoice
             WHERE ticket_id = :t AND status = 'ISSUED' AND deposit_deduction > 0
             ORDER BY id DESC LIMIT 1
            """, Map.of("t", ticketId), (rs, n) -> rs.getString(1)).stream().findFirst();
    }

    /** Settled billing notes holding a line for this job's deposit notice ({@code deposit}) or remaining invoice. */
    public List<SettledNote> settledBillingNotes(long ticketId, boolean deposit, boolean balance) {
        return jdbc.query("""
            SELECT DISTINCT b.id, COALESCE(b.doc_number, '') FROM sales.billing_note b
              JOIN sales.billing_note_line l ON l.billing_note_id = b.id
             WHERE b.status = 'SETTLED'
               AND ((:deposit AND l.source_type = 'DEPOSIT_NOTICE' AND l.source_id IN
                        (SELECT deposit_notice_id FROM sales.deposit_notice WHERE ticket_id = :t))
                 OR (:balance AND l.source_type = 'REMAINING_INVOICE' AND l.source_id IN
                        (SELECT id FROM sales.remaining_invoice WHERE ticket_id = :t)))
             ORDER BY b.id
            """, new MapSqlParameterSource().addValue("t", ticketId).addValue("deposit", deposit)
                .addValue("balance", balance), (rs, n) -> new SettledNote(rs.getLong(1), rs.getString(2)));
    }

    public boolean hasConfirmedSlip(List<Long> receiptIds) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM sales.payment_slip WHERE receipt_id IN (:ids) AND status = 'CONFIRMED')",
            Map.of("ids", receiptIds), Boolean.class));
    }

    /** The stage the job was in when it last moved into {@code stage}. */
    public Optional<String> stageBefore(long ticketId, String stage) {
        return jdbc.query("""
            SELECT from_status FROM sales.ticket_event
             WHERE ticket_id = :t AND kind = 'STAGE_CHANGED' AND to_status = :s
             ORDER BY event_id DESC LIMIT 1
            """, Map.of("t", ticketId, "s", stage), (rs, n) -> rs.getString(1)).stream()
            .filter(java.util.Objects::nonNull).findFirst();
    }

    /** Marks one receipt reversed. 0 when someone else got there first. */
    public int markReversed(long receiptId, long actorId, String reason, String note) {
        return jdbc.update("""
            UPDATE sales.payment_receipt_all
               SET reversed_at = now(), reversed_by = :by, reversal_reason = :reason, reversal_note = :note
             WHERE receipt_id = :r AND reversed_at IS NULL
            """, new MapSqlParameterSource().addValue("r", receiptId).addValue("by", actorId)
                .addValue("reason", reason).addValue("note", note, java.sql.Types.VARCHAR));
    }

    /**
     * A receipt recorded before its expected-payment changes were stored: take exactly its amount back, first off the rows
     * marked received by it, then off part-filled rows, latest week first.
     */
    public void reopenExpectedFilledBy(long ticketId, long receiptId, BigDecimal amount) {
        var rows = jdbc.query("""
            SELECT expected_payment_id, received_amount FROM sales.expected_payment
             WHERE ticket_id = :t AND status <> 'CANCELLED' AND received_amount > 0
               AND (receipt_id = :r OR status = 'OPEN')
             ORDER BY (receipt_id = :r) IS TRUE DESC, expected_week DESC, expected_payment_id DESC
             FOR UPDATE
            """, new MapSqlParameterSource().addValue("t", ticketId).addValue("r", receiptId),
            (rs, n) -> Map.entry(rs.getLong(1), rs.getBigDecimal(2)));
        BigDecimal left = amount;
        for (var row : rows) {
            if (left.signum() <= 0) {
                return;
            }
            BigDecimal take = row.getValue().min(left);
            left = left.subtract(take);
            jdbc.update("""
                UPDATE sales.expected_payment
                   SET received_amount = received_amount - :a, status = 'OPEN', receipt_id = NULL, updated_at = now()
                 WHERE expected_payment_id = :id
                """, Map.of("id", row.getKey(), "a", take));
        }
    }

    /** Slips confirmed into this money go back to waiting, with the figure sales typed (spec 0006). */
    public void returnSlips(List<Long> receiptIds) {
        jdbc.update("""
            UPDATE sales.payment_slip
               SET status = 'PENDING', decided_by = NULL, decided_at = NULL, receipt_id = NULL,
                   amount = COALESCE(submitted_amount, amount)
             WHERE receipt_id IN (:ids) AND status = 'CONFIRMED'
            """, Map.of("ids", receiptIds));
    }

    /**
     * Express rows go back to the queue so a person can place the money correctly, and twin suggestions are cleared. A row
     * split over several jobs stays as it is: its other shares still stand.
     */
    public void releaseExpressRows(List<Long> receiptIds) {
        jdbc.update("""
            UPDATE sales.receipt_import_row w
               SET status = 'UNMATCHED', resolved_ticket_id = NULL, receipt_id = NULL, resolved_by = NULL, resolved_at = NULL
             WHERE w.receipt_id IN (:ids) AND w.status = 'RESOLVED'
               AND NOT EXISTS (SELECT 1 FROM sales.receipt_import_allocation a WHERE a.row_id = w.row_id)
            """, Map.of("ids", receiptIds));
        jdbc.update("""
            UPDATE sales.receipt_import_row
               SET suggested_receipt_id = NULL,
                   reason = CASE WHEN reason = 'POSSIBLE_MANUAL_DUPLICATE' THEN 'NO_CANDIDATE' ELSE reason END
             WHERE suggested_receipt_id IN (:ids)
            """, Map.of("ids", receiptIds));
    }
}
