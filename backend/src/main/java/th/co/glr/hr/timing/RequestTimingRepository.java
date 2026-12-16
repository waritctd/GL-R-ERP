package th.co.glr.hr.timing;

import java.util.Map;
import java.util.SortedMap;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

/** Writes {@code hr.request_timing}. Nothing in the portal reads it: the report script does, on the server. */
@Repository
public class RequestTimingRepository {

    private final NamedParameterJdbcTemplate jdbc;

    public RequestTimingRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Adds one minute of totals to the rows of their hour, in key order. */
    void addAll(SortedMap<RequestTimingTotals.Key, RequestTimingTotals> totals) {
        MapSqlParameterSource[] batch = totals.entrySet().stream()
            .map(entry -> params(entry.getKey(), entry.getValue()))
            .toArray(MapSqlParameterSource[]::new);
        jdbc.batchUpdate("""
            INSERT INTO hr.request_timing AS t
                (hour_at, method, route, calls, errors, total_ms, max_ms,
                 le_100, le_250, le_500, le_1000, le_2000, le_5000, le_10000, over_10000)
            VALUES
                (:hourAt, :method, :route, :calls, :errors, :totalMs, :maxMs,
                 :band0, :band1, :band2, :band3, :band4, :band5, :band6, :band7)
            ON CONFLICT (hour_at, method, route) DO UPDATE SET
                calls      = t.calls      + EXCLUDED.calls,
                errors     = t.errors     + EXCLUDED.errors,
                total_ms   = t.total_ms   + EXCLUDED.total_ms,
                max_ms     = GREATEST(t.max_ms, EXCLUDED.max_ms),
                le_100     = t.le_100     + EXCLUDED.le_100,
                le_250     = t.le_250     + EXCLUDED.le_250,
                le_500     = t.le_500     + EXCLUDED.le_500,
                le_1000    = t.le_1000    + EXCLUDED.le_1000,
                le_2000    = t.le_2000    + EXCLUDED.le_2000,
                le_5000    = t.le_5000    + EXCLUDED.le_5000,
                le_10000   = t.le_10000   + EXCLUDED.le_10000,
                over_10000 = t.over_10000 + EXCLUDED.over_10000
            """, batch);
    }

    int deleteOlderThanDays(int days) {
        return jdbc.update("DELETE FROM hr.request_timing WHERE hour_at < now() - make_interval(days => :days)",
            Map.of("days", days));
    }

    private static MapSqlParameterSource params(RequestTimingTotals.Key key, RequestTimingTotals totals) {
        MapSqlParameterSource params = new MapSqlParameterSource()
            .addValue("hourAt", key.hourAt())
            .addValue("method", key.method())
            .addValue("route", key.route())
            .addValue("calls", totals.calls)
            .addValue("errors", totals.errors)
            .addValue("totalMs", totals.totalMs)
            .addValue("maxMs", totals.maxMs);
        for (int band = 0; band < totals.bands.length; band++) {
            params.addValue("band" + band, totals.bands[band]);
        }
        return params;
    }
}
