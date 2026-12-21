package th.co.glr.hr.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIf;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.test.context.ActiveProfiles;

/** Verifies APP_SESSION_TIMEOUT can restore idle expiry while sessions inside the limit remain valid. */
@EnabledIf(
    value = "th.co.glr.hr.support.PostgresTestSupport#isAvailable",
    disabledReason = "No TEST_DB_URL and no Docker available for Testcontainers Postgres")
@ActiveProfiles("test")
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT, properties = "APP_SESSION_TIMEOUT=30m")
class SessionIdleTimeoutOverrideIntegrationTest extends AbstractRealSessionIntegrationTest {

    @Test
    void withAnIdleLimitConfigured_aSessionInsideItKeepsWorking_andIsCutDownToTheLimit() throws Exception {
        Browser browser = signIn(employee("IT", "IT-ไอที"));
        storedUnderTheOldDefault(browser);

        ageSession(browser, Duration.ofMinutes(10));
        runExpirySweep();

        assertThat(browser.get(ME).statusCode()).isEqualTo(200);
        assertThat(stored(browser).maxInactiveInterval()).isEqualTo((int) Duration.ofMinutes(30).toSeconds());
    }

    @Test
    void withAnIdleLimitConfigured_aSessionIdlePastItIsRefused() throws Exception {
        Browser browser = signIn(employee("IT", "IT-ไอที"));
        assertThat(browser.get(ME).statusCode()).isEqualTo(200);
        storedUnderTheOldDefault(browser);

        ageSession(browser, Duration.ofMinutes(31));

        assertThat(browser.get(ME).statusCode()).isEqualTo(401);
        assertThat(stored(browser)).isNull();
    }

    /** Lowering APP_SESSION_TIMEOUT must reach sessions signed in before it: their rows still carry the old
     * "never" interval, so Spring Session alone would keep honouring it. */
    private void storedUnderTheOldDefault(Browser browser) {
        int stored = jdbc.update("UPDATE hr.spring_session SET max_inactive_interval = :interval WHERE session_id = :id",
            java.util.Map.of("interval", (int) Duration.ofDays(3650).toSeconds(), "id", stored(browser).sessionId()));
        assertThat(stored).isEqualTo(1);
    }
}
