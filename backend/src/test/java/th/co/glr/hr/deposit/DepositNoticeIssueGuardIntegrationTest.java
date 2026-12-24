package th.co.glr.hr.deposit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import th.co.glr.hr.attachment.FileStorageService;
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
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.notification.SalesNotificationMailer;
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
import th.co.glr.hr.ticket.CreateTicketRequest;
import th.co.glr.hr.ticket.QuotationRenderer;
import th.co.glr.hr.ticket.QuotationStatus;
import th.co.glr.hr.ticket.TicketDto;
import th.co.glr.hr.ticket.TicketItemRequest;
import th.co.glr.hr.ticket.TicketRepository;
import th.co.glr.hr.ticket.TicketService;
import th.co.glr.hr.pricingcosting.LandedCostCalculator;

/** Change 1 (guard hardening plan): DepositNoticeRepository.issue must refuse a concurrent/duplicate issue
 * against a row that is no longer DRAFT, rather than silently re-minting doc_number in place. */
class DepositNoticeIssueGuardIntegrationTest extends AbstractPostgresIntegrationTest {
    private TicketRepository tickets;
    private PricingRequestRepository pricingRequests;
    private PricingRequestService pricingRequestService;
    private FactoryQuoteService factoryQuoteService;
    private PricingCostingService costingService;
    private PricingDecisionService decisionService;
    private CustomerQuotationService quotationService;
    private TicketService ticketService;
    private DepositNoticeService depositNoticeService;
    private DepositNoticeRepository depositNoticeRepository;
    private OrderConfirmationService orderConfirmation;

    private long salesRepId;
    private UserPrincipal salesActor;
    private UserPrincipal importActor;
    private UserPrincipal ceoActor;

    private static final String FACTORY = "Factory Guard A";

    @BeforeEach
    void wireStepsServicesAndCreateFactory() {
        tickets = new TicketRepository(jdbc);
        pricingRequests = new PricingRequestRepository(jdbc);
        NotificationRepository notifications = new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP);
        CustomerRepository customers = new CustomerRepository(jdbc);
        ProjectRepository projects = new ProjectRepository(jdbc);
        EmployeeRepository employees = new EmployeeRepository(
            jdbc, new EmployeeReferenceRepository(jdbc), new EmployeeCodeGenerator(jdbc));
        ObjectMapper objectMapper = new ObjectMapper();

        FileStorageService fileStorage = new FileStorageService("/tmp/glr-deposit-issue-guard-test-uploads");
        pricingRequestService = new PricingRequestService(
            pricingRequests, tickets, notifications, objectMapper, new ContactRepository(jdbc), fileStorage, factoryQuoteCarryForward());

        FactoryQuoteRepository factoryQuotes = new FactoryQuoteRepository(jdbc);
        // Costing moved from Import to CEO: the landed-cost calculation is now a shared LandedCostCalculator that
        // FactoryQuoteService and PricingDecisionService both take, and PricingCostingService no longer owns the
        // repositories it used to compute from.
        PricingCostingRepository costingRepository = new PricingCostingRepository(jdbc);
        FxRateRepository fxRates = new FxRateRepository(jdbc);
        PricingFormulaEngine formulaEngine = new PricingFormulaEngine(new PricingFormulaConfigRepository(jdbc));
        LandedCostCalculator landedCostCalculator = new LandedCostCalculator(factoryQuotes,
            pricingRequests, fxRates, new FactoryConfigRepository(jdbc),
            new CatalogRepository(jdbc), formulaEngine);

        factoryQuoteService = new FactoryQuoteService(factoryQuotes, pricingRequests, tickets,
            new FactoryConfigRepository(jdbc), notifications, fileStorage, landedCostCalculator);

        costingService = new PricingCostingService(costingRepository, pricingRequests, tickets);

        PricingDecisionRepository decisionRepository = new PricingDecisionRepository(jdbc);
        decisionService = new PricingDecisionService(decisionRepository, pricingRequests, costingRepository,
            tickets, fxRates, notifications, landedCostCalculator, formulaEngine);

