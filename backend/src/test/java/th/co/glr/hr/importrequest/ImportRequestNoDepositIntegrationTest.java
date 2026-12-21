package th.co.glr.hr.importrequest;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import th.co.glr.hr.attachment.FileStorageService;
import th.co.glr.hr.auth.EmployeeAuthRepository;
import th.co.glr.hr.auth.UserPrincipal;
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

/** The import request is not gated on the deposit (spec 0024 R1). */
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

    /** Spec 0024 R1 / AC-1: no deposit notice, no deposit and no waiver is no reason to hold an import request back. */
    @Test
    void createDraftsAndIssue_areAllowed_onADealWithNoDepositAtAll() {
        insertFactory("No Deposit Factory");
        long ticketId = insertTicket("NODEP-CREATE", null);
        insertItem(ticketId, "No Deposit Factory", "Line", "60x60", "10", "pcs", 0);

        service.createDrafts(ticketId, null, owner);

        assertThat(service.list(ticketId, owner)).isNotEmpty()
            .allSatisfy(ir -> assertThat(ir.status()).isEqualTo(ImportRequestStatus.ISSUED));
    }

    @Test
    void createDrafts_asksPrePortalToConfirmTheOrderBeforeAnythingElse() {
        var prePortal = org.mockito.Mockito.mock(th.co.glr.hr.deliveryrequest.PrePortal.class);
        service.wirePrePortal(prePortal);
        insertFactory("Pay Gate PrePortal Factory");
        long ticketId = insertTicket("GATE-PREPORTAL", "DEPOSIT_PAID");
        insertItem(ticketId, "Pay Gate PrePortal Factory", "Line", "60x60", "10", "pcs", 0);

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

    /** {@code paymentStatus} nullable — a null deal has no deposit recorded at all. */
    private long insertTicket(String code, String paymentStatus) {
        return jdbc.queryForObject("""
            INSERT INTO sales.ticket (code, title, created_by, customer_name, status, payment_status,
                                       sales_stage)
            VALUES (:code, 'ทดสอบเกตชำระเงิน', :by, 'บริษัท ทดสอบ จำกัด', 'quotation_issued',
                    :paymentStatus, :stage)
            RETURNING ticket_id
            """, new MapSqlParameterSource().addValue("code", code).addValue("by", ownerId)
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
