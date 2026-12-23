package th.co.glr.hr.pricing;

import static org.hamcrest.Matchers.nullValue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiExceptionHandler;

/**
 * Owner ruling 2026-08-02 — {@code GET /api/fx-rates} widened from issue #388's
 * {@code ceo}/{@code import} gate by exactly one role, to {@code sales}, so the deal-create modal's
 * "ราคาตั้ง (ประมาณการ)" estimate can convert a catalog price to THB for a plain {@code sales}
 * session. It was NOT opened to every authenticated session — the owner's words were "should only
 * be to sale". The owner widened it once more on 2026-10-29 (role check RC-01), to
 * {@code sales_manager}. See {@link FxRateController#READ_ROLES}'s javadoc for the full reasoning,
 * including why this does NOT relax {@code PriceCalcConfigController}.
 *
 * <p>This class proves the DECISION (which branch the role check takes).
 * {@code CatalogPricingReadAuthzIntegrationTest} proves the ENFORCEMENT on real Postgres through the
 * real repository — Mockito cannot reach that. Cases are written the wrong way round where it
 * matters: the write gate must NOT have widened along with the read, and the read must still DENY
 * everyone outside the ruling. That deny case is the one that catches a future re-widening; a
 * suite that only asserts "sales can read" stays green with the gate wide open.
 */
class FxRateControllerTest {
    /**
     * The 2026-08-02 ruling plus {@code sales_manager}, owner ruling 2026-10-29 (role check RC-01:
     * the deal page converts foreign-currency prices to THB for SM too). Anything added here is a
     * new ruling, not a refactor.
     */
    private static final List<String> READ_ALLOWED = List.of("ceo", "import", "sales", "sales_manager");

    /** Everyone else. */
    private static final List<String> READ_DENIED =
        List.of("employee", "warehouse", "qc", "hr", "account");

    /** Everyone but CEO — the write gate that /fetch-now shares with upsert. */
    private static final List<String> WRITE_DENIED =
        List.of("import", "sales", "sales_manager", "account", "hr", "employee", "warehouse", "qc");

    private final FxRateRepository fxRates = mock(FxRateRepository.class);
    private final BotFxFetchService botFx = mock(BotFxFetchService.class);
    private final MockMvc mvc = MockMvcBuilders
        .standaloneSetup(new FxRateController(fxRates, new SessionContext(), botFx))
        .setControllerAdvice(new ApiExceptionHandler())
        .build();

    @Test
    void listIsAllowedForTheRuledReadRoles() throws Exception {
        when(fxRates.findAll()).thenReturn(List.of());
        for (String role : READ_ALLOWED) {
            mvc.perform(get("/api/fx-rates").session(session(role)))
                .andExpect(status().is2xxSuccessful());
        }
    }

    /** The case that catches a re-widening. Wrong-way-round on purpose. */
    @Test
    void listIsForbiddenForEveryRoleOutsideTheRuling() throws Exception {
        when(fxRates.findAll()).thenReturn(List.of());
        for (String role : READ_DENIED) {
            mvc.perform(get("/api/fx-rates").session(session(role)))
                .andExpect(status().isForbidden());
        }
    }

    /** The manual FX fetch is a WRITE (it upserts rates), so it stays on the CEO write gate. */
    @Test
    void ceoCanTriggerManualFxFetch() throws Exception {
        when(botFx.fetchNow())
            .thenReturn(new BotFxFetchService.FxFetchResult(2, 5, "2026-09-24", List.of("USD", "EUR")));
        mvc.perform(post("/api/fx-rates/fetch-now").session(session("ceo")))
            .andExpect(status().is2xxSuccessful());
    }

    /** Wrong-way-round: everyone but CEO must be refused — the case that catches a widened gate. */
    @Test
    void manualFxFetchIsForbiddenForEveryoneButCeo() throws Exception {
        for (String role : WRITE_DENIED) {
            mvc.perform(post("/api/fx-rates/fetch-now").session(session(role)))
                .andExpect(status().isForbidden());
        }
    }

    /** The margin is costing policy: sales read the same list for the rate, and must not see it. */
    @Test
    void salesDoNotSeeTheMargin() throws Exception {
        when(fxRates.findAll()).thenReturn(List.of(eur()));
        for (String role : List.of("ceo", "import")) {
            mvc.perform(get("/api/fx-rates").session(session(role)))
                .andExpect(jsonPath("$.fxRates[0].marginPct").value(8.6));
        }
        for (String role : List.of("sales", "sales_manager")) {
            mvc.perform(get("/api/fx-rates").session(session(role)))
                .andExpect(jsonPath("$.fxRates[0].rateToThb").value(36.8261))
                .andExpect(jsonPath("$.fxRates[0].marginPct").value(nullValue()));
        }
    }

    @Test
    void marginIsSetByTheCeoOnly_from0To20Percent_andNotOnBaht() throws Exception {
        when(fxRates.updateMargin(eq("EUR"), any(), eq(1L))).thenReturn(Optional.of(eur()));
        for (String ok : List.of("0", "8.6", "20")) {
            mvc.perform(putMargin("EUR", ok, "ceo")).andExpect(status().isOk());
        }
        for (String bad : List.of("-1", "20.01", "8.655", "null")) {
            mvc.perform(putMargin("EUR", bad, "ceo")).andExpect(status().isBadRequest());
        }
        mvc.perform(putMargin("THB", "1", "ceo")).andExpect(status().isBadRequest());
        for (String role : WRITE_DENIED) {
            mvc.perform(putMargin("EUR", "8.6", role)).andExpect(status().isForbidden());
        }
        verify(fxRates, times(3)).updateMargin(eq("EUR"), any(), eq(1L));
    }

    private MockHttpServletRequestBuilder putMargin(String currency, String pct, String role) {
        return put("/api/fx-rates/" + currency + "/margin").session(session(role))
            .contentType(MediaType.APPLICATION_JSON).content("{\"marginPct\":" + pct + "}");
    }

    private FxRateDto eur() {
        return new FxRateDto(1L, "EUR", new BigDecimal("36.8261"), LocalDate.of(2026, 12, 22), Instant.now(), "BOT",
            Instant.now(), new BigDecimal("8.6"));
    }

    private MockHttpSession session(String role) {
        MockHttpSession session = new MockHttpSession();
        session.setAttribute(SessionContext.SESSION_USER_KEY,
            new UserPrincipal(1L, role + "@glr.co.th", "Test User", role, 1L,
                true, LocalDate.of(2026, 1, 1), false, 1L, false));
        return session;
    }
}
