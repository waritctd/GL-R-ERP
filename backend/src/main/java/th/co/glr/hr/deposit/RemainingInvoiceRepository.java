package th.co.glr.hr.deposit;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.jdbc.support.KeyHolder;
import org.springframework.stereotype.Repository;

/** Persistence for sales.remaining_invoice/sales.remaining_invoice_item (V188) — the STORED
 * ใบแจ้งหนี้ส่วนที่เหลือ (GLA-99 step 2). */
@Repository
public class RemainingInvoiceRepository {

    private final NamedParameterJdbcTemplate jdbc;

    public RemainingInvoiceRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Spec 0015 AC-13: an AI number on an issued invoice whose money is not in. A round invoice looks at its round's
     * receipt; a partial notice at its OWN share of the pooled BALANCE money, oldest base_number first (the allocation of
     * RemainingInvoiceService#withPaid and BillingNoteRepository); a whole notice at the whole pool. {@code alias} is the
     * remaining_invoice alias of the caller's query. */
    public static String aiAwaitingSql(String alias) {
        return """
        ({a}.ai_number IS NOT NULL AND {a}.status = 'ISSUED' AND CASE WHEN {a}.delivery_request_id IS NOT NULL
            THEN NOT EXISTS (SELECT 1 FROM sales.delivery_request x2 WHERE x2.delivery_request_id = {a}.delivery_request_id AND x2.receipt_id IS NOT NULL)
            ELSE (SELECT COALESCE(SUM(CASE WHEN p.kind = 'ADJUSTMENT' THEN -p.amount ELSE p.amount END), 0)
            FROM sales.payment_receipt p WHERE p.ticket_id = {a}.ticket_id AND p.kind IN ('BALANCE', 'ADJUSTMENT'))
            - CASE WHEN {a}.partial THEN COALESCE((SELECT SUM(o.grand_total) FROM sales.remaining_invoice o
                WHERE o.ticket_id = {a}.ticket_id AND o.status = 'ISSUED' AND (o.delivery_request_id IS NOT NULL OR o.partial)
                  AND o.base_number < {a}.base_number), 0) ELSE 0 END <= 0 END)
        """.replace("{a}", alias);
    }

    public static final String AI_AWAITING_SQL = aiAwaitingSql("r");

    /** The customer header is the QUOTATION's party customer whenever the reference names a new-engine quotation of this
     * deal that has a party (a deal can hold several BUYER parties, and the stored snapshot may name the headline one);
     * the stored columns are used only when no such quotation resolves (legacy reference, no party). A เรียน picked from
     * the customer list ({@code addressee_customer_id}, feedback #74) wins over the quotation's customer. */
    private static final String SELECT_RI = """
        SELECT r.id, r.ticket_id, r.customer_quotation_id, r.deposit_notice_id, r.base_number, r.version,
               r.doc_number, r.status, r.superseded_by_id,
               r.reference, r.deposit_reference, r.doc_date, r.notes,
               CASE WHEN qc.name IS NOT NULL THEN qc.name ELSE r.customer_name END AS customer_name,
               CASE WHEN qc.name IS NOT NULL THEN qc.tax_id ELSE r.customer_tax_id END AS customer_tax_id,
               CASE WHEN qc.name IS NOT NULL THEN qc.branch ELSE r.customer_branch END AS customer_branch,
               CASE WHEN qc.name IS NOT NULL THEN qc.address ELSE r.customer_address END AS customer_address,
               r.project_name,
               r.items_total, r.deposit_deduction, r.net_amount, r.vat_amount, r.grand_total,
               r.created_by_id, r.created_by_name, r.preparer_id, r.preparer_name, r.created_at, r.updated_at,
               r.issued_by_id, r.issued_by_name, r.issued_at,
               r.addressee_customer_id, r.typed_total, r.delivery_request_id,
               r.ai_number, r.ai_date, r.ai_attachment_id, r.partial, r.revises_id,
               r.printed_branch, qc.customer_id AS header_customer_id,
               """ + AI_AWAITING_SQL + """
               AS ai_awaiting_money
          FROM sales.remaining_invoice r
          LEFT JOIN LATERAL (
              SELECT c.customer_id, c.name, c.tax_id, c.address, c.branch
                FROM customers.customer c
               WHERE c.customer_id = COALESCE(r.addressee_customer_id, (
                     SELECT dp.customer_id
                       FROM sales.quotation q
                       JOIN sales.deal_party dp ON dp.party_id = q.party_id
                      WHERE q.ticket_id = r.ticket_id AND q.origin IS NOT NULL
                        AND (q.quotation_id = r.customer_quotation_id
                             OR (r.customer_quotation_id IS NULL AND q.number = r.reference))
                      ORDER BY q.quotation_id DESC LIMIT 1))) qc ON TRUE
        """;

    public List<RemainingInvoiceDocumentDto> findByTicket(long ticketId) {
        List<RemainingInvoiceDocumentDto> rows = jdbc.query(
            SELECT_RI + " WHERE r.ticket_id = :id ORDER BY COALESCE(r.base_number, ''), r.version",
            Map.of("id", ticketId), (rs, n) -> mapRow(rs));
        return withItems(rows);
    }

    public Optional<RemainingInvoiceDocumentDto> findById(long id) {
        List<RemainingInvoiceDocumentDto> rows = jdbc.query(
            SELECT_RI + " WHERE r.id = :id", Map.of("id", id), (rs, n) -> mapRow(rs));
        return withItems(rows).stream().findFirst();
    }

    /** One query for every row's items, not one query per row — a deal with several revisions on its document list
     * would otherwise fan out, matching ImportRequestRepository's own withItems reasoning. */
    private List<RemainingInvoiceDocumentDto> withItems(List<RemainingInvoiceDocumentDto> rows) {
        if (rows.isEmpty()) return rows;
        List<Long> ids = rows.stream().map(RemainingInvoiceDocumentDto::id).toList();
        Map<Long, List<RemainingInvoiceDocumentItemDto>> byParent = new LinkedHashMap<>();
        jdbc.query("""
            SELECT id, remaining_invoice_id, seq, description, qty, unit, unit_price,
                   discount_label, net_unit_price, amount, source_seq
              FROM sales.remaining_invoice_item
             WHERE remaining_invoice_id IN (:ids)
             ORDER BY remaining_invoice_id, seq
            """, Map.of("ids", ids), rs -> {
                byParent.computeIfAbsent(rs.getLong("remaining_invoice_id"), k -> new ArrayList<>())
                    .add(new RemainingInvoiceDocumentItemDto(
                        rs.getLong("id"), rs.getLong("remaining_invoice_id"), rs.getInt("seq"),
                        rs.getString("description"), rs.getBigDecimal("qty"), rs.getString("unit"),
                        rs.getBigDecimal("unit_price"), rs.getString("discount_label"),
                        rs.getBigDecimal("net_unit_price"), rs.getBigDecimal("amount"),
                        (Integer) rs.getObject("source_seq")));
            });
        return rows.stream().map(r -> withItems(r, byParent.getOrDefault(r.id(), List.of()))).toList();
    }

    private static RemainingInvoiceDocumentDto withItems(RemainingInvoiceDocumentDto r,
            List<RemainingInvoiceDocumentItemDto> items) {
        return new RemainingInvoiceDocumentDto(r.id(), r.ticketId(), r.customerQuotationId(),
            r.depositNoticeId(), r.baseNumber(), r.version(), r.docNumber(), r.status(), r.supersededById(),
            r.reference(), r.depositReference(), r.docDate(), r.notes(),
            r.customerName(), r.customerTaxId(), r.customerBranch(), r.customerAddress(), r.projectName(),
            r.itemsTotal(), r.depositDeduction(), r.netAmount(), r.vatAmount(), r.grandTotal(),
            r.createdById(), r.createdByName(), r.preparerId(), r.preparerName(), r.createdAt(), r.updatedAt(),
            r.issuedById(), r.issuedByName(), r.issuedAt(), r.addresseeCustomerId(), r.typedTotal(), r.deliveryRequestId(), items,
            r.aiNumber(), r.aiDate(), r.aiAttachmentId(), r.aiAwaitingMoney(), r.partial(), null, null, r.revisesId(),
            r.printedBranch(), r.customerId());
    }

    @SuppressWarnings("unchecked")
    private static RemainingInvoiceDocumentDto mapRow(java.sql.ResultSet rs) throws java.sql.SQLException {
        java.sql.Array notesArr = rs.getArray("notes");
        List<String> notes = notesArr == null ? List.of() : List.of((String[]) notesArr.getArray());
        return new RemainingInvoiceDocumentDto(
            rs.getLong("id"), rs.getLong("ticket_id"),
            (Long) rs.getObject("customer_quotation_id"), (Long) rs.getObject("deposit_notice_id"),
            rs.getString("base_number"), rs.getInt("version"), rs.getString("doc_number"), rs.getString("status"),
            (Long) rs.getObject("superseded_by_id"),
            rs.getString("reference"), rs.getString("deposit_reference"), localDate(rs, "doc_date"), notes,
            rs.getString("customer_name"), rs.getString("customer_tax_id"),
            // request #153: the branch the rep chose, else (never chosen) the customer's own branch as before
            th.co.glr.hr.customer.CustomerPrintRule.branch(rs.getString("printed_branch") != null ? rs.getString("printed_branch")
                : rs.getString("customer_branch"), rs.getString("customer_tax_id")),
            th.co.glr.hr.customer.CustomerPrintRule.addressOnly(rs.getString("customer_address"), rs.getString("customer_branch"), rs.getString("customer_tax_id")),
            rs.getString("project_name"),
            rs.getBigDecimal("items_total"), rs.getBigDecimal("deposit_deduction"),
            rs.getBigDecimal("net_amount"), rs.getBigDecimal("vat_amount"), rs.getBigDecimal("grand_total"),
            (Long) rs.getObject("created_by_id"), rs.getString("created_by_name"),
            (Long) rs.getObject("preparer_id"), rs.getString("preparer_name"),
            offsetDateTime(rs, "created_at"), offsetDateTime(rs, "updated_at"),
            (Long) rs.getObject("issued_by_id"), rs.getString("issued_by_name"), offsetDateTime(rs, "issued_at"),
            (Long) rs.getObject("addressee_customer_id"), rs.getBigDecimal("typed_total"), (Long) rs.getObject("delivery_request_id"), List.of(),
            rs.getString("ai_number"), localDate(rs, "ai_date"), (Long) rs.getObject("ai_attachment_id"), rs.getBoolean("ai_awaiting_money"),
            rs.getBoolean("partial"), null, null, (Long) rs.getObject("revises_id"),
            rs.getString("printed_branch"), (Long) rs.getObject("header_customer_id"));
    }

    private static LocalDate localDate(java.sql.ResultSet rs, String col) throws java.sql.SQLException {
        java.sql.Date d = rs.getDate(col);
        return d == null ? null : d.toLocalDate();
    }

    private static OffsetDateTime offsetDateTime(java.sql.ResultSet rs, String col) throws java.sql.SQLException {
        java.sql.Timestamp ts = rs.getTimestamp(col);
        return ts == null ? null : ts.toInstant().atOffset(java.time.ZoneOffset.UTC);
    }

    // ── Writes ────────────────────────────────────────────────────────────────────────────────

    public long insertDraft(long ticketId, Long customerQuotationId, Long depositNoticeId,
            String reference, String depositReference, LocalDate docDate, List<String> notes,
            String customerName, String customerTaxId, String customerBranch, String customerAddress,
            String projectName, BigDecimal itemsTotal, BigDecimal depositDeduction, BigDecimal netAmount,
            BigDecimal vatAmount, BigDecimal grandTotal, BigDecimal typedTotal, IssueNames names, long actorId, String actorName) {
        KeyHolder keys = new GeneratedKeyHolder();
        jdbc.update("""
            INSERT INTO sales.remaining_invoice
                (ticket_id, customer_quotation_id, deposit_notice_id, status,
                 reference, deposit_reference, doc_date, notes,
                 customer_name, customer_tax_id, customer_branch, customer_address, project_name,
                 items_total, deposit_deduction, net_amount, vat_amount, grand_total, typed_total,
                 created_by_id, created_by_name, addressee_customer_id, preparer_id, preparer_name)
            VALUES (:ticketId, :quotationId, :depositNoticeId, 'DRAFT',
                    :reference, :depositReference, :docDate, :notes,
                    :customerName, :customerTaxId, :customerBranch, :customerAddress, :projectName,
                    :itemsTotal, :depositDeduction, :netAmount, :vatAmount, :grandTotal, :typedTotal,
                    :actorId, :actorName, :addresseeCustomerId,
                    -- ผู้จัดทำ defaults to the deal's owner (the actor only when the ticket has none)
                    COALESCE((SELECT t.created_by FROM sales.ticket t WHERE t.ticket_id = :ticketId), :actorId),
                    COALESCE((SELECT {NAME}
                                FROM sales.ticket t JOIN hr.employee e ON e.employee_id = t.created_by
                               WHERE t.ticket_id = :ticketId), :actorName))
            """.replace("{NAME}", DepositNoticeRepository.PREPARER_NAME_SQL),
            DepositNoticeRepository.addNames(new MapSqlParameterSource(), names)
                .addValue("ticketId", ticketId).addValue("quotationId", customerQuotationId)
                .addValue("depositNoticeId", depositNoticeId)
                .addValue("reference", reference).addValue("depositReference", depositReference)
                .addValue("docDate", docDate)
                .addValue("notes", notes == null ? new String[0] : notes.toArray(new String[0]))
                .addValue("customerName", customerName).addValue("customerTaxId", customerTaxId)
                .addValue("customerBranch", customerBranch).addValue("customerAddress", customerAddress)
                .addValue("projectName", projectName)
                .addValue("itemsTotal", itemsTotal).addValue("depositDeduction", depositDeduction)
                .addValue("netAmount", netAmount).addValue("vatAmount", vatAmount).addValue("grandTotal", grandTotal)
                .addValue("typedTotal", typedTotal)
                .addValue("actorId", actorId).addValue("actorName", actorName),
            keys, new String[] {"id"});
        return keys.getKey().longValue();
    }

    /** Feedback #88: the rep's typed VAT-inclusive total (null = computed), stored beside the snapshot it produced. */
    public void setTypedTotal(long id, BigDecimal typedTotal) {
        jdbc.update("UPDATE sales.remaining_invoice SET typed_total = :t WHERE id = :id",
            new MapSqlParameterSource().addValue("t", typedTotal == null ? null : typedTotal.setScale(2, java.math.RoundingMode.HALF_UP))
                .addValue("id", id));
    }

    /** Request #153: the branch printed after the company name. Null is "never chosen" and prints the customer's own. */
    public void setPrintedBranch(long id, String printedBranch) {
        jdbc.update("UPDATE sales.remaining_invoice SET printed_branch = :b WHERE id = :id",
            new MapSqlParameterSource().addValue("b", th.co.glr.hr.customer.CustomerPrintRule.chosenBranch(printedBranch)).addValue("id", id));
    }

    public void setDeliveryRequest(long id, Long deliveryRequestId) {
        jdbc.update("UPDATE sales.remaining_invoice SET delivery_request_id = :r WHERE id = :id",
            new MapSqlParameterSource().addValue("r", deliveryRequestId).addValue("id", id));
    }

    /** Spec 0029: marks a DRAFT as a partial notice; {@code revisesId} is the ISSUED notice a revision replaces. */
    public void setPartial(long id, boolean partial, Long revisesId) {
        jdbc.update("UPDATE sales.remaining_invoice SET partial = :p, revises_id = :r WHERE id = :id",
            new MapSqlParameterSource().addValue("p", partial).addValue("r", revisesId).addValue("id", id));
    }

    public Optional<Long> revisesId(long id) {
        return jdbc.queryForList("SELECT revises_id FROM sales.remaining_invoice WHERE id = :id AND revises_id IS NOT NULL",
            Map.of("id", id), Long.class).stream().findFirst();
    }

    /** The row itself and the ISSUED notice it revises: neither counts as "already billed" or against the cap. */
    public java.util.Set<Long> selfIds(long id) {
        java.util.Set<Long> ids = new java.util.HashSet<>();
        ids.add(id);
        revisesId(id).ifPresent(ids::add);
        return ids;
    }

    /** Quantity already billed per resolved line seq by the ISSUED partial notices of this quotation, leaving out {@code excludeIds}. */
    public Map<Integer, BigDecimal> billedBySeq(long ticketId, Long quotationId, java.util.Collection<Long> excludeIds) {
        Map<Integer, BigDecimal> out = new java.util.HashMap<>();
        jdbc.query("""
            SELECT i.source_seq, SUM(i.qty) AS qty
              FROM sales.remaining_invoice r JOIN sales.remaining_invoice_item i ON i.remaining_invoice_id = r.id
             WHERE r.ticket_id = :t AND r.status = 'ISSUED' AND r.partial AND i.source_seq IS NOT NULL
               AND r.customer_quotation_id IS NOT DISTINCT FROM :q AND r.id <> ALL(:ex)
             GROUP BY i.source_seq
            """, new MapSqlParameterSource().addValue("t", ticketId).addValue("q", quotationId)
                .addValue("ex", (excludeIds == null ? List.<Long>of() : List.copyOf(excludeIds)).toArray(new Long[0])),
            rs -> { out.put(rs.getInt("source_seq"), rs.getBigDecimal("qty")); });
        return out;
    }

    /** One line of a round: what it says, the quotation line it came from (null when unlinked) and its quantity. */
    public record RoundLine(String description, String quotationDescription, BigDecimal qty) {}

    public List<RoundLine> roundLines(long ticketId, long deliveryRequestId) {
        return jdbc.query("""
            SELECT CONCAT_WS(' ', ti.brand, ti.model, ti.color, ti.texture, ti.size) AS description,
                   qi.description AS quotation_description, l.qty
              FROM sales.delivery_request_line l
              JOIN sales.delivery_request r ON r.delivery_request_id = l.delivery_request_id
              JOIN sales.ticket_item ti ON ti.item_id = l.item_id
              LEFT JOIN sales.quotation_item qi ON qi.quotation_item_id = ti.source_quotation_item_id
             WHERE l.delivery_request_id = :r AND r.ticket_id = :t AND l.qty > 0
             ORDER BY ti.sort_order, ti.item_id
            """, Map.of("r", deliveryRequestId, "t", ticketId),
            (rs, n) -> new RoundLine(rs.getString("description"), rs.getString("quotation_description"), rs.getBigDecimal("qty")));
    }

    /** The round number of a sent round of this deal; empty for a draft, a returned one or another deal's. */
    public Optional<Integer> sentRoundNo(long ticketId, long deliveryRequestId) {
        return jdbc.queryForList("""
            SELECT round_no FROM sales.delivery_request
             WHERE delivery_request_id = :r AND ticket_id = :t AND status NOT IN ('DRAFT', 'RETURNED')
            """, Map.of("r", deliveryRequestId, "t", ticketId), Integer.class).stream().findFirst();
    }

    /** A revision keeps the preparer chosen on the document it corrects. */
    public void copyPreparer(long id, long preparerId, String preparerName) {
        jdbc.update("UPDATE sales.remaining_invoice SET preparer_id = :p, preparer_name = :n WHERE id = :id",
            Map.of("p", preparerId, "n", preparerName == null ? "" : preparerName, "id", id));
    }

    /** Replaces every line, renumbering seq from 1 in the order supplied. Callers use it on DRAFT and ISSUED rows
     * only (an issued one is edited in place); a SUPERSEDED row's items stay frozen. */
    public void replaceItems(long remainingInvoiceId, List<RemainingInvoiceItemDto> items) {
        jdbc.update("DELETE FROM sales.remaining_invoice_item WHERE remaining_invoice_id = :id",
            Map.of("id", remainingInvoiceId));
        int seq = 1;
        for (RemainingInvoiceItemDto it : items) {
            jdbc.update("""
                INSERT INTO sales.remaining_invoice_item
                    (remaining_invoice_id, seq, description, qty, unit, unit_price, discount_label,
                     net_unit_price, amount, source_seq)
                VALUES (:parent, :seq, :description, :qty, :unit, :unitPrice, :discountLabel,
                        :netUnitPrice, :amount, :sourceSeq)
                """,
                new MapSqlParameterSource()
                    .addValue("parent", remainingInvoiceId)
                    .addValue("seq", seq++)
                    .addValue("description", it.description())
                    .addValue("qty", it.qty()).addValue("unit", it.unit())
                    .addValue("unitPrice", it.unitPrice()).addValue("discountLabel", it.discountLabel())
                    .addValue("netUnitPrice", it.netUnitPrice()).addValue("amount", it.amount())
                    .addValue("sourceSeq", it.sourceSeq()));
        }
    }

    /** UNCONDITIONAL set of the dialog fields on a DRAFT or an ISSUED row (an issued one is edited in place) — the
     * WHERE clause refuses SUPERSEDED, not the caller. */
    public int updateDraftFields(long id, String reference, String depositReference,
            LocalDate docDate, List<String> notes, Long preparerId, IssueNames names, String expectedStatus) {
        return jdbc.update("""
            UPDATE sales.remaining_invoice
               SET reference = :reference, deposit_reference = :depositReference, doc_date = :docDate,
                   notes = :notes, addressee_customer_id = :addresseeCustomerId,
                   -- a null preparerId keeps the stored preparer
                   preparer_id = COALESCE(CAST(:preparerId AS bigint), preparer_id),
                   preparer_name = CASE WHEN CAST(:preparerId AS bigint) IS NULL THEN preparer_name ELSE
                       (SELECT {NAME}
                          FROM hr.employee e WHERE e.employee_id = :preparerId) END,
                   updated_at = now()
             WHERE id = :id AND status = :expectedStatus
            """.replace("{NAME}", DepositNoticeRepository.PREPARER_NAME_SQL), DepositNoticeRepository.addNames(new MapSqlParameterSource(), names)
                .addValue("id", id).addValue("expectedStatus", expectedStatus)
                .addValue("reference", reference).addValue("depositReference", depositReference)
                .addValue("docDate", docDate).addValue("preparerId", preparerId)
                .addValue("notes", notes == null ? new String[0] : notes.toArray(new String[0])));
    }

    /** Re-snapshot the priced content (items applied separately via #replaceItems) — DRAFT or ISSUED (an issued
     * invoice follows an edited deposit notice), never SUPERSEDED. Used by RemainingInvoiceService#updateDraft's own
     * re-snapshot step and DepositNoticeService#refreshRemainingInvoices. */
    public int updateSnapshot(long id, Long depositNoticeId, String customerName, String customerTaxId,
            String customerBranch, String customerAddress, String projectName,
            BigDecimal itemsTotal, BigDecimal depositDeduction, BigDecimal netAmount,
            BigDecimal vatAmount, BigDecimal grandTotal, String expectedStatus) {
        return jdbc.update("""
            UPDATE sales.remaining_invoice
               SET deposit_notice_id = :depositNoticeId,
                   customer_name = :customerName, customer_tax_id = :customerTaxId,
                   customer_branch = :customerBranch, customer_address = :customerAddress,
                   project_name = :projectName,
                   items_total = :itemsTotal, deposit_deduction = :depositDeduction,
                   net_amount = :netAmount, vat_amount = :vatAmount, grand_total = :grandTotal,
                   updated_at = now()
             WHERE id = :id AND status = :expectedStatus
            """, new MapSqlParameterSource()
                .addValue("id", id).addValue("expectedStatus", expectedStatus).addValue("depositNoticeId", depositNoticeId)
                .addValue("customerName", customerName).addValue("customerTaxId", customerTaxId)
                .addValue("customerBranch", customerBranch).addValue("customerAddress", customerAddress)
                .addValue("projectName", projectName)
                .addValue("itemsTotal", itemsTotal).addValue("depositDeduction", depositDeduction)
                .addValue("netAmount", netAmount).addValue("vatAmount", vatAmount).addValue("grandTotal", grandTotal));
    }

    /** One's currently-ISSUED base_number/version, locked FOR UPDATE for the remainder of the caller's transaction.
     * Empty when this is the FIRST issue for this (deal, quotation) — nothing to carry forward, the caller mints a
     * fresh base_number via #nextDocNumber instead. */
    public record PredecessorNumber(long id, String baseNumber, int version) {}

    /** A partial notice is its own chain: its revision names the ISSUED row it replaces ({@code revises_id}); a first issue has none. */
    public Optional<PredecessorNumber> lockIssuedPartialPredecessor(long draftId) {
        return jdbc.query("""
            SELECT p.id, p.base_number, p.version FROM sales.remaining_invoice p
              JOIN sales.remaining_invoice d ON d.revises_id = p.id
             WHERE d.id = :id AND p.status = 'ISSUED' AND p.partial FOR UPDATE OF p
            """, Map.of("id", draftId), rs -> {
                if (!rs.next()) return Optional.<PredecessorNumber>empty();
                return Optional.of(new PredecessorNumber(rs.getLong("id"), rs.getString("base_number"), rs.getInt("version")));
            });
    }

    public Optional<PredecessorNumber> lockIssuedPredecessor(long ticketId, Long customerQuotationId, Long deliveryRequestId) {
        // A round is one chain whatever quotation it was billed from: a new number would move it behind later rounds
        // in the order received money is counted.
        String where = "ticket_id = :ticketId AND status = 'ISSUED' AND " + (deliveryRequestId != null
            ? "delivery_request_id = :roundId"
            : "delivery_request_id IS NULL AND customer_quotation_id "
                + (customerQuotationId == null ? "IS NULL" : "= :quotationId"));
        return jdbc.query("SELECT id, base_number, version FROM sales.remaining_invoice WHERE " + where + " FOR UPDATE",
            new MapSqlParameterSource().addValue("ticketId", ticketId).addValue("quotationId", customerQuotationId)
                .addValue("roundId", deliveryRequestId),
            rs -> {
                if (!rs.next()) return Optional.<PredecessorNumber>empty();
                return Optional.of(new PredecessorNumber(rs.getLong("id"), rs.getString("base_number"), rs.getInt("version")));
            });
    }

    /** The deal's pooled balance money: BALANCE receipts less ADJUSTMENTs (the same sum laterRoundHoldsMoney reads). */
    public BigDecimal pooledBalanceMoney(long ticketId) {
        BigDecimal v = jdbc.queryForObject("""
            SELECT COALESCE(SUM(CASE WHEN kind = 'ADJUSTMENT' THEN -amount ELSE amount END), 0)
              FROM sales.payment_receipt WHERE ticket_id = :t AND kind IN ('BALANCE', 'ADJUSTMENT')
            """, Map.of("t", ticketId), BigDecimal.class);
        return v == null ? BigDecimal.ZERO : v;
    }

    /** True when received money is already counted on a round invoice numbered after {@code baseNumber}, so raising
     * this one from {@code total} would take it back (same order as BillingNoteRepository's allocation). */
    public boolean laterRoundHoldsMoney(long ticketId, String baseNumber, BigDecimal total) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS (SELECT 1 FROM sales.remaining_invoice
                            WHERE ticket_id = :t AND status = 'ISSUED' AND (delivery_request_id IS NOT NULL OR partial) AND base_number > :b)
               AND (SELECT COALESCE(SUM(CASE WHEN kind = 'ADJUSTMENT' THEN -amount ELSE amount END), 0)
                      FROM sales.payment_receipt WHERE ticket_id = :t AND kind IN ('BALANCE', 'ADJUSTMENT'))
                   > :total + (SELECT COALESCE(SUM(grand_total), 0) FROM sales.remaining_invoice
                                WHERE ticket_id = :t AND status = 'ISSUED' AND (delivery_request_id IS NOT NULL OR partial) AND base_number < :b)
            """, new MapSqlParameterSource().addValue("t", ticketId).addValue("b", baseNumber).addValue("total", total),
            Boolean.class));
    }

    /** Compare-and-set DRAFT -> ISSUED. Returns rows affected; 0 means someone else issued, revised away, or
     * deleted this DRAFT first — the caller must treat that as a 409, never as success (same discipline
     * DepositNoticeRepository#issue/ImportRequestRepository#issue already document). */
    public int issue(long id, String baseNumber, int version, String docNumber, long actorId, String actorName) {
        return jdbc.update("""
            UPDATE sales.remaining_invoice
               SET status = 'ISSUED', base_number = :baseNumber, version = :version, doc_number = :docNumber,
                   issued_by_id = :actorId, issued_by_name = :actorName, issued_at = now(), updated_at = now()
             WHERE id = :id AND status = 'DRAFT'
            """, new MapSqlParameterSource().addValue("id", id).addValue("baseNumber", baseNumber)
                .addValue("version", version).addValue("docNumber", docNumber)
                .addValue("actorId", actorId).addValue("actorName", actorName));
    }

    public int supersede(long oldId, long newId) {
        return jdbc.update("""
            UPDATE sales.remaining_invoice
               SET status = 'SUPERSEDED', superseded_by_id = :newId, updated_at = now()
             WHERE id = :oldId AND status = 'ISSUED'
            """, new MapSqlParameterSource().addValue("oldId", oldId).addValue("newId", newId));
    }

    public int deleteDraft(long id) {
        return jdbc.update("DELETE FROM sales.remaining_invoice WHERE id = :id AND status = 'DRAFT'", Map.of("id", id));
    }

    /** Next GLR<yy><5-digit seq> for the Buddhist year, from the shared sales.document_sequence (doc_type 'AR_GLR')
     * — mechanism identical to DepositNoticeRepository#nextDocNumber/ImportRequestRepository#nextDocNumber. */
    public String nextDocNumber(int yearTh) {
        return th.co.glr.hr.common.ArGlrSequence.next(jdbc, yearTh);
    }

}
