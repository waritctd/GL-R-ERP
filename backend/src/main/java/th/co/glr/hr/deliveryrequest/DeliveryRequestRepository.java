package th.co.glr.hr.deliveryrequest;

import java.math.BigDecimal;
import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.ApprovedQuotationDto;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.FileDto;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.LineDto;
import th.co.glr.hr.common.PageRequest;
import th.co.glr.hr.dealquotation.WastageCalculator;
import th.co.glr.hr.deposit.DepositNoticeRepository;

@Repository
public class DeliveryRequestRepository {
    private static final String NAME = "NULLIF(TRIM(CONCAT_WS(' ', %s.first_name_th, %s.last_name_th)), '')";

    private static final String DISPLAY_CODE_SQL = "CASE WHEN t.child_kind = 'ADD_ON' THEN t.code ELSE t.code || '-1' END";

    private final NamedParameterJdbcTemplate jdbc;

    public DeliveryRequestRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** A round's own columns plus the quotation number and the names of the people who acted. */
    public record Row(long id, long ticketId, int roundNo, String status, Long quotationId, String quotationNumber,
                      String note, List<String> returnReasonCodes, String returnReasonText, String requestedByName,
                      Instant sentAt, String forwardedByName, Instant forwardedAt, List<String> untickedDocs,
                      Long requestedById, String invoiceNumber, java.time.LocalDate invoiceDate, BigDecimal invoiceTotal,
                      BigDecimal recordedAmount, Long receiptId, Long invoiceAttachmentId, String invoicedByName,
                      Instant invoicedAt, java.time.LocalDate requestedDate, boolean customerPickup, String paymentState,
                      Long invoiceCustomerId, String invoiceCustomerSource,
                      String invoiceCustomerName, String invoiceCustomerTaxId, String invoiceCustomerBranch,
                      String invoiceCustomerAddress,
                      String deliveryAddressSource, String deliveryAddress, String deliveryMapUrl,
                      List<DeliveryRequestDtos.DeliveryContact> deliveryContacts,
                      java.time.LocalDate plannedShipDate, String shipStatus, String shipRemark, int correctionCount,
                      String customerCode, String customerCodeName, String customerCodeSetByName, Instant customerCodeSetAt,
                      boolean invoicedOutside, Instant warehouseCheckedAt) {}

    /** One row of a round's delivery history (S2). */
    public record EventRow(String kind, String shipStatus, String reason, long actorId, String actorName, Instant createdAt) {}

    /** One ticket_item's coverage facts for a new round (see {@link #coverage}). */
    public record Coverage(long itemId, String description, String unit, BigDecimal qty, BigDecimal remaining) {}

    private static final String ROW_SELECT = """
        SELECT r.delivery_request_id, r.ticket_id, r.round_no, r.status, r.quotation_id, q.number AS quotation_number,
               r.note, r.return_reason_codes, r.return_reason_text, %s AS requested_by_name, r.sent_at,
               %s AS forwarded_by_name, r.forwarded_at, r.unticked_docs, r.requested_by,
               r.invoice_number, r.invoice_date, r.invoice_total, r.recorded_amount, r.receipt_id,
               r.invoice_attachment_id, %s AS invoiced_by_name, r.invoiced_at, r.requested_date, r.customer_pickup, r.payment_state,
               r.invoice_customer_id, r.invoice_customer_source, r.invoice_customer_name, r.invoice_customer_tax_id,
               r.invoice_customer_branch, r.invoice_customer_address,
               r.delivery_address_source, r.delivery_address, r.delivery_map_url, r.delivery_contacts::text AS delivery_contacts, r.planned_ship_date,
               r.ship_status, r.ship_remark,
               r.customer_code, ac.name AS customer_code_name, %s AS customer_code_set_by_name, r.customer_code_set_at,
               r.invoiced_outside, r.warehouse_checked_at,
               (SELECT count(*) FROM sales.delivery_request_event ev WHERE ev.delivery_request_id = r.delivery_request_id
                   AND ev.kind = 'DOC_CORRECTION') AS correction_count
          FROM sales.delivery_request r
          LEFT JOIN sales.quotation q ON q.quotation_id = r.quotation_id
          LEFT JOIN hr.employee rb ON rb.employee_id = r.requested_by
          LEFT JOIN hr.employee fb ON fb.employee_id = r.forwarded_by
          LEFT JOIN hr.employee ib ON ib.employee_id = r.invoiced_by
          LEFT JOIN customers.accounting_code ac ON ac.code = r.customer_code
          LEFT JOIN hr.employee cb ON cb.employee_id = r.customer_code_set_by
        """.formatted(NAME.formatted("rb", "rb"), NAME.formatted("fb", "fb"), NAME.formatted("ib", "ib"),
            NAME.formatted("cb", "cb"));

    public List<Row> findByTicket(long ticketId) {
        return jdbc.query(ROW_SELECT + " WHERE r.ticket_id = :t ORDER BY r.round_no DESC",
            Map.of("t", ticketId), (rs, n) -> map(rs));
    }

    /** Account's list scope on a query over {@code t}, or nothing for the other readers. */
    private static String scope(boolean account) {
        return account ? " AND " + th.co.glr.hr.ticket.TicketRepository.accountScopePredicate() : "";
    }

    private static MapSqlParameterSource scopeParams() {
        var params = new MapSqlParameterSource();
        th.co.glr.hr.ticket.TicketRepository.addAccountScopeParams(params);
        return params;
    }

    /** Waiting for its tax invoice; also counted on ภาพรวมผู้บริหาร. Aliases: r the round, t the ticket. */
    public static final String WAITING = "r.status = 'FORWARDED' AND t.lifecycle NOT IN ('CLOSED_LOST', 'CANCELLED', 'COMPLETED')";

    /** Every FORWARDED round of a deal not closed (a paused one can still be invoiced), the day it is meant to ship first (the planned ship date, else the requested date; none last), then longest waiting. */
    public List<Row> awaitingInvoice(boolean account) {
        return jdbc.query(ROW_SELECT + " JOIN sales.ticket t ON t.ticket_id = r.ticket_id WHERE " + WAITING + scope(account)
            + " ORDER BY COALESCE(r.planned_ship_date, r.requested_date) NULLS LAST, r.forwarded_at, r.delivery_request_id",
            scopeParams(), (rs, n) -> map(rs));
    }

    private static final String INVOICE_JOINS = """
              JOIN sales.ticket t ON t.ticket_id = %1$s.ticket_id
              LEFT JOIN customers.project p ON p.project_id = t.project_id
              LEFT JOIN hr.employee ow ON ow.employee_id = t.created_by
              LEFT JOIN hr.employee kb ON kb.employee_id = t.keyed_by
        """;

    /** The page's search and rep filter. {@code invoice} is the alias holding the invoice's number and {@code customer} its buyer:
     * the round, or the copy its void kept. */
    private static String invoiceSearch(String invoice, String customer, boolean account) {
        return """
               AND (CAST(:rep AS bigint) IS NULL OR t.created_by = :rep OR t.keyed_by = :rep)
               AND (CAST(:q AS text) IS NULL OR %1$s.invoice_number ILIKE :q OR %2$s ILIKE :q OR t.customer_name ILIKE :q
                    OR %3$s ILIKE :q OR p.name ILIKE :q OR %4$s ILIKE :q OR %5$s ILIKE :q
                    OR EXISTS (SELECT 1 FROM sales.quotation sq WHERE sq.quotation_id = r.quotation_id AND sq.number ILIKE :q)
                    OR EXISTS (SELECT 1 FROM sales.import_request sir WHERE sir.ticket_id = t.ticket_id AND sir.status = 'ISSUED'
                                  AND sir.doc_number ILIKE :q))
            """.formatted(invoice, customer, DISPLAY_CODE_SQL, NAME.formatted("ow", "ow"), NAME.formatted("kb", "kb")) + scope(account);
    }

    /** The name an INVOICED round shows: the frozen copy, else (invoiced before V264 kept one) the pick, else the buyer of its
     * quotation. The SQL twin of {@code DeliveryRequestService#roundBuyer}; null falls to the job's own customer. */
    private static final String SHOWN_BUYER = """
        COALESCE(r.invoice_customer_name, (SELECT c.name FROM customers.customer c WHERE c.customer_id = COALESCE(r.invoice_customer_id,
            (SELECT a.addressee_customer_id FROM (
                SELECT dn.addressee_customer_id, dn.updated_at FROM sales.deposit_notice dn JOIN sales.quotation n ON n.quotation_id = r.quotation_id
                 WHERE dn.ticket_id = r.ticket_id AND dn.reference = n.number AND dn.status NOT IN ('SUPERSEDED', 'CANCELLED')
                UNION ALL
                SELECT ri.addressee_customer_id, ri.updated_at FROM sales.remaining_invoice ri
                  LEFT JOIN sales.quotation cq ON cq.quotation_id = ri.customer_quotation_id
                  JOIN sales.quotation n ON n.quotation_id = r.quotation_id
                 WHERE ri.ticket_id = r.ticket_id AND COALESCE(cq.number, ri.reference) = n.number AND ri.status <> 'SUPERSEDED'
                ORDER BY updated_at DESC LIMIT 1) a),
            (SELECT dp.customer_id FROM sales.quotation q JOIN sales.deal_party dp ON dp.party_id = q.party_id
              WHERE q.ticket_id = r.ticket_id AND q.origin IS NOT NULL
                AND q.number = (SELECT n.number FROM sales.quotation n WHERE n.quotation_id = r.quotation_id)
              ORDER BY CASE WHEN %s THEN 0 ELSE 1 END, q.quotation_id DESC LIMIT 1))))
        """.formatted(th.co.glr.hr.deposit.DepositNoticeRepository.BILLABLE_Q);

    private static String issuedFrom(boolean account) {
        return " FROM sales.delivery_request r " + INVOICE_JOINS.formatted("r") + " WHERE r.status = 'INVOICED' "
            + invoiceSearch("r", SHOWN_BUYER, account);
    }

    private static String cancelledFrom(boolean account) {
        return " FROM sales.invoice_void v " + INVOICE_JOINS.formatted("v")
            + " LEFT JOIN sales.delivery_request r ON r.delivery_request_id = v.delivery_request_id WHERE TRUE "
            + invoiceSearch("v", "v.customer_name", account);
    }

    private static MapSqlParameterSource invoiceParams(String q, Long repId) {
        return scopeParams().addValue("q", like(q)).addValue("rep", repId);
    }

    /** One page of INVOICED rounds, newest first. */
    public List<Row> issued(String q, Long repId, boolean account, PageRequest page) {
        List<Long> ids = jdbc.queryForList("SELECT r.delivery_request_id" + issuedFrom(account)
            + " ORDER BY r.invoiced_at DESC, r.delivery_request_id DESC LIMIT :lim OFFSET :off",
            invoiceParams(q, repId).addValue("lim", page.size()).addValue("off", page.offset()), Long.class);
        if (ids.isEmpty()) {
            return List.of();
        }
        return jdbc.query(ROW_SELECT + " WHERE r.delivery_request_id IN (:ids) ORDER BY r.invoiced_at DESC, r.delivery_request_id DESC",
            Map.of("ids", ids), (rs, n) -> map(rs));
    }

    public int countIssued(String q, Long repId, boolean account) {
        return jdbc.queryForObject("SELECT COUNT(*)" + issuedFrom(account), invoiceParams(q, repId), Integer.class);
    }

    public int countCancelled(String q, Long repId, boolean account) {
        return jdbc.queryForObject("SELECT COUNT(*)" + cancelledFrom(account), invoiceParams(q, repId), Integer.class);
    }

