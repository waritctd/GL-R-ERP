package th.co.glr.hr.audit;

import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

@Repository
public class AuditLogRepository {
    private final NamedParameterJdbcTemplate jdbc;

    public AuditLogRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public void insert(Long actorUserId, String actorEmail, String action, String entity,
                       Long entityId, String beforeJson, String afterJson) {
        jdbc.update("""
            INSERT INTO hr.audit_log
                (actor_user_id, actor_email, action, entity, entity_id, before_json, after_json)
            VALUES
                (:actorUserId, :actorEmail, :action, :entity, :entityId,
                 CAST(:beforeJson AS jsonb), CAST(:afterJson AS jsonb))
            """, new MapSqlParameterSource()
                .addValue("actorUserId", actorUserId)
                .addValue("actorEmail", actorEmail)
                .addValue("action", action)
                .addValue("entity", entity)
                .addValue("entityId", entityId)
                .addValue("beforeJson", beforeJson)
                .addValue("afterJson", afterJson));
    }

    /** Writes VIEW_AS_STOP only while that view is still open: no STOP carries its {@code viewId} yet. A view
     * started before ids existed ({@code viewId} null) falls back to "the actor's latest view-as row for this
     * target is a START". The advisory lock serialises concurrent requests (the INSERT must see the winner's
     * commit, so it is a separate statement from the lock). */
    @Transactional
    public void insertViewAsStopIfOpen(long actorUserId, String actorEmail, long targetId, String viewId,
                                       String afterJson) {
        jdbc.queryForList("SELECT pg_advisory_xact_lock(7001, CAST(:actor AS int))",
            new MapSqlParameterSource("actor", actorUserId), Object.class);
        String stillOpen = viewId != null
            ? """
              NOT EXISTS (SELECT 1 FROM hr.audit_log
                          WHERE actor_user_id = :actor AND entity = 'employee' AND entity_id = :target
                            AND action = 'VIEW_AS_STOP' AND after_json ->> 'viewId' = :viewId)
              """
            : """
              (SELECT action FROM hr.audit_log
               WHERE actor_user_id = :actor AND entity = 'employee' AND entity_id = :target
                 AND action IN ('VIEW_AS_START', 'VIEW_AS_STOP')
               ORDER BY id DESC LIMIT 1) = 'VIEW_AS_START'
              """;
        jdbc.update("""
            INSERT INTO hr.audit_log (actor_user_id, actor_email, action, entity, entity_id, after_json)
            SELECT :actor, :email, 'VIEW_AS_STOP', 'employee', :target, CAST(:after AS jsonb)
            WHERE
            """ + stillOpen, new MapSqlParameterSource()
                .addValue("actor", actorUserId).addValue("email", actorEmail)
                .addValue("target", targetId).addValue("viewId", viewId).addValue("after", afterJson));
    }
}
