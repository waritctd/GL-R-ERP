package th.co.glr.hr.deposit;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;
import th.co.glr.hr.commission.CommissionRepository;
import th.co.glr.hr.dealquotation.WastageCalculator;
import th.co.glr.hr.ticket.TicketRepository;
import th.co.glr.hr.dealquotation.DealQuotationRenderAdapter;
import th.co.glr.hr.ticket.QuotationRenderer;

@Repository
public class DepositNoticeRepository {
    static final String NOT_DRAFT = "ใบแจ้งรับมัดจำนี้ไม่ได้อยู่ในสถานะร่าง (DRAFT)";
    /** A SUPERSEDED notice/invoice is read-only: its replacement is the live document. */
    static final String SUPERSEDED = "เอกสารนี้ถูกแทนที่ด้วยฉบับใหม่แล้ว แก้ไขไม่ได้";
    static final String CANCELLED = "ใบแจ้งยอดนี้ถูกยกเลิกแล้ว แก้ไขไม่ได้ — สร้างใบแจ้งยอดใหม่จากใบเสนอราคาที่ถูกต้อง";
    static final String EDITED_ELSEWHERE = "ใบแจ้งรับมัดจำนี้ถูกแก้ไขโดยผู้ใช้อื่น กรุณาโหลดข้อมูลใหม่แล้วลองอีกครั้ง";

    private final NamedParameterJdbcTemplate jdbc;

    public DepositNoticeRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    // ── Note templates ────────────────────────────────────────────────────────

    /** The ผู้จัดทำ name of the employee aliased {@code e}: the Thai name, else the English one (null when neither). The
     * one definition both repositories splice into their SQL as {@code {NAME}}. */
    public static final String PREPARER_NAME_SQL =
        "COALESCE(NULLIF(TRIM(CONCAT_WS(' ', e.first_name_th, e.last_name_th)), ''),"
        + " NULLIF(TRIM(CONCAT_WS(' ', e.first_name_en, e.last_name_en)), ''))";

    /** Who may be named ผู้จัดทำ on this deal's documents: its owner, its keyer, then the sales managers (the same
     * people as CommissionRepository#findSalesManagerApproverEmployeeIds), active only, each once. */
    public List<DocumentPreparerOption> findPreparerOptions(long ticketId) {
        String sql = "SELECT e.employee_id, COALESCE(" + PREPARER_NAME_SQL + ", '#' || e.employee_id) AS name"
            + " FROM (SELECT employee_id, MIN(ord) AS ord FROM ("
            + "   SELECT created_by AS employee_id, 1 AS ord FROM sales.ticket WHERE ticket_id = :ticketId"
            + "   UNION ALL SELECT keyed_by, 2 FROM sales.ticket WHERE ticket_id = :ticketId"
            + "   UNION ALL SELECT e.employee_id, 3 " + CommissionRepository.SALES_MANAGER_FROM_WHERE
            + " ) cand WHERE employee_id IS NOT NULL GROUP BY employee_id) c"
            + " JOIN hr.employee e ON e.employee_id = c.employee_id AND e.is_active = TRUE"
            + " ORDER BY c.ord, e.employee_id";
        return jdbc.query(sql, Map.of("ticketId", ticketId),
            (rs, i) -> new DocumentPreparerOption(rs.getLong("employee_id"), rs.getString("name")));
    }

    /** The preparer's own signature image (hr.employee_signature), looked up live at render time like the quotation's. */
    public Optional<th.co.glr.hr.dealquotation.EmployeeSignatureRepository.SignatureImage> findPreparerSignature(Long employeeId) {
        return employeeId == null ? Optional.empty()
            : new th.co.glr.hr.dealquotation.EmployeeSignatureRepository(jdbc).find(employeeId);
    }

    public List<DocumentNoteTemplateDto> findNoteTemplates() {
        return jdbc.query(
            "SELECT note_id, text, default_selected, sort_order FROM sales.document_note_template ORDER BY sort_order",
            Map.of(),
            (rs, i) -> new DocumentNoteTemplateDto(
                rs.getLong("note_id"),
                rs.getString("text"),
                rs.getBoolean("default_selected"),
                rs.getInt("sort_order")
            )
        );
    }

    /** The statuses a new-engine quotation is billable in (what {@link #findGoverningQuotation} admits), as a predicate on
     * alias {@code q}. The ONE rule: customer lookups prefer the newest such row of a number, then the newest row, and
     * {@link #findRepointTarget} takes only such a row, so a notice's customer and lines never come from different rows. */
    public static final String BILLABLE_Q = """
        ((q.origin = 'PRICING_REQUEST' AND q.doc_status IN ('ACCEPTED','ISSUED'))
          OR (q.origin = 'DEAL_DIRECT' AND q.doc_status IN ('ACCEPTED','ISSUED','APPROVED')))""";

    /** The notice's customer is the QUOTATION's party customer whenever the reference names a new-engine quotation of
     * this deal that has a party (a deal can hold several BUYER parties; the stored header may name the headline one).
     * The stored columns are used only when no such quotation resolves (legacy reference, no party). A เรียน picked from
     * the customer list ({@code addressee_customer_id}, feedback #74) wins over the quotation's customer. */
    static final String QUOTATION_CUSTOMER_JOIN = """
        LEFT JOIN LATERAL (
            SELECT c.customer_id, c.name, c.tax_id, c.address, c.branch
              FROM customers.customer c
             WHERE c.customer_id = COALESCE(d.addressee_customer_id, (
                   SELECT dp.customer_id
                     FROM sales.quotation q
                     JOIN sales.deal_party dp ON dp.party_id = q.party_id
                    WHERE q.ticket_id = d.ticket_id AND q.number = d.reference AND q.origin IS NOT NULL
                    ORDER BY CASE WHEN """ + BILLABLE_Q + """
 THEN 0 ELSE 1 END, q.quotation_id DESC LIMIT 1))) qc ON TRUE
        """;

    /** The deal's own customer, to tell a joined default branch from an address that really ends with the word. */
    private static final String OWN_CUSTOMER_JOIN = """
        LEFT JOIN sales.ticket own_t ON own_t.ticket_id = d.ticket_id
        LEFT JOIN customers.customer own ON own.customer_id = own_t.customer_id
        """;

    /** An ISSUED notice that holds an AI number and whose deal has no confirmed deposit money yet (same money test as the list's moneyReceived). */
    public static final String AI_AWAITING_SQL = """
        (d.ai_number IS NOT NULL AND d.status = 'ISSUED' AND (SELECT COALESCE(SUM(CASE WHEN r.kind = 'ADJUSTMENT' THEN -r.amount ELSE r.amount END), 0)
            FROM sales.payment_receipt r WHERE r.ticket_id = d.ticket_id AND r.kind IN ('DEPOSIT', 'ADJUSTMENT')) <= 0)
        """;

    // ── Deposit notice CRUD ─────────────────────────────────────────────────────────

