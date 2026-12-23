package th.co.glr.hr.pricing;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpStatus;
import org.springframework.web.client.RestClient;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.config.AppProperties;

/** Review fix (2026-09-28): BotFxFetchService#fetchNow() previously had no throttle at all, so 20 CEO-console
 * clicks could exhaust BOT's ~100-calls/hour-per-token budget and make the 18:00
 * BotFxFetchService#fetchDailyRates() 429 silently. */
class BotFxFetchServiceTest {

    private static final ZoneId BANGKOK = ZoneId.of("Asia/Bangkok");

    /** A BOT response carrying a real, parseable rate for every currency queried (the mocked RestClient returns
     * this same body regardless of which currency was requested — the URI itself, captured separately, is what
     * proves which currency/date was actually asked for). */
    private static final String VALID_BOT_JSON = """
        {"result": {"data": {"data_detail": [{"period": "2026-09-25", "currency_id": "USD", "selling": "36.5000"}]}}}
        """;

    /** — the case B1 exists for: a second manual call inside the 10-minute window must be refused with a 429
     * carrying the remaining-seconds message frontend/src/features/attendanceCalendar/holidayFetch.js's
     * parseCooldownSeconds parses, and. */
    @Test
    void cooldownBlocksASecondImmediateManualCallAndMakesNoBotCall() {
        MutableClock clock = new MutableClock(Instant.parse("2026-06-01T10:00:00Z"));
        MockedRestClient rest = mockRestClient(VALID_BOT_JSON);
        BotFxFetchService service = serviceWithClock(mock(FxRateRepository.class), rest.client, clock, "fake-token");

        // First attempt: allowed through, and it does reach BOT (proves the mock is wired, not merely never called for
        // an unrelated reason) -- one GET per TRACKED_CURRENCIES entry.
        service.fetchNow();
        verify(rest.client, times(5)).get();

        // Second call, same instant: refused before any further BOT interaction, and the message carries the
        // remaining-seconds figure holidayFetch.js's parseCooldownSeconds parses.
        assertThatThrownBy(service::fetchNow)
            .isInstanceOf(ApiException.class)
            .extracting(ex -> ((ApiException) ex).getStatus())
            .isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
        assertThatThrownBy(service::fetchNow)
            .hasMessageMatching(".*\\(ประมาณ \\d+ วินาที\\).*");

        // Still exactly 5 -- the refused calls above made no additional BOT request.
        verify(rest.client, times(5)).get();
    }

    /** the Bangkok-date fix. */
    @Test
    void aFetchAsksUpToTheBangkokDayAndStoresTheRateUnderItsPublicationDate() {
        Instant fixedInstant = Instant.parse("2026-09-27T18:30:00Z");
        MutableClock clock = new MutableClock(fixedInstant);
        MockedRestClient rest = mockRestClient(VALID_BOT_JSON);
        FxRateRepository repo = mock(FxRateRepository.class);
        when(repo.upsertFromBot(anyString(), any(), any())).thenReturn(true);
        BotFxFetchService service = serviceWithClock(repo, rest.client, clock, "fake-token");

        BotFxFetchService.FxFetchResult result = service.fetchNow();

        assertThat(result.asOf()).isEqualTo("2026-09-25");
        assertThat(result.updated()).isEqualTo(5);

        ArgumentCaptor<String> uriCaptor = ArgumentCaptor.forClass(String.class);
        verify(rest.uriSpec, times(5)).uri(uriCaptor.capture());
        assertThat(uriCaptor.getAllValues()).allSatisfy(uri -> {
            assertThat(uri).contains("start_period=2026-09-14").contains("end_period=2026-09-28");
        });

        verify(repo, times(4)).upsertFromBot(
            anyString(), eq(new BigDecimal("36.5000")), eq(LocalDate.of(2026, 9, 25)));
    }

