package th.co.glr.hr.ticket;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import th.co.glr.hr.attachment.FileStorageService;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.catalog.CatalogRepository;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.common.PageRequest;
import th.co.glr.hr.customer.ContactRepository;
import th.co.glr.hr.customer.CustomerRepository;
import th.co.glr.hr.customerquotation.CustomerQuotationRepository;
import th.co.glr.hr.deposit.DepositNoticePdfRenderer;
import th.co.glr.hr.deposit.DepositNoticeRepository;
import th.co.glr.hr.deposit.DepositNoticeService;
import th.co.glr.hr.employee.EmployeeCodeGenerator;
import th.co.glr.hr.employee.EmployeeReferenceRepository;
import th.co.glr.hr.employee.EmployeeRepository;
import th.co.glr.hr.employee.UpsertEmployeeRequest;
import th.co.glr.hr.factory.FactoryConfigRepository;
import th.co.glr.hr.factoryquote.FactoryQuoteRepository;
import th.co.glr.hr.factoryquote.FactoryQuoteService;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.notification.SalesNotificationMailer;
import th.co.glr.hr.pricing.FxRateRepository;
import th.co.glr.hr.pricing.PricingFormulaConfigRepository;
import th.co.glr.hr.pricingcosting.PricingCostingRepository;
import th.co.glr.hr.pricingcosting.PricingCostingService;
import th.co.glr.hr.pricingcosting.PricingFormulaEngine;
import th.co.glr.hr.pricingrequest.PricingRequestRepository;
import th.co.glr.hr.pricingrequest.PricingRequestService;
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;

/** Confirms the role-scoped งานขาย views (Phase B) against the real service and the real SQL — mirrors
 * AttendanceScopeIntegrationTest. */
class TicketScopeIntegrationTest extends AbstractPostgresIntegrationTest {

    private TicketRepository tickets;
    private TicketService ticketService;
    private DepositNoticeService depositNoticeService;
    private PricingRequestService pricingRequestService;
    private FactoryQuoteService factoryQuoteService;
    private PricingCostingService pricingCostingService;

    private long salesRepId;
    private long salesRepBId;

    private UserPrincipal salesRep;
    private UserPrincipal salesRepB;
    private UserPrincipal importUser;
    private UserPrincipal accountUser;
    private UserPrincipal ceoUser;

    @BeforeEach
    void wireRealCollaborators() {
        tickets = new TicketRepository(jdbc);
        NotificationRepository notifications = new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP);
        CustomerRepository customers = new CustomerRepository(jdbc);
        PricingRequestRepository pricingRequests = new PricingRequestRepository(jdbc);
        FactoryQuoteRepository factoryQuotes = new FactoryQuoteRepository(jdbc);
        PricingCostingRepository pricingCostings = new PricingCostingRepository(jdbc);
        ContactRepository contacts = new ContactRepository(jdbc);
        FileStorageService fileStorage = new FileStorageService("./build/test-uploads");

        pricingRequestService = new PricingRequestService(
            pricingRequests, tickets, notifications, new ObjectMapper(), contacts, fileStorage, factoryQuoteCarryForward());

        // Real TicketService, wired the same way TicketRepositoryIntegrationTest wires the repository.
        ticketService = new TicketService(tickets, notifications,
            new ObjectMapper(), customers, new QuotationRenderer(), pricingRequestService, new th.co.glr.hr.auth.EmployeeAuthRepository(jdbc), new th.co.glr.hr.customer.ContactRepository(jdbc), new th.co.glr.hr.customer.ProjectRepository(jdbc),
            new th.co.glr.hr.dealquotation.DealQuotationRepository(jdbc, new th.co.glr.hr.catalog.CatalogRepository(jdbc)));

        depositNoticeService = new DepositNoticeService(new DepositNoticeRepository(jdbc), tickets,
            notifications, new DepositNoticePdfRenderer(), customers,
            new CustomerQuotationRepository(jdbc), th.co.glr.hr.support.DocumentBundles.noDownload(jdbc), new th.co.glr.hr.deposit.RemainingInvoiceRepository(jdbc));

