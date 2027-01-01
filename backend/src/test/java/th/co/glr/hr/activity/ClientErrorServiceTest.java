package th.co.glr.hr.activity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.http.HttpStatus;
import th.co.glr.hr.activity.ClientErrorDtos.ClientErrorRequest;
import th.co.glr.hr.auth.LoginAttemptTracker;
import th.co.glr.hr.auth.UserPrincipal;

/** What a browser error may carry out of the office (route, type, frames), and how many one person may send. */
class ClientErrorServiceTest {

    private final ActivityLogRepository repository = mock(ActivityLogRepository.class);
    private final ClientErrorService service = new ClientErrorService(repository, new LoginAttemptTracker());

    @Test
    void framesKeepOnlyTheFunctionFileLineAndColumn_inChromeAndSafariForm() {
        String message = "ไม่พบ สมชาย ตัวอย่าง\nเงินเดือน 45,000";
        String chrome = "TypeError: " + message + """

                at render (https://glr.example/assets/DealPaymentsTab-C4x9.js:1:18234)
                at async Object.load [as fetch] (https://glr.example/assets/api-Bq_2.js?employee=1100000000001:2:7)
                at https://glr.example/src/App.jsx:10:3
                at Array.map (<anonymous>)
                at https://glr.example/employees/1100000000001:5:6
                at สมชาย (https://glr.example/assets/index.js:3:4)
            """;
        assertThat(ClientErrorService.framesOf(chrome, message)).isEqualTo("""
            render (DealPaymentsTab-C4x9.js:1:18234)
            Object.load (api-Bq_2.js:2:7)
            App.jsx:10:3
            index.js:3:4""");

        assertThat(ClientErrorService.framesOf("""
            render@https://glr.example/assets/index-Ab1.js:9:120
            @https://glr.example/assets/index-Ab1.js:9:200
            map@[native code]
            somchai@example.com""", "x")).isEqualTo("render (index-Ab1.js:9:120)\nindex-Ab1.js:9:200");

        assertThat(ClientErrorService.framesOf("สมชาย ตัวอย่าง 1100000000001", "x")).isNull();
        assertThat(ClientErrorService.framesOf(null, null)).isNull();
    }

    @Test
    void noPartOfAMessageIsTakenForAFrame() {
        String fake = "    at Somchai.Jaidee (https://x/a.js:1:1)";
        String real = "    at pay (https://glr.example/assets/Pay-A1.js:1:2)";
        // The browser sends the first 2,000 characters of the message; the stack still holds all of it.
        String sent = "x".repeat(2_000);
        String stack = "Error: " + sent + "\n" + fake + "\n\n" + real;
        assertThat(ClientErrorService.framesOf(stack, sent)).isEqualTo("pay (Pay-A1.js:1:2)");

        // A frame-like line in what was sent: nothing is kept, in either browser's form.
        assertThat(ClientErrorService.framesOf("Error: a\n" + fake + "\n" + real, "a\n" + fake)).isNull();
        assertThat(ClientErrorService.framesOf("pay@https://glr.example/a.js:1:2", "a\nSomchai@https://x/a.js:1:1"))
            .isNull();
    }

    @ParameterizedTest
    @CsvSource({
        "/tickets/:ticketId/import-requests/:irId, /tickets/:ticketId/import-requests/:irId",
        "/, /",
        "/tickets/1284, /tickets/:id",
        "/employees/somchai@example.com?name=somchai, /employees/:id",
        "/employees/สมชาย, /employees/:id",
        "https://glr.example/tickets/1, (unknown)",
        ", (unknown)",
    })
    void theRouteNeverCarriesAnIdOrAQuery(String sent, String stored) {
        assertThat(ClientErrorService.routeOf(sent)).isEqualTo(stored);
    }

    @Test
    void onePersonCanSendTwentyAMinute_theRestAreDroppedQuietly_andOthersAreNotAffected() {
        when(repository.insertClientError(any())).thenReturn(7L);
        for (int n = 0; n < ClientErrorService.MAX_PER_MINUTE; n++) {
            assertThat(service.report(person(1), request("ERROR")).id()).isEqualTo(7L);
        }
        assertThat(service.report(person(1), request("ERROR")).id()).isNull();
        verify(repository, times(ClientErrorService.MAX_PER_MINUTE)).insertClientError(any());

        assertThat(service.report(person(2), request("WARN")).id()).isEqualTo(7L);
    }

    @Test
    void onePersonCanSendTwoHundredADay() {
        // Without the minute limit, which would stop the loop at twenty.
        ClientErrorService daily = new ClientErrorService(repository, new LoginAttemptTracker() {
            @Override
            public void recordFailure(String key, int max, long window, long lockout, Instant now) {
                if (!key.startsWith("client-error:")) {
                    super.recordFailure(key, max, window, lockout, now);
                }
            }
        });
        when(repository.insertClientError(any())).thenReturn(7L);
        for (int n = 0; n < ClientErrorService.MAX_PER_DAY; n++) {
            assertThat(daily.report(person(1), request("ERROR")).id()).isEqualTo(7L);
        }
        assertThat(daily.report(person(1), request("ERROR")).id()).isNull();
        assertThat(daily.report(person(2), request("ERROR")).id()).isEqualTo(7L);
    }

    @Test
    void onlyErrorAndWarnAreAccepted() {
        assertThatThrownBy(() -> service.report(person(1), request("INFO")))
            .hasFieldOrPropertyWithValue("status", HttpStatus.BAD_REQUEST);
    }

    private static ClientErrorRequest request(String level) {
        return new ClientErrorRequest(level, "TypeError", "x", null, "/leave", "/leave", "Chrome", "390x844", "2.79.0");
    }

    private static UserPrincipal person(long id) {
        return new UserPrincipal(id, "u" + id + "@example.com", "U" + id, "employee", id, true,
            LocalDate.of(2020, 1, 1), false, null, false);
    }
}
