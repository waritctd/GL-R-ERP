package th.co.glr.hr.commission;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import th.co.glr.hr.attachment.AttachmentRepository;
import th.co.glr.hr.attachment.FileStorageService;
import th.co.glr.hr.audit.AuditService;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiExceptionHandler;
import th.co.glr.hr.employee.EmployeeCodeGenerator;
import th.co.glr.hr.employee.EmployeeReferenceRepository;
import th.co.glr.hr.employee.EmployeeRepository;
import th.co.glr.hr.employee.UpsertEmployeeRequest;
import th.co.glr.hr.notification.CeoApproverRepository;
import th.co.glr.hr.notification.NotificationService;
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;
import th.co.glr.hr.ticket.CreateTicketRequest;
import th.co.glr.hr.ticket.DealStage;
import th.co.glr.hr.ticket.TicketItemDto;
import th.co.glr.hr.ticket.TicketItemRequest;
import th.co.glr.hr.ticket.TicketRepository;

/** The NEW commission / finance API proven wired at the HTTP layer: the REAL CommissionController and REAL
 * FinanceDealController (with ApiExceptionHandler) behind MockMvc standalone setup, hand-wired to the real
 * services and repositories over real Postgres. */
class CommissionFinanceHttpWiringIntegrationTest extends AbstractPostgresIntegrationTest {

    private final ObjectMapper json = new ObjectMapper();

    private TicketRepository tickets;
    private CommissionRepository commissions;
    private MockMvc commissionMvc;

    private long repId;
    private UserPrincipal accountActor;

    @BeforeEach
    void wire() {
        tickets = new TicketRepository(jdbc);
        commissions = new CommissionRepository(jdbc);
        AttachmentRepository attachments = new AttachmentRepository(jdbc);
        CommissionService commissionService = new CommissionService(
            commissions,
            new CommissionAttachmentRepository(jdbc),
            new CommissionCalculator(),
            new FileStorageService("/tmp/glr-http-wiring-test-uploads"),
            mock(AuditService.class),
            mock(NotificationService.class),
            tickets,
            attachments,
            new CeoApproverRepository(jdbc));

        commissionMvc = MockMvcBuilders
            .standaloneSetup(new CommissionController(commissionService, new SessionContext()))
            .setControllerAdvice(new ApiExceptionHandler()).build();

        EmployeeRepository employees = new EmployeeRepository(
            jdbc, new EmployeeReferenceRepository(jdbc), new EmployeeCodeGenerator(jdbc));
        repId = createEmployee(employees, "พนักงานขาย เอชทีทีพี", "hw-rep@glr.co.th", "SL", "เจ้าหน้าที่");
        accountActor = principal(createEmployee(employees, "บัญชี เอชทีทีพี", "hw-acct@glr.co.th", "ACCT", "เจ้าหน้าที่"), "account");
    }

    // ─────────────────────────────────────────────────────────────────────────────────────

