package th.co.glr.hr.commission;

import th.co.glr.hr.ticket.DeliveryRoundFixture;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.web.multipart.MultipartFile;
import th.co.glr.hr.attachment.AttachmentRepository;
import th.co.glr.hr.attachment.FileStorageService;
import th.co.glr.hr.audit.AuditService;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.catalog.CatalogRepository;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.customer.ContactRepository;
import th.co.glr.hr.customer.CustomerDto;
import th.co.glr.hr.customer.CustomerRepository;
import th.co.glr.hr.customer.ProjectDto;
import th.co.glr.hr.customer.ProjectRepository;
import th.co.glr.hr.customerquotation.CustomerQuotationDtos.CustomerQuotationDto;
import th.co.glr.hr.customerquotation.CustomerQuotationRepository;
import th.co.glr.hr.customerquotation.CustomerQuotationRequests.CreateCustomerQuotationRequest;
import th.co.glr.hr.customerquotation.CustomerQuotationRequests.IssueCustomerQuotationRequest;
import th.co.glr.hr.customerquotation.CustomerQuotationRequests.RecordQuotationOutcomeRequest;
import th.co.glr.hr.customerquotation.CustomerQuotationService;
import th.co.glr.hr.dealquotation.WastageCalculator;
import th.co.glr.hr.deposit.DepositNoticeDto;
import th.co.glr.hr.deposit.DepositNoticePdfRenderer;
import th.co.glr.hr.deposit.DepositNoticeRepository;
import th.co.glr.hr.deposit.DepositNoticeService;
import th.co.glr.hr.employee.EmployeeCodeGenerator;
import th.co.glr.hr.employee.EmployeeReferenceRepository;
import th.co.glr.hr.employee.EmployeeRepository;
import th.co.glr.hr.employee.UpsertEmployeeRequest;
import th.co.glr.hr.factory.FactoryConfigRepository;
import th.co.glr.hr.factoryquote.FactoryQuoteDtos.FactoryQuoteDto;
import th.co.glr.hr.factoryquote.FactoryQuoteRepository;
import th.co.glr.hr.factoryquote.FactoryQuoteRequests.ReceiveFactoryQuoteItemRequest;
import th.co.glr.hr.factoryquote.FactoryQuoteRequests.ReceiveFactoryQuoteRequest;
import th.co.glr.hr.factoryquote.FactoryQuoteRequests.MarkFactoryContactedRequest;
import th.co.glr.hr.factoryquote.FactoryQuoteService;
import th.co.glr.hr.notification.CeoApproverRepository;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.notification.SalesNotificationMailer;
import th.co.glr.hr.notification.NotificationService;
import th.co.glr.hr.orderconfirmation.OrderConfirmationDtos.OrderConfirmationResultDto;
import th.co.glr.hr.orderconfirmation.OrderConfirmationRequests.ConfirmOrderRequest;
import th.co.glr.hr.orderconfirmation.OrderConfirmationRequests.CreateDepositNoticeFromQuotationRequest;
import th.co.glr.hr.orderconfirmation.OrderConfirmationService;
import th.co.glr.hr.pricing.FxRateRepository;
import th.co.glr.hr.pricing.PricingFormulaConfigRepository;
import th.co.glr.hr.pricingcosting.PricingCostingRepository;
import th.co.glr.hr.pricingcosting.PricingCostingService;
import th.co.glr.hr.pricingcosting.PricingFormulaEngine;
import th.co.glr.hr.pricingdecision.PricingDecisionDtos.PricingDecisionDto;
import th.co.glr.hr.pricingdecision.PricingDecisionRepository;
import th.co.glr.hr.pricingdecision.PricingDecisionRequests.ApprovePricingDecisionRequest;
import th.co.glr.hr.pricingdecision.PricingDecisionRequests.StartPricingDecisionRequest;
import th.co.glr.hr.pricingdecision.PricingDecisionRequests.UpdatePricingDecisionItemRequest;
import th.co.glr.hr.pricingdecision.PricingDecisionRequests.UpdatePricingDecisionRequest;
import th.co.glr.hr.pricingdecision.PricingDecisionService;
import th.co.glr.hr.pricingrequest.PricingRequestRecipient;
import th.co.glr.hr.pricingrequest.PricingRequestRepository;
import th.co.glr.hr.pricingrequest.PricingRequestRequests;
import th.co.glr.hr.pricingrequest.PricingRequestService;
import th.co.glr.hr.pricingrequest.QuantityType;
import th.co.glr.hr.pricingrequest.UnitBasis;
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;
import th.co.glr.hr.ticket.CompleteDeliveryRequest;
import th.co.glr.hr.ticket.CreateTicketRequest;
import th.co.glr.hr.ticket.DealStage;
import th.co.glr.hr.ticket.FulfilmentStatus;
import th.co.glr.hr.ticket.QuotationRenderer;
import th.co.glr.hr.ticket.QuotationStatus;
import th.co.glr.hr.ticket.StockReservationRequest;
import th.co.glr.hr.ticket.TicketDto;
import th.co.glr.hr.ticket.TicketItemRequest;
import th.co.glr.hr.ticket.TicketRepository;
import th.co.glr.hr.ticket.TicketService;

