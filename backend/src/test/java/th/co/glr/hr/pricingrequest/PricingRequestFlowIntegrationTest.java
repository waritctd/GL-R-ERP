package th.co.glr.hr.pricingrequest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import th.co.glr.hr.attachment.FileStorageService;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.customer.ContactRepository;
import th.co.glr.hr.customer.CustomerDto;
import th.co.glr.hr.customer.CustomerRepository;
import th.co.glr.hr.customer.ProjectDto;
import th.co.glr.hr.customer.ProjectRepository;
import th.co.glr.hr.dealquotation.WastageCalculator;
import th.co.glr.hr.employee.EmployeeCodeGenerator;
import th.co.glr.hr.employee.EmployeeReferenceRepository;
import th.co.glr.hr.employee.EmployeeRepository;
import th.co.glr.hr.employee.UpsertEmployeeRequest;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.notification.SalesNotificationMailer;
import th.co.glr.hr.pricingrequest.PricingRequestDtos.PricingRequestDetailDto;
import th.co.glr.hr.pricingrequest.PricingRequestDtos.PricingRequestSummaryDto;
import th.co.glr.hr.pricingrequest.PricingRequestRequests.CreatePricingRequestRequest;
import th.co.glr.hr.pricingrequest.PricingRequestRequests.PricingRequestItemRequest;
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;
import th.co.glr.hr.ticket.CreateTicketRequest;
import th.co.glr.hr.ticket.QuotationRenderer;
import th.co.glr.hr.ticket.TicketDto;
import th.co.glr.hr.ticket.TicketEventKind;
import th.co.glr.hr.ticket.TicketItemRequest;
import th.co.glr.hr.ticket.TicketRepository;
import th.co.glr.hr.ticket.TicketService;

/** End-to-end acceptance walk for Step 1 of the sales pricing-request separation (see
 * docs/agent-handoffs/85_feat-sales-pricing-request-foundation.md, "commit 7"). */
class PricingRequestFlowIntegrationTest extends AbstractPostgresIntegrationTest {
    private TicketRepository tickets;
    private TicketService ticketService;
    private PricingRequestRepository pricingRequests;
    private PricingRequestService pricingRequestService;
    private NotificationRepository notifications;

    private long salesRepId;
    private long secondSalesRepId;
    private long importUserId;
    private long secondImportUserId;
    private long ceoUserId;
    private long salesManagerUserId;
    private UserPrincipal salesActor;
    private UserPrincipal secondSalesActor;
    private UserPrincipal importActor;
    private UserPrincipal secondImportActor;
    private UserPrincipal ceoActor;
    private UserPrincipal salesManagerActor;

    private long ticketId;
    // Financial-integrity review Finding A (commit 3): submit() now requires every item's catalog snapshot to be
    // fully resolved, so pricingItem() below must reference a real, ACTIVE catalog product rather than pure free
    // text.
    private long catalogProductId;

    private long supportId;

    @BeforeEach
    void wireServicesAndCreateDeal() {
        tickets = new TicketRepository(jdbc);
        pricingRequests = new PricingRequestRepository(jdbc);
        notifications = new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP);
        CustomerRepository customers = new CustomerRepository(jdbc);
        ProjectRepository projects = new ProjectRepository(jdbc);
        EmployeeRepository employees = new EmployeeRepository(
            jdbc, new EmployeeReferenceRepository(jdbc), new EmployeeCodeGenerator(jdbc));

        ObjectMapper objectMapper = new ObjectMapper();
        pricingRequestService = new PricingRequestService(
            pricingRequests, tickets, notifications, objectMapper, new ContactRepository(jdbc),
            new FileStorageService("/tmp/glr-pricing-flow-test-uploads"), factoryQuoteCarryForward());
        ticketService = new TicketService(tickets, notifications,
            objectMapper, customers, new QuotationRenderer(), pricingRequestService, new th.co.glr.hr.auth.EmployeeAuthRepository(jdbc), new th.co.glr.hr.customer.ContactRepository(jdbc), new th.co.glr.hr.customer.ProjectRepository(jdbc),
            new th.co.glr.hr.dealquotation.DealQuotationRepository(jdbc, new th.co.glr.hr.catalog.CatalogRepository(jdbc)));

