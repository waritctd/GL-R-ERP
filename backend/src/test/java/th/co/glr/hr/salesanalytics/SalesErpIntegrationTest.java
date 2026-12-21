package th.co.glr.hr.salesanalytics;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiExceptionHandler;
import th.co.glr.hr.salesanalytics.SalesErpRepository.ErpCount;
import th.co.glr.hr.salesanalytics.SalesErpRepository.ErpInsightDto;
import th.co.glr.hr.salesanalytics.SalesErpRepository.ErpRep;
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;

/**
 * GET /api/sales-analytics/erp (spec 0020): every figure computed live from the sales tables, through the REAL
 * controller, service, repository and Postgres. The clock is fixed at Saturday 12 Dec 2026, 10:00 Bangkok, so "this
 * month" is Dec 2026 and "last month" Nov 2026. Every row is a synthetic fixture this test inserts itself (public repo).
 *
 * <p>The base fixture holds NO test deal and NO confirmed cancelled deal, so the two exclusion tests below are the only
 * ones that can go red when either exclusion is removed.
 */
class SalesErpIntegrationTest extends AbstractPostgresIntegrationTest {
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-12-12T03:00:00Z"), ZoneId.of("Asia/Bangkok"));
    private static final List<String> DENIED = List.of("sales", "hr", "account", "import", "warehouse", "qc", "employee");

    private long repA;
    private long repB;
    private long factory;
    private long d1, d2, d3, d4, d5, d6, d7, d8;
    private int seq;

    private SalesAnalyticsService service;