    public Optional<DepositNoticeDto> findById(long docId) {
        List<DepositNoticeDto> docs = jdbc.query(
            """
            SELECT d.deposit_notice_id, d.ticket_id, d.doc_type, d.version, d.doc_number,
                   d.issue_date, d.status,
                   CASE WHEN qc.name IS NOT NULL THEN qc.name ELSE d.customer_name END AS customer_name,
                   CASE WHEN qc.name IS NOT NULL THEN qc.tax_id ELSE d.customer_tax_id END AS customer_tax_id,
                   CASE WHEN qc.name IS NOT NULL THEN qc.address ELSE d.customer_address END AS customer_address,
                   qc.branch AS quotation_customer_branch, own.address AS own_customer_address, own.branch AS own_customer_branch,
                   d.printed_branch, qc.customer_id AS quotation_customer_id, own.customer_id AS own_customer_id,
                   own.name AS own_customer_name,
                   d.project_name, d.reference, d.currency,
                   d.deposit_percent, d.subtotal, d.deposit_amount,
                   d.vat_percent, d.vat_amount, d.total_payable,
                   d.notes, d.pdf_path, d.xlsx_path,
                   d.issued_by_name, d.preparer_name, d.preparer_id,
                   d.created_at, d.updated_at, (qc.name IS NOT NULL) AS customer_from_quotation,
                   d.addressee_customer_id, d.cancel_reason, d.cancelled_at, d.cancelled_by_name, d.typed_total,
                   d.ai_number, d.ai_date, d.ai_attachment_id, """ + AI_AWAITING_SQL + """
                   AS ai_awaiting_money
              FROM sales.deposit_notice d
              """ + QUOTATION_CUSTOMER_JOIN + OWN_CUSTOMER_JOIN + """
             WHERE d.deposit_notice_id = :id
            """,
            Map.of("id", docId),
            (rs, i) -> mapDoc(rs)
        );
        if (docs.isEmpty()) return Optional.empty();
        DepositNoticeDto doc = docs.get(0);
        List<DepositNoticeItemDto> items = findItems(docId);
        return Optional.of(withItems(doc, items));
    }

    public List<DepositNoticeDto> findByTicket(long ticketId) {
        return jdbc.query(
            """
            SELECT d.deposit_notice_id, d.ticket_id, d.doc_type, d.version, d.doc_number,
                   d.issue_date, d.status,
                   CASE WHEN qc.name IS NOT NULL THEN qc.name ELSE d.customer_name END AS customer_name,
                   CASE WHEN qc.name IS NOT NULL THEN qc.tax_id ELSE d.customer_tax_id END AS customer_tax_id,
                   CASE WHEN qc.name IS NOT NULL THEN qc.address ELSE d.customer_address END AS customer_address,
                   qc.branch AS quotation_customer_branch, own.address AS own_customer_address, own.branch AS own_customer_branch,
                   d.printed_branch, qc.customer_id AS quotation_customer_id, own.customer_id AS own_customer_id,
                   own.name AS own_customer_name,
                   d.project_name, d.reference, d.currency,
                   d.deposit_percent, d.subtotal, d.deposit_amount,
                   d.vat_percent, d.vat_amount, d.total_payable,
                   d.notes, d.pdf_path, d.xlsx_path,
                   d.issued_by_name, d.preparer_name, d.preparer_id,
                   d.created_at, d.updated_at, (qc.name IS NOT NULL) AS customer_from_quotation,
                   d.addressee_customer_id, d.cancel_reason, d.cancelled_at, d.cancelled_by_name, d.typed_total,
                   d.ai_number, d.ai_date, d.ai_attachment_id, """ + AI_AWAITING_SQL + """
                   AS ai_awaiting_money
              FROM sales.deposit_notice d
              """ + QUOTATION_CUSTOMER_JOIN + OWN_CUSTOMER_JOIN + """
             WHERE d.ticket_id = :ticketId
             ORDER BY d.version DESC
            """,
            Map.of("ticketId", ticketId),
            (rs, i) -> withItems(mapDoc(rs), findItems(rs.getLong("deposit_notice_id")))
        );
    }

    /** The quotation a ticket-level deposit notice bills: always its percent (a fraction,
     * 30 -&gt; 0.30); its lines and its number as the reference unless the caller or legacy
     * approved_price rows supply the lines. See {@link #findGoverningQuotation}. */
    public record GoverningQuotation(long quotationId, boolean legacy, String number, BigDecimal depositPercent) {}

    /** The DEAL_DIRECT statuses {@link #findGoverningQuotation} lets source a notice (SENT is not one of them). */
    public static final java.util.Set<String> DEAL_DIRECT_DEPOSIT_SOURCE_STATUSES = java.util.Set.of("ACCEPTED", "ISSUED", "APPROVED");

    /**
     * The ONE pick of the quotation a ticket-level deposit notice bills, across both engines, so
     * when it supplies the lines they and the percent come from the same row. The PRICING-REQUEST
     * route ({@code OrderConfirmationService#createDepositNoticeFromQuotation}) already knows its
     * quotation and does not call this.
     *
     * <p>Live rows: a legacy pricing-chain quotation ({@code origin IS NULL}, {@code
     * pricing_request_id IS NOT NULL}, the scope {@code CustomerQuotationRepository#findByTicket}
     * uses) that is ACCEPTED or ISSUED, a {@code PRICING_REQUEST}-origin one that is ACCEPTED or
     * ISSUED, or a {@code DEAL_DIRECT} one that is ACCEPTED, ISSUED or APPROVED (DEAL_DIRECT
     * ACCEPTED/ISSUED are admitted but no live route produces them). APPROVED is
     * DEAL_DIRECT only: a PRICING_REQUEST approval lands on ISSUED ({@code DealQuotationRepository
     * #approve}). Engines are exclusive per pricing request, not per ticket, so one ticket can hold
     * both.
     *
     * <p>A case needing no pre-lock data: a DEAL_DIRECT quotation stays revisable after its order
     * is confirmed ({@code DealQuotationService#requireRevisableStatus}), and once that revision
     * is APPROVED it governs the ticket-route deposit while the deal's ticket_item rows still hold
     * the confirmed quotation's lines. (Revisions are planned to lock after confirm.)
     *
     * <p>Ranking: the latest quotation the customer ANSWERED wins: ACCEPTED on either engine, or
     * APPROVED on a DEAL_DIRECT quotation (its terminal state in practice). Only when
     * nothing was answered does the newest ISSUED row win. "Latest" is {@code quotation_id DESC}:
     * one sequence across every engine and pricing request, set at creation. Not {@code
     * accepted_at}/{@code approved_at}: those time different events (a customer answer against an
     * internal approval), and either can be NULL on older or imported rows.
     *
     * <p>Percent: what that quotation's PDF printed. A legacy row is always {@link
     * QuotationRenderer#LEGACY_DEPOSIT_PERCENT}: the legacy PDF never reads the stored column, so
     * this does not either. A new-engine row is its own {@code deposit_percent}, a NULL one {@link
     * DealQuotationRenderAdapter#DEFAULT_DEPOSIT_PERCENT}. Empty when the ticket has no live
     * quotation; {@link DepositNoticeService#createDraft} then bills 0.50.
     */
    public Optional<GoverningQuotation> findGoverningQuotation(long ticketId) {
        return findGoverningQuotation(ticketId, null);
    }

