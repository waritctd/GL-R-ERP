package th.co.glr.hr.salarydocument;

import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;
import th.co.glr.hr.notification.NotificationEmailService;
import th.co.glr.hr.salarydocument.SalaryDocumentDtos.NoticeSubject;

/** Tells HR and CEO, for information only, that an employee downloaded a salary document. Never carries a salary
 * figure or the file. Best effort: nothing here may fail or delay the download. */
@Component
public class SalaryDocumentNoticeMailer {
    private static final Logger log = LoggerFactory.getLogger(SalaryDocumentNoticeMailer.class);
    private static final ZoneId BANGKOK = ZoneId.of("Asia/Bangkok");
    private static final String[] SHORT_MONTHS = {
        "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."
    };

    private final SalaryDocumentRepository repository;
    private final NotificationEmailService email;
    private final SalarySignatory signatory;

    public SalaryDocumentNoticeMailer(SalaryDocumentRepository repository, NotificationEmailService email,
                                      SalarySignatory signatory) {
        this.signatory = signatory;
        this.repository = repository;
        this.email = email;
    }

    @Async
    public void payslipDownloaded(long employeeId, long periodId) {
        send(employeeId, periodId, null);
    }

    @Async
    public void certificateDownloaded(long employeeId, long periodId, String lang) {
        send(employeeId, periodId, lang);
    }

    /** {@code certificateLang} is null for a payslip. */
    private void send(long employeeId, long periodId, String certificateLang) {
        try {
            NoticeSubject subject = repository.findNoticeSubject(employeeId, periodId).orElse(null);
            if (subject == null) {
                return;
            }
            ZonedDateTime now = ZonedDateTime.now(BANGKOK);
            for (Map.Entry<String, Boolean> recipient : repository.findNoticeRecipients().entrySet()) {
                try {
                    sendOne(recipient.getKey(), recipient.getValue(), subject, employeeId, periodId,
                        certificateLang, now);
                } catch (Exception e) {
                    log.error("Salary document notice failed: employee={} error={}", employeeId, e.getMessage());
                }
            }
        } catch (Exception e) {
            log.error("Salary document notice failed: employee={} error={}", employeeId, e.getMessage());
        }
    }

    private void sendOne(String to, boolean hr, NoticeSubject subject, long employeeId, long periodId,
                         String certificateLang, ZonedDateTime now) {
        boolean certificate = certificateLang != null;
        String document = certificate ? "หนังสือรับรองเงินเดือน" : "สลิปเงินเดือน";
        LocalDate month = subject.payrollMonth();
        String monthShort = SHORT_MONTHS[month.getMonthValue() - 1] + " " + (month.getYear() + 543);
        String name = (text(subject.firstNameTh()) + " " + text(subject.lastNameTh())).trim();
        String headline = "คุณ" + name + " ดาวน์โหลด" + document;
        String employee = (text(subject.titleTh()) + " " + name).trim() + " · " + subject.employeeCode()
            + (subject.divisionTh() == null ? "" : " · " + subject.divisionTh());
        String documentRow = !certificate ? document
            : document + " · " + ("en".equals(certificateLang) ? "English" : "ภาษาไทย");
        String downloadedAt = now.getDayOfMonth() + " " + SHORT_MONTHS[now.getMonthValue() - 1] + " "
            + (now.getYear() + 543) + " เวลา " + String.format("%02d:%02d", now.getHour(), now.getMinute()) + " น.";
        String base = "/api/salary-documents/employees/" + employeeId;
        String copy = email.portalUrl(certificate
            ? base + "/certificate?periodId=" + periodId + "&lang=" + certificateLang
            : base + "/payslip?periodId=" + periodId);
        // Only HR can open the employee page.
        String history = hr ? email.portalUrl("/employees/" + employeeId) : null;

        String note = "แจ้งเพื่อทราบ ไม่ต้องอนุมัติ"
            + (signatory.signature().isPresent() ? " เอกสารออกพร้อมลายมือชื่อผู้ลงนามแล้ว" : "");
        String footer = "ตัวเลขเงินเดือนไม่อยู่ในอีเมล ดูได้จากสำเนาในระบบเท่านั้น (ต้องเข้าสู่ระบบก่อน)";
        String html = "<h1 style=\"margin:0 0 12px;font-size:20px;line-height:1.35\">" + email.escapeHtml(headline)
            + "</h1><p style=\"margin:0 0 16px\">" + note + "</p>"
            + "<table style=\"width:100%;border-collapse:collapse\">"
            + row("พนักงาน", employee) + row("เอกสาร", documentRow) + row("เดือน", monthShort)
            + row("ดาวน์โหลดเมื่อ", downloadedAt)
            + "</table><p style=\"margin:20px 0\">" + button(copy, "ออกสำเนาจากข้อมูลปัจจุบัน")
            + (history == null ? "" : " " + button(history, "ดูประวัติของพนักงาน"))
            + "</p><p style=\"margin:0;font-size:13px;color:#667\">" + footer + "</p>";
        String body = headline + "\n\n" + note + "\n\nพนักงาน: " + employee + "\nเอกสาร: " + documentRow
            + "\nเดือน: " + monthShort + "\nดาวน์โหลดเมื่อ: " + downloadedAt + "\n\nออกสำเนาจากข้อมูลปัจจุบัน: " + copy
            + (history == null ? "" : "\nดูประวัติของพนักงาน: " + history) + "\n\n" + footer;
        email.sendDigest(to, List.of(), headline + " (" + monthShort + ")", html, body);
    }

    private String row(String label, String value) {
        return "<tr><td style=\"padding:4px 16px 4px 0;color:#667;vertical-align:top\">" + label
            + "</td><td style=\"padding:4px 0\">" + email.escapeHtml(value) + "</td></tr>";
    }

    private String button(String url, String label) {
        return "<a href=\"" + email.escapeHtml(url) + "\" style=\"display:inline-block;padding:10px 18px;"
            + "border:1px solid #4f46e5;border-radius:8px;color:#4f46e5;font-weight:700;text-decoration:none\">"
            + label + "</a>";
    }

    private static String text(String value) {
        return value == null ? "" : value.trim();
    }
}