    /** One page of voided invoices, newest first. A copy backfilled from an event has no customer: the job's own name stands in. */
    public List<DeliveryRequestDtos.CancelledInvoiceItem> cancelled(String q, Long repId, boolean account, PageRequest page) {
        var rows = jdbc.queryForList("""
            SELECT v.void_id, v.delivery_request_id, v.ticket_id, v.round_no, %s AS display_code,
                   COALESCE(v.customer_name, t.customer_name) AS buyer, p.name AS project_name, v.invoice_number, v.invoice_date,
                   v.invoice_total, v.customer_tax_id, v.customer_branch, v.payment_state, v.reason, v.voided_at,
                   (SELECT %s FROM hr.employee vb WHERE vb.employee_id = v.voided_by) AS voided_by_name,
                   t.created_by, %s AS rep_name
            """.formatted(DISPLAY_CODE_SQL, NAME.formatted("vb", "vb"), NAME.formatted("ow", "ow")) + cancelledFrom(account)
            + " ORDER BY v.voided_at DESC, v.void_id DESC LIMIT :lim OFFSET :off",
            invoiceParams(q, repId).addValue("lim", page.size()).addValue("off", page.offset()));
        var facts = rowFacts(rows.stream().map(v -> (Long) v.get("delivery_request_id")).filter(java.util.Objects::nonNull).toList());
        return rows.stream().map(v -> {
            Long rid = (Long) v.get("delivery_request_id");
            RowFacts f = rid == null ? null : facts.get(rid);
            String taxId = (String) v.get("customer_tax_id");
            String branch = (String) v.get("customer_branch");
            java.sql.Date date = (java.sql.Date) v.get("invoice_date");
            return new DeliveryRequestDtos.CancelledInvoiceItem((Long) v.get("void_id"), rid, (Long) v.get("ticket_id"),
                (Integer) v.get("round_no"), (String) v.get("display_code"), (String) v.get("buyer"), (String) v.get("project_name"),
                (String) v.get("invoice_number"), date == null ? null : date.toLocalDate(), (BigDecimal) v.get("invoice_total"),
                (String) v.get("payment_state"), (String) v.get("reason"), (String) v.get("voided_by_name"),
                ((java.sql.Timestamp) v.get("voided_at")).toInstant(),
                f != null ? f.toDto(taxId, branch) : new DeliveryRequestDtos.InvoiceRowFacts(null, null, 0, null, null, 0, null, taxId, branch,
                    (Long) v.get("created_by"), (String) v.get("rep_name"), null, false));
        }).toList();
    }

    /** Every rep who owns a row on any of the three lists, by name. */
    public List<DeliveryRequestDtos.InvoiceRep> invoiceReps(boolean account) {
        return jdbc.query("""
            SELECT ow.employee_id, %s AS name FROM hr.employee ow
             WHERE ow.employee_id IN (SELECT t.created_by FROM sales.ticket t
                WHERE (EXISTS (SELECT 1 FROM sales.delivery_request r WHERE r.ticket_id = t.ticket_id AND (r.status = 'INVOICED' OR (%s)))
                       OR EXISTS (SELECT 1 FROM sales.invoice_void v WHERE v.ticket_id = t.ticket_id))
            """.formatted(NAME.formatted("ow", "ow"), WAITING) + scope(account) + ") ORDER BY 2, 1",
            scopeParams(), (rs, n) -> new DeliveryRequestDtos.InvoiceRep(rs.getLong("employee_id"), rs.getString("name")));
    }

    /** What a row of the ใบกำกับภาษี page needs beyond the round (spec 0030); {@code irAll} and {@code keyedByName} are only searched. */
    public record RowFacts(String quotationNumber, String irNumber, int irCount, String irAll, String itemName, BigDecimal itemQty,
                           int itemCount, String note, long repId, String repName, Long keyedById, String keyedByName,
                           java.time.LocalDate shipDate, boolean voidedBefore, Long pendingSlipId, Long confirmedSlipId,
                           Long invoiceSlipId, boolean hasDeposit, String depositNumber, boolean invoiceSlipPending) {
        public boolean isRep(long id) {
            return repId == id || (keyedById != null && keyedById == id);
        }

        public DeliveryRequestDtos.InvoiceRowFacts toDto(String taxId, String branch) {
            return new DeliveryRequestDtos.InvoiceRowFacts(quotationNumber, irNumber, irCount, itemName, itemQty, itemCount, note, taxId, branch,
                repId, repName, shipDate, voidedBefore);
        }
    }

    /** {@link RowFacts} of a page of rounds in one query. The deposit is the notice of the round's own quotation, the one
     * {@link RoundValueRepository} deducts. */
    public Map<Long, RowFacts> rowFacts(java.util.Collection<Long> roundIds) {
        Map<Long, RowFacts> out = new java.util.HashMap<>();
        if (roundIds.isEmpty()) {
            return out;
        }
        jdbc.query("""
            SELECT r.delivery_request_id, q.number AS qt, ir.first_number, ir.n AS ir_n, ir.numbers AS ir_all,
                   l.name AS item_name, l.qty AS item_qty, l.n AS item_n, r.note, t.created_by, %1$s AS rep_name, t.keyed_by, %2$s AS keyed_name,
                   COALESCE((SELECT dt.delivery_date FROM sales.delivery_trip_round x
                               JOIN sales.delivery_trip dt ON dt.delivery_trip_id = x.delivery_trip_id
                              WHERE x.delivery_request_id = r.delivery_request_id AND x.state IN ('PLANNED', 'DELIVERED')
                              ORDER BY (x.state = 'PLANNED') DESC, dt.delivery_date DESC, x.delivery_trip_id DESC LIMIT 1),
                            r.planned_ship_date, r.requested_date) AS ship_date,
                   EXISTS (SELECT 1 FROM sales.invoice_void v WHERE v.delivery_request_id = r.delivery_request_id) AS voided_before,
                   (SELECT MAX(s.slip_id) FROM sales.payment_slip s WHERE s.ticket_id = t.ticket_id AND s.status = 'PENDING') AS pending_slip,
                   (SELECT MAX(s.slip_id) FROM sales.payment_slip s WHERE s.ticket_id = t.ticket_id AND s.status = 'CONFIRMED') AS confirmed_slip,
                   (SELECT MAX(s.slip_id) FROM sales.payment_slip s WHERE s.ticket_id = t.ticket_id AND s.status IN ('PENDING', 'CONFIRMED')
                       AND s.source_invoice_number = r.invoice_number) AS invoice_slip,
                   EXISTS (SELECT 1 FROM sales.payment_slip s WHERE s.ticket_id = t.ticket_id AND s.status = 'PENDING'
                       AND s.source_invoice_number = r.invoice_number) AS invoice_slip_pending,
                   (d.deposit_notice_id IS NOT NULL
                     OR EXISTS (SELECT 1 FROM sales.payment_receipt pr WHERE pr.ticket_id = t.ticket_id AND pr.source = 'PRE_PORTAL')) AS has_deposit,
                   COALESCE(d.ai_number, (SELECT pr.ai_number FROM sales.payment_receipt pr WHERE pr.ticket_id = t.ticket_id
                       AND pr.kind = 'DEPOSIT' AND pr.ai_number IS NOT NULL ORDER BY pr.receipt_id DESC LIMIT 1)) AS ai_number
              FROM sales.delivery_request r
              JOIN sales.ticket t ON t.ticket_id = r.ticket_id
              LEFT JOIN sales.quotation q ON q.quotation_id = r.quotation_id
              LEFT JOIN hr.employee ow ON ow.employee_id = t.created_by
              LEFT JOIN hr.employee kb ON kb.employee_id = t.keyed_by
              LEFT JOIN LATERAL (SELECT (array_agg(i.doc_number ORDER BY i.import_request_id))[1] AS first_number, COUNT(*) AS n,
                                        string_agg(i.doc_number, ' ') AS numbers
                                   FROM sales.import_request i
                                  WHERE i.ticket_id = t.ticket_id AND i.status = 'ISSUED' AND i.doc_number IS NOT NULL) ir ON TRUE
              LEFT JOIN LATERAL (SELECT (array_agg(CONCAT_WS(' ', ti.brand, ti.model, ti.color, ti.texture, ti.size)
                                                   ORDER BY ti.sort_order, ti.item_id))[1] AS name,
                                        (array_agg(dl.qty ORDER BY ti.sort_order, ti.item_id))[1] AS qty, COUNT(*) AS n
                                   FROM sales.delivery_request_line dl JOIN sales.ticket_item ti ON ti.item_id = dl.item_id
                                  WHERE dl.delivery_request_id = r.delivery_request_id) l ON TRUE
              LEFT JOIN LATERAL (SELECT dn.deposit_notice_id, dn.ai_number FROM sales.deposit_notice dn
                                  WHERE dn.ticket_id = t.ticket_id AND dn.status = 'ISSUED' AND dn.reference = q.number
                                  ORDER BY dn.deposit_notice_id DESC LIMIT 1) d ON TRUE
             WHERE r.delivery_request_id IN (:ids)
            """.formatted(NAME.formatted("ow", "ow"), NAME.formatted("kb", "kb")), Map.of("ids", roundIds),
            (org.springframework.jdbc.core.RowCallbackHandler) rs -> out.put(rs.getLong("delivery_request_id"),
                new RowFacts(rs.getString("qt"), rs.getString("first_number"), rs.getInt("ir_n"), rs.getString("ir_all"),
                    rs.getString("item_name"), rs.getBigDecimal("item_qty"), rs.getInt("item_n"), rs.getString("note"),
                    rs.getLong("created_by"), rs.getString("rep_name"), rs.getObject("keyed_by", Long.class), rs.getString("keyed_name"),
                    rs.getObject("ship_date", java.time.LocalDate.class), rs.getBoolean("voided_before"),
                    rs.getObject("pending_slip", Long.class), rs.getObject("confirmed_slip", Long.class),
                    rs.getObject("invoice_slip", Long.class), rs.getBoolean("has_deposit"), rs.getString("ai_number"),
                    rs.getBoolean("invoice_slip_pending"))));
        return out;
    }

    /** Keeps the invoice as it stands, for the cancelled list; call it before anything of the void is written. A slip still
     * waiting for account is kept as the state, else the round's own. The buyer comes from the caller: an old round has no frozen copy. */
    public void saveInvoiceVoid(Row r, String buyer, String taxId, String branch, String reason, long by) {
        jdbc.update("""
            INSERT INTO sales.invoice_void (delivery_request_id, ticket_id, round_no, invoice_number, invoice_date, invoice_total,
                                            customer_name, customer_tax_id, customer_branch, payment_state, reason, voided_by)
            SELECT r.delivery_request_id, r.ticket_id, r.round_no, r.invoice_number, r.invoice_date, r.invoice_total,
                   :buyer, :tax, :branch,
                   CASE WHEN EXISTS (SELECT 1 FROM sales.payment_slip s WHERE s.ticket_id = r.ticket_id AND s.status = 'PENDING'
                                        AND s.source_invoice_number = r.invoice_number) THEN 'SLIP_PENDING' ELSE r.payment_state END,
                   :reason, :by
              FROM sales.delivery_request r WHERE r.delivery_request_id = :id
            """, new MapSqlParameterSource("id", r.id()).addValue("reason", reason).addValue("by", by)
                .addValue("buyer", buyer).addValue("tax", taxId).addValue("branch", branch));
    }

    private static final String REPORT_CORRECTIONS = """
        (SELECT count(*) FROM sales.delivery_request_event ev WHERE ev.delivery_request_id = r.delivery_request_id
            AND ev.kind = 'DOC_CORRECTION')""";

    private static final String REPORT_SHIP = "COALESCE(tr.delivery_date, r.planned_ship_date)";
    private static final String REPORT_SENT_ON = "(r.sent_at AT TIME ZONE 'Asia/Bangkok')::date";
    /** Document number ascending (spec 0023 p12): the tax invoice number, rounds without one last by the job's code. */
    private static final String REPORT_ORDER = " ORDER BY r.invoice_number NULLS LAST, " + DISPLAY_CODE_SQL + ", r.round_no, r.delivery_request_id";

    /** The report's FROM and WHERE, shared by the page, its count and the export. */
    private static String reportFrom() {
        return """
              FROM sales.delivery_request r
              JOIN sales.ticket t ON t.ticket_id = r.ticket_id
              LEFT JOIN customers.project p ON p.project_id = t.project_id
              LEFT JOIN LATERAL (SELECT dt.delivery_date FROM sales.delivery_trip_round x
                                   JOIN sales.delivery_trip dt ON dt.delivery_trip_id = x.delivery_trip_id
                                  WHERE x.delivery_request_id = r.delivery_request_id AND x.state IN ('PLANNED', 'DELIVERED')
                                  ORDER BY (x.state = 'PLANNED') DESC, dt.delivery_date DESC, x.delivery_trip_id DESC LIMIT 1) tr ON TRUE
             WHERE r.status <> 'DRAFT'
               AND (CAST(:from AS date) IS NULL OR %1$s >= CAST(:from AS date))
               AND (CAST(:to AS date) IS NULL OR %1$s <= CAST(:to AS date))
               AND (CAST(:status AS text) IS NULL OR COALESCE(r.ship_status, 'UNSET') = CAST(:status AS text))
               AND (CAST(:q AS text) IS NULL OR r.invoice_number ILIKE :qlike
                    OR COALESCE(r.invoice_customer_name, t.customer_name) ILIKE :qlike OR p.name ILIKE :qlike)
               AND (CAST(:owner AS bigint) IS NULL OR t.created_by = :owner OR t.keyed_by = :owner)
            """.formatted(REPORT_SENT_ON);
    }

