package th.co.glr.hr.auth;

import java.io.Serializable;
import java.time.LocalDate;

/** Stored serialized in hr.spring_session and outlives deploys: adding/removing components is fine, changing a
 * component's type breaks every stored session. */
public record UserPrincipal(
    long id,
    String email,
    String name,
    String role,
    Long employeeId,
    boolean active,
    LocalDate createdAt,
    boolean mustChangePassword,
    Long divisionId,
    boolean manager
) implements Serializable {
}
