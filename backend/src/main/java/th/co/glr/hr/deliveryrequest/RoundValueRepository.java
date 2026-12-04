package th.co.glr.hr.deliveryrequest;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import th.co.glr.hr.dealquotation.WastageCalculator;

/**
 * What one sent round is worth (spec 0007): goods value of its lines, less the deposit's share. Used for the issuer's
 * expected IV amount and as the starting amount of a round's remaining invoice. Empty when any line has no reliable price.
 */
@Repository
public class RoundValueRepository {
    private final NamedParameterJdbcTemplate jdbc;

    public RoundValueRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    private record Line(BigDecimal qty, BigDecimal quotedAmount, BigDecimal quotedQty, BigDecimal approvedPrice) {}

    public Optional<DeliveryRequestDtos.ExpectedDto> expected(long ticketId, long rid) {
        var params = Map.of("t", ticketId, "r", rid);
        var quotation = jdbc.queryForList("""
            SELECT q.quotation_id, q.number, q.total_amount, q.document_language, q.origin FROM sales.delivery_request r
              JOIN sales.quotation q ON q.quotation_id = r.quotation_id
             WHERE r.delivery_request_id = :r AND r.ticket_id = :t AND q.total_amount IS NOT NULL
            """, params).stream().findFirst().orElse(null);
        if (quotation == null) {
            return Optional.empty();
        }
        BigDecimal sub = (BigDecimal) quotation.get("total_amount");
        BigDecimal total = WastageCalculator.grandTotal(sub,
            WastageCalculator.vat(sub, (String) quotation.get("document_language")));
        long quotationId = ((Number) quotation.get("quotation_id")).longValue();
        List<Line> lines = jdbc.query("""
            SELECT l.qty, qi.amount, qi.qty AS quoted_qty, ti.approved_price
              FROM sales.delivery_request_line l
              JOIN sales.ticket_item ti ON ti.item_id = l.item_id
              LEFT JOIN sales.quotation_item qi ON qi.quotation_item_id = ti.source_quotation_item_id AND qi.quotation_id = :q
             WHERE l.delivery_request_id = :r
            """, Map.of("r", rid, "q", quotationId), (rs, n) -> new Line(rs.getBigDecimal("qty"), rs.getBigDecimal("amount"),
                rs.getBigDecimal("quoted_qty"), rs.getBigDecimal("approved_price")));
        if (lines.isEmpty() || total.signum() <= 0) {
            return Optional.empty();
        }
        BigDecimal value = BigDecimal.ZERO;
        BigDecimal all;
        if (lines.stream().allMatch(l -> l.quotedAmount() != null && l.quotedQty() != null && l.quotedQty().signum() > 0)) {
            for (Line l : lines) {
                value = value.add(l.quotedAmount().multiply(l.qty()).divide(l.quotedQty(), 6, RoundingMode.HALF_UP));
            }
            all = jdbc.queryForObject("SELECT SUM(amount) FROM sales.quotation_item WHERE quotation_id = :q"
                + " AND line_type IS DISTINCT FROM 'ADJUSTMENT' AND qty > 0", Map.of("q", quotationId), BigDecimal.class);
        } else if (quotation.get("origin") == null && lines.stream().allMatch(l -> l.approvedPrice() != null)) {
            for (Line l : lines) {
                value = value.add(l.approvedPrice().multiply(l.qty()));
            }
            all = jdbc.queryForObject("SELECT SUM(approved_price * qty) FROM sales.ticket_item WHERE ticket_id = :t",
                params, BigDecimal.class);
        } else {
            return Optional.empty();
        }
        if (all == null || all.signum() <= 0) {
            return Optional.empty();
        }
        BigDecimal goods = total.multiply(value).divide(all, 2, RoundingMode.HALF_UP);
        // What was billed as deposit (the same figure the remaining invoice deducts), else what was paid before the portal.
        BigDecimal deposit = jdbc.queryForObject("""
            SELECT COALESCE(
                (SELECT total_payable FROM sales.deposit_notice WHERE ticket_id = :t AND status = 'ISSUED' AND reference = :n
                  ORDER BY deposit_notice_id DESC LIMIT 1),
                (SELECT SUM(amount) FROM sales.payment_receipt p
                  WHERE p.ticket_id = :t AND p.source = 'PRE_PORTAL'), 0)
            """, Map.of("t", ticketId, "n", quotation.get("number")), BigDecimal.class).min(total).max(BigDecimal.ZERO);
        BigDecimal share = deposit.multiply(goods).divide(total, 2, RoundingMode.HALF_UP);
        BigDecimal amount = goods.subtract(share);
        // The round that takes the last pieces takes whatever the earlier invoices left, so rounding never drifts.
        boolean last = Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT NOT EXISTS (
                SELECT 1 FROM sales.ticket_item ti WHERE ti.ticket_id = :t AND ti.qty - ti.qty_not_delivered >
                    COALESCE((SELECT SUM(l.qty) FROM sales.delivery_request_line l
                                JOIN sales.delivery_request x ON x.delivery_request_id = l.delivery_request_id
                               WHERE l.item_id = ti.item_id AND x.status NOT IN ('DRAFT', 'RETURNED')
                                 AND x.round_no <= (SELECT round_no FROM sales.delivery_request WHERE delivery_request_id = :r)), 0)
                  + COALESCE((SELECT SUM(d.qty) FROM sales.delivery_record_item d
                                JOIN sales.delivery_record dr ON dr.delivery_id = d.delivery_id
                               WHERE d.item_id = ti.item_id AND dr.delivery_request_id IS NULL), 0))
            """, params, Boolean.class));
        if (last) {
            var earlier = jdbc.queryForMap("""
                SELECT COUNT(*) AS rounds, COUNT(invoice_total) AS invoiced, COALESCE(SUM(invoice_total), 0) AS total
                  FROM sales.delivery_request
                 WHERE ticket_id = :t AND status NOT IN ('DRAFT', 'RETURNED')
                   AND round_no < (SELECT round_no FROM sales.delivery_request WHERE delivery_request_id = :r)
                """, params);
            if (((Number) earlier.get("rounds")).longValue() == ((Number) earlier.get("invoiced")).longValue()) {
                amount = total.subtract(deposit).subtract((BigDecimal) earlier.get("total")).max(BigDecimal.ZERO);
            }
        }
        return Optional.of(new DeliveryRequestDtos.ExpectedDto(amount.setScale(2, RoundingMode.HALF_UP), goods, share));
    }
}
