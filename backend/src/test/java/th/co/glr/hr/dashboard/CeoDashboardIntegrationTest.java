package th.co.glr.hr.dashboard;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.TemporalAdjusters;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import th.co.glr.hr.salesanalytics.SalesErpRepository;
import th.co.glr.hr.salesboard.CashRepository;
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;
import th.co.glr.hr.ticket.CreateTicketRequest;
import th.co.glr.hr.ticket.TicketRepository;

/** GET /api/dashboard/ceo's figures against real SQL (spec 0039). */
class CeoDashboardIntegrationTest extends AbstractPostgresIntegrationTest {
    private static final ZoneId BKK = ZoneId.of("Asia/Bangkok");
    private static final LocalDate TODAY = LocalDate.now(BKK);

    private TicketRepository tickets;
    private long repId;

    @BeforeEach
    void seed() {
        tickets = new TicketRepository(jdbc);
        long divisionId = jdbc.queryForObject(
            "INSERT INTO hr.division (source_code, name_th) VALUES ('SA-CE', 'Sales CE') RETURNING division_id", Map.of(), Long.class);
        repId = jdbc.queryForObject("""
            INSERT INTO hr.employee (employee_code, first_name_th, division_id, is_active)
            VALUES ('EMP-CE', 'EMP-CE', :d, TRUE) RETURNING employee_id""", Map.of("d", divisionId), Long.class);
    }

    private CeoDashboardDto overview(LocalDate moneyFrom) {
        CashRepository cash = new CashRepository(jdbc, moneyFrom);
        return new CeoDashboardService(new CeoDashboardRepository(jdbc, cash), new DashboardRepository(jdbc, moneyFrom), cash,
            new SalesErpRepository(jdbc)).overview();
    }

    @Test
    void agesReceivablesByDaysPastDue_andTheBucketsAddUpToTheFinanceTotal() {
        creditDeal(10); // due in 20 days
        creditDeal(33); // 3 days late, so also newly overdue
        creditDeal(75); // 45 days late
        long oldest = creditDeal(120); // 90 days late

        CeoDashboardDto.Receivables r = overview(null).receivables();

        assertThat(List.of(r.notDue(), r.days1to30(), r.days31to60(), r.over60(), r.newlyOverdue()))
            .allSatisfy(b -> {
                assertThat(b.n()).isEqualTo(1);
                assertThat(b.value()).isEqualByComparingTo("107000");
            });
        assertThat(r.notDue().value().add(r.days1to30().value()).add(r.days31to60().value()).add(r.over60().value()))
            .isEqualByComparingTo(new DashboardRepository(jdbc).financeOutstanding());
        assertThat(r.oldest().ticketId()).isEqualTo(oldest);
        assertThat(r.oldest().days()).isEqualTo(90);
    }