    @BeforeEach
    void fixture() {
        service = new SalesAnalyticsService(new SalesAnalyticsRepository(jdbc), new SalesErpRepository(jdbc),
            new ObjectMapper(), CLOCK);
        repA = employee("E-A", "เอ");
        repB = employee("E-B", "บี");
        factory = jdbc.queryForObject("""
            INSERT INTO price_catalog.factories (name, country, default_currency) VALUES ('Factory X', 'IT', 'EUR')
            RETURNING factory_id
            """, Map.of(), Long.class);

        // D1 (A): ordered in Nov (its FIRST confirmation; a second one in Dec does not move it), notice issued, unpaid.
        d1 = ticket("D1", "Hotel One", repA, "ORDER_RECEIVED", "ACTIVE", null, "DEPOSIT_NOTICE_ISSUED", "Studio X");
        long q1 = quotation(d1, "Q1", "APPROVED", "1000000", "2026-11-01T03:00:00Z");
        item(q1, "TILE", "equie", "300000");
        item(q1, "TILE", "Equipe", "300000");
        item(q1, "TILE", "Bode", "400000");
        event(d1, "CUSTOMER_CONFIRMED", "2026-11-11T03:00:00Z");
        event(d1, "CUSTOMER_CONFIRMED", "2026-12-05T03:00:00Z");
        activity(d1, "2026-12-01T03:00:00Z");
        long n1 = notice(d1, "N-1", "ISSUED", "2026-12-02", "535000");
        importRequest(d1, "ISSUED", "ORDERED", "Padana", "2026-10-13", "2026-09-13", "IR-1");

        // D2 (A): confirmed 30 Nov 18:30 UTC = 1 Dec 01:30 Bangkok -> THIS month (the UTC date says November).
        d2 = ticket("D2", "Condo Two", repA, "DEPOSIT_RECEIVED", "ACTIVE", null, "CUSTOMER_CONFIRMED", null);
        quotation(d2, "Q2", "SENT", "200000", "2026-11-24T18:30:00Z");
        event(d2, "CUSTOMER_CONFIRMED", "2026-11-30T18:30:00Z");
        notice(d2, null, "DRAFT", null, "214000");
        importRequest(d2, "SUPERSEDED", "ORDERED", "Padana", null, "2026-01-01", "IR-OLD");

        // D3 (B): confirmed 30 Nov 16:00 UTC = 30 Nov 23:00 Bangkok -> LAST month. Its notice has a receipt.
        d3 = ticket("D3", "Villa Three", repB, "DELIVERED", "ACTIVE", null, "FULLY_PAID", null);
        quotation(d3, "Q3", "SENT", "300000", "2026-11-28T16:00:00Z");
        event(d3, "CUSTOMER_CONFIRMED", "2026-11-30T16:00:00Z");
        long n3 = notice(d3, "N-3", "ISSUED", "2026-11-25", "321000");
        receipt(d3, n3, "321000");
        importRequest(d3, "ISSUED", "RECEIVED", "Bode", "2026-12-01", "2026-10-01", "IR-3");

        // D4 (B): the big open bid, two quotations (one superseded), activity 22 days ago counts, 41 days ago does not.
        d4 = ticket("D4", "Tower Four", repB, "QUOTE_BUYER", "ACTIVE", null, null, " Studio X ");
        quotation(d4, "Q4-OLD", "SUPERSEDED", "4800000", "2026-09-15T03:00:00Z");
        long q4 = quotation(d4, "Q4", "APPROVED", "5000000", "2026-10-01T03:00:00Z");
        item(q4, "TILE", "Overland", "5000000");
        item(q4, "PLAIN", "Overland", "123");
        item(q4, "TILE", null, "77");
        activity(d4, "2026-11-20T03:00:00Z");
        activity(d4, "2026-11-01T03:00:00Z");
        notice(d4, "N-4", "ISSUED", "2026-12-11", "100000");
        importRequest(d4, "ISSUED", "ORDERED", "equie", "2026-12-02", "2026-11-12", "IR-4");

        // D5 (A): an early lead, never quoted.
        d5 = ticket("D5", "Shop Five", repA, "LEAD_APPROACH", "ACTIVE", new BigDecimal("100000"), null, null);

        // D6 (B): lost on price after a quotation; a SENT quotation's TILE lines are not "approved brands".
        d6 = ticket("D6", "Office Six", repB, "NEGOTIATION", "CLOSED_LOST", null, null, "Design Y");
        long q6 = quotation(d6, "Q6", "SENT", "400000", "2026-09-01T03:00:00Z");
        item(q6, "TILE", "Overland", "400000");
        jdbc.update("UPDATE sales.ticket SET lost_reason = 'PRICE', lost_at = now() WHERE ticket_id = :t", Map.of("t", d6));

        // D7 (A): cancelled as a duplicate after a quotation, never confirmed.
        d7 = ticket("D7", "Duplicate Seven", repA, "QUOTE_OWNER", "CANCELLED", null, null, null);
        quotation(d7, "Q7", "SENT", "50000", "2026-09-02T03:00:00Z");
        jdbc.update("UPDATE sales.ticket SET cancel_reason = 'DUPLICATE_DEAL' WHERE ticket_id = :t", Map.of("t", d7));

        // D8 (B): ordered before the portal: an order this month, but never in the quote-to-order rate.
        d8 = ticket("D8", "Old Eight", repB, "DELIVERED", "ACTIVE", null, "FULLY_PAID", null);
        jdbc.update("UPDATE sales.ticket SET pre_portal = TRUE WHERE ticket_id = :t", Map.of("t", d8));
        quotation(d8, "Q8", "SENT", "70000", "2026-12-01T03:00:00Z");
        event(d8, "CUSTOMER_CONFIRMED", "2026-12-03T03:00:00Z");

        // A stock order with no deal, waiting at the factory.
        jdbc.update("""
            INSERT INTO sales.import_request (status, doc_number, issue_date, first_issued_date, import_step, issued_at, brand,
                                              factory_id, order_purpose, requester_id, purpose_note, wanted_by)
            VALUES ('ISSUED', 'IR-5', DATE '2026-12-07', DATE '2026-12-07', 'CONTACTED', TIMESTAMPTZ '2026-12-07T03:00:00Z',
                    'Bode', :f, 'STOCK', :r, 'stock', DATE '2027-01-31')
            """, Map.of("f", factory, "r", repA));
        assertThat(n1).isPositive();
    }

    // ---- figures -----------------------------------------------------------------------------------------------

