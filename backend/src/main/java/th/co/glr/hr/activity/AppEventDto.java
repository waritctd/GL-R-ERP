package th.co.glr.hr.activity;

import java.time.OffsetDateTime;

/** One {@code hr.app_event} row as the admin page renders it. Everything after durationMs is set only for kind UI, an
 * error in someone's browser; feedbackId is the แจ้งปัญหา request that person sent about it, if any. */
public record AppEventDto(
    long id,
    OffsetDateTime at,
    String kind,
    String level,
    String logger,
    String message,
    String exceptionType,
    String exceptionMessage,
    String firstFrame,
    String correlationId,
    Integer durationMs,
    String pagePath,
    String userAgent,
    String viewport,
    String appVersion,
    String employeeCode,
    String employeeName,
    Long feedbackId
) {
}
