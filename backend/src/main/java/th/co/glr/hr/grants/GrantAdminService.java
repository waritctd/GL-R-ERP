package th.co.glr.hr.grants;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import th.co.glr.hr.auth.Capability;
import th.co.glr.hr.auth.EmployeeAuthRepository;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.grants.GrantAdminDtos.GrantRequest;
import th.co.glr.hr.grants.GrantAdminDtos.PersonDetail;
import th.co.glr.hr.grants.GrantAdminDtos.PersonRow;

/** Gives and removes per-person rights. Only {@code hr.employee.is_admin} may (owner ruling 9 Dec 2026: not the CEO role),
 * read live on every call, and nobody may change their own. The gate lives here so no caller reaches the repository
 * without passing it. */
@Service
public class GrantAdminService {

    static final String SET_SALES_OPERATIONS = "SALES_OPERATIONS";
    private static final int NOTE_MAX = 500;

    private final GrantAdminRepository repository;
    private final EmployeeAuthRepository employees;

    public GrantAdminService(GrantAdminRepository repository, EmployeeAuthRepository employees) {
        this.repository = repository;
        this.employees = employees;
    }

    public List<PersonRow> people(UserPrincipal actor, String q) {
        requireAdmin(actor);
        return repository.findPeople(q);
    }

    public PersonDetail detail(UserPrincipal actor, long employeeId) {
        requireAdmin(actor);
        return load(employeeId);
    }

    @Transactional
    public PersonDetail grant(UserPrincipal actor, long employeeId, GrantRequest request) {
        requireAdmin(actor);
        requireNotSelf(actor, employeeId);
        Set<Capability> wanted = new LinkedHashSet<>();
        if (request != null && request.capabilities() != null) {
            request.capabilities().forEach(name -> wanted.add(parse(name)));
        }
        if (request != null && request.set() != null && !request.set().isBlank()) {
            if (!SET_SALES_OPERATIONS.equals(request.set())) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่รู้จักชุดสิทธิ์นี้");
            }
            wanted.addAll(Capability.SALES_OPERATIONS);
        }
        if (wanted.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "เลือกสิทธิ์อย่างน้อยหนึ่งรายการ");
        }
        String note = request.note() == null || request.note().isBlank() ? null : request.note().trim();
        if (note != null && note.length() > NOTE_MAX) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "หมายเหตุยาวเกินไป");
        }
        load(employeeId);
        new ArrayList<>(wanted).forEach(c -> repository.grant(employeeId, c, actor.id(), note));
        return load(employeeId);
    }

    @Transactional
    public PersonDetail revoke(UserPrincipal actor, long employeeId, String capability) {
        requireAdmin(actor);
        requireNotSelf(actor, employeeId);
        // The set name removes all four in one transaction, so the history shows one give/take of the set.
        Set<Capability> targets = SET_SALES_OPERATIONS.equals(capability) ? Capability.SALES_OPERATIONS : Set.of(parse(capability));
        load(employeeId);
        targets.forEach(c -> repository.revoke(employeeId, c, actor.id()));
        return load(employeeId);
    }

    private PersonDetail load(long employeeId) {
        return repository.findDetail(employeeId)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบพนักงาน"));
    }

    private static Capability parse(String name) {
        try {
            return Capability.valueOf(name == null ? "" : name.trim());
        } catch (IllegalArgumentException e) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่รู้จักสิทธิ์นี้");
        }
    }

    private void requireAdmin(UserPrincipal actor) {
        if (actor == null || !employees.isAdmin(actor.id())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "เฉพาะผู้ดูแลระบบ");
        }
    }

    private static void requireNotSelf(UserPrincipal actor, long employeeId) {
        if (actor.id() == employeeId) {
            throw new ApiException(HttpStatus.FORBIDDEN, "แก้สิทธิ์ของตัวเองไม่ได้");
        }
    }
}
