package th.co.glr.hr.attendance.schedule;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.util.Set;

/** A date range's holidays, answering which of them one employee's schedule observes. */
public record ObservedHolidays(Set<LocalDate> all, Set<LocalDate> fiveDayOnly, Set<LocalDate> sixDayOnly) {

    public static ObservedHolidays between(HolidayCalendar calendar, LocalDate fromDate, LocalDate toDate) {
        return new ObservedHolidays(
            calendar.holidaysBetween(fromDate, toDate),
            calendar.holidaysLimitedTo(HolidayAudience.FIVE_DAY, fromDate, toDate),
            calendar.holidaysLimitedTo(HolidayAudience.SIX_DAY, fromDate, toDate));
    }

    /** Whether {@code date} is a holiday for an employee on {@code schedule} that day. */
    public boolean observes(LocalDate date, WorkSchedule schedule) {
        return all.contains(date) && !otherWeek(schedule, fiveDayOnly, sixDayOnly).contains(date);
    }

    /** Single-date form of {@link #observes}. */
    public static boolean observes(HolidayCalendar calendar, LocalDate date, WorkSchedule schedule) {
        if (!calendar.isHoliday(date)) {
            return false;
        }
        HolidayAudience other = schedule.workdays().contains(DayOfWeek.SATURDAY)
            ? HolidayAudience.FIVE_DAY : HolidayAudience.SIX_DAY;
        return !calendar.holidaysLimitedTo(other, date, date).contains(date);
    }

    private static Set<LocalDate> otherWeek(WorkSchedule schedule, Set<LocalDate> fiveDay, Set<LocalDate> sixDay) {
        return schedule.workdays().contains(DayOfWeek.SATURDAY) ? fiveDay : sixDay;
    }
}
