package th.co.glr.hr.grants;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import th.co.glr.hr.auth.Capability;
import th.co.glr.hr.auth.EmployeeAuthRepository;
import th.co.glr.hr.auth.EmployeeGrants;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.grants.GrantAdminDtos.GrantRequest;
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;

/** The rights screen's service against real Postgres: who may change rights, and that removing one really removes it
 * (the dual read of table and old flag would otherwise keep it alive). */
class GrantAdminIntegrationTest extends AbstractPostgresIntegrationTest {

    private GrantAdminService service;
    private long admin;
    private long ceo;
    private long target;

    @BeforeEach
    void wire() {
        service = transactional(new GrantAdminService(new GrantAdminRepository(jdbc), new EmployeeAuthRepository(jdbc)));
        admin = employee("ADM-S6", "ผู้ดูแล", true);
        ceo = employee("CEO-S6", "ซีอีโอ", false);
        target = employee("TGT-S6", "ผู้รับสิทธิ์", false);
    }

    @Test
    void adminGrantsSetAndRevokeClearsTableAndOldFlag() {
        jdbc.update("UPDATE hr.employee SET can_issue_tax_invoice = TRUE WHERE employee_id = :id", Map.of("id", target));

        service.grant(as(admin), target, new GrantRequest(null, "SALES_OPERATIONS", "ทำแทนเซลล์"));
        service.grant(as(admin), target, new GrantRequest(List.of("READ_ALL_SALES"), null, null)); // idempotent
        assertThat(activeRows(target)).isEqualTo(4);
        assertThat(EmployeeGrants.has(jdbc, target, Capability.ISSUE_BILLING_NOTE)).isTrue();

        var after = service.revoke(as(admin), target, "ISSUE_TAX_INVOICE");

        // flag was true AND a row existed: both must be gone, or the dual read keeps the right
        assertThat(EmployeeGrants.has(jdbc, target, Capability.ISSUE_TAX_INVOICE)).isFalse();
        assertThat(jdbc.queryForObject("SELECT can_issue_tax_invoice FROM hr.employee WHERE employee_id = :id",
            Map.of("id", target), Boolean.class)).isFalse();
        assertThat(after.capabilities()).filteredOn(c -> c.capability().equals("ISSUE_TAX_INVOICE"))
            .allMatch(c -> !c.active());
        // history keeps both the give and the take, newest first
        assertThat(after.history()).filteredOn(h -> h.capability().equals("ISSUE_TAX_INVOICE"))
            .extracting(h -> h.action()).containsExactly("REVOKED", "GRANTED");
        assertThat(after.history().get(0).byName()).isEqualTo("ผู้ดูแล ทดสอบ");
        // the other three of the set stay
        assertThat(EmployeeGrants.has(jdbc, target, Capability.READ_ALL_SALES)).isTrue();
        // regranting after a revoke starts a fresh row
        service.grant(as(admin), target, new GrantRequest(List.of("ISSUE_TAX_INVOICE"), null, null));
        assertThat(EmployeeGrants.has(jdbc, target, Capability.ISSUE_TAX_INVOICE)).isTrue();
    }

    @Test
    void flagOnlyRightCanBeRevoked() {
        jdbc.update("UPDATE hr.employee SET can_see_showroom_orders = TRUE WHERE employee_id = :id", Map.of("id", target));
        assertThat(service.people(as(admin), null)).extracting(p -> p.employeeId()).contains(target);

        var after = service.revoke(as(admin), target, "SEE_SHOWROOM_ORDERS");
        assertThat(EmployeeGrants.has(jdbc, target, Capability.SEE_SHOWROOM_ORDERS)).isFalse();
        assertThat(after.history()).extracting(h -> h.action()).containsExactly("REVOKED", "GRANTED"); // not a silent take-away
    }

    @Test
    void ceoWithoutIsAdminIsRefusedEverywhere_andAdminCannotChangeOwnRights() {
        assertForbidden(() -> service.people(as(ceo, "ceo"), null));
        assertForbidden(() -> service.detail(as(ceo, "ceo"), target));
        assertForbidden(() -> service.grant(as(ceo, "ceo"), target, new GrantRequest(List.of("READ_ALL_SALES"), null, null)));
        assertForbidden(() -> service.revoke(as(ceo, "ceo"), target, "READ_ALL_SALES"));
        assertForbidden(() -> service.grant(as(admin), admin, new GrantRequest(List.of("READ_ALL_SALES"), null, null)));
        assertForbidden(() -> service.revoke(as(admin), admin, "READ_ALL_SALES"));
        assertThat(activeRows(target)).isZero();
        assertThat(activeRows(admin)).isZero();
    }

    @Test
    void searchFindsPeopleWithoutRights_andBadInputIs400() {
        assertThat(service.people(as(admin), null)).isEmpty();
        assertThat(service.people(as(admin), "ผู้รับ")).extracting(p -> p.employeeId()).containsExactly(target);
        assertThat(service.people(as(admin), "ผู้รับ\\")).isEmpty(); // a backslash is plain text, not a 500
        assertThatThrownBy(() -> service.grant(as(admin), target, new GrantRequest(List.of("NOPE"), null, null)))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST));
        assertThatThrownBy(() -> service.grant(as(admin), target, new GrantRequest(List.of(), null, null)))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST));
        assertThatThrownBy(() -> service.detail(as(admin), 999_999L))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.NOT_FOUND));
    }

    private void assertForbidden(Runnable call) {
        assertThatThrownBy(call::run).isInstanceOfSatisfying(ApiException.class,
            e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
    }

    private int activeRows(long id) {
        return jdbc.queryForObject("SELECT count(*) FROM hr.employee_grant WHERE employee_id = :id AND revoked_at IS NULL",
            Map.of("id", id), Integer.class);
    }

    private UserPrincipal as(long id) {
        return as(id, "sales");
    }

    private UserPrincipal as(long id, String role) {
        return new UserPrincipal(id, "u" + id + "@glr.co.th", "U" + id, role, id, true,
            LocalDate.of(2020, 1, 1), false, null, false);
    }

    private long employee(String code, String first, boolean isAdmin) {
        return jdbc.queryForObject("""
            INSERT INTO hr.employee (employee_code, first_name_th, last_name_th, email, hire_date, is_active, is_admin)
            VALUES (:code, :first, 'ทดสอบ', :email, DATE '2020-01-01', TRUE, :admin) RETURNING employee_id
            """, Map.of("code", code, "first", first, "email", code.toLowerCase() + "@glr.co.th", "admin", isAdmin), Long.class);
    }
}
