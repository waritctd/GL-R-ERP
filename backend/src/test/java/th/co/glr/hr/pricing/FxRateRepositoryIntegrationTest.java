package th.co.glr.hr.pricing;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;

/** Which stored rate a BOT fetch may replace, on the real upsert. */
class FxRateRepositoryIntegrationTest extends AbstractPostgresIntegrationTest {

    private static final LocalDate DAY = LocalDate.of(2026, 9, 25);

    @Test
    void aBotRateNeverReplacesANewerOrSameDayHandTypedRateNorANewerBotRate() {
        FxRateRepository repo = new FxRateRepository(jdbc);
        repo.upsert("JPY", new BigDecimal("0.230000"), DAY, null);

        assertThat(repo.upsertFromBot("JPY", new BigDecimal("0.216720"), DAY.minusDays(1))).isFalse();
        assertThat(repo.upsertFromBot("JPY", new BigDecimal("0.216720"), DAY)).isFalse();
        assertThat(repo.findByCurrency("JPY").orElseThrow().source()).isEqualTo("MANUAL");

        assertThat(repo.upsertFromBot("JPY", new BigDecimal("0.216720"), DAY.plusDays(1))).isTrue();
        assertThat(repo.upsertFromBot("JPY", new BigDecimal("0.216800"), DAY.plusDays(1))).isTrue();
        assertThat(repo.upsertFromBot("JPY", new BigDecimal("0.219999"), DAY)).isFalse();

        FxRateDto stored = repo.findByCurrency("JPY").orElseThrow();
        assertThat(stored.rateToThb()).isEqualByComparingTo("0.216800");
        assertThat(stored.effectiveDate()).isEqualTo(DAY.plusDays(1));
        assertThat(stored.source()).isEqualTo("BOT");
    }
}
