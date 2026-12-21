package th.co.glr.hr.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.http.HttpResponse;
import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIf;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.web.server.servlet.context.ServletWebServerApplicationContext;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.test.context.ActiveProfiles;
import th.co.glr.hr.HrBackendApplication;
import th.co.glr.hr.support.PostgresTestSupport;

/** Sales feedback #8 (แจ้งปัญหาการใช้งาน เสนอราคา, 2026-10-06) and the owner's rulings of the same day: A
 * session never expires. A rep left a quotation open for an hour, came back to a dead session and retyped
 * everything. */
@EnabledIf(
    value = "th.co.glr.hr.support.PostgresTestSupport#isAvailable",
    disabledReason = "No TEST_DB_URL and no Docker available for Testcontainers Postgres")
@ActiveProfiles("test") // excludes SchedulingConfig so no scheduled worker races this shared-DB context
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
class SessionLifetimeIntegrationTest extends AbstractRealSessionIntegrationTest {

    // ── 1. a session never expires ───────────────────────────────────────────────────────────

    /** The rep's own case, with a year of margin: the old limit was 30 minutes. */
    @Test
    void aSessionLeftIdleForOverAYear_isStillAccepted_evenAfterTheExpirySweepRuns() throws Exception {
        Account account = employee("IT", "IT-ไอที");
        Browser browser = signIn(account);

        ageSession(browser, Duration.ofDays(400));
        runExpirySweep();

        HttpResponse<String> me = browser.get(ME);
        assertThat(me.statusCode()).as(me.body()).isEqualTo(200);
        assertThat(me.body()).contains(account.email());
        assertThat(stored(browser)).isNotNull();
    }

    /** Logging out is now the ONLY way a session ends, so it has to keep working. */
    @Test
    void loggingOut_stillEndsTheSession_andTheOldCookieIsDead() throws Exception {
        Browser browser = signIn(employee("IT", "IT-ไอที"));
        assertThat(browser.get(ME).statusCode()).isEqualTo(200);
        assertThat(stored(browser)).as("a stored row to delete (else 'gone' proves nothing)").isNotNull();

        assertThat(browser.post("/api/auth/logout").statusCode()).isBetween(200, 299);

        assertThat(stored(browser)).isNull();
        assertThat(browser.get(ME).statusCode()).isEqualTo(401);
    }

    // ── 2. every request re-checks the account ───────────────────────────────────────────────

    @Test
    void aDeactivatedEmployee_isShutOutOnTheVeryNextRequest_onEveryDeviceTheyWereSignedInOn() throws Exception {
        Account account = employee("HR", "HR-บุคคล");
        Browser laptop = signIn(account);
        Browser phone = signIn(account);
        assertThat(laptop.get(HR_ONLY).statusCode()).isEqualTo(200);
        assertThat(phone.get(ME).statusCode()).isEqualTo(200);

        assertThat(stored(laptop)).as("laptop row").isNotNull();
        assertThat(stored(phone)).as("phone row").isNotNull();

        setActive(account, false);

        assertThat(laptop.get(HR_ONLY).statusCode()).as("the HR register").isEqualTo(401);
        assertThat(laptop.get(ME).statusCode()).isEqualTo(401);
        assertThat(phone.get(ME).statusCode()).as("the other device").isEqualTo(401);
        // Ended server-side, not merely refused: the sessions themselves are gone…
        assertThat(stored(laptop)).isNull();
        assertThat(stored(phone)).isNull();

        // …so re-activating the account does not bring the old cookies back to life. Coming back means signing in
        // again.
        setActive(account, true);
        assertThat(laptop.get(ME).statusCode()).isEqualTo(401);
        assertThat(phone.get(ME).statusCode()).isEqualTo(401);
        assertThat(signIn(account).get(ME).statusCode()).isEqualTo(200);
    }

