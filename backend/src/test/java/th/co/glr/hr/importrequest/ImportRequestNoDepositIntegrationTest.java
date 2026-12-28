package th.co.glr.hr.importrequest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import th.co.glr.hr.attachment.FileStorageService;
import th.co.glr.hr.auth.EmployeeAuthRepository;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.customer.ContactRepository;
import th.co.glr.hr.customer.CustomerRepository;
import th.co.glr.hr.factory.FactoryConfigRepository;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.notification.SalesNotificationMailer;
import th.co.glr.hr.pricingrequest.PricingRequestRepository;
import th.co.glr.hr.pricingrequest.PricingRequestService;
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;
import th.co.glr.hr.ticket.DealStage;
import th.co.glr.hr.ticket.QuotationRenderer;
import th.co.glr.hr.ticket.TicketRepository;
import th.co.glr.hr.ticket.TicketService;

/** The import request waits for the deposit on a deal that asks for one, unless the CEO approves (spec 0034). */
class ImportRequestNoDepositIntegrationTest extends AbstractPostgresIntegrationTest {

    private ImportRequestService service;
    private TicketService ticketService;

    private long ownerId;
    private UserPrincipal owner;

    @BeforeEach
    void wireRealCollaborators() {
        ImportRequestQueryRepository queries = new ImportRequestQueryRepository(jdbc);
        ImportRequestRepository stored = new ImportRequestRepository(jdbc);
        FactoryConfigRepository factories = new FactoryConfigRepository(jdbc);
        TicketRepository tickets = new TicketRepository(jdbc);

        NotificationRepository notifications = new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP);
        CustomerRepository customers = new CustomerRepository(jdbc);
        ObjectMapper objectMapper = new ObjectMapper();
        FileStorageService fileStorage = new FileStorageService("/tmp/glr-ir-no-deposit-test-uploads");
        PricingRequestService pricingRequestService = new PricingRequestService(
            new PricingRequestRepository(jdbc), tickets, notifications, objectMapper,
            new ContactRepository(jdbc), fileStorage, factoryQuoteCarryForward());
        EmployeeAuthRepository auth = new EmployeeAuthRepository(jdbc);
        ticketService = new TicketService(tickets, notifications, objectMapper, customers,
            new QuotationRenderer(), pricingRequestService, auth, new th.co.glr.hr.customer.ContactRepository(jdbc), new th.co.glr.hr.customer.ProjectRepository(jdbc),
            new th.co.glr.hr.dealquotation.DealQuotationRepository(jdbc, new th.co.glr.hr.catalog.CatalogRepository(jdbc)));

        service = new ImportRequestService(queries, new ImportRequestRenderer(), stored, factories,
            tickets, ticketService, notifications, new th.co.glr.hr.importrequest.ShipmentRoundRepository(jdbc));

