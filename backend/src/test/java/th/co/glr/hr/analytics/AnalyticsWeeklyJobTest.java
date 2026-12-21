package th.co.glr.hr.analytics;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;

/** The portal figures refresh every morning (spec 0019): which weeks each day's run computes, and the schedule itself. */
class AnalyticsWeeklyJobTest {
    private static final ZoneId BANGKOK = ZoneId.of("Asia/Bangkok");
    private static final String SQL = "SELECT analytics.compute_week(:weekStart)";

    private static NamedParameterJdbcTemplate jdbc() {
        NamedParameterJdbcTemplate jdbc = mock(NamedParameterJdbcTemplate.class);
        when(jdbc.queryForObject(eq(SQL), anyMap(), eq(Integer.class))).thenReturn(0);
        return jdbc;
    }

    private static AnalyticsWeeklyJob at(NamedParameterJdbcTemplate jdbc, String bangkokDateTime) {
        Instant now = java.time.LocalDateTime.parse(bangkokDateTime).atZone(BANGKOK).toInstant();
        return new AnalyticsWeeklyJob(jdbc, Clock.fixed(now, BANGKOK));
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private static ArgumentCaptor<Map<String, ?>> weeks() {
        return (ArgumentCaptor) ArgumentCaptor.forClass(Map.class);
    }

    @Test
    void runsEveryMorningAtSixBangkokTime() throws Exception {
        Scheduled s = AnalyticsWeeklyJob.class.getMethod("run").getAnnotation(Scheduled.class);
        assertThat(s.cron()).isEqualTo("0 0 6 * * *");
        assertThat(s.zone()).isEqualTo("Asia/Bangkok");
    }

    @Test
    void midWeek_computesOnlyTheCurrentWeek_neverRewritesLastWeek() {
        NamedParameterJdbcTemplate jdbc = jdbc();
        at(jdbc, "2026-12-10T06:00:00").run(); // Thursday
        ArgumentCaptor<Map<String, ?>> args = weeks();
        verify(jdbc, times(1)).queryForObject(eq(SQL), args.capture(), eq(Integer.class));
        assertThat(args.getValue().get("weekStart")).isEqualTo(LocalDate.parse("2026-12-07"));
    }

    @Test
    void sunday_stillBelongsToTheWeekThatStartedOnMonday() {
        NamedParameterJdbcTemplate jdbc = jdbc();
        at(jdbc, "2026-12-13T06:00:00").run();
        ArgumentCaptor<Map<String, ?>> args = weeks();
        verify(jdbc, times(1)).queryForObject(eq(SQL), args.capture(), eq(Integer.class));
        assertThat(args.getValue().get("weekStart")).isEqualTo(LocalDate.parse("2026-12-07"));
    }

    @Test
    void monday_closesTheWeekThatJustEnded_thenStartsTheNewOne() {
        NamedParameterJdbcTemplate jdbc = jdbc();
        at(jdbc, "2026-12-14T06:00:00").run();
        ArgumentCaptor<Map<String, ?>> args = weeks();
        InOrder order = inOrder(jdbc);
        order.verify(jdbc, times(2)).queryForObject(eq(SQL), args.capture(), eq(Integer.class));
        assertThat(args.getAllValues().stream().map(m -> (Object) m.get("weekStart")).toList())
            .containsExactly(LocalDate.parse("2026-12-07"), LocalDate.parse("2026-12-14"));
    }
}
