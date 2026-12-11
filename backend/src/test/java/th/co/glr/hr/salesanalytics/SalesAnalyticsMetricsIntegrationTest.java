package th.co.glr.hr.salesanalytics;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.BeforeEach;
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;

/**
 * Which week the วิเคราะห์ยอดขาย page shows (spec 0019): the figures refresh every morning, so the page shows the
 * current week as soon as its morning run has written the pipeline snapshot, compared with the week before.
 * Every row is a synthetic fixture this test inserts itself.
 */
class SalesAnalyticsMetricsIntegrationTest extends AbstractPostgresIntegrationTest {
    private static final LocalDate LAST_WEEK = LocalDate.parse("2026-11-30");
    private static final LocalDate THIS_WEEK = LocalDate.parse("2026-12-07");
    private static final LocalDate NEXT_WEEK = LocalDate.parse("2026-12-14");
    private static final LocalDate THURSDAY = LocalDate.parse("2026-12-10");

    private SalesAnalyticsRepository repository;

    @BeforeEach
    void wire() {
        repository = new SalesAnalyticsRepository(jdbc);
    }

    private void metric(LocalDate week, String key, double value) {
        jdbc.update("INSERT INTO analytics.metric_weekly (week_start, metric_key, dimension, value) VALUES (:w, :k, '', :v)",
            Map.of("w", week, "k", key, "v", value));
    }

    private Double value(SalesAnalyticsRepository.MetricsDto dto, String key) {
        return dto.metrics().stream().filter(m -> m.key().equals(key)).findFirst().orElseThrow().value();
    }

    private Double previous(SalesAnalyticsRepository.MetricsDto dto, String key) {
        return dto.metrics().stream().filter(m -> m.key().equals(key)).findFirst().orElseThrow().previous();
    }

    @Test
    void midWeek_showsTheCurrentWeekFromThisMorning_comparedWithLastWeek() {
        metric(LAST_WEEK, "pipeline_value_dedup", 10_000_000);
        metric(THIS_WEEK, "pipeline_value_dedup", 12_000_000);

        var dto = repository.metrics(THURSDAY);

        assertThat(dto.weekStart()).isEqualTo(THIS_WEEK);
        assertThat(value(dto, "pipeline_value_dedup")).isEqualTo(12_000_000d);
        assertThat(previous(dto, "pipeline_value_dedup")).isEqualTo(10_000_000d);
    }

    @Test
    void aWeekWithoutTheSnapshot_isNeverShown_lastWeekStays() {
        metric(LAST_WEEK, "pipeline_value_dedup", 10_000_000);
        // Only activity counts for this week: the morning run has not written the snapshot yet.
        jdbc.update("INSERT INTO analytics.metric_weekly (week_start, metric_key, dimension, value) VALUES (:w, 'rep_activities_week', 'rep=1', 3)",
            Map.of("w", THIS_WEEK));

        assertThat(repository.metrics(THURSDAY).weekStart()).isEqualTo(LAST_WEEK);
    }

    @Test
    void aFutureWeek_isNeverShown() {
        metric(THIS_WEEK, "pipeline_value_dedup", 12_000_000);
        metric(NEXT_WEEK, "pipeline_value_dedup", 99_000_000);

        var dto = repository.metrics(THURSDAY);

        assertThat(dto.weekStart()).isEqualTo(THIS_WEEK);
        assertThat(value(dto, "pipeline_value_dedup")).isEqualTo(12_000_000d);
    }

    @Test
    void noWeekAtAll_isEmpty() {
        assertThat(repository.metrics(THURSDAY).weekStart()).isNull();
    }
}