        ownerId = insertEmployee("PAYGATE-OWN");
        owner = principal(ownerId, "sales");
    }

    /** Spec 0024 AC-1 still holds where no deposit is asked for (spec 0034 AC-4). */
    @Test
    void createDrafts_isAllowed_onADealThatAsksForNoDeposit() {
        long ticketId = dealWithOneLine("NODEP-CREATE", "NOT_REQUIRED", "CUSTOMER_CONFIRMED");

        service.createDrafts(ticketId, null, owner);

        assertThat(service.list(ticketId, owner)).isNotEmpty()
            .allSatisfy(ir -> assertThat(ir.status()).isEqualTo(ImportRequestStatus.ISSUED));
    }

    /** Request 143: an issued deposit notice is not money. Nothing is written until accounting confirms. */
    @Test
    void createDrafts_isRefusedUntilAccountingConfirmsTheDeposit() {
        long ticketId = dealWithOneLine("DEP-WAIT", "REQUIRED", "DEPOSIT_NOTICE_ISSUED");

        assertRefused(HttpStatus.CONFLICT, () -> service.createDrafts(ticketId, null, owner));
        assertThat(service.list(ticketId, owner)).isEmpty();
        assertThat(ticketService.getIrBeforeDeposit(ticketId, owner).blocked()).isTrue();

        jdbc.update("UPDATE sales.ticket SET payment_status = 'DEPOSIT_PAID' WHERE ticket_id = :t", Map.of("t", ticketId));
        service.createDrafts(ticketId, null, owner);

        assertThat(service.list(ticketId, owner)).isNotEmpty();
    }

    /** An old deal's order is confirmed as NOT_REQUIRED by its first request, so it is never shown waiting. */
    @Test
    void prePortalDealWithoutAConfirmedOrder_isNotShownAsWaitingForADeposit() {
        long ticketId = dealWithOneLine("PRE-CARD", "REQUIRED", null);
        assertThat(ticketService.getIrBeforeDeposit(ticketId, owner).blocked()).isTrue();

        jdbc.update("UPDATE sales.ticket SET pre_portal = TRUE WHERE ticket_id = :t", Map.of("t", ticketId));

        assertThat(ticketService.getIrBeforeDeposit(ticketId, owner).blocked()).isFalse();
        assertRefused(HttpStatus.CONFLICT, () -> ticketService.requestIrBeforeDeposit(ticketId, "ขอไว้ก่อน", owner));
    }

    /** The CEO alone opens the way, for that deal only, and the deposit stays owed. */
    @Test
    void ceoApproval_opensTheImportRequest_andChangesNoMoneyData() {
        long ticketId = dealWithOneLine("DEP-ASK", "REQUIRED", "DEPOSIT_NOTICE_ISSUED");
        long otherDeal = dealWithOneLine("DEP-OTHER", "REQUIRED", "DEPOSIT_NOTICE_ISSUED");
        UserPrincipal manager = principal(insertEmployee("PAYGATE-MGR"), "sales_manager");
        UserPrincipal ceo = principal(insertEmployee("PAYGATE-CEO"), "ceo");

        assertRefused(HttpStatus.CONFLICT, () -> service.createDrafts(ticketId, null, ceo)); // the CEO is held too
        ticketService.requestIrBeforeDeposit(ticketId, "ลูกค้าโอนสัปดาห์หน้า", owner);
        assertRefused(HttpStatus.CONFLICT, () -> ticketService.requestIrBeforeDeposit(ticketId, "ขอซ้ำ", owner));
        long requestId = ticketService.getIrBeforeDeposit(ticketId, owner).request().id();
        assertRefused(HttpStatus.FORBIDDEN, () -> ticketService.decideIrBeforeDeposit(ticketId, requestId, true, null, manager));
        assertRefused(HttpStatus.FORBIDDEN, () -> ticketService.decideIrBeforeDeposit(ticketId, requestId, true, null, owner));

        ticketService.decideIrBeforeDeposit(ticketId, requestId, true, null, ceo);
        service.createDrafts(ticketId, null, owner);

        assertThat(service.list(ticketId, owner)).isNotEmpty();
        assertThat(jdbc.queryForObject("SELECT deposit_policy || '/' || payment_status FROM sales.ticket WHERE ticket_id = :t",
            Map.of("t", ticketId), String.class)).isEqualTo("REQUIRED/DEPOSIT_NOTICE_ISSUED");
        assertRefused(HttpStatus.CONFLICT, () -> service.createDrafts(otherDeal, null, owner));

        // A deal with nothing to order yet is refused by the rule but shows no card and takes no request.
        long lead = insertTicket("DEP-LEAD", "REQUIRED", null);
        assertThat(ticketService.getIrBeforeDeposit(lead, owner).blocked()).isFalse();
        assertRefused(HttpStatus.CONFLICT, () -> ticketService.requestIrBeforeDeposit(lead, "ขอไว้ก่อน", owner));

        // Nobody asked: the CEO approves with a reason, and only then can create.
        assertRefused(HttpStatus.BAD_REQUEST, () -> ticketService.decideIrBeforeDeposit(otherDeal, null, true, " ", ceo));
        ticketService.decideIrBeforeDeposit(otherDeal, null, true, "ลูกค้าประจำ", ceo);
        service.createDrafts(otherDeal, null, ceo);
        assertThat(service.list(otherDeal, ceo)).isNotEmpty();
    }

    /** Refused, then taken back: neither leaves the deal open, and a new request can follow. */
    @Test
    void rejectedOrCancelledRequest_keepsTheDealBlocked() {
        long ticketId = dealWithOneLine("DEP-NO", "REQUIRED", "CUSTOMER_CONFIRMED");
        UserPrincipal ceo = principal(insertEmployee("PAYGATE-CEO2"), "ceo");

        ticketService.requestIrBeforeDeposit(ticketId, "ขอสั่งก่อน", owner);
        long first = ticketService.getIrBeforeDeposit(ticketId, owner).request().id();
        assertRefused(HttpStatus.BAD_REQUEST, () -> ticketService.decideIrBeforeDeposit(ticketId, first, false, null, ceo));
        ticketService.decideIrBeforeDeposit(ticketId, first, false, "รอรับมัดจำก่อน", ceo);
        assertRefused(HttpStatus.CONFLICT, () -> service.createDrafts(ticketId, null, owner));

        ticketService.requestIrBeforeDeposit(ticketId, "ขออีกครั้ง", owner);
        long second = ticketService.getIrBeforeDeposit(ticketId, owner).request().id();
        assertRefused(HttpStatus.FORBIDDEN, () -> ticketService.cancelIrBeforeDeposit(ticketId, second, ceo));
        ticketService.cancelIrBeforeDeposit(ticketId, second, owner);

        assertThat(ticketService.getIrBeforeDeposit(ticketId, owner).request().status()).isEqualTo("CANCELLED");
        assertRefused(HttpStatus.CONFLICT, () -> service.createDrafts(ticketId, null, owner));
    }

    @Test
    void createDrafts_asksPrePortalToConfirmTheOrderBeforeAnythingElse() {
        var prePortal = org.mockito.Mockito.mock(th.co.glr.hr.deliveryrequest.PrePortal.class);
        service.wirePrePortal(prePortal);
        long ticketId = dealWithOneLine("GATE-PREPORTAL", "REQUIRED", "DEPOSIT_PAID");

        service.createDrafts(ticketId, null, owner);

        org.mockito.Mockito.verify(prePortal).ensureOrderConfirmed(ticketId, null, owner);
    }
    // ── fixtures ──────────────────────────────────────────────────────────────────────────────

    private static UserPrincipal principal(long employeeId, String role) {
        return new UserPrincipal(employeeId, role + "-paygate@glr.co.th", role, role, employeeId, true,
            LocalDate.of(2020, 1, 1), false, null, false);
    }

    private long insertEmployee(String code) {
        return jdbc.queryForObject(
            "INSERT INTO hr.employee (employee_code, first_name_th, last_name_th) "
                + "VALUES (:c, 'ทดสอบ', 'เกตชำระเงิน') RETURNING employee_id",
            Map.of("c", code), Long.class);
    }

    private long insertFactory(String name) {
        return jdbc.queryForObject("""
            INSERT INTO price_catalog.factories (name, country, default_currency)
            VALUES (:name, 'IT', 'EUR') RETURNING factory_id
            """, Map.of("name", name), Long.class);
    }

    private static void assertRefused(HttpStatus status, org.assertj.core.api.ThrowableAssert.ThrowingCallable call) {
        assertThatThrownBy(call).isInstanceOfSatisfying(ApiException.class,
            e -> assertThat(e.getStatus()).isEqualTo(status));
    }

    /** One deal, one factory of its own, one line to order. */
    private long dealWithOneLine(String code, String depositPolicy, String paymentStatus) {
        insertFactory(code + " Factory");
        long ticketId = insertTicket(code, depositPolicy, paymentStatus);
        insertItem(ticketId, code + " Factory", "Line", "60x60", "10", "pcs", 0);
        return ticketId;
    }

    private long insertTicket(String code, String depositPolicy, String paymentStatus) {
        return jdbc.queryForObject("""
            INSERT INTO sales.ticket (code, title, created_by, customer_name, status, payment_status,
                                       deposit_policy, sales_stage)
            VALUES (:code, 'ทดสอบเกตชำระเงิน', :by, 'บริษัท ทดสอบ จำกัด', 'quotation_issued',
                    :paymentStatus, :depositPolicy, :stage)
            RETURNING ticket_id
            """, new MapSqlParameterSource().addValue("code", code).addValue("by", ownerId)
                .addValue("depositPolicy", depositPolicy)
                .addValue("paymentStatus", paymentStatus)
                .addValue("stage", DealStage.ORDER_RECEIVED), Long.class);
    }

    private void insertItem(long ticket, String factory, String model, String size, String qty,
                            String unit, int sortOrder) {
        jdbc.update("""
            INSERT INTO sales.ticket_item (ticket_id, brand, model, size, qty, unit, sort_order, factory, catalog_product_code)
            VALUES (:t, :brand, :model, :size, :qty, :unit, :sort, :factory, :model)
            """, new MapSqlParameterSource().addValue("t", ticket).addValue("brand", factory)
                .addValue("model", model).addValue("size", size)
                .addValue("qty", new BigDecimal(qty)).addValue("unit", unit)
                .addValue("sort", sortOrder).addValue("factory", factory));
    }
}
