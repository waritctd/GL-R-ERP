package th.co.glr.hr.common;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

class ApiExceptionHandlerTest {
    private final ApiExceptionHandler handler = new ApiExceptionHandler();

    @Test
    void noResourceFoundReturns404NotUnexpected500() {
        NoResourceFoundException exception =
            new NoResourceFoundException(org.springframework.http.HttpMethod.GET, "/", "/");

        ResponseEntity<ApiExceptionHandler.ErrorResponse> response = handler.handleNoResourceFound(exception);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(response.getBody()).isNotNull();
        assertThat(response.getBody().status()).isEqualTo(404);
    }

    @Test
    void wrongVerbReturns405WithAllowHeaderNot500() {
        // GET on a POST-only endpoint.
        HttpRequestMethodNotSupportedException exception =
            new HttpRequestMethodNotSupportedException("GET", List.of("POST"));

        ResponseEntity<ApiExceptionHandler.ErrorResponse> response =
            handler.handleMethodNotSupported(exception);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.METHOD_NOT_ALLOWED);
        assertThat(response.getBody()).isNotNull();
        assertThat(response.getBody().status()).isEqualTo(405);
        // RFC 9110 §15.5.6 requires Allow on a 405.
        assertThat(response.getHeaders().getAllow()).containsExactly(HttpMethod.POST);
    }

    // Upload endpoints: a malformed request is the CLIENT's error, never a 500 ────────── All three of these
    // reached handleUnexpected before these handlers existed, so every one of the eleven multipart endpoints
    // answered 500 to an ordinary client mistake.

    @Test
    void aDatabaseConstraintViolationReturns409WithoutSqlOrConstraintNames() {
        var exception = new org.springframework.dao.DataIntegrityViolationException(
            "duplicate key value violates unique constraint \"ux_delivery_request_open\"");

        ResponseEntity<ApiExceptionHandler.ErrorResponse> response =
            handler.handleDataIntegrity(exception, new MockHttpServletRequest("POST", "/api/whatever"));

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(response.getBody().message()).doesNotContain("ux_", "constraint").containsPattern("[\\u0E00-\\u0E7F]");
    }

    @Test
    void unexpectedExceptionStillReturns500() {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/whatever");

        ResponseEntity<ApiExceptionHandler.ErrorResponse> response =
            handler.handleUnexpected(new RuntimeException("boom"), request);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR);
        assertThat(response.getBody()).isNotNull();
        assertThat(response.getBody().message()).isEqualTo("เกิดข้อผิดพลาดภายในระบบ");
    }

}