    /** {@code q} as a contains pattern with its wildcards escaped; null when blank. */
    private static String like(String q) {
        return q == null || q.isBlank() ? null : "%" + q.trim().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
    }

    private static MapSqlParameterSource reportParams(java.time.LocalDate from, java.time.LocalDate to, String status, String q,
                                                      Long ownerId) {
        String like = like(q);
        return new MapSqlParameterSource().addValue("from", from).addValue("to", to).addValue("status", status)
            .addValue("q", like).addValue("qlike", like).addValue("owner", ownerId);
    }

    /** The twelve sheet columns, in the export's order. The screen and the Excel file both read these, so they cannot disagree. The
     * name, tax id and branch are the tax invoice's, else the job's customer name; the amount is the stored invoice total. */
    private static final String SHEET_COLUMNS = """
            r.invoice_date, r.customer_code, COALESCE(r.invoice_customer_name, t.customer_name) AS customer_name,
                   r.invoice_customer_tax_id, r.invoice_customer_branch, t.code AS job_code, %s AS owner_name,
                   %s AS ship_date, r.invoice_number, p.name AS project_name, r.invoice_total,
                   r.delivery_address, r.delivery_contacts::text AS delivery_contacts
            """.formatted(NAME.formatted("ow", "ow"), REPORT_SHIP);

    private static String sheetFrom() {
        return reportFrom().replace("LEFT JOIN customers.project p ON p.project_id = t.project_id",
            "LEFT JOIN customers.project p ON p.project_id = t.project_id\n              LEFT JOIN hr.employee ow ON ow.employee_id = t.created_by");
    }

    private static DeliveryRequestDtos.ReportExportRow sheetRow(java.sql.ResultSet rs) throws java.sql.SQLException {
        String address = rs.getString("delivery_address");
        String contacts = DeliveryContactsJson.read(rs.getString("delivery_contacts")).stream()
            .map(c -> java.util.stream.Stream.of(c.name(), c.phone()).filter(v -> v != null && !v.isBlank())
                .collect(java.util.stream.Collectors.joining(" ")))
            .filter(v -> !v.isBlank()).collect(java.util.stream.Collectors.joining(", "));
        String place = java.util.stream.Stream.of(address == null || address.isBlank() ? null : address.strip(),
                contacts.isEmpty() ? null : "ผู้ติดต่อ " + contacts)
            .filter(java.util.Objects::nonNull).collect(java.util.stream.Collectors.joining("\n"));
        return new DeliveryRequestDtos.ReportExportRow(rs.getObject("invoice_date", java.time.LocalDate.class),
            rs.getString("customer_code"), rs.getString("customer_name"), rs.getString("invoice_customer_tax_id"),
            rs.getString("invoice_customer_branch"), rs.getString("job_code"), rs.getString("owner_name"),
            rs.getObject("ship_date", java.time.LocalDate.class), rs.getString("invoice_number"),
            rs.getString("project_name"), rs.getBigDecimal("invoice_total"), place.isEmpty() ? null : place);
    }

    /** The shipping report: non-DRAFT rounds by document number (spec 0023). {@code ownerId} non-null limits the rows
     * to deals that person owns or keyed. {@code status} UNSET matches a round with no stated status. Each item carries
     * the sheet's twelve columns ({@code sheet}), the same ones the Excel export writes. */
    public DeliveryRequestDtos.ReportResponse report(java.time.LocalDate from, java.time.LocalDate to, String status, String q,
                                                     Long ownerId, PageRequest page) {
        var params = reportParams(from, to, status, q, ownerId).addValue("lim", page.size()).addValue("off", page.offset());
        Integer total = jdbc.queryForObject("SELECT COUNT(*) " + reportFrom(), params, Integer.class);
        String select = """
            SELECT r.delivery_request_id, r.ticket_id, r.round_no, %s AS display_code,
                   %s AS sent_on, r.ship_status, r.planned_ship_date, tr.delivery_date AS trip_date,
                   r.ship_remark, %s AS corrections, (r.ship_status = 'CANCELLED') AS cancelled,
                   %s
            """.formatted(DISPLAY_CODE_SQL, REPORT_SENT_ON, REPORT_CORRECTIONS, SHEET_COLUMNS);
        var items = jdbc.query(select + sheetFrom() + REPORT_ORDER + " LIMIT :lim OFFSET :off", params, (rs, n) -> {
            var sheet = sheetRow(rs);
            return new DeliveryRequestDtos.ReportItem(rs.getLong("delivery_request_id"), rs.getLong("ticket_id"), rs.getInt("round_no"),
                rs.getString("display_code"), sheet.invoiceNumber(), sheet.customerName(), sheet.projectName(),
                rs.getObject("sent_on", java.time.LocalDate.class), rs.getString("ship_status"),
                rs.getObject("planned_ship_date", java.time.LocalDate.class), rs.getObject("trip_date", java.time.LocalDate.class),
                sheet.shipDate(), rs.getString("ship_remark"), rs.getInt("corrections"), rs.getBoolean("cancelled"), sheet);
        });
        return new DeliveryRequestDtos.ReportResponse(items, page.page(), page.size(), total == null ? 0 : total);
    }

    /** The report's rows for the Excel export (spec 0023 p12), same filters, order and columns as {@link #report}, at most {@code limit}. */
    public List<DeliveryRequestDtos.ReportExportRow> reportExport(java.time.LocalDate from, java.time.LocalDate to, String status,
                                                                  String q, Long ownerId, int limit) {
        return jdbc.query("SELECT " + SHEET_COLUMNS + sheetFrom() + REPORT_ORDER + " LIMIT :lim",
            reportParams(from, to, status, q, ownerId).addValue("lim", limit), (rs, n) -> sheetRow(rs));
    }

    /** The Excel rows of exactly these rounds, in the report's order (the desk's export). */
    public List<DeliveryRequestDtos.ReportExportRow> reportExportByIds(java.util.Collection<Long> ids, Long ownerId) {
        if (ids.isEmpty()) {
            return List.of();
        }
        return jdbc.query("SELECT " + SHEET_COLUMNS + sheetFrom() + " AND r.delivery_request_id IN (:ids)" + REPORT_ORDER,
            reportParams(null, null, null, null, ownerId).addValue("ids", ids), (rs, n) -> sheetRow(rs));
    }

    /** The name of the round's live proof of delivery {@code attachmentId}, empty when it is not one (any more). */
    public Optional<String> proofFileName(long rid, long attachmentId) {
        return jdbc.queryForList("""
            SELECT file_name FROM sales.attachment
             WHERE attachment_id = :a AND delivery_request_id = :r AND attach_type = 'DELIVERY_PROOF'
            """, Map.of("a", attachmentId, "r", rid), String.class).stream().findFirst();
    }

    /** Soft removal of a proof of delivery: the row and the file stay, it just no longer counts as the proof. */
    public void retireProof(long attachmentId) {
        jdbc.update("UPDATE sales.attachment SET attach_type = 'DELIVERY_PROOF_REMOVED' WHERE attachment_id = :a",
            Map.of("a", attachmentId));
    }

    /** File names by attachment id. */
    public Map<Long, String> fileNames(java.util.Collection<Long> ids) {
        Map<Long, String> out = new java.util.HashMap<>(); // not Map.of(): its get(null) throws, and a row may have no file
        if (ids.isEmpty()) {
            return out;
        }
        jdbc.query("SELECT attachment_id, file_name FROM sales.attachment WHERE attachment_id IN (:ids)",
            Map.of("ids", ids), rs -> { out.put(rs.getLong(1), rs.getString(2)); });
        return out;
    }

    /** Drops the round's payment proof file(s); returns their paths. */
    public List<String> deletePaymentProofs(long rid) {
        return jdbc.query("""
            DELETE FROM sales.attachment WHERE delivery_request_id = :id AND attach_type = 'PAYMENT_PROOF' RETURNING file_path
            """, Map.of("id", rid), (rs, n) -> rs.getString(1));
    }

    public Optional<Row> findById(long id) {
        return jdbc.query(ROW_SELECT + " WHERE r.delivery_request_id = :id", Map.of("id", id), (rs, n) -> map(rs))
            .stream().findFirst();
    }

    public Optional<Row> findOpen(long ticketId) {
        return jdbc.query(ROW_SELECT + " WHERE r.ticket_id = :t AND r.status IN ('DRAFT','SENT','RETURNED','FORWARDED')"
            + " ORDER BY (r.status = 'FORWARDED'), r.round_no DESC LIMIT 1", // the sales-side round first
            Map.of("t", ticketId), (rs, n) -> map(rs)).stream().findFirst();
    }

    /** All non-DRAFT rounds plus one: the number a new draft takes. */
    public int nextRoundNo(long ticketId) {
        Integer n = jdbc.queryForObject(
            "SELECT COUNT(*) FROM sales.delivery_request WHERE ticket_id = :t AND status <> 'DRAFT'",
            Map.of("t", ticketId), Integer.class);
        return (n == null ? 0 : n) + 1;
    }

    public long insertDraft(long ticketId, int roundNo, Long quotationId, long requestedBy) {
        return jdbc.queryForObject("""
            INSERT INTO sales.delivery_request (ticket_id, round_no, status, quotation_id, requested_by)
            VALUES (:t, :n, 'DRAFT', :q, :by) RETURNING delivery_request_id
            """, new MapSqlParameterSource().addValue("t", ticketId).addValue("n", roundNo)
                .addValue("q", quotationId).addValue("by", requestedBy), Long.class);
    }

    /** {@code untickedDocs} null keeps what is stored. */
    public void updateDraft(long id, Long quotationId, String note, List<String> untickedDocs) {
        jdbc.update("""
            UPDATE sales.delivery_request SET quotation_id = :q, note = :note,
                   unticked_docs = COALESCE(CAST(:unticked AS TEXT), unticked_docs)
             WHERE delivery_request_id = :id
            """, new MapSqlParameterSource().addValue("id", id).addValue("q", quotationId).addValue("note", note)
                .addValue("unticked", untickedDocs == null ? null : String.join(",", untickedDocs)));
    }

    /** The tax invoice customer of a round (spec 0014); both null clears the pick. */
    public void setInvoiceCustomer(long id, Long customerId, String source) {
        jdbc.update("UPDATE sales.delivery_request SET invoice_customer_id = :c, invoice_customer_source = :s"
            + " WHERE delivery_request_id = :id",
            new MapSqlParameterSource().addValue("id", id).addValue("c", customerId).addValue("s", source));
    }

    /** Where the round goes (feedback #119): the address with where it came from; both null clears it. */
    public void setDeliveryAddress(long id, String source, String address) {
        jdbc.update("UPDATE sales.delivery_request SET delivery_address_source = :s, delivery_address = :a WHERE delivery_request_id = :id",
            new MapSqlParameterSource().addValue("id", id).addValue("s", source).addValue("a", address));
    }

    public void setDeliveryAddressSource(long id, String source) {
        jdbc.update("UPDATE sales.delivery_request SET delivery_address_source = :s WHERE delivery_request_id = :id",
            new MapSqlParameterSource().addValue("id", id).addValue("s", source));
    }

    public void setDeliveryMapUrl(long id, String url) {
        jdbc.update("UPDATE sales.delivery_request SET delivery_map_url = :u WHERE delivery_request_id = :id",
            new MapSqlParameterSource().addValue("id", id).addValue("u", url));
    }

    public void setDeliveryContacts(long id, List<DeliveryRequestDtos.DeliveryContact> contacts) {
        jdbc.update("UPDATE sales.delivery_request SET delivery_contacts = CAST(:j AS jsonb) WHERE delivery_request_id = :id",
            new MapSqlParameterSource().addValue("id", id).addValue("j", DeliveryContactsJson.write(contacts)));
    }

