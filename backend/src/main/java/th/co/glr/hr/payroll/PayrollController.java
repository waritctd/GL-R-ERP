package th.co.glr.hr.payroll;

import jakarta.servlet.http.HttpSession;
import jakarta.validation.Valid;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeParseException;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.salarydocument.SalaryDocumentNoticeMailer;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.payroll.export.PayrollExportFile;
import th.co.glr.hr.payroll.export.PayrollExportKind;
import java.util.List;
import th.co.glr.hr.payroll.PayrollClassificationDtos.ComponentTaxTreatmentUpsertRequest;
import th.co.glr.hr.payroll.PayrollClassificationDtos.TaxTreatmentListResponse;
import th.co.glr.hr.payroll.PayrollReconciliationDtos.TaxAllowanceBulkUpsertRequest;
import th.co.glr.hr.payroll.PayrollReconciliationDtos.TaxAllowanceListResponse;
import th.co.glr.hr.payroll.PayrollReconciliationDtos.YtdSeedBulkUpsertRequest;
import th.co.glr.hr.payroll.PayrollReconciliationDtos.YtdSeedListResponse;
import th.co.glr.hr.payroll.PayrollResponses.PayrollPeriodResponse;

@RestController
@RequestMapping("/api/payroll")
public class PayrollController {
    private final PayrollService payrollService;
    private final PayslipDistributionService payslipDistributionService;
    private final SessionContext sessions;

    private final SalaryDocumentNoticeMailer salaryDocumentNotices;

    public PayrollController(PayrollService payrollService, PayslipDistributionService payslipDistributionService, SessionContext sessions,
                             SalaryDocumentNoticeMailer salaryDocumentNotices) {
        this.salaryDocumentNotices = salaryDocumentNotices;
        this.payrollService = payrollService;
        this.payslipDistributionService = payslipDistributionService;
        this.sessions = sessions;
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('HR','CEO')")
    public PayrollPeriodResponse currentOrPreview(@RequestParam String payrollMonth, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return new PayrollPeriodResponse(payrollService.currentOrPreview(parseMonth(payrollMonth), user));
    }

    /**
     * Special-pay carry-forward: read-only pre-fill suggestions for a brand-new monthly
     * payroll run, sourced from each employee's most-recent prior processed payroll_line. HR/CEO view
     * only, same split as {@code GET /api/payroll} — this endpoint never writes anything.
     */
    @GetMapping("/suggested-inputs")
    @PreAuthorize("hasAnyRole('HR','CEO')")
    public PayrollCarryForwardDtos.SuggestedInputsResponse suggestedInputs(@RequestParam String payrollMonth, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return payrollService.suggestedInputs(parseMonth(payrollMonth), user);
    }

    @PostMapping("/preview")
    @PreAuthorize("hasAnyRole('HR','CEO')")
    public PayrollPeriodResponse preview(@Valid @RequestBody ProcessPayrollRequest request, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return new PayrollPeriodResponse(payrollService.preview(normalizedRequest(request), user));
    }

    @PostMapping("/process")
    @PreAuthorize("hasAnyRole('HR')")
    public PayrollPeriodResponse process(@Valid @RequestBody ProcessPayrollRequest request, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return new PayrollPeriodResponse(payrollService.process(normalizedRequest(request), user));
    }

    /**
     * Payroll input draft: HR's in-progress, not-yet-processed payroll inputs,
     * persisted so a browser reload restores exactly what was typed. Same view/edit split as
     * every other payroll sub-resource below (GET is HR+CEO, PUT is HR-only). Never feeds
     * preview/process -- see PayrollService#getInputDraft/#saveInputDraft.
     *
     * <p>Optimistic concurrency: both endpoints carry the month-level ETag. GET returns it both
     * ways (the {@code ETag} response header, for HTTP-correctness, and the response body's
     * {@code etag} field, which is what the React client actually threads through to the next
     * PUT's {@code If-Match}). PUT REQUIRES {@code If-Match}; a missing header 428s rather than
     * being silently allowed -- see PayrollService#saveInputDraft's javadoc for why. Authz: GET is
     * hasAnyRole('HR','CEO'), PUT is hasRole('HR').
     *
     * <p>{@code Cache-Control: private, no-store}: an {@code ETag} is a cache validator, and this
     * payload is HR-typed payroll figures -- adding a validator to a sensitive response with no
     * explicit cache directive makes browser disk-caching of it materially more likely. No other
     * endpoint in this codebase sets {@code Cache-Control}, so this is a new pattern.
     */
    @GetMapping("/input-draft")
    @PreAuthorize("hasAnyRole('HR','CEO')")
    public ResponseEntity<PayrollInputDraftDtos.PayrollInputDraftResponse> getInputDraft(
            @RequestParam String payrollMonth, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        PayrollInputDraftDtos.PayrollInputDraftResponse response = payrollService.getInputDraft(parseMonth(payrollMonth), user);
        return ResponseEntity.ok()
            .eTag(response.etag())
            .header(HttpHeaders.CACHE_CONTROL, "private, no-store")
            .body(response);
    }

    @PutMapping("/input-draft")
    @PreAuthorize("hasRole('HR')")
    public ResponseEntity<PayrollInputDraftDtos.PayrollInputDraftResponse> putInputDraft(
            @Valid @RequestBody ProcessPayrollRequest request,
            @RequestHeader(value = HttpHeaders.IF_MATCH, required = false) String ifMatch,
            HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        PayrollInputDraftDtos.PayrollInputDraftResponse response =
            payrollService.saveInputDraft(normalizedRequest(request), user, ifMatch);
        return ResponseEntity.ok()
            .eTag(response.etag())
            .header(HttpHeaders.CACHE_CONTROL, "private, no-store")
            .body(response);
    }

    /** Download one of HR's payroll export files for a processed period: kind ∈ kbank | pnd1 | sso |
     * payroll-detail. */
    @GetMapping("/{periodId}/export/{kind}")
    @PreAuthorize("hasAnyRole('HR','CEO')")
    public ResponseEntity<byte[]> export(
        @PathVariable long periodId,
        @PathVariable String kind,
        @RequestParam(required = false) String effectiveDate,
        HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        PayrollExportKind exportKind = parseKind(kind);
        LocalDate effective = parseEffectiveDate(effectiveDate);
        PayrollExportFile file = payrollService.export(exportKind, periodId, effective, user);
        return ResponseEntity.ok()
            .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                .filename(file.fileName())
                .build()
                .toString())
            .contentType(MediaType.parseMediaType(file.kind().contentType()))
            .body(file.content());
    }

