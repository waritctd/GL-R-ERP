package th.co.glr.hr.salarydocument;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneId;
import java.util.Base64;
import java.util.Map;
import java.util.Set;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import th.co.glr.hr.audit.AuditService;
import th.co.glr.hr.auth.DivisionAccessPolicy;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.common.ChromiumPdfPrinter;
import th.co.glr.hr.payroll.PayrollService;
import th.co.glr.hr.salarydocument.SalaryDocumentDtos.CertificateRow;
import th.co.glr.hr.salarydocument.SalaryDocumentDtos.PaidMonthsResponse;
import th.co.glr.hr.salarydocument.SalaryDocumentDtos.Signer;

/** Self service callers are pinned to their own employee id; naming another employee is for HR and CEO only. */
@Service
public class SalaryDocumentService {
    private static final Set<String> ISSUER_ROLES = Set.of("hr", "ceo");
    private static final Map<String, String> ENGLISH_TITLES = Map.of("นาย", "Mr.", "นาง", "Mrs.", "นางสาว", "Miss");
    private static final ZoneId BANGKOK = ZoneId.of("Asia/Bangkok");

    private final SalaryDocumentRepository repository;
    private final SalarySignatory signatory;
    private final PayrollService payrollService;
    private final AuditService auditService;

    public SalaryDocumentService(SalaryDocumentRepository repository, SalarySignatory signatory,
                                 PayrollService payrollService, AuditService auditService) {
        this.repository = repository;
        this.signatory = signatory;
        this.payrollService = payrollService;
        this.auditService = auditService;
    }

    public PaidMonthsResponse ownPaidMonths(UserPrincipal actor) {
        long employeeId = requireOwnEmployee(actor);
        return new PaidMonthsResponse(employeeId, repository.findPaidMonths(employeeId), null);
    }

    public PaidMonthsResponse paidMonths(long employeeId, UserPrincipal actor) {
        requireIssuer(actor);
        Signer signer = new Signer(signatory.name("th"), signatory.title("th"), signatory.signature()
            .map(bytes -> "data:image/png;base64," + Base64.getEncoder().encodeToString(bytes))
            .orElse(null));
        return new PaidMonthsResponse(employeeId, repository.findPaidMonths(employeeId), signer);
    }

    public byte[] ownCertificate(long periodId, String lang, UserPrincipal actor) {
        return certificate(requireOwnEmployee(actor), periodId, lang, actor);
    }

    public byte[] employeeCertificate(long employeeId, long periodId, String lang, UserPrincipal actor) {
        requireIssuer(actor);
        return certificate(employeeId, periodId, lang, actor);
    }

    public byte[] employeePayslip(long employeeId, long periodId, UserPrincipal actor) {
        requireIssuer(actor);
        return payrollService.employeePayslipPdf(periodId, employeeId, actor);
    }

    private byte[] certificate(long employeeId, long periodId, String lang, UserPrincipal actor) {
        if (!"th".equals(lang) && !"en".equals(lang)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ภาษาของหนังสือไม่ถูกต้อง");
        }
        CertificateRow row = repository.findCertificateRow(employeeId, periodId)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบเงินเดือนที่จ่ายแล้วสำหรับเดือนนี้"));
        if (signatory.signature().isEmpty() || signatory.name(lang).isBlank()) {
            throw refused("ระบบยังไม่ได้ตั้งค่าผู้ลงนาม กรุณาติดต่อ HR");
        }
        if (signatory.stamp().isEmpty()) {
            throw refused("ระบบยังไม่ได้ตั้งค่าตราประทับบริษัท กรุณาติดต่อ HR");
        }
        // The letter says the person IS employed and states a monthly base salary, so anyone it would be untrue
        // of is refused.
        if (!row.active()) {
            throw refused("พนักงานพ้นสภาพแล้ว ออกหนังสือรับรองจากระบบไม่ได้");
        }
        if ("D".equals(row.payType())) {
            throw refused("พนักงานรายวันออกหนังสือรับรองจากระบบไม่ได้ กรุณาติดต่อ HR");
        }
        if (row.baseSalary() == null || row.baseSalary().signum() <= 0) {
            throw refused("ไม่มีเงินเดือนประจำในเดือนนี้ กรุณาติดต่อ HR");
        }
        boolean en = "en".equals(lang);
        String first = en ? row.firstNameEn() : row.firstNameTh();
        String last = en ? row.lastNameEn() : row.lastNameTh();
        String position = en ? row.positionEn() : row.positionTh();
        if (blank(first) || blank(last) || blank(position)) {
            throw refused(en
                ? "ยังไม่มีชื่อหรือตำแหน่งภาษาอังกฤษในระบบ กรุณาติดต่อ HR"
                : "ข้อมูลชื่อหรือตำแหน่งยังไม่ครบ กรุณาติดต่อ HR");
        }
        String title = row.titleTh() == null ? null
            : en ? ENGLISH_TITLES.getOrDefault(row.titleTh().trim(), row.titleEn()) : row.titleTh();
        String name = (blank(title) ? "" : title.trim() + " ") + first.trim() + " " + last.trim();
        LocalDate month = row.payrollMonth();
        boolean commission = DivisionAccessPolicy.SALES_DIVISION_CODE.equals(row.divisionCode())
            || repository.hasRecentCommission(employeeId, month);
        String job = CertificateJob.describe(lang, position.trim(), row.divisionCode(), row.divisionTh());
        SalaryCertificateData data = new SalaryCertificateData(lang, name, job, row.baseSalary(),
            YearMonth.from(month), month.equals(repository.findLatestPaidMonth()), commission, LocalDate.now(BANGKOK),
            row.hireDate());
        byte[] pdf = print(SalaryCertificateHtml.render(data, signatory, logo()));
        auditService.record(actor, "DOWNLOAD_SALARY_CERTIFICATE", "employee", employeeId, null,
            Map.of("employeeId", employeeId, "periodId", periodId, "lang", lang));
        return pdf;
    }

    private static byte[] print(String html) {
        if (!ChromiumPdfPrinter.isAvailable()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "ระบบสร้าง PDF ไม่พร้อมใช้งาน กรุณาลองใหม่");
        }
        return ChromiumPdfPrinter.print(html);
    }

    private static byte[] logo() {
        try (InputStream in = new ClassPathResource("salary-documents/glr-mark-blue.png").getInputStream()) {
            return in.readAllBytes();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static boolean blank(String value) {
        return value == null || value.isBlank() || "-".equals(value.trim());
    }

    private static ApiException refused(String message) {
        return new ApiException(HttpStatus.CONFLICT, message);
    }

    private static long requireOwnEmployee(UserPrincipal actor) {
        if (actor == null || actor.employeeId() == null) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        return actor.employeeId();
    }

    private static void requireIssuer(UserPrincipal actor) {
        if (actor == null || !ISSUER_ROLES.contains(actor.role())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
    }
}