    /** {@code chosenQuotationId} (a delivery request's chosen quotation) narrows the pick to that one quotation. */
    public Optional<GoverningQuotation> findGoverningQuotation(long ticketId, Long chosenQuotationId) {
        return jdbc.query("""
            SELECT quotation_id, origin IS NULL AS legacy, number, deposit_percent
              FROM sales.quotation
             WHERE ticket_id = :ticketId
               AND (CAST(:chosen AS BIGINT) IS NULL OR quotation_id = :chosen)
               AND ((origin IS NULL AND pricing_request_id IS NOT NULL AND doc_status IN ('ACCEPTED','ISSUED'))
                 OR (origin = 'PRICING_REQUEST' AND doc_status IN ('ACCEPTED','ISSUED'))
                 OR (origin = 'DEAL_DIRECT' AND doc_status IN (:dealDirectStatuses)))
             ORDER BY CASE WHEN doc_status IN ('ACCEPTED','APPROVED') THEN 0 ELSE 1 END, quotation_id DESC
             LIMIT 1
            """, new org.springframework.jdbc.core.namedparam.MapSqlParameterSource()
                .addValue("ticketId", ticketId).addValue("chosen", chosenQuotationId)
                .addValue("dealDirectStatuses", DEAL_DIRECT_DEPOSIT_SOURCE_STATUSES), (rs, i) -> {
                boolean legacy = rs.getBoolean("legacy");
                Integer stored = (Integer) rs.getObject("deposit_percent");
                int percent = legacy ? QuotationRenderer.LEGACY_DEPOSIT_PERCENT
                    : stored != null ? stored : DealQuotationRenderAdapter.DEFAULT_DEPOSIT_PERCENT;
                return new GoverningQuotation(rs.getLong("quotation_id"), legacy, rs.getString("number"),
                    BigDecimal.valueOf(percent, 2));
            }).stream().findFirst();
    }

    /** The notice's VAT rate: that of the quotation its reference names on this deal, else (a PO number, no
     * reference) of the quotation the deal's payable follows, the same rule the balance invoice, credit note and
     * commission use. An English quotation carries none (WastageCalculator#vatRateFor). */
    private BigDecimal vatRate(long ticketId, String reference) {
        List<String> language = jdbc.queryForList("""
            SELECT document_language FROM sales.quotation
             WHERE ticket_id = :ticketId AND number = :reference
             ORDER BY quotation_id DESC LIMIT 1
            """, new MapSqlParameterSource().addValue("ticketId", ticketId).addValue("reference", reference), String.class);
        if (language.isEmpty()) {
            return new TicketRepository(jdbc).payableIsVatFree(ticketId) ? BigDecimal.ZERO : WastageCalculator.vatRateFor(null);
        }
        return WastageCalculator.vatRateFor(language.get(0));
    }

    record DepositAmounts(BigDecimal deposit, BigDecimal vat, BigDecimal total) {
    }

    /**
     * The deposit is the percent of the quotation's VAT-inclusive total, the figure the customer pays against: the
     * quotation adds its VAT once on the subtotal (WastageCalculator#vat/#grandTotal), so 50% of a 90,000.00 quotation
     * is 45,000.00. Taking the percent of the subtotal and adding VAT after rounded twice and could land 0.01 over.
     * VAT is then backed out of that total and the deposit is what is left, so deposit + VAT always equals the total.
     */
    static DepositAmounts depositAmounts(BigDecimal subtotal, BigDecimal depositPct, BigDecimal vatPct) {
        BigDecimal gross = grossTotal(subtotal, vatPct);
        BigDecimal total = gross.multiply(depositPct).setScale(2, RoundingMode.HALF_UP);
        BigDecimal vat = total.multiply(vatPct).divide(BigDecimal.ONE.add(vatPct), 2, RoundingMode.HALF_UP);
        return new DepositAmounts(total.subtract(vat), vat, total);
    }

    /** The quotation's VAT-inclusive total: the subtotal plus its once-rounded VAT. */
    static BigDecimal grossTotal(BigDecimal subtotal, BigDecimal vatPct) {
        return subtotal.add(subtotal.multiply(vatPct).setScale(2, RoundingMode.HALF_UP));
    }

    /**
     * Feedback #88: the rep typed the VAT-inclusive total. VAT is backed out of it and the deposit is what is left, the
     * same way {@link #depositAmounts} does. Refuses (400) a total that rounds to 0 or less, or over the quotation's total.
     */
    static DepositAmounts typedDepositAmounts(BigDecimal subtotal, BigDecimal typed, BigDecimal vatPct) {
        BigDecimal total = typed.setScale(2, RoundingMode.HALF_UP);
        BigDecimal gross = grossTotal(subtotal, vatPct);
        if (total.signum() <= 0 || total.compareTo(gross) > 0) {
            throw new th.co.glr.hr.common.ApiException(HttpStatus.BAD_REQUEST,
                "ยอดมัดจำต้องมากกว่า 0 และไม่เกินยอดรวมใบเสนอราคา (฿" + String.format(java.util.Locale.US, "%,.2f", gross) + ")");
        }
        BigDecimal vat = total.multiply(vatPct).divide(BigDecimal.ONE.add(vatPct), 2, RoundingMode.HALF_UP);
        return new DepositAmounts(total.subtract(vat), vat, total);
    }

    /** The percent a typed total stands for, shown on the notice: total / gross at scale 4. */
    static BigDecimal typedPercent(BigDecimal subtotal, BigDecimal total, BigDecimal vatPct) {
        // floored at 0.0001 so a tiny typed deposit never reads as a 0% (no deposit) notice
        return total.divide(grossTotal(subtotal, vatPct), 4, RoundingMode.HALF_UP).max(new BigDecimal("0.0001"));
    }

    @Transactional
    public long createDraft(long ticketId, DepositNoticeDraftRequest req, List<DepositNoticeItemRequest> items,
                            String preparerName) {
        return createDraft(ticketId, req, items, preparerName, IssueNames.NONE);
    }

    /** {@code names}: เรียน as DepositNoticeService decided it (feedback #74). */
    @Transactional
    public long createDraft(long ticketId, DepositNoticeDraftRequest req, List<DepositNoticeItemRequest> items,
                            String preparerName, IssueNames names) {
        BigDecimal depositPct = req.depositPercent() != null ? req.depositPercent() : new BigDecimal("0.50");
        BigDecimal vatPct = vatRate(ticketId, req.reference());

        BigDecimal subtotal = items.stream()
            .map(DepositNoticeRepository::lineAmount)
            .reduce(BigDecimal.ZERO, BigDecimal::add)
            .setScale(2, RoundingMode.HALF_UP);
        DepositAmounts amounts = depositAmounts(subtotal, depositPct, vatPct);
        BigDecimal deposit = amounts.deposit();
        BigDecimal vat = amounts.vat();
        BigDecimal total = amounts.total();

        int version = nextVersion(ticketId);
        String[] notesArr = req.notes() != null ? req.notes().toArray(String[]::new) : new String[0];

        var params = new MapSqlParameterSource()
            .addValue("ticketId",        ticketId)
            .addValue("version",         version)
            .addValue("customerName",    req.customerName())
            .addValue("customerTaxId",   req.customerTaxId())
            .addValue("customerAddress", req.customerAddress())
            .addValue("projectName",     req.projectName())
            .addValue("reference",       req.reference())
            .addValue("depositPercent",  depositPct)
            .addValue("subtotal",        subtotal)
            .addValue("depositAmount",   deposit)
            .addValue("vatPercent",      vatPct)
            .addValue("vatAmount",       vat)
            .addValue("totalPayable",    total)
            .addValue("notes",           notesArr)
            // NOT NULL column; blank prints no name (DocumentSheet.preparer)
            // the fallback only: the INSERT below stamps the deal's owner when the ticket has one
            .addValue("preparerName",    preparerName == null ? "" : preparerName)
            .addValue("preparerId",      req.preparerId())
            .addValue("printedBranch",   th.co.glr.hr.customer.CustomerPrintRule.chosenBranch(req.printedBranch()));
        addNames(params, names);

        var keys = new GeneratedKeyHolder();
        jdbc.update("""
            INSERT INTO sales.deposit_notice
                (ticket_id, version, customer_name, customer_tax_id, customer_address,
                 project_name, reference, deposit_percent, subtotal, deposit_amount,
                 vat_percent, vat_amount, total_payable, notes, preparer_name, preparer_id,
                 addressee_customer_id, printed_branch)
            VALUES
                (:ticketId, :version, :customerName, :customerTaxId, :customerAddress,
                 :projectName, :reference, :depositPercent, :subtotal, :depositAmount,
                 :vatPercent, :vatAmount, :totalPayable, :notes,
                 -- ผู้จัดทำ: the latest earlier notice's chosen preparer, else the deal's owner, else the actor
                 COALESCE((SELECT p.preparer_name FROM sales.deposit_notice p
                            WHERE p.ticket_id = :ticketId AND p.preparer_id IS NOT NULL
                              AND p.version = (SELECT MAX(version) FROM sales.deposit_notice WHERE ticket_id = :ticketId)),
                          (SELECT {NAME}
                             FROM sales.ticket t JOIN hr.employee e ON e.employee_id = t.created_by
                            WHERE t.ticket_id = :ticketId), :preparerName),
                 COALESCE((SELECT p.preparer_id FROM sales.deposit_notice p
                            WHERE p.ticket_id = :ticketId
                              AND p.version = (SELECT MAX(version) FROM sales.deposit_notice WHERE ticket_id = :ticketId)),
                          (SELECT t.created_by FROM sales.ticket t WHERE t.ticket_id = :ticketId), :preparerId),
                 :addresseeCustomerId, :printedBranch)
            """.replace("{NAME}", PREPARER_NAME_SQL), params, keys, new String[]{"deposit_notice_id"});

        long docId = keys.getKey().longValue();
        insertItems(docId, items);
        return docId;
    }