        // V141: shared by FactoryQuoteService and, in production, PricingDecisionService — this file only reads
        // through PricingCostingService, so the calculator is wired but never exercised beyond satisfying the
        // constructor.
        PricingFormulaEngine formulaEngine = new PricingFormulaEngine(new PricingFormulaConfigRepository(jdbc));
        th.co.glr.hr.pricingcosting.LandedCostCalculator landedCostCalculator =
            new th.co.glr.hr.pricingcosting.LandedCostCalculator(factoryQuotes, pricingRequests,
                new FxRateRepository(jdbc), new FactoryConfigRepository(jdbc), new CatalogRepository(jdbc),
                formulaEngine);
        factoryQuoteService = new FactoryQuoteService(factoryQuotes, pricingRequests, tickets,
            new FactoryConfigRepository(jdbc),
            notifications, fileStorage, landedCostCalculator);

        // V141: PricingCostingService is READ-ONLY now (list/get) — the 8-arg convenience constructor that assembled
        // its own LandedCostCalculator is gone.
        pricingCostingService = new PricingCostingService(pricingCostings, pricingRequests, tickets);

        EmployeeRepository employees = new EmployeeRepository(
            jdbc, new EmployeeReferenceRepository(jdbc), new EmployeeCodeGenerator(jdbc));
        salesRepId = createEmployee(employees, "พนักงานขาย ทดสอบ", "sales@glr.co.th");
        salesRepBId = createEmployee(employees, "พนักงานขาย บี ทดสอบ", "sales-b@glr.co.th");
        long importId  = createEmployee(employees, "ฝ่ายนำเข้า ทดสอบ", "import@glr.co.th");
        long accountId = createEmployee(employees, "ฝ่ายบัญชี ทดสอบ", "account@glr.co.th");
        long ceoId     = createEmployee(employees, "ซีอีโอ ทดสอบ", "ceo@glr.co.th");

