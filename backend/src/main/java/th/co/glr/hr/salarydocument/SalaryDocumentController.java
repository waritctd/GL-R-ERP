package th.co.glr.hr.salarydocument;

import jakarta.servlet.http.HttpSession;
import java.util.Objects;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.salarydocument.SalaryDocumentDtos.PaidMonthsResponse;

/** The own payslip download stays at GET /api/payroll/{periodId}/payslip/me. */
@RestController
@RequestMapping("/api/salary-documents")
public class SalaryDocumentController {
    private final SalaryDocumentService service;
    private final SalaryDocumentNoticeMailer notices;
    private final SessionContext sessions;

    public SalaryDocumentController(SalaryDocumentService service, SalaryDocumentNoticeMailer notices,
                                    SessionContext sessions) {
        this.service = service;
        this.notices = notices;
        this.sessions = sessions;
    }

    @GetMapping("/me/months")
    @PreAuthorize("isAuthenticated()")
    public PaidMonthsResponse ownMonths(HttpSession session) {
        return service.ownPaidMonths(sessions.requireUser(session));
    }

    @GetMapping("/me/certificate")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<byte[]> ownCertificate(@RequestParam long periodId, @RequestParam String lang,
                                                 HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        byte[] pdf = service.ownCertificate(periodId, lang, user);
        // A CEO or HR looking through someone's eyes is not that employee downloading.
        if (session.getAttribute(SessionContext.VIEW_AS_USER_KEY) == null) {
            notices.certificateDownloaded(user.employeeId(), periodId, lang);
        }
        return pdf(pdf, "glr-salary-certificate-" + periodId + ".pdf");
    }

    @GetMapping("/employees/{employeeId}/months")
    @PreAuthorize("hasAnyRole('HR','CEO')")
    public PaidMonthsResponse employeeMonths(@PathVariable long employeeId, HttpSession session) {
        return service.paidMonths(employeeId, sessions.requireUser(session));
    }

    @GetMapping("/employees/{employeeId}/payslip")
    @PreAuthorize("hasAnyRole('HR','CEO')")
    public ResponseEntity<byte[]> employeePayslip(@PathVariable long employeeId, @RequestParam long periodId,
                                                  HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        byte[] pdf = service.employeePayslip(employeeId, periodId, user);
        if (Objects.equals(user.employeeId(), employeeId)
            && session.getAttribute(SessionContext.VIEW_AS_USER_KEY) == null) {
            notices.payslipDownloaded(employeeId, periodId);
        }
        return pdf(pdf, "glr-payslip-" + periodId + "-" + employeeId + ".pdf");
    }

    @GetMapping("/employees/{employeeId}/certificate")
    @PreAuthorize("hasAnyRole('HR','CEO')")
    public ResponseEntity<byte[]> employeeCertificate(@PathVariable long employeeId, @RequestParam long periodId,
                                                      @RequestParam String lang, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        byte[] pdf = service.employeeCertificate(employeeId, periodId, lang, user);
        // HR downloading their own from the employee page is still a self download.
        if (Objects.equals(user.employeeId(), employeeId)
            && session.getAttribute(SessionContext.VIEW_AS_USER_KEY) == null) {
            notices.certificateDownloaded(employeeId, periodId, lang);
        }
        return pdf(pdf, "glr-salary-certificate-" + periodId + "-" + employeeId + ".pdf");
    }

    private static ResponseEntity<byte[]> pdf(byte[] body, String filename) {
        return ResponseEntity.ok()
            .contentType(MediaType.APPLICATION_PDF)
            .cacheControl(CacheControl.noStore())
            .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename(filename).build().toString())
            .body(body);
    }
}
