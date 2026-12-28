package th.co.glr.hr.attendance.daily;

import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.List;
import java.util.Set;
import org.springframework.stereotype.Component;
import th.co.glr.hr.attendance.schedule.WorkSchedule;

/** Derives one hr.attendance_daily row from one employee's punches on one business date. It is a @Component
 * only so callers can inject it; it holds no state. Besides being the only reliable signal, min/max satisfies
 * the table's chk_attendance_daily_checkout_after_checkin CHECK by construction. */
@Component
public class AttendanceDailyCalculator {

    /** Computes the daily row. */
    public AttendanceDailyRecord calculate(
            long employeeId,
            LocalDate workDate,
            List<PunchRecord> punches,
            WorkSchedule schedule,
            int approvedOvertimeMinutes,
            boolean holiday) {
        if (punches == null || punches.isEmpty()) {
            throw new IllegalArgumentException(
                "A day with no punches is never stored; absence is derived at read time");
        }

        InOut scanned = selectInOut(punches, schedule);
        return derive(employeeId, workDate, scanned, punches.size(), schedule, approvedOvertimeMinutes, holiday);
    }

    /** The day after an approved attendance correction. An approved time wins outright, earlier or later than the
     * scan. A side with no approved time keeps what the scans alone say, so a check-in correction never moves the
     * check-out and the reverse. {@code scans} are the device punches only; {@code punchCount} counts every punch of
     * the day. The caller must refuse a result whose check-out is before its check-in. */
    public AttendanceDailyRecord calculateCorrected(
            long employeeId,
            LocalDate workDate,
            List<PunchRecord> scans,
            PunchRecord approvedCheckIn,
            PunchRecord approvedCheckOut,
            int punchCount,
            WorkSchedule schedule,
            int approvedOvertimeMinutes,
            boolean holiday) {
        InOut scanned = scans.isEmpty() ? new InOut(null, null) : selectInOut(scans, schedule);
        InOut corrected = new InOut(
            approvedCheckIn != null ? approvedCheckIn : scanned.checkIn(),
            approvedCheckOut != null ? approvedCheckOut : scanned.checkOut());
        return derive(employeeId, workDate, corrected, punchCount, schedule, approvedOvertimeMinutes, holiday);
    }

    private record InOut(PunchRecord checkIn, PunchRecord checkOut) {}

    /** First and last punch of the day; a lone punch is classified by the schedule midpoint. */
    private static InOut selectInOut(List<PunchRecord> punches, WorkSchedule schedule) {
        List<PunchRecord> ordered = punches.stream()
            .sorted(Comparator.comparing(PunchRecord::punchTime).thenComparingLong(PunchRecord::punchId))
            .toList();
        if (ordered.size() > 1) {
            return new InOut(ordered.get(0), ordered.get(ordered.size() - 1));
        }
        PunchRecord lone = ordered.get(0);
        // Before the midpoint: arrived and never scanned out. After it: scanned out having never scanned in —
        // treating that as an arrival would report someone as turning up at 17:25 and manufacture ~530 late minutes.
        return isBeforeOrAtMidpoint(lone, schedule) ? new InOut(lone, null) : new InOut(null, lone);
    }

