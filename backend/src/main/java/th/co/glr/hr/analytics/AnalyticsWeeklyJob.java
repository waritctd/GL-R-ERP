package th.co.glr.hr.analytics;

import java.time.Clock;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.TemporalAdjusters;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Every morning 06:00 Asia/Bangkok (spec 0019): computes the current week as of now ({@code analytics.compute_week}, V223),
 * so the pipeline snapshot on วิเคราะห์ยอดขาย is never more than a day old. On Mondays it first computes the week that
 * just ended, which freezes that week's snapshot and completes its activity counts; later days never touch it, because
 * re-running a recent week would overwrite its snapshot with today's data and erase the week-on-week comparison.
 * Re-running a week replaces its metric rows, so a restart or a manual re-run is harmless. */
@Component
public class AnalyticsWeeklyJob {
    private static final Logger log = LoggerFactory.getLogger(AnalyticsWeeklyJob.class);
    private static final ZoneId BANGKOK = ZoneId.of("Asia/Bangkok");

    private final NamedParameterJdbcTemplate jdbc;
    private final Clock clock;

    @Autowired
    public AnalyticsWeeklyJob(NamedParameterJdbcTemplate jdbc) {
        this(jdbc, Clock.system(BANGKOK));
    }

    AnalyticsWeeklyJob(NamedParameterJdbcTemplate jdbc, Clock clock) {
        this.jdbc = jdbc;
        this.clock = clock;
    }

    @Scheduled(cron = "0 0 6 * * *", zone = "Asia/Bangkok")
    public void run() {
        LocalDate today = LocalDate.now(clock);
        LocalDate thisWeek = today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        if (today.getDayOfWeek() == DayOfWeek.MONDAY) compute(thisWeek.minusWeeks(1));
        compute(thisWeek);
    }

    private void compute(LocalDate weekStart) {
        Integer rows = jdbc.queryForObject("SELECT analytics.compute_week(:weekStart)",
            Map.of("weekStart", weekStart), Integer.class);
        log.info("analytics.compute_week({}) wrote {} metric rows", weekStart, rows);
    }
}
