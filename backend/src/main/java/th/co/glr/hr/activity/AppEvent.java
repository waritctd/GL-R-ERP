package th.co.glr.hr.activity;

import java.time.OffsetDateTime;

/** One application event bound for hr.app_event — a WARN/ERROR log line, or one execution of a @Scheduled
 * worker. firstFrame is deliberately one frame rather than a stack trace. See V159: this ends up on a web
 * page, and a whole trace is where a connection string or an employee's data leaks. messagePattern and stackFrames
 * are the two fields that may leave the office (see V318), so they hold code only: never a value, never an exception
 * message. */
public record AppEvent(
    OffsetDateTime at,
    String kind,              // LOG | JOB
    String level,             // WARN | ERROR | INFO
    String logger,
    String message,
    String exceptionType,
    String exceptionMessage,
    String firstFrame,
    String correlationId,
    String thread,
    Integer durationMs,
    String messagePattern,
    String stackFrames
) {
    public static final String KIND_LOG = "LOG";
    public static final String KIND_JOB = "JOB";
}