    /**
     * Saves a DRAFT or an ISSUED notice (an issued one is edited in place: same number, same status). Refuses with 409
     * before touching the lines when the row is no longer in {@code expectedStatus} (the status the service read: a save
     * must not land on a row issued or superseded meanwhile), or, given {@code req.expectedUpdatedAt()}, someone else
     * saved it since that stamp. {@code req.depositPercent()} is always set by the service.
     */
    @Transactional
    public void update(long docId, DepositNoticeDraftRequest req, List<DepositNoticeItemDto> storedItems,
            String expectedStatus) {
        update(docId, req, storedItems, expectedStatus, IssueNames.NONE);
    }

    /** {@code names}: เรียน as DepositNoticeService decided it (feedback #74). */
    @Transactional
    public void update(long docId, DepositNoticeDraftRequest req, List<DepositNoticeItemDto> storedItems,
            String expectedStatus, IssueNames names) {
        BigDecimal depositPct = req.depositPercent();
        // An issued notice keeps the rate it went out with: a notes edit must not change the total under its number.
        BigDecimal vatPct = "ISSUED".equals(expectedStatus)
            ? jdbc.queryForObject("SELECT vat_percent FROM sales.deposit_notice WHERE deposit_notice_id = :id",
                Map.of("id", docId), BigDecimal.class)
            : jdbc.queryForList("SELECT ticket_id FROM sales.deposit_notice WHERE deposit_notice_id = :id",
                    Map.of("id", docId), Long.class).stream().findFirst()
                .map(ticketId -> vatRate(ticketId, req.reference())).orElseGet(() -> WastageCalculator.vatRateFor(null));
        List<DepositNoticeItemRequest> items = req.items() != null ? req.items() : List.of();

        // No items in the request (null or empty) keeps the stored lines (they are only replaced
        // below when items are sent), so the subtotal must come from those same stored lines.
        BigDecimal subtotal = (items.isEmpty()
                ? storedItems.stream().map(DepositNoticeItemDto::amount)
                : items.stream().map(DepositNoticeRepository::lineAmount))
            .reduce(BigDecimal.ZERO, BigDecimal::add)
            .setScale(2, RoundingMode.HALF_UP);
        // feedback #88: a typed total (set by the service) wins; the percent shown follows it
        BigDecimal typed = req.depositTotal();
        DepositAmounts amounts;
        if (typed != null) {
            amounts = typedDepositAmounts(subtotal, typed, vatPct);
            typed = amounts.total();
            depositPct = typedPercent(subtotal, typed, vatPct);
        } else {
            amounts = depositAmounts(subtotal, depositPct, vatPct);
        }
        BigDecimal deposit = amounts.deposit();
        BigDecimal vat = amounts.vat();
        BigDecimal total = amounts.total();

        String[] notesArr = req.notes() != null ? req.notes().toArray(String[]::new) : new String[0];

        int rows = jdbc.update("""
            UPDATE sales.deposit_notice SET
                customer_name    = :customerName,
                customer_tax_id  = :customerTaxId,
                customer_address = :customerAddress,
                addressee_customer_id = :addresseeCustomerId,
                -- request #153: a null keeps the stored choice (and a never-chosen notice stays never chosen)
                printed_branch   = COALESCE(CAST(:printedBranch AS varchar), printed_branch),
                project_name     = :projectName,
                reference        = :reference,
                deposit_percent  = :depositPercent,
                typed_total      = :typedTotal,
                subtotal         = :subtotal,
                deposit_amount   = :depositAmount,
                vat_percent      = :vatPercent,
                vat_amount       = :vatAmount,
                total_payable    = :totalPayable,
                notes            = :notes,
                -- a null preparerId keeps the stored preparer
                preparer_id      = COALESCE(CAST(:preparerId AS bigint), preparer_id),
                preparer_name    = CASE WHEN CAST(:preparerId AS bigint) IS NULL THEN preparer_name ELSE COALESCE(
                    (SELECT {NAME}
                       FROM hr.employee e WHERE e.employee_id = :preparerId), '') END,
                updated_at       = now()
             WHERE deposit_notice_id = :id AND status = :expectedStatus
               AND (CAST(:expectedUpdatedAt AS timestamptz) IS NULL OR updated_at = :expectedUpdatedAt)
            """.replace("{NAME}", PREPARER_NAME_SQL),
            addNames(new MapSqlParameterSource(), names)
                .addValue("id",              docId)
                .addValue("expectedUpdatedAt", req.expectedUpdatedAt())
                .addValue("customerName",    req.customerName())
                .addValue("customerTaxId",   req.customerTaxId())
                .addValue("customerAddress", req.customerAddress())
                .addValue("projectName",     req.projectName())
                .addValue("reference",       req.reference())
                .addValue("depositPercent",  depositPct)
                .addValue("typedTotal",      typed)
                .addValue("subtotal",        subtotal)
                .addValue("depositAmount",   deposit)
                .addValue("vatPercent",      vatPct)
                .addValue("vatAmount",       vat)
                .addValue("totalPayable",    total)
                .addValue("notes",           notesArr)
                .addValue("preparerId",      req.preparerId())
                .addValue("printedBranch",   th.co.glr.hr.customer.CustomerPrintRule.chosenBranch(req.printedBranch()))
                .addValue("expectedStatus",  expectedStatus)
        );
        if (rows == 0) {
            List<String> now = jdbc.queryForList(
                "SELECT status FROM sales.deposit_notice WHERE deposit_notice_id = :id", Map.of("id", docId), String.class);
            String status = now.isEmpty() ? null : now.get(0);
            throw new th.co.glr.hr.common.ApiException(HttpStatus.CONFLICT,
                "SUPERSEDED".equals(status) ? SUPERSEDED
                    : "CANCELLED".equals(status) ? CANCELLED
                    : expectedStatus.equals(status) && req.expectedUpdatedAt() != null ? EDITED_ELSEWHERE : NOT_DRAFT);
        }
        if (!items.isEmpty()) {
            jdbc.update("DELETE FROM sales.deposit_notice_item WHERE deposit_notice_id = :id", Map.of("id", docId));
            insertItems(docId, items);
        }
    }

