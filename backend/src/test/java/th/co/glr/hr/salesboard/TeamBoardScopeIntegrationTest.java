package th.co.glr.hr.salesboard;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIf;
import org.springframework.http.converter.json.JacksonJsonHttpMessageConverter;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiExceptionHandler;
import th.co.glr.hr.dealquotation.AbstractDealQuotationSlice2IntegrationTest;
import th.co.glr.hr.ticket.QuietRule;
import th.co.glr.hr.ticket.TicketController;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.json.JsonMapper;

/**
 * GET /api/sales/team-board (the งานทั้งหมด board for sales_manager / ceo) through the real controller, service,
 * repository and Postgres. Written wrong-way-round first: every other role is refused and receives no row, and a
 * sales rep cannot use it to reach another rep's deals. Annotated itself — @EnabledIf is not inherited.
 */
@EnabledIf(
    value = "th.co.glr.hr.support.PostgresTestSupport#isAvailable",
    disabledReason = "No TEST_DB_URL and no Docker available for Testcontainers Postgres")
class TeamBoardScopeIntegrationTest extends AbstractDealQuotationSlice2IntegrationTest {

    private static final String TEAM_BOARD = "/api/sales/team-board";

    private final ObjectMapper json = new ObjectMapper();
    private MockMvc mvc;

    @BeforeEach
    void wireHttp() {
        SessionContext sessions = new SessionContext();
        QuietRule quietRule = new QuietRule(jdbc, 14);
        VisitService visits = new VisitService(new VisitRepository(jdbc), ticketService,
            java.time.Clock.systemUTC());
        SalesBoardService board = new SalesBoardService(new SalesBoardRepository(jdbc, quietRule), quietRule,
            new th.co.glr.hr.auth.EmployeeAuthRepository(jdbc), visits, new CashRepository(jdbc));
        mvc = MockMvcBuilders
            .standaloneSetup(new SalesBoardController(board, sessions), new TicketController(ticketService, sessions))
            .setMessageConverters(new JacksonJsonHttpMessageConverter(JsonMapper.builder()
                .configure(DeserializationFeature.ACCEPT_EMPTY_STRING_AS_NULL_OBJECT, true)
                .build()))
            .setControllerAdvice(new ApiExceptionHandler())
            .build();
    }

    // ── refused: every role but sales_manager / ceo ──────────────────────────────

    @Test
    void everyNonManagerRoleIsRefusedAndGetsNoRows() throws Exception {
        deal(salesActor);
        deal(otherSalesActor);
        for (String role : List.of("import", "account", "hr", "warehouse", "qc", "employee", "division_manager")) {
            UserPrincipal other = actor(createEmployee("ผู้ใช้ " + role, role + "-team-board@glr.co.th", "ACC",
                "บัญชี", null), role);

            MvcResult result = perform(other);

            assertThat(result.getResponse().getStatus()).as("%s status", role).isEqualTo(403);
            assertThat(body(result)).as("%s body", role).doesNotContain("\"board\"").doesNotContain("ticketId");
        }
    }

    @Test
    void readAllFlagHoldersGetTheBoard_butUnflaggedAndImportStayRefused() throws Exception {
        long a = deal(salesActor);
        long b = deal(otherSalesActor);
        UserPrincipal flaggedWarehouse = actor(createEmployee("คลัง", "wh-flag-board@glr.co.th", "WH", "คลัง", null),
            "warehouse");
        UserPrincipal flaggedImport = actor(createEmployee("นำเข้า", "imp-flag-board@glr.co.th", "IMP", "นำเข้า", null),
            "import");
        UserPrincipal unflaggedHr = actor(createEmployee("บุคคล", "hr-noflag-board@glr.co.th", "HR", "บุคคล", null),
            "hr");
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'READ_ALL_SALES' FROM hr.employee WHERE employee_id IN (:a, :b, :c) ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING",
            java.util.Map.of("a", salesActor.id(), "b", flaggedWarehouse.id(), "c", flaggedImport.id()));

