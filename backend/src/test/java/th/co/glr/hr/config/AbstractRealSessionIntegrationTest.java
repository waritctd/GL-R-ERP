package th.co.glr.hr.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpRequest.BodyPublishers;
import java.net.http.HttpResponse;
import java.net.http.HttpResponse.BodyHandlers;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.ApplicationContext;
import org.springframework.session.jdbc.JdbcIndexedSessionRepository;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import th.co.glr.hr.support.PostgresTestSupport;

/** Shared harness for the tests that ask what a REAL signed-in session can still do: the real embedded Tomcat
 * on a random port, real HTTP, real Postgres, the real SecurityFilterChain. That is not thoroughness for its
 * own sake. */
abstract class AbstractRealSessionIntegrationTest {

    @DynamicPropertySource
    static void datasourceProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", PostgresTestSupport::jdbcUrl);
        registry.add("spring.datasource.username", PostgresTestSupport::username);
        registry.add("spring.datasource.password", PostgresTestSupport::password);
    }

    static final String PASSWORD = "S3curePassw0rd!";
    /** {@code GET /api/employees} is {@code requireAnyRole(user, "hr")} — 200 for hr, 403 otherwise. */
    static final String HR_ONLY = "/api/employees?size=1";
    static final String ME = "/api/auth/me";

    @LocalServerPort
    int port;

    @Autowired
    NamedParameterJdbcTemplate jdbc;

    @Autowired
    PasswordEncoder passwordEncoder;

    @Autowired
    ApplicationContext context;

    // ── a signed-in browser ──────────────────────────────────────────────────────────────────

    /** A browser's two cookies, held by hand. That is the question these tests ask. */
    final class Browser {
        private final HttpClient http = HttpClient.newHttpClient();
        private String sessionCookie;
        private String xsrfToken;

        HttpResponse<String> signIn(String email) throws Exception {
            String body = "{\"email\":\"" + email + "\",\"password\":\"" + PASSWORD + "\"}";
            // Like a real browser, a second login sends the cookies it already holds (same session).
            HttpResponse<String> response = http.send(request("/api/auth/login")
                .header("Content-Type", "application/json")
                .POST(BodyPublishers.ofString(body))
                .build(), BodyHandlers.ofString(StandardCharsets.UTF_8));
            for (String header : response.headers().allValues("Set-Cookie")) {
                String pair = header.split(";", 2)[0];
                if (pair.startsWith("GLR_HR_SESSION=")) sessionCookie = pair;
                if (pair.startsWith("XSRF-TOKEN=")) xsrfToken = pair.substring("XSRF-TOKEN=".length());
            }
            return response;
        }

        HttpResponse<String> get(String path) throws Exception {
            return http.send(request(path).GET().build(), BodyHandlers.ofString(StandardCharsets.UTF_8));
        }

        /** The same cookies sent to another server (a restarted backend on its own port). */
        HttpResponse<String> getFrom(String url) throws Exception {
            HttpRequest.Builder builder = request("/").uri(URI.create(url));
            return http.send(builder.GET().build(), BodyHandlers.ofString(StandardCharsets.UTF_8));
        }

        /** An unsafe method, so it carries the double-submit CSRF pair CsrfCookieFilter demands. */
        HttpResponse<String> post(String path) throws Exception {
            return http.send(request(path).header("X-XSRF-TOKEN", xsrfToken)
                .POST(BodyPublishers.noBody()).build(), BodyHandlers.ofString(StandardCharsets.UTF_8));
        }

        /** An unsafe method with a JSON body (or none when {@code json} is null), CSRF pair attached. */
        HttpResponse<String> send(String method, String path, String json) throws Exception {
            HttpRequest.Builder builder = request(path).header("X-XSRF-TOKEN", xsrfToken);
            if (json != null) builder.header("Content-Type", "application/json");
            builder.method(method, json == null ? BodyPublishers.noBody() : BodyPublishers.ofString(json));
            return http.send(builder.build(), BodyHandlers.ofString(StandardCharsets.UTF_8));
        }

        HttpResponse<String> postJson(String path, String json) throws Exception { return send("POST", path, json); }
        HttpResponse<String> put(String path, String json) throws Exception { return send("PUT", path, json); }
        HttpResponse<String> patch(String path, String json) throws Exception { return send("PATCH", path, json); }
        HttpResponse<String> delete(String path) throws Exception { return send("DELETE", path, null); }

        private HttpRequest.Builder request(String path) {
            HttpRequest.Builder builder = HttpRequest.newBuilder().uri(URI.create(base() + path));
            StringBuilder cookies = new StringBuilder();
            if (sessionCookie != null) cookies.append(sessionCookie);
            if (xsrfToken != null) {
                cookies.append(cookies.isEmpty() ? "" : "; ").append("XSRF-TOKEN=").append(xsrfToken);
            }
            if (!cookies.isEmpty()) builder.header("Cookie", cookies.toString());
            return builder;
        }

        /** The container's session cookie carries the session id itself. */
        /** A cookie this browser already holds from before, as an old or tampered browser would. */
        Browser holding(String sessionCookieValue) {
            sessionCookie = "GLR_HR_SESSION=" + sessionCookieValue;
            return this;
        }

        String sessionId() {
            return sessionCookie.substring("GLR_HR_SESSION=".length());
        }
    }

    String base() {
        return "http://127.0.0.1:" + port;
    }

    Browser signIn(Account account) throws Exception {
        Browser browser = new Browser();
        HttpResponse<String> response = browser.signIn(account.email());
        assertThat(response.statusCode()).as("sign-in: %s", response.body()).isEqualTo(200);
        assertThat(browser.sessionCookie).as("the sign-in response sets the session cookie").isNotNull();
        return browser;
    }

    // ── fixtures ─────────────────────────────────────────────────────────────────────────────

    record Account(long id, String email) {}

    /** An active employee who can sign in, in the ฝ่าย whose source_code is divisionCode — which is what
     * DivisionAccessPolicy#roleFor derives the role from ("HR" → hr, anything it does not recognise → employee). */
    Account employee(String divisionCode, String divisionName) {
        String tag = UUID.randomUUID().toString().substring(0, 8);
        String email = "session-" + tag + "@glr.co.th";
        Long id = jdbc.queryForObject("""
            INSERT INTO hr.employee (employee_code, email, is_active, password_hash, must_change_password, division_id)
            VALUES (:code, :email, TRUE, :hash, FALSE, :divisionId)
            RETURNING employee_id
            """,
            Map.of(
                "code", "SES-" + tag,
                "email", email,
                "hash", passwordEncoder.encode(PASSWORD),
                "divisionId", divisionId(divisionCode, divisionName)),
            Long.class);
        return new Account(id, email);
    }

    long divisionId(String code, String name) {
        var existing = jdbc.queryForList(
            "SELECT division_id FROM hr.division WHERE lower(source_code) = lower(:code) ORDER BY division_id LIMIT 1",
            Map.of("code", code), Long.class);
        if (!existing.isEmpty()) {
            return existing.get(0);
        }
        return jdbc.queryForObject(
            "INSERT INTO hr.division (source_code, name_th, is_active) VALUES (:code, :name, TRUE) RETURNING division_id",
            Map.of("code", code, "name", name), Long.class);
    }

    void moveToDivision(Account account, String divisionCode, String divisionName) {
        jdbc.update("UPDATE hr.employee SET division_id = :divisionId WHERE employee_id = :id",
            Map.of("divisionId", divisionId(divisionCode, divisionName), "id", account.id()));
    }

    void setActive(Account account, boolean active) {
        jdbc.update("UPDATE hr.employee SET is_active = :active WHERE employee_id = :id",
            Map.of("active", active, "id", account.id()));
    }

    // ── the STORED session: hr.spring_session, the table a restart cannot empty ───────────────

    /** The row behind a session. */
    record StoredSession(String sessionId, int maxInactiveInterval, long lastAccessTime) {}

    private static final String STORED_SQL = """
        SELECT session_id, max_inactive_interval, last_access_time
        FROM hr.spring_session WHERE session_id = :id
        """;

    /** The cookie carries the session id as is (SecurityConfig#plainSessionIdCookie). */
    private Map<String, Object> idParams(Browser browser) {
        return Map.of("id", browser.sessionId());
    }

    /** The stored session behind this browser's cookie, or {@code null} once it has been ended. */
    StoredSession stored(Browser browser) {
        var rows = jdbc.query(STORED_SQL, idParams(browser), (rs, i) -> new StoredSession(
            rs.getString("session_id").trim(), rs.getInt("max_inactive_interval"),
            rs.getLong("last_access_time")));
        return rows.isEmpty() ? null : rows.get(0);
    }

    /**
     * Makes the stored session look as if its last request was {@code idle} ago — exactly what a browser left
     * alone produces: last_access_time moved back and expiry_time recomputed the way Spring Session computes it
     * (left alone for a never-interval).
     *
     * <p>Re-applied until it sticks: the request that signed in may still be writing its own save when we get the
     * response, and a late save would stamp last_access_time = now over the ageing.
     */
    void ageSession(Browser browser, Duration idle) throws Exception {
        assertThat(stored(browser)).as("the session to age").isNotNull();
        long past = System.currentTimeMillis() - idle.toMillis();
        for (int attempt = 0; attempt < 100; attempt++) {
            Map<String, Object> params = new java.util.HashMap<>(idParams(browser));
            params.put("past", past);
            jdbc.update("""
                UPDATE hr.spring_session SET last_access_time = :past,
                    expiry_time = CASE WHEN max_inactive_interval < 0 THEN expiry_time
                                       ELSE :past + max_inactive_interval * 1000::bigint END
                WHERE session_id = :id
                """, params);
            Thread.sleep(20);
            StoredSession row = stored(browser);
            if (row == null || row.lastAccessTime() == past) {
                return;
            }
        }
        throw new AssertionError("the session's access time kept being reset by an in-flight request");
    }

    /** The store's own cleanup of expired rows, run now instead of on its cron. The real bean, not a copy of its
     * SQL: if the application has no JDBC session repository there is nothing to sweep and nothing keeps a
     * session, so this fails. */
    void runExpirySweep() {
        JdbcIndexedSessionRepository repository =
            context.getBeanProvider(JdbcIndexedSessionRepository.class).getIfAvailable();
        assertThat(repository).as("a JdbcIndexedSessionRepository bean (sessions stored in hr.spring_session)")
            .isNotNull();
        repository.cleanUpExpiredSessions();
    }
}
