package th.co.glr.hr.activity;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

/** Reads {@code hr.audit_log}, reads and writes {@code hr.app_event}, and answers the live admin flag. */
@Repository
public class ActivityLogRepository {

    private final NamedParameterJdbcTemplate jdbc;

    public ActivityLogRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Semantic actions from hr.audit_log — who requested what, who approved what. Joins twice on purpose: actor is
     * who performed the action, and subject is the employee the row is ABOUT when the entity is an employee-scoped
     * one. */
    public List<AuditEventDto> findAuditEvents(OffsetDateTime from, OffsetDateTime to,
                                               Long employeeId, int limit) {
        Map<String, Object> params = Map.of(
            "from", from, "to", to,
            "employeeId", employeeId == null ? -1L : employeeId,
            "filterByEmployee", employeeId != null,
            "limit", limit);
        return jdbc.query("""
            SELECT a.id, a.actor_user_id, a.actor_email, a.action, a.entity, a.entity_id, a.at,
                   actor.employee_code AS actor_code,
                   NULLIF(TRIM(CONCAT_WS(' ', actor.first_name_th, actor.last_name_th)), '') AS actor_name,
                   NULLIF(TRIM(CONCAT_WS(' ', subject.first_name_th, subject.last_name_th)), '') AS subject_name
              FROM hr.audit_log a
              LEFT JOIN hr.employee actor   ON actor.employee_id = a.actor_user_id
              LEFT JOIN hr.employee subject ON a.entity = 'employee' AND subject.employee_id = a.entity_id
             WHERE a.at >= :from
               AND a.at <  :to
               AND (NOT :filterByEmployee OR a.actor_user_id = :employeeId)
             ORDER BY a.at DESC, a.id DESC
             LIMIT :limit
            """, params, (rs, rowNum) -> new AuditEventDto(
                rs.getLong("id"),
                rs.getObject("actor_user_id", Long.class),
                rs.getString("actor_code"),
                rs.getString("actor_name"),
                rs.getString("actor_email"),
                rs.getString("action"),
                rs.getString("entity"),
                rs.getObject("entity_id", Long.class),
                rs.getString("subject_name"),
                rs.getObject("at", OffsetDateTime.class)));
    }

    /** Inserts one batch of application events. Called only from AppEventWriter's single writer thread. */
    public void insertAppEvents(List<AppEvent> events) {
        if (events.isEmpty()) {
            return;
        }
        MapSqlParameterSource[] batch = events.stream()
            .map(event -> new MapSqlParameterSource()
                .addValue("at", event.at())
                .addValue("kind", event.kind())
                .addValue("level", event.level())
                .addValue("logger", event.logger())
                .addValue("message", event.message() == null ? "" : event.message())
                .addValue("exceptionType", event.exceptionType())
                .addValue("exceptionMessage", event.exceptionMessage())
                .addValue("firstFrame", event.firstFrame())
                .addValue("correlationId", event.correlationId())
                .addValue("thread", event.thread())
                .addValue("durationMs", event.durationMs())
                .addValue("messagePattern", event.messagePattern())
                .addValue("stackFrames", event.stackFrames()))
            .toArray(MapSqlParameterSource[]::new);
        jdbc.batchUpdate("""
            INSERT INTO hr.app_event
                (at, kind, level, logger, message, exception_type, exception_message,
                 first_frame, correlation_id, thread, duration_ms, message_pattern, stack_frames)
            VALUES
                (:at, :kind, :level, :logger, :message, :exceptionType, :exceptionMessage,
                 :firstFrame, :correlationId, :thread, :durationMs, :messagePattern, :stackFrames)
            """, batch);
    }

    /** Inserts one browser error and returns its id, the number in the ER- reference the user sees. */
    long insertClientError(ClientError error) {
        return jdbc.queryForObject("""
            INSERT INTO hr.app_event
                (kind, level, logger, message, exception_type, first_frame, stack_frames,
                 page_path, user_agent, viewport, app_version, employee_id)
            VALUES
                ('UI', :level, :route, :message, :type, :firstFrame, :frames,
                 :pagePath, :userAgent, :viewport, :appVersion, :employeeId)
            RETURNING id
            """, new MapSqlParameterSource()
                .addValue("level", error.level())
                .addValue("route", error.route())
                .addValue("message", error.message())
                .addValue("type", error.type())
                .addValue("firstFrame", error.firstFrame())
                .addValue("frames", error.frames())
                .addValue("pagePath", error.pagePath())
                .addValue("userAgent", error.userAgent())
                .addValue("viewport", error.viewport())
                .addValue("appVersion", error.appVersion())
                .addValue("employeeId", error.employeeId()), Long.class);
    }

