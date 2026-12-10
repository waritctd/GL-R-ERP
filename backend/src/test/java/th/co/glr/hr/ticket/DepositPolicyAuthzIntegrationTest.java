package th.co.glr.hr.ticket;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import th.co.glr.hr.auth.EmployeeAuthRepository;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.customer.CustomerRepository;
import th.co.glr.hr.employee.EmployeeCodeGenerator;
import th.co.glr.hr.employee.EmployeeReferenceRepository;
import th.co.glr.hr.employee.EmployeeRepository;
import th.co.glr.hr.employee.UpsertEmployeeRequest;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.notification.SalesNotificationMailer;
import th.co.glr.hr.pricingrequest.PricingRequestService;
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;

/** Verifies deposit-policy and related action permissions through real service/database gates. */
class DepositPolicyAuthzIntegrationTest extends AbstractPostgresIntegrationTest {

    private TicketRepository tickets;
    private TicketService ticketService;

    private long ownerId;
    private UserPrincipal owner;
    private UserPrincipal otherSalesRep;
    private UserPrincipal importUser;
    private UserPrincipal ceoUser;
    private UserPrincipal accountUser;
    private UserPrincipal salesManagerUser;

    @BeforeEach
    void wireRealCollaborators() {
        tickets = new TicketRepository(jdbc);
        NotificationRepository notifications = new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP);
        CustomerRepository customers = new CustomerRepository(jdbc);

        // PricingRequestService is mocked exactly as in StockDeclarationAuthzIntegrationTest: neither waiveDeposit nor
        // confirmDepositPaid calls it. The two things under test — the TicketService gate and the TicketRepository
        // UPDATE it protects — are both real.
        PricingRequestService pricingRequests = mock(PricingRequestService.class);
        when(pricingRequests.cancelOpenForTicket(anyLong(), anyString(), any(), any()))
            .thenReturn(new PricingRequestService.CancelOpenForTicketResult(0, List.of()));
        ticketService = new TicketService(tickets, notifications,
            new ObjectMapper(), customers, new QuotationRenderer(), pricingRequests,
            new EmployeeAuthRepository(jdbc), new th.co.glr.hr.customer.ContactRepository(jdbc), new th.co.glr.hr.customer.ProjectRepository(jdbc),
            new th.co.glr.hr.dealquotation.DealQuotationRepository(jdbc, new th.co.glr.hr.catalog.CatalogRepository(jdbc)));

