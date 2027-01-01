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

    /** Deletes events older than {@code keepDays}, then everything but the newest {@code keepRows}: the age alone would
     * not stop a failure that repeats all day. */
    public int deleteOldAppEvents(int keepDays, int keepRows) {
        return jdbc.update("""
            DELETE FROM hr.app_event
             WHERE at < now() - make_interval(days => :days)
                OR id <= (SELECT id FROM hr.app_event ORDER BY id DESC OFFSET :rows LIMIT 1)
            """, Map.of("days", keepDays, "rows", keepRows));
    }

    /** WARN/ERROR events and job runs, newest first, optionally narrowed to one kind. Selects first_frame but never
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
            SELECT id, at, kind, level, logger, message, exception_type, exception_message,
                   first_frame, correlation_id, duration_ms
              FROM hr.app_event
             WHERE at >= :from
               AND at <  :to
               AND (NOT :filterByKind OR kind = :kind)
             ORDER BY at DESC, id DESC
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
                rs.getObject("duration_ms", Integer.class)));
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
