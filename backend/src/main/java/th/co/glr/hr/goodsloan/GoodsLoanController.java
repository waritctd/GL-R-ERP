package th.co.glr.hr.goodsloan;

import jakarta.servlet.http.HttpSession;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.springframework.format.annotation.DateTimeFormat;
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
import th.co.glr.hr.common.WarehousePaper;

@RestController
@RequestMapping("/api/goods-loans")
public class GoodsLoanController {
    private final GoodsLoanService service;
    private final SessionContext sessions;

    public GoodsLoanController(GoodsLoanService service, SessionContext sessions) {
        this.service = service;
        this.sessions = sessions;
    }

    @GetMapping
    GoodsLoanDtos.Page list(@RequestParam(required = false) String view, @RequestParam(required = false) String q,
                            @RequestParam(required = false) Long ticketId,
                            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
                            @RequestParam(required = false) Integer page, @RequestParam(required = false) Integer size,
                            HttpSession session) {
        return service.list(view, q, ticketId, from, to, page, size, sessions.requireUser(session));
    }

    @PostMapping
    GoodsLoanDtos.LoanSaved issue(@RequestBody GoodsLoanDtos.LoanRequest request, HttpSession session) {
        return service.issue(request, sessions.requireUser(session));
    }

    @GetMapping("/{id}")
    Map<String, GoodsLoanDtos.LoanDto> get(@PathVariable long id, HttpSession session) {
        return Map.of("goodsLoan", service.get(id, sessions.requireUser(session)));
    }

    @PostMapping("/{id}/extend")
    Map<String, GoodsLoanDtos.LoanDto> extend(@PathVariable long id, @RequestBody GoodsLoanDtos.ExtendRequest request, HttpSession session) {
        return Map.of("goodsLoan", service.extend(id, request, sessions.requireUser(session)));
    }

    @PostMapping("/{id}/write-off")
    Map<String, GoodsLoanDtos.LoanDto> writeOff(@PathVariable long id, @RequestBody GoodsLoanDtos.WriteOffRequest request,
                                                HttpSession session) {
        return Map.of("goodsLoan", service.writeOff(id, request, sessions.requireUser(session)));
    }

    @PostMapping("/{id}/undo-write-off")
    Map<String, GoodsLoanDtos.LoanDto> undoWriteOff(@PathVariable long id, @RequestBody GoodsLoanDtos.ReasonRequest request,
                                                    HttpSession session) {
        return Map.of("goodsLoan", service.undoWriteOff(id, request.reason(), sessions.requireUser(session)));
    }

    @PostMapping("/{id}/cancel")
    Map<String, GoodsLoanDtos.LoanDto> cancel(@PathVariable long id, @RequestBody GoodsLoanDtos.ReasonRequest request,
                                              HttpSession session) {
        return Map.of("goodsLoan", service.cancel(id, request.reason(), sessions.requireUser(session)));
    }

    /** The paper itself: {@code format=pdf} (default) or {@code xlsx}. Same read rule as the record. */
    @GetMapping("/{id}/file")
    ResponseEntity<byte[]> file(@PathVariable long id, @RequestParam(defaultValue = "pdf") String format, HttpSession session) {
        GoodsLoanDtos.LoanDto g = service.get(id, sessions.requireUser(session));
        boolean xlsx = WarehousePaper.isXlsx(format);
        return WarehousePaper.file(g.docNumber(), xlsx, xlsx ? GoodsLoanDocument.xlsx(g) : GoodsLoanDocument.pdf(g));
    }

    /** {@code use}: loan (lost งาน left out) or return. */
    @GetMapping("/pickers/jobs")
    Map<String, List<GoodsLoanDtos.JobChoice>> jobs(@RequestParam(required = false) String q, @RequestParam(required = false) String use,
                                                    HttpSession session) {
        return Map.of("jobs", service.jobs(q, use, sessions.requireUser(session)));
    }

    @GetMapping("/pickers/borrowers")
    Map<String, List<GoodsLoanDtos.BorrowerChoice>> borrowers(@RequestParam(required = false) String q, HttpSession session) {
        return Map.of("borrowers", service.borrowers(q, sessions.requireUser(session)));
    }

    @GetMapping("/pickers/places")
    Map<String, List<GoodsLoanDtos.PlaceChoice>> places(HttpSession session) {
        return Map.of("places", service.places(sessions.requireUser(session)));
    }

    @GetMapping("/pickers/models")
    Map<String, List<GoodsLoanDtos.ModelChoice>> models(@RequestParam(required = false) String q, @RequestParam long placeId,
                                                        HttpSession session) {
        return Map.of("models", service.models(q, placeId, sessions.requireUser(session)));
    }

    @GetMapping("/next-number")
    GoodsLoanDtos.NextNumber nextNumber(@RequestParam String prefix, HttpSession session) {
        return service.nextNumber(prefix, sessions.requireUser(session));
    }

    /** {@code prefix}: GB for ใบยืม, GT for ใบรับคืน. */
    @PutMapping("/next-number")
    GoodsLoanDtos.NextNumber setNextNumber(@RequestBody NextNumberRequest request, HttpSession session) {
        return service.setNext(request.prefix(), request.next(), sessions.requireUser(session));
    }

    public record NextNumberRequest(String prefix, Integer next) {}
}
