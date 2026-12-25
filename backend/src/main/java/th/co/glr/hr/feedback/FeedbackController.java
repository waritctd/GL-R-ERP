package th.co.glr.hr.feedback;

import jakarta.servlet.http.HttpSession;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.feedback.FeedbackDtos.DecisionRequest;
import th.co.glr.hr.feedback.FeedbackDtos.FeedbackDto;
import th.co.glr.hr.feedback.FeedbackDtos.FeedbackFile;
import th.co.glr.hr.feedback.FeedbackDtos.Person;
import th.co.glr.hr.feedback.FeedbackDtos.RequestersRequest;
import th.co.glr.hr.feedback.FeedbackDtos.SubmitRequest;
import th.co.glr.hr.feedback.FeedbackDtos.UpdateRequest;

/** Identity-gated (any signed-in employee) for submit + own (any-requester) list; admin-only gates live in {@link FeedbackService}. */
@RestController
@RequestMapping("/api/feedback")
public class FeedbackController {
    private final FeedbackService feedback;
    private final SessionContext sessions;

    public FeedbackController(FeedbackService feedback, SessionContext sessions) {
        this.feedback = feedback;
        this.sessions = sessions;
    }

    @PostMapping
    FeedbackDto submit(@RequestBody SubmitRequest request, HttpSession session) {
        return feedback.submit(sessions.requireUser(session), request);
    }

    @GetMapping("/mine")
    List<FeedbackDto> mine(HttpSession session) {
        return feedback.listMine(sessions.requireUser(session));
    }

    @GetMapping
    List<FeedbackDto> all(HttpSession session) {
        return feedback.listAll(sessions.requireUser(session));
    }

    @PostMapping("/{id}/decision")
    FeedbackDto decide(@PathVariable long id, @RequestBody DecisionRequest request, HttpSession session) {
        return feedback.decide(sessions.requireUser(session), id, request);
    }

    @GetMapping("/people")
    List<Person> people(HttpSession session) {
        return feedback.people(sessions.requireUser(session));
    }

    @PutMapping("/{id}/requesters")
    FeedbackDto setRequesters(@PathVariable long id, @RequestBody RequestersRequest request, HttpSession session) {
        return feedback.setRequesters(sessions.requireUser(session), id, request);
    }

    @PatchMapping("/{id}")
    FeedbackDto update(@PathVariable long id, @RequestBody UpdateRequest request, HttpSession session) {
        return feedback.update(sessions.requireUser(session), id, request);
    }

    /** One file per call (spec 0035): the reporter only, while the request is PENDING. */
    @PostMapping(path = "/{id}/files", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    FeedbackFile addFile(@PathVariable long id, @RequestParam("file") MultipartFile file,
                         @RequestParam(required = false) Boolean withForm, HttpSession session) {
        return feedback.addFile(sessions.requireUser(session), id, file, withForm);
    }

    /** A requester of the file's request, or an admin. Never cached: a screenshot can hold private data. */
    @GetMapping("/files/{fileId}")
    ResponseEntity<Resource> file(@PathVariable long fileId, HttpSession session) {
        FeedbackService.FileContent content = feedback.openFile(sessions.requireUser(session), fileId);
        return ResponseEntity.ok()
            .contentType(MediaType.parseMediaType(content.mimeType()))
            .cacheControl(CacheControl.noStore())
            .header("X-Content-Type-Options", "nosniff")
            .header(HttpHeaders.CONTENT_DISPOSITION,
                ContentDisposition.inline().filename(content.fileName(), StandardCharsets.UTF_8).build().toString())
            .body(new FileSystemResource(content.path()));
    }

    @DeleteMapping("/files/{fileId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void removeFile(@PathVariable long fileId, HttpSession session) {
        feedback.removeFile(sessions.requireUser(session), fileId);
    }
}
