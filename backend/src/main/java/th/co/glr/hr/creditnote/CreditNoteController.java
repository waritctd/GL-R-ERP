package th.co.glr.hr.creditnote;

import jakarta.servlet.http.HttpSession;
import java.util.Map;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import th.co.glr.hr.auth.SessionContext;

@RestController
@RequestMapping("/api")
public class CreditNoteController {
    private final CreditNoteService service;
    private final SessionContext sessions;

    public CreditNoteController(CreditNoteService service, SessionContext sessions) {
        this.service = service;
        this.sessions = sessions;
    }

    @GetMapping("/tickets/{ticketId}/credit-notes")
    CreditNoteDto.CreditNotePage list(@PathVariable long ticketId, HttpSession session) {
        return service.list(ticketId, sessions.requireUser(session));
    }

    @PostMapping("/tickets/{ticketId}/credit-notes")
    Map<String, CreditNoteDto> issue(@PathVariable long ticketId, @RequestBody CreditNoteDto.CreditNoteIssueRequest request,
                                     HttpSession session) {
        return Map.of("creditNote", service.issue(ticketId, request, sessions.requireUser(session)));
    }

    @PostMapping("/credit-notes/{id}/cancel")
    Map<String, CreditNoteDto> cancel(@PathVariable long id, @RequestBody CreditNoteDto.CreditNoteCancelRequest request,
                                      HttpSession session) {
        return Map.of("creditNote", service.cancel(id, request.reason(), sessions.requireUser(session)));
    }

    @PostMapping("/credit-notes/{id}/refund")
    Map<String, CreditNoteDto> refund(@PathVariable long id, @RequestBody CreditNoteDto.CreditNoteRefundRequest request,
                                      HttpSession session) {
        return Map.of("creditNote", service.refund(id, request, sessions.requireUser(session)));
    }

    @GetMapping("/credit-notes/{id}/file")
    ResponseEntity<byte[]> file(@PathVariable long id, HttpSession session) {
        CreditNoteDto note = service.get(id, sessions.requireUser(session));
        return ResponseEntity.ok()
            .contentType(MediaType.APPLICATION_PDF)
            .header(HttpHeaders.CONTENT_DISPOSITION, "inline; filename=\"" + note.docNumber() + ".pdf\"")
            .body(CreditNotePdfRenderer.render(note));
    }
}