    /** A draft saved under another VAT rate than the one that applies now is recalculated before it takes its number:
     * the percent, or a typed total, stays and VAT is backed out again. Leaves updated_at alone, so issue()'s stale-save
     * check still compares against what the caller read. True when the figures changed. */
    boolean restateDraftVat(DepositNoticeDto doc) {
        BigDecimal vatPct = vatRate(doc.ticketId(), doc.reference());
        if (vatPct.compareTo(doc.vatPercent()) == 0) {
            return false;
        }
        BigDecimal percent = doc.depositPercent();
        DepositAmounts amounts;
        if (doc.typedTotal() != null) {
            amounts = typedDepositAmounts(doc.subtotal(), doc.typedTotal(), vatPct);
            percent = typedPercent(doc.subtotal(), amounts.total(), vatPct);
        } else {
            amounts = depositAmounts(doc.subtotal(), percent, vatPct);
        }
        return jdbc.update("""
            UPDATE sales.deposit_notice SET deposit_percent = :percent, deposit_amount = :deposit,
                   vat_percent = :vatPercent, vat_amount = :vat, total_payable = :total
             WHERE deposit_notice_id = :id AND status = 'DRAFT'
            """, new MapSqlParameterSource().addValue("id", doc.id()).addValue("percent", percent)
                .addValue("deposit", amounts.deposit()).addValue("vatPercent", vatPct)
                .addValue("vat", amounts.vat()).addValue("total", amounts.total())) == 1;
    }

    /** Assigns the doc number and flips the row to ISSUED — but only if it is still DRAFT at the moment this UPDATE
     * runs. It is the only thing that closes it; the service-level check alone cannot, since it reads before
     * either write commits. */
    public Optional<String> issue(long docId, long actorId, String actorName) {
        return issue(docId, actorId, actorName, null);
    }

    /** ISSUED -> CANCELLED; the number stays. False when the row is no longer ISSUED. */
    public boolean cancel(long docId, String reason, long actorId, String actorName) {
        return jdbc.update("""
            UPDATE sales.deposit_notice SET
                status = 'CANCELLED', cancel_reason = :reason, cancelled_at = now(),
                cancelled_by_id = :actorId, cancelled_by_name = :actorName, updated_at = now()
             WHERE deposit_notice_id = :id AND status = 'ISSUED'
            """, new MapSqlParameterSource().addValue("id", docId).addValue("reason", reason)
                .addValue("actorId", actorId).addValue("actorName", actorName)) == 1;
    }

    /** What stops a cancel: any receipt on the deal (a deal has one live notice, so all its money is against it), or a
     * remaining invoice / billing note that already leans on this notice. Null when nothing does. */
    public String cancelBlocker(long docId, long ticketId) {
        return jdbc.queryForObject("""
            SELECT CASE
                WHEN EXISTS (SELECT 1 FROM sales.payment_receipt WHERE ticket_id = :t
                              AND NOT (source = 'PRE_PORTAL' AND kind = 'DEPOSIT'))
                    THEN 'ยกเลิกไม่ได้ — มีการบันทึกรับชำระเงินแล้ว'
                WHEN EXISTS (SELECT 1 FROM sales.remaining_invoice WHERE deposit_notice_id = :id AND status <> 'SUPERSEDED')
                    THEN 'ยกเลิกไม่ได้ — มีใบแจ้งหนี้ส่วนที่เหลืออ้างอิงใบแจ้งยอดนี้แล้ว'
                WHEN EXISTS (SELECT 1 FROM sales.billing_note_line
                              WHERE source_type = 'DEPOSIT_NOTICE' AND source_id = :id AND note_status <> 'RELEASED')
                    THEN 'ยกเลิกไม่ได้ — ใบแจ้งยอดนี้อยู่ในใบวางบิลแล้ว'
            END
            """, Map.of("id", docId, "t", ticketId), String.class);
    }

    java.time.Clock clock = java.time.Clock.systemUTC(); // package-private: tests fix "now"

    @Transactional
    public Optional<String> issue(long docId, long actorId, String actorName, java.time.OffsetDateTime expectedUpdatedAt) {
        // One reading of the clock, so the number series and the issue date cannot fall in different years.
        LocalDate today = LocalDate.now(clock.withZone(java.time.ZoneId.of("Asia/Bangkok")));
        int thaiYear = today.getYear() + 543;
        String docNumber = nextDocNumber("DEPOSIT_NOTICE", thaiYear);

        int rows = jdbc.update("""
            UPDATE sales.deposit_notice SET
                doc_number     = :num,
                issue_date     = :today,
                status         = 'ISSUED',
                issued_by_id   = :actorId,
                issued_by_name = :actorName,
                updated_at     = now()
             WHERE deposit_notice_id = :id
               AND status = 'DRAFT'
               AND (CAST(:expectedUpdatedAt AS timestamptz) IS NULL OR updated_at = :expectedUpdatedAt)
            """,
            new MapSqlParameterSource()
                .addValue("num", docNumber).addValue("today", today).addValue("actorId", actorId).addValue("actorName", actorName)
                .addValue("id", docId).addValue("expectedUpdatedAt", expectedUpdatedAt));

        if (rows == 0) {
            // Still a draft with a stamp given => it was saved after the caller read it.
            boolean editedSince = expectedUpdatedAt != null && !jdbc.queryForList(
                "SELECT 1 FROM sales.deposit_notice WHERE deposit_notice_id = :id AND status = 'DRAFT'",
                Map.of("id", docId), Integer.class).isEmpty();
            if (editedSince) {
                throw new th.co.glr.hr.common.ApiException(HttpStatus.CONFLICT, EDITED_ELSEWHERE);
            }
            return Optional.empty();
        }

        return Optional.of(docNumber);
    }