    private static AttendanceDailyRecord derive(
            long employeeId,
            LocalDate workDate,
            InOut inOut,
            int punchCount,
            WorkSchedule schedule,
            int approvedOvertimeMinutes,
            boolean holiday) {
        // A holiday is not a workday, regardless of what the schedule says about this weekday — see
        // AttendanceDayFlag#HOLIDAY for why that is kept distinct from an ordinary NON_WORKDAY.
        boolean workday = schedule.isWorkday(workDate) && !holiday;
        Set<AttendanceDayFlag> flags = EnumSet.noneOf(AttendanceDayFlag.class);

        PunchRecord checkInPunch = inOut.checkIn();
        PunchRecord checkOutPunch = inOut.checkOut();
        // A lone check-in is compliant as-is for a schedule that does not require a check-out (V117, ฝ่ายขาย).
        if (checkInPunch == null) {
            flags.add(AttendanceDayFlag.MISSING_CHECK_IN);
        } else if (checkOutPunch == null && schedule.requiresCheckOut()) {
            flags.add(AttendanceDayFlag.MISSING_CHECK_OUT);
        }

        OffsetDateTime checkIn = checkInPunch == null ? null : checkInPunch.punchTime();
        OffsetDateTime checkOut = checkOutPunch == null ? null : checkOutPunch.punchTime();

        int lateMinutes = 0;
        int earlyLeaveMinutes = 0;
        if (workday) {
            if (checkIn != null) {
                lateMinutes = schedule.lateMinutes(localTime(checkIn, schedule));
                if (lateMinutes > 0) {
                    flags.add(AttendanceDayFlag.LATE);
                }
            }
            if (checkOut != null) {
                earlyLeaveMinutes = schedule.earlyLeaveMinutes(localTime(checkOut, schedule));
                if (earlyLeaveMinutes > 0) {
                    flags.add(AttendanceDayFlag.EARLY_LEAVE);
                }
            }
        } else if (holiday) {
            // Rostered นักขัตฤกษ์ duty (e.g. ฝ่ายขาย) is still eligible for OT pay via the normal overtime_request
            // approval flow — this flag only says the day was not an ordinary workday for late/early purposes, it does not
            // gate approvedOvertimeMinutes below.
            flags.add(AttendanceDayFlag.HOLIDAY);
        } else {
            // People do come in at weekends. Record the punches; penalise nothing.
            flags.add(AttendanceDayFlag.NON_WORKDAY);
        }

        int overtimeMinutes = Math.max(0, approvedOvertimeMinutes);
        if (overtimeMinutes > 0) {
            flags.add(AttendanceDayFlag.OVERTIME_APPROVED);
        } else if (checkOut != null && workedPastEnd(checkOut, schedule)) {
            flags.add(AttendanceDayFlag.WORKED_LATE_UNAPPROVED);
        }

        Integer totalMinutes = (checkIn == null || checkOut == null)
            ? null
            : (int) Duration.between(checkIn, checkOut).toMinutes();

        return new AttendanceDailyRecord(
            employeeId,
            workDate,
            siteOf(checkInPunch, checkOutPunch),
            checkInPunch == null ? null : checkInPunch.punchId(),
            checkOutPunch == null ? null : checkOutPunch.punchId(),
            checkIn,
            checkOut,
            totalMinutes,
            lateMinutes,
            earlyLeaveMinutes,
            overtimeMinutes,
            punchCount,
            // Rows only exist for days that have punches, so a stored row is never an absence. DashboardRepository counts
            // is_absent = FALSE as "present"; keep that true.
            false,
            statusOf(holiday, workday, checkIn, checkOut, lateMinutes, schedule.requiresCheckOut()),
            flags
        );
    }

    /** The day's site is where it started — the check-in punch's, falling back to the check-out punch's when only
     * an afternoon scan exists. */
    private static String siteOf(PunchRecord checkInPunch, PunchRecord checkOutPunch) {
        PunchRecord source = checkInPunch != null ? checkInPunch : checkOutPunch;
        return source == null ? null : source.siteCode();
    }

    private static AttendanceDayStatus statusOf(
            boolean holiday, boolean workday, OffsetDateTime checkIn, OffsetDateTime checkOut,
            int lateMinutes, boolean requiresCheckOut) {
        // Checked before the plain !workday branch so a holiday is never reported as an ordinary NON_WORKDAY — see
        // AttendanceDayFlag#HOLIDAY for why the two carry different pay meaning.
        if (holiday) {
            return AttendanceDayStatus.HOLIDAY;
        }
        if (!workday) {
            return AttendanceDayStatus.NON_WORKDAY;
        }
        if (checkIn == null) {
            return AttendanceDayStatus.MISSING_CHECK_IN;
        }
        // A lone check-in is only a compliance problem when this schedule requires a check-out (V117: ฝ่ายขาย does
        // not). Otherwise fall through to the same LATE/PRESENT headline a two-punch day gets — a check-in-only sales
        // day is a complete, compliant day, not merely "missing something we chose to ignore".
        if (checkOut == null && requiresCheckOut) {
            return AttendanceDayStatus.MISSING_CHECK_OUT;
        }
        return lateMinutes > 0 ? AttendanceDayStatus.LATE : AttendanceDayStatus.PRESENT;
    }

    private static boolean isBeforeOrAtMidpoint(PunchRecord punch, WorkSchedule schedule) {
        return !localTime(punch.punchTime(), schedule).isAfter(schedule.midpoint());
    }

    /** Reuses the grace threshold so "late in" and "stayed late" share one tolerance. */
    private static boolean workedPastEnd(OffsetDateTime checkOut, WorkSchedule schedule) {
        return localTime(checkOut, schedule)
            .isAfter(schedule.workEnd().plusMinutes(schedule.graceMinutes()));
    }

    private static LocalTime localTime(OffsetDateTime instant, WorkSchedule schedule) {
        return instant.atZoneSameInstant(schedule.zone()).toLocalTime();
    }
}