    @Test
    void ordersByMonth_bucketTheFirstConfirmationByBangkokMonth_andSplitThisMonthFromLastMonthPerRep() {
        ErpInsightDto dto = service.erp();

        assertThat(dto.asOf()).isEqualTo(OffsetDateTime.now(CLOCK));
        assertThat(dto.ordersByMonth()).hasSize(2);
        assertThat(dto.ordersByMonth().get(0).month()).isEqualTo("2026-11");
        assertThat(dto.ordersByMonth().get(0).n()).isEqualTo(2);                       // D1 + D3
        money(dto.ordersByMonth().get(0).value(), "1300000");
        assertThat(dto.ordersByMonth().get(1).month()).isEqualTo("2026-12");
        assertThat(dto.ordersByMonth().get(1).n()).isEqualTo(2);                       // D2 + D8
        money(dto.ordersByMonth().get(1).value(), "270000");

        ErpRep a = rep(dto, repA);
        ErpRep b = rep(dto, repB);
        assertThat(a.repName()).isEqualTo("เอ");
        count(a.ordersThisMonth(), 1, "200000");    // D2: 1 Dec Bangkok, although 30 Nov in UTC
        count(a.ordersLastMonth(), 1, "1000000");   // D1: first confirmation in Nov, the Dec repeat ignored
        count(b.ordersThisMonth(), 1, "70000");     // D8
        count(b.ordersLastMonth(), 1, "300000");    // D3: 30 Nov 23:00 Bangkok stays in Nov
    }

    @Test
    void repRows_pipelineMoneyToCollectActivityAndQuotedOrdered() {
        ErpInsightDto dto = service.erp();
        assertThat(dto.reps()).extracting(ErpRep::repId).containsExactlyInAnyOrder(repA, repB);

        ErpRep a = rep(dto, repA);
        count(a.pipeline(), 3, "1300000");          // D1, D2, D5 (D7 cancelled)
        count(a.toCollect(), 2, "1200000");         // D1 notice issued + D2 confirmed without a notice
        count(a.awaitingNotice(), 1, "200000");
        count(a.awaitingDeposit(), 1, "1000000");
        assertThat(a.activity30d()).isEqualTo(1);
        assertThat(a.quoted()).isEqualTo(3);        // D1, D2, D7
        assertThat(a.ordered()).isEqualTo(2);       // D1, D2

        ErpRep b = rep(dto, repB);
        count(b.pipeline(), 3, "5370000");          // D3, D4, D8
        count(b.toCollect(), 0, "0");
        assertThat(b.activity30d()).isEqualTo(1);   // 20 Nov counts, 1 Nov does not
        assertThat(b.quoted()).isEqualTo(3);        // D3, D4, D6 (D8 is pre-portal)
        assertThat(b.ordered()).isEqualTo(1);       // D3
    }

    @Test
    void conversion_quotedOrderedMedianDaysQuotesPerDealAndLostOrCancelled() {
        var c = service.erp().conversion();
        assertThat(c.quoted()).isEqualTo(6);                       // D1 D2 D3 D4 D6 D7; D8 pre-portal is out
        assertThat(c.ordered()).isEqualTo(3);                      // D1 D2 D3
        assertThat(c.medianDays()).isEqualTo(6.0);                 // 10, 6, 2 days from first quotation
        assertThat(c.quotesPerDeal()).isCloseTo(7.0 / 6, org.assertj.core.data.Offset.offset(0.001));
        assertThat(c.lostOrCancelled()).isEqualTo(2);              // D6 lost, D7 cancelled
    }

    @Test
    void stageForecast_weightsOpenDealsByStage() {
        var stages = service.erp().stages();
        assertThat(stages).extracting(s -> s.stage())
            .containsExactly("LEAD_APPROACH", "QUOTE_BUYER", "ORDER_RECEIVED", "DEPOSIT_RECEIVED", "DELIVERED");
        var lead = stages.get(0);
        assertThat(lead.n()).isEqualTo(1);
        money(lead.weight(), "0.05");
        money(lead.weighted(), "5000");
        var bid = stages.get(1);
        money(bid.value(), "5000000");
        money(bid.weight(), "0.40");
        money(bid.weighted(), "2000000");
        var delivered = stages.get(4);
        assertThat(delivered.n()).isEqualTo(2);                    // D3 + D8
        money(delivered.weight(), "0.90");
        money(delivered.weighted(), "333000");
    }

