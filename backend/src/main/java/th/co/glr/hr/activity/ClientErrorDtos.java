package th.co.glr.hr.activity;

/** Wire shapes of {@code POST /api/client-errors}. */
public final class ClientErrorDtos {

    private ClientErrorDtos() {
    }

    /** What the browser says went wrong. level is ERROR or WARN; route is the matched route pattern, such as
     * {@code /tickets/:id}; stack is the browser's raw text. Who reported it is deliberately not a field. */
    public record ClientErrorRequest(String level, String type, String message, String stack, String route,
                                     String pagePath, String userAgent, String viewport, String appVersion) {
    }

    /** id is the hr.app_event id shown as ER-id, or null when the report was dropped by the rate limit. */
    public record ClientErrorReceipt(Long id) {
    }
}