    @Test
    void anEmployeeMovedOutOfHr_losesHrAccessOnTheVeryNextRequest() throws Exception {
        Account account = employee("HR", "HR-บุคคล");
        Browser browser = signIn(account);
        assertThat(browser.get(HR_ONLY).statusCode()).isEqualTo(200);

        moveToDivision(account, "IT", "IT-ไอที");

        HttpResponse<String> register = browser.get(HR_ONLY);
        assertThat(register.statusCode()).as(register.body()).isEqualTo(403);
        // Still signed in — as what they are NOW.
        HttpResponse<String> me = browser.get(ME);
        assertThat(me.statusCode()).isEqualTo(200);
        assertThat(me.body()).contains("\"role\":\"employee\"").doesNotContain("\"role\":\"hr\"");
    }

    // ── 3. stored in hr.spring_session ─────────────────────────────────────────────────────────

    /** The symptom, honestly: a brand-new application — own Tomcat, own heap, nothing in common with the first but
     * the database — is what a restarted backend is. The old cookie must still be signed in on it. */
    @Test
    void aSessionSignedInBeforeARestart_isStillSignedInOnTheRestartedBackend() throws Exception {
        Account account = employee("IT", "IT-ไอที");
        Browser browser = signIn(account);
        assertThat(browser.get(ME).statusCode()).isEqualTo(200);

        try (ConfigurableApplicationContext restarted = new SpringApplicationBuilder(HrBackendApplication.class)
            .profiles("test")
            .run(
                "--server.port=0",
                "--spring.datasource.url=" + PostgresTestSupport.jdbcUrl(),
                "--spring.datasource.username=" + PostgresTestSupport.username(),
                "--spring.datasource.password=" + PostgresTestSupport.password())) {
            int newPort = ((ServletWebServerApplicationContext) restarted).getWebServer().getPort();
            HttpResponse<String> me = browser.getFrom("http://127.0.0.1:" + newPort + ME);

            assertThat(me.statusCode()).as("the old cookie on the restarted backend: %s", me.body()).isEqualTo(200);
            assertThat(me.body()).contains(account.email());
        }
    }

    /** Stored sessions outlive restarts, so the ones an anonymous hit creates must still expire; a signed-in one
     * gets the signed-in lifetime. */
    @Test
    void anAnonymousSession_expiresSoon_aSignedInOneLasts() throws Exception {
        Browser browser = new Browser();
        HttpResponse<String> anonymous = browser.get(ME);
        assertThat(anonymous.statusCode()).isEqualTo(401);
        String cookie = anonymous.headers().allValues("Set-Cookie").stream()
            .map(h -> h.split(";", 2)[0]).filter(c -> c.startsWith("GLR_HR_SESSION=")).findFirst().orElseThrow();
        String id = cookie.substring("GLR_HR_SESSION=".length());
        assertThat(jdbc.queryForObject("SELECT max_inactive_interval FROM hr.spring_session WHERE session_id = :id",
            java.util.Map.of("id", id), Integer.class)).isEqualTo(30 * 60);

        Browser signedIn = signIn(employee("IT", "IT-ไอที"));
        assertThat(stored(signedIn).maxInactiveInterval()).isGreaterThanOrEqualTo((int) java.time.Duration.ofDays(3650).toSeconds());
    }

    /** Every browser still holds a pre-v2.19 cookie (a Tomcat id, or base64 that decodes to a NUL): it must read as
     * "no session" — 401, then a normal sign-in — never a 500. */
    @Test
    void anOldOrJunkSessionCookie_isNoSession_andSigningInStillWorks() throws Exception {
        Account account = employee("IT", "IT-ไอที");
        for (String old : new String[] {"0123456789ABCDEF0123456789ABCDEF", "AAAA"}) {
            Browser browser = new Browser().holding(old);
            assertThat(browser.get(ME).statusCode()).as("me with %s", old).isEqualTo(401);
            assertThat(browser.signIn(account.email()).statusCode()).as("sign-in with %s", old).isEqualTo(200);
            assertThat(browser.get(ME).statusCode()).isEqualTo(200);
        }
    }
}