/** Commission redesign Slice A2 — real-DB acceptance coverage for the accountant auto-create trigger (sales
 * does nothing to get commission) and, per CLAUDE.md's "Permission changes must ship evidence", the AUTHZ
 * change that goes with it: sales can no longer create/submit a commission at all. */
class CommissionAutoCreateIntegrationTest extends AbstractPostgresIntegrationTest {
    private TicketRepository tickets;
    private PricingRequestRepository pricingRequests;
    private PricingRequestService pricingRequestService;
    private FactoryQuoteService factoryQuoteService;
    private PricingCostingService costingService;
    private PricingDecisionService decisionService;
    private CustomerQuotationRepository quotationRepository;
    private CustomerQuotationService quotationService;
    private TicketService ticketService;
    private DepositNoticeService depositNoticeService;
    private OrderConfirmationService orderConfirmation;
    private CommissionRepository commissions;
    private CommissionService commissionService;

    private long importUserId;
    private long ceoUserId;
    private long accountUserId;
    private long salesManagerUserId;
    private UserPrincipal salesActor;
    private UserPrincipal importActor;
    private UserPrincipal ceoActor;
    private UserPrincipal accountActor;
    /** Request #141: the warehouse manager records the delivery. */
    private UserPrincipal warehouseActor;
    private UserPrincipal salesManagerActor;

    private static final String FACTORY = "Factory Commission AutoCreate";

    @BeforeEach
    void wireEveryStepsServiceAndCreateFactory() {
        tickets = new TicketRepository(jdbc);
        pricingRequests = new PricingRequestRepository(jdbc);
        NotificationRepository notificationRepository = new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP);
        CustomerRepository customers = new CustomerRepository(jdbc);
        EmployeeRepository employees = new EmployeeRepository(
            jdbc, new EmployeeReferenceRepository(jdbc), new EmployeeCodeGenerator(jdbc));
        ObjectMapper objectMapper = new ObjectMapper();

        FileStorageService fileStorage = new FileStorageService("/tmp/glr-commission-autocreate-test-uploads");
        pricingRequestService = new PricingRequestService(
            pricingRequests, tickets, notificationRepository, objectMapper, new ContactRepository(jdbc), fileStorage, factoryQuoteCarryForward());