    @Test
    void stageWeights_followTheApprovedSteps() {
        Function<String, String> w = s -> SalesErpRepository.STAGE_WEIGHTS.get(s).toPlainString();
        assertThat(List.of("LEAD_APPROACH", "PRESENTATION", "SPEC_APPROVED", "QUOTE_DESIGN_SIDE", "QUOTE_OWNER",
                "OWNER_SIGNOFF", "AWAITING_BUYER", "QUOTE_BUYER", "NEGOTIATION", "ORDER_RECEIVED", "DEPOSIT_RECEIVED",
                "PROCUREMENT", "DELIVERY_SCHEDULING", "DELIVERED", "CLOSED_PAID").stream().map(w).toList())
            .containsExactly("0.05", "0.05", "0.10", "0.20", "0.30", "0.30", "0.30", "0.40", "0.40", "0.90", "0.90",
                "0.90", "0.90", "0.90", "0.90");
    }

    @Test
    void brandsLostCancelledTopDealsAndDesigners() {
        ErpInsightDto dto = service.erp();

        assertThat(dto.brands()).extracting(b -> b.brand()).containsExactly("Overland", "Equipe", "Bode");
        assertThat(dto.brands().get(0).lines()).isEqualTo(1);      // the PLAIN line and the SENT quotation are out
        money(dto.brands().get(0).value(), "5000000");
        assertThat(dto.brands().get(1).lines()).isEqualTo(2);      // "equie" + "Equipe" normalised together
        money(dto.brands().get(1).value(), "600000");

        assertThat(dto.lost()).hasSize(1);
        assertThat(dto.lost().get(0).reason()).isEqualTo("PRICE");
        assertThat(dto.lost().get(0).n()).isEqualTo(1);
        money(dto.lost().get(0).value(), "400000");
        assertThat(dto.cancelled()).hasSize(1);
        assertThat(dto.cancelled().get(0).reason()).isEqualTo("DUPLICATE_DEAL");
        assertThat(dto.cancelled().get(0).n()).isEqualTo(1);

        assertThat(dto.topDeals()).extracting(t -> t.code()).containsExactly("D4", "D1", "D3", "D2", "D5");
        assertThat(dto.topDeals().get(0).title()).isEqualTo("Tower Four");
        assertThat(dto.topDeals().get(0).repName()).isEqualTo("บี");
        assertThat(dto.topDeals().get(0).stage()).isEqualTo("QUOTE_BUYER");

        assertThat(dto.designers()).extracting(d -> d.name()).containsExactly("Studio X", "Design Y");
        assertThat(dto.designers().get(0).deals()).isEqualTo(2);
        money(dto.designers().get(0).openValue(), "6000000");
        money(dto.designers().get(0).orderedValue(), "1000000");
        money(dto.designers().get(1).openValue(), "0");
        assertThat(dto.openDeals()).isEqualTo(6);
        assertThat(dto.openDealsWithDesigner()).isEqualTo(2);
    }

    @Test
    void moneyByPaymentStep_andUnpaidNotices_aNoticeWithAReceiptIsNotUnpaid() {
        ErpInsightDto dto = service.erp();

        assertThat(dto.money()).extracting(m -> m.paymentStatus()).containsExactly(
            "CUSTOMER_CONFIRMED", "DEPOSIT_NOTICE_ISSUED", "DEPOSIT_PAID", "AWAITING_FINAL_PAYMENT", "FULLY_PAID");
        assertThat(dto.money()).extracting(m -> m.n()).containsExactly(1L, 1L, 0L, 0L, 2L);
        money(dto.money().get(4).value(), "370000");

        assertThat(dto.unpaidNotices()).extracting(n -> n.docNumber()).containsExactly("N-1", "N-4");
        assertThat(dto.unpaidNotices().get(0).days()).isEqualTo(10);
        assertThat(dto.unpaidNotices().get(0).repName()).isEqualTo("เอ");
        money(dto.unpaidNotices().get(0).totalPayable(), "535000");
        assertThat(dto.unpaidNoticeCount()).isEqualTo(2);
        money(dto.unpaidNoticeTotal(), "635000");
    }

