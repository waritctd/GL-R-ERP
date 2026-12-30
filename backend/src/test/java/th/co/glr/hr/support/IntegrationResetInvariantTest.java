package th.co.glr.hr.support;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import org.junit.jupiter.api.Test;

/** Regression guard for the integration-test database reset strategy (handoff 89). Every
 * AbstractPostgresIntegrationTest runs against the dedicated per-test clone database (wrk_it), never the
 * shared test DB the @SpringBootTests boot against. */
class IntegrationResetInvariantTest extends AbstractPostgresIntegrationTest {

    @Test
    void migrationsAreAppliedOncePerJvmNotPerTest() {
        assumeTrue(PostgresTestSupport.usesTemplateClone(),
            "Clone-reset invariant applies to the template-clone path; skipped on the clean + migrate fallback");
        // This class alone triggered two @BeforeEach resets (one per test method), and every other integration class
        // in the JVM reset too — yet the migration set is replayed exactly once.
        assertThat(PostgresTestSupport.goldenMigrateCount())
            .as("full migration set must be replayed once per JVM, not per test")
            .isEqualTo(1);
    }

}
