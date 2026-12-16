package th.co.glr.hr.timing;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.servlet.HandlerMapping;
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;

/** The timing filter, recorder and repository together on real Postgres: what is stored, what never is, and that a
 * broken database never reaches the request. */
class RequestTimingIntegrationTest extends AbstractPostgresIntegrationTest {

    @Test
    void addsRequestsOfOneKindIntoOneRowAndNeverStoresTheAddress() throws Exception {
        // Two starts, so the second batch lands on the row the first one made.
        send(new RequestTimingRepository(jdbc), "GET", "/api/tickets/501", "/api/tickets/{id}", 200);
        send(new RequestTimingRepository(jdbc), "GET", "/api/tickets/502", "/api/tickets/{id}", 500);
        send(new RequestTimingRepository(jdbc), "SOMCHAI", "/api/somchai@x.test", "/**", 404);

        List<Map<String, Object>> rows = jdbc.queryForList("""
            SELECT method, route, sum(calls) AS calls, sum(errors) AS errors, sum(le_100) AS le_100
              FROM hr.request_timing GROUP BY method, route ORDER BY method
            """, Map.of());
        assertThat(rows).containsExactly(
            Map.of("method", "GET", "route", "/api/tickets/{id}", "calls", 2L, "errors", 1L, "le_100", 2L),
            Map.of("method", "OTHER", "route", "(unmatched)", "calls", 1L, "errors", 0L, "le_100", 1L));
    }

    @Test
    void aRefusingDatabaseNeverReachesTheRequest() throws Exception {
        RequestTimingRepository broken = mock(RequestTimingRepository.class);
        doThrow(new DataAccessResourceFailureException("down")).when(broken).addAll(any());

        assertThat(send(broken, "GET", "/api/tickets", "/api/tickets", 200).getStatus()).isEqualTo(200);
    }

    @Test
    void anEscapingExceptionCountsAsAnErrorAndStillEscapes() {
        RequestTimingRecorder recorder = new RequestTimingRecorder(new RequestTimingRepository(jdbc));
        FilterChain failing = (request, response) -> {
            throw new ServletException("boom");
        };

        assertThatThrownBy(() -> new RequestTimingFilter(recorder).doFilter(
            request("GET", "/api/tickets", "/api/tickets"), new MockHttpServletResponse(), failing))
            .isInstanceOf(ServletException.class);
        recorder.shutdown();

        assertThat(jdbc.queryForObject("SELECT sum(errors) FROM hr.request_timing", Map.of(), Long.class)).isEqualTo(1L);
    }

    @Test
    void cleanUpDeletesOnlyRowsOlderThanNinetyDays() {
        jdbc.update("""
            INSERT INTO hr.request_timing (hour_at, method, route, calls, errors, total_ms, max_ms, le_100)
            VALUES (now() - interval '91 days', 'GET', '/api/old', 1, 0, 5, 5, 1),
                   (now() - interval '89 days', 'GET', '/api/kept', 1, 0, 5, 5, 1)
            """, Map.of());

        new RequestTimingCleanupJob(new RequestTimingRepository(jdbc)).deleteOld();

        assertThat(jdbc.queryForList("SELECT route FROM hr.request_timing", Map.of(), String.class))
            .containsExactly("/api/kept");
    }

    /** One request through the real filter, then a normal stop, which writes out what is in memory. */
    private static MockHttpServletResponse send(RequestTimingRepository repository, String method, String address,
                                                String pattern, int status) throws Exception {
        RequestTimingRecorder recorder = new RequestTimingRecorder(repository);
        MockHttpServletResponse response = new MockHttpServletResponse();
        new RequestTimingFilter(recorder).doFilter(request(method, address, pattern), response,
            (req, res) -> response.setStatus(status));
        recorder.shutdown();
        return response;
    }

    private static MockHttpServletRequest request(String method, String address, String pattern) {
        MockHttpServletRequest request = new MockHttpServletRequest(method, address);
        request.setAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE, pattern);
        return request;
    }
}