    @Test
    void importsByStep_andBrandsWaitingLongest_aSupersededRequestIsNotCounted() {
        ErpInsightDto dto = service.erp();

        assertThat(dto.imports()).extracting(i -> i.step()).containsExactly(
            "CONTACTED", "ORDERED", "IN_TRANSIT", "AWAITING_CUSTOMS", "PICKED_UP", "RECEIVED");
        assertThat(dto.imports()).extracting(i -> i.n()).containsExactly(1L, 2L, 0L, 0L, 0L, 1L);
        assertThat(dto.imports().get(0).avgDays()).isEqualTo(5.0);      // issued 7 Dec, no step date
        assertThat(dto.imports().get(1).avgDays()).isEqualTo(35.0);     // 60 and 10 days
        assertThat(dto.imports().get(5).avgDays()).isNull();

        assertThat(dto.waitingBrands()).extracting(w -> w.brand()).containsExactly("Padana", "Equipe", "Bode");
        assertThat(dto.waitingBrands()).extracting(w -> w.oldestDays()).containsExactly(90, 30, 5);
        assertThat(dto.waitingBrands().get(0).n()).isEqualTo(1);        // the superseded Padana request is out
    }

    // ---- wrong way round ---------------------------------------------------------------------------------------

    @Test
    void testDeals_areExcludedFromEveryFigure() {
        ErpInsightDto before = service.erp();

        long testRep = employee("E-T", "ที");
        // By name, owned by a real rep: it touches orders, conversion, stages, brands, top deals, designers, money,
        // notices, activity and imports.
        long t1 = ticket("T1", "Test showroom", repA, "QUOTE_BUYER", "ACTIVE", null, "CUSTOMER_CONFIRMED", "Studio X");
        long tq = quotation(t1, "TQ1", "APPROVED", "9000000", "2026-11-02T03:00:00Z");
        item(tq, "TILE", "Overland", "9000000");
        event(t1, "CUSTOMER_CONFIRMED", "2026-12-05T03:00:00Z");
        activity(t1, "2026-12-10T03:00:00Z");
        notice(t1, "TN-1", "ISSUED", "2026-12-01", "9630000");
        importRequest(t1, "ISSUED", "ORDERED", "Padana", null, "2025-01-01", "TIR-1");
        // By name, owned by a rep who has only test deals: the rep must not get a row.
        long t2 = ticket("T2", "DEMO lost", testRep, "NEGOTIATION", "CLOSED_LOST", new BigDecimal("777"), null, "Design Z");
        quotation(t2, "TQ2", "SENT", "777", "2026-09-01T03:00:00Z");
        jdbc.update("UPDATE sales.ticket SET lost_reason = 'LEAD_TIME', lost_at = now() WHERE ticket_id = :t", Map.of("t", t2));
        // By the manual flag, with an innocent name.
        long t3 = ticket("T3", "งานโชว์รูม", testRep, "QUOTE_OWNER", "CANCELLED", new BigDecimal("888"), null, null);
        jdbc.update("UPDATE sales.ticket SET cancel_reason = 'NO_REAL_PROJECT' WHERE ticket_id = :t", Map.of("t", t3));
        jdbc.update("INSERT INTO analytics.test_deal (ticket_id, reason) VALUES (:t, 'showroom')", Map.of("t", t3));

        ErpInsightDto after = service.erp();

        assertThat(after.reps()).extracting(ErpRep::repId).doesNotContain(testRep);
        assertThat(after).usingRecursiveComparison()
            .withComparatorForType(BigDecimal::compareTo, BigDecimal.class)
            .isEqualTo(before);
    }