    /** The people sales may pick to call on delivery (feedback #119): the contacts of the job's customer, of every party still
     * on the job (not lost or withdrawn), of the round's tax invoice customer, and the job's and the parties' own named contacts. */
    public List<DeliveryRequestDtos.DeliveryContact> contactChoices(long ticketId, long rid) {
        return jdbc.query("""
            SELECT c.contact_id, NULLIF(TRIM(CONCAT_WS(' ', c.first_name, c.last_name)), '') AS name, c.position, c.phone
              FROM customers.contact c
             WHERE c.customer_id IN (SELECT customer_id FROM sales.ticket WHERE ticket_id = :t
                                     UNION SELECT customer_id FROM sales.deal_party WHERE ticket_id = :t AND status NOT IN ('NOT_AWARDED','WITHDRAWN')
                                     UNION SELECT invoice_customer_id FROM sales.delivery_request WHERE delivery_request_id = :r)
                OR c.contact_id IN (SELECT contact_id FROM sales.ticket WHERE ticket_id = :t
                                    UNION SELECT contact_id FROM sales.deal_party WHERE ticket_id = :t AND status NOT IN ('NOT_AWARDED','WITHDRAWN'))
             -- the job's own named people first, then the newest contacts (a site foreman is usually added late)
             ORDER BY (c.contact_id IN (SELECT contact_id FROM sales.ticket WHERE ticket_id = :t AND contact_id IS NOT NULL
                                        UNION SELECT contact_id FROM sales.deal_party WHERE ticket_id = :t AND contact_id IS NOT NULL
                                              AND status NOT IN ('NOT_AWARDED','WITHDRAWN'))) DESC,
                      c.contact_id DESC
             LIMIT 100
            """, Map.of("t", ticketId, "r", rid), (rs, n) -> new DeliveryRequestDtos.DeliveryContact(rs.getString("name"),
                rs.getString("position"), rs.getString("phone"), rs.getLong("contact_id")))
            .stream().filter(c -> c.name() != null).toList();
    }

    /** The picked customer of the newest OTHER round of this order that has one. */
    public Optional<Long> previousInvoiceCustomer(long ticketId, long rid) {
        return jdbc.queryForList("""
            SELECT invoice_customer_id FROM sales.delivery_request
             WHERE ticket_id = :t AND delivery_request_id <> :id AND invoice_customer_id IS NOT NULL
             ORDER BY round_no DESC, delivery_request_id DESC LIMIT 1
            """, Map.of("t", ticketId, "id", rid), Long.class).stream().findFirst();
    }

    /** The newest ISSUED deposit notice naming this quotation: one row when there is one, holding its เรียน customer id,
     * which is null when it is addressed to the quotation's own customer. */
    public List<Optional<Long>> issuedNoticeAddressee(long ticketId, String quotationNumber) {
        return jdbc.query("""
            SELECT addressee_customer_id FROM sales.deposit_notice
             WHERE ticket_id = :t AND reference = :n AND status = 'ISSUED'
             ORDER BY updated_at DESC, deposit_notice_id DESC LIMIT 1
            """, Map.of("t", ticketId, "n", quotationNumber),
            (rs, n) -> Optional.ofNullable(rs.getObject(1, Long.class)));
    }

    public void setRequestedDate(long id, java.time.LocalDate date) {
        jdbc.update("UPDATE sales.delivery_request SET requested_date = :d WHERE delivery_request_id = :id",
            new MapSqlParameterSource().addValue("id", id).addValue("d", date));
    }

    /** Changes (or clears, with null) the planned ship date of a round still waiting for its invoice; false when it no longer is.
     * A voided invoice puts the round back to FORWARDED with its planned date kept: the round is still planned. */
    public boolean setPlannedShipDate(long id, java.time.LocalDate date) {
        return jdbc.update("UPDATE sales.delivery_request SET planned_ship_date = :d WHERE delivery_request_id = :id AND status = 'FORWARDED'",
            new MapSqlParameterSource().addValue("id", id).addValue("d", date)) == 1;
    }

    public void setCustomerPickup(long id, boolean pickup) {
        jdbc.update("UPDATE sales.delivery_request SET customer_pickup = :p WHERE delivery_request_id = :id",
            new MapSqlParameterSource().addValue("id", id).addValue("p", pickup));
    }

    /** The newest delivery record of a request, as the undo dialog and the undo itself read it (request #141). */
    public record LatestRecord(long deliveryId, long ticketId, java.time.LocalDate deliveredOn, Instant deliveredAt, long deliveredBy,
                               String deliveredByName, String recipientName, String noInvoiceNote, String prevFulfillmentStatus,
                               String prevSalesStage, List<RecordLine> lines, boolean onlyOne) {
        public BigDecimal total() {
            return lines.stream().map(RecordLine::qty).reduce(BigDecimal.ZERO, BigDecimal::add);
        }
    }

    public record RecordLine(long itemId, String description, BigDecimal qty) {}

    public Optional<LatestRecord> latestRecord(long id) {
        var found = jdbc.query("""
            SELECT dr.delivery_id, dr.ticket_id, dr.delivered_at, dr.delivered_by, dr.recipient_name, dr.no_invoice_note,
                   dr.prev_fulfillment_status, dr.prev_sales_stage,
                   NULLIF(TRIM(CONCAT_WS(' ', e.first_name_th, e.last_name_th)), '') AS by_name,
                   (SELECT COUNT(*) FROM sales.delivery_record z WHERE z.delivery_request_id = dr.delivery_request_id) AS n
              FROM sales.delivery_record dr LEFT JOIN hr.employee e ON e.employee_id = dr.delivered_by
             WHERE dr.delivery_request_id = :id ORDER BY dr.delivery_id DESC LIMIT 1 -- the one entered last, even if it was back-dated
            """, Map.of("id", id), (rs, n) -> new Object[] {rs.getLong("delivery_id"), rs.getLong("ticket_id"),
                rs.getTimestamp("delivered_at").toInstant(), rs.getLong("delivered_by"), rs.getString("by_name"),
                rs.getString("recipient_name"), rs.getString("no_invoice_note"), rs.getString("prev_fulfillment_status"),
                rs.getString("prev_sales_stage"), rs.getLong("n")});
        if (found.isEmpty()) {
            return Optional.empty();
        }
        Object[] r = found.get(0);
        long did = (Long) r[0];
        var lines = jdbc.query("""
            SELECT i.item_id, COALESCE(ti.model, '') AS description, i.qty
              FROM sales.delivery_record_item i JOIN sales.ticket_item ti ON ti.item_id = i.item_id
             WHERE i.delivery_id = :d ORDER BY i.delivery_item_id
            """, Map.of("d", did), (rs, n) -> new RecordLine(rs.getLong("item_id"), rs.getString("description"), rs.getBigDecimal("qty")));
        Instant at = (Instant) r[2];
        return Optional.of(new LatestRecord(did, (Long) r[1], java.time.LocalDate.ofInstant(at, java.time.ZoneId.of("Asia/Bangkok")), at,
            (Long) r[3], (String) r[4], (String) r[5], (String) r[6], (String) r[7], (String) r[8], lines, (Long) r[9] == 1));
    }

    /** Move one delivery record out to the archive (its lines too) and take its quantities off the deal's lines. One transaction with the caller. */
    public void archiveRecord(long deliveryId, long undoneBy) {
        jdbc.update("""
            UPDATE sales.ticket_item ti SET qty_delivered = ti.qty_delivered - i.qty
              FROM sales.delivery_record_item i WHERE i.delivery_id = :d AND ti.item_id = i.item_id
            """, Map.of("d", deliveryId));
        jdbc.update("""
            INSERT INTO sales.delivery_record_undone (delivery_id, ticket_id, source, delivered_at, delivered_by, note, created_at,
                recipient_name, delivery_request_id, no_invoice_note, prev_fulfillment_status, prev_sales_stage, undone_by)
            SELECT delivery_id, ticket_id, source, delivered_at, delivered_by, note, created_at, recipient_name, delivery_request_id,
                   no_invoice_note, prev_fulfillment_status, prev_sales_stage, :by
              FROM sales.delivery_record WHERE delivery_id = :d
            """, new MapSqlParameterSource().addValue("d", deliveryId).addValue("by", undoneBy));
        jdbc.update("""
            INSERT INTO sales.delivery_record_item_undone (delivery_item_id, delivery_id, item_id, qty)
            SELECT delivery_item_id, delivery_id, item_id, qty FROM sales.delivery_record_item WHERE delivery_id = :d
            """, Map.of("d", deliveryId));
        jdbc.update("DELETE FROM sales.delivery_record WHERE delivery_id = :d", Map.of("d", deliveryId)); // its lines go with it
    }

    /** The trips holding a delivered stop of this request, locked lowest first (before the deal, as everywhere else). */
    public List<Long> lockDeliveredTripsOf(long id) {
        return jdbc.queryForList("""
            SELECT d.delivery_trip_id FROM sales.delivery_trip d
             WHERE d.delivery_trip_id IN (SELECT x.delivery_trip_id FROM sales.delivery_trip_round x
                                           WHERE x.delivery_request_id = :id AND x.state = 'DELIVERED')
             ORDER BY d.delivery_trip_id FOR UPDATE
            """, Map.of("id", id), Long.class);
    }

    /** Every delivered stop of the request goes back to not scheduled (REMOVED). A finished trip stays finished. */
    public int clearDeliveredStops(long id) {
        return jdbc.update("UPDATE sales.delivery_trip_round SET state = 'REMOVED', updated_at = clock_timestamp() WHERE delivery_request_id = :id AND state = 'DELIVERED'",
            Map.of("id", id));
    }

    /** One automatic stage move written by a completion. */
    public record StageMove(String from, String to) { }

    /**
     * The automatic stage moves that belong to the deal's CURRENT completion: the unbroken run of automatic STAGE_CHANGED events
     * written right after the latest DELIVERY_COMPLETED event (to DELIVERED, and to CLOSED_PAID when paid in full before). Anything
     * after another kind of event (a payment, a note) is not part of it, and an older completion that was already undone is never
     * reached, because a re-completion writes a newer DELIVERY_COMPLETED.
     */
    public List<StageMove> completionStageMoves(long ticketId) {
        Long completed = jdbc.queryForList("SELECT MAX(event_id) FROM sales.ticket_event WHERE ticket_id = :t AND kind = 'DELIVERY_COMPLETED'",
            Map.of("t", ticketId), Long.class).stream().findFirst().orElse(null);
        if (completed == null) {
            return List.of();
        }
        List<StageMove> run = new java.util.ArrayList<>();
        var rows = jdbc.queryForList("""
            SELECT kind, from_status, to_status, message FROM sales.ticket_event
             WHERE ticket_id = :t AND event_id > :c ORDER BY event_id LIMIT 6
            """, Map.of("t", ticketId, "c", completed));
        for (var r : rows) {
            if (!"STAGE_CHANGED".equals(r.get("kind")) || !th.co.glr.hr.ticket.TicketRepository.AUTO_STAGE_NOTE.equals(r.get("message"))) {
                break;
            }
            run.add(new StageMove((String) r.get("from_status"), (String) r.get("to_status")));
        }
        return run;
    }

