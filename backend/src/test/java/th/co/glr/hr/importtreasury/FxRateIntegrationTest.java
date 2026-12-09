package th.co.glr.hr.importtreasury;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FxRateRequest;
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;

/** Spec 0016 T5 (AC-18 to AC-20): a stubbed bank reader, the sane band, typed rows, roles. */
class FxRateIntegrationTest extends AbstractPostgresIntegrationTest {
    private static final ZoneId BKK = ZoneId.of("Asia/Bangkok");
    private final Instant noon = Instant.parse("2026-12-09T05:00:00Z");
    private LocalDate today;
    private BigDecimal usdSell;
    private FxRateService service;
    private UserPrincipal importer;

    @BeforeEach
    void wire() {
        today = LocalDate.now(Clock.fixed(noon, BKK));
        usdSell = new BigDecimal("32.6");
        BigDecimal[] factor = {BigDecimal.ONE};
        FxRateService.BankReader uob = new FxRateService.BankReader() {
            @Override public String bank() { return "UOB"; }
            @Override public List<FxRateService.Quote> read() {
                return List.of(new FxRateService.Quote("USD", new BigDecimal("32.3").multiply(factor[0]), usdSell.multiply(factor[0]), today),
                    new FxRateService.Quote("EUR", new BigDecimal("37.4"), new BigDecimal("38.2"), today));
            }
        };
        service = transactional(new FxRateService(new ImportTreasuryRepository(jdbc), List.of(uob), Clock.fixed(noon, BKK), true));
        this.factor = factor;
        long id = jdbc.queryForObject("INSERT INTO hr.employee (employee_code, first_name_th, last_name_th)"
            + " VALUES ('FX01', 'ทดสอบ', 'นำเข้า') RETURNING employee_id", Map.of(), Long.class);
        importer = actor(id, "import");
    }

    private BigDecimal[] factor;

    @Test
    void webRead_storesRates_bandRefusesBigJump_typedRowSurvivesLaterRead() {
        var first = service.readNow(importer);
        assertThat(first).singleElement().satisfies(r -> assertThat(r.ok()).isTrue());
        assertThat(service.rates(30, actor(importer.id(), "ceo")).today()).hasSize(2);
        assertStatus(HttpStatus.TOO_MANY_REQUESTS, () -> service.readNow(importer));

        factor[0] = new BigDecimal("1.15");
        var bad = service.readAll();
        assertThat(bad.get(0).ok()).isFalse();
        var res = service.rates(30, actor(importer.id(), "account"));
        assertThat(res.today()).extracting(r -> r.sellingTt().toPlainString()).contains("32.600000");
        assertThat(res.lastFailure().get("UOB")).isNotNull();
        assertThat(res.lastFailure().get("KBANK")).isNull();
        assertThat(res.autoBanks()).containsExactly("UOB");

        var typed = service.type(new FxRateRequest("UOB", "USD", new BigDecimal("32.4"), new BigDecimal("32.7")), importer);
        assertThat(typed.source()).isEqualTo("TYPED");
        factor[0] = BigDecimal.ONE;
        service.readAll();
        assertThat(service.rates(30, importer).today()).filteredOn(r -> r.currency().equals("USD"))
            .singleElement().satisfies(r -> assertThat(r.sellingTt()).isEqualByComparingTo("32.7"));

        jdbc.update("INSERT INTO sales.bank_fx_rate (bank, currency, rate_date, buying_tt, selling_tt, source)"
            + " VALUES ('KBANK', 'USD', :d, 32, 33, 'WEB')", Map.of("d", today.minusDays(1)));
        assertStatus(HttpStatus.UNPROCESSABLE_ENTITY, () -> service.type(new FxRateRequest("KBANK", "USD", new BigDecimal("37"), new BigDecimal("38")), importer));
        service.type(new FxRateRequest("KBANK", "USD", new BigDecimal("32.3"), new BigDecimal("32.9")), importer);
        assertStatus(HttpStatus.BAD_REQUEST, () -> service.type(new FxRateRequest("KBANK", "USD", new BigDecimal("33"), new BigDecimal("32")), importer));
        assertStatus(HttpStatus.BAD_REQUEST, () -> service.rates(7, importer));
        assertStatus(HttpStatus.UNPROCESSABLE_ENTITY, () -> service.type(new FxRateRequest("UOB", "EUR", new BigDecimal("3.7"), new BigDecimal("3.8")), importer));
    }

    @Test
    void weekendKeepsLastRate_oldReferenceIgnored_disabledReadRefused() {
        jdbc.update("INSERT INTO sales.bank_fx_rate (bank, currency, rate_date, buying_tt, selling_tt, source)"
            + " VALUES ('UOB', 'USD', :d, 32, 33, 'WEB')", Map.of("d", today.minusDays(3)));
        assertThat(service.rates(30, importer).today()).singleElement().satisfies(r -> assertThat(r.rateDate()).isEqualTo(today.minusDays(3)));
        // the only stored row is 3 days old (inside the window): a 40 percent jump is refused; a 20 day old row is ignored
        assertStatus(HttpStatus.UNPROCESSABLE_ENTITY, () -> service.type(new FxRateRequest("UOB", "USD", new BigDecimal("45"), new BigDecimal("46")), importer));
        jdbc.update("UPDATE sales.bank_fx_rate SET rate_date = :d", Map.of("d", today.minusDays(20)));
        service.type(new FxRateRequest("UOB", "USD", new BigDecimal("45"), new BigDecimal("46")), importer);

        FxRateService off = transactional(new FxRateService(new ImportTreasuryRepository(jdbc), List.of(), Clock.fixed(noon, BKK), false));
        assertStatus(HttpStatus.CONFLICT, () -> off.readNow(importer));
    }

    @Test
    void ceoAndAccountReadOnly_othersRefused() {
        var req = new FxRateRequest("KBANK", "USD", new BigDecimal("32"), new BigDecimal("33"));
        for (String role : List.of("ceo", "account")) {
            UserPrincipal reader = actor(importer.id(), role);
            assertThat(service.rates(30, reader)).isNotNull();
            assertStatus(HttpStatus.FORBIDDEN, () -> service.type(req, reader));
            assertStatus(HttpStatus.FORBIDDEN, () -> service.readNow(reader));
        }
        for (String role : List.of("sales", "warehouse", "hr")) {
            UserPrincipal other = actor(importer.id(), role);
            assertStatus(HttpStatus.FORBIDDEN, () -> service.rates(30, other));
            assertStatus(HttpStatus.FORBIDDEN, () -> service.type(req, other));
        }
    }

    private static void assertStatus(HttpStatus status, Runnable call) {
        assertThatThrownBy(call::run).isInstanceOf(ApiException.class)
            .extracting(e -> ((ApiException) e).getStatus()).isEqualTo(status);
    }

    private static UserPrincipal actor(long id, String role) {
        return new UserPrincipal(id, role + "@example.test", role, role, id, true, LocalDate.of(2026, 1, 1), false, null, false);
    }
}
