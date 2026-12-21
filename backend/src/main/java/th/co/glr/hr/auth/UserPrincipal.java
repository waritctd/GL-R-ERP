package th.co.glr.hr.auth;

import java.io.Serializable;
import java.time.LocalDate;

/** Stored serialized in hr.spring_session and outlives deploys: adding/removing components is fine. Changing a
 * component's type makes every request with an old cookie fail until the rows go, so ship that release with
 * {@code DELETE FROM hr.spring_session}. */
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