    public void setFilePaths(long docId, String pdfPath, String xlsxPath) {
        jdbc.update("""
            UPDATE sales.deposit_notice SET pdf_path = :pdf, xlsx_path = :xlsx, updated_at = now()
             WHERE deposit_notice_id = :id
            """, Map.of("id", docId, "pdf", pdfPath, "xlsx", xlsxPath));
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    private int nextVersion(long ticketId) {
        Integer max = jdbc.queryForObject(
            "SELECT COALESCE(MAX(version), 0) FROM sales.deposit_notice WHERE ticket_id = :t",
            Map.of("t", ticketId), Integer.class);
        return (max == null ? 0 : max) + 1;
    }

    private String nextDocNumber(String docType, int yearTh) {
        // Upsert + atomic increment
        jdbc.update("""
            INSERT INTO sales.document_sequence (doc_type, year_th, last_seq)
            VALUES (:dt, :yr, 0)
            ON CONFLICT (doc_type, year_th) DO NOTHING
            """, Map.of("dt", docType, "yr", yearTh));

        Integer seq = jdbc.queryForObject("""
            UPDATE sales.document_sequence SET last_seq = last_seq + 1
             WHERE doc_type = :dt AND year_th = :yr
            RETURNING last_seq
            """, Map.of("dt", docType, "yr", yearTh), Integer.class);

        return String.format("GLRD%02d%03d", yearTh % 100, seq);
    }

    /** A line's stored amount when supplied (a quotation's own, rounded once), else net x qty. */
    private static BigDecimal lineAmount(DepositNoticeItemRequest it) {
        BigDecimal amount = it.amount() != null ? it.amount() : it.netUnitPrice().multiply(it.qty());
        return amount.setScale(2, RoundingMode.HALF_UP);
    }

    private void insertItems(long docId, List<DepositNoticeItemRequest> items) {
        for (var it : items) {
            BigDecimal amount = lineAmount(it);
            jdbc.update("""
                INSERT INTO sales.deposit_notice_item
                    (deposit_notice_id, seq, description, qty, unit, unit_price,
                     discount_label, net_unit_price, amount)
                VALUES
                    (:docId, :seq, :desc, :qty, :unit, :unitPrice,
                     :discountLabel, :netUnitPrice, :amount)
                """,
                new MapSqlParameterSource()
                    .addValue("docId",         docId)
                    .addValue("seq",           it.seq())
                    .addValue("desc",          it.description())
                    .addValue("qty",           it.qty())
                    .addValue("unit",          it.unit() != null ? it.unit() : "แผ่น")
                    .addValue("unitPrice",     it.unitPrice())
                    .addValue("discountLabel", it.discountLabel())
                    .addValue("netUnitPrice",  it.netUnitPrice())
                    .addValue("amount",        amount)
            );
        }
    }

    /** The remembered bundle choice for a document: whether the quotation goes in, and which deal attachments, in order. */
    public record BundleSelection(boolean includeQuotation, List<Long> attachmentIds) {}

    /** Empty when the user never chose for this document (the defaults then apply). A deleted attachment is gone. */
    public Optional<BundleSelection> findBundleSelection(String kind, long documentId) {
        Map<String, Object> p = Map.of("k", kind, "d", documentId);
        List<Boolean> pref = jdbc.queryForList("SELECT include_quotation FROM sales.document_bundle_pref"
            + " WHERE document_kind = :k AND document_id = :d", p, Boolean.class);
        if (pref.isEmpty()) {
            return Optional.empty();
        }
        List<Long> ids = jdbc.queryForList("SELECT attachment_id FROM sales.document_attachment_selection"
            + " WHERE document_kind = :k AND document_id = :d ORDER BY seq", p, Long.class);
        return Optional.of(new BundleSelection(pref.get(0), ids));
    }

    /** Idempotent (upserts, then drops what is no longer chosen), so a double tap never trips the primary key. */
    public void saveBundleSelection(String kind, long documentId, boolean includeQuotation, List<Long> attachmentIds) {
        jdbc.update("INSERT INTO sales.document_bundle_pref (document_kind, document_id, include_quotation)"
            + " VALUES (:k, :d, :q) ON CONFLICT (document_kind, document_id) DO UPDATE SET include_quotation = :q",
            new MapSqlParameterSource().addValue("k", kind).addValue("d", documentId).addValue("q", includeQuotation));
        int seq = 0;
        for (Long id : attachmentIds) {
            jdbc.update("INSERT INTO sales.document_attachment_selection (document_kind, document_id, attachment_id, seq)"
                + " VALUES (:k, :d, :a, :s) ON CONFLICT (document_kind, document_id, attachment_id) DO UPDATE SET seq = :s",
                new MapSqlParameterSource().addValue("k", kind).addValue("d", documentId).addValue("a", id)
                    .addValue("s", seq++));
        }
        jdbc.update("DELETE FROM sales.document_attachment_selection WHERE document_kind = :k AND document_id = :d"
            + (attachmentIds.isEmpty() ? "" : " AND attachment_id NOT IN (:keep)"),
            new MapSqlParameterSource().addValue("k", kind).addValue("d", documentId)
                .addValue("keep", attachmentIds.isEmpty() ? List.of(0L) : attachmentIds));
    }

    /** The customer of the party a new-engine quotation (this deal, this number) is addressed to; empty for a legacy
     * number or a quotation with no party. A deal can hold several BUYER parties, so this is not always the deal's. */
    /** The live billing note (DRAFT or ISSUED line) that claims this document, if any. */
    public Optional<th.co.glr.hr.billing.BillingNoteRepository.ClaimedBy> findLiveBillingNoteClaim(String sourceType, long sourceId) {
        return th.co.glr.hr.billing.BillingNoteRepository.findLiveClaim(jdbc, sourceType, sourceId);
    }

    /** Binds the เรียน column (feedback #74). Shared with RemainingInvoiceRepository. */
    static MapSqlParameterSource addNames(MapSqlParameterSource p, IssueNames n) {
        return p.addValue("addresseeCustomerId", n.addresseeCustomerId());
    }

    /** The เรียน chosen on this deal's latest live (not superseded) deposit notice or remaining invoice for quotation
     * {@code number} (feedback #74): what a new document for it starts from, and what the tax-invoice issuer sees on a
     * delivery round. Empty when that latest document uses the quotation's own customer, or none exists. */
    public Optional<Long> findChosenAddressee(long ticketId, String number) {
        return jdbc.query("""
            SELECT addressee_customer_id, updated_at FROM sales.deposit_notice
             WHERE ticket_id = :t AND reference = :n AND status NOT IN ('SUPERSEDED', 'CANCELLED')
            UNION ALL
            SELECT r.addressee_customer_id, r.updated_at FROM sales.remaining_invoice r
              LEFT JOIN sales.quotation q ON q.quotation_id = r.customer_quotation_id
             WHERE r.ticket_id = :t AND COALESCE(q.number, r.reference) = :n AND r.status <> 'SUPERSEDED'
             ORDER BY updated_at DESC LIMIT 1
            """, Map.of("t", ticketId, "n", number), (rs, i) -> java.util.Optional.ofNullable(
                (Long) rs.getObject("addressee_customer_id")))
            .stream().findFirst().flatMap(chosen -> chosen);
    }

    public Optional<Long> findQuotationPartyCustomerId(long ticketId, String number) {
        return jdbc.queryForList("""
            SELECT dp.customer_id FROM sales.quotation q JOIN sales.deal_party dp ON dp.party_id = q.party_id
             WHERE q.ticket_id = :t AND q.number = :n AND q.origin IS NOT NULL
             ORDER BY CASE WHEN """ + BILLABLE_Q + """
 THEN 0 ELSE 1 END, q.quotation_id DESC LIMIT 1
            """, Map.of("t", ticketId, "n", number), Long.class).stream().findFirst();
    }

    /** A quotation a DRAFT notice may be re-pointed to: new-engine, addressed to a party, of this deal, and in a status
     * {@link #findGoverningQuotation} would bill (PRICING_REQUEST ACCEPTED/ISSUED, DEAL_DIRECT also APPROVED). Carries
     * the deposit percent the same way. */
    public record RepointTarget(long quotationId, String number, BigDecimal depositPercent) {}

    public Optional<RepointTarget> findRepointTarget(long ticketId, String number) {
        return jdbc.query("""
            SELECT quotation_id, number, deposit_percent FROM sales.quotation q
             WHERE ticket_id = :t AND number = :n AND party_id IS NOT NULL AND """ + BILLABLE_Q + """
             ORDER BY quotation_id DESC LIMIT 1
            """, Map.of("t", ticketId, "n", number), (rs, i) -> {
                Integer stored = (Integer) rs.getObject("deposit_percent");
                return new RepointTarget(rs.getLong("quotation_id"), rs.getString("number"), BigDecimal.valueOf(
                    stored != null ? stored : DealQuotationRenderAdapter.DEFAULT_DEPOSIT_PERCENT, 2));
            }).stream().findFirst();
    }

    /** True when the reference names a new-engine quotation of this deal but none of its rows is billable any more
     * (cancelled, rejected, expired...). A legacy number or a PO number is never "unbillable". */
    public boolean referencesUnbillableQuotation(long ticketId, String number) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS (SELECT 1 FROM sales.quotation q WHERE q.ticket_id = :t AND q.number = :n AND q.origin IS NOT NULL)
               AND NOT EXISTS (SELECT 1 FROM sales.quotation q WHERE q.ticket_id = :t AND q.number = :n AND """ + BILLABLE_Q + ")",
            Map.of("t", ticketId, "n", number), Boolean.class));
    }

    /** The new-engine (origin set) quotation of this deal with this number: the one a notice's reference names. */
    public Optional<Long> findNewEngineQuotationId(long ticketId, String number) {
        return jdbc.queryForList("SELECT quotation_id FROM sales.quotation WHERE ticket_id = :t AND number = :n"
            + " AND origin IS NOT NULL ORDER BY quotation_id DESC LIMIT 1",
            Map.of("t", ticketId, "n", number), Long.class).stream().findFirst();
    }

    /** One stored line of a new-engine quotation, as the notice and the remaining invoice print it: the STORED amount
     * (never recomputed), the quotation's own ส่วนลด cell text ({@code discountLabel}), the description with the
     * quotation's size line on a second line, and for an ADJUSTMENT (ส่วนลดพิเศษ) qty -1 with its own negative amount. */
    public record QuotationInvoiceLine(int seq, String description, BigDecimal qty, String unit, BigDecimal unitPrice,
                                       String discountLabel, BigDecimal netUnitPrice, BigDecimal amount,
                                       boolean adjustment) {}

    public List<QuotationInvoiceLine> findQuotationInvoiceLines(long quotationId) {
        List<Map<String, Object>> rows = jdbc.queryForList("""
            SELECT qi.seq, qi.description, qi.qty, qi.raw_unit, qi.unit_price, qi.final_unit_price, qi.amount,
                   qi.line_type, qi.discount_pct, qi.size, qi.thickness_mm, pp.width_mm, pp.height_mm,
                   qi.price_mode AS row_price_mode, q.price_mode AS doc_price_mode, q.document_language
              FROM sales.quotation_item qi
              JOIN sales.quotation q ON q.quotation_id = qi.quotation_id
              LEFT JOIN price_catalog.product_prices pp ON pp.price_id = qi.catalog_price_id
             WHERE qi.quotation_id = :quotationId
             ORDER BY qi.seq
            """, Map.of("quotationId", quotationId));
        List<QuotationInvoiceLine> out = new ArrayList<>();
        for (Map<String, Object> r : rows) {
            String lineType = (String) r.get("line_type");
            boolean adjustment = "ADJUSTMENT".equals(lineType);
            boolean tile = lineType == null || "TILE".equals(lineType);
            boolean english = th.co.glr.hr.dealquotation.WastageCalculator.DOCUMENT_LANGUAGE_EN
                .equals(r.get("document_language"));
            BigDecimal unitPrice = (BigDecimal) r.get("unit_price");
            BigDecimal net = (BigDecimal) r.get("final_unit_price");
            String priceMode = th.co.glr.hr.dealquotation.WastageCalculator.rowPriceMode(
                (String) r.get("doc_price_mode"), (String) r.get("row_price_mode"));
            String label = th.co.glr.hr.dealquotation.DealQuotationLines.discountCellText(
                lineType, priceMode, (BigDecimal) r.get("discount_pct"), unitPrice, net, english);
            String description = (String) r.get("description");
            description = description == null || description.isBlank() ? "รายการสินค้า" : description;
            if (tile) {
                BigDecimal width = (BigDecimal) r.get("width_mm");
                BigDecimal height = (BigDecimal) r.get("height_mm");
                String sizeLine = th.co.glr.hr.dealquotation.DealQuotationLines.sizeLine(
                    english ? th.co.glr.hr.dealquotation.WastageCalculator.DOCUMENT_LANGUAGE_EN
                        : th.co.glr.hr.dealquotation.WastageCalculator.DOCUMENT_LANGUAGE_TH,
                    (String) r.get("size"), (BigDecimal) r.get("thickness_mm"), width, height);
                if (sizeLine != null) {
                    description = description + "\n" + sizeLine;
                }
            }
            String unit = (String) r.get("raw_unit");
            out.add(new QuotationInvoiceLine(((Number) r.get("seq")).intValue(), description,
                (BigDecimal) r.get("qty"),
                adjustment ? null : (unit == null || unit.isBlank() ? "หน่วย" : unit),
                unitPrice, label, net, (BigDecimal) r.get("amount"), adjustment));
        }
        return out;
    }

    /** The quotation payable reads: id, number, stored total, document language (null = TH), and whether it is a
     * new-engine row (origin set) - legacy rows (origin NULL) belong to the legacy resolver. */
    public record AnsweredQuotation(long id, String number, BigDecimal totalAmount, String documentLanguage,
                                    boolean newEngine) {}

    /**
     * Exactly payable's ANSWERED selection ({@link th.co.glr.hr.ticket.TicketRepository#ANSWERED_QUOTATION_SQL}, no
     * extra origin filter, same pick order: ACCEPTED first, BUYER over OWNER over the rest, newest), so payable and
     * the invoice can never choose different quotations.
     */
    public Optional<AnsweredQuotation> findAnsweredQuotation(long ticketId) {
        List<AnsweredQuotation> rows = jdbc.query("SELECT q.quotation_id, q.number, q.total_amount, q.document_language,"
            + " q.origin IS NOT NULL AS new_engine FROM sales.quotation q"
            + " WHERE q.ticket_id = :ticketId AND "
            + th.co.glr.hr.ticket.TicketRepository.ANSWERED_QUOTATION_SQL
            + " ORDER BY CASE WHEN q.doc_status = 'ACCEPTED' THEN 0 ELSE 1 END,"
            + " CASE q.recipient_type WHEN 'BUYER' THEN 0 WHEN 'OWNER' THEN 1 ELSE 2 END,"
            + " q.accepted_at DESC NULLS LAST, q.issued_at DESC, q.quotation_id DESC LIMIT 1",
            Map.of("ticketId", ticketId),
            (rs, rowNum) -> new AnsweredQuotation(rs.getLong("quotation_id"), rs.getString("number"),
                rs.getBigDecimal("total_amount"), rs.getString("document_language"), rs.getBoolean("new_engine")));
        return rows.stream().findFirst();
    }

    /** One deal quotation's {@code sales.quotation_item} lines, by {@code seq}, as deposit-notice
     * items, each with the quotation's own stored {@code amount}. Reads the RESOLVED display columns
     * the quotation itself prints ({@code qty}/{@code raw_unit}/{@code unit_price}/{@code
     * final_unit_price}), NOT the legacy {@code requested_*}/{@code approved_unit_price} columns the
     * V2 chain leaves null. The discount-label wording matches {@link
     * DepositNoticeService#itemsFromQuotation}. An ADJUSTMENT row (ส่วนลดพิเศษ) is its own line: qty
     * -1, no unit, negative amount. */
    public List<DepositNoticeItemRequest> findDealQuotationItems(long quotationId) {
        List<DepositNoticeItemRequest> out = new ArrayList<>();
        for (QuotationInvoiceLine line : findQuotationInvoiceLines(quotationId)) {
            BigDecimal net = line.netUnitPrice();
            if (line.adjustment() && net == null && line.qty() != null && line.qty().signum() != 0) {
                // a hand-written row without a net price: derive it so the discount is kept, not lost
                net = line.amount().abs().divide(line.qty().abs(), 2, java.math.RoundingMode.HALF_UP);
            }
            out.add(new DepositNoticeItemRequest(line.seq(), line.description(), line.qty(),
                line.adjustment() ? "" : line.unit(), line.unitPrice(), line.discountLabel(), net, line.amount()));
        }
        return out;
    }

    private List<DepositNoticeItemDto> findItems(long docId) {
        return jdbc.query(
            "SELECT * FROM sales.deposit_notice_item WHERE deposit_notice_id = :id ORDER BY seq",
            Map.of("id", docId),
            (rs, i) -> new DepositNoticeItemDto(
                rs.getLong("item_id"),
                rs.getInt("seq"),
                rs.getString("description"),
                rs.getBigDecimal("qty"),
                rs.getString("unit"),
                rs.getBigDecimal("unit_price"),
                rs.getString("discount_label"),
                rs.getBigDecimal("net_unit_price"),
                rs.getBigDecimal("amount")
            )
        );
    }

    /** The quotation customer's address and branch, or the stored address, under the one print rule (feedback #72). */
    private static String printedAddress(ResultSet rs) throws SQLException {
        String address = rs.getString("customer_address");
        String taxId = rs.getString("customer_tax_id");
        return rs.getBoolean("customer_from_quotation")
            ? th.co.glr.hr.customer.CustomerPrintRule.addressWithBranch(address, rs.getString("quotation_customer_branch"), taxId)
            : th.co.glr.hr.customer.CustomerPrintRule.joinedAddress(address, taxId,
                rs.getString("own_customer_address"), rs.getString("own_customer_branch"));
    }

    /**
     * The address box and the bracketed branch of one notice (request #153). Once the rep has chosen a branch
     * ({@code printed_branch} is set) the address is the address alone and the chosen branch prints after the name. A
     * notice with no choice prints as before, the branch joined to the end of the address; {@code branch} then names
     * that joined branch (the form shows the address without it) and is not printed after the name.
     */
    private record PrintedCustomer(String address, String branch) {}

    private static PrintedCustomer printedCustomer(ResultSet rs) throws SQLException {
        String taxId = rs.getString("customer_tax_id");
        String chosen = rs.getString("printed_branch");
        if (chosen != null) {
            String address = rs.getString("customer_address");
            return new PrintedCustomer(address == null || address.isBlank() ? null : address.trim(),
                th.co.glr.hr.customer.CustomerPrintRule.branch(chosen, taxId));
        }
        String address = printedAddress(rs);
        boolean fromQuotation = rs.getBoolean("customer_from_quotation");
        return new PrintedCustomer(address, th.co.glr.hr.customer.CustomerPrintRule.joinedBranch(address,
            rs.getString(fromQuotation ? "customer_address" : "own_customer_address"),
            rs.getString(fromQuotation ? "quotation_customer_branch" : "own_customer_branch"), taxId));
    }

    /** The customer-list row the header came from: the quotation's (or the picked เรียน), else the deal's own customer
     * while the notice still carries its name. Null for a typed customer. */
    private static Long headerCustomerId(ResultSet rs) throws SQLException {
        if (rs.getBoolean("customer_from_quotation")) return (Long) rs.getObject("quotation_customer_id");
        String name = rs.getString("customer_name");
        String own = rs.getString("own_customer_name");
        return name != null && own != null && name.trim().equals(own.trim()) ? (Long) rs.getObject("own_customer_id") : null;
    }

    private DepositNoticeDto mapDoc(ResultSet rs) throws SQLException {
        Array notesArr = rs.getArray("notes");
        List<String> notes = notesArr != null
            ? Arrays.asList((String[]) notesArr.getArray())
            : Collections.emptyList();
        PrintedCustomer printed = printedCustomer(rs);

        return new DepositNoticeDto(
            rs.getLong("deposit_notice_id"),
            rs.getLong("ticket_id"),
            rs.getString("doc_type"),
            rs.getInt("version"),
            rs.getString("doc_number"),
            rs.getObject("issue_date", LocalDate.class),
            rs.getString("status"),
            rs.getString("customer_name"),
            rs.getString("customer_tax_id"),
            printed.address(),
            rs.getString("project_name"),
            rs.getString("reference"),
            rs.getString("currency"),
            rs.getBigDecimal("deposit_percent"),
            rs.getBigDecimal("subtotal"),
            rs.getBigDecimal("deposit_amount"),
            rs.getBigDecimal("vat_percent"),
            rs.getBigDecimal("vat_amount"),
            rs.getBigDecimal("total_payable"),
            notes,
            rs.getString("pdf_path") != null,
            rs.getString("xlsx_path") != null,
            rs.getString("issued_by_name"),
            rs.getString("preparer_name"),
            (Long) rs.getObject("preparer_id"),
            rs.getObject("created_at", OffsetDateTime.class),
            rs.getObject("updated_at", OffsetDateTime.class),
            List.of(),
            rs.getBoolean("customer_from_quotation"),
            (Long) rs.getObject("addressee_customer_id"),
            rs.getString("cancel_reason"),
            rs.getObject("cancelled_at", OffsetDateTime.class),
            rs.getString("cancelled_by_name"),
            rs.getBigDecimal("typed_total"),
            rs.getString("ai_number"),
            rs.getObject("ai_date", LocalDate.class),
            (Long) rs.getObject("ai_attachment_id"),
            rs.getBoolean("ai_awaiting_money"),
            printed.branch(),
            rs.getString("printed_branch"),
            headerCustomerId(rs)
        );
    }

    private DepositNoticeDto withItems(DepositNoticeDto doc, List<DepositNoticeItemDto> items) {
        return new DepositNoticeDto(
            doc.id(), doc.ticketId(), doc.docType(), doc.version(), doc.docNumber(),
            doc.issueDate(), doc.status(), doc.customerName(), doc.customerTaxId(),
            doc.customerAddress(), doc.projectName(), doc.reference(), doc.currency(),
            doc.depositPercent(), doc.subtotal(), doc.depositAmount(),
            doc.vatPercent(), doc.vatAmount(), doc.totalPayable(),
            doc.notes(), doc.hasPdf(), doc.hasXlsx(),
            doc.issuedByName(), doc.preparerName(), doc.preparerId(),
            doc.createdAt(), doc.updatedAt(), items, doc.customerFromQuotation(), doc.addresseeCustomerId(),
            doc.cancelReason(), doc.cancelledAt(), doc.cancelledByName(), doc.typedTotal(),
            doc.aiNumber(), doc.aiDate(), doc.aiAttachmentId(), doc.aiAwaitingMoney(),
            doc.customerBranch(), doc.printedBranch(), doc.customerId()
        );
    }
}
