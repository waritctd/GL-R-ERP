package th.co.glr.hr.support;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.DockerClientFactory;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** Resolves the PostgreSQL datasource used by the integration + security tests, so a plain local ./mvnw verify
 * runs the full suite instead of skipping it. Resolution order: TEST_DB_URL env set → use that url/user/pass
 * (external-DB override; keeps the legacy CI path and any hosted DB working), else a Testcontainers Postgres.
 * Either way the migrations are replayed once per JVM into a template database and each test gets a clone of
 * it. Only an external server that refuses CREATE DATABASE falls back to clean + migrate per test. */
public final class PostgresTestSupport {

    private static final String ENV_URL = "TEST_DB_URL";
    private static final String ENV_USERNAME = "TEST_DB_USERNAME";
    private static final String ENV_PASSWORD = "TEST_DB_PASSWORD";

    // The schemas the app's Flyway migrations own. Kept in one place so the golden migrate and the external-DB
    // reset (#externalFlyway) stay in lockstep.
    private static final String[] SCHEMAS = {"hr", "hr_restricted", "sales", "customers", "price_catalog", "analytics"};
    private static final String DEFAULT_SCHEMA = "hr";

    // Migrated once, mounted only as the source of CREATE DATABASE ... TEMPLATE (never connected to by tests).
    // Dropped + recreated fresh from the template before each test. On the external path both names are the
    // TEST_DB_URL database name plus a suffix, so two sessions with different TEST_DB_URLs on one server never
    // touch each other's databases, and the TEST_DB_URL database itself is never dropped.
    private static final String CONTAINER_GOLDEN_DB = "golden_it";
    private static final String CONTAINER_WORKING_DB = "wrk_it";
    private static final String EXTERNAL_GOLDEN_SUFFIX = "_golden";
    private static final String EXTERNAL_WORKING_SUFFIX = "_wrk";

    // jdbc:postgresql://host[:port]/database[?params] — the only TEST_DB_URL shape the clone path understands.
    private static final Pattern EXTERNAL_URL = Pattern.compile("^(jdbc:postgresql://[^/?]+/)([^/?]+)(\\?.*)?$");

    // Lazy-held singletons so the container starts at most once per JVM and only when actually needed.
    private static volatile Boolean available;
    private static volatile PostgreSQLContainer container;
    private static volatile boolean goldenReady;
    private static volatile Boolean templateClone;

    // Counts how many times the full migration set has actually been replayed on the template-clone path. The whole
    // point of the golden-template design is that this stays 1 for the entire JVM no matter how many integration
    // tests reset — IntegrationResetInvariantTest asserts it.
    private static final AtomicInteger goldenMigrateCount = new AtomicInteger();

    private PostgresTestSupport() {
    }

    private static boolean envUrlSet() {
        String url = System.getenv(ENV_URL);
        return url != null && !url.isBlank();
    }

    /** True when each test gets a clone of the once-migrated template database: always on the Testcontainers
     * path, and on the external TEST_DB_URL path whenever that server lets us create the template. False means
     * the legacy clean + migrate reset of the TEST_DB_URL database itself. */
    public static synchronized boolean usesTemplateClone() {
        if (!isAvailable()) {
            return false;
        }
        if (templateClone == null) {
            templateClone = !envUrlSet() || externalTemplateCreatable();
        }
        return templateClone;
    }

    /** External path only: (re)creates the empty template database. A server that refuses (no CREATEDB right, a
     * hosted database, a URL we cannot parse) is not an error, the caller falls back to clean + migrate. */
    private static boolean externalTemplateCreatable() {
        if (!EXTERNAL_URL.matcher(System.getenv(ENV_URL)).matches()) {
            return false;
        }
        try {
            recreateEmptyGolden();
            return true;
        } catch (IllegalStateException e) {
            System.err.println("PostgresTestSupport: cannot create a template database on the TEST_DB_URL server ("
                + e.getCause().getMessage().strip() + "). Falling back to clean + migrate before every test.");
            return false;
        }
    }

    /** True when a datasource can be provided — either via TEST_DB_URL or a reachable Docker daemon. */
    public static synchronized boolean isAvailable() {
        if (available != null) {
            return available;
        }
        if (envUrlSet()) {
            available = Boolean.TRUE;
            return true;
        }
        boolean docker;
        try {
            docker = DockerClientFactory.instance().isDockerAvailable();
        } catch (RuntimeException e) {
            docker = false;
        }
        if (docker) {
            container(); // start/reuse the singleton up front so failures surface here
            available = Boolean.TRUE;
        } else {
            available = Boolean.FALSE;
        }
        return available;
    }

    private static synchronized PostgreSQLContainer container() {
        if (container == null) {
            PostgreSQLContainer started = new PostgreSQLContainer("postgres:16-alpine");
            started.start(); // Ryuk stops it (and every database inside) when the JVM/build ends
            container = started;
        }
        return container;
    }

    // ---- golden template + per-test clone (container, or external server) ---------------------

