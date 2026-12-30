package th.co.glr.hr.dashboard;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;

/**
 * GET /api/dashboard/ceo: the figures of ภาพรวมผู้บริหาร that no other endpoint serves (spec 0039). Money is THB; months and
 * "today" are Bangkok. Counts and amounts only, for the CEO alone.
 */
public record CeoDashboardDto(
    OffsetDateTime asOf,
    LocalDate today,
    Cash cash,
    MonthToDate ordersLastMonthToDate,
    Receivables receivables,
    ExpectedReceipts expected,
    Operations operations
) {
    public record MonthToDate(long n, BigDecimal value) {}

    /** {@code months}: received per month, oldest first, up to six; a month before the money cutoff is left out, never shown as 0. */
    public record Cash(List<CashMonthTotal> months, BigDecimal lastMonthToDate) {}

    public record CashMonthTotal(String month, BigDecimal received) {}

    /**
     * ค้างรับ split by days past due. The four buckets add up to {@code DashboardSummaryDto#financeOutstanding}: a deal with
     * no due date yet (not fully delivered, or no terms) is not due. {@code newlyOverdue}: passed its due date within the last 7 days.
     */
    public record Receivables(Bucket notDue, Bucket days1to30, Bucket days31to60, Bucket over60, Bucket newlyOverdue, OldestDebt oldest) {}

    public record Bucket(long n, BigDecimal value) {}

    public record OldestDebt(long ticketId, String customerName, int days, BigDecimal value) {}

    /** What is still to come of OPEN expected payments: four ISO weeks from this one, those whose week has passed, and
     * confirmed orders that owe money with no expected week at all. */
    public record ExpectedReceipts(List<ExpectedWeek> weeks, Bucket late, Bucket noDate) {}

    public record ExpectedWeek(LocalDate weekStart, long n, BigDecimal value) {}

    /** {@code lateImports}: ordered from the factory more than {@code lateImportDays} days ago and not moved on since. */
    public record Operations(long lateImports, Integer oldestImportDays, int lateImportDays, long deliveriesPlannedThisWeek,
                             long deliveriesDoneThisWeek, long taxInvoicesWaiting, Integer oldestTaxInvoiceDays, long onLeaveToday) {}
}