        FactoryQuoteRepository factoryQuotes = new FactoryQuoteRepository(jdbc);
        FxRateRepository fxRates = new FxRateRepository(jdbc);
        PricingFormulaEngine formulaEngine = new PricingFormulaEngine(new PricingFormulaConfigRepository(jdbc));
        // V141 ("CEO owns costing"): shared by FactoryQuoteService's markReadyForCosting auto-advance check and
        // PricingDecisionService's startReview/recalculateCost.
        th.co.glr.hr.pricingcosting.LandedCostCalculator landedCostCalculator =
            new th.co.glr.hr.pricingcosting.LandedCostCalculator(factoryQuotes, pricingRequests, fxRates,
                new FactoryConfigRepository(jdbc), new CatalogRepository(jdbc), formulaEngine);
        factoryQuoteService = new FactoryQuoteService(factoryQuotes, pricingRequests, tickets,
            new FactoryConfigRepository(jdbc), notificationRepository, fileStorage,
            landedCostCalculator);

        PricingCostingRepository costingRepository = new PricingCostingRepository(jdbc);
        // V141: PricingCostingService is READ-ONLY now (list/get) — Import's costing create/recalculate/submit is
        // gone; the CEO computes it via PricingDecisionService.
        costingService = new PricingCostingService(costingRepository, pricingRequests, tickets);

        PricingDecisionRepository decisionRepository = new PricingDecisionRepository(jdbc);
        decisionService = new PricingDecisionService(decisionRepository, pricingRequests, costingRepository,
            tickets, fxRates, notificationRepository, landedCostCalculator, formulaEngine);

        ticketService = new TicketService(tickets, notificationRepository,
            objectMapper, customers, new QuotationRenderer(), pricingRequestService, new th.co.glr.hr.auth.EmployeeAuthRepository(jdbc), new th.co.glr.hr.customer.ContactRepository(jdbc), new th.co.glr.hr.customer.ProjectRepository(jdbc),
            new th.co.glr.hr.dealquotation.DealQuotationRepository(jdbc, new th.co.glr.hr.catalog.CatalogRepository(jdbc)));

        quotationRepository = new CustomerQuotationRepository(jdbc);
        quotationService = new CustomerQuotationService(quotationRepository, pricingRequests, decisionRepository,
            tickets, ticketService, customers, new QuotationRenderer(), notificationRepository, new th.co.glr.hr.customerquotation.DiscountApprovalRepository(jdbc));

        DepositNoticeRepository depositNoticeRepository = new DepositNoticeRepository(jdbc);
        depositNoticeService = new DepositNoticeService(depositNoticeRepository, tickets, notificationRepository,
            new DepositNoticePdfRenderer(), customers, quotationRepository, th.co.glr.hr.support.DocumentBundles.noDownload(jdbc), new th.co.glr.hr.deposit.RemainingInvoiceRepository(jdbc));

        orderConfirmation = new OrderConfirmationService(
            pricingRequests, tickets, ticketService, quotationRepository, depositNoticeService, notificationRepository);

        commissions = new CommissionRepository(jdbc);
        CommissionAttachmentRepository commissionAttachments = new CommissionAttachmentRepository(jdbc);
        AuditService auditService = mock(AuditService.class);
        NotificationService notificationService = mock(NotificationService.class);
        commissionService = new CommissionService(commissions, commissionAttachments, new CommissionCalculator(),
            new FileStorageService("/tmp/glr-commission-autocreate-test-invoices"), auditService, notificationService,
            tickets, new AttachmentRepository(jdbc), new CeoApproverRepository(jdbc));

        long salesRepId = createEmployee(employees, "พนักงานขาย สิบ", "sales-a2@glr.co.th", "SALES", "แผนกขาย");
        importUserId = createEmployee(employees, "ฝ่ายนำเข้า สิบ", "import-a2@glr.co.th", "PCIM", "ฝ่ายนำเข้า");
        ceoUserId = createEmployee(employees, "ผู้บริหาร สิบ", "ceo-a2@glr.co.th", "MD", "ผู้บริหาร");
        accountUserId = createEmployee(employees, "บัญชี สิบ", "account-a2@glr.co.th", "ACCT", "ฝ่ายบัญชี");
        salesManagerUserId = createEmployee(employees, "ผู้จัดการขาย สิบ", "salesmgr-a2@glr.co.th", "SA", "ฝ่ายขาย");
        salesActor = actor(salesRepId, "sales");
        importActor = actor(importUserId, "import");
        ceoActor = actor(ceoUserId, "ceo");
        accountActor = actor(accountUserId, "account");
        warehouseActor = actor(employees.create(new UpsertEmployeeRequest(
            null, null, "ผู้จัดการคลัง ส่งของ", null, null, null, null, null, null, null,
            "wh-mgr-a2@glr.co.th", null, "WH", "คลังสินค้า", "คลังสินค้า",
            "ผู้จัดการ", null, null, "ACT", new BigDecimal("30000"), null, null, null, null, null, null, null)), "warehouse");
        salesManagerActor = actor(salesManagerUserId, "sales_manager");

