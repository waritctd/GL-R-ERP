package th.co.glr.hr.salesanalytics;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import java.io.IOException;
import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.salesanalytics.SalesAnalyticsRepository.MetricsDto;
import th.co.glr.hr.salesanalytics.SalesAnalyticsService.SnapshotDto;

/** Sales-insights snapshot: ceo + sales_manager read, ceo uploads. Roles are checked here, before the body is touched. */
@RestController
@RequestMapping("/api/sales-analytics")
public class SalesAnalyticsController {
    private final SalesAnalyticsService service;
    private final SessionContext sessions;

    public SalesAnalyticsController(SalesAnalyticsService service, SessionContext sessions) {
        this.service = service;
        this.sessions = sessions;
    }

    @GetMapping("/snapshot")
    Map<String, SnapshotDto> latest(HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        sessions.requireAnyRole(user, "ceo", "sales_manager");
        return service.latest();
    }

    /** The current week's figures computed inside the portal each morning (analytics.metric_weekly); ceo + sales_manager. */
    @GetMapping("/metrics")
    MetricsDto metrics(HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        sessions.requireAnyRole(user, "ceo", "sales_manager");
        return service.metrics();
    }

    /** Figures computed live from the sales tables on every request (spec 0020); ceo + sales_manager, as /metrics. */
    @GetMapping("/erp")
    SalesErpRepository.ErpInsightDto erp(HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        sessions.requireAnyRole(user, "ceo", "sales_manager");
        return service.erp();
    }

    /** The raw stream, not a parsed body, so the service can cap how much of it is ever read. */
    @PutMapping("/snapshot")
    Map<String, Boolean> upload(HttpServletRequest request, HttpSession session) throws IOException {
        UserPrincipal user = sessions.requireUser(session);
        sessions.requireAnyRole(user, "ceo");
        service.upload(user, request.getInputStream(), request.getContentLengthLong());
        return Map.of("ok", true);
    }
}