    @Test
    void aCancelledDeal_isNeverAnOrder_evenWithAConfirmation() {
        ErpInsightDto before = service.erp();

        long c = ticket("C9", "Cancelled Nine", repA, "ORDER_RECEIVED", "CANCELLED", null, null, "Studio X");
        quotation(c, "QC9", "SENT", "650000", "2026-11-20T03:00:00Z");
        event(c, "CUSTOMER_CONFIRMED", "2026-12-04T03:00:00Z");
        jdbc.update("UPDATE sales.ticket SET cancel_reason = 'OTHER' WHERE ticket_id = :t", Map.of("t", c));

        ErpInsightDto after = service.erp();

        assertThat(after.ordersByMonth()).usingRecursiveComparison()
            .withComparatorForType(BigDecimal::compareTo, BigDecimal.class).isEqualTo(before.ordersByMonth());
        assertThat(rep(after, repA).ordersThisMonth()).usingRecursiveComparison()
            .withComparatorForType(BigDecimal::compareTo, BigDecimal.class).isEqualTo(rep(before, repA).ordersThisMonth());
        assertThat(rep(after, repA).ordered()).isEqualTo(rep(before, repA).ordered());
        assertThat(after.conversion().ordered()).isEqualTo(before.conversion().ordered());
        assertThat(after.conversion().quoted()).isEqualTo(before.conversion().quoted() + 1);
        assertThat(after.conversion().lostOrCancelled()).isEqualTo(before.conversion().lostOrCancelled() + 1);
        money(after.designers().get(0).orderedValue(), "1000000");
    }

    // ---- who may read it ---------------------------------------------------------------------------------------