        insertFactory(FACTORY);
    }

    private void insertFactory(String name) {
    }

    // Happy chain: account creates → SUBMITTED, owner = deal's rep (not the accountant) → sales_manager edits +
    // reason recomputes → sales_manager approve → MANAGER_APPROVED → ceo approve → APPROVED. Also proves the same
    // upload flips the ticket's invoiceOnFile.

    @Test
    void createFromDeal_happyChain_thenManagerEditsAndBothApprovalsSucceed() {
        long ticketId = driveDealToClosedPaid(new BigDecimal("10"));
        long dealOwnerId = ticketService.get(ticketId, ceoActor).summary().createdById();
        assertThat(dealOwnerId).isNotEqualTo(accountUserId); // sanity: distinct people

        CommissionRecord created = commissionService.createFromDeal(
            ticketId, "INV-A2-" + UUID.randomUUID().toString().substring(0, 8), LocalDate.of(2026, 6, 15),
            null, null, null, null, null, null, null, null, invoiceFile(), accountActor);

        assertThat(created.status()).isEqualTo(CommissionStatus.SUBMITTED);
        // The commission belongs to the deal's OWNER, never to the accountant who created it.
        assertThat(created.salesRepId()).isEqualTo(dealOwnerId);
        assertThat(created.salesRepId()).isNotEqualTo(accountUserId);

        // Same upload also satisfies the ticket's three-party close gate.
        TicketDto afterUpload = ticketService.get(ticketId, ceoActor);
        assertThat(afterUpload.summary().invoiceOnFile()).isTrue();
        assertThat(tickets.hasInvoiceAttachment(ticketId)).isTrue();

        UpdateCommissionDeductionsRequest edit = new UpdateCommissionDeductionsRequest(
            null, new BigDecimal("500.00"), null, null, null, null, null, null, null,
            "ธนาคารหักค่าธรรมเนียมเพิ่มตามใบแจ้งยอด");
        CommissionRecord edited = commissionService.updateDeductions(created.id(), edit, salesManagerActor);
        assertThat(edited.invoiceDetails().bankFees()).isEqualByComparingTo(new BigDecimal("500.00"));
        // Final amount is always the recomputed one, never a directly-set number.
        assertThat(edited.commissionableBase()).isNotEqualByComparingTo(created.commissionableBase());

        CommissionRecord managerApproved = commissionService.approve(created.id(), salesManagerActor);
        assertThat(managerApproved.status()).isEqualTo(CommissionStatus.MANAGER_APPROVED);

        CommissionRecord approved = commissionService.approve(created.id(), ceoActor);
        assertThat(approved.status()).isEqualTo(CommissionStatus.APPROVED);
    }

    // Wrong-way-round AUTHZ (the tests that matter): sales cannot create, and cannot approve.

    /** MUTATION-CHECK RECORD: temporarily changed CommissionService.CREATE_FROM_DEAL_ROLES from Set.of to Set.of —
     * this specific test went red and no other test in the suite flipped. Reverted the change; `git diff` against
     * the pre-mutation tree was empty afterwards. */
    @Test
    void createFromDealAsSales_isForbidden_andCreatesNoCommissionRecord() {
        long ticketId = driveDealToClosedPaid(new BigDecimal("10"));
        int before = countCommissionRecords();

        assertThatThrownBy(() -> commissionService.createFromDeal(
                ticketId, "INV-A2-SALES-" + UUID.randomUUID().toString().substring(0, 8),
                LocalDate.of(2026, 6, 15), null, null, null, null, null, null, null, null,
                invoiceFile(), salesActor))
            .isInstanceOfSatisfying(ApiException.class,
                e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));

        assertThat(countCommissionRecords()).isEqualTo(before);
        assertThat(tickets.hasInvoiceAttachment(ticketId)).isFalse();
    }

    // grossAmount defaulting: omitted → the deal's real payable amount; provided → used as given. Two separate
    // deals — createFromDeal only allows one live commission per deal.

    /**
     * QA-02 (owner ruling 2026-10-28; supersedes the 2026-09-30 pre-VAT default): the commission workbooks take
     * the amount received INCLUDING VAT and CommissionCalculator.calculateInvoice divides by 1.07, so the
     * default gross is the VAT-inclusive payable, strictly MORE than the ex-VAT quotation total.
     */
    @Test
    void createFromDeal_omittedGrossAmount_isVatInclusive_equalToPayable() {
        long ticketId = driveDealToClosedPaid(new BigDecimal("10"));
        BigDecimal exVat = tickets.payableAmountExVat(ticketId);
        BigDecimal inclVat = tickets.payableAmount(ticketId);

        CommissionRecord created = commissionService.createFromDeal(
            ticketId, "INV-VAT-PIN-" + UUID.randomUUID().toString().substring(0, 8),
            LocalDate.of(2026, 6, 15), null, null, null, null, null, null, null, null,
            invoiceFile(), accountActor);

        assertThat(inclVat).isGreaterThan(exVat);
        assertThat(created.invoiceDetails().grossAmount()).isEqualByComparingTo(inclVat);
        assertThat(created.invoiceDetails().grossAmount()).isNotEqualByComparingTo(exVat);
        assertThat(created.dealAmountMismatch()).isFalse();
    }

    // Owner rule 2026-12-30: an English quotation carries no VAT, so nothing is stripped from what was received --
    // on the stored line, the month's tier base, a manager's edit and the clawback.
    @Test
    void englishJobsCommissionBaseIsTheAmountReceived_throughSummaryEditAndClawback() {
        long ticketId = driveDealToClosedPaid(new BigDecimal("10"));
        jdbc.update("UPDATE sales.quotation SET document_language = 'EN' WHERE ticket_id = :t", Map.of("t", ticketId));

        CommissionRecord created = commissionService.createFromDeal(
            ticketId, "INV-EN-" + UUID.randomUUID().toString().substring(0, 8), LocalDate.of(2026, 6, 15),
            new BigDecimal("1000000.00"), null, null, null, null, null, null, null, invoiceFile(), accountActor);
        assertThat(created.commissionableBase()).isEqualByComparingTo("1000000.00");
        assertThat(monthlyBase(created)).isEqualByComparingTo("1000000.00");

        CommissionRecord edited = commissionService.updateDeductions(created.id(), new UpdateCommissionDeductionsRequest(
            null, new BigDecimal("500.00"), null, null, null, null, null, null, null, "bank fee"), salesManagerActor);
        assertThat(edited.commissionableBase()).isEqualByComparingTo("999500.00");

        commissionService.approve(created.id(), salesManagerActor);
        commissionService.approve(created.id(), ceoActor);
        CommissionRecord clawback = commissionService.createClawback(
            created.id(), new CreateClawbackRequest("returned"), ceoActor);
        assertThat(clawback.commissionableBase()).isEqualByComparingTo("-999500.00");
        // the clawback lands in the current month and takes the same base back out
        assertThat(commissions.sumActiveWeightedActualReceived(clawback.salesRepId(), clawback.payrollMonth()))
            .isEqualByComparingTo(new BigDecimal("-999500.00").multiply(new BigDecimal("1.07")));
    }

    // A Thai line that happens to hold base = received (imported or seeded data) keeps its figures: only a job quoted
    // in English is read as carrying no VAT.
    @Test
    void aThaiJobsLineWithEqualFigures_stillHasVatStrippedFromTheMonthsBase() {
        long ticketId = driveDealToClosedPaid(new BigDecimal("10"));
        CommissionRecord created = commissionService.createFromDeal(
            ticketId, "INV-TH-" + UUID.randomUUID().toString().substring(0, 8), LocalDate.of(2026, 6, 15),
            new BigDecimal("1070000.00"), null, null, null, null, null, null, null, invoiceFile(), accountActor);
        assertThat(created.commissionableBase()).isEqualByComparingTo("1000000.00");
        jdbc.update("UPDATE sales.commission_record SET commissionable_base = actual_received WHERE commission_id = :id",
            Map.of("id", created.id()));

        assertThat(monthlyBase(created)).isEqualByComparingTo("1000000.00");
        assertThat(commissions.sumActiveWeightedActualReceived(created.salesRepId(), created.payrollMonth()))
            .isEqualByComparingTo("1070000.00");

        // somebody quoting the job in English afterwards does not restate the saved line
        for (String status : List.of("DRAFT", "ISSUED")) {
            jdbc.update("""
                INSERT INTO sales.quotation
                    (ticket_id, number, issued_by, issued_at, origin, doc_status, quotation_version, document_language)
                SELECT ticket_id, 'QT-EN-LATE-' || :s, issued_by, now(), 'DEAL_DIRECT', :s, :v, 'EN'
                  FROM sales.quotation WHERE ticket_id = :t LIMIT 1""",
                Map.of("t", ticketId, "s", status, "v", "DRAFT".equals(status) ? 98 : 99));
        }
        assertThat(monthlyBase(created)).isEqualByComparingTo("1000000.00");
        assertThat(commissions.sumActiveWeightedActualReceived(created.salesRepId(), created.payrollMonth()))
            .isEqualByComparingTo("1070000.00");
    }

    private BigDecimal monthlyBase(CommissionRecord record) {
        return commissionService.monthlySummary(record.salesRepId(), record.payrollMonth(), ceoActor)
            .commissionableBase();
    }

    // Fixture helpers (same pattern as CommissionDealLinkageIntegrationTest).

    private MultipartFile invoiceFile() {
        return new MockMultipartFile("invoiceAttachment", "invoice.pdf", "application/pdf", "pdf".getBytes());
    }

    private int countCommissionRecords() {
        Integer count = jdbc.queryForObject(
            "SELECT COUNT(*) FROM sales.commission_record", Map.of(), Integer.class);
        return count == null ? 0 : count;
    }

    /** Drives a brand-new deal all the way to {@link DealStage#CLOSED_PAID}. */
    private long driveDealToClosedPaid(BigDecimal quantity) {
        long ticketId = driveDealThroughDeliveryOnly(quantity);
        ticketService.confirmFinalPayment(ticketId, accountActor);
        return ticketId;
    }

    /** Same as #driveDealToClosedPaid but stops right after delivery — DELIVERED, not yet CLOSED_PAID. Used by the
     * "gate rejects a not-yet-closed deal" test. */
    private long driveDealThroughDeliveryOnly(BigDecimal quantity) {
        long catalogProductId = insertCatalogProduct(FACTORY, "IT",
            "TEST-COMM-A2-" + UUID.randomUUID().toString().substring(0, 8), new BigDecimal("100.00"), "THB", "per_piece");

        CustomerRepository customersRepo = new CustomerRepository(jdbc);
        ProjectRepository projectsRepo = new ProjectRepository(jdbc);
        CustomerDto customer = customersRepo.create(
            "บริษัท Commission A2 " + UUID.randomUUID() + " จำกัด", "0100000000010", "123 ถนนทดสอบ", "สำนักงานใหญ่", "02-000-0010");
        ProjectDto project = projectsRepo.create(customer.id(), "โครงการ Commission A2");
        TicketDto created = ticketService.create(
            new CreateTicketRequest("ดีล Commission A2", "NORMAL", customer.name(), customer.id(), project.id(), null,
                null, null, List.of(ticketItem("SCG", "Tile Commission A2", FACTORY))),
            salesActor);
        long ticketId = created.summary().id();
        long ticketItemId = created.items().get(0).id();

        // V185 (direct-deal-form parity): color/texture/thicknessMm/sqmPerPiece/piecesPerBox/a quantity are now required
        // on every item PricingRequestService#createDraft persists — requestedQty/requestedUnit/requestedUnitBasis are
        // derived instead, so this fixture supplies the tile fields directly.
        PricingRequestRequests.PricingRequestItemRequest item = new PricingRequestRequests.PricingRequestItemRequest(
            ticketItemId, catalogProductId, null, "SCG", "Tile Commission A2", "SCG Tile Commission A2",
            "White", "Matte", "60x60", FACTORY, null, null, null, null,
            QuantityType.CONFIRMED, null, null, null,
            null, new BigDecimal("10"), new BigDecimal("0.36"), WastageCalculator.QUANTITY_MODE_PIECES,
            null, quantity.intValueExact(), WastageCalculator.WASTAGE_MODE_NONE, null, 4, null,
            false, "ไทย-สต็อก", 3, 7, null, null, null);
        PricingRequestRequests.CreatePricingRequestRequest request = new PricingRequestRequests.CreatePricingRequestRequest(
            PricingRequestRecipient.DESIGNER, null, "Designer Co.", LocalDate.now().plusDays(14),
            new BigDecimal("5000.00"), "THB", "slice a2 closeout walk", UUID.randomUUID().toString(), List.of(item));
        long pricingRequestId = pricingRequestService.createDraft(ticketId, request, salesActor).summary().id();

        driveDraftPricingRequestToQuotationAccepted(pricingRequestId, FACTORY, quantity);

        OrderConfirmationResultDto confirmed = orderConfirmation.confirmOrder(pricingRequestId,
            new ConfirmOrderRequest(UUID.randomUUID().toString()), salesActor);
        assertThat(confirmed).isNotNull();

        DepositNoticeDto draftNotice = orderConfirmation.createDepositNoticeFromQuotation(pricingRequestId,
            new CreateDepositNoticeFromQuotationRequest(null), salesActor);
        DepositNoticeDto issuedNotice = depositNoticeService.issue(draftNotice.id(), salesActor);
        assertThat(issuedNotice.status()).isEqualTo("ISSUED");
        ticketService.confirmDepositPaid(ticketId, accountActor);

        // S18 owner decision 2026-09-28: import no longer declares stock coverage. This is setup for a commission
        // test, so the CEO (allowed on any deal) stands in for the declarer.
        ticketService.reserveStock(ticketId,
            new StockReservationRequest(List.of(
                new StockReservationRequest.Line(ticketItemId, quantity, "จองครบจากสต็อก"))),
            ceoActor);
        // V184: completeDelivery's gate (canWriteDelivery) transferred from {import,ceo,owning-rep} to {ceo,
        // owning-rep} only -- import no longer completes delivery. salesActor (the deal owner) is used here instead of
        // importActor; this fixture is not testing delivery authz.
        DeliveryRoundFixture.ensureInvoicedRound(jdbc, ticketId);
        TicketDto delivered = ticketService.completeDelivery(
            ticketId, new CompleteDeliveryRequest("ส่งครบ", "คุณลูกค้า"), warehouseActor);
        assertThat(delivered.summary().fulfillmentStatus()).isEqualTo(FulfilmentStatus.FULLY_DELIVERED);
        assertThat(delivered.summary().salesStage()).isEqualTo(DealStage.DELIVERED);
        assertThat(delivered.summary().salesStage()).isNotEqualTo(DealStage.CLOSED_PAID);

        return ticketId;
    }

    private void driveDraftPricingRequestToQuotationAccepted(long pricingRequestId, String factory, BigDecimal quantity) {
        pricingRequestService.submit(pricingRequestId, salesActor);
        pricingRequestService.pickup(pricingRequestId, importActor);

        List<FactoryQuoteDto> drafts = factoryQuoteService.generateDrafts(pricingRequestId, importActor);
        FactoryQuoteDto draft = drafts.get(0);
        long pricingRequestItemId = draft.items().get(0).pricingRequestItemId();
        String email = factory.toLowerCase().replace(" ", "-") + "@example.com";
        factoryQuoteService.markContacted(draft.id(),
            new MarkFactoryContactedRequest(java.time.LocalDate.now(java.time.ZoneId.of("Asia/Bangkok")), null), importActor);
        drainDispatches();
        ReceiveFactoryQuoteRequest response = new ReceiveFactoryQuoteRequest(
            "REF-" + UUID.randomUUID(), "THB", "30 days", "45 days", "revision", "note",
            List.of(new ReceiveFactoryQuoteItemRequest(
                pricingRequestItemId, null, null, quantity, "piece", UnitBasis.PER_PIECE,
                new BigDecimal("100.00"), "THB", null, new BigDecimal("1.00"), null, null,
                "45 days", null, null)),
            UUID.randomUUID().toString());
        FactoryQuoteDto responded = factoryQuoteService.receive(draft.id(), response, importActor);
        factoryQuoteService.markReadyForCosting(responded.id(), importActor);
        // V141 ("CEO owns costing"): markReadyForCosting auto-advances the request straight to READY_FOR_CEO_REVIEW
        // the moment the (only, here) factory quote is ready — Import no longer creates/recalculates/submits a costing
        // of its own; the CEO's startReview below computes it.

        PricingDecisionDto decision = decisionService.startReview(pricingRequestId,
            new StartPricingDecisionRequest(new BigDecimal("0.20"), "THB", null, UUID.randomUUID().toString()), ceoActor);
        List<UpdatePricingDecisionItemRequest> updates = decision.items().stream()
            .map(decisionItem -> new UpdatePricingDecisionItemRequest(decisionItem.id(), null, new BigDecimal("1.00"), null, null, false))
            .toList();
        decisionService.update(decision.id(), new UpdatePricingDecisionRequest(null, updates), ceoActor);
        decisionService.approve(decision.id(),
            new ApprovePricingDecisionRequest("อนุมัติ", UUID.randomUUID().toString()), ceoActor);

        CustomerQuotationDto draftQuotation = quotationService.create(pricingRequestId,
            new CreateCustomerQuotationRequest(null, null, null, LocalDate.now().plusDays(30), null,
                UUID.randomUUID().toString()), salesActor);
        CustomerQuotationDto issued = quotationService.issue(
            draftQuotation.id(), new IssueCustomerQuotationRequest(UUID.randomUUID().toString()), salesActor);
        quotationService.recordOutcome(issued.id(),
            new RecordQuotationOutcomeRequest(QuotationStatus.ACCEPTED, "ลูกค้าโอเค", UUID.randomUUID().toString()), salesActor);
    }

    private void drainDispatches() {
    }

    private TicketItemRequest ticketItem(String brand, String model, String factory) {
        return new TicketItemRequest(brand, model, "White", "Matte", "60x60", factory,
            new BigDecimal("1"), null, "PIECE", null, null, null, null, "THB");
    }

    private long createEmployee(EmployeeRepository employees, String nameTh, String email,
                                String divisionSourceCode, String divisionNameTh) {
        return employees.create(new UpsertEmployeeRequest(
            null, null, nameTh, null, null, null, null, null, null, null,
            email, null, divisionSourceCode, divisionNameTh, divisionNameTh,
            null, null, null, "ACT", new BigDecimal("30000"), null, null, null, null, null, null, null));
    }

    private UserPrincipal actor(long employeeId, String role) {
        return new UserPrincipal(employeeId, employeeId + "@glr.co.th", "Actor " + employeeId, role, employeeId,
            true, LocalDate.now(), false, null, false);
    }
}
