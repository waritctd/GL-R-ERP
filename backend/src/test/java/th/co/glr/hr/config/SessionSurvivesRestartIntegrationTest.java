package th.co.glr.hr.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.http.HttpResponse;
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

/** "Until they log out" must not quietly mean "until the backend restarts": every deploy used to sign everyone
 * out, because sessions lived in the servlet container's memory. */
@EnabledIf(
    value = "th.co.glr.hr.support.PostgresTestSupport#isAvailable",
    disabledReason = "No TEST_DB_URL and no Docker available for Testcontainers Postgres")
@ActiveProfiles("test")
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT)
class SessionSurvivesRestartIntegrationTest extends AbstractRealSessionIntegrationTest {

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
        String id = new String(java.util.Base64.getDecoder().decode(cookie.substring("GLR_HR_SESSION=".length())),
            java.nio.charset.StandardCharsets.UTF_8);
        assertThat(jdbc.queryForObject("SELECT max_inactive_interval FROM hr.spring_session WHERE session_id = :id",
            java.util.Map.of("id", id), Integer.class)).isEqualTo(30 * 60);

        Browser signedIn = signIn(employee("IT", "IT-ไอที"));
        assertThat(stored(signedIn).maxInactiveInterval()).isGreaterThanOrEqualTo((int) java.time.Duration.ofDays(3650).toSeconds());
    }
}