    private static String dbUrl(String db) {
        if (envUrlSet()) {
            Matcher m = externalUrl();
            return m.group(1) + db + (m.group(3) == null ? "" : m.group(3));
        }
        PostgreSQLContainer c = container();
        return "jdbc:postgresql://" + c.getHost() + ":" + c.getMappedPort(PostgreSQLContainer.POSTGRESQL_PORT)
            + "/" + db;
    }

    private static Matcher externalUrl() {
        Matcher m = EXTERNAL_URL.matcher(System.getenv(ENV_URL));
        if (!m.matches()) {
            throw new IllegalStateException("TEST_DB_URL is not jdbc:postgresql://host/database");
        }
        return m;
    }

    private static String goldenDb() {
        return envUrlSet() ? externalUrl().group(2) + EXTERNAL_GOLDEN_SUFFIX : CONTAINER_GOLDEN_DB;
    }

    private static String workingDb() {
        return envUrlSet() ? externalUrl().group(2) + EXTERNAL_WORKING_SUFFIX : CONTAINER_WORKING_DB;
    }

    private static String quoted(String db) {
        return '"' + db.replace("\"", "\"\"") + '"';
    }

    // FORCE evicts any straggler connection so a re-run on the same server can't wedge on the drop.
    private static void recreateEmptyGolden() {
        execAdmin("DROP DATABASE IF EXISTS " + quoted(goldenDb()) + " WITH (FORCE)");
        execAdmin("CREATE DATABASE " + quoted(goldenDb()));
    }

    /** Applies the full migration set to the frozen golden template exactly once. */
    private static synchronized void ensureGolden() {
        if (goldenReady) {
            return;
        }
        // (Re)create an empty template DB, then migrate it once.
        recreateEmptyGolden();
        DriverManagerDataSource ds = new DriverManagerDataSource(dbUrl(goldenDb()), username(), password());
        ds.setDriverClassName("org.postgresql.Driver");
        Flyway.configure()
            .dataSource(ds)
            .schemas(SCHEMAS)
            .defaultSchema(DEFAULT_SCHEMA)
            .load()
            .migrate();
        goldenMigrateCount.incrementAndGet();
        goldenReady = true;
    }

    /** Template-clone path only: drop the working database and re-clone it from the migrated golden template, giving
     * the next test a clean, fully-migrated schema without replaying migrations. FORCE terminates any connection a
     * test leaked, so the drop can't hang. */
    public static synchronized void resetToGolden() {
        ensureGolden();
        execAdmin("DROP DATABASE IF EXISTS " + quoted(workingDb()) + " WITH (FORCE)");
        execAdmin("CREATE DATABASE " + quoted(workingDb()) + " TEMPLATE " + quoted(goldenDb()));
    }

    /** Runs a database-management statement from a database that is never the one being dropped: the container's
     * maintenance {@code postgres} DB, or the TEST_DB_URL database itself. */
    private static void execAdmin(String sql) {
        String adminUrl = envUrlSet() ? System.getenv(ENV_URL) : dbUrl("postgres");
        try (Connection conn = DriverManager.getConnection(adminUrl, username(), password());
             Statement st = conn.createStatement()) {
            st.execute(sql);
        } catch (SQLException e) {
            throw new IllegalStateException("Admin SQL failed: " + sql, e);
        }
    }

    // ---- datasource accessors -----------------------------------------------------------------

    /** The shared "boot" datasource URL: the external TEST_DB_URL if set, else the container's default database.
     * Used by standalone @SpringBootTests (via @DynamicPropertySource) whose app-boot Flyway migrates it — a
     * stable database that is never dropped, unlike the per-test working DB. */
    public static String jdbcUrl() {
        if (envUrlSet()) {
            return System.getenv(ENV_URL);
        }
        return container().getJdbcUrl();
    }

    /** The datasource URL for AbstractPostgresIntegrationTest: the per-test working clone that #resetToGolden()
     * (re)creates before each test, or the TEST_DB_URL database itself on the clean + migrate fallback. */
    public static String workingJdbcUrl() {
        return usesTemplateClone() ? dbUrl(workingDb()) : System.getenv(ENV_URL);
    }

    /** The per-test working database name on the template-clone path, or {@code null} on the fallback. */
    public static String workingDatabaseName() {
        return usesTemplateClone() ? workingDb() : null;
    }

    /** Test-only regression signal: how many times the full migration set has been replayed on the template-clone
     * path this JVM. Must stay 1 — see IntegrationResetInvariantTest. */
    public static int goldenMigrateCount() {
        return goldenMigrateCount.get();
    }

    public static String username() {
        if (envUrlSet()) {
            return System.getenv(ENV_USERNAME);
        }
        return container().getUsername();
    }

    public static String password() {
        if (envUrlSet()) {
            return System.getenv(ENV_PASSWORD);
        }
        return container().getPassword();
    }

    /** Flyway configured identically to the golden migrate, for the clean + migrate fallback on an external server
     * that refuses CREATE DATABASE. Kept here so both reset paths stay in lockstep. */
    public static Flyway externalFlyway(DataSource dataSource) {
        return Flyway.configure()
            .dataSource(dataSource)
            .schemas(SCHEMAS)
            .defaultSchema(DEFAULT_SCHEMA)
            .cleanDisabled(false)
            .load();
    }
}
