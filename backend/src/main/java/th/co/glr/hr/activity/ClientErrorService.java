package th.co.glr.hr.activity;

import java.time.Instant;
import java.util.Arrays;
import java.util.Objects;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import th.co.glr.hr.activity.ClientErrorDtos.ClientErrorReceipt;
import th.co.glr.hr.activity.ClientErrorDtos.ClientErrorRequest;
import th.co.glr.hr.auth.LoginAttemptTracker;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;

/** Stores an error from a staff member's browser in hr.app_event. Three of its columns (route, type, frames) are sent
 * to AWS, and the owner allows no employee information to leave. So those three are rebuilt here from the parts that
 * fit a strict shape, and whatever does not fit is left out. The browser is never trusted to have done it. */
@Service
public class ClientErrorService {

    static final int MAX_PER_MINUTE = 20;
    static final String UNKNOWN_ROUTE = "(unknown)";

    private static final int MAX_MESSAGE = 1_000;
    private static final int MAX_STACK = 8_000;
    private static final int MAX_LINE = 500;
    private static final int MAX_FRAMES = 30;
    private static final int MAX_SEGMENTS = 8;

    private static final Pattern TYPE = Pattern.compile("[A-Z][A-Za-z]{0,59}");
    /** A fixed word of a route (pricing-requests) or a parameter's name (:ticketId). An id has a digit, so it is neither. */
    private static final Pattern SEGMENT = Pattern.compile("[a-z]{1,30}(?:-[a-z]{1,30}){0,3}|:[A-Za-z]{1,30}");
    private static final Pattern VERSION = Pattern.compile("\\d{1,4}(?:\\.\\d{1,4}){1,3}");
    private static final Pattern VIEWPORT = Pattern.compile("\\d{1,5}x\\d{1,5}");
    /** What follows the "://" of a frame: only the file name, line and column are kept. */
    private static final Pattern SCRIPT =
        Pattern.compile("[^\\s()?#]*/([\\w$.-]{1,120}\\.m?jsx?)(?:\\?[^\\s()]*)?:(\\d{1,7}):(\\d{1,7})\\)?");
    private static final Pattern FUNCTION =
        Pattern.compile("[A-Za-z_$][A-Za-z0-9_$]{0,79}(?:\\.[A-Za-z_$][A-Za-z0-9_$]{0,79}){0,3}");

    private final ActivityLogRepository repository;
    private final LoginAttemptTracker limiter;

    public ClientErrorService(ActivityLogRepository repository, LoginAttemptTracker limiter) {
        this.repository = repository;
        this.limiter = limiter;
    }

    @Transactional
    public ClientErrorReceipt report(UserPrincipal actor, ClientErrorRequest request) {
        if (!"ERROR".equals(request.level()) && !"WARN".equals(request.level())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ระดับข้อผิดพลาดไม่ถูกต้อง");
        }
        String key = "client-error:" + actor.id();
        Instant now = Instant.now();
        if (limiter.retryAfterSeconds(key, now) > 0) {
            return new ClientErrorReceipt(null);
        }
        limiter.recordFailure(key, MAX_PER_MINUTE, 60, 60, now);

        String type = request.type() != null && TYPE.matcher(request.type()).matches() ? request.type() : "Error";
        String message = clean(request.message(), MAX_MESSAGE);
        return new ClientErrorReceipt(repository.insertClientError(new ClientError(
            request.level(),
            routeOf(request.route()),
            type,
            framesOf(request.stack(), request.message()),
            message == null ? type : message,
            pagePathOf(request.pagePath()),
            clean(request.userAgent(), 300),
            matching(VIEWPORT, request.viewport()),
            matching(VERSION, request.appVersion()),
            actor.id())));
    }

    /** The route pattern with anything that is not a plain word or a parameter name turned into {@code :id}. */
    static String routeOf(String route) {
        if (route == null || !route.startsWith("/")) {
            return UNKNOWN_ROUTE;
        }
        return "/" + Arrays.stream(withoutQuery(route).split("/"))
            .filter(segment -> !segment.isEmpty())
            .limit(MAX_SEGMENTS)
            .map(segment -> SEGMENT.matcher(segment).matches() ? segment : ":id")
            .collect(Collectors.joining("/"));
    }

    /** The stack as {@code function (file.js:line:column)} lines, or null when it has no frame. Chrome puts "Type:
     * message" first. That is cut off whole, so a message of several lines cannot pose as frames. */
    static String framesOf(String stack, String message) {
        if (stack == null) {
            return null;
        }
        int header = stack.indexOf(": ") + 2;
        boolean hasHeader = header >= 2 && message != null && stack.startsWith(message, header);
        String frames = hasHeader ? stack.substring(header + message.length()) : stack;
        String text = cut(frames, MAX_STACK).lines()
            .map(ClientErrorService::frameOf)
            .filter(Objects::nonNull)
            .limit(MAX_FRAMES)
            .collect(Collectors.joining("\n"));
        return text.isEmpty() ? null : text;
    }

    /** Chrome writes "at name (https://host/file.js:1:2)", Safari and Firefox "name@https://host/file.js:1:2". */
    private static String frameOf(String raw) {
        String line = raw.strip();
        int scheme = line.indexOf("://");
        if (scheme < 0 || line.length() > MAX_LINE) {
            return null;
        }
        String before = line.substring(0, scheme).replaceFirst("[a-z-]+$", "");
        boolean chrome = before.startsWith("at ");
        if (!chrome && !before.endsWith("@")) {
            return null;
        }
        Matcher script = SCRIPT.matcher(line.substring(scheme + 3));
        if (!script.matches()) {
            return null;
        }
        String place = script.group(1) + ":" + script.group(2) + ":" + script.group(3);
        String name = chrome
            ? before.substring(3).replaceFirst("^(?:async )?(?:new )?", "").replaceFirst("(?: \\[as [^\\]]*])? ?\\($", "")
            : before.substring(0, before.length() - 1);
        return FUNCTION.matcher(name).matches() ? name + " (" + place + ")" : place;
    }

    /** The query is left out even here: it can hold a search for a person, and a password reset link has a token. */
    private static String pagePathOf(String path) {
        return path == null || !path.startsWith("/") ? null : clean(withoutQuery(path), 300);
    }

    private static String withoutQuery(String path) {
        return path.split("[?#]", 2)[0];
    }

    private static String matching(Pattern shape, String value) {
        return value != null && shape.matcher(value).matches() ? value : null;
    }

    /** Cut, with control characters as spaces (Postgres refuses a NUL), or null when nothing is left. */
    private static String clean(String value, int max) {
        if (value == null) {
            return null;
        }
        String text = cut(value, max).replaceAll("\\p{Cntrl}", " ").strip();
        return text.isEmpty() ? null : text;
    }

    /** Cuts without splitting a surrogate pair. */
    private static String cut(String value, int max) {
        if (value.length() <= max) {
            return value;
        }
        return value.substring(0, Character.isHighSurrogate(value.charAt(max - 1)) ? max - 1 : max);
    }
}
