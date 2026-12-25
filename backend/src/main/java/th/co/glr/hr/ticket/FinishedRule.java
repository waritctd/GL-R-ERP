package th.co.glr.hr.ticket;

/**
 * The one "finished" rule for a งาน (spec 0035, AC-1): the Asia/Bangkok calendar date it finished, or NULL while it is
 * still work to do. Lost and cancelled งาน finish when that happened. A delivered or closed งาน finishes on its latest
 * tax invoice date ({@code sales.delivery_request.invoice_date}; a voided invoice clears the column), because the
 * closing date of the imported งาน is the import day; the closing date and then the last stage change are the
 * fallbacks. A paused งาน is never finished, whatever its stage. Derived, never stored, so a reopened งาน stops being
 * finished by itself.
 */
public final class FinishedRule {
    private FinishedRule() {}

    /** SQL {@code date} expression (NULL = not finished) for the งาน aliased {@code t}. */
    public static String finishedOnSql(String t) {
        return """
            (CASE
               WHEN %1$s.lifecycle = '%2$s'
                 THEN (COALESCE(%1$s.lost_at, %1$s.stage_updated_at) AT TIME ZONE 'Asia/Bangkok')::date
               WHEN %1$s.lifecycle = '%3$s'
                 THEN (COALESCE(%1$s.cancelled_at, %1$s.stage_updated_at) AT TIME ZONE 'Asia/Bangkok')::date
               WHEN %1$s.lifecycle IN ('%4$s', '%5$s') THEN NULL
               WHEN %1$s.lifecycle = '%6$s' OR %1$s.sales_stage IN ('%7$s', '%8$s')
                 THEN COALESCE(
                        (SELECT max(fdr.invoice_date) FROM sales.delivery_request fdr WHERE fdr.ticket_id = %1$s.ticket_id),
                        (COALESCE(%1$s.closed_at, %1$s.stage_updated_at) AT TIME ZONE 'Asia/Bangkok')::date)
               ELSE NULL
             END)
            """.formatted(t, DealLifecycle.CLOSED_LOST, DealLifecycle.CANCELLED, DealLifecycle.ON_HOLD,
                DealLifecycle.DORMANT, DealLifecycle.COMPLETED, DealStage.DELIVERED, DealStage.CLOSED_PAID);
    }

    /**
     * A slice of the ticket list by finished date (spec 0035). {@code older == false}: งาน not finished, or finished
     * from {@code from} up to (not including) {@code to}. {@code older == true}: งาน finished before {@code from}.
     */
    public record Period(java.time.LocalDate from, java.time.LocalDate to, boolean older) {
        /** The quarter written {@code YYYY-Qn}, or null when the text is not one. */
        public static Period of(String quarter, boolean older) {
            java.time.LocalDate from = quarterStart(quarter);
            return from == null ? null : new Period(from, from.plusMonths(3), older);
        }

        /** Does a finished date (null = not finished) fall in this slice. */
        public boolean holds(java.time.LocalDate finishedOn) {
            if (older) {
                return finishedOn != null && finishedOn.isBefore(from);
            }
            return finishedOn == null || (!finishedOn.isBefore(from) && finishedOn.isBefore(to));
        }
    }

    /** SQL predicate (starts with AND) for {@link Period} on the งาน aliased {@code t}; binds :periodFrom / :periodTo. */
    public static String periodSql(String t, Period period) {
        String finished = finishedOnSql(t);
        return period.older()
            ? " AND " + finished + " < :periodFrom "
            : " AND (" + finished + " IS NULL OR (" + finished + " >= :periodFrom AND " + finished + " < :periodTo)) ";
    }

    /**
     * When a PROJECT (a root order and its add-on orders, one row after the fold) finished: the latest finished date
     * of the orders that count (the open ones, else all of them), or null while any of those is still work to do.
     */
    public static java.time.LocalDate ofProject(java.util.List<java.time.LocalDate> orderDates) {
        java.time.LocalDate latest = null;
        for (java.time.LocalDate day : orderDates) {
            if (day == null) {
                return null;
            }
            latest = latest == null || day.isAfter(latest) ? day : latest;
        }
        return latest;
    }

    /** First day of the quarter written {@code YYYY-Qn}, or null when the text is not a quarter. */
    public static java.time.LocalDate quarterStart(String quarter) {
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("(\\d{4})-Q([1-4])").matcher(quarter == null ? "" : quarter);
        return m.matches()
            ? java.time.LocalDate.of(Integer.parseInt(m.group(1)), (Integer.parseInt(m.group(2)) - 1) * 3 + 1, 1)
            : null;
    }

    /** {@code YYYY-Qn} of a date. */
    public static String quarterOf(java.time.LocalDate day) {
        return day.getYear() + "-Q" + ((day.getMonthValue() - 1) / 3 + 1);
    }
}
