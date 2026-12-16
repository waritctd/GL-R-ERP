package th.co.glr.hr.goodsissue;

import jakarta.servlet.http.HttpSession;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import th.co.glr.hr.auth.SessionContext;

@RestController
@RequestMapping("/api")
public class GoodsIssueController {
    private final GoodsIssueService service;
    private final SessionContext sessions;

    public GoodsIssueController(GoodsIssueService service, SessionContext sessions) {
        this.service = service;
        this.sessions = sessions;
    }

    @GetMapping("/goods-issues")
    GoodsIssueDtos.Page list(@RequestParam(required = false) String q, @RequestParam(required = false) String status,
                             @RequestParam(required = false) @org.springframework.format.annotation.DateTimeFormat(iso = org.springframework.format.annotation.DateTimeFormat.ISO.DATE) java.time.LocalDate from,
                             @RequestParam(required = false) @org.springframework.format.annotation.DateTimeFormat(iso = org.springframework.format.annotation.DateTimeFormat.ISO.DATE) java.time.LocalDate to,
                             @RequestParam(required = false) Integer page, @RequestParam(required = false) Integer size,
                             @RequestParam(required = false) Long requestId, HttpSession session) {
        return service.list(q, status, from, to, page, size, requestId, sessions.requireUser(session));
    }

    /** The picker behind ออกใบจ่าย: jobs to start a paper from, searched by customer, job code, invoice number or project. */
    @GetMapping("/goods-issues/jobs")
    java.util.Map<String, java.util.List<GoodsIssueDtos.JobChoice>> jobs(@RequestParam(required = false) String q, HttpSession session) {
        return java.util.Map.of("jobs", service.jobs(q, sessions.requireUser(session)));
    }

    @GetMapping("/goods-issues/next-number")
    GoodsIssueDtos.NextNumber nextNumber(HttpSession session) {
        return service.nextNumber(sessions.requireUser(session));
    }

    @PutMapping("/goods-issues/next-number")
    GoodsIssueDtos.NextNumber setNextNumber(@RequestBody GoodsIssueDtos.NextNumberRequest request, HttpSession session) {
        return service.setNext(request.next(), sessions.requireUser(session));
    }

    @GetMapping("/delivery-requests/{requestId}/goods-issue-prefill")
    GoodsIssueDtos.GoodsIssueRequest prefill(@PathVariable long requestId, HttpSession session) {
        return service.prefill(requestId, sessions.requireUser(session));
    }

    @PostMapping("/goods-issues")
    Map<String, GoodsIssueDtos.GoodsIssueDto> issue(@RequestBody GoodsIssueDtos.GoodsIssueRequest request, HttpSession session) {
        return Map.of("goodsIssue", service.issue(request, sessions.requireUser(session)));
    }

    @GetMapping("/goods-issues/{id}")
    Map<String, GoodsIssueDtos.GoodsIssueDto> get(@PathVariable long id, HttpSession session) {
        return Map.of("goodsIssue", service.get(id, sessions.requireUser(session)));
    }

    @PostMapping("/goods-issues/{id}/cancel")
    Map<String, GoodsIssueDtos.GoodsIssueDto> cancel(@PathVariable long id, @RequestBody GoodsIssueDtos.CancelRequest request,
                                                     HttpSession session) {
        return Map.of("goodsIssue", service.cancel(id, request.reason(), sessions.requireUser(session)));
    }

    /** The paper itself: {@code format=pdf} (default) or {@code xlsx}. Same read rule as the record. */
    @GetMapping("/goods-issues/{id}/file")
    ResponseEntity<byte[]> file(@PathVariable long id, @RequestParam(defaultValue = "pdf") String format, HttpSession session) {
        GoodsIssueDtos.GoodsIssueDto g = service.get(id, sessions.requireUser(session));
        boolean xlsx = "xlsx".equalsIgnoreCase(format);
        byte[] body = xlsx ? GoodsIssueDocument.xlsx(g) : GoodsIssueDocument.pdf(g);
        MediaType type = xlsx ? MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            : MediaType.APPLICATION_PDF;
        return ResponseEntity.ok().contentType(type)
            .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.inline()
                .filename(g.docNumber() + (xlsx ? ".xlsx" : ".pdf"), StandardCharsets.UTF_8).build().toString())
            .body(body);
    }
}