        salesRep   = principal(salesRepId, "sales");
        salesRepB  = principal(salesRepBId, "sales");
        importUser = principal(importId, "import");
        accountUser = principal(accountId, "account");
        ceoUser    = principal(ceoId, "ceo");
    }

    @Test
    void importListPage_leadStageDealWithNoPricingRequest_isNotReturned() {
        long ticketId = createTicket(DealStage.LEAD_APPROACH);

        assertThat(idsIn(listPage(importUser))).doesNotContain(ticketId);
    }

    @Test
    void importListPage_procurementStageDeal_isReturned() {
        long ticketId = createTicket(DealStage.PROCUREMENT);

        assertThat(idsIn(listPage(importUser))).contains(ticketId);
    }

    @Test
    void importListPage_closedLostDealAtProcurementStage_isNotReturned() {
        long ticketId = createTicket(DealStage.PROCUREMENT);
        tickets.updateLifecycle(ticketId, DealLifecycle.CLOSED_LOST);

        assertThat(idsIn(listPage(importUser))).doesNotContain(ticketId);
    }

    @Test
    void ceoListPage_seesEveryDealRegardlessOfImportAccountScoping() {
        long leadTicketId = createTicket(DealStage.LEAD_APPROACH);
        long procurementTicketId = createTicket(DealStage.PROCUREMENT);

        List<Long> ids = idsIn(listPage(ceoUser));
        assertThat(ids).contains(leadTicketId, procurementTicketId);
    }

    @Test
    void accountListPage_depositNoticeIssuedPending_isReturned() {
        long ticketId = createTicket(DealStage.DEPOSIT_RECEIVED);
        tickets.updatePaymentStatusUnchecked(ticketId, "DEPOSIT_NOTICE_ISSUED");

        assertThat(idsIn(listPage(accountUser))).contains(ticketId);
    }

    @Test
    void accountListPage_overdueOutstandingBalance_isReturnedEvenWithoutAPendingPaymentStatus() {
        long ticketId = createTicket(DealStage.DELIVERED);
        // No pending paymentStatus at all — overdue is the ONLY signal here.
        tickets.createQuotation(ticketId, "QT-SCOPE-0001", salesRepId, new BigDecimal("50000.00"));
        tickets.updateBilling(ticketId, LocalDate.now().minusDays(30), LocalDate.now().minusDays(1),
            30, null, null);

        assertThat(idsIn(listPage(accountUser))).contains(ticketId);
    }

    // Moved from DELIVERED to NEGOTIATION (S9) when the account list scope gained the "every ORDER stage from
    // ORDER_RECEIVED" disjunct: DELIVERED is now in scope for stage alone, so it could no longer prove "past due
    // date but fully paid is not returned".
    @Test
    void accountListPage_pastDueDateButFullyPaid_isNotReturned() {
        long ticketId = createTicket(DealStage.NEGOTIATION);
        tickets.createQuotation(ticketId, "QT-SCOPE-0002", salesRepId, new BigDecimal("50000.00"));
        tickets.updateBilling(ticketId, LocalDate.now().minusDays(30), LocalDate.now().minusDays(1),
            30, null, null);
        recordFullPayment(ticketId, new BigDecimal("50000.00"));

        assertThat(idsIn(listPage(accountUser))).doesNotContain(ticketId);
    }

    /** Forces the COUNT branch: a page that is exactly full skips the "rows.size() < size" shortcut, so
     * countSummaries really runs and must apply the identical fragment. */
    @Test
    void accountListPage_countPathAgreesWithRows() {
        createTicket(DealStage.ORDER_RECEIVED);
        long procurement = createTicket(DealStage.PROCUREMENT);
        createTicket(DealStage.DELIVERED);
        createTicket(DealStage.CLOSED_PAID);
        createTicket(DealStage.NEGOTIATION);
        long lost = createTicket(DealStage.PROCUREMENT);
        tickets.updateLifecycle(lost, DealLifecycle.CLOSED_LOST);
        long cancelled = createTicket(DealStage.PROCUREMENT);
        tickets.updateLifecycle(cancelled, DealLifecycle.CANCELLED);

        int inScopeTotal = listPage(accountUser).size();
        assertThat(inScopeTotal).isGreaterThanOrEqualTo(4);
        assertThat(idsIn(listPage(accountUser))).contains(procurement).doesNotContain(lost, cancelled);

        var firstPage = ticketService.listPage(null, accountUser, PageRequest.resolve(0, 2));
        assertThat(firstPage.items()).hasSize(2);
        assertThat(firstPage.total()).isEqualTo(inScopeTotal);
    }

    /** import no longer reaches GET /tickets/{id} (it has its own per-deal endpoint, GET /api/import/deals/{id},
     * which never carries a quotation — see ImportDealAuthzIntegrationTest). */
    @Test
    void importGet_isRefused_andImportCommentStillProjectsTheQuotationOut() {
        long ticketId = createTicket(DealStage.QUOTE_BUYER);
        tickets.createQuotation(ticketId, "QT-SCOPE-0003", salesRepId, new BigDecimal("10000.00"));

        assertThatThrownBy(() -> ticketService.get(ticketId, importUser))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus().value()).isEqualTo(403));

        // Import's comment path is row-scoped (2026-09-30): a live pricing request puts the deal in scope.
        insertPricingRequest(ticketId, "SUBMITTED");
        TicketDto seenByImport = ticketService.comment(ticketId, new CommentRequest("hi"), importUser);
        assertThat(seenByImport.quotation()).isNull();
        assertThat(seenByImport.quotations()).isEmpty();

        // Positive control: sales/ceo still get the real quotation chain.
        TicketDto seenByCeo = ticketService.get(ticketId, ceoUser);
        assertThat(seenByCeo.quotations()).isNotEmpty();
    }

    @Test
    void accountPricingRequestGet_denied() {
        long ticketId = createTicket(DealStage.NEGOTIATION);
        long prId = insertPricingRequest(ticketId, "SUBMITTED");

        assertThatThrownBy(() -> pricingRequestService.get(prId, accountUser))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus().value()).isEqualTo(403));

        // Positive control: import (the intended reader of a submitted request) can reach it.
        assertThat(pricingRequestService.get(prId, importUser)).isNotNull();
    }

    /** MUTATION-CHECK RECORD: temporarily changed both occurrences of AND in TicketRepository#findSummaries and
     * TicketRepository#countSummaries to AND and ran this class. Reverted both occurrences; git diff against the
     * pre-mutation tree was empty afterwards. */
    @Test
    void salesListPage_ownOnly_excludesOtherRepsTicket() {
        long ticketA = createTicket(DealStage.LEAD_APPROACH, salesRepId, "พนักงานขาย ทดสอบ");
        long ticketB = createTicket(DealStage.LEAD_APPROACH, salesRepBId, "พนักงานขาย บี ทดสอบ");

        List<Long> idsSeenByRepA = idsIn(listPage(salesRep));

        assertThat(idsSeenByRepA).contains(ticketA);
        assertThat(idsSeenByRepA).doesNotContain(ticketB);
    }

    @Test
    void salesSearch_findsOwnDealByDocumentNumber_butNeverAnotherRepsDeal() {
        long ticketA = createTicket(DealStage.LEAD_APPROACH, salesRepId, "พนักงานขาย ทดสอบ");
        long ticketB = createTicket(DealStage.LEAD_APPROACH, salesRepBId, "พนักงานขาย บี ทดสอบ");
        recordFullPayment(ticketA, BigDecimal.TEN);
        recordFullPayment(ticketB, BigDecimal.TEN);

        var own = ticketService.listPage(null, null, null, null, null, "scope-" + ticketA, salesRep, PageRequest.resolve(0, 100));
        var other = ticketService.listPage(null, null, null, null, null, "scope-" + ticketB, salesRep, PageRequest.resolve(0, 100));

        assertThat(idsIn(own.items())).containsExactly(ticketA);
        assertThat(own.total()).isEqualTo(1);
        assertThat(other.items()).isEmpty();
        assertThat(other.total()).isZero();
    }

    private long createTicket(String salesStage) {
        return createTicket(salesStage, salesRepId, "พนักงานขาย ทดสอบ");
    }

    private long createTicket(String salesStage, long repId, String repName) {
        long ticketId = tickets.create(sampleTicket(), tickets.nextTicketCode(), repId, repName);
        tickets.updateSalesStage(ticketId, salesStage);
        return ticketId;
    }

    private CreateTicketRequest sampleTicket() {
        return new CreateTicketRequest("ดีลทดสอบ", "NORMAL", "ลูกค้าทดสอบ", null, null, null, null, null, List.of());
    }

    private long insertPricingRequest(long ticketId, String status) {
        // chk_pricing_request_cancelled_pair requires cancelled_at whenever status = CANCELLED.
        boolean cancelled = "CANCELLED".equals(status);
        return jdbc.queryForObject("""
            INSERT INTO sales.pricing_request
                (request_code, ticket_id, recipient_type, status, requested_by, cancelled_at)
            VALUES (:code, :ticketId, 'DESIGNER', :status, :requestedBy, :cancelledAt)
            RETURNING pricing_request_id
            """,
            new MapSqlParameterSource()
                .addValue("code", "PCR-SCOPE-" + ticketId + "-" + status)
                .addValue("ticketId", ticketId)
                .addValue("status", status)
                .addValue("requestedBy", salesRepId)
                .addValue("cancelledAt", cancelled ? java.sql.Timestamp.from(java.time.Instant.now()) : null,
                    java.sql.Types.TIMESTAMP),
            Long.class);
    }

    private void recordFullPayment(long ticketId, BigDecimal amount) {
        jdbc.update("""
            INSERT INTO sales.payment_receipt (ticket_id, kind, amount, currency, received_at, recorded_by, receipt_ref)
            VALUES (:ticketId, 'BALANCE', :amount, 'THB', now(), :recordedBy, :ref)
            """,
            new MapSqlParameterSource()
                .addValue("ticketId", ticketId)
                .addValue("amount", amount)
                .addValue("recordedBy", salesRepId)
                .addValue("ref", "SCOPE-" + ticketId));
    }

    private List<TicketSummaryDto> listPage(UserPrincipal actor) {
        return ticketService.listPage(null, actor, PageRequest.resolve(0, 100)).items();
    }

    private static List<Long> idsIn(List<TicketSummaryDto> rows) {
        return rows.stream().map(TicketSummaryDto::id).toList();
    }

    private long createEmployee(EmployeeRepository employees, String name, String email) {
        return employees.create(new UpsertEmployeeRequest(
            null, null, name, null, null, null, null, null, null, null,
            email, null, "SALES", "Sales Division", "แผนกขาย",
            null, null, null, "ACT", new BigDecimal("30000"), null, null, null, null, null, null, null));
    }

    private static UserPrincipal principal(long employeeId, String role) {
        return new UserPrincipal(employeeId, role + "@glr.co.th", role, role, employeeId, true,
            LocalDate.of(2020, 1, 1), false, null, false);
    }
}