    @Test
    void onlyCeoAndSalesManagerMayRead_everyOtherRoleIsForbidden() throws Exception {
        MockMvc mvc = MockMvcBuilders.standaloneSetup(new SalesAnalyticsController(service, new SessionContext()))
            .setControllerAdvice(new ApiExceptionHandler())
            .build();
        for (String role : List.of("ceo", "sales_manager")) {
            mvc.perform(get("/api/sales-analytics/erp").session(session(role)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.conversion.quoted").value(6))
                .andExpect(jsonPath("$.reps.length()").value(2));
        }
        for (String role : DENIED) {
            mvc.perform(get("/api/sales-analytics/erp").session(session(role))).andExpect(status().isForbidden());
        }
        mvc.perform(get("/api/sales-analytics/erp")).andExpect(status().isUnauthorized());
    }

    // ---- helpers -----------------------------------------------------------------------------------------------

    private static void money(BigDecimal actual, String expected) {
        assertThat(actual).isEqualByComparingTo(expected);
    }

    private static void count(ErpCount c, long n, String value) {
        assertThat(c.n()).isEqualTo(n);
        money(c.value(), value);
    }

    private static ErpRep rep(ErpInsightDto dto, long id) {
        return dto.reps().stream().filter(r -> r.repId() == id).findFirst().orElseThrow();
    }

    private MockHttpSession session(String role) {
        MockHttpSession s = new MockHttpSession();
        s.setAttribute(SessionContext.SESSION_USER_KEY,
            new UserPrincipal(repA, role + "@glr.co.th", "Test User", role, repA,
                true, LocalDate.of(2020, 1, 1), false, repA, false));
        return s;
    }

    private long employee(String code, String nick) {
        return jdbc.queryForObject("INSERT INTO hr.employee (employee_code, nickname) VALUES (:c, :n) RETURNING employee_id",
            Map.of("c", code, "n", nick), Long.class);
    }

    private long ticket(String code, String title, long owner, String stage, String lifecycle, BigDecimal estimated,
                        String paymentStatus, String designer) {
        return jdbc.queryForObject("""
            INSERT INTO sales.ticket (code, title, created_by, sales_stage, lifecycle, estimated_value, payment_status, designer_name)
            VALUES (:c, :t, :o, :s, :l, :e, :p, :d) RETURNING ticket_id
            """, new MapSqlParameterSource("c", code).addValue("t", title).addValue("o", owner).addValue("s", stage)
            .addValue("l", lifecycle).addValue("e", estimated).addValue("p", paymentStatus).addValue("d", designer), Long.class);
    }

    private long quotation(long ticketId, String number, String status, String total, String issuedAt) {
        return jdbc.queryForObject("""
            INSERT INTO sales.quotation (ticket_id, number, issued_by, issued_at, doc_status, total_amount, document_language,
                                         quotation_version)
            VALUES (:t, :n, :i, CAST(:at AS timestamptz), :s, :a, 'TH',
                    (SELECT count(*) + 1 FROM sales.quotation WHERE ticket_id = :t)) RETURNING quotation_id
            """, new MapSqlParameterSource("t", ticketId).addValue("n", number).addValue("i", repA).addValue("at", issuedAt)
            .addValue("s", status).addValue("a", new BigDecimal(total)), Long.class);
    }

    private void item(long quotationId, String lineType, String brand, String amount) {
        jdbc.update("""
            INSERT INTO sales.quotation_item (quotation_id, seq, line_type, brand, unit_price, amount)
            VALUES (:q, :seq, :lt, :b, :a, :a)
            """, new MapSqlParameterSource("q", quotationId).addValue("seq", ++seq).addValue("lt", lineType)
            .addValue("b", brand).addValue("a", new BigDecimal(amount)));
    }

    private void event(long ticketId, String kind, String at) {
        jdbc.update("""
            INSERT INTO sales.ticket_event (ticket_id, actor_id, kind, created_at) VALUES (:t, :a, :k, CAST(:at AS timestamptz))
            """, Map.of("t", ticketId, "a", repA, "k", kind, "at", at));
    }

    private void activity(long ticketId, String createdAt) {
        jdbc.update("""
            INSERT INTO sales.deal_activity (ticket_id, activity_date, kind, created_by_id, created_at)
            VALUES (:t, CAST(CAST(:at AS timestamptz) AS date), 'CALL', :a, CAST(:at AS timestamptz))
            """, Map.of("t", ticketId, "a", repA, "at", createdAt));
    }

    private long notice(long ticketId, String docNumber, String status, String issueDate, String total) {
        return jdbc.queryForObject("""
            INSERT INTO sales.deposit_notice (ticket_id, version, doc_number, issue_date, status, customer_name, total_payable)
            VALUES (:t, (SELECT count(*) + 1 FROM sales.deposit_notice WHERE ticket_id = :t), :n, CAST(:d AS date), :s,
                    'ลูกค้า ก', :a)
            RETURNING deposit_notice_id
            """, new MapSqlParameterSource("t", ticketId).addValue("n", docNumber).addValue("d", issueDate)
            .addValue("s", status).addValue("a", new BigDecimal(total)), Long.class);
    }

    private void receipt(long ticketId, long noticeId, String amount) {
        jdbc.update("""
            INSERT INTO sales.payment_receipt (ticket_id, kind, amount, recorded_by, deposit_notice_id)
            VALUES (:t, 'DEPOSIT', :a, :r, :n)
            """, Map.of("t", ticketId, "a", new BigDecimal(amount), "r", repA, "n", noticeId));
    }

    private void importRequest(long ticketId, String status, String step, String brand, String stepAt, String firstIssued,
                               String docNumber) {
        jdbc.update("""
            INSERT INTO sales.import_request (ticket_id, status, doc_number, issue_date, first_issued_date, import_step,
                                              import_step_at, issued_at, brand, factory_id)
            VALUES (:t, :s, :doc, CAST(:fi AS date), CAST(:fi AS date), :step, CAST(:at AS date),
                    CAST(:fi AS date)::timestamp AT TIME ZONE 'Asia/Bangkok', :b, :f)
            """, new MapSqlParameterSource("t", ticketId).addValue("s", status).addValue("doc", docNumber)
            .addValue("fi", firstIssued).addValue("step", step).addValue("at", stepAt).addValue("b", brand)
            .addValue("f", factory));
    }
}
