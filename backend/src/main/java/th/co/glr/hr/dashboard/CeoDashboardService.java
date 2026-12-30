package th.co.glr.hr.dashboard;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.YearMonth;
import java.time.ZoneId;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import th.co.glr.hr.dashboard.CeoDashboardDto.Bucket;
import th.co.glr.hr.salesanalytics.SalesErpRepository;
import th.co.glr.hr.salesboard.CashRepository;

/** ภาพรวมผู้บริหาร's own figures (spec 0039). Read only; the controller lets the CEO in and nobody else. */
@Service
public class CeoDashboardService {
    private static final ZoneId BUSINESS_ZONE = ZoneId.of("Asia/Bangkok");
    private static final int CASH_MONTHS = 6;
    private static final int EXPECTED_WEEKS = 4;
    private static final int LATE_IMPORT_DAYS = 45;
    private static final int NEWLY_OVERDUE_DAYS = 7;

    private final CeoDashboardRepository ceo;
    private final DashboardRepository dashboard;
    private final CashRepository cash;
    private final SalesErpRepository erp;
    private final Clock clock;

    @Autowired
    public CeoDashboardService(CeoDashboardRepository ceo, DashboardRepository dashboard, CashRepository cash, SalesErpRepository erp) {
        this(ceo, dashboard, cash, erp, Clock.system(BUSINESS_ZONE));
    }

    CeoDashboardService(CeoDashboardRepository ceo, DashboardRepository dashboard, CashRepository cash, SalesErpRepository erp, Clock clock) {
        this.ceo = ceo;
        this.dashboard = dashboard;
        this.cash = cash;
        this.erp = erp;
        this.clock = clock;
    }

    public CeoDashboardDto overview() {
        OffsetDateTime now = OffsetDateTime.now(clock.withZone(BUSINESS_ZONE));
        LocalDate today = now.toLocalDate();
        LocalDate lastMonth = today.withDayOfMonth(1).minusMonths(1);
        LocalDate sameDayLastMonth = lastMonth.withDayOfMonth(Math.min(today.getDayOfMonth(), lastMonth.lengthOfMonth()));
        SalesErpRepository.ErpCount orders = erp.ordersBetween(lastMonth, sameDayLastMonth);
        return new CeoDashboardDto(now, today, cash(today, lastMonth, sameDayLastMonth),
            new CeoDashboardDto.MonthToDate(orders.n(), orders.value()), receivables(today), expected(today), operations(today));
    }

    private CeoDashboardDto.Cash cash(LocalDate today, LocalDate lastMonth, LocalDate sameDayLastMonth) {
        YearMonth first = YearMonth.from(today).minusMonths(CASH_MONTHS - 1L);
        if (cash.moneyFrom() != null && YearMonth.from(cash.moneyFrom()).isAfter(first)) {
            first = YearMonth.from(cash.moneyFrom());
        }
        Map<YearMonth, BigDecimal> byMonth = new TreeMap<>();
        for (YearMonth m = first; !m.isAfter(YearMonth.from(today)); m = m.plusMonths(1)) {
            byMonth.put(m, BigDecimal.ZERO);
        }
        BigDecimal toDate = BigDecimal.ZERO;
        for (CashRepository.ReceivedDayRow row : cash.receivedByDay(null, first.atDay(1), today)) {
            byMonth.merge(YearMonth.from(row.day()), row.received(), BigDecimal::add);
            if (!row.day().isBefore(lastMonth) && !row.day().isAfter(sameDayLastMonth)) {
                toDate = toDate.add(row.received());
            }
        }
        // null when the cutoff hides any of last month: a part month is no fair comparison.
        boolean comparable = cash.moneyFrom() == null || !cash.moneyFrom().isAfter(lastMonth);
        return new CeoDashboardDto.Cash(byMonth.entrySet().stream()
            .map(e -> new CeoDashboardDto.CashMonthTotal(e.getKey().toString(), e.getValue())).toList(), comparable ? toDate : null);
    }

    private CeoDashboardDto.Receivables receivables(LocalDate today) {
        List<DashboardRepository.OutstandingRow> rows = dashboard.outstandingRows(today);
        CeoDashboardDto.OldestDebt oldest = rows.stream().filter(r -> r.daysOverdue() > 0)
            .max(java.util.Comparator.comparingInt(DashboardRepository.OutstandingRow::daysOverdue)
                .thenComparing(DashboardRepository.OutstandingRow::owed))
            .map(r -> new CeoDashboardDto.OldestDebt(r.ticketId(), r.customerName(), r.daysOverdue(), r.owed())).orElse(null);
        return new CeoDashboardDto.Receivables(bucket(rows, Integer.MIN_VALUE, 0), bucket(rows, 1, 30), bucket(rows, 31, 60),
            bucket(rows, 61, Integer.MAX_VALUE), bucket(rows, 1, NEWLY_OVERDUE_DAYS), oldest);
    }

    private static Bucket bucket(List<DashboardRepository.OutstandingRow> rows, int from, int to) {
        List<BigDecimal> owed = rows.stream().filter(r -> r.daysOverdue() >= from && r.daysOverdue() <= to)
            .map(DashboardRepository.OutstandingRow::owed).toList();
        return new Bucket(owed.size(), owed.stream().reduce(BigDecimal.ZERO, BigDecimal::add));
    }

    private CeoDashboardDto.ExpectedReceipts expected(LocalDate today) {
        LocalDate monday = today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        List<CeoDashboardDto.ExpectedWeek> weeks = new ArrayList<>();
        for (int i = 0; i < EXPECTED_WEEKS; i++) {
            LocalDate week = monday.plusWeeks(i);
            Bucket b = ceo.expectedOpen(week, week.plusDays(6));
            weeks.add(new CeoDashboardDto.ExpectedWeek(week, b.n(), b.value()));
        }
        return new CeoDashboardDto.ExpectedReceipts(weeks, ceo.expectedOpen(null, monday.minusDays(1)), ceo.owedWithoutExpectedWeek());
    }

    private CeoDashboardDto.Operations operations(LocalDate today) {
        LocalDate monday = today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        SalesErpRepository.LateImports imports = erp.lateImports(today, LATE_IMPORT_DAYS);
        CeoDashboardRepository.Deliveries deliveries = ceo.deliveries(monday, monday.plusDays(6));
        CeoDashboardRepository.InvoiceQueue invoices = ceo.taxInvoiceQueue(today);
        return new CeoDashboardDto.Operations(imports.n(), imports.oldestDays(), LATE_IMPORT_DAYS, deliveries.planned(),
            deliveries.done(), invoices.waiting(), invoices.oldestDays(), ceo.onLeave(today));
    }
}
