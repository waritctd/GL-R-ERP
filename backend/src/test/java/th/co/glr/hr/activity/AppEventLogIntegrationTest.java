package th.co.glr.hr.activity;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIf;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import th.co.glr.hr.support.PostgresTestSupport;

/** The error log in a running application: that it starts by itself, and that it stays bounded. Started with lazy
 * initialization on, because that is how production once silently lost every row. */
@EnabledIf(
    value = "th.co.glr.hr.support.PostgresTestSupport#isAvailable",
    disabledReason = "No TEST_DB_URL and no Docker available for Testcontainers Postgres")
@ActiveProfiles("test")
@SpringBootTest(properties = "spring.main.lazy-initialization=true")
class AppEventLogIntegrationTest {

    @DynamicPropertySource
    static void datasourceProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", PostgresTestSupport::jdbcUrl);
        registry.add("spring.datasource.username", PostgresTestSupport::username);
        registry.add("spring.datasource.password", PostgresTestSupport::password);
    }

    @Autowired ConfigurableApplicationContext context;
    @Autowired JdbcTemplate jdbc;
    @Autowired PlatformTransactionManager transactionManager;

    @Test
    void anErrorReachesTheTableWithoutAnyoneAskingForTheWriter() throws InterruptedException {
        // Checked on this context, not only through the table: every cached Spring context in this JVM has a writer on
        // the shared log buffer, so another one could store the row and hide a writer that never started.
        assertThat(context.getBeanFactory().containsSingleton("appEventWriter")).isTrue();

        // Those other writers also decide how many rows there are: one ERROR can be stored once per live context, or
        // lost by a context whose database is gone. So log again until a row arrives, and do not expect exactly one.
        String message = "app-event-test " + UUID.randomUUID();
        long deadline = System.nanoTime() + 10_000_000_000L;
        do {
            LoggerFactory.getLogger(getClass()).error("{}", message, new IllegalStateException("not stored in the frames"));
            Thread.sleep(100);
        } while (count(message) == 0 && System.nanoTime() < deadline);
        assertThat(count(message)).isPositive();
        assertThat(jdbc.queryForMap(
            "SELECT message_pattern, stack_frames FROM hr.app_event WHERE message = ? LIMIT 1", message))
            .containsEntry("message_pattern", "{}")
            .extractingByKey("stack_frames").asString()
            .startsWith(getClass().getName()).doesNotContain("not stored in the frames");
    }

    @Test
    void theCleanupDropsOldRowsAndThenEverythingButTheNewest() {
        ActivityLogRepository repository = context.getBean(ActivityLogRepository.class);
        String tag = "cleanup-test " + UUID.randomUUID();
        // One snapshot for the whole test: the live writer may add rows meanwhile, and they must not become "newest".
        TransactionTemplate oneSnapshot = new TransactionTemplate(transactionManager);
        oneSnapshot.setIsolationLevel(TransactionDefinition.ISOLATION_REPEATABLE_READ);
        oneSnapshot.executeWithoutResult(status -> {
            insert(tag + " old", 91);
            insert(tag + " first", 1);
            insert(tag + " second", 0);
            insertUi(tag + " page first");
            insertUi(tag + " page second");

            repository.deleteOldAppEvents(
                AppEventCleanupJob.KEEP_DAYS, AppEventCleanupJob.KEEP_ROWS, AppEventCleanupJob.KEEP_UI_ROWS);
            assertThat(count(tag + " old")).isZero();
            assertThat(count(tag + " first")).isEqualTo(1);

            // The newer browser rows neither count towards the server's limit nor push its rows out.
            repository.deleteOldAppEvents(AppEventCleanupJob.KEEP_DAYS, 1, 1);
            assertThat(count(tag + " first")).isZero();
            assertThat(count(tag + " second")).isEqualTo(1);
            assertThat(count(tag + " page first")).isZero();
            assertThat(count(tag + " page second")).isEqualTo(1);
        });
    }

    private void insert(String message, int daysAgo) {
        jdbc.update("INSERT INTO hr.app_event (at, kind, level, message) "
            + "VALUES (now() - make_interval(days => ?), 'LOG', 'WARN', ?)", daysAgo, message);
    }

    private void insertUi(String message) {
        jdbc.update("INSERT INTO hr.app_event (kind, level, message) VALUES ('UI', 'ERROR', ?)", message);
    }

    private int count(String message) {
        return jdbc.queryForObject("SELECT count(*) FROM hr.app_event WHERE message = ?", Integer.class, message);
    }
}
