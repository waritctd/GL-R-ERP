package th.co.glr.hr.timing;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.Set;
import org.jspecify.annotations.NonNull;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.servlet.HandlerMapping;

/** Times every /api/ request. It sits before the session and sign in checks on purpose, because every request pays
 * for those too. */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 1)
public class RequestTimingFilter extends OncePerRequestFilter {

    static final String UNMATCHED = "(unmatched)";

    private static final ZoneId BANGKOK = ZoneId.of("Asia/Bangkok");

    /** This filter runs before the firewall that refuses made up methods, and a method is free text until then. */
    private static final Set<String> METHODS =
        Set.of("GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS");

    private final RequestTimingRecorder recorder;

    public RequestTimingFilter(RequestTimingRecorder recorder) {
        this.recorder = recorder;
    }

    @Override
    protected boolean shouldNotFilter(@NonNull HttpServletRequest request) {
        return !request.getRequestURI().startsWith("/api/");
    }

    @Override
    protected void doFilterInternal(
        @NonNull HttpServletRequest request,
        @NonNull HttpServletResponse response,
        @NonNull FilterChain filterChain
    ) throws ServletException, IOException {
        OffsetDateTime hourAt = OffsetDateTime.now(BANGKOK).truncatedTo(ChronoUnit.HOURS);
        long startedNanos = System.nanoTime();
        boolean finished = false;
        try {
            filterChain.doFilter(request, response);
            finished = true;
        } finally {
            // An exception that escapes still reads status 200 here, so it has to count as an error by itself.
            boolean error = !finished || response.getStatus() >= 500;
            int durationMs = (int) Math.min(Integer.MAX_VALUE, (System.nanoTime() - startedNanos) / 1_000_000L);
            recorder.record(new RequestTiming(hourAt, methodOf(request), routeOf(request), error, durationMs));
        }
    }

    private static String methodOf(HttpServletRequest request) {
        return METHODS.contains(request.getMethod()) ? request.getMethod() : "OTHER";
    }

    /** The pattern Spring matched, never the address itself. Unknown addresses match /** and refused ones match
     * nothing. */
    private static String routeOf(HttpServletRequest request) {
        Object pattern = request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE);
        String route = pattern == null ? "" : pattern.toString();
        return route.startsWith("/api/") ? route : UNMATCHED;
    }
}
