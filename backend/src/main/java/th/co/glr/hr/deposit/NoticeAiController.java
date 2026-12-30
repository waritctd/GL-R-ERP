package th.co.glr.hr.deposit;

import jakarta.servlet.http.HttpSession;
import java.util.Map;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.ticket.PaymentReceiptDto;

/** S9: AI number on notices and payments and the Express tick on payments. All rules live in {@link NoticeAiService}. */
@RestController
@RequestMapping("/api")
public class NoticeAiController {
    private final NoticeAiService service;
    private final SessionContext sessions;

    public NoticeAiController(NoticeAiService service, SessionContext sessions) {
        this.service = service;
        this.sessions = sessions;
    }

    @PutMapping("/deposit-notices/{id}/ai")
    Map<String, Object> depositAi(@PathVariable long id, @RequestBody NoticeAiRequest req, HttpSession session) {
        var r = service.setDepositAi(id, req, sessions.requireUser(session));
        return Map.of("depositNotice", r.doc(), "otherJobs", r.otherJobs());
    }

    @PutMapping("/remaining-invoices/{id}/ai")
    Map<String, Object> remainingAi(@PathVariable long id, @RequestBody NoticeAiRequest req, HttpSession session) {
        var r = service.setRemainingAi(id, req, sessions.requireUser(session));
        return Map.of("remainingInvoice", r.doc(), "otherJobs", r.otherJobs());
    }

    @PutMapping("/payment-receipts/{id}/ai")
    Map<String, Object> receiptAi(@PathVariable long id, @RequestBody NoticeAiRequest req, HttpSession session) {
        var r = service.setReceiptAi(id, req, sessions.requireUser(session));
        return Map.of("paymentReceipt", r.doc(), "otherJobs", r.otherJobs());
    }

    @PostMapping("/payment-receipts/{id}/express-done")
    PaymentReceiptDto expressDone(@PathVariable long id, HttpSession session) {
        return service.setExpressDone(id, true, sessions.requireUser(session));
    }

    @DeleteMapping("/payment-receipts/{id}/express-done")
    PaymentReceiptDto expressUndone(@PathVariable long id, HttpSession session) {
        return service.setExpressDone(id, false, sessions.requireUser(session));
    }
}