    /** Annual ภ.ง.ด.1ก for a Gregorian year. Employees with missing data are listed by code in a header. */
    @GetMapping("/years/{year}/export/pnd1a")
    @PreAuthorize("hasAnyRole('HR','CEO')")
    public ResponseEntity<byte[]> exportPnd1a(@PathVariable int year, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        PayrollService.AnnualPnd1Export export = payrollService.exportPnd1a(year, user);
        ResponseEntity.BodyBuilder response = ResponseEntity.ok()
            .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                .filename(export.file().fileName())
                .build()
                .toString())
            .contentType(MediaType.parseMediaType(export.file().kind().contentType()));
        if (!export.incompleteEmployeeCodes().isEmpty()) {
            response.header("X-Incomplete-Employee-Codes", String.join(",", export.incompleteEmployeeCodes()));
        }
        return response.body(export.file().content());
    }

    /**
     * Preview-time detail xlsx export: lets HR review a month's full
     * payroll detail BEFORE processing it, e.g. a live-but-unprocessed month like July 2026. Takes
     * the same body {@code POST /preview} does; only {@code payroll-detail} is supported here --
     * KBank/PND1/SSO require a genuinely processed, paid period and keep using the GET route above
     * unchanged. See {@link PayrollService#exportDetailPreview}.
     */
    @PostMapping("/preview/export/{kind}")
    @PreAuthorize("hasAnyRole('HR','CEO')")
    public ResponseEntity<byte[]> exportPreview(
        @PathVariable String kind,
        @Valid @RequestBody ProcessPayrollRequest request,
        @RequestParam(required = false) String effectiveDate,
        HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        PayrollExportKind exportKind = parseKind(kind);
        if (exportKind != PayrollExportKind.PAYROLL_DETAIL) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ดูตัวอย่างไฟล์ส่งออกได้เฉพาะรายงานแบบ payroll-detail เท่านั้น");
        }
        LocalDate effective = parseEffectiveDate(effectiveDate);
        PayrollExportFile file = payrollService.exportDetailPreview(normalizedRequest(request), effective, user);
        return ResponseEntity.ok()
            .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                .filename(file.fileName())
                .build()
                .toString())
            .contentType(MediaType.parseMediaType(file.kind().contentType()))
            .body(file.content());
    }

    /**
     * Bulk payslip ZIP: every payslip for a PROCESSED period in one
     * archive, so HR can review the whole batch before {@link #distributePayslips} emails it to
     * everyone. HR/CEO only, same gate as {@link #payslipPdf}; see {@link
     * PayrollService#bulkPayslipZip} for why this requires PROCESSED and reuses the exact PDF
     * rendering path.
     */
    @GetMapping("/{periodId}/payslips.zip")
    @PreAuthorize("hasAnyRole('HR','CEO')")
    public ResponseEntity<byte[]> bulkPayslipZip(@PathVariable long periodId, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        byte[] zip = payrollService.bulkPayslipZip(periodId, user);
        return ResponseEntity.ok()
            .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                .filename("glr-payslips-" + periodId + ".zip")
                .build()
                .toString())
            .contentType(MediaType.valueOf("application/zip"))
            .body(zip);
    }

    @GetMapping("/{periodId}/lines/{lineId}/payslip.pdf")
    @PreAuthorize("hasAnyRole('HR','CEO')")
    public ResponseEntity<byte[]> payslipPdf(@PathVariable long periodId, @PathVariable long lineId, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        byte[] body = payrollService.payslipPdf(periodId, lineId, user);
        return ResponseEntity.ok()
            .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                .filename("glr-payslip-" + periodId + "-" + lineId + ".pdf")
                .build()
                .toString())
            .contentType(MediaType.APPLICATION_PDF)
            .body(body);
    }

    @PostMapping("/{periodId}/distribute")
    @PreAuthorize("hasRole('HR')")
    public ResponseEntity<PayslipDistributionResponse> distributePayslips(@PathVariable long periodId, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        PayslipDistributionResponse response = payslipDistributionService.queueDistribution(periodId, user);
        payslipDistributionService.sendPayslips(periodId, user);
        return ResponseEntity.accepted().body(response);
    }

    @GetMapping("/{periodId}/payslip/me")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<byte[]> ownPayslipPdf(@PathVariable long periodId, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        byte[] body = payrollService.ownPayslipPdf(periodId, user);
        if (session.getAttribute(SessionContext.VIEW_AS_USER_KEY) == null) {
            salaryDocumentNotices.payslipDownloaded(user.employeeId(), periodId);
        }
        return ResponseEntity.ok()
            .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                .filename("glr-my-payslip-" + periodId + ".pdf")
                .build()
                .toString())
            .contentType(MediaType.APPLICATION_PDF)
            .body(body);
    }

    // ---- standing tax-allowance declaration, GET broader than PUT (HR + CEO view, HR-only edit) ----

    @GetMapping("/tax-allowances")
    @PreAuthorize("hasAnyRole('HR','CEO')")
    public TaxAllowanceListResponse getTaxAllowances(@RequestParam int year, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return payrollService.getTaxAllowances(year, user);
    }

    @PutMapping("/tax-allowances")
    @PreAuthorize("hasRole('HR')")
    public TaxAllowanceListResponse putTaxAllowances(
        @RequestParam int year, @Valid @RequestBody TaxAllowanceBulkUpsertRequest request, HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        return payrollService.upsertTaxAllowances(year, request, user);
    }

    // ---- year-to-date backfill seed, same view/edit split ----

    @GetMapping("/ytd-seed")
    @PreAuthorize("hasAnyRole('HR','CEO')")
    public YtdSeedListResponse getYtdSeed(@RequestParam int year, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return payrollService.getYtdSeed(year, user);
    }

    @PutMapping("/ytd-seed")
    @PreAuthorize("hasRole('HR')")
    public YtdSeedListResponse putYtdSeed(
        @RequestParam int year, @Valid @RequestBody YtdSeedBulkUpsertRequest request, HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        return payrollService.upsertYtdSeed(year, request, user);
    }

    // ---- The withholding-tax classification matrix's HTTP surface.
    // Without a controller mapping for PayrollRepository#upsertComponentTaxTreatment,
    // hr.payroll_component_tax_treatment could never be populated on a real deployment, so
    // PayrollCalculator#calculateClassified's classification gate would 409 every payroll run for
    // any employee with a non-zero, non-SALARY component. Same view/edit split as tax-allowances/ytd-seed
    // above, placed beside them per PayrollClassificationReachabilityIntegrationTest's own docs
    // (asserted against this class for exactly that reason). The PUT body is a raw
    // List<ComponentTaxTreatmentUpsertRequest> (not a wrapping "items" record like the other two
    // bulk-upsert endpoints) so a null/empty submission is unambiguous and so the reachability test's
    // reflection-based check (which looks for a parameter whose generic type literally names
    // ComponentTaxTreatmentUpsertRequest) matches this mapping without needing a same-named wrapper.

    @GetMapping("/component-tax-treatments")
    @PreAuthorize("hasAnyRole('HR','CEO')")
    public TaxTreatmentListResponse getComponentTaxTreatments(@RequestParam int year, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return payrollService.getComponentTaxTreatments(year, user);
    }

    @PutMapping("/component-tax-treatments")
    @PreAuthorize("hasRole('HR')")
    public TaxTreatmentListResponse putComponentTaxTreatments(
        @RequestParam int year,
        @Valid @RequestBody List<ComponentTaxTreatmentUpsertRequest> items,
        HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        return payrollService.upsertComponentTaxTreatments(year, items, user);
    }

    private PayrollExportKind parseKind(String kind) {
        try {
            return PayrollExportKind.fromSlug(kind);
        } catch (IllegalArgumentException e) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่รองรับประเภทไฟล์ส่งออก: " + kind);
        }
    }

    private LocalDate parseEffectiveDate(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        try {
            return LocalDate.parse(value.trim());
        } catch (DateTimeParseException e) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "วันที่มีผลไม่ถูกต้อง (รูปแบบที่ถูกต้องคือ YYYY-MM-DD)");
        }
    }

    private ProcessPayrollRequest normalizedRequest(ProcessPayrollRequest request) {
        return new ProcessPayrollRequest(request.payrollMonth().withDayOfMonth(1), request.inputs());
    }

    private LocalDate parseMonth(String value) {
        if (value == null || value.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ต้องระบุงวดเงินเดือน");
        }
        String trimmed = value.trim();
        try {
            if (trimmed.length() == 7) {
                return YearMonth.parse(trimmed).atDay(1);
            }
            return LocalDate.parse(trimmed).withDayOfMonth(1);
        } catch (DateTimeParseException e) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "งวดเงินเดือนไม่ถูกต้อง");
        }
    }
}