        // the flagged sales rep (role sales) and the flagged warehouse user both read the whole team
        assertThat(ids(ok(salesActor).get("board"))).containsExactlyInAnyOrder(a, b);
        assertThat(ids(ok(flaggedWarehouse).get("board"))).containsExactlyInAnyOrder(a, b);
        // not flagged, or flagged import (price-free whatever the flag says): still refused
        assertThat(perform(otherSalesActor).getResponse().getStatus()).isEqualTo(403);
        assertThat(perform(unflaggedHr).getResponse().getStatus()).isEqualTo(403);
        assertThat(perform(flaggedImport).getResponse().getStatus()).isEqualTo(403);
    }

    // ── allowed: the whole team's open deals, each with its owner ────────────────

    @Test
    void managerSeesEveryRepsOpenDeals_eachWithItsOwner() throws Exception {
        long a = deal(salesActor);
        long b = deal(otherSalesActor);
        long own = deal(salesManagerActor);

        JsonNode board = ok(salesManagerActor);

        assertThat(ids(board.get("board"))).containsExactlyInAnyOrder(a, b, own);
        assertThat(byId(board.get("board"), a).get("ownerId").asLong()).isEqualTo(salesActor.id());
        assertThat(byId(board.get("board"), b).get("ownerId").asLong()).isEqualTo(otherSalesActor.id());
        assertThat(byId(board.get("board"), b).get("ownerName").isNull()).isFalse();
        assertThat(board.get("quietDays").asInt()).isEqualTo(14);
    }

    // ── spec 0036: the finished date ─────────────────────────────────────────────

    @Test
    void everyRowCarriesTheDateItFinished_theTaxInvoiceDateFirst() throws Exception {
        long open = deal(salesActor);
        long delivered = deal(otherSalesActor);
        jdbc.update("UPDATE sales.ticket SET sales_stage = 'DELIVERED', stage_updated_at = TIMESTAMPTZ '2026-05-10 02:00:00+07' WHERE ticket_id = :id",
            java.util.Map.of("id", delivered));

        JsonNode board = ok(salesManagerActor).get("board");
        assertThat(byId(board, open).get("finishedOn").isNull()).isTrue();
        // no tax invoice: the Bangkok day of the last stage change (19:00 UTC the day before)
        assertThat(byId(board, delivered).get("finishedOn").asText()).isEqualTo("2026-05-10");

        jdbc.update("""
            INSERT INTO sales.delivery_request (ticket_id, round_no, status, invoice_number, invoice_date, invoice_total,
                                                recorded_amount, invoiced_at)
            VALUES (:t, 1, 'INVOICED', 'FX-FINISHED-1', DATE '2026-06-02', 0, 0, now())
            """, java.util.Map.of("t", delivered));
        assertThat(byId(ok(salesManagerActor).get("board"), delivered).get("finishedOn").asText()).isEqualTo("2026-06-02");

        // the ticket list serves the same date
        JsonNode list = okAt("/api/tickets", salesManagerActor).get("tickets");
        for (JsonNode t : list) {
            if (t.get("id").asLong() == delivered) {
                assertThat(t.get("finishedOn").asText()).isEqualTo("2026-06-02");
            } else if (t.get("id").asLong() == open) {
                assertThat(t.get("finishedOn").isNull()).isTrue();
            }
        }
    }

    @Test
    void aQuarterKeepsWhatIsNotFinishedPlusWhatFinishedInIt_andCountsTheOlderOnes() throws Exception {
        long open = deal(salesActor);
        long delivered = deal(otherSalesActor);
        jdbc.update("UPDATE sales.ticket SET sales_stage = 'DELIVERED', stage_updated_at = TIMESTAMPTZ '2026-05-10 02:00:00+07' WHERE ticket_id = :id",
            java.util.Map.of("id", delivered));

        // the quarter it finished in: both rows, nothing older
        JsonNode q2 = okAt(TEAM_BOARD + "?quarter=2026-Q2", salesManagerActor);
        assertThat(ids(q2.get("board"))).containsExactlyInAnyOrder(open, delivered);
        assertThat(q2.get("olderFinished").asInt()).isZero();
        // a later quarter: the open one stays however old, the delivered one is only counted
        JsonNode q4 = okAt(TEAM_BOARD + "?quarter=2026-Q4", salesManagerActor);
        assertThat(ids(q4.get("board"))).containsExactly(open);
        assertThat(q4.get("olderFinished").asInt()).isEqualTo(1);
        // no quarter: the whole board as before, and no count
        assertThat(ok(salesManagerActor).get("olderFinished").isNull()).isTrue();
        assertThat(perform(TEAM_BOARD + "?quarter=2026-Q5", salesManagerActor).getResponse().getStatus()).isEqualTo(400);

        // the งาน list cuts the same way, and the older ones are one request away
        JsonNode list = okAt("/api/tickets?fold=project&period=2026-Q4", salesManagerActor);
        assertThat(listIds(list)).contains(open).doesNotContain(delivered);
        assertThat(list.get("olderCount").asInt()).isEqualTo(1);
        assertThat(list.get("total").asInt()).isEqualTo(list.get("tickets").size());
        JsonNode older = okAt("/api/tickets?fold=project&period=2026-Q4&periodScope=older", salesManagerActor);
        assertThat(listIds(older)).containsExactly(delivered);
        JsonNode paged = okAt("/api/tickets?period=2026-Q4&periodScope=older", salesManagerActor);
        assertThat(listIds(paged)).containsExactly(delivered);
        assertThat(paged.get("total").asInt()).isEqualTo(1);
        assertThat(okAt("/api/tickets", salesManagerActor).get("olderCount").isNull()).isTrue();
        assertThat(perform("/api/tickets?period=nope", salesManagerActor).getResponse().getStatus()).isEqualTo(400);

        // ภาพรวมทีมขาย counts the same quarter, and compares with the one before
        JsonNode overview = okAt("/api/sales/team-overview?quarter=2026-Q3", salesManagerActor);
        int held = 0;
        for (JsonNode rep : overview.get("reps")) {
            held += rep.get("openDeals").asInt();
        }
        assertThat(held).isEqualTo(1);
        JsonNode stats = overview.get("quarterStats");
        assertThat(stats.get("delivered").get("count").asInt()).isZero();
        assertThat(stats.get("previousQuarter").asText()).isEqualTo("2026-Q2");
        assertThat(stats.get("previousDelivered").get("count").asInt()).isEqualTo(1);
        assertThat(stats.get("previousLost").get("count").asInt()).isZero();
        assertThat(okAt("/api/sales/team-overview", salesManagerActor).get("quarterStats").isNull()).isTrue();

        // a project is cut as ONE row: an open add-on order keeps its delivered root out of งานเก่า
        long addOn = deal(otherSalesActor);
        jdbc.update("UPDATE sales.ticket SET parent_ticket_id = :root, child_kind = 'ADD_ON' WHERE ticket_id = :id",
            java.util.Map.of("root", delivered, "id", addOn));
        JsonNode project = okAt("/api/tickets?fold=project&period=2026-Q4", salesManagerActor);
        assertThat(project.get("olderCount").asInt()).isZero();
        assertThat(project.get("tickets").size()).isEqualTo(2);
        assertThat(okAt("/api/tickets?fold=project&period=2026-Q4&periodScope=older", salesManagerActor).get("tickets").size()).isZero();
        // and the quarter figures no longer count that root as ended while its add-on is still work to do
        assertThat(okAt("/api/sales/team-overview?quarter=2026-Q3", salesManagerActor)
            .get("quarterStats").get("previousDelivered").get("count").asInt()).isZero();
    }

    // ── helpers ──────────────────────────────────────────────────────────────

    private JsonNode ok(UserPrincipal actor) throws Exception {
        return okAt(TEAM_BOARD, actor);
    }

    private JsonNode ok(String url, UserPrincipal actor) throws Exception {
        return okAt(url, actor);
    }

    private JsonNode okAt(String url, UserPrincipal actor) throws Exception {
        MvcResult result = perform(url, actor);
        String body = body(result);
        assertThat(result.getResponse().getStatus()).as(body).isEqualTo(200);
        return json.readTree(body);
    }

    private MvcResult perform(UserPrincipal actor) throws Exception {
        return perform(TEAM_BOARD, actor);
    }

    private MvcResult perform(String url, UserPrincipal actor) throws Exception {
        MockHttpSession session = new MockHttpSession();
        session.setAttribute(SessionContext.SESSION_USER_KEY, actor);
        return mvc.perform(get(url).session(session)).andReturn();
    }

    private static String body(MvcResult result) throws Exception {
        return result.getResponse().getContentAsString(StandardCharsets.UTF_8);
    }

    private static List<Long> listIds(JsonNode list) {
        List<Long> out = new ArrayList<>();
        list.get("tickets").forEach(t -> out.add(t.get("id").asLong()));
        return out;
    }

    private static List<Long> ids(JsonNode deals) {
        List<Long> out = new ArrayList<>();
        deals.forEach(d -> out.add(d.get("ticketId").asLong()));
        return out;
    }

    private static JsonNode byId(JsonNode deals, long id) {
        for (JsonNode d : deals) {
            if (d.get("ticketId").asLong() == id) {
                return d;
            }
        }
        throw new AssertionError("deal " + id + " not on the board");
    }
}
