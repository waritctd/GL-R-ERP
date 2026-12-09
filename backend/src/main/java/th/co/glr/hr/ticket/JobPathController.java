package th.co.glr.hr.ticket;

import jakarta.servlet.http.HttpSession;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import th.co.glr.hr.auth.SessionContext;

@RestController
@RequestMapping("/api/tickets")
public class JobPathController {
    private final JobPathService service;
    private final SessionContext sessions;

    public JobPathController(JobPathService service, SessionContext sessions) {
        this.service = service;
        this.sessions = sessions;
    }

    @GetMapping("/{id}/path")
    JobPathDto path(@PathVariable long id, HttpSession session) {
        return service.path(id, sessions.requireUser(session));
    }
}