    /** Owner, 2026-12-30: a งาน worth 0 to 1 baht is a test. It is not counted or named; one with no value yet still is. */
    @Test
    void leavesOutJobsWorthOneBahtOrLess() {
        long test = creditDeal(120, "1.00");
        long real = creditDeal(60);
        for (String value : new String[] {"0", "1", "1.01"}) {
            jdbc.update("UPDATE sales.ticket SET imported_value = :v WHERE ticket_id = :id",
                new MapSqlParameterSource("v", new BigDecimal(value)).addValue("id", deal()));
        }
        deal(); // no value entered

        long named = creditDeal(120); // a test by its name, whatever it is worth
        jdbc.update("UPDATE sales.ticket SET title = 'ทดสอบ' WHERE ticket_id = :id", Map.of("id", named));
        expected(named, TODAY.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY)), "5000", "0");

        CeoDashboardDto o = overview(null);
        assertThat(o.receivables().over60().n()).isZero();
        assertThat(o.receivables().over60().value()).isZero();
        assertThat(o.expected().weeks().get(0).n()).isZero();
        assertThat(o.receivables().oldest().ticketId()).isEqualTo(real).isNotEqualTo(test);
        assertThat(o.expected().noDate().n()).isEqualTo(1);
        long open = new SalesErpRepository(jdbc).compute(TODAY, java.time.OffsetDateTime.now(BKK)).openDeals();
        assertThat(open).isEqualTo(3); // the 107,000 one, the 1.01 one and the one with no value
    }

    @Test
    void totalsCashByMonth_andHidesMonthsBeforeTheCutoff() {
        long id = deal();
        LocalDate thisMonth = TODAY.withDayOfMonth(1);
        LocalDate lastMonth = thisMonth.minusMonths(1);
        receipt(id, "DEPOSIT", "500", TODAY);
        receipt(id, "ADJUSTMENT", "100", TODAY);
        receipt(id, "DEPOSIT", "700", lastMonth);
        receipt(id, "DEPOSIT", "9999", thisMonth.minusMonths(6)); // older than the six months shown

        CeoDashboardDto.Cash cash = overview(null).cash();
        assertThat(cash.months()).hasSize(6);
        assertThat(cash.months().get(5).received()).isEqualByComparingTo("400");
        assertThat(cash.months().get(4).received()).isEqualByComparingTo("700");
        assertThat(cash.months().get(0).received()).isEqualByComparingTo("0");
        assertThat(cash.lastMonthToDate()).isEqualByComparingTo("700");

        CeoDashboardDto.Cash cut = overview(thisMonth).cash();
        assertThat(cut.months()).singleElement().satisfies(m -> assertThat(m.month()).isEqualTo(thisMonth.toString().substring(0, 7)));
        assertThat(cut.lastMonthToDate()).isNull();
    }

    @Test
    void splitsExpectedMoneyIntoWeeksLateAndNoDate() {
        LocalDate monday = TODAY.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        expected(creditDeal(1), monday, "1000", "400");
        expected(creditDeal(1), monday.plusWeeks(3), "2000", "0");
        expected(creditDeal(1), monday.minusWeeks(1), "300", "0");
        long lost = creditDeal(1);
        expected(lost, monday, "5555", "0");
        jdbc.update("UPDATE sales.ticket SET lifecycle = 'CLOSED_LOST' WHERE ticket_id = :id", Map.of("id", lost));
        creditDeal(1); // owes 107,000 with no week given

        CeoDashboardDto.ExpectedReceipts e = overview(null).expected();
        assertThat(e.weeks()).extracting(CeoDashboardDto.ExpectedWeek::n).containsExactly(1L, 0L, 0L, 1L);
        assertThat(e.weeks().get(0).value()).isEqualByComparingTo("600");
        assertThat(e.weeks().get(3).value()).isEqualByComparingTo("2000");
        assertThat(e.late().value()).isEqualByComparingTo("300");
        assertThat(e.noDate().n()).isEqualTo(1);
        assertThat(e.noDate().value()).isEqualByComparingTo("107000");
    }

    @Test
    void countsTheOtherDepartments() {
        long id = creditDeal(1);
        jdbc.update("""
            INSERT INTO sales.delivery_request (ticket_id, round_no, status, planned_ship_date, forwarded_at)
            VALUES (:id, 1, 'FORWARDED', :today, now() - interval '3 days')""", new MapSqlParameterSource("id", id).addValue("today", TODAY));
        long factory = jdbc.queryForObject("""
            INSERT INTO price_catalog.factories (name, country, default_currency) VALUES ('Factory CE', 'IT', 'EUR')
            RETURNING factory_id""", Map.of(), Long.class);
        for (int days : new int[] {45, 60}) {
            jdbc.update("""
                INSERT INTO sales.import_request (ticket_id, status, doc_number, issue_date, first_issued_date, issued_at, import_step,
                                                  import_step_at, brand, factory_id)
                VALUES (:id, 'ISSUED', :no, :at, :at, now(), 'ORDERED', :at, 'TEST', :f)""", new MapSqlParameterSource("id", deal())
                .addValue("no", "IR-CE-" + days).addValue("at", TODAY.minusDays(days)).addValue("f", factory));
        }
        leave("APPROVED");

        CeoDashboardDto.Operations o = overview(null).operations();
        assertThat(o.lateImports()).isEqualTo(1);
        assertThat(o.oldestImportDays()).isEqualTo(60);
        assertThat(o.deliveriesPlannedThisWeek()).isEqualTo(1);
        assertThat(o.deliveriesDoneThisWeek()).isZero();
        assertThat(o.taxInvoicesWaiting()).isEqualTo(1);
        assertThat(o.oldestTaxInvoiceDays()).isEqualTo(3);
        assertThat(o.onLeaveToday()).isEqualTo(1);
    }

    private long deal() {
        return tickets.create(new CreateTicketRequest("โครงการตัวอย่าง", "NORMAL", "ลูกค้าตัวอย่าง", null, null, null, null, null, List.of()),
            tickets.nextTicketCode(), repId, "EMP-CE");
    }

    /** Payable 107,000 on 30 days' credit, fully delivered {@code daysAgo} days ago. */
    private long creditDeal(int daysAgo) {
        return creditDeal(daysAgo, "100000.00");
    }

    private long creditDeal(int daysAgo, String subtotal) {
        long id = deal();
        long q = tickets.createQuotation(id, "QT-CE-" + id, repId, new BigDecimal(subtotal)).id();
        jdbc.update("UPDATE sales.quotation SET doc_status = 'ACCEPTED', remainder_mode = 'CREDIT', credit_days = 30 WHERE quotation_id = :q",
            Map.of("q", q));
        tickets.updateSalesStage(id, "DELIVERED");
        tickets.updatePaymentStatusUnchecked(id, "AWAITING_FINAL_PAYMENT");
        jdbc.update("UPDATE sales.ticket SET status = 'quotation_issued', fulfillment_status = 'FULLY_DELIVERED' WHERE ticket_id = :id", Map.of("id", id));
        jdbc.update("INSERT INTO sales.delivery_record (ticket_id, source, delivered_at, delivered_by) VALUES (:id, 'WAREHOUSE', :at, :by)",
            new MapSqlParameterSource("id", id).addValue("at", noon(TODAY.minusDays(daysAgo))).addValue("by", repId));
        return id;
    }

    private void receipt(long id, String kind, String amount, LocalDate day) {
        jdbc.update("""
            INSERT INTO sales.payment_receipt (ticket_id, kind, amount, currency, received_at, recorded_by, receipt_ref)
            VALUES (:id, :kind, :a, 'THB', :at, :by, :ref)""", new MapSqlParameterSource("id", id).addValue("kind", kind)
            .addValue("a", new BigDecimal(amount)).addValue("at", noon(day)).addValue("by", repId)
            .addValue("ref", "CE-" + kind + "-" + amount));
    }

    private void expected(long id, LocalDate week, String amount, String received) {
        jdbc.update("""
            INSERT INTO sales.expected_payment (ticket_id, kind, status, expected_week, amount, received_amount, created_by)
            VALUES (:id, 'BALANCE', 'OPEN', :w, :a, :r, :by)""", new MapSqlParameterSource("id", id).addValue("w", week)
            .addValue("a", new BigDecimal(amount)).addValue("r", new BigDecimal(received)).addValue("by", repId));
    }

    private void leave(String status) {
        jdbc.update("""
            INSERT INTO hr.leave_request (employee_id, leave_type_code, start_date, end_date, total_days, quota_year, reason, status,
                                          quota_remaining_before, quota_remaining_after)
            VALUES (:e, (SELECT min(leave_type_code) FROM hr.leave_type), :d, :d, 1, :y, 'ทดสอบ', :s, 6, 5)""",
            new MapSqlParameterSource("e", repId).addValue("d", TODAY).addValue("y", TODAY.getYear()).addValue("s", status));
    }

    private static Timestamp noon(LocalDate day) {
        return Timestamp.from(day.atTime(12, 0).atZone(BKK).toInstant());
    }
}