    @Test
    void fromDeal_multipart_partNames_matchHrApi_andCreateSubmitted() throws Exception {
        long ticketId = dealWithItems(itemSpec(10, 4, 1000, 2));

        // EXACTLY the names hrApi.js createFromDeal appends to its FormData.
        MvcResult result = commissionMvc.perform(multipart("/api/commissions/from-deal")
                .file(new MockMultipartFile("invoiceAttachment", "invoice.pdf", "application/pdf", "pdf".getBytes()))
                .param("ticketId", String.valueOf(ticketId))
                .param("invoiceNumber", "INV-HW-0001")
                .param("invoiceDate", "2026-06-15")
                .param("grossAmount", "300000")
                .param("bankFees", "0")
                .param("suspenseVat", "0")
                .param("transportFee", "0")
                .param("cutFee", "0")
                .param("shortfall", "0")
                .param("withholdingTax", "0")
                .param("overpayment", "0")
                .session(session(accountActor)))
            .andReturn();

        assertThat(result.getResponse().getStatus()).as(result.getResponse().getContentAsString()).isEqualTo(200);
        JsonNode body = json.readTree(result.getResponse().getContentAsString());
        assertThat(body.path("commission").path("status").asText()).isEqualTo("SUBMITTED");
        assertThat(body.path("commission").path("invoiceDetails").path("invoiceNumber").asText())
            .isEqualTo("INV-HW-0001");
        long commissionId = body.path("commission").path("id").asLong();
        assertThat(jdbc.queryForObject("SELECT status FROM sales.commission_record WHERE commission_id = :id",
            Map.of("id", commissionId), String.class)).isEqualTo("SUBMITTED");

        // The list carries the linked งาน (code + customer) so every screen can show where the money came from.
        MvcResult listed = commissionMvc.perform(get("/api/commissions")
            .session(session(principal(repId, "sales")))).andReturn();
        assertThat(listed.getResponse().getStatus()).as(listed.getResponse().getContentAsString()).isEqualTo(200);
        JsonNode job = json.readTree(listed.getResponse().getContentAsString()).path("commissions").get(0).path("job");
        assertThat(job.path("ticketId").asLong()).isEqualTo(ticketId);
        assertThat(job.path("code").asText()).isEqualTo(tickets.findById(ticketId).orElseThrow().summary().code());
        assertThat(job.path("customerName").asText()).isEqualTo("ลูกค้าเอชทีทีพี");
        assertThat(job.path("projectName").isNull()).isTrue();

        // The invoice file is served inline to manager roles and refused to a rep.
        MvcResult file = commissionMvc.perform(get("/api/commissions/" + commissionId + "/invoice-file")
            .session(session(principal(accountActor.id(), "sales_manager")))).andReturn();
        assertThat(file.getResponse().getStatus()).isEqualTo(200);
        assertThat(file.getResponse().getContentAsByteArray()).isEqualTo("pdf".getBytes());
        assertThat(file.getResponse().getContentType()).isEqualTo("application/pdf");
        assertThat(file.getResponse().getHeader("Content-Disposition")).startsWith("inline");
        assertThat(commissionMvc.perform(get("/api/commissions/" + commissionId + "/invoice-file")
            .session(session(principal(repId, "sales")))).andReturn().getResponse().getStatus()).isEqualTo(403);
    }

    // fixtures

    private record ItemSpec(int qty, int qtyFromStock, int price, int weight) {}

    private static ItemSpec itemSpec(int qty, int qtyFromStock, int price, int weight) {
        return new ItemSpec(qty, qtyFromStock, price, weight);
    }

    /** A CLOSED_PAID deal owned by the rep, with priced, stock-declared, weighted items. */
    private long dealWithItems(ItemSpec... specs) {
        List<TicketItemRequest> requests = new ArrayList<>();
        int n = 0;
        for (ItemSpec spec : specs) {
            n++;
            requests.add(new TicketItemRequest("Brand" + n, "Model" + n, "สีขาว", null, "60x60", "Factory A",
                BigDecimal.valueOf(spec.qty()), null, "PIECE", null, null, null,
                BigDecimal.valueOf(spec.price()), "THB"));
        }
        long ticketId = tickets.create(
            new CreateTicketRequest("ดีลเอชทีทีพี", "NORMAL", "ลูกค้าเอชทีทีพี", null, null, null, null, null, requests),
            tickets.nextTicketCode(), repId, "พนักงานขาย เอชทีทีพี");
        tickets.updateSalesStage(ticketId, DealStage.CLOSED_PAID);
        List<TicketItemDto> items = tickets.findById(ticketId).orElseThrow().items();
        for (int i = 0; i < specs.length; i++) {
            jdbc.update("""
                UPDATE sales.ticket_item
                   SET approved_price = :price, qty_from_stock = :stock, weight_multiplier = :weight
                 WHERE item_id = :id
                """, new MapSqlParameterSource()
                    .addValue("price", BigDecimal.valueOf(specs[i].price()))
                    .addValue("stock", BigDecimal.valueOf(specs[i].qtyFromStock()))
                    .addValue("weight", specs[i].weight())
                    .addValue("id", items.get(i).id()));
        }
        return ticketId;
    }

    private static MockHttpSession session(UserPrincipal actor) {
        MockHttpSession session = new MockHttpSession();
        session.setAttribute(SessionContext.SESSION_USER_KEY, actor);
        return session;
    }

    private long createEmployee(EmployeeRepository employees, String name, String email, String divisionCode,
                                String positionTh) {
        return employees.create(new UpsertEmployeeRequest(
            null, null, name, null, null, null, null, null, null, null,
            email, null, divisionCode, divisionCode, divisionCode,
            positionTh, null, null, "ACT", new BigDecimal("30000"), null, null, null, null, null, null, null));
    }

    private static UserPrincipal principal(long employeeId, String role) {
        return new UserPrincipal(employeeId, role + "-hw@glr.co.th", role, role, employeeId, true,
            LocalDate.of(2020, 1, 1), false, null, false);
    }
}
