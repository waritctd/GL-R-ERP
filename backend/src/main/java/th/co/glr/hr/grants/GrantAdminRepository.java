package th.co.glr.hr.grants;

import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import th.co.glr.hr.auth.Capability;
import th.co.glr.hr.auth.EmployeeGrants;
import th.co.glr.hr.grants.GrantAdminDtos.CapabilityState;
import th.co.glr.hr.grants.GrantAdminDtos.HistoryEntry;
import th.co.glr.hr.grants.GrantAdminDtos.PersonDetail;
import th.co.glr.hr.grants.GrantAdminDtos.PersonRow;

/** Reads and writes {@code hr.employee_grant} for the rights screen. Mirrors V269. */
@Repository
public class GrantAdminRepository {

    private static final String NAME = "COALESCE(NULLIF(TRIM(CONCAT_WS(' ', e.first_name_th, e.last_name_th)), ''), e.email)";

    private final NamedParameterJdbcTemplate jdbc;

    public GrantAdminRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Without {@code q}: active people who hold something. With {@code q}: any active person whose name matches, so an
     * admin can find someone who holds nothing yet. */
    public List<PersonRow> findPeople(String q) {
        StringBuilder holds = new StringBuilder();
        StringBuilder columns = new StringBuilder();
        for (Capability c : Capability.values()) {
            holds.append(holds.length() == 0 ? "" : " OR ").append(EmployeeGrants.holds("e", c));
            columns.append(", ").append(EmployeeGrants.holds("e", c)).append(" AS ").append(c.name().toLowerCase());
        }
        boolean search = q != null && !q.isBlank();
        // strpos, not LIKE: a typed % _ or backslash is then plain text
        return jdbc.query("""
            SELECT e.employee_id, %s AS name, p.name_th AS position%s
              FROM hr.employee e LEFT JOIN hr.position p ON p.position_id = e.position_id
             WHERE e.is_active AND (%s)
             ORDER BY name, e.employee_id
             LIMIT %d
            """.formatted(NAME, columns, search
                ? "strpos(LOWER(CONCAT_WS(' ', e.first_name_th, e.last_name_th, e.nickname, e.email)), :q) > 0"
                : holds, search ? 50 : 200),
            new MapSqlParameterSource("q", search ? q.trim().toLowerCase() : ""),
            (rs, i) -> {
                List<String> held = new java.util.ArrayList<>();
                for (Capability c : Capability.values()) {
                    if (rs.getBoolean(c.name().toLowerCase())) {
                        held.add(c.name());
                    }
                }
                return new PersonRow(rs.getLong("employee_id"), rs.getString("name"), rs.getString("position"), held);
            });
    }

    public Optional<PersonDetail> findDetail(long employeeId) {
        List<PersonDetail> head = jdbc.query("SELECT e.employee_id, " + NAME + " AS name, p.name_th AS position"
                + " FROM hr.employee e LEFT JOIN hr.position p ON p.position_id = e.position_id"
                + " WHERE e.employee_id = :id AND e.is_active", Map.of("id", employeeId),
            (rs, i) -> new PersonDetail(employeeId, rs.getString("name"), rs.getString("position"), List.of(), List.of()));
        if (head.isEmpty()) {
            return Optional.empty();
        }
        List<CapabilityState> states = Capability.stream().map(c -> {
            List<CapabilityState> active = jdbc.query("""
                SELECT g.granted_at, g.note, COALESCE(NULLIF(TRIM(CONCAT_WS(' ', b.first_name_th, b.last_name_th)), ''), b.email) AS by_name
                  FROM hr.employee_grant g LEFT JOIN hr.employee b ON b.employee_id = g.granted_by
                 WHERE g.employee_id = :id AND g.capability = :c AND g.revoked_at IS NULL
                """, Map.of("id", employeeId, "c", c.name()),
                (rs, i) -> new CapabilityState(c.name(), true, rs.getObject("granted_at", java.time.OffsetDateTime.class),
                    rs.getString("by_name"), rs.getString("note")));
            if (!active.isEmpty()) {
                return active.get(0);
            }
            return new CapabilityState(c.name(), EmployeeGrants.has(jdbc, employeeId, c), null, null, null);
        }).toList();
        List<HistoryEntry> history = new java.util.ArrayList<>();
        jdbc.query("""
            SELECT g.capability, g.granted_at, g.note, g.revoked_at,
                   COALESCE(NULLIF(TRIM(CONCAT_WS(' ', b.first_name_th, b.last_name_th)), ''), b.email) AS granted_by_name,
                   COALESCE(NULLIF(TRIM(CONCAT_WS(' ', r.first_name_th, r.last_name_th)), ''), r.email) AS revoked_by_name
              FROM hr.employee_grant g
              LEFT JOIN hr.employee b ON b.employee_id = g.granted_by
              LEFT JOIN hr.employee r ON r.employee_id = g.revoked_by
             WHERE g.employee_id = :id
            """, Map.of("id", employeeId), rs -> {
                java.time.OffsetDateTime granted = rs.getObject("granted_at", java.time.OffsetDateTime.class);
                history.add(new HistoryEntry(rs.getString("capability"), "GRANTED", granted, rs.getString("granted_by_name"), rs.getString("note")));
                java.time.OffsetDateTime revoked = rs.getObject("revoked_at", java.time.OffsetDateTime.class);
                if (revoked != null) {
                    history.add(new HistoryEntry(rs.getString("capability"), "REVOKED", revoked, rs.getString("revoked_by_name"), null));
                }
            });
        history.sort(Comparator.comparing(HistoryEntry::at).thenComparing(HistoryEntry::action).reversed()); // same instant: REVOKED above GRANTED
        PersonDetail h = head.get(0);
        return Optional.of(new PersonDetail(h.employeeId(), h.name(), h.position(), states, history));
    }

    /** Inserts an active row unless one exists (the partial unique index makes the second a no-op). */
    public void grant(long employeeId, Capability capability, long actorId, String note) {
        jdbc.update("""
            INSERT INTO hr.employee_grant (employee_id, capability, granted_by, note)
            VALUES (:id, :c, :by, :note)
            ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING
            """, new MapSqlParameterSource("id", employeeId).addValue("c", capability.name())
            .addValue("by", actorId).addValue("note", note));
    }

    /** Closes the active row AND clears the old flag column, otherwise the dual read keeps the right alive. */
    public void revoke(long employeeId, Capability capability, long actorId) {
        // A right held only by the old flag has no row yet: write one first so the take-away shows in the history.
        jdbc.update("INSERT INTO hr.employee_grant (employee_id, capability, note)"
                + " SELECT e.employee_id, :c, 'backfill' FROM hr.employee e WHERE e.employee_id = :id AND e." + capability.column()
                + " ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING",
            Map.of("id", employeeId, "c", capability.name()));
        jdbc.update("UPDATE hr.employee_grant SET revoked_by = :by, revoked_at = now()"
                + " WHERE employee_id = :id AND capability = :c AND revoked_at IS NULL",
            Map.of("id", employeeId, "c", capability.name(), "by", actorId));
        jdbc.update("UPDATE hr.employee SET " + capability.column() + " = FALSE WHERE employee_id = :id",
            Map.of("id", employeeId));
    }
}
