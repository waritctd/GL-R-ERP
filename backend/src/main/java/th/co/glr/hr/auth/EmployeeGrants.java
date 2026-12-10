package th.co.glr.hr.auth;

import java.util.Map;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;

/** The ONE place that answers "does this person hold capability X": an active grant row in hr.employee_grant OR the old
 * flag column (dual read until the columns are dropped). Only active employees count. Role rules (sales only, not import,
 * ...) stay with the callers. */
public final class EmployeeGrants {
    private EmployeeGrants() {
    }

    /** SQL predicate for a query that already has {@code e} = hr.employee: true when {@code e} holds {@code capability}. */
    public static String holds(String e, Capability capability) {
        return "(" + e + "." + capability.column() + " OR EXISTS (SELECT 1 FROM hr.employee_grant g WHERE g.employee_id = "
            + e + ".employee_id AND g.capability = '" + capability.name() + "' AND g.revoked_at IS NULL))";
    }

    public static boolean has(NamedParameterJdbcTemplate jdbc, long employeeId, Capability capability) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM hr.employee e WHERE e.employee_id = :id AND e.is_active AND "
                + holds("e", capability) + ")", Map.of("id", employeeId), Boolean.class));
    }
}