        salesRepId = createEmployee(employees, "พนักงานขาย หนึ่ง", "sales1@glr.co.th", "SALES", "แผนกขาย");
        secondSalesRepId = createEmployee(employees, "พนักงานขาย สอง", "sales2@glr.co.th", "SALES", "แผนกขาย");
        // source_code 'PCIM' matches NotificationRepository.notifyByRole("import", ...)'s "d.source_code ILIKE
        // 'PCIM%'" filter — required for the "Import got a notification" assertion below to actually find a row.
        importUserId = createEmployee(employees, "ฝ่ายนำเข้า ทดสอบ", "import@glr.co.th", "PCIM", "ฝ่ายนำเข้า");
        // Principal role drives service authz; keep this employee out of PCIM so submit-notification tests still have
        // exactly one Import recipient.
        secondImportUserId = createEmployee(employees, "ฝ่ายนำเข้า สำรอง", "import2@glr.co.th", "OPS", "ฝ่ายปฏิบัติการ");
        ceoUserId = createManagingDirector(employees, "ผู้บริหาร ทดสอบ", "ceo@glr.co.th");
        supportId = createEmployee(employees, "ซัพพอร์ต ขาย", "support@glr.co.th", "SALES", "แผนกขาย");
        salesManagerUserId = createEmployee(employees, "ผู้จัดการฝ่ายขาย", "sales-manager@glr.co.th", "SALES", "ฝ่ายขาย");

        salesActor = actor(salesRepId, "sales");
        secondSalesActor = actor(secondSalesRepId, "sales");
        importActor = actor(importUserId, "import");
        secondImportActor = actor(secondImportUserId, "import");
        ceoActor = actor(ceoUserId, "ceo");
        salesManagerActor = actor(salesManagerUserId, "sales_manager");

        catalogProductId = insertCatalogProduct("Test Catalog Factory", "TH", "TEST-PROD-001",
            new BigDecimal("100.00"), "THB", "per_piece");

        CustomerDto customer = customers.create(
            "บริษัท ทดสอบ จำกัด", "0100000000000", "123 ถนนทดสอบ", "สำนักงานใหญ่", "02-000-0000");
        ProjectDto project = projects.create(customer.id(), "โครงการทดสอบ");