    public int recordCountOfTicket(long ticketId) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM sales.delivery_record WHERE ticket_id = :t", Map.of("t", ticketId), Integer.class);
    }

    public boolean hasGoodsReceivedEvent(long ticketId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM sales.ticket_event WHERE ticket_id = :t AND kind = 'GOODS_RECEIVED')", Map.of("t", ticketId), Boolean.class));
    }

    /** Every line is covered from stock (declared ready from stock for all it still owes). */
    public boolean stockCoversAllLines(long ticketId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS (SELECT 1 FROM sales.ticket_item WHERE ticket_id = :t)
               AND NOT EXISTS (SELECT 1 FROM sales.ticket_item WHERE ticket_id = :t AND COALESCE(qty_from_stock, 0) < qty - qty_not_delivered)
            """, Map.of("t", ticketId), Boolean.class));
    }

    /** A live commission is real money already worked out for this deal. */
    public boolean hasActiveCommission(long ticketId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM sales.commission_record WHERE source_ticket_id = :t AND status NOT IN ('VOID', 'REJECTED'))",
            Map.of("t", ticketId), Boolean.class));
    }

    /** Goods were recorded against this request (a delivery record exists). A status change cannot take it back; the manager's undo does, one record at a time. */
    public boolean hasDeliveryRecord(long id) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM sales.delivery_record WHERE delivery_request_id = :id)", Map.of("id", id), Boolean.class));
    }

    public void setShipStatus(long id, String status, String remark) {
        jdbc.update("UPDATE sales.delivery_request SET ship_status = :s, ship_remark = :r WHERE delivery_request_id = :id",
            new MapSqlParameterSource().addValue("id", id).addValue("s", status).addValue("r", remark));
    }

    /** Takes the round off its open trip (if any); it stays in the trip's history as REMOVED. Returns the trips it left. */
    public List<Long> removeFromOpenTrip(long id) {
        return jdbc.queryForList("UPDATE sales.delivery_trip_round SET state = 'REMOVED', updated_at = clock_timestamp() WHERE delivery_request_id = :id AND state = 'PLANNED' RETURNING delivery_trip_id",
            Map.of("id", id), Long.class);
    }

    /** Locks the open trip the round is PLANNED on and returns its id (empty when none). Taken BEFORE the deal's lock, the
     * order {@code DeliveryTripService#deliver} uses, so a delivery from the job page and one from the trip never deadlock. */
    public Optional<Long> lockOpenTripOf(long id) {
        return jdbc.queryForList("""
            SELECT d.delivery_trip_id FROM sales.delivery_trip_round x JOIN sales.delivery_trip d ON d.delivery_trip_id = x.delivery_trip_id
             WHERE x.delivery_request_id = :id AND x.state = 'PLANNED' AND d.status = 'OPEN'
             ORDER BY d.delivery_trip_id LIMIT 1 FOR UPDATE OF d
            """, Map.of("id", id), Long.class).stream().findFirst();
    }

    /** The round's row on that trip is delivered (a delivery recorded on the job page). */
    public void markDeliveredOnTrip(long tripId, long id) {
        jdbc.update("UPDATE sales.delivery_trip_round SET state = 'DELIVERED', updated_at = clock_timestamp() WHERE delivery_trip_id = :t AND delivery_request_id = :id AND state = 'PLANNED'",
            Map.of("t", tripId, "id", id));
    }

    /** An open trip with no PLANNED row left closes: DONE when something was delivered on it, CANCELLED when it is empty;
     * one that only holds delayed stops stays open for them. Call with the trip locked. */
    public void settleTrip(long tripId) {
        jdbc.update("""
            UPDATE sales.delivery_trip d SET status = CASE WHEN EXISTS (SELECT 1 FROM sales.delivery_trip_round x
                                                                        WHERE x.delivery_trip_id = d.delivery_trip_id AND x.state = 'DELIVERED')
                                                           THEN 'DONE' ELSE 'CANCELLED' END
             WHERE d.delivery_trip_id = :t AND d.status = 'OPEN'
               AND NOT EXISTS (SELECT 1 FROM sales.delivery_trip_round x WHERE x.delivery_trip_id = d.delivery_trip_id AND x.state = 'PLANNED')
               AND (EXISTS (SELECT 1 FROM sales.delivery_trip_round x WHERE x.delivery_trip_id = d.delivery_trip_id AND x.state = 'DELIVERED')
                    OR NOT EXISTS (SELECT 1 FROM sales.delivery_trip_round x WHERE x.delivery_trip_id = d.delivery_trip_id AND x.state = 'DELAYED'))
            """, Map.of("t", tripId));
    }

    /** Insert only: the history of a round is never changed. */
    public void addEvent(long id, String kind, String shipStatus, String reason, long actorId, String actorName) {
        jdbc.update("""
            INSERT INTO sales.delivery_request_event (delivery_request_id, kind, ship_status, reason, actor_id, actor_name)
            VALUES (:id, :k, :s, :r, :a, :n)
            """, new MapSqlParameterSource().addValue("id", id).addValue("k", kind).addValue("s", shipStatus)
            .addValue("r", reason).addValue("a", actorId).addValue("n", actorName));
    }

    public List<EventRow> events(long id) {
        return jdbc.query("""
            SELECT kind, ship_status, reason, actor_id, actor_name, created_at FROM sales.delivery_request_event
             WHERE delivery_request_id = :id ORDER BY created_at, event_id
            """, Map.of("id", id), (rs, n) -> new EventRow(rs.getString("kind"), rs.getString("ship_status"),
            rs.getString("reason"), rs.getLong("actor_id"), rs.getString("actor_name"), rs.getTimestamp("created_at").toInstant()));
    }

    /** A stop of this request on a trip was delivered. */
    public boolean hasDeliveredStop(long id) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS (SELECT 1 FROM sales.delivery_trip_round WHERE delivery_request_id = :id AND state = 'DELIVERED')
            """, Map.of("id", id), Boolean.class));
    }

    public boolean onOpenTrip(long id) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS (SELECT 1 FROM sales.delivery_trip_round WHERE delivery_request_id = :id AND state = 'PLANNED')
            """, Map.of("id", id), Boolean.class));
    }

    public void markSent(long id, long by) {
        jdbc.update("""
            UPDATE sales.delivery_request SET sent_at = now(), requested_by = :by,
                   status = CASE WHEN invoiced_outside THEN 'FORWARDED' ELSE 'SENT' END,
                   forwarded_at = CASE WHEN invoiced_outside THEN now() ELSE forwarded_at END,
                   forwarded_by = CASE WHEN invoiced_outside THEN NULL ELSE forwarded_by END,
                   return_reason_codes = NULL, return_reason_text = NULL, returned_by = NULL, returned_at = NULL,
                   warehouse_checked_at = NULL
             WHERE delivery_request_id = :id
            """, Map.of("id", id, "by", by));
    }

    /** SENT to FORWARDED, once: false when the round was no longer SENT (someone else acted first). */
    public boolean markForwarded(long id, long by, java.time.LocalDate plannedShipDate) {
        return jdbc.update("""
            UPDATE sales.delivery_request SET status = 'FORWARDED', forwarded_by = :by, forwarded_at = now(), warehouse_checked_at = now(),
                   planned_ship_date = :planned
             WHERE delivery_request_id = :id AND status = 'SENT'
            """, new MapSqlParameterSource().addValue("id", id).addValue("by", by).addValue("planned", plannedShipDate)) == 1;
    }

    /** The warehouse check of a round marked invoiced outside (spec 0028): only the check and the planned date are written,
     * the status stays (FORWARDED or INVOICED). False when the round is not such a round or was already checked. */
    public boolean markWarehouseChecked(long id, long by, java.time.LocalDate plannedShipDate) {
        return jdbc.update("""
            UPDATE sales.delivery_request SET forwarded_by = :by, warehouse_checked_at = now(), planned_ship_date = COALESCE(:planned, planned_ship_date)
             WHERE delivery_request_id = :id AND status IN ('FORWARDED', 'INVOICED') AND invoiced_outside AND warehouse_checked_at IS NULL
            """, new MapSqlParameterSource().addValue("id", id).addValue("by", by).addValue("planned", plannedShipDate)) == 1;
    }

    public void setInvoicedOutside(long id, boolean outside) {
        jdbc.update("UPDATE sales.delivery_request SET invoiced_outside = :o WHERE delivery_request_id = :id",
            new MapSqlParameterSource().addValue("id", id).addValue("o", outside));
    }

    /** SENT to RETURNED with the reason; sales edits and sends it again (markSent clears the reason). */
    public boolean markReturned(long id, long by, List<String> codes, String text) {
        return jdbc.update("""
            UPDATE sales.delivery_request SET status = 'RETURNED', returned_by = :by, returned_at = now(),
                   return_reason_codes = CAST(string_to_array(:codes, ',') AS TEXT[]), return_reason_text = :text
             WHERE delivery_request_id = :id
               AND (status = 'SENT' OR (status = 'FORWARDED' AND invoiced_outside AND warehouse_checked_at IS NULL))
            """, new MapSqlParameterSource().addValue("id", id).addValue("by", by)
                .addValue("codes", codes.isEmpty() ? null : String.join(",", codes)).addValue("text", text)) == 1;
    }

    /** The buyer copy of an invoiced round: later customer edits never change it. */
    public void freezeInvoiceCustomer(long id, String name, String taxId, String branch, String address) {
        jdbc.update("""
            UPDATE sales.delivery_request SET invoice_customer_name = :name, invoice_customer_tax_id = :tax,
                   invoice_customer_branch = :branch, invoice_customer_address = :address
             WHERE delivery_request_id = :id AND status = 'INVOICED'
            """, new MapSqlParameterSource().addValue("id", id).addValue("name", name).addValue("tax", taxId)
                .addValue("branch", branch).addValue("address", address));
    }

    /** The issuer's send back: FORWARDED to RETURNED. The pick and the files stay. */
    public boolean returnForwarded(long id, long by, String reason) {
        return jdbc.update("""
            UPDATE sales.delivery_request SET status = 'RETURNED', returned_by = :by, returned_at = now(),
                   return_reason_codes = NULL, return_reason_text = :text
             WHERE delivery_request_id = :id AND status = 'FORWARDED'
            """, new MapSqlParameterSource().addValue("id", id).addValue("by", by).addValue("text", reason)) == 1;
    }

    /** FORWARDED to INVOICED, once: false when the round was no longer FORWARDED. */
    public boolean markInvoiced(long id, long by, String number, java.time.LocalDate date, BigDecimal total,
                                BigDecimal recorded, Long receiptId, Long attachmentId, String expectedDeltasJson,
                                String paymentState) {
        return jdbc.update("""
            UPDATE sales.delivery_request SET status = 'INVOICED', invoice_number = :no, invoice_date = :date,
                   invoice_total = :total, recorded_amount = :rec, receipt_id = :receipt,
                   invoice_attachment_id = :att, expected_deltas = CAST(:deltas AS jsonb), invoiced_by = :by, invoiced_at = clock_timestamp(),
                   payment_state = :ps
             WHERE delivery_request_id = :id AND status = 'FORWARDED'
            """, new MapSqlParameterSource().addValue("id", id).addValue("by", by).addValue("no", number)
                .addValue("date", date).addValue("total", total).addValue("rec", recorded)
                .addValue("receipt", receiptId).addValue("att", attachmentId).addValue("deltas", expectedDeltasJson)
                .addValue("ps", paymentState)) == 1;
    }

    /** Corrects a confirmed invoice's total; false when the round is not INVOICED. */
    public boolean setInvoiceTotal(long id, BigDecimal total) {
        return jdbc.update("UPDATE sales.delivery_request SET invoice_total = :total WHERE delivery_request_id = :id AND status = 'INVOICED'",
            Map.of("id", id, "total", total)) == 1;
    }

    /** How many invoices have been voided on this order, read off the event each void writes. A void of any round counts:
     * the worst case is that an upload for another round is asked to retry. */
    public int invoiceVoids(long ticketId) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM sales.ticket_event WHERE ticket_id = :t AND kind = :kind",
            Map.of("t", ticketId, "kind", th.co.glr.hr.ticket.TicketEventKind.TAX_INVOICE_VOIDED), Integer.class);
    }

    /** INVOICED back to FORWARDED with every invoice column cleared (the void); false when the round was not INVOICED. */
    public boolean clearInvoice(long id) {
        return jdbc.update("""
            UPDATE sales.delivery_request SET status = 'FORWARDED', invoice_number = NULL, invoice_date = NULL,
                   invoice_total = NULL, recorded_amount = NULL, receipt_id = NULL, invoice_attachment_id = NULL,
                   expected_deltas = NULL, invoiced_by = NULL, invoiced_at = NULL, payment_state = NULL,
                   invoice_customer_name = NULL, invoice_customer_tax_id = NULL, invoice_customer_branch = NULL,
                   invoice_customer_address = NULL
             WHERE delivery_request_id = :id AND status = 'INVOICED'
            """, Map.of("id", id)) == 1;
    }

    /** Has a delivery been recorded against this round? (V236 column; a later slice writes it.) */
    public boolean hasDelivery(long id) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM sales.delivery_record WHERE delivery_request_id = :id)", Map.of("id", id), Boolean.class));
    }

    /** The latest trip row of a round: its PLANNED one when there is one. */
    public DeliveryRequestDtos.HandoverDto handover(long roundId) {
        return jdbc.query("""
            SELECT CAST(delivered_at AT TIME ZONE 'Asia/Bangkok' AS date) AS on_day, recipient_name
              FROM sales.delivery_record WHERE delivery_request_id = :id ORDER BY delivered_at DESC, delivery_id DESC LIMIT 1
            """, Map.of("id", roundId), (rs, n) -> new DeliveryRequestDtos.HandoverDto(
                rs.getObject("on_day", java.time.LocalDate.class), rs.getString("recipient_name"))).stream().findFirst().orElse(null);
    }

    public DeliveryRequestDtos.TripPlanDto tripPlan(long roundId) {
        return jdbc.query("""
            SELECT x.state, d.delivery_date, d.route, d.time_slot, d.vehicle, d.note, d.vehicle_type, d.driver
              FROM sales.delivery_trip_round x JOIN sales.delivery_trip d ON d.delivery_trip_id = x.delivery_trip_id
              JOIN sales.delivery_request r ON r.delivery_request_id = x.delivery_request_id
             WHERE x.delivery_request_id = :id AND (x.state <> 'PLANNED' OR r.status = 'INVOICED')
             ORDER BY (x.state = 'PLANNED') DESC, x.updated_at DESC LIMIT 1
            """, Map.of("id", roundId), (rs, n) -> new DeliveryRequestDtos.TripPlanDto(rs.getString("state"),
                rs.getObject("delivery_date", java.time.LocalDate.class), rs.getString("route"), rs.getString("time_slot"),
                rs.getString("vehicle"), rs.getString("note"), rs.getString("vehicle_type"), rs.getString("driver"))).stream().findFirst().orElse(null);
    }

    /** The expected-payment deltas stored at confirm (JSON text, null when none). */
    public String expectedDeltasJson(long id) {
        return jdbc.queryForObject("SELECT CAST(expected_deltas AS text) FROM sales.delivery_request WHERE delivery_request_id = :id",
            Map.of("id", id), String.class);
    }

    /** The order's most recently CONFIRMED invoice (by invoiced_at, then id): the only one a void may touch. */
    public Optional<Row> latestConfirmed(long ticketId) {
        return jdbc.query(ROW_SELECT + " WHERE r.ticket_id = :t AND r.status = 'INVOICED'"
            + " ORDER BY r.invoiced_at DESC, r.delivery_request_id DESC LIMIT 1",
            Map.of("t", ticketId), (rs, n) -> map(rs)).stream().findFirst();
    }

    /** The newest receipt of any source on the ticket: id and creation time (null when none). */
    public Map<String, Object> newestReceipt(long ticketId) {
        return jdbc.queryForList("SELECT receipt_id, created_at FROM sales.payment_receipt WHERE ticket_id = :t"
            + " ORDER BY receipt_id DESC LIMIT 1", Map.of("t", ticketId)).stream().findFirst().orElse(null);
    }

    /** Receipts of this order's rounds that an Express import row is RESOLVED against (one query for a list). */
    public java.util.Set<Long> receiptsSettledByImportRows(long ticketId) {
        return new java.util.HashSet<>(jdbc.queryForList("""
            SELECT DISTINCT i.receipt_id FROM sales.receipt_import_row i
             WHERE i.status = 'RESOLVED' AND i.receipt_id IN
                   (SELECT r.receipt_id FROM sales.delivery_request r WHERE r.ticket_id = :t AND r.receipt_id IS NOT NULL)
            """, Map.of("t", ticketId), Long.class));
    }

    /** The ids of this order's rounds that have a delivery recorded against them (one query for a whole list). */
    private static final String LINKED_DELIVERED = """
        COALESCE((SELECT SUM(dri.qty) FROM sales.delivery_record_item dri
                    JOIN sales.delivery_record dr ON dr.delivery_id = dri.delivery_id
                   WHERE dr.delivery_request_id = l.delivery_request_id AND dri.item_id = l.item_id), 0)""";

    /** Rounds with a delivery recorded against them, or whose goods have all already left (recorded without the round). */
    public java.util.Set<Long> deliveredRoundIds(long ticketId) {
        return new java.util.HashSet<>(jdbc.queryForList("""
            SELECT DISTINCT d.delivery_request_id FROM sales.delivery_record d
              JOIN sales.delivery_request r ON r.delivery_request_id = d.delivery_request_id
             WHERE r.ticket_id = :t
            UNION
            SELECT r.delivery_request_id FROM sales.delivery_request r
             WHERE r.ticket_id = :t AND r.status = 'INVOICED'
               AND EXISTS (SELECT 1 FROM sales.delivery_request_line l WHERE l.delivery_request_id = r.delivery_request_id)
               AND NOT EXISTS (SELECT 1 FROM sales.delivery_request_line l JOIN sales.ticket_item ti ON ti.item_id = l.item_id
                                WHERE l.delivery_request_id = r.delivery_request_id
                                  AND LEAST(l.qty - %s, ti.qty - ti.qty_not_delivered - COALESCE(ti.qty_delivered, 0)) > 0)
            """.formatted(LINKED_DELIVERED), Map.of("t", ticketId), Long.class));
    }

    /** The round's current INVOICE files with who attached them (for the replaced-file event). */
    public List<Map<String, Object>> invoiceFileOwners(long rid) {
        return jdbc.queryForList("""
            SELECT a.file_name, a.uploaded_by, %s AS uploader_name FROM sales.attachment a
              LEFT JOIN hr.employee e ON e.employee_id = a.uploaded_by
             WHERE a.delivery_request_id = :id AND a.attach_type = 'INVOICE'
            """.formatted(NAME.formatted("e", "e")), Map.of("id", rid));
    }

    /** Σ invoice_total of the order's INVOICED rounds. */
    public BigDecimal invoicedTotal(long ticketId) {
        return jdbc.queryForObject("""
            SELECT COALESCE(SUM(invoice_total), 0) FROM sales.delivery_request
             WHERE ticket_id = :t AND status = 'INVOICED'
            """, Map.of("t", ticketId), BigDecimal.class);
    }

    /** The job (display code) whose INVOICED round holds this invoice number, if any, on any order. Spaces and dashes do not count. */
    public Optional<String> invoiceNumberHolder(String number) {
        return jdbc.query("""
            SELECT %s FROM sales.delivery_request r JOIN sales.ticket t ON t.ticket_id = r.ticket_id
             WHERE r.status = 'INVOICED' AND regexp_replace(upper(r.invoice_number), '[[:space:]-]', '', 'g') = regexp_replace(upper(:no), '[[:space:]-]', '', 'g')
             LIMIT 1
            """.formatted(DISPLAY_CODE_SQL), Map.of("no", number), (rs, n) -> rs.getString(1)).stream().findFirst();
    }

    /** The newest INVOICE-type file attached to the round, if any. */
    public Optional<Long> invoiceFileId(long rid) {
        return jdbc.query("""
            SELECT attachment_id FROM sales.attachment WHERE delivery_request_id = :id AND attach_type = 'INVOICE'
             ORDER BY attachment_id DESC LIMIT 1
            """, Map.of("id", rid), (rs, n) -> rs.getLong(1)).stream().findFirst();
    }

    /** As {@link #invoiceFileId}, but only a file attached since the round was last forwarded (spec 0014 review): after a
     * send back and a new forward, the file of the voided invoice no longer counts. */
    public Optional<Long> invoiceFileIdSinceForward(long rid) {
        return jdbc.query("""
            SELECT a.attachment_id FROM sales.attachment a
              JOIN sales.delivery_request r ON r.delivery_request_id = a.delivery_request_id
             WHERE a.delivery_request_id = :id AND a.attach_type = 'INVOICE'
               AND (r.forwarded_at IS NULL OR a.uploaded_at >= r.forwarded_at)
             ORDER BY a.attachment_id DESC LIMIT 1
            """, Map.of("id", rid), (rs, n) -> rs.getLong(1)).stream().findFirst();
    }

    /** The payment proof attached since the round's latest forward, if any (an older one belongs to a sent back round). */
    public Optional<Long> paymentProofIdSinceForward(long rid) {
        return jdbc.query("""
            SELECT a.attachment_id FROM sales.attachment a
              JOIN sales.delivery_request r ON r.delivery_request_id = a.delivery_request_id
             WHERE a.delivery_request_id = :id AND a.attach_type = 'PAYMENT_PROOF'
               AND (r.forwarded_at IS NULL OR a.uploaded_at >= r.forwarded_at)
             ORDER BY a.attachment_id DESC LIMIT 1
            """, Map.of("id", rid), (rs, n) -> rs.getLong(1)).stream().findFirst();
    }

    /** Which of these rounds hold a payment proof of their current forward (one lookup for the issued list). */
    public java.util.Set<Long> roundsWithPaymentProof(java.util.Collection<Long> ids) {
        if (ids.isEmpty()) {
            return java.util.Set.of();
        }
        return new java.util.HashSet<>(jdbc.query("""
            SELECT DISTINCT a.delivery_request_id FROM sales.attachment a
              JOIN sales.delivery_request r ON r.delivery_request_id = a.delivery_request_id
             WHERE a.delivery_request_id IN (:ids) AND a.attach_type = 'PAYMENT_PROOF'
               AND (r.forwarded_at IS NULL OR a.uploaded_at >= r.forwarded_at)
            """, Map.of("ids", ids), (rs, n) -> rs.getLong(1)));
    }

    public void setPaymentState(long rid, String paymentState) {
        jdbc.update("UPDATE sales.delivery_request SET payment_state = :ps WHERE delivery_request_id = :id",
            Map.of("id", rid, "ps", paymentState));
    }

    /** True while a slip made from the round's invoice still waits for account. */
    public boolean invoiceSlipPending(long rid, String invoiceNumber) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS (SELECT 1 FROM sales.payment_slip s JOIN sales.delivery_request r ON r.ticket_id = s.ticket_id
                            WHERE r.delivery_request_id = :id AND s.source_invoice_number = :inv AND s.status = 'PENDING')
            """, new MapSqlParameterSource().addValue("id", rid).addValue("inv", invoiceNumber), Boolean.class));
    }

    /** True when the round's invoice confirm handed account a slip (found by the slip's source_invoice_number). */
    public boolean invoiceSlipSent(long rid, String invoiceNumber) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS (SELECT 1 FROM sales.payment_slip s
                             JOIN sales.delivery_request r ON r.ticket_id = s.ticket_id
                            WHERE r.delivery_request_id = :id AND s.source_invoice_number = :inv AND s.status IN ('PENDING','CONFIRMED'))
            """, Map.of("id", rid, "inv", invoiceNumber), Boolean.class));
    }

    /** Points an INVOICED round at its new invoice file and drops the other INVOICE rows (their bytes are kept). */
    public void useInvoiceFile(long rid, long attachmentId) {
        var p = Map.of("id", rid, "att", attachmentId);
        jdbc.update("UPDATE sales.delivery_request SET invoice_attachment_id = :att WHERE delivery_request_id = :id", p);
        jdbc.update("DELETE FROM sales.attachment WHERE delivery_request_id = :id AND attach_type = 'INVOICE' AND attachment_id <> :att", p);
    }

    /** Drops the round's earlier INVOICE file(s) (a re-upload replaces an unconfirmed one); returns their paths. */
    public List<String> deleteInvoiceFiles(long rid) {
        return jdbc.query("""
            DELETE FROM sales.attachment WHERE delivery_request_id = :id AND attach_type = 'INVOICE' RETURNING file_path
            """, Map.of("id", rid), (rs, n) -> rs.getString(1));
    }

    /** FORWARDED or INVOICED: the part of an order an invoice issuer may see. */
    public boolean hasForwardedRound(long ticketId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM sales.delivery_request WHERE ticket_id = :t AND status IN ('FORWARDED','INVOICED'))",
            Map.of("t", ticketId), Boolean.class));
    }

    /** Has the sales side sent this order's request at all (any round past DRAFT)? The warehouse reads nothing before. */
    public boolean hasSentRound(long ticketId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM sales.delivery_request WHERE ticket_id = :t AND status <> 'DRAFT')",
            Map.of("t", ticketId), Boolean.class));
    }

    public void replaceLines(long id, List<Coverage> lines) {
        jdbc.update("DELETE FROM sales.delivery_request_line WHERE delivery_request_id = :id", Map.of("id", id));
        for (Coverage l : lines) {
            jdbc.update("INSERT INTO sales.delivery_request_line (delivery_request_id, item_id, qty) VALUES (:id, :i, :q)",
                Map.of("id", id, "i", l.itemId(), "q", l.remaining()));
        }
    }

    /**
     * Per item of the order: ordered qty and what no round covers yet = qty minus deliveries recorded outside any
     * round, minus the lines of the order's other non-DRAFT rounds ({@code excludeRound} is the round being sent).
     */
    public List<Coverage> coverage(long ticketId, long excludeRound) {
        return jdbc.query("""
            SELECT ti.item_id, CONCAT_WS(' ', ti.brand, ti.model, ti.color, ti.texture, ti.size) AS description,
                   'แผ่น' AS unit, ti.qty,
                   GREATEST(ti.qty - ti.qty_not_delivered -- a quantity marked ไม่ได้รับของ cannot go on a new round or invoice
                   - COALESCE((SELECT SUM(dri.qty) FROM sales.delivery_record_item dri
                                 JOIN sales.delivery_record dr ON dr.delivery_id = dri.delivery_id
                                WHERE dri.item_id = ti.item_id AND dr.delivery_request_id IS NULL), 0)
                   - COALESCE((SELECT SUM(l.qty) FROM sales.delivery_request_line l
                                 JOIN sales.delivery_request r ON r.delivery_request_id = l.delivery_request_id
                                WHERE l.item_id = ti.item_id AND r.ticket_id = ti.ticket_id
                                  -- a draft or a round sent back holds nothing (spec 0007)
                                  AND r.status NOT IN ('DRAFT', 'RETURNED') AND r.delivery_request_id <> :ex), 0), 0) AS remaining
              FROM sales.ticket_item ti
             WHERE ti.ticket_id = :t
             ORDER BY ti.sort_order, ti.item_id
            """, Map.of("t", ticketId, "ex", excludeRound),
            (rs, n) -> new Coverage(rs.getLong("item_id"), rs.getString("description"), rs.getString("unit"),
                rs.getBigDecimal("qty"), rs.getBigDecimal("remaining")));
    }

    /** The picks stored on a draft or returned round of a confirmed order; empty = everything left. */
    public Map<Long, BigDecimal> storedPicks(long rid) {
        Map<Long, BigDecimal> out = new java.util.LinkedHashMap<>();
        jdbc.query("SELECT item_id, qty FROM sales.delivery_request_line WHERE delivery_request_id = :id",
            Map.of("id", rid), rs -> {
                out.put(rs.getLong("item_id"), rs.getBigDecimal("qty"));
            });
        return out;
    }

    /** The picks of an unconfirmed order's draft, keyed by quotation line id. */
    public Map<Long, BigDecimal> draftPicks(long rid) {
        Map<Long, BigDecimal> out = new java.util.LinkedHashMap<>();
        jdbc.query("""
            SELECT p.key, p.value FROM sales.delivery_request r, jsonb_each_text(r.draft_picks) p
             WHERE r.delivery_request_id = :id
            """, Map.of("id", rid), rs -> {
                out.put(Long.parseLong(rs.getString("key")), new BigDecimal(rs.getString("value")));
            });
        return out;
    }

    public void setDraftPicks(long rid, Map<Long, BigDecimal> picks) {
        String json = picks == null || picks.isEmpty() ? null : picks.entrySet().stream()
            .map(e -> "\"" + e.getKey() + "\":" + e.getValue().toPlainString())
            .collect(java.util.stream.Collectors.joining(",", "{", "}"));
        jdbc.update("UPDATE sales.delivery_request SET draft_picks = CAST(:j AS jsonb) WHERE delivery_request_id = :id",
            new MapSqlParameterSource().addValue("id", rid).addValue("j", json, java.sql.Types.VARCHAR));
    }

    /** A quotation's goods lines shaped as coverage (the key is the quotation line id), for an unconfirmed order. */
    public List<Coverage> quotationLines(long quotationId) {
        return jdbc.query("""
            SELECT quotation_item_id, description, COALESCE(raw_unit, 'แผ่น') AS unit, qty FROM sales.quotation_item
             WHERE quotation_id = :q AND line_type IS DISTINCT FROM 'ADJUSTMENT' AND qty > 0 ORDER BY seq
            """, Map.of("q", quotationId), (rs, n) -> new Coverage(rs.getLong("quotation_item_id"),
                rs.getString("description"), rs.getString("unit"), rs.getBigDecimal("qty"), rs.getBigDecimal("qty")));
    }

    /** Order line id by the quotation line it was built from. */
    public Map<Long, Long> itemIdByQuotationItem(long ticketId) {
        Map<Long, Long> out = new java.util.HashMap<>();
        jdbc.query("SELECT source_quotation_item_id, item_id FROM sales.ticket_item"
            + " WHERE ticket_id = :t AND source_quotation_item_id IS NOT NULL", Map.of("t", ticketId), rs -> {
                out.put(rs.getLong(1), rs.getLong(2));
            });
        return out;
    }

    public List<LineDto> lines(long id) {
        return jdbc.query("""
            SELECT l.item_id, CONCAT_WS(' ', ti.brand, ti.model, ti.color, ti.texture, ti.size) AS description,
                   'แผ่น' AS unit,
                   -- what was marked ไม่ได้รับของ leaves the covered quantity; it never reads as delivered
                   l.qty - GREATEST(LEAST(l.qty - %1$s, ti.qty - COALESCE(ti.qty_delivered, 0)), 0)
                     + GREATEST(LEAST(l.qty - %1$s, ti.qty - ti.qty_not_delivered - COALESCE(ti.qty_delivered, 0)), 0) AS covered,
                   l.qty - GREATEST(LEAST(l.qty - %1$s, ti.qty - COALESCE(ti.qty_delivered, 0)), 0) AS delivered
              FROM sales.delivery_request_line l
              JOIN sales.ticket_item ti ON ti.item_id = l.item_id
             WHERE l.delivery_request_id = :id
             ORDER BY ti.sort_order, ti.item_id
            """.formatted(LINKED_DELIVERED), Map.of("id", id),
            (rs, n) -> new LineDto(rs.getLong("item_id"), rs.getString("description"), rs.getString("unit"),
                rs.getBigDecimal("covered"), rs.getBigDecimal("delivered")));
    }

    public List<FileDto> files(long id) {
        return jdbc.query("""
            SELECT a.attachment_id, a.file_name, a.mime_type, a.file_size, a.attach_type, a.uploader_side, a.uploaded_by,
                   %s AS uploaded_by_name, a.uploaded_at
              FROM sales.attachment a
              LEFT JOIN hr.employee e ON e.employee_id = a.uploaded_by
             WHERE a.delivery_request_id = :id
             ORDER BY a.uploaded_at, a.attachment_id
            """.formatted(NAME.formatted("e", "e")), Map.of("id", id),
            (rs, n) -> {
                long size = rs.getLong("file_size");
                Long fileSize = rs.wasNull() ? null : size;
                return new FileDto(rs.getLong("attachment_id"), rs.getString("file_name"), rs.getString("mime_type"),
                    fileSize, rs.getString("attach_type"),
                    rs.getString("uploader_side") == null ? "SYSTEM" : rs.getString("uploader_side"),
                    rs.getObject("uploaded_by", Long.class), rs.getString("uploaded_by_name"), rs.getTimestamp("uploaded_at").toInstant());
            });
    }

    /** Recording ACCEPTED moves only the pricing request: the deal itself is an order once its payment status is set. */
    private static final String ACCEPTED_PRICING = "((origin = 'PRICING_REQUEST' OR (origin IS NULL AND pricing_request_id IS NOT NULL))"
        + " AND doc_status = 'ACCEPTED')"; // both writers of a pricing-request quotation; a NULL origin is CustomerQuotationService's

    private static final String PRICING_ORDER = "(" + ACCEPTED_PRICING + " AND ticket_id IN"
        + " (SELECT ticket_id FROM sales.ticket WHERE payment_status IS NOT NULL))";

    /** A quotation an order can be delivered against: a direct one from APPROVED on, or the accepted pricing-request one of a confirmed order. */
    private static final String ORDER_QUOTATION = "((origin = 'DEAL_DIRECT' AND doc_status IN ('APPROVED','ISSUED','SENT','ACCEPTED'))"
        + " OR " + PRICING_ORDER + ")";

    /** The order came through a pricing request, the customer accepted it and the deal is an order: nothing is left to confirm. */
    public boolean isConfirmedPricingOrder(long ticketId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM sales.quotation WHERE ticket_id = :t AND " + PRICING_ORDER + ")",
            Map.of("t", ticketId), Boolean.class));
    }

    /** The customer accepted a pricing-request quotation, whatever stage the deal is at. */
    public boolean hasAcceptedPricingQuotation(long ticketId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM sales.quotation WHERE ticket_id = :t AND " + ACCEPTED_PRICING + ")",
            Map.of("t", ticketId), Boolean.class));
    }

    /** A pricing-request quotation of the older writer: its PDF comes from CustomerQuotationService. */
    public boolean isLegacyPricingQuotation(long quotationId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS (SELECT 1 FROM sales.quotation
                            WHERE quotation_id = :q AND origin IS NULL AND pricing_request_id IS NOT NULL)
            """, Map.of("q", quotationId), Boolean.class));
    }

    /** The order's quotations ({@link #ORDER_QUOTATION}), oldest first. */
    public List<ApprovedQuotationDto> approvedQuotations(long ticketId) {
        return jdbc.query("""
            SELECT quotation_id, number, doc_status, total_amount, document_language, origin IS NULL AS legacy
              FROM sales.quotation
             WHERE ticket_id = :t AND %s
             ORDER BY quotation_id
            """.formatted(ORDER_QUOTATION), Map.of("t", ticketId), (rs, n) -> {
                BigDecimal sub = rs.getBigDecimal("total_amount") == null ? BigDecimal.ZERO : rs.getBigDecimal("total_amount");
                BigDecimal total = WastageCalculator.grandTotal(sub, WastageCalculator.vat(sub, rs.getString("document_language")));
                String status = rs.getString("doc_status");
                String blocked = !DepositNoticeRepository.DEAL_DIRECT_DEPOSIT_SOURCE_STATUSES.contains(status)
                    ? "ใบเสนอราคานี้ส่งลูกค้าแล้ว ใช้ออกใบแจ้งยอดเงินรับมัดจำไม่ได้" : null;
                return new ApprovedQuotationDto(rs.getLong("quotation_id"), rs.getString("number"), total, status, blocked, null, rs.getBoolean("legacy"));
            });
    }

    /** The document number when {@code id} is an issued or approved document of this deal of that kind, else empty. */
    public java.util.Optional<String> systemDocNumber(long ticketId, String kind, long id) {
        String sql = switch (kind) {
            case "QUOTATION" -> "SELECT number FROM sales.quotation WHERE quotation_id = :id AND ticket_id = :t AND " + ORDER_QUOTATION;
            case "DEPOSIT_NOTICE" -> "SELECT doc_number FROM sales.deposit_notice WHERE deposit_notice_id = :id"
                + " AND ticket_id = :t AND status = 'ISSUED'";
            case "REMAINING_INVOICE" -> "SELECT doc_number FROM sales.remaining_invoice WHERE id = :id"
                + " AND ticket_id = :t AND status = 'ISSUED'";
            case "IMPORT_REQUEST" -> "SELECT doc_number FROM sales.import_request WHERE import_request_id = :id"
                + " AND ticket_id = :t AND status = 'ISSUED'";
            default -> null;
        };
        if (sql == null) {
            return java.util.Optional.empty();
        }
        return jdbc.query(sql, Map.of("id", id, "t", ticketId), (rs, n) -> rs.getString(1)).stream()
            .filter(java.util.Objects::nonNull).findFirst();
    }

    /** A round invoice (spec 0007) goes with its own round only. */
    public boolean invoiceOfAnotherRound(long invoiceId, long rid) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM sales.remaining_invoice"
            + " WHERE id = :id AND delivery_request_id <> :r)", Map.of("id", invoiceId, "r", rid), Boolean.class));
    }

    /** Every {@code KIND:id} key {@link #systemDocNumber} would accept for this order: the documents a round may attach. */
    public java.util.Set<String> candidateDocKeys(long ticketId) {
        java.util.Set<String> keys = new java.util.LinkedHashSet<>();
        String[][] sources = {
            {"QUOTATION", "SELECT quotation_id FROM sales.quotation WHERE ticket_id = :t AND " + ORDER_QUOTATION},
            {"DEPOSIT_NOTICE", "SELECT deposit_notice_id FROM sales.deposit_notice WHERE ticket_id = :t AND status = 'ISSUED'"},
            {"REMAINING_INVOICE", "SELECT id FROM sales.remaining_invoice WHERE ticket_id = :t AND status = 'ISSUED'"},
            {"IMPORT_REQUEST", "SELECT import_request_id FROM sales.import_request WHERE ticket_id = :t AND status = 'ISSUED'"},
        };
        for (String[] src : sources) {
            jdbc.query(src[1], Map.of("t", ticketId), (rs, n) -> src[0] + ":" + rs.getLong(1)).forEach(keys::add);
        }
        return keys;
    }

    /** The number of the quotation a deposit notice (its reference) or remaining invoice names; null when it names none. */
    public String docQuotationNumber(long ticketId, String kind, long id) {
        String sql = switch (kind) {
            case "DEPOSIT_NOTICE" -> "SELECT reference FROM sales.deposit_notice WHERE deposit_notice_id = :id AND ticket_id = :t";
            case "REMAINING_INVOICE" -> "SELECT q.number FROM sales.remaining_invoice r"
                + " JOIN sales.quotation q ON q.quotation_id = r.customer_quotation_id WHERE r.id = :id AND r.ticket_id = :t";
            default -> null;
        };
        return sql == null ? null : jdbc.query(sql, Map.of("id", id, "t", ticketId), (rs, n) -> rs.getString(1)).stream()
            .filter(java.util.Objects::nonNull).findFirst().orElse(null);
    }

    /** Drops this round's stored system-document copies (a re-send replaces them); returns their file paths. */
    public List<String> deleteSystemDocs(long rid) {
        return jdbc.query("""
            DELETE FROM sales.attachment WHERE delivery_request_id = :id AND attach_type = 'SYSTEM_DOC'
            RETURNING file_path
            """, Map.of("id", rid), (rs, n) -> rs.getString(1));
    }

    public boolean hasItems(long ticketId) {
        Boolean b = jdbc.queryForObject("SELECT EXISTS (SELECT 1 FROM sales.ticket_item WHERE ticket_id = :t)",
            Map.of("t", ticketId), Boolean.class);
        return Boolean.TRUE.equals(b);
    }

    // ── รหัสลูกค้า (V280, spec 0022) ──

    /** Whose codes a round shares: its tax invoice customer, else the job's customer. */
    private static final String CUSTOMER_KEY = "COALESCE(r.invoice_customer_id, t.customer_id)";

    /** Sets (or with null clears) the round's code and who did it. */
    public void setCustomerCode(long rid, String code, long by) {
        jdbc.update("""
            UPDATE sales.delivery_request SET customer_code = :c, customer_code_set_by = :by, customer_code_set_at = now()
             WHERE delivery_request_id = :id
            """, new MapSqlParameterSource().addValue("id", rid).addValue("c", code).addValue("by", by));
    }

    /** The register row whose code is {@code code}, case ignored (an exact match first). */
    public Optional<DeliveryRequestDtos.RegisterCodeDto> registerCode(String code) {
        return jdbc.query("""
            SELECT code, name, tax_id, branch FROM customers.accounting_code
             WHERE upper(code) = upper(:c) ORDER BY (code = :c) DESC, code LIMIT 1
            """, Map.of("c", code), (rs, n) -> registerRow(rs)).stream().findFirst();
    }

    /** Serialises register writes, so two people cannot add "T1" and "t1" at the same moment. */
    public void lockRegister() {
        jdbc.queryForObject("SELECT pg_advisory_xact_lock(hashtext('customers.accounting_code'))", Map.of(), Object.class);
    }

    public void insertRegisterCode(String code, String name, String taxId, String branch, long by) {
        jdbc.update("""
            INSERT INTO customers.accounting_code (code, name, tax_id, branch, created_by) VALUES (:c, :n, :t, :b, :by)
            """, new MapSqlParameterSource().addValue("c", code).addValue("n", name).addValue("t", taxId)
                .addValue("b", branch).addValue("by", by));
    }

    /** Codes on the other rounds of the same customer, most recently used first. {@code like} (escaped, or null for all)
     * narrows them by code, name or tax id. */
    public List<DeliveryRequestDtos.UsedCodeDto> usedCodes(long rid, String like) {
        return jdbc.query("""
            WITH me AS (SELECT %1$s AS customer_id FROM sales.delivery_request r JOIN sales.ticket t ON t.ticket_id = r.ticket_id
                         WHERE r.delivery_request_id = :rid)
            SELECT a.code, a.name, a.tax_id, count(*) AS uses,
                   max(COALESCE(r.invoice_date, (r.sent_at AT TIME ZONE 'Asia/Bangkok')::date,
                                (r.created_at AT TIME ZONE 'Asia/Bangkok')::date)) AS last_used
              FROM sales.delivery_request r
              JOIN sales.ticket t ON t.ticket_id = r.ticket_id
              JOIN customers.accounting_code a ON a.code = r.customer_code
              JOIN me ON me.customer_id = %1$s
             WHERE r.delivery_request_id <> :rid
               AND (CAST(:like AS text) IS NULL OR a.code ILIKE :like OR a.name ILIKE :like OR a.tax_id ILIKE :like)
             GROUP BY a.code, a.name, a.tax_id
             ORDER BY last_used DESC NULLS LAST, uses DESC, a.code
             LIMIT 20
            """.formatted(CUSTOMER_KEY), new MapSqlParameterSource().addValue("rid", rid).addValue("like", like),
            (rs, n) -> new DeliveryRequestDtos.UsedCodeDto(rs.getString("code"), rs.getString("name"), rs.getString("tax_id"),
                rs.getInt("uses"), rs.getObject("last_used", java.time.LocalDate.class)));
    }

    /** The code this round's customer used last on another round, else that customer's own code; null when none. */
    public String suggestedCode(long rid) {
        return jdbc.query("""
            WITH me AS (SELECT %1$s AS customer_id FROM sales.delivery_request r JOIN sales.ticket t ON t.ticket_id = r.ticket_id
                         WHERE r.delivery_request_id = :rid)
            SELECT code FROM (
                SELECT r.customer_code AS code, 0 AS rank,
                       COALESCE(r.customer_code_set_at, r.sent_at, r.created_at) AS at
                  FROM sales.delivery_request r
                  JOIN sales.ticket t ON t.ticket_id = r.ticket_id
                  JOIN me ON me.customer_id = %1$s
                 WHERE r.delivery_request_id <> :rid AND r.customer_code IS NOT NULL
                UNION ALL
                SELECT c.customer_code, 1, NULL FROM customers.customer c JOIN me ON me.customer_id = c.customer_id
                 WHERE c.customer_code IS NOT NULL
            ) x ORDER BY rank, at DESC NULLS LAST LIMIT 1
            """.formatted(CUSTOMER_KEY), Map.of("rid", rid), (rs, n) -> rs.getString(1)).stream().findFirst().orElse(null);
    }

    /** Register rows by code, name or tax id ({@code text}), an exact code first, then codes that start with it; or, with no
     * query, the rows that share the customer's tax id or whose name holds {@code nameCore}. At most {@code limit}. */
    public List<DeliveryRequestDtos.RegisterCodeDto> registerMatches(String text, String nameCore, String taxId, int limit) {
        String escaped = text == null ? null : escapeLike(text);
        String core = nameCore == null || nameCore.isBlank() ? null : "%" + escapeLike(nameCore) + "%";
        return jdbc.query("""
            SELECT code, name, tax_id, branch FROM customers.accounting_code
             WHERE CASE WHEN CAST(:text AS text) IS NOT NULL
                        THEN code ILIKE :contains OR name ILIKE :contains OR tax_id ILIKE :contains
                        ELSE (CAST(:tax AS text) IS NOT NULL AND tax_id = :tax) OR (CAST(:core AS text) IS NOT NULL AND name ILIKE :core)
                   END
             ORDER BY (upper(code) = upper(COALESCE(CAST(:raw AS text), ''))) DESC,
                      COALESCE(code ILIKE CAST(:prefix AS text), false) DESC,
                      COALESCE(tax_id = CAST(:tax AS text), false) DESC, name, code
             LIMIT :lim
            """, new MapSqlParameterSource().addValue("text", escaped).addValue("prefix", escaped == null ? null : escaped + "%")
                .addValue("contains", escaped == null ? null : "%" + escaped + "%").addValue("raw", text)
                .addValue("tax", taxId == null || taxId.isBlank() ? null : taxId.trim()).addValue("core", core)
                .addValue("lim", limit),
            (rs, n) -> registerRow(rs));
    }

    static String escapeLike(String s) {
        return s.trim().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
    }

    private static DeliveryRequestDtos.RegisterCodeDto registerRow(ResultSet rs) throws SQLException {
        return new DeliveryRequestDtos.RegisterCodeDto(rs.getString("code"), rs.getString("name"), rs.getString("tax_id"),
            rs.getString("branch"));
    }

    private static Row map(ResultSet rs) throws SQLException {
        long q = rs.getLong("quotation_id");
        Long quotationId = rs.wasNull() ? null : q;
        Array codes = rs.getArray("return_reason_codes");
        List<String> reasonCodes = codes == null ? List.of() : List.of((String[]) codes.getArray());
        java.sql.Timestamp sent = rs.getTimestamp("sent_at");
        java.sql.Timestamp fwd = rs.getTimestamp("forwarded_at");
        String unticked = rs.getString("unticked_docs");
        long rb = rs.getLong("requested_by");
        Long requestedBy = rs.wasNull() ? null : rb;
        java.sql.Date invDate = rs.getDate("invoice_date");
        long rcpt = rs.getLong("receipt_id");
        Long receiptId = rs.wasNull() ? null : rcpt;
        long invAtt = rs.getLong("invoice_attachment_id");
        Long invoiceAttachmentId = rs.wasNull() ? null : invAtt;
        java.sql.Timestamp invoicedAt = rs.getTimestamp("invoiced_at");
        return new Row(rs.getLong("delivery_request_id"), rs.getLong("ticket_id"), rs.getInt("round_no"),
            rs.getString("status"), quotationId, rs.getString("quotation_number"), rs.getString("note"),
            reasonCodes, rs.getString("return_reason_text"), rs.getString("requested_by_name"),
            sent == null ? null : sent.toInstant(), rs.getString("forwarded_by_name"),
            fwd == null ? null : fwd.toInstant(), unticked == null || unticked.isBlank() ? List.of()
                : List.of(unticked.split(",")), requestedBy, rs.getString("invoice_number"),
            invDate == null ? null : invDate.toLocalDate(), rs.getBigDecimal("invoice_total"),
            rs.getBigDecimal("recorded_amount"), receiptId, invoiceAttachmentId, rs.getString("invoiced_by_name"),
            invoicedAt == null ? null : invoicedAt.toInstant(),
            rs.getObject("requested_date", java.time.LocalDate.class), rs.getBoolean("customer_pickup"),
            rs.getString("payment_state"),
            rs.getObject("invoice_customer_id", Long.class), rs.getString("invoice_customer_source"),
            rs.getString("invoice_customer_name"), rs.getString("invoice_customer_tax_id"),
            rs.getString("invoice_customer_branch"), rs.getString("invoice_customer_address"),
            rs.getString("delivery_address_source"), rs.getString("delivery_address"), rs.getString("delivery_map_url"),
            DeliveryContactsJson.read(rs.getString("delivery_contacts")),
            rs.getObject("planned_ship_date", java.time.LocalDate.class),
            rs.getString("ship_status"), rs.getString("ship_remark"), rs.getInt("correction_count"),
            rs.getString("customer_code"), rs.getString("customer_code_name"), rs.getString("customer_code_set_by_name"),
            rs.getTimestamp("customer_code_set_at") == null ? null : rs.getTimestamp("customer_code_set_at").toInstant(),
            rs.getBoolean("invoiced_outside"),
            rs.getTimestamp("warehouse_checked_at") == null ? null : rs.getTimestamp("warehouse_checked_at").toInstant());
    }
}
