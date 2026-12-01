package th.co.glr.hr.auth;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import java.io.IOException;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import org.jspecify.annotations.NonNull;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.convert.DurationStyle;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.authentication.WebAuthenticationDetailsSource;
import org.springframework.session.Session;
import org.springframework.session.SessionRepository;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/** Turns the session's principal into the request's authentication — after first bringing that principal up to
 * date with the employee row it stands for. The re-check (owner ruling 2026-10-06, alongside "a session never
 * expires" — sales feedback #8). */
@Component
public class SessionSecurityFilter extends OncePerRequestFilter {

    private final SessionAccountResolver accounts;
    private final ViewAsService viewAs;
    private final int signedInSeconds;
    private final ObjectProvider<SessionRepository<? extends Session>> sessionRepository;

    public SessionSecurityFilter(SessionAccountResolver accounts, ViewAsService viewAs,
                                 @Value("${app.session.signed-in-timeout}") String signedInTimeoutValue,
                                 ObjectProvider<SessionRepository<? extends Session>> sessionRepository) {
        this.sessionRepository = sessionRepository;
        // A bare number means seconds, as it did for server.servlet.session.timeout (not @Value's milliseconds).
        Duration signedInTimeout = DurationStyle.detectAndParse(signedInTimeoutValue, ChronoUnit.SECONDS);
        this.accounts = accounts;
        this.viewAs = viewAs;
        // Zero is "already expired"; a negative interval survives Spring Session's logout delete.
        if (signedInTimeout.toSeconds() <= 0) {
            throw new IllegalStateException("app.session.signed-in-timeout must be positive, was " + signedInTimeout);
        }
        this.signedInSeconds = Math.toIntExact(signedInTimeout.toSeconds());
    }

    @Override
    protected void doFilterInternal(
        @NonNull HttpServletRequest request,
        @NonNull HttpServletResponse response,
        @NonNull FilterChain filterChain
    ) throws ServletException, IOException {
        try {
            enforceConfiguredLimit(request);
            UserPrincipal user = currentPrincipal(request);
            if (user != null) {
                user = viewAsTarget(request, user);
                UsernamePasswordAuthenticationToken authentication = new UsernamePasswordAuthenticationToken(
                    user,
                    null,
                    List.of(new SimpleGrantedAuthority(toRoleAuthority(user.role())))
                );
                authentication.setDetails(new WebAuthenticationDetailsSource().buildDetails(request));
                SecurityContextHolder.getContext().setAuthentication(authentication);
            }
            filterChain.doFilter(request, response);
            extendIfSignedIn(request);
        } finally {
            SecurityContextHolder.clearContext();
        }
    }

    /**
     * A session stored under a LONGER interval than the one configured now (APP_SESSION_TIMEOUT lowered) is held
     * to the configured one: ended if it sat idle past it, else cut down to it. The stored copy is read because the
     * session in hand already carries this request as its last access.
     */
    private void enforceConfiguredLimit(HttpServletRequest request) {
        HttpSession session = request.getSession(false);
        if (session == null || session.getMaxInactiveInterval() <= signedInSeconds) {
            return;
        }
        SessionRepository<? extends Session> repository = sessionRepository.getIfAvailable();
        Session stored = repository == null ? null : repository.findById(session.getId());
        Instant lastAccessed = stored != null ? stored.getLastAccessedTime()
            : Instant.ofEpochMilli(session.getLastAccessedTime());
        if (Instant.now().isAfter(lastAccessed.plusSeconds(signedInSeconds))) {
            session.invalidate();
        } else {
            session.setMaxInactiveInterval(signedInSeconds);
        }
    }

    /** A new session gets server.servlet.session.timeout (short, for anonymous hits); once it carries a principal —
     * signed in during this request or before — it gets the signed-in lifetime. */
    private void extendIfSignedIn(HttpServletRequest request) {
        HttpSession session = request.getSession(false);
        if (session != null && session.getAttribute(SessionContext.SESSION_USER_KEY) != null
            && session.getMaxInactiveInterval() != signedInSeconds) {
            session.setMaxInactiveInterval(signedInSeconds);
        }
    }

    /** The principal this request should run as, or {@code null} for none. */
    private UserPrincipal currentPrincipal(HttpServletRequest request) {
        HttpSession session = request.getSession(false);
        Object value = session == null ? null : session.getAttribute(SessionContext.SESSION_USER_KEY);
        if (!(value instanceof UserPrincipal stored)) {
            return null;
        }
        if (session.getAttribute(SessionContext.SESSION_SIGNED_IN_AT_KEY) == null) {
            return stored;
        }
        Optional<UserPrincipal> current = accounts.current(stored.id());
        if (current.isEmpty()) {
            if (session.getAttribute(SessionContext.VIEW_AS_USER_KEY) instanceof UserPrincipal target) {
                viewAs.recordStopQuietly(stored, target, SessionContext.viewAsId(session));
            }
            session.invalidate();
            return null;
        }
        if (!current.get().equals(stored)) {
            SessionContext.replacePrincipal(session, current.get());
        }
        return current.get();
    }

    /**
     * While the owner is viewing as someone, the authentication (and so every {@code @PreAuthorize})
     * is the TARGET's, refreshed from the database like a real session is. A target who has gone
     * inactive or been deleted ends the view only — the real actor stays signed in.
     * {@code mustChangePassword} is forced false: it is the target's flag, not the actor's, and
     * must not lock the owner out of the exit button.
     */
    private UserPrincipal viewAsTarget(HttpServletRequest request, UserPrincipal real) {
        HttpSession session = request.getSession(false);
        if (session == null || !(session.getAttribute(SessionContext.VIEW_AS_USER_KEY) instanceof UserPrincipal stored)) {
            return real;
        }
        Optional<UserPrincipal> target = accounts.current(stored.id());
        // The owner gate is re-checked live: losing it (code changed, deactivated) ends the view too.
        if (target.isEmpty() || !viewAs.mayViewAs(real.id())) {
            // The SPA's parallel requests all see the dead view (each on its own copy of the session, so this mutex
            // does not span them); recordStopQuietly writes the audit row only while the view is still open.
            synchronized (org.springframework.web.util.WebUtils.getSessionMutex(session)) {
                if (session.getAttribute(SessionContext.VIEW_AS_USER_KEY) != null) {
                    viewAs.recordStopQuietly(real, stored, SessionContext.viewAsId(session));
                    SessionContext.stopViewAs(session);
                }
            }
            return real;
        }
        UserPrincipal t = target.get();
        UserPrincipal fresh = new UserPrincipal(t.id(), t.email(), t.name(), t.role(), t.employeeId(), t.active(),
            t.createdAt(), false, t.divisionId(), t.manager());
        if (!fresh.equals(stored)) {
            SessionContext.startViewAs(session, fresh);
        }
        return fresh;
    }

    private String toRoleAuthority(String role) {
        String normalized = role == null ? "" : role.trim().toUpperCase(Locale.ROOT).replace('-', '_');
        return "ROLE_" + normalized;
    }
}