    /** Deletes events older than {@code keepDays}, then everything but the newest {@code keepRows} of the server's and
     * the newest {@code keepUiRows} of kind UI: the age alone would not stop a failure that repeats all day. */
    public int deleteOldAppEvents(int keepDays, int keepRows, int keepUiRows) {
        return jdbc.update("""
            DELETE FROM hr.app_event
             WHERE at < now() - make_interval(days => :days)
                OR (kind <> 'UI' AND id <= (SELECT id FROM hr.app_event WHERE kind <> 'UI'
                                             ORDER BY id DESC OFFSET :rows LIMIT 1))
                OR (kind = 'UI' AND id <= (SELECT id FROM hr.app_event WHERE kind = 'UI'
                                            ORDER BY id DESC OFFSET :uiRows LIMIT 1))
            """, Map.of("days", keepDays, "rows", keepRows, "uiRows", keepUiRows));
    }

    /** WARN/ERROR events, browser errors and job runs, newest first, optionally narrowed to one kind. Selects first_frame but never
     * a full trace, because no full trace is stored — see V159. If a column ever appears here holding one, that is
     * a data-exposure change. */
    public List<AppEventDto> findAppEvents(OffsetDateTime from, OffsetDateTime to,
                                           String kind, int limit) {
        Map<String, Object> params = Map.of(
            "from", from, "to", to,
            "kind", kind == null ? "" : kind,
            "filterByKind", kind != null && !kind.isBlank(),
            "limit", limit);
        return jdbc.query("""
            SELECT v.id, v.at, v.kind, v.level, v.logger, v.message, v.exception_type, v.exception_message,
                   v.first_frame, v.correlation_id, v.duration_ms, v.page_path, v.user_agent, v.viewport, v.app_version,
                   e.employee_code,
                   NULLIF(TRIM(CONCAT_WS(' ', e.first_name_th, e.last_name_th)), '') AS employee_name,
                   (SELECT MIN(f.feedback_id) FROM hr.feedback_request f WHERE f.error_event_id = v.id) AS feedback_id
              FROM hr.app_event v
              LEFT JOIN hr.employee e ON e.employee_id = v.employee_id
             WHERE v.at >= :from
               AND v.at <  :to
               AND (NOT :filterByKind OR v.kind = :kind)
             ORDER BY v.at DESC, v.id DESC
             LIMIT :limit
            """, params, (rs, rowNum) -> new AppEventDto(
                rs.getLong("id"),
                rs.getObject("at", OffsetDateTime.class),
                rs.getString("kind"),
                rs.getString("level"),
                rs.getString("logger"),
                rs.getString("message"),
                rs.getString("exception_type"),
                rs.getString("exception_message"),
                rs.getString("first_frame"),
                rs.getString("correlation_id"),
                rs.getObject("duration_ms", Integer.class),
                rs.getString("page_path"),
                rs.getString("user_agent"),
                rs.getString("viewport"),
                rs.getString("app_version"),
                rs.getString("employee_code"),
                rs.getString("employee_name"),
                rs.getObject("feedback_id", Long.class)));
    }

    /** Live read of the admin capability. Deliberately not cached on th.co.glr.hr.auth.UserPrincipal: the principal
     * is built once at login and lives in the session, so a cached copy would keep a revoked admin privileged
     * until they happened to log out. */
    public boolean isAdmin(long employeeId) {
        // EXISTS rather than SELECT is_admin ... WHERE employee_id = :id, because the latter throws
        // EmptyResultDataAccessException for a deleted or deactivated employee — turning "not an admin" into a 500.
        // EXISTS always returns exactly one row, so the deny is a plain false.
        Boolean admin = jdbc.queryForObject("""
            SELECT EXISTS (
                SELECT 1 FROM hr.employee
                 WHERE employee_id = :id AND is_active AND is_admin
            )
            """, Map.of("id", employeeId), Boolean.class);
        return Boolean.TRUE.equals(admin);
    }
}
