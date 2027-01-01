package th.co.glr.hr.activity;

import jakarta.servlet.http.HttpSession;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import th.co.glr.hr.activity.ClientErrorDtos.ClientErrorReceipt;
import th.co.glr.hr.activity.ClientErrorDtos.ClientErrorRequest;
import th.co.glr.hr.auth.SessionContext;

/** Any signed-in employee's browser reports its own errors here. Reading them is admin only ({@link ActivityLogController}). */
@RestController
@RequestMapping("/api/client-errors")
public class ClientErrorController {

    private final ClientErrorService service;
    private final SessionContext sessions;

    public ClientErrorController(ClientErrorService service, SessionContext sessions) {
        this.service = service;
        this.sessions = sessions;
    }

    @PostMapping
    ClientErrorReceipt report(@RequestBody ClientErrorRequest request, HttpSession session) {
        return service.report(sessions.requireUser(session), request);
    }
}