        ticketService = new TicketService(tickets, notifications,
            objectMapper, customers, new QuotationRenderer(), pricingRequestService, new th.co.glr.hr.auth.EmployeeAuthRepository(jdbc), new th.co.glr.hr.customer.ContactRepository(jdbc), new th.co.glr.hr.customer.ProjectRepository(jdbc),
            new th.co.glr.hr.dealquotation.DealQuotationRepository(jdbc, new th.co.glr.hr.catalog.CatalogRepository(jdbc)));

        CustomerQuotationRepository quotationRepository = new CustomerQuotationRepository(jdbc);
        quotationService = new CustomerQuotationService(quotationRepository, pricingRequests, decisionRepository,
            tickets, ticketService, customers, new QuotationRenderer(), notifications, new th.co.glr.hr.customerquotation.DiscountApprovalRepository(jdbc));

        depositNoticeRepository = new DepositNoticeRepository(jdbc);
        depositNoticeService = new DepositNoticeService(depositNoticeRepository, tickets, notifications,
            new DepositNoticePdfRenderer(), customers, quotationRepository, th.co.glr.hr.support.DocumentBundles.noDownload(jdbc), new th.co.glr.hr.deposit.RemainingInvoiceRepository(jdbc));

        orderConfirmation = new OrderConfirmationService(
            pricingRequests, tickets, ticketService, quotationRepository, depositNoticeService, notifications);