        TicketDto created = ticketService.create(
            new CreateTicketRequest("ใบเสนอราคา", "NORMAL", customer.name(), customer.id(), project.id(), null,
                null, null,
                List.of(
                    item("Toyota", "Hilux"),
                    item("Honda", "Civic"),
                    item("Mazda", "BT-50"))),
            salesActor);
        ticketId = created.summary().id();
    }

    // ── 4. Import pickup assigns the request, never the deal (the landmine guard) ──

    @Test
    void importPickup_assignsTheRequestOnly_neverTheDealOrItsEventLog() {
        long designerId = pricingRequestService.createDraft(ticketId, designerCreateRequest(), salesActor).summary().id();
        long buyerId = pricingRequestService.createDraft(ticketId, buyerCreateRequest(), salesActor).summary().id();
        pricingRequestService.submit(designerId, salesActor);

        PricingRequestDetailDto pickedUp = pricingRequestService.pickup(designerId, importActor);

        assertThat(pickedUp.summary().status()).isEqualTo(PricingRequestStatus.IMPORT_REVIEWING);
        assertThat(pickedUp.summary().assignedImportId()).isEqualTo(importUserId);

        Long ticketAssignedTo = jdbc.queryForObject(
            "SELECT assigned_to FROM sales.ticket WHERE ticket_id = :id", Map.of("id", ticketId), Long.class);
        assertThat(ticketAssignedTo).isNull();

        List<String> eventKinds = jdbc.query(
            "SELECT kind FROM sales.ticket_event WHERE ticket_id = :id",
            Map.of("id", ticketId), (rs, rowNum) -> rs.getString("kind"));
        assertThat(eventKinds).containsExactly(TicketEventKind.CREATED); // still exactly one, unchanged

        PricingRequestSummaryDto stillDraft = pricingRequestService.get(buyerId, salesActor).summary();
        assertThat(stillDraft.status()).isEqualTo(PricingRequestStatus.DRAFT);
    }


    // Import corrects a submitted line in place: same id, event written, sales refused, wrong status refused.
    @Test
    void editItems_importUpdatesTheLineInPlace_salesAndWrongStatusAreRefused() {
        long id = pricingRequestService.createDraft(ticketId, designerCreateRequest(), salesActor).summary().id();
        pricingRequestService.submit(id, salesActor);
        pricingRequestService.pickup(id, importActor);
        long itemId = pricingRequests.findItems(id).get(0).id();
        PricingRequestItemRequest fixed = pricingItem("Toyota", "Hilux");
        fixed = new PricingRequestItemRequest(null, catalogProductId, null, "Toyota", "Hilux", "Toyota Hilux",
            "สีทดสอบ", "ผิวทดสอบ", "80x80", null, null, null, null, null, QuantityType.REFERENCE, null, null, null,
            null, new BigDecimal("10"), new BigDecimal("0.64"), WastageCalculator.QUANTITY_MODE_PIECES,
            null, 5, WastageCalculator.WASTAGE_MODE_NONE, null, 4, null,
            null, "ไทย-สต็อก", 3, 7, null, null, null);
        var body = new PricingRequestRequests.UpdatePricingRequestItemsRequest(
            List.of(new PricingRequestRequests.UpdatePricingRequestItemsRequest.ItemEdit(itemId, fixed)));

        assertThatThrownBy(() -> pricingRequestService.editItems(id, body, salesActor))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));

        pricingRequestService.editItems(id, body, importActor);

        var items = pricingRequests.findItems(id);
        assertThat(items).hasSize(1);
        assertThat(items.get(0).id()).isEqualTo(itemId);
        assertThat(items.get(0).size()).isEqualTo("80x80");
        assertThat(items.get(0).piecesInput()).isEqualTo(5);
        String message = jdbc.queryForObject("""
            SELECT message FROM sales.pricing_request_event
             WHERE pricing_request_id = :id AND event_kind = 'PRICING_REQUEST_ITEMS_EDITED'
            """, Map.of("id", id), String.class);
        assertThat(message).contains("ขนาด").contains("จำนวน");

        jdbc.update("UPDATE sales.pricing_request SET status = 'READY_FOR_CEO_REVIEW' WHERE pricing_request_id = :id",
            Map.of("id", id));
        assertThatThrownBy(() -> pricingRequestService.editItems(id, body, importActor))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.CONFLICT));
    }

    // Checks statuses and retained assignment data through pickup, information request, and response.


    // ── extra: a second sales rep cannot discover draft, then cannot read submitted ──

    @Test
    void aSecondSalesRep_cannotReadTheFirstReps_pricingRequest() {
        long designerId = pricingRequestService.createDraft(ticketId, designerCreateRequest(), salesActor).summary().id();

        assertThatThrownBy(() -> pricingRequestService.get(designerId, secondSalesActor))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.NOT_FOUND));
        pricingRequestService.submit(designerId, salesActor);
        assertThatThrownBy(() -> pricingRequestService.get(designerId, secondSalesActor))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        assertThatThrownBy(() -> pricingRequestService.listForTicket(ticketId, secondSalesActor))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
    }

    // ── Pricing Request attachments (V69, review remediation COMMIT 4) ──────

    @Test
    void salesSupportWithTheSalesManagerRole_createsAndSubmitsOnAnotherRepsDeal_onlyWithTheGrant() {
        assertThatThrownBy(() -> pricingRequestService.createDraft(ticketId, designerCreateRequest(), salesManagerActor))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'MANAGE_ALL_SALES_DOCUMENTS' FROM hr.employee WHERE employee_id = :id ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING",
            java.util.Map.of("id", salesManagerUserId));
        try {
            long id = pricingRequestService.createDraft(ticketId, designerCreateRequest(), salesManagerActor).summary().id();
            assertThat(pricingRequestService.submit(id, salesManagerActor).summary().status())
                .isNotEqualTo(PricingRequestStatus.DRAFT);
        } finally {
            jdbc.update("UPDATE hr.employee_grant SET revoked_at = now() WHERE capability = 'MANAGE_ALL_SALES_DOCUMENTS' AND revoked_at IS NULL AND employee_id = :id",
                java.util.Map.of("id", salesManagerUserId));
        }
    }

    @Test
    void draftPricingRequest_isPrivateToOwnerAndOversightUntilSubmitted() {
        long id = pricingRequestService.createDraft(ticketId, designerCreateRequest(), salesActor).summary().id();

        assertThat(pricingRequestService.get(id, salesActor).summary().id()).isEqualTo(id);
        assertThat(pricingRequestService.listForTicket(ticketId, salesActor))
            .extracting(PricingRequestSummaryDto::id)
            .contains(id);
        assertThat(pricingRequestService.list(null, null, false, salesActor))
            .extracting(PricingRequestSummaryDto::id)
            .contains(id);

        // Sales Support (owner ruling 2026-12-09): a sales person holding the grant reads the whole queue, drafts included.
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'MANAGE_ALL_SALES_DOCUMENTS' FROM hr.employee WHERE employee_id = :id ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING",
            java.util.Map.of("id", secondSalesRepId));
        try {
            assertThat(pricingRequestService.list(null, null, false, secondSalesActor))
                .extracting(PricingRequestSummaryDto::id)
                .contains(id);
            assertThat(pricingRequestService.get(id, secondSalesActor).summary().id()).isEqualTo(id);
        } finally {
            jdbc.update("UPDATE hr.employee_grant SET revoked_at = now() WHERE capability = 'MANAGE_ALL_SALES_DOCUMENTS' AND revoked_at IS NULL AND employee_id = :id",
                java.util.Map.of("id", secondSalesRepId));
        }

        assertThat(pricingRequestService.get(id, ceoActor).summary().id()).isEqualTo(id);
        assertThat(pricingRequestService.listForTicket(ticketId, ceoActor))
            .extracting(PricingRequestSummaryDto::id)
            .contains(id);
        assertThat(pricingRequestService.get(id, salesManagerActor).summary().id()).isEqualTo(id);
        assertThat(pricingRequestService.listForTicket(ticketId, salesManagerActor))
            .extracting(PricingRequestSummaryDto::id)
            .contains(id);

        assertThatThrownBy(() -> pricingRequestService.get(id, secondSalesActor))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.NOT_FOUND));
        assertThat(pricingRequestService.list(null, null, false, secondSalesActor))
            .extracting(PricingRequestSummaryDto::id)
            .doesNotContain(id);
        assertThatThrownBy(() -> pricingRequestService.listForTicket(ticketId, secondSalesActor))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));

        assertThatThrownBy(() -> pricingRequestService.get(id, importActor))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.NOT_FOUND));
        assertThat(pricingRequestService.listForTicket(ticketId, importActor))
            .extracting(PricingRequestSummaryDto::id)
            .doesNotContain(id);
        assertThat(pricingRequestService.list(null, null, false, importActor))
            .extracting(PricingRequestSummaryDto::id)
            .doesNotContain(id);
    }


    @Test
    void concurrentCreateDraft_sameClientRequestId_returnsOneRequestWithOneItemSetAndOneCreatedEvent() throws Exception {
        String clientRequestId = "55555555-5555-5555-5555-555555555555";
        var racingRequests = new RacingPricingRequestRepository(jdbc, salesRepId, clientRequestId);
        var racingService = new PricingRequestService(
            racingRequests, tickets, notifications, new ObjectMapper(), new ContactRepository(jdbc),
            new FileStorageService("/tmp/glr-pricing-flow-test-uploads"), factoryQuoteCarryForward());
        CreatePricingRequestRequest request = new CreatePricingRequestRequest(
            PricingRequestRecipient.DESIGNER, null, "Designer Co.", LocalDate.now().plusDays(14),
            new BigDecimal("1000.00"), "THB", "race request", clientRequestId,
            List.of(pricingItem("Toyota", "Hilux")));
        Callable<PricingRequestDetailDto> task = () -> racingService.createDraft(ticketId, request, salesActor);

        var executor = Executors.newFixedThreadPool(2);
        try {
            var first = executor.submit(task);
            var second = executor.submit(task);

            PricingRequestDetailDto firstResult = first.get(5, TimeUnit.SECONDS);
            PricingRequestDetailDto secondResult = second.get(5, TimeUnit.SECONDS);

            long id = firstResult.summary().id();
            assertThat(secondResult.summary().id()).isEqualTo(id);
            assertOneRequestOneItemSetOneCreatedEvent(id, salesRepId, clientRequestId);
        } finally {
            executor.shutdownNow();
        }
    }

    // ── helpers ─────────────────────────────────────────────────────────────

    // Request #131: a request raised before its job is known.
    @Test
    void requestWithoutJob_isOwnedByRequester_visibleToImport_linksOnce_andNeedsAJobForQuotations() {
        var req = new CreatePricingRequestRequest(PricingRequestRecipient.DESIGNER, null, "Designer Co.",
            LocalDate.now().plusDays(14), null, "THB", null, "55555555-5555-5555-5555-555555555555",
            List.of(pricingItem("Toyota", "Hilux")));
        PricingRequestSummaryDto created = pricingRequestService.createDraft(null, req, salesActor).summary();
        long id = created.id();

        assertThat(created.ticketId()).isNull();
        assertThatThrownBy(created::requireTicketId).isInstanceOf(ApiException.class)
            .hasMessageContaining("ยังไม่ระบุงาน");
        // the requester stands in for the owner; an unrelated rep and Import (draft) are kept out
        assertThat(pricingRequestService.list(null, null, true, salesActor)).extracting(PricingRequestSummaryDto::id).contains(id);
        assertThatThrownBy(() -> pricingRequestService.get(id, secondSalesActor)).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> pricingRequestService.link(id, ticketId, null, secondSalesActor)).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> pricingRequestService.get(id, importActor)).isInstanceOf(ApiException.class);

        pricingRequestService.submit(id, salesActor);
        assertThat(pricingRequestService.list(null, null, true, importActor)).extracting(PricingRequestSummaryDto::id).contains(id);
        assertThat(pricingRequestService.pickup(id, importActor).summary().status())
            .isEqualTo(PricingRequestStatus.IMPORT_REVIEWING);

        PricingRequestDetailDto linked = pricingRequestService.link(id, ticketId, null, salesActor);
        assertThat(linked.summary().ticketId()).isEqualTo(ticketId);
        assertThat(linked.events()).allSatisfy(e -> assertThat(e.ticketId()).isEqualTo(ticketId));
        assertThat(pricingRequestService.listForTicket(ticketId, salesActor)).extracting(PricingRequestSummaryDto::id).contains(id);
        assertThatThrownBy(() -> pricingRequestService.link(id, ticketId, null, salesActor)).isInstanceOf(ApiException.class);

        // A plain rep works only on their own jobs and cannot raise a request for someone else; Sales Support (the
        // all-documents grant) can raise one with no job for another rep, who then owns and sees it.
        assertThatThrownBy(() -> pricingRequestService.createDraft(ticketId, designerCreateRequest(), secondSalesActor))
            .isInstanceOf(ApiException.class).hasMessageContaining("ไม่มีสิทธิ์");
        var forRep = new CreatePricingRequestRequest(PricingRequestRecipient.DESIGNER, null, "Designer Co.",
            LocalDate.now().plusDays(14), null, "THB", null, "66666666-6666-6666-6666-666666666666", null, null, null,
            null, null, null, null, null, List.of(pricingItem("Toyota", "Hilux")), null, secondSalesRepId);
        assertThatThrownBy(() -> pricingRequestService.createDraft(null, forRep, salesActor))
            .isInstanceOf(ApiException.class).hasMessageContaining("ไม่มีสิทธิ์");
        jdbc.getJdbcTemplate().update("INSERT INTO hr.employee_grant (employee_id, capability) VALUES (" + supportId + ", 'MANAGE_ALL_SALES_DOCUMENTS')");
        // the rep named must be someone who can sell (the fixture's division code is not the real sales code)
        jdbc.getJdbcTemplate().update("INSERT INTO hr.employee_grant (employee_id, capability) VALUES (" + secondSalesRepId + ", 'CREATE_QUOTATION')");
        PricingRequestSummaryDto onBehalf = pricingRequestService.createDraft(null, forRep, actor(supportId, "sales")).summary();
        assertThat(onBehalf.requestedById()).isEqualTo(secondSalesRepId);
        assertThat(pricingRequestService.list(null, null, true, secondSalesActor)).extracting(PricingRequestSummaryDto::id).contains(onBehalf.id());
        assertThat(pricingRequestService.get(onBehalf.id(), actor(supportId, "sales")).summary().id()).isEqualTo(onBehalf.id());
    }

    private CreatePricingRequestRequest designerCreateRequest() {
        return new CreatePricingRequestRequest(
            PricingRequestRecipient.DESIGNER, null, "Designer Co.", LocalDate.now().plusDays(14),
            new BigDecimal("1000.00"), "THB", "note for designer", "33333333-3333-3333-3333-333333333333",
            List.of(pricingItem("Toyota", "Hilux")));
    }

    private CreatePricingRequestRequest buyerCreateRequest() {
        return new CreatePricingRequestRequest(
            PricingRequestRecipient.BUYER, null, "Buyer Co.", LocalDate.now().plusDays(21),
            new BigDecimal("1200.00"), "THB", "note for buyer", "44444444-4444-4444-4444-444444444444",
            List.of(pricingItem("Honda", "Civic")));
    }

    // V185 (direct-deal-form parity): requestedQty/requestedQtySqm/requestedUnit/requestedUnitBasis are no longer
    // sent — PricingRequestService#resolveItems derives them from the tile fields below.
    private PricingRequestItemRequest pricingItem(String brand, String model) {
        return new PricingRequestItemRequest(null, catalogProductId, null, brand, model, brand + " " + model,
            "สีทดสอบ", "ผิวทดสอบ", "60x60", null,
            null, null, null, null, QuantityType.REFERENCE, null, null, null,
            null, new BigDecimal("10"), new BigDecimal("0.36"), WastageCalculator.QUANTITY_MODE_PIECES,
            null, 1, WastageCalculator.WASTAGE_MODE_NONE, null, 4, null,
            null, "ไทย-สต็อก", 3, 7, null, null, null);
    }

    private TicketItemRequest item(String brand, String model) {
        return new TicketItemRequest(brand, model, "White", "Matte", "L", null,
            new BigDecimal("1"), null, null, null, null, null, null, "THB");
    }

    private long createEmployee(EmployeeRepository employees, String nameTh, String email,
                                String divisionSourceCode, String divisionNameTh) {
        return employees.create(new UpsertEmployeeRequest(
            null, null, nameTh, null, null, null, null, null, null, null,
            email, null, divisionSourceCode, divisionNameTh, divisionNameTh,
            null, null, null, "ACT", new BigDecimal("30000"), null, null, null, null, null, null, null));
    }

    /** The CEO fixture -- needs a real position, see CustomerQuotationIntegrationTest for why: CeoApproverRule keys
     * the notified set on position กรรมการผู้จัดการ alone, and #createEmployee leaves positionTh null. Division
     * stays MD, so the `ceo` role and every authz assertion here are unchanged. */
    private long createManagingDirector(EmployeeRepository employees, String nameTh, String email) {
        return employees.create(new UpsertEmployeeRequest(
            null, null, nameTh, null, null, null, null, null, null, null,
            email, null, "MD", "ผู้บริหาร", "ผู้บริหาร",
            "กรรมการผู้จัดการ", null, null, "ACT", new BigDecimal("30000"),
            null, null, null, null, null, null, null));
    }

    private UserPrincipal actor(long employeeId, String role) {
        return new UserPrincipal(employeeId, employeeId + "@glr.co.th", "Actor " + employeeId, role, employeeId,
            true, LocalDate.now(), false, null, false);
    }

    private void assertOneRequestOneItemSetOneCreatedEvent(long id, long requestedBy, String clientRequestId) {
        assertThat(jdbc.queryForObject("""
            SELECT COUNT(*)
              FROM sales.pricing_request
             WHERE requested_by = :requestedBy
               AND client_request_id = CAST(:clientRequestId AS uuid)
            """, Map.of("requestedBy", requestedBy, "clientRequestId", clientRequestId), Long.class))
            .isEqualTo(1L);
        assertThat(jdbc.queryForObject("""
            SELECT COUNT(*)
              FROM sales.pricing_request_item
             WHERE pricing_request_id = :id
            """, Map.of("id", id), Long.class))
            .isEqualTo(1L);
        assertThat(jdbc.queryForObject("""
            SELECT COUNT(*)
              FROM sales.pricing_request_event
             WHERE pricing_request_id = :id
               AND event_kind = :eventKind
            """, Map.of("id", id, "eventKind", PricingRequestEventKind.PRICING_REQUEST_CREATED), Long.class))
            .isEqualTo(1L);
    }

    private static class RacingPricingRequestRepository extends PricingRequestRepository {
        private final long requestedBy;
        private final String clientRequestId;
        private final AtomicInteger emptyLookups = new AtomicInteger();
        private final CountDownLatch bothThreadsChecked = new CountDownLatch(2);

        RacingPricingRequestRepository(org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate jdbc,
                                       long requestedBy, String clientRequestId) {
            super(jdbc);
            this.requestedBy = requestedBy;
            this.clientRequestId = clientRequestId;
        }

        @Override
        public Optional<PricingRequestSummaryDto> findByClientRequestId(long requestedBy, String clientRequestId) {
            Optional<PricingRequestSummaryDto> existing = super.findByClientRequestId(requestedBy, clientRequestId);
            if (existing.isEmpty()
                    && requestedBy == this.requestedBy
                    && this.clientRequestId.equals(clientRequestId)
                    && emptyLookups.incrementAndGet() <= 2) {
                bothThreadsChecked.countDown();
                try {
                    if (!bothThreadsChecked.await(5, TimeUnit.SECONDS)) {
                        throw new IllegalStateException("Timed out waiting for both createDraft calls to reach the race point");
                    }
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new IllegalStateException("Interrupted while waiting for concurrent createDraft race", e);
                }
            }
            return existing;
        }
    }
}
