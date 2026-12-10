package th.co.glr.hr.grants;

import jakarta.servlet.http.HttpSession;
import java.util.List;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.grants.GrantAdminDtos.GrantRequest;
import th.co.glr.hr.grants.GrantAdminDtos.PersonDetail;
import th.co.glr.hr.grants.GrantAdminDtos.PersonRow;

/** System-admin rights screen (spec 0015 S6). The gate lives in {@link GrantAdminService}. */
@RestController
@RequestMapping("/api/admin/grants")
public class GrantAdminController {

    private final GrantAdminService service;
    private final SessionContext sessionContext;

    public GrantAdminController(GrantAdminService service, SessionContext sessionContext) {
        this.service = service;
        this.sessionContext = sessionContext;
    }

    @GetMapping
    List<PersonRow> people(@RequestParam(required = false) String q, HttpSession session) {
        return service.people(sessionContext.requireUser(session), q);
    }

    @GetMapping("/{employeeId}")
    PersonDetail detail(@PathVariable long employeeId, HttpSession session) {
        return service.detail(sessionContext.requireUser(session), employeeId);
    }

    @PostMapping("/{employeeId}")
    PersonDetail grant(@PathVariable long employeeId, @RequestBody GrantRequest request, HttpSession session) {
        return service.grant(sessionContext.requireUser(session), employeeId, request);
    }

    @DeleteMapping("/{employeeId}/{capability}")
    PersonDetail revoke(@PathVariable long employeeId, @PathVariable String capability, HttpSession session) {
        return service.revoke(sessionContext.requireUser(session), employeeId, capability);
    }
}
