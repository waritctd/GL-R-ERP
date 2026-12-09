package th.co.glr.hr.salesdocuments;

import jakarta.servlet.http.HttpSession;
import java.time.LocalDate;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.salesdocuments.SalesDocumentsDtos.Received;
import th.co.glr.hr.salesdocuments.SalesDocumentsDtos.TaxInvoices;

@RestController
@RequestMapping("/api/sales-documents")
public class SalesDocumentsController {
    private final SalesDocumentsService service;
    private final SessionContext sessions;

    public SalesDocumentsController(SalesDocumentsService service, SessionContext sessions) {
        this.service = service;
        this.sessions = sessions;
    }

    @GetMapping("/tax-invoices")
    TaxInvoices taxInvoices(@RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
                            @RequestParam(required = false) String q, HttpSession session) {
        return service.taxInvoices(from, to, q, sessions.requireUser(session));
    }

    @GetMapping("/received")
    Received received(@RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                      @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
                      @RequestParam(required = false) String q,
                      @RequestParam(required = false) String express, HttpSession session) {
        return service.received(from, to, q, express, sessions.requireUser(session));
    }
}