        EmployeeRepository employees = new EmployeeRepository(
            jdbc, new EmployeeReferenceRepository(jdbc), new EmployeeCodeGenerator(jdbc));
        ownerId = createEmployee(employees, "เจ้าของดีล ทดสอบ", "deposit-owner@glr.co.th");
        owner = principal(ownerId, "sales");
        otherSalesRep = principal(
            createEmployee(employees, "พนักงานขายอื่น", "deposit-other@glr.co.th"), "sales");
        importUser = principal(createEmployee(employees, "ฝ่ายนำเข้า", "deposit-import@glr.co.th"), "import");
        ceoUser = principal(createEmployee(employees, "ซีอีโอ", "deposit-ceo@glr.co.th"), "ceo");
        accountUser = principal(createEmployee(employees, "ฝ่ายบัญชี", "deposit-account@glr.co.th"), "account");
        salesManagerUser = principal(
            createEmployee(employees, "ผู้จัดการฝ่ายขาย", "deposit-salesmgr@glr.co.th"), "sales_manager");
    }

    /** The case the narrowed gate must NOT open. Each of these roles used to be able to reach here (account/ceo via
     * the old ACCOUNT_ROLES gate); another sales rep was never allowed, and is re-pinned here so the whole refusal
     * set is exercised together. */
    @Test
    void nonOwningRoles_areRefusedSettingDepositPolicy_andTheRowIsUnchanged() {
        long ticketId = createPricedDeal();

        for (UserPrincipal stranger : List.of(otherSalesRep, importUser, accountUser, ceoUser)) {
            assertThatThrownBy(() ->
                ticketService.waiveDeposit(ticketId, DepositPolicy.WAIVED, "ลองเปลี่ยนนโยบาย", stranger))
                .describedAs("role %s must not be able to set the deposit policy", stranger.role())
                .isInstanceOfSatisfying(ApiException.class,
                    e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        }

        assertThat(depositPolicy(ticketId)).isEqualTo(DepositPolicy.REQUIRED);
        assertThat(depositPolicyReason(ticketId)).isNull();
    }

    /** Rule FR-A-05, unchanged by this ticket: not even the owner may flip the policy once a deposit notice has
     * actually been issued. */
    @Test
    void depositPolicy_cannotChangeAfterNoticeIssued_evenForTheOwner() {
        long ticketId = createPricedDeal();
        advancePaymentStatus(ticketId, null, PaymentTrack.CUSTOMER_CONFIRMED);
        advancePaymentStatus(ticketId, PaymentTrack.CUSTOMER_CONFIRMED, PaymentTrack.DEPOSIT_NOTICE_ISSUED);

        assertThatThrownBy(() ->
            ticketService.waiveDeposit(ticketId, DepositPolicy.WAIVED, "ขอเปลี่ยนนโยบาย", owner))
            .isInstanceOfSatisfying(ApiException.class,
                e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.CONFLICT));

        assertThat(depositPolicy(ticketId)).isEqualTo(DepositPolicy.REQUIRED);
    }

    /** The case the narrowed gate must NOT open. owner (the deal's own sales rep) is deliberately included:
     * money-receipt confirmation was already sales-excluded before this ticket, and this pins that ownership
     * grants nothing extra here. */
    @Test
    void nonAccountRoles_areRefusedConfirmingDeposit_andPaymentStateIsUnchanged() {
        long ticketId = createPricedDealAwaitingDepositConfirmation();

        for (UserPrincipal stranger : List.of(ceoUser, owner, otherSalesRep, salesManagerUser, importUser)) {
            assertThatThrownBy(() -> ticketService.confirmDepositPaid(ticketId, stranger))
                .describedAs("role %s must not be able to confirm the deposit", stranger.role())
                .isInstanceOfSatisfying(ApiException.class,
                    e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        }

        assertThat(paymentStatus(ticketId)).isEqualTo(PaymentTrack.DEPOSIT_NOTICE_ISSUED);
        assertThat(paymentReceiptCount(ticketId)).isZero();
    }

    /** #105/#107 (spec 0008): the rep asks, only a manager or the CEO decides, and the deal moves to รอส่ง. */
    @Test
    void waiverRequest_isDecidedOnlyByManagerOrCeo_thenGoodsWithoutOrderReceives() {
        long ticketId = createPricedDeal();
        jdbc.update("UPDATE sales.ticket SET sales_stage = 'ORDER_RECEIVED' WHERE ticket_id = :id", Map.of("id", ticketId));
        advancePaymentStatus(ticketId, null, PaymentTrack.CUSTOMER_CONFIRMED);

        for (UserPrincipal stranger : List.of(otherSalesRep, importUser, accountUser)) {
            assertForbidden(() -> ticketService.requestDepositWaiver(ticketId, "ลูกค้าต่อรอง", stranger));
            assertForbidden(() -> ticketService.receiveGoodsWithoutOrder(ticketId, "ของมาแล้ว", stranger));
        }
        // Nothing to receive while a deposit is still owed.
        assertConflict(() -> ticketService.receiveGoodsWithoutOrder(ticketId, "ของมาแล้ว", owner));

        // A quotation still waiting for approval is not out yet.
        long unconfirmed = createPricedDeal();
        jdbc.update("INSERT INTO sales.quotation (ticket_id, number, doc_status, issued_by) VALUES (:id, 'QT-TEST-1', 'PENDING_APPROVAL', :by)",
            Map.of("id", unconfirmed, "by", owner.employeeId()));
        assertConflict(() -> ticketService.requestDepositWaiver(unconfirmed, "ลูกค้าต่อรอง", owner));

        // The quotation goes out, the rep asks, the quotation is cancelled: nothing left to waive against.
        jdbc.update("UPDATE sales.quotation SET doc_status = 'APPROVED' WHERE ticket_id = :id", Map.of("id", unconfirmed));
        ticketService.requestDepositWaiver(unconfirmed, "ลูกค้าต่อรอง", owner);
        long orphan = ticketService.getDepositWaiver(unconfirmed, owner).id();
        jdbc.update("UPDATE sales.quotation SET doc_status = 'CANCELLED' WHERE ticket_id = :id", Map.of("id", unconfirmed));
        assertConflict(() -> ticketService.decideDepositWaiver(unconfirmed, orphan, true, null, salesManagerUser));

        ticketService.requestDepositWaiver(ticketId, "ลูกค้าต่อรอง", owner);
        assertConflict(() -> ticketService.requestDepositWaiver(ticketId, "ซ้ำ", owner));
        long stale = ticketService.getDepositWaiver(ticketId, owner).id();
        ticketService.decideDepositWaiver(ticketId, stale, false, "ขอเหตุผลเพิ่ม", salesManagerUser);
        ticketService.requestDepositWaiver(ticketId, "เหตุผลใหม่", owner);
        long requestId = ticketService.getDepositWaiver(ticketId, owner).id();
        assertConflict(() -> ticketService.decideDepositWaiver(ticketId, stale, true, null, salesManagerUser));
        for (UserPrincipal stranger : List.of(owner, otherSalesRep, accountUser, importUser)) {
            assertForbidden(() -> ticketService.decideDepositWaiver(ticketId, requestId, true, null, stranger));
        }
        assertThat(depositPolicy(ticketId)).isEqualTo(DepositPolicy.REQUIRED);

        ticketService.decideDepositWaiver(ticketId, requestId, true, null, salesManagerUser);
        assertThat(depositPolicy(ticketId)).isEqualTo(DepositPolicy.WAIVED);
        assertThat(ticketService.getDepositWaiver(ticketId, owner).status()).isEqualTo("APPROVED");
        assertThat(column(ticketId, "sales_stage")).isEqualTo(DealStage.DELIVERY_SCHEDULING);
        assertConflict(() -> ticketService.decideDepositWaiver(ticketId, requestId, true, null, ceoUser));

        ticketService.receiveGoodsWithoutOrder(ticketId, "สินค้ามากับรายการสั่งซื้ออื่น", owner);
        assertThat(column(ticketId, "fulfillment_status")).isEqualTo(FulfilmentStatus.GOODS_RECEIVED);
        assertConflict(() -> ticketService.receiveGoodsWithoutOrder(ticketId, "ซ้ำ", owner));
        assertThat(new TicketRepository(jdbc).hasNoOrderReceipt(ticketId)).as("blocks a later import request").isTrue();
    }

    /** Spec 0009: only the approval writes, it writes the stage (or owner) alone, and a manager can take it back. */
    @Test
    void stageCorrection_isDecidedOnlyByManagerOrCeo_movesStageOrOwnerOnly_andCanBeReverted() {
        long ticketId = createPricedDeal();
        String start = column(ticketId, "sales_stage");

        for (UserPrincipal stranger : List.of(otherSalesRep, importUser, accountUser)) {
            assertForbidden(() -> ticketService.requestStageCorrection(ticketId, "A", null, "ของเก่า", stranger));
        }
        ticketService.requestStageCorrection(ticketId, "A", null, "ส่งแล้ว จ่ายคอมแล้ว", owner);
        assertConflict(() -> ticketService.requestStageCorrection(ticketId, "E", null, "ซ้ำ", owner));
        long requestId = ticketService.getStageCorrection(ticketId, owner).id();
        for (UserPrincipal stranger : List.of(owner, otherSalesRep, accountUser, importUser)) {
            assertForbidden(() -> ticketService.decideStageCorrection(ticketId, requestId, true, null, stranger));
        }
        assertThat(column(ticketId, "sales_stage")).isEqualTo(start);

        ticketService.decideStageCorrection(ticketId, requestId, true, null, salesManagerUser);
        assertThat(column(ticketId, "sales_stage")).isEqualTo(DealStage.CLOSED_PAID);
        assertThat(column(ticketId, "lifecycle")).isEqualTo(DealLifecycle.ACTIVE);
        assertThat(paymentStatus(ticketId)).isNull();
        assertThat(column(ticketId, "fulfillment_status")).isNull();
        assertConflict(() -> ticketService.requestStageCorrection(ticketId, "E", null, "ย้อน", owner));

        // A later rejected request does not hide the approved one from a move back.
        ticketService.requestStageCorrection(ticketId, "D", eligibleRep(), "คีย์แทน", owner);
        ticketService.decideStageCorrection(ticketId, ticketService.getStageCorrection(ticketId, owner).id(), false, "ไม่ใช่", ceoUser);
        assertThat(ticketService.getRevertibleStageCorrection(ticketId, owner).id()).isEqualTo(requestId);
        assertForbidden(() -> ticketService.revertStageCorrection(ticketId, requestId, "ผิด", owner));
        long invoiceId = jdbc.queryForObject("""
            INSERT INTO sales.invoice_details (invoice_number, invoice_date, gross_amount, evidence_provenance)
            VALUES (:n, CURRENT_DATE, 1000.00, 'PRE_ERP_PAPER_APPROVAL') RETURNING invoice_id
            """, Map.of("n", "CORR-" + ticketId), Long.class);
        jdbc.update("""
            INSERT INTO sales.commission_record (invoice_id, source_ticket_id, sales_rep_id, submitted_by_id, kind,
                status, payroll_month, actual_received, commissionable_base)
            VALUES (:inv, :id, :rep, :rep, 'SALE', 'SUBMITTED', date_trunc('month', CURRENT_DATE)::date, 1000, 1000)
            """, Map.of("inv", invoiceId, "id", ticketId, "rep", ownerId));
        assertThat(ticketService.getRevertibleStageCorrection(ticketId, ceoUser)).isNull(); // not offered either
        assertConflict(() -> ticketService.revertStageCorrection(ticketId, requestId, "ผิดงาน", ceoUser));
        jdbc.update("DELETE FROM sales.commission_record WHERE source_ticket_id = :id",
            Map.of("id", ticketId));

        ticketService.revertStageCorrection(ticketId, requestId, "ผิดงาน", ceoUser);
        assertThat(column(ticketId, "sales_stage")).isEqualTo(start);

        ticketService.requestStageCorrection(ticketId, "D", otherSalesRep.employeeId(), "คีย์แทน", owner);
        long moveId = ticketService.getStageCorrection(ticketId, owner).id();
        ticketService.decideStageCorrection(ticketId, moveId, true, null, ceoUser);
        assertThat(column(ticketId, "created_by")).isEqualTo(String.valueOf(otherSalesRep.employeeId()));
        assertThat(column(ticketId, "sales_stage")).isEqualTo(start);
        ticketService.revertStageCorrection(ticketId, moveId, "ผิดคน", salesManagerUser);
        assertThat(column(ticketId, "created_by")).isEqualTo(String.valueOf(ownerId));
    }

    private long eligibleRep() {
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'CREATE_QUOTATION' FROM hr.employee WHERE employee_id = :id ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING",
            Map.of("id", otherSalesRep.employeeId()));
        return otherSalesRep.employeeId();
    }

    private static void assertForbidden(org.assertj.core.api.ThrowableAssert.ThrowingCallable call) {
        assertThatThrownBy(call).isInstanceOfSatisfying(ApiException.class,
            e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
    }

    private static void assertConflict(org.assertj.core.api.ThrowableAssert.ThrowingCallable call) {
        assertThatThrownBy(call).isInstanceOfSatisfying(ApiException.class,
            e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.CONFLICT));
    }

    private String column(long ticketId, String name) {
        return jdbc.queryForObject("SELECT " + name + " FROM sales.ticket WHERE ticket_id = :id",
            Map.of("id", ticketId), String.class);
    }

    /** A deal priced at ฿1,000 (approved_price × qty), so payableAmount is nonzero and confirmDepositPaid's "no
     * deposit amount to record" guard never fires. */
    private long createPricedDeal() {
        CreateTicketRequest request = new CreateTicketRequest(
            "ดีลทดสอบนโยบายมัดจำ", "NORMAL", "ลูกค้าทดสอบ", null, null, null, null, null,
            List.of(new TicketItemRequest("Brand", "Model", null, null, "60x60", "Factory A",
                new BigDecimal("1"), null, "PIECE", null, null, null,
                new BigDecimal("1000.00"), "THB")));
        long ticketId = tickets.create(request, tickets.nextTicketCode(), ownerId, "เจ้าของดีล ทดสอบ");
        tickets.approveItemPrices(ticketId);
        return ticketId;
    }

    /** Walks the real PaymentTrack machine to DEPOSIT_NOTICE_ISSUED — the state confirmDepositPaid requires before
     * it will record anything. */
    private long createPricedDealAwaitingDepositConfirmation() {
        long ticketId = createPricedDeal();
        advancePaymentStatus(ticketId, null, PaymentTrack.CUSTOMER_CONFIRMED);
        advancePaymentStatus(ticketId, PaymentTrack.CUSTOMER_CONFIRMED, PaymentTrack.DEPOSIT_NOTICE_ISSUED);
        return ticketId;
    }

    private void advancePaymentStatus(long ticketId, String expected, String next) {
        int rows = tickets.advancePaymentStatus(ticketId, DepositPolicy.REQUIRED, expected, next);
        assertThat(rows).describedAs("payment_status %s -> %s must apply", expected, next).isEqualTo(1);
    }

    private String depositPolicy(long ticketId) {
        return jdbc.queryForObject("SELECT deposit_policy FROM sales.ticket WHERE ticket_id = :id",
            Map.of("id", ticketId), String.class);
    }

    private String depositPolicyReason(long ticketId) {
        return jdbc.queryForObject("SELECT deposit_policy_reason FROM sales.ticket WHERE ticket_id = :id",
            Map.of("id", ticketId), String.class);
    }

    private String paymentStatus(long ticketId) {
        return jdbc.queryForObject("SELECT payment_status FROM sales.ticket WHERE ticket_id = :id",
            Map.of("id", ticketId), String.class);
    }

    private int paymentReceiptCount(long ticketId) {
        return jdbc.queryForObject(
            "SELECT COUNT(*) FROM sales.payment_receipt WHERE ticket_id = :id",
            Map.of("id", ticketId), Integer.class);
    }

    private long createEmployee(EmployeeRepository employees, String name, String email) {
        return employees.create(new UpsertEmployeeRequest(
            null, null, name, null, null, null, null, null, null, null,
            email, null, "SALES", "Sales Division", "แผนกขาย",
            null, null, null, "ACT", new BigDecimal("30000"), null, null, null, null, null, null, null));
    }

    private static UserPrincipal principal(long employeeId, String role) {
        return new UserPrincipal(employeeId, role + "-deposit@glr.co.th", role, role, employeeId, true,
            LocalDate.of(2020, 1, 1), false, null, false);
    }
}
