package th.co.glr.hr.deposit;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import th.co.glr.hr.attachment.FileStorageService;
import th.co.glr.hr.customer.ContactRepository;
import th.co.glr.hr.customer.CustomerDto;
import th.co.glr.hr.customer.CustomerRepository;
import th.co.glr.hr.customer.ProjectDto;
import th.co.glr.hr.customer.ProjectRepository;
import th.co.glr.hr.employee.EmployeeCodeGenerator;
import th.co.glr.hr.employee.EmployeeReferenceRepository;
import th.co.glr.hr.employee.EmployeeRepository;
import th.co.glr.hr.employee.UpsertEmployeeRequest;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.notification.SalesNotificationMailer;
import th.co.glr.hr.pricingrequest.PricingRequestRecipient;
import th.co.glr.hr.pricingrequest.PricingRequestRepository;
import th.co.glr.hr.pricingrequest.PricingRequestRequests;
import th.co.glr.hr.pricingrequest.PricingRequestService;
import th.co.glr.hr.pricingrequest.QuantityType;
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;
import th.co.glr.hr.ticket.CreateTicketRequest;
import th.co.glr.hr.ticket.TicketItemRequest;
import th.co.glr.hr.ticket.TicketRepository;
import th.co.glr.hr.dealquotation.WastageCalculator;

/**
 * Real-Postgres coverage for {@link DepositNoticeRepository#findGoverningQuotation}, the one pick
 * of the quotation a ticket-level deposit notice bills: its lines and its percent (owner rulings
 * 2026-09-29 and 2026-10-23). {@code DepositNoticeServiceTest} proves the SERVICE takes both from
 * the row this returns; it cannot prove the SQL picks the right row out of {@code sales.quotation}.
 * This class drives that SQL directly.
 *
 * <p>Fixture note: rows are written straight over JDBC rather than through {@code
 * CustomerQuotationService}/{@code DealQuotationService}, so one test can set any status, origin,
 * insertion order and stored {@code deposit_percent} (the legacy engine never writes that column:
 * {@code CreateCustomerQuotationRequest} has no such field; only {@code DealQuotationService}
 * writes it). A real {@code ticket_id} and, for the legacy-branch cases, a
 * real {@code pricing_request_id} are still required — both are real FK targets on {@code
 * sales.quotation} — so this still builds a genuine ticket (+ a draft pricing request for the
 * legacy cases only; the v2 branch's own FK, {@code origin}, needs no pricing request at all).
 */
class DepositNoticeRepositoryDepositPercentIntegrationTest extends AbstractPostgresIntegrationTest {
    private DepositNoticeRepository depositNotices;
    private TicketRepository tickets;
    private PricingRequestRepository pricingRequests;
    private PricingRequestService pricingRequestService;
    private long employeeId;
    private int quotationVersionSeq;

    @BeforeEach
    void setUp() {
        depositNotices = new DepositNoticeRepository(jdbc);
        tickets = new TicketRepository(jdbc);
        pricingRequests = new PricingRequestRepository(jdbc);

        NotificationRepository notifications = new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP);
        EmployeeRepository employees = new EmployeeRepository(
            jdbc, new EmployeeReferenceRepository(jdbc), new EmployeeCodeGenerator(jdbc));
        employeeId = employees.create(new UpsertEmployeeRequest(
            null, null, "พนักงานขาย มัดจำทดสอบ", null, null, null, null, null, null, null,
            "sales-deppct-" + UUID.randomUUID().toString().substring(0, 8) + "@glr.co.th", null,
            "SALES", "แผนกขาย", "แผนกขาย",
            null, null, null, "ACT", new BigDecimal("30000"), null, null, null, null, null, null, null));

