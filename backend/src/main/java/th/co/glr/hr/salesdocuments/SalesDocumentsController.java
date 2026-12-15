package th.co.glr.hr.salesdocuments;

import jakarta.servlet.http.HttpSession;
import java.time.LocalDate;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.salesdocuments.SalesDocumentsDtos.Money;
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

    @GetMapping("/money")
    Money money(@RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
                @RequestParam(required = false) String q, @RequestParam(required = false) String docType,
                @RequestParam(required = false) String status, HttpSession session) {
        return service.money(from, to, q, docType, status, sessions.requireUser(session));
    }

    /** การรับเงิน as Excel: the same filters as /money, every row. */
    @GetMapping("/money/export")
    org.springframework.http.ResponseEntity<byte[]> moneyExport(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
            @RequestParam(required = false) String q, @RequestParam(required = false) String docType,
            @RequestParam(required = false) String status, HttpSession session) {
        return org.springframework.http.ResponseEntity.ok()
            .header(org.springframework.http.HttpHeaders.CONTENT_DISPOSITION,
                org.springframework.http.ContentDisposition.attachment().filename("money-list.xlsx").build().toString())
            .contentType(org.springframework.http.MediaType.parseMediaType(
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
            .body(service.moneyExport(from, to, q, docType, status, sessions.requireUser(session)));
    }
}
