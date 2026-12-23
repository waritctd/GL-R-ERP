package th.co.glr.hr.pricing;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class FxRateRepository {
    private final NamedParameterJdbcTemplate jdbc;

    public FxRateRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public List<FxRateDto> findAll() {
        return jdbc.query("""
            SELECT fx_rate_id, currency, rate_to_thb, effective_date, updated_at, source, fetched_at, margin_pct
              FROM sales.fx_rates
             ORDER BY currency
            """, Map.of(), (rs, i) -> mapRow(rs));
    }

    public Optional<FxRateDto> findByCurrency(String currency) {
        try {
            return Optional.ofNullable(jdbc.queryForObject("""
                SELECT fx_rate_id, currency, rate_to_thb, effective_date, updated_at, source, fetched_at, margin_pct
                  FROM sales.fx_rates WHERE currency = :currency
                """,
                Map.of("currency", currency),
                (rs, i) -> mapRow(rs)));
        } catch (EmptyResultDataAccessException e) {
            return Optional.empty();
        }
    }

    public FxRateDto upsert(String currency, BigDecimal rateToThb, LocalDate effectiveDate, Long updatedBy) {
        // The Bangkok day: the server runs in UTC, and a date one day early would lose to BOT's rate for today.
        LocalDate date = effectiveDate != null ? effectiveDate : LocalDate.now(ZoneId.of("Asia/Bangkok"));
        jdbc.update("""
            INSERT INTO sales.fx_rates (currency, rate_to_thb, effective_date, updated_by, updated_at, source)
            VALUES (:currency, :rate, :date, :updatedBy, now(), 'MANUAL')
            ON CONFLICT (currency) DO UPDATE
            SET rate_to_thb    = EXCLUDED.rate_to_thb,
                effective_date = EXCLUDED.effective_date,
                updated_by     = EXCLUDED.updated_by,
                updated_at     = now(),
                source         = 'MANUAL',
                fetched_at     = NULL
            """,
            new MapSqlParameterSource()
                .addValue("currency", currency)
                .addValue("rate", rateToThb)
                .addValue("date", date)
                .addValue("updatedBy", updatedBy));
        return findByCurrency(currency).orElseThrow();
    }

    /** Writes a BOT rate under its publication date. A hand-typed rate is replaced only by a strictly later BOT date,
     * and a BOT rate never by an earlier one. Returns false when the stored rate was kept. */
    public boolean upsertFromBot(String currency, BigDecimal rateToThb, LocalDate effectiveDate) {
        return jdbc.update("""
            INSERT INTO sales.fx_rates (currency, rate_to_thb, effective_date, updated_at, source, fetched_at)
            VALUES (:currency, :rate, :date, now(), 'BOT', now())
            ON CONFLICT (currency) DO UPDATE
            SET rate_to_thb    = EXCLUDED.rate_to_thb,
                effective_date = EXCLUDED.effective_date,
                updated_at     = now(),
                source         = 'BOT',
                fetched_at     = now()
            WHERE sales.fx_rates.effective_date < EXCLUDED.effective_date
               OR (sales.fx_rates.effective_date = EXCLUDED.effective_date AND sales.fx_rates.source <> 'MANUAL')
            """,
            new MapSqlParameterSource()
                .addValue("currency", currency)
                .addValue("rate", rateToThb)
                .addValue("date", effectiveDate)) > 0;
    }

    /** Sets the CEO's costing margin and nothing else: the rate, its date and its source stay. Empty = no such rate. */
    public Optional<FxRateDto> updateMargin(String currency, BigDecimal marginPct, Long updatedBy) {
        jdbc.update("""
            UPDATE sales.fx_rates
               SET margin_pct = :marginPct, margin_updated_by = :updatedBy, margin_updated_at = now()
             WHERE currency = :currency
            """,
            new MapSqlParameterSource()
                .addValue("currency", currency)
                .addValue("marginPct", marginPct)
                .addValue("updatedBy", updatedBy));
        return findByCurrency(currency);
    }

    private FxRateDto mapRow(java.sql.ResultSet rs) throws java.sql.SQLException {
        java.sql.Timestamp fetchedAt = rs.getTimestamp("fetched_at");
        return new FxRateDto(
            rs.getLong("fx_rate_id"),
            rs.getString("currency"),
            rs.getBigDecimal("rate_to_thb"),
            rs.getDate("effective_date").toLocalDate(),
            rs.getTimestamp("updated_at").toInstant(),
            rs.getString("source"),
            fetchedAt != null ? fetchedAt.toInstant() : null,
            rs.getBigDecimal("margin_pct"));
    }
}
