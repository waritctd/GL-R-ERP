package th.co.glr.hr.activity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.servlet.Filter;
import java.time.LocalDate;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIf;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.support.PostgresTestSupport;

/** POST /api/client-errors through the real security chain into a real table: who may call it, and that the columns
 * ops/onprem/ship-events.sh sends to AWS hold nothing about a person. */
@EnabledIf(
    value = "th.co.glr.hr.support.PostgresTestSupport#isAvailable",
    disabledReason = "No TEST_DB_URL and no Docker available for Testcontainers Postgres")
@ActiveProfiles("test")
@SpringBootTest
class ClientErrorIntegrationTest {

    private static final String BODY = """
        {"level": "ERROR", "type": "สมชาย", "message": "เงินเดือน สมชาย 45000\\u0000",
         "stack": "Error: เงินเดือน สมชาย 45000\\n    at pay (https://glr.example/assets/Pay-A1.js:1:2)",
         "route": "/employees/1100000000001", "pagePath": "/employees/1100000000001?name=somchai",
         "userAgent": "Chrome", "viewport": "สมชาย", "appVersion": "2.79.0 somchai"}""";

    @DynamicPropertySource
    static void datasourceProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", PostgresTestSupport::jdbcUrl);
        registry.add("spring.datasource.username", PostgresTestSupport::username);
        registry.add("spring.datasource.password", PostgresTestSupport::password);
    }

    @Autowired JdbcTemplate jdbc;
    private final MockMvc mvc;

    @Autowired
    ClientErrorIntegrationTest(WebApplicationContext context,
                               @Qualifier("springSecurityFilterChain") Filter securityFilterChain) {
        this.mvc = MockMvcBuilders.webAppContextSetup(context).addFilters(securityFilterChain).build();
    }

    @Test
    void aStrangerIsRefused_andAnyEmployeesReportShipsNothingPersonal() throws Exception {
        mvc.perform(post("/api/client-errors").contentType(MediaType.APPLICATION_JSON).content(BODY))
            .andExpect(status().isUnauthorized());

        long employee = jdbc.queryForObject("""
            INSERT INTO hr.employee (employee_code, badge_card_no, first_name_th, last_name_th, hire_date, is_active)
            VALUES ('UI-ERR-1', 'UI-ERR-1', 'ทดสอบ', 'หน้าจอ', DATE '2020-01-01', TRUE) RETURNING employee_id
            """, Long.class);
        mvc.perform(post("/api/client-errors").contentType(MediaType.APPLICATION_JSON).content(BODY)
                .sessionAttr(SessionContext.SESSION_USER_KEY, new UserPrincipal(employee, "ui@example.com", "ทดสอบ",
                    "employee", employee, true, LocalDate.of(2020, 1, 1), false, null, false)))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.id").isNumber());

        // The columns of the query in ship-events.sh.
        Map<String, Object> shipped = jdbc.queryForMap("""
            SELECT kind, level, logger, message_pattern, exception_type, stack_frames, correlation_id, duration_ms
              FROM hr.app_event WHERE employee_id = ?
            """, employee);
        assertThat(shipped)
            .containsEntry("kind", "UI").containsEntry("level", "ERROR").containsEntry("logger", "/employees/:id")
            .containsEntry("exception_type", "Error").containsEntry("stack_frames", "pay (Pay-A1.js:1:2)")
            .containsEntry("message_pattern", null).containsEntry("correlation_id", null).containsEntry("duration_ms", null);
        // The rest stays in the portal, in columns the script does not select.
        assertThat(jdbc.queryForMap("""
            SELECT message, page_path, user_agent, viewport, app_version FROM hr.app_event WHERE employee_id = ?
            """, employee))
            .containsEntry("message", "เงินเดือน สมชาย 45000").containsEntry("page_path", "/employees/1100000000001")
            .containsEntry("user_agent", "Chrome").containsEntry("viewport", null).containsEntry("app_version", null);
    }
}
