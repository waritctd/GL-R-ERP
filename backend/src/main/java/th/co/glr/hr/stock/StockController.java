package th.co.glr.hr.stock;

import jakarta.servlet.http.HttpSession;
import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.common.Page;

/** สต็อก, read only (spec 0031). There is no write endpoint: stock moves through {@link StockLedger}. */
@RestController
@RequestMapping("/api/stock/models")
public class StockController {
    private final StockService service;
    private final SessionContext sessions;

    public StockController(StockService service, SessionContext sessions) {
        this.service = service;
        this.sessions = sessions;
    }

    @GetMapping
    Page<StockDtos.ModelRow> models(@RequestParam(required = false) String q, @RequestParam(required = false) Integer page,
                                    @RequestParam(required = false) Integer size, HttpSession session) {
        return service.models(q, page, size, sessions.requireUser(session));
    }

    @GetMapping("/{id}")
    Map<String, StockDtos.ModelDetail> model(@PathVariable long id, HttpSession session) {
        return Map.of("model", service.model(id, sessions.requireUser(session)));
    }

    @GetMapping("/{id}/movements")
    Page<StockDtos.MovementRow> movements(@PathVariable long id, @RequestParam(required = false) Integer page,
                                          @RequestParam(required = false) Integer size, HttpSession session) {
        return service.movements(id, page, size, sessions.requireUser(session));
    }
}