        salesRepId = createEmployee(employees, "พนักงานขาย การ์ด", "sales-guard1@glr.co.th", "SALES", "แผนกขาย");
        long importUserId = createEmployee(employees, "ฝ่ายนำเข้า การ์ด", "import-guard1@glr.co.th", "PCIM", "ฝ่ายนำเข้า");
        long ceoUserId = createEmployee(employees, "ผู้บริหาร การ์ด", "ceo-guard1@glr.co.th", "MD", "ผู้บริหาร");
        salesActor = actor(salesRepId, "sales");
        importActor = actor(importUserId, "import");
        ceoActor = actor(ceoUserId, "ceo");
    }

    // Owner ruling 2026-10-23: sales may change the deposit % on a DRAFT; the amount follows.
    @Test
    void update_onADraft_changesThePercentAndTheAmountFollows() {
        IssuedNoticeFixture fixture = buildTicketWithIssuedDepositNotice();
        long draftId = depositNoticeRepository.createDraft(
            fixture.ticketId(), secondDraftHeader(), secondDraftItems(), "Test Preparer"); // 0.50 of 100.00

        DepositNoticeDto updated = depositNoticeService.update(draftId, new DepositNoticeDraftRequest(
            "ACME", "0100000000000", "Bangkok", "Showroom", "REF-2",
            new BigDecimal("0.40"), List.of(), secondDraftItems()), salesActor);

        // secondDraftItems: the subtotal is the sum of the per-line rounded amounts (50.00 + 25.03 = 75.03); net x qty
        // rounded once (75.02), unit x qty (90.00) and the nets alone (43.34) all differ.
        assertThat(updated.depositPercent()).isEqualByComparingTo("0.40");
        assertThat(updated.subtotal()).isEqualByComparingTo("75.03");
        assertThat(updated.depositAmount()).isEqualByComparingTo("30.01");
        assertThat(updated.vatAmount()).isEqualByComparingTo("2.10");
        assertThat(updated.totalPayable()).isEqualByComparingTo("32.11");
        assertThat(depositNoticeService.preview(draftId, salesActor))
            .contains("ขอรับเงินมัดจำ (40%)")
            .contains("30.01 บาท");

        // A request without items (null, or an empty list) keeps the stored lines; the amount is
        // recomputed from them at the new percent.
        DepositNoticeDto nullItems = depositNoticeService.update(draftId, new DepositNoticeDraftRequest(
            "ACME", "0100000000000", "Bangkok", "Showroom", "REF-2",
            new BigDecimal("0.30"), List.of(), null), salesActor);
        assertThat(nullItems.items()).isEqualTo(updated.items());
        assertThat(nullItems.subtotal()).isEqualByComparingTo("75.03");
        // 30% of the VAT-inclusive 80.28 is 24.08: 22.50 + 1.58 VAT (not 22.51 + 1.58 = 24.09)
        assertThat(nullItems.depositAmount()).isEqualByComparingTo("22.50");
        assertThat(nullItems.totalPayable()).isEqualByComparingTo("24.08");

        DepositNoticeDto emptyItems = depositNoticeService.update(draftId, new DepositNoticeDraftRequest(
            "ACME", "0100000000000", "Bangkok", "Showroom", "REF-2",
            new BigDecimal("0.20"), List.of(), List.of()), salesActor);
        assertThat(emptyItems.items()).isEqualTo(updated.items());
        assertThat(emptyItems.subtotal()).isEqualByComparingTo("75.03");
        assertThat(emptyItems.depositAmount()).isEqualByComparingTo("15.01");

        // request #153: a notice with no stored choice stays "never chosen" through a save that carries none; a chosen
        // branch, "print none" (blank) and a later save without a choice are each kept as stored
        assertThat(emptyItems.printedBranch()).isNull();
        DepositNoticeDto chosen = depositNoticeService.update(draftId, printedBranch(" สาขา 00001 "), salesActor);
        assertThat(chosen.printedBranch()).isEqualTo("สาขา 00001");
        assertThat(chosen.customerBranch()).isEqualTo("สาขา 00001");
        assertThat(chosen.customerAddress()).isEqualTo("Bangkok");
        assertThat(depositNoticeService.update(draftId, printedBranch(""), salesActor).customerBranch()).isNull();
        DepositNoticeDto kept = depositNoticeService.update(draftId, printedBranch(null), salesActor);
        assertThat(kept.printedBranch()).isEmpty();
        assertThat(kept.customerAddress()).isEqualTo("Bangkok");
    }

    // The deal page's confirm dialog showed amounts read at T0; the draft was saved since. Issuing
    // with the old stamp is refused (nothing numbered); with the current one it issues. Repository
    // level: the service's one-per-deal guard would answer first on this fixture's ticket.
    @Test
    void issue_withAStaleUpdatedAt_isRefused409_andNothingIsIssued() {
        IssuedNoticeFixture fixture = buildTicketWithIssuedDepositNotice();
        long draftId = depositNoticeRepository.createDraft(fixture.ticketId(), secondDraftHeader(), secondDraftItems(), "Test Preparer");
        OffsetDateTime loaded = depositNoticeRepository.findById(draftId).orElseThrow().updatedAt();
        DepositNoticeDto saved = depositNoticeService.update(draftId, stampedRequest("0.40", secondDraftItems(), loaded), salesActor);

        assertThatThrownBy(() -> depositNoticeRepository.issue(draftId, salesRepId, "x", loaded))
            .isInstanceOfSatisfying(ApiException.class, e -> {
                assertThat(e.getStatus()).isEqualTo(HttpStatus.CONFLICT);
                assertThat(e.getMessage()).isEqualTo("ใบแจ้งรับมัดจำนี้ถูกแก้ไขโดยผู้ใช้อื่น กรุณาโหลดข้อมูลใหม่แล้วลองอีกครั้ง");
            });
        DepositNoticeDto reread = depositNoticeRepository.findById(draftId).orElseThrow();
        assertThat(reread.status()).isEqualTo("DRAFT");
        assertThat(reread.docNumber()).isNull();

        assertThat(depositNoticeRepository.issue(draftId, salesRepId, "x", saved.updatedAt())).isPresent();
    }

    @Test
    void update_onAnIssuedNotice_keepsTheSameValidation_andPermissions_rowAndAuditUntouched() {
        IssuedNoticeFixture fixture = buildTicketWithIssuedDepositNotice();
        DepositNoticeDto before = depositNoticeRepository.findById(fixture.docId()).orElseThrow();

        for (String bad : List.of("0", "0.405")) { // not > 0 / not a whole percent: same 400s as on a draft
            assertThatThrownBy(() -> depositNoticeService.update(fixture.docId(), new DepositNoticeDraftRequest(
                    "ACME", "0100000000000", "Bangkok", "Showroom", "REF-2",
                    new BigDecimal(bad), List.of(), secondDraftItems()), salesActor))
                .isInstanceOfSatisfying(ApiException.class,
                    e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST));
        }
        for (UserPrincipal intruder : List.of(importActor, ceoActor)) { // outside the sales roles: 403
            assertThatThrownBy(() -> depositNoticeService.update(fixture.docId(), draftHeader(new BigDecimal("0.40")), intruder))
                .isInstanceOfSatisfying(ApiException.class,
                    e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        }

        DepositNoticeDto reread = depositNoticeRepository.findById(fixture.docId()).orElseThrow();
        assertThat(reread.status()).isEqualTo("ISSUED");
        assertThat(reread.depositPercent()).isEqualByComparingTo(before.depositPercent());
        assertThat(reread.items()).isEqualTo(before.items());
        assertThat(editedEvents(fixture.ticketId())).isEmpty();
    }

    /** #77: an ISSUED notice from the wrong quotation is cancelled only while no money is recorded; the number stays,
     * the deal steps back so a fresh notice can be made, and a cancelled notice is read-only. */
    @Test
    void cancel_isRefusedOnceMoneyIsRecorded_andOtherwiseFreesTheDealForANewNotice() {
        IssuedNoticeFixture fixture = buildTicketWithIssuedDepositNotice();
        long id = fixture.docId();
        assertThatThrownBy(() -> depositNoticeService.cancel(id, "ออกจากใบเสนอราคาผิดใบ", importActor))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        assertThatThrownBy(() -> depositNoticeService.cancel(id, "สั้น", salesActor))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST));

        jdbc.update("INSERT INTO sales.payment_receipt (ticket_id, kind, amount, recorded_by, received_at)"
            + " VALUES (:t, 'DEPOSIT', 100, :by, now())", Map.of("t", fixture.ticketId(), "by", salesRepId));
        assertThatThrownBy(() -> depositNoticeService.cancel(id, "ออกจากใบเสนอราคาผิดใบ", salesActor))
            .isInstanceOfSatisfying(ApiException.class, e -> {
                assertThat(e.getStatus()).isEqualTo(HttpStatus.CONFLICT);
                assertThat(e.getMessage()).contains("มีการบันทึกรับชำระเงินแล้ว");
            });
        assertThat(depositNoticeRepository.findById(id).orElseThrow().status()).isEqualTo("ISSUED");

        jdbc.update("DELETE FROM sales.payment_receipt WHERE ticket_id = :t", Map.of("t", fixture.ticketId()));
        DepositNoticeDto cancelled = depositNoticeService.cancel(id, "  ออกจากใบเสนอราคาผิดใบ  ", ceoActor);
        assertThat(cancelled.status()).isEqualTo("CANCELLED");
        assertThat(cancelled.docNumber()).isEqualTo(fixture.docNumber());
        assertThat(cancelled.cancelReason()).isEqualTo("ออกจากใบเสนอราคาผิดใบ");
        assertThat(cancelled.cancelledByName()).isNotBlank();
        assertThat(jdbc.queryForObject("SELECT payment_status FROM sales.ticket WHERE ticket_id = :t",
            Map.of("t", fixture.ticketId()), String.class)).isEqualTo("CUSTOMER_CONFIRMED");

        assertThatThrownBy(() -> depositNoticeService.cancel(id, "ออกจากใบเสนอราคาผิดใบ", salesActor))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.CONFLICT));
        assertThatThrownBy(() -> depositNoticeService.update(id, draftHeader(new BigDecimal("0.40")), salesActor))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.CONFLICT));
        // the one-live-notice rule ignores it: a new draft can be made
        DepositNoticeDto fresh = orderConfirmation.createDepositNoticeFromQuotation(fixture.pricingRequestId(),
            new CreateDepositNoticeFromQuotationRequest(null), salesActor);
        assertThat(fresh.status()).isEqualTo("DRAFT");
        assertThat(fresh.version()).isGreaterThan(cancelled.version());
    }

    private static final String SUPERSEDED_MESSAGE = "เอกสารนี้ถูกแทนที่ด้วยฉบับใหม่แล้ว แก้ไขไม่ได้";

    /** SUPERSEDED stays read-only: 409 with its own message from the service, and from the repository for a save that
     * raced past it. */
    @Test
    void update_onASupersededNotice_isStillRefusedWith409_rowUnchanged() {
        IssuedNoticeFixture fixture = buildTicketWithIssuedDepositNotice();
        jdbc.update("UPDATE sales.deposit_notice SET status = 'SUPERSEDED' WHERE deposit_notice_id = :id",
            Map.of("id", fixture.docId()));
        DepositNoticeDto before = depositNoticeRepository.findById(fixture.docId()).orElseThrow();

        assertThatThrownBy(() -> depositNoticeService.update(fixture.docId(), new DepositNoticeDraftRequest(
                "ACME", "0100000000000", "Bangkok", "Showroom", "REF-2",
                new BigDecimal("0.40"), List.of(), secondDraftItems()), salesActor))
            .isInstanceOfSatisfying(ApiException.class, e -> {
                assertThat(e.getStatus()).isEqualTo(HttpStatus.CONFLICT);
                assertThat(e.getMessage()).isEqualTo(SUPERSEDED_MESSAGE);
            });
        assertThatThrownBy(() -> depositNoticeRepository.update(fixture.docId(), new DepositNoticeDraftRequest(
                "ACME", "0100000000000", "Bangkok", "Showroom", "REF-2",
                new BigDecimal("0.40"), List.of(), secondDraftItems()), before.items(), "ISSUED"))
            .isInstanceOfSatisfying(ApiException.class, e -> {
                assertThat(e.getStatus()).isEqualTo(HttpStatus.CONFLICT);
                assertThat(e.getMessage()).isEqualTo(SUPERSEDED_MESSAGE);
            });

        DepositNoticeDto reread = depositNoticeRepository.findById(fixture.docId()).orElseThrow();
        assertThat(reread.status()).isEqualTo("SUPERSEDED");
        assertThat(reread.depositPercent()).isEqualByComparingTo(before.depositPercent());
        assertThat(reread.items()).isEqualTo(before.items());
        assertThat(editedEvents(fixture.ticketId())).isEmpty();
    }

    /** A save that read the notice as DRAFT must not land on a row that was issued meanwhile (it would edit an issued
     * document with no audit): the repository update is told the status the service read and refuses (409) on any other. */

    private List<Map<String, Object>> editedEvents(long ticketId) {
        return jdbc.queryForList(
            "SELECT actor_id, message FROM sales.ticket_event WHERE ticket_id = :t AND kind = 'EDITED'",
            Map.of("t", ticketId));
    }

    // Fixture helpers — mirrors InventoryDeliveryFulfilmentIntegrationTest's approach for driving a deal to an
    // issued deposit notice through the real Steps 1-6 services.

    private record IssuedNoticeFixture(long ticketId, long pricingRequestId, long docId, String docNumber) {}

    private static DepositNoticeDraftRequest printedBranch(String branch) {
        return new DepositNoticeDraftRequest("ACME", "0100000000000", "Bangkok", "Showroom", "REF-2", null, null, null,
            null, null, null, null, null, branch);
    }

    private DepositNoticeDraftRequest secondDraftHeader() {
        return draftHeader(new BigDecimal("0.50"));
    }

    private DepositNoticeDraftRequest draftHeader(BigDecimal depositPercent) {
        return new DepositNoticeDraftRequest(
            "ACME", "0100000000000", "Bangkok", "Showroom", "REF-2",
            depositPercent, List.of(), null);
    }

    private DepositNoticeDraftRequest stampedRequest(String depositPercent, List<DepositNoticeItemRequest> items,
                                                     OffsetDateTime expectedUpdatedAt) {
        return new DepositNoticeDraftRequest("ACME", "0100000000000", "Bangkok", "Showroom", "REF-2",
            new BigDecimal(depositPercent), List.of(), items, expectedUpdatedAt);
    }

    // Fractional qty, net below unit: the subtotal is the sum of the per-line rounded amounts (50.00 + 25.03 = 75.03);
    // net x qty rounded once (49.995 + 25.025 = 75.02), unit x qty (90.00) and the nets alone (43.34) all differ.
    private List<DepositNoticeItemRequest> secondDraftItems() {
        return List.of(
            new DepositNoticeItemRequest(1, "Second draft item A", new BigDecimal("1.5"), "แผ่น",
                new BigDecimal("40.00"), "ส่วนลด 6.67 ต่อหน่วย", new BigDecimal("33.33"), null),
            new DepositNoticeItemRequest(2, "Second draft item B", new BigDecimal("2.5"), "แผ่น",
                new BigDecimal("12.00"), "ส่วนลด 1.99 ต่อหน่วย", new BigDecimal("10.01"), null));
    }

    private IssuedNoticeFixture buildTicketWithIssuedDepositNotice() {
        long catalogProductId = insertCatalogProduct(FACTORY, "IT",
            "TEST-GUARD1-" + UUID.randomUUID().toString().substring(0, 8), new BigDecimal("100.00"), "THB", "per_piece");

        CustomerRepository customersRepo = new CustomerRepository(jdbc);
        ProjectRepository projectsRepo = new ProjectRepository(jdbc);
        CustomerDto customer = customersRepo.create(
            "บริษัท Guard1 " + UUID.randomUUID() + " จำกัด", "0100000000019", "123 ถนนทดสอบ", "สำนักงานใหญ่", "02-000-0019");
        ProjectDto project = projectsRepo.create(customer.id(), "โครงการ Guard1");
        TicketDto created = ticketService.create(
            new CreateTicketRequest("ดีล Guard1", "NORMAL", customer.name(), customer.id(), project.id(), null,
                null, null, List.of(ticketItem("SCG", "Tile Guard1", FACTORY))),
            salesActor);
        long ticketId = created.summary().id();
        long ticketItemId = created.items().get(0).id();

        BigDecimal quantity = new BigDecimal("10");
        // V185 (direct-deal-form parity): color/texture/thicknessMm/sqmPerPiece/piecesPerBox/a quantity are now
        // required on every item PricingRequestService#createDraft persists —
        // requestedQty/requestedUnit/requestedUnitBasis are derived instead.
        PricingRequestRequests.PricingRequestItemRequest item = new PricingRequestRequests.PricingRequestItemRequest(
            ticketItemId, catalogProductId, null, "SCG", "Tile Guard1", "SCG Tile Guard1",
            "White", "Matte", "60x60", FACTORY, null, null, null, null,
            QuantityType.CONFIRMED, null, null, null,
            null, new BigDecimal("10"), new BigDecimal("0.36"), WastageCalculator.QUANTITY_MODE_PIECES,
            null, quantity.intValueExact(), WastageCalculator.WASTAGE_MODE_NONE, null, 4, null,
            false, "ไทย-สต็อก", 3, 7, null, null, null);
        PricingRequestRequests.CreatePricingRequestRequest request = new PricingRequestRequests.CreatePricingRequestRequest(
            PricingRequestRecipient.DESIGNER, null, "Designer Co.", LocalDate.now().plusDays(14),
            new BigDecimal("5000.00"), "THB", "deposit-notice guard walk", UUID.randomUUID().toString(), List.of(item));
        long pricingRequestId = pricingRequestService.createDraft(ticketId, request, salesActor).summary().id();

        driveDraftPricingRequestToQuotationAccepted(pricingRequestId, quantity);

        orderConfirmation.confirmOrder(pricingRequestId,
            new ConfirmOrderRequest(UUID.randomUUID().toString()), salesActor);
        DepositNoticeDto draft = orderConfirmation.createDepositNoticeFromQuotation(pricingRequestId,
            new CreateDepositNoticeFromQuotationRequest(null), salesActor);
        DepositNoticeDto issued = depositNoticeService.issue(draft.id(), salesActor);

        return new IssuedNoticeFixture(ticketId, pricingRequestId, issued.id(), issued.docNumber());
    }

    private void driveDraftPricingRequestToQuotationAccepted(long pricingRequestId, BigDecimal quantity) {
        pricingRequestService.submit(pricingRequestId, salesActor);
        pricingRequestService.pickup(pricingRequestId, importActor);

        List<FactoryQuoteDto> drafts = factoryQuoteService.generateDrafts(pricingRequestId, importActor);
        FactoryQuoteDto draft = drafts.get(0);
        long pricingRequestItemId = draft.items().get(0).pricingRequestItemId();
        String email = FACTORY.toLowerCase().replace(" ", "-") + "@example.com";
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

        // V141 ("CEO owns costing"): Import's last act is markReadyForCosting above. The three costing write calls
        // that used to sit here are severed (@Deprecated, 409) — startReview now computes the landed cost itself when
        // the CEO opens the review.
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
        // No-op now: FactoryQuoteService.send is synchronous (manual-RFQ redesign) -- there is no dispatch/worker
        // queue left to drain. Kept (rather than removing every call site) so this helper's callers do not all need to
        // be revisited individually.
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