    /** BOT quotes yen per 100; stored rates are per 1. The newest row with a rate wins, wherever it sits. */
    @Test
    void storesTheNewestRateAsBahtPerOneUnit() {
        MockedRestClient rest = mockRestClient("""
            {"result": {"data": {"data_detail": [
              {"period": "2026-09-24", "currency_name_eng": "JAPAN : YEN (100 YEN) (JPY) ", "selling": "21.9999"},
              {"period": "2026-09-25", "currency_name_eng": "JAPAN : YEN (100 YEN) (JPY) ", "selling": "21.6720"},
              {"period": "2026-09-26", "selling": ""}]}}}
            """);
        FxRateRepository repo = mock(FxRateRepository.class);
        BotFxFetchService service = serviceWithClock(repo, rest.client,
            new MutableClock(Instant.parse("2026-09-27T12:00:00Z")), "fake-token");

        BotFxFetchService.FxFetchResult result = service.fetchNow();

        verify(repo).upsertFromBot("JPY", new BigDecimal("0.216720"), LocalDate.of(2026, 9, 25));
        // The mock keeps every stored rate, so nothing may be reported as updated.
        assertThat(result.updated()).isZero();
        assertThat(result.asOf()).isEqualTo("2026-09-25");
    }

    @Test
    void yenIsDividedByOneHundredEvenWhenBotStatesNoUnit() {
        FxRateRepository repo = mock(FxRateRepository.class);
        BotFxFetchService service = serviceWithClock(repo, mockRestClient(VALID_BOT_JSON).client,
            new MutableClock(Instant.parse("2026-09-27T12:00:00Z")), "fake-token");

        service.fetchNow();

        verify(repo).upsertFromBot("JPY", new BigDecimal("0.365000"), LocalDate.of(2026, 9, 25));
        verify(repo).upsertFromBot("USD", new BigDecimal("36.5000"), LocalDate.of(2026, 9, 25));
    }

    private BotFxFetchService serviceWithClock(FxRateRepository repo, RestClient restClient, Clock clock, String token) {
        RestClient.Builder builder = mock(RestClient.Builder.class);
        when(builder.build()).thenReturn(restClient);
        AppProperties props = new AppProperties();
        props.getBot().setFxApiToken(token);
        return new BotFxFetchService(repo, props, builder, new ObjectMapper(), clock);
    }

    /** Bundles the mocked RestClient together with the URI-spec step of its fluent chain, since
     * #aFetchAtOneThirtyAmBangkokTimeUsesTheBangkokCalendarDayNotTheUtcOne needs to capture the exact URI each
     * currency was requested with. */
    private record MockedRestClient(RestClient client, RestClient.RequestHeadersUriSpec uriSpec) {}

    @SuppressWarnings({"unchecked", "rawtypes"})
    private MockedRestClient mockRestClient(String jsonBody) {
        RestClient restClient = mock(RestClient.class);
        RestClient.RequestHeadersUriSpec uriSpec = mock(RestClient.RequestHeadersUriSpec.class);
        RestClient.RequestHeadersSpec headersSpec = mock(RestClient.RequestHeadersSpec.class);
        RestClient.ResponseSpec responseSpec = mock(RestClient.ResponseSpec.class);
        when(restClient.get()).thenReturn(uriSpec);
        when(uriSpec.uri(anyString())).thenReturn(headersSpec);
        when(headersSpec.header(anyString(), anyString())).thenReturn(headersSpec);
        when(headersSpec.retrieve()).thenReturn(responseSpec);
        when(responseSpec.body(String.class)).thenReturn(jsonBody);
        return new MockedRestClient(restClient, uriSpec);
    }

    /** A {@link Clock} pinned to a chosen instant and zone. */
    private static final class MutableClock extends Clock {
        private Instant instant;
        private final ZoneId zone;

        MutableClock(Instant instant) {
            this(instant, BANGKOK);
        }

        private MutableClock(Instant instant, ZoneId zone) {
            this.instant = instant;
            this.zone = zone;
        }

        @Override
        public ZoneId getZone() {
            return zone;
        }

        @Override
        public Clock withZone(ZoneId newZone) {
            return new MutableClock(instant, newZone);
        }

        @Override
        public Instant instant() {
            return instant;
        }
    }
}
