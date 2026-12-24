package th.co.glr.hr.goodsloan;

import jakarta.servlet.http.HttpSession;
import java.time.LocalDate;
import java.util.Map;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.common.WarehousePaper;

@RestController
@RequestMapping("/api/goods-returns")
public class GoodsReturnController {
    private final GoodsReturnService service;
    private final SessionContext sessions;

    public GoodsReturnController(GoodsReturnService service, SessionContext sessions) {
        this.service = service;
        this.sessions = sessions;
    }

    @GetMapping
    GoodsReturnDtos.Page list(@RequestParam(required = false) String q, @RequestParam(required = false) Long loanId,
                              @RequestParam(required = false) Long ticketId,
                              @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                              @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
                              @RequestParam(required = false) Integer page, @RequestParam(required = false) Integer size,
                              HttpSession session) {
        return service.list(q, loanId, ticketId, from, to, page, size, sessions.requireUser(session));
    }

    @PostMapping
    GoodsReturnDtos.ReturnSaved issue(@RequestBody GoodsReturnDtos.ReturnRequest request, HttpSession session) {
        return service.issue(request, sessions.requireUser(session));
    }

    @GetMapping("/{id}")
    Map<String, GoodsReturnDtos.ReturnDto> get(@PathVariable long id, HttpSession session) {
        return Map.of("goodsReturn", service.get(id, sessions.requireUser(session)));
    }

    @PostMapping("/{id}/cancel")
    GoodsReturnDtos.ReturnSaved cancel(@PathVariable long id, @RequestBody GoodsLoanDtos.ReasonRequest request, HttpSession session) {
        return service.cancel(id, request.reason(), sessions.requireUser(session));
    }

    /** The paper itself: {@code format=pdf} (default) or {@code xlsx}. Same read rule as the record. */
    @GetMapping("/{id}/file")
    ResponseEntity<byte[]> file(@PathVariable long id, @RequestParam(defaultValue = "pdf") String format, HttpSession session) {
        GoodsReturnDtos.ReturnDto g = service.get(id, sessions.requireUser(session));
        boolean xlsx = WarehousePaper.isXlsx(format);
        return WarehousePaper.file(g.docNumber(), xlsx, xlsx ? GoodsReturnDocument.xlsx(g) : GoodsReturnDocument.pdf(g));
    }
}