        FileStorageService fileStorage = new FileStorageService("/tmp/glr-deposit-pct-test-uploads");
        pricingRequestService = new PricingRequestService(pricingRequests, tickets, notifications,
            new com.fasterxml.jackson.databind.ObjectMapper(), new ContactRepository(jdbc), fileStorage,
            factoryQuoteCarryForward());
    }

    // ── Legacy chain (origin IS NULL, pricing_request_id IS NOT NULL): ACCEPTED > ISSUED ──────
    // The legacy PDF prints 50% whatever the row stores (ticket.QuotationRenderer), so every live
    // legacy row bills 0.50; the fixtures store other percents to prove the column is never read.

    @Test
    void legacyChain_anAcceptedQuotationBeatsANewerIssuedOne_andBillsItsPdfsFifty() {
        long ticketId = newTicketWithPricingRequestDraft();
        long accepted = insertLegacyQuotation(ticketId, "ACCEPTED", (short) 30);
        insertLegacyQuotation(ticketId, "ISSUED", (short) 20);

        assertGoverning(ticketId, accepted, true, "0.50");
    }

    @Test
    void pricingRequestOrigin_anAcceptedQuotationBeatsANewerIssuedOne() {
        long ticketId = newBareTicket();
        long accepted = insertOriginTaggedQuotation(ticketId, "PRICING_REQUEST", "ACCEPTED", (short) 30);
        insertOriginTaggedQuotation(ticketId, "PRICING_REQUEST", "ISSUED", (short) 20);

        assertGoverning(ticketId, accepted, false, "0.30");
    }

    // Owner rule 2026-12-30: an English quotation carries no VAT, so its notice grosses nothing up and backs none out.
    @Test
    void anEnglishQuotationsNoticeCarriesNoVat_onCreateAndOnSave_thaiStaysAtSeven() {
        long thai = newBareTicket();
        insertOriginTaggedQuotation(thai, "DEAL_DIRECT", "APPROVED", (short) 30);
        assertNotice(createNotice(thai, "QTD" + thai + "-" + quotationVersionSeq), "0.07", "210.00", "3210.00", thai);

        long english = newBareTicket();
        long quotationId = insertOriginTaggedQuotation(english, "DEAL_DIRECT", "APPROVED", (short) 30);
        jdbc.update("UPDATE sales.quotation SET document_language = 'EN' WHERE quotation_id = :id",
            new MapSqlParameterSource("id", quotationId));
        // a free-text reference (a PO number) still follows the quotation the balance invoice follows (a SENT one too)
        jdbc.update("UPDATE sales.quotation SET doc_status = 'SENT' WHERE quotation_id = :id",
            new MapSqlParameterSource("id", quotationId));
        assertThat(tickets.payableIsVatFree(english)).isTrue();
        assertNotice(createNotice(english, "PO-TEST-1"), "0", "0.00", "3000.00", english);
        jdbc.update("UPDATE sales.quotation SET doc_status = 'ISSUED' WHERE quotation_id = :id",
            new MapSqlParameterSource("id", quotationId));
        long docId = createNotice(english, "QTD" + english + "-" + quotationVersionSeq);
        assertNotice(docId, "0", "0.00", "3000.00", english);

        // a typed total is checked against, and shown as a percent of, the VAT-free quotation total
        depositNotices.update(docId, new DepositNoticeDraftRequest("Test Co.", null, null, null,
            "QTD" + english + "-" + quotationVersionSeq, new BigDecimal("0.30"), null, null, null, null, null, null,
            new BigDecimal("2500")), depositNotices.findById(docId).orElseThrow().items(), "DRAFT");
        assertNotice(docId, "0", "0.00", "2500.00", english);
        assertThat(depositNotices.findById(docId).orElseThrow().depositPercent()).isEqualByComparingTo("0.25");

        // an ISSUED notice keeps the rate it went out with, so an edit never changes the total under its number
        jdbc.update("""
            UPDATE sales.deposit_notice SET status = 'ISSUED', vat_percent = 0.07, vat_amount = 210.00,
                   total_payable = 3210.00, deposit_amount = 3000.00, typed_total = NULL, deposit_percent = 0.30
             WHERE deposit_notice_id = :id""", new MapSqlParameterSource("id", docId));
        depositNotices.update(docId, new DepositNoticeDraftRequest("Test Co.", null, null, null,
            "QTD" + english + "-" + quotationVersionSeq, new BigDecimal("0.30"), List.of("note"), null),
            depositNotices.findById(docId).orElseThrow().items(), "ISSUED");
        assertNotice(docId, "0.07", "210.00", "3210.00", english);
    }

    private long createNotice(long ticketId, String reference) {
        List<DepositNoticeItemRequest> items = List.of(new DepositNoticeItemRequest(1, "Tile", BigDecimal.ONE, "PIECE",
            new BigDecimal("10000.00"), null, new BigDecimal("10000.00"), null));
        return depositNotices.createDraft(ticketId, new DepositNoticeDraftRequest("Test Co.", null, null, null,
            reference, new BigDecimal("0.30"), null, items), items, "Sales");
    }

    private void assertNotice(long docId, String vatPercent, String vat, String total, long ticketId) {
        DepositNoticeDto doc = depositNotices.findById(docId).orElseThrow();
        assertThat(doc.ticketId()).isEqualTo(ticketId);
        assertThat(doc.vatPercent()).isEqualByComparingTo(vatPercent);
        assertThat(doc.vatAmount()).isEqualByComparingTo(vat);
        assertThat(doc.totalPayable()).isEqualByComparingTo(total);
        assertThat(doc.depositAmount().add(doc.vatAmount())).isEqualByComparingTo(total);
    }

    private void assertGoverning(long ticketId, long quotationId, boolean legacy, String depositPercent) {
        DepositNoticeRepository.GoverningQuotation governing =
            depositNotices.findGoverningQuotation(ticketId).orElseThrow();
        assertThat(governing.quotationId()).isEqualTo(quotationId);
        assertThat(governing.legacy()).isEqualTo(legacy);
        assertThat(governing.depositPercent()).isEqualByComparingTo(depositPercent);
    }

    // Fixture helpers

    private long newBareTicket() {
        CustomerRepository customers = new CustomerRepository(jdbc);
        ProjectRepository projects = new ProjectRepository(jdbc);
        CustomerDto customer = customers.create(
            "บริษัท มัดจำทดสอบ " + UUID.randomUUID() + " จำกัด", "0100000000099", "1 ถนนทดสอบ", "สนญ", "02-000-0099");
        ProjectDto project = projects.create(customer.id(), "โครงการมัดจำทดสอบ");
        return tickets.create(
            new CreateTicketRequest("ดีลมัดจำทดสอบ", "NORMAL", customer.name(), customer.id(), project.id(),
                null, null, null, List.of(ticketItem())),
            tickets.nextTicketCode(), employeeId, "Sales");
    }

    /** A ticket with one DRAFT pricing request attached — enough to satisfy sales.quotation.pricing_request_id's FK
     * for the legacy-branch fixtures; the request is never submitted/priced any further because these tests write
     * the quotation row themselves. */
    private long newTicketWithPricingRequestDraft() {
        long catalogProductId = insertCatalogProduct("Factory DepPct", "IT",
            "TEST-DEPPCT-" + UUID.randomUUID().toString().substring(0, 8), new BigDecimal("100.00"), "THB", "per_piece");
        long ticketId = newBareTicket();
        long ticketItemId = tickets.findById(ticketId).orElseThrow().items().get(0).id();

        PricingRequestRequests.PricingRequestItemRequest item = new PricingRequestRequests.PricingRequestItemRequest(
            ticketItemId, catalogProductId, null, "SCG", "Tile DepPct", "SCG Tile DepPct",
            "White", "Matte", "60x60", "Factory DepPct", null, null, null, null,
            QuantityType.CONFIRMED, null, null, null,
            null, new BigDecimal("10"), new BigDecimal("0.36"), WastageCalculator.QUANTITY_MODE_PIECES,
            null, 10, WastageCalculator.WASTAGE_MODE_NONE, null, 4, null,
            false, "ไทย-สต็อก", 3, 7, null, null, null);
        PricingRequestRequests.CreatePricingRequestRequest request = new PricingRequestRequests.CreatePricingRequestRequest(
            PricingRequestRecipient.DESIGNER, null, "Designer Co.", LocalDate.now().plusDays(14),
            new BigDecimal("5000.00"), "THB", "deposit-percent lock test", UUID.randomUUID().toString(), List.of(item));
        pricingRequestService.createDraft(ticketId, request, actorFor(employeeId));

        return ticketId;
    }

    /** Legacy quotation row: origin IS NULL, pricing_request_id IS NOT NULL — exactly the scope
     * CustomerQuotationRepository#findByTicket uses. */
    private long insertLegacyQuotation(long ticketId, String docStatus, Short depositPercent) {
        long pricingRequestId = pricingRequests.findByTicket(ticketId).get(0).id();
        int version = ++quotationVersionSeq;
        return jdbc.queryForObject("""
            INSERT INTO sales.quotation
                (ticket_id, number, issued_by, doc_status, quotation_version,
                 pricing_request_id, origin, deposit_percent)
            VALUES
                (:ticketId, :number, :issuedBy, :docStatus, :version,
                 :pricingRequestId, NULL, :depositPercent)
            RETURNING quotation_id
            """,
            new MapSqlParameterSource()
                .addValue("ticketId", ticketId)
                // number is VARCHAR(30) and UNIQUE — "QTD<ticketId>-<version>" is both short enough and unique per (ticket,
                // test method), since each test method gets its own fresh ticket and quotationVersionSeq restarts per test
                // instance.
                .addValue("number", "QTD" + ticketId + "-" + version)
                .addValue("issuedBy", employeeId)
                .addValue("docStatus", docStatus)
                .addValue("version", version)
                .addValue("pricingRequestId", pricingRequestId)
                .addValue("depositPercent", depositPercent), Long.class);
    }

    private long insertOriginTaggedQuotation(long ticketId, String origin, String docStatus, Short depositPercent) {
        int version = ++quotationVersionSeq;
        return jdbc.queryForObject("""
            INSERT INTO sales.quotation
                (ticket_id, number, issued_by, doc_status, quotation_version, origin, deposit_percent)
            VALUES
                (:ticketId, :number, :issuedBy, :docStatus, :version, :origin, :depositPercent)
            RETURNING quotation_id
            """,
            new MapSqlParameterSource()
                .addValue("ticketId", ticketId)
                .addValue("number", "QTD" + ticketId + "-" + version)
                .addValue("issuedBy", employeeId)
                .addValue("docStatus", docStatus)
                .addValue("version", version)
                .addValue("origin", origin)
                .addValue("depositPercent", depositPercent), Long.class);
    }

    private TicketItemRequest ticketItem() {
        return new TicketItemRequest("SCG", "Tile DepPct", "White", "Matte", "60x60", "Factory DepPct",
            new BigDecimal("1"), null, "PIECE", null, null, null, null, "THB");
    }

    private th.co.glr.hr.auth.UserPrincipal actorFor(long employeeId) {
        return new th.co.glr.hr.auth.UserPrincipal(employeeId, employeeId + "@glr.co.th", "Actor " + employeeId,
            "sales", employeeId, true, LocalDate.now(), false, null, false);
    }
}
