package th.co.glr.hr.commission;

import jakarta.servlet.http.HttpSession;
import jakarta.validation.Valid;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeParseException;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.commission.CommissionResponses.CommissionDetailResponse;
import th.co.glr.hr.commission.CommissionResponses.CommissionListResponse;
import th.co.glr.hr.commission.CommissionResponses.CommissionMonthlySummaryResponse;
import th.co.glr.hr.commission.CommissionResponses.CommissionRepOptionsResponse;
import th.co.glr.hr.commission.CommissionResponses.CommissionSimulationResponse;
import th.co.glr.hr.commission.CommissionResponses.PayrollSummaryResponse;
import th.co.glr.hr.commission.CommissionResponses.PendingCommissionResponse;
import th.co.glr.hr.commission.CommissionResponses.PendingCommissionsResponse;
import th.co.glr.hr.ticket.ItemWeightMultiplierRequest;
import th.co.glr.hr.common.ApiException;

@RestController
@RequestMapping("/api/commissions")
public class CommissionController {
    private final CommissionService commissionService;
    private final SessionContext sessions;

    public CommissionController(CommissionService commissionService, SessionContext sessions) {
        this.commissionService = commissionService;
        this.sessions = sessions;
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('SALES','SALES_MANAGER','CEO')")
    public CommissionListResponse list(@RequestParam(required = false) String payrollMonth, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return new CommissionListResponse(commissionService.list(parseMonth(payrollMonth), user));
    }

    // Slice A2 (AUTHZ CHANGE): sales removed — commission creation is now the accountant's auto-create trigger
    // (see createFromDeal below). It predates the attachment being made mandatory and was simply never removed.
    @PostMapping(consumes = MediaType.APPLICATION_JSON_VALUE)
    @PreAuthorize("hasAnyRole('ACCOUNT','SALES_MANAGER','CEO')")
    public CommissionDetailResponse submit(@Valid @RequestBody SubmitCommissionRequest request, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return new CommissionDetailResponse(commissionService.submit(request, user));
    }

    @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize("hasAnyRole('ACCOUNT','SALES_MANAGER','CEO')")
    public CommissionDetailResponse submitMultipart(
        @RequestParam(value = "sourceTicketId", required = false) Long sourceTicketId,
        @RequestParam(value = "salesRepId", required = false) Long salesRepId,
        @RequestParam("invoiceNumber") String invoiceNumber,
        @RequestParam("invoiceDate") LocalDate invoiceDate,
        @RequestParam("grossAmount") java.math.BigDecimal grossAmount,
        @RequestParam(value = "bankFees", required = false) java.math.BigDecimal bankFees,
        @RequestParam(value = "suspenseVat", required = false) java.math.BigDecimal suspenseVat,
        @RequestParam(value = "transportFee", required = false) java.math.BigDecimal transportFee,
        @RequestParam(value = "cutFee", required = false) java.math.BigDecimal cutFee,
        @RequestParam(value = "shortfall", required = false) java.math.BigDecimal shortfall,
        @RequestParam(value = "withholdingTax", required = false) java.math.BigDecimal withholdingTax,
        @RequestParam(value = "overpayment", required = false) java.math.BigDecimal overpayment,
        @RequestParam("invoiceAttachment") MultipartFile invoiceAttachment,
        HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        SubmitCommissionRequest request = new SubmitCommissionRequest(
            sourceTicketId,
            salesRepId,
            invoiceNumber,
            invoiceDate,
            grossAmount,
            bankFees,
            suspenseVat,
            transportFee,
            cutFee,
            shortfall,
            withholdingTax,
            overpayment
        );
        return new CommissionDetailResponse(commissionService.submit(request, invoiceAttachment, user));
    }

    /** Slice A2 auto-create trigger: the accountant records the tax invoice for a close-eligible deal and the
     * commission is created for the deal's owner automatically — sales does nothing. */
    @PostMapping(value = "/from-deal", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize("hasRole('ACCOUNT')")
    public CommissionDetailResponse createFromDeal(
        @RequestParam("ticketId") long ticketId,
        @RequestParam("invoiceNumber") String invoiceNumber,
        @RequestParam("invoiceDate") LocalDate invoiceDate,
        @RequestParam(value = "grossAmount", required = false) java.math.BigDecimal grossAmount,
        @RequestParam(value = "bankFees", required = false) java.math.BigDecimal bankFees,
        @RequestParam(value = "suspenseVat", required = false) java.math.BigDecimal suspenseVat,
        @RequestParam(value = "transportFee", required = false) java.math.BigDecimal transportFee,
        @RequestParam(value = "cutFee", required = false) java.math.BigDecimal cutFee,
        @RequestParam(value = "shortfall", required = false) java.math.BigDecimal shortfall,
        @RequestParam(value = "withholdingTax", required = false) java.math.BigDecimal withholdingTax,
        @RequestParam(value = "overpayment", required = false) java.math.BigDecimal overpayment,
        @RequestParam("invoiceAttachment") MultipartFile invoiceAttachment,
        HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        return new CommissionDetailResponse(commissionService.createFromDeal(
            ticketId,
            invoiceNumber,
            invoiceDate,
            grossAmount,
            bankFees,
            suspenseVat,
            transportFee,
            cutFee,
            shortfall,
            withholdingTax,
            overpayment,
            invoiceAttachment,
            user
        ));
    }

    @PatchMapping("/{id}/deductions")
    @PreAuthorize("hasAnyRole('SALES_MANAGER','CEO')")
    public CommissionDetailResponse updateDeductions(
        @PathVariable long id,
        @Valid @RequestBody UpdateCommissionDeductionsRequest request,
        HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        return new CommissionDetailResponse(commissionService.updateDeductions(id, request, user));
    }

    /** The caller's approval queue: sales_manager -> SUBMITTED, ceo -> MANAGER_APPROVED SALE commissions, any payroll month. */
    @GetMapping("/{id}/invoice-file")
    @PreAuthorize("hasAnyRole('SALES_MANAGER','CEO','ACCOUNT')")
    public org.springframework.http.ResponseEntity<byte[]> invoiceFile(@PathVariable long id, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        CommissionService.InvoiceFileContent file = commissionService.invoiceFile(id, user);
        return org.springframework.http.ResponseEntity.ok()
            .contentType(MediaType.parseMediaType(file.mimeType()))
            .header(org.springframework.http.HttpHeaders.CONTENT_DISPOSITION,
                org.springframework.http.ContentDisposition.inline().filename(file.fileName(),
                    java.nio.charset.StandardCharsets.UTF_8).build().toString())
            .body(file.content());
    }

    @GetMapping("/pending-approval")
    @PreAuthorize("hasAnyRole('SALES_MANAGER','CEO')")
    public PendingCommissionsResponse pendingApproval(HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return new PendingCommissionsResponse(commissionService.listPendingApproval(user));
    }

    /** sales_manager re-weights a SUBMITTED commission's deal lines; see CommissionService#adjustItemWeights. */
    @PostMapping("/{id}/item-weights")
    @PreAuthorize("hasRole('SALES_MANAGER')")
    public PendingCommissionResponse adjustItemWeights(
        @PathVariable long id,
        @Valid @RequestBody ItemWeightMultiplierRequest request,
        HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        return new PendingCommissionResponse(commissionService.adjustItemWeights(id, request, user));
    }

    @PostMapping("/{id}/approve")
    @PreAuthorize("hasAnyRole('SALES_MANAGER','CEO')")
    public CommissionDetailResponse approve(@PathVariable long id, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return new CommissionDetailResponse(commissionService.approve(id, user));
    }

    @PostMapping("/{id}/reject")
    @PreAuthorize("hasAnyRole('SALES_MANAGER','CEO')")
    public CommissionDetailResponse reject(
        @PathVariable long id,
        @Valid @RequestBody(required = false) ReviewCommissionRequest request,
        HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        return new CommissionDetailResponse(commissionService.reject(id, request, user));
    }

    @PostMapping("/{id}/clawback")
    @PreAuthorize("hasAnyRole('SALES_MANAGER','CEO')")
    public CommissionDetailResponse clawback(
        @PathVariable long id,
        @Valid @RequestBody CreateClawbackRequest request,
        HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        return new CommissionDetailResponse(commissionService.createClawback(id, request, user));
    }

    /** Manual commission entries (feat/commission-manual-adjustments): sales_manager/CEO adds a hand-typed, signed
     * amount (kind ADJUSTMENT / MANAGER / STOCK_BONUS / INCENTIVE) directly to a rep's monthly commission -- no
     * invoice, no tier calc. See CommissionService#createManualCommission. */
    @PostMapping("/manual")
    @PreAuthorize("hasAnyRole('SALES_MANAGER','CEO')")
    public CommissionDetailResponse createManual(@Valid @RequestBody ManualCommissionRequest request, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return new CommissionDetailResponse(commissionService.createManualCommission(
            request.salesRepId(),
            request.kind(),
            request.amount(),
            request.reason(),
            request.payrollMonth(),
            user
        ));
    }

    /** the manual-commission rep picker's data source (id and display name only).
     * CommissionService#listManualCommissionRepOptions is the authoritative statement of that rule — read it
     * there, not here, so this comment cannot drift out of sync with the one that actually enforces it. */
    @GetMapping("/reps")
    @PreAuthorize("hasAnyRole('SALES_MANAGER','CEO')")
    public CommissionRepOptionsResponse reps(HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return new CommissionRepOptionsResponse(commissionService.listManualCommissionRepOptions(user));
    }

    @PostMapping("/simulator")
    @PreAuthorize("hasAnyRole('SALES','SALES_MANAGER','CEO')")
    public CommissionSimulationResponse simulator(
        @Valid @RequestBody CommissionSimulatorRequest request,
        HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        return new CommissionSimulationResponse(commissionService.simulate(request, user));
    }

    @GetMapping("/payroll-ready")
    @PreAuthorize("hasAnyRole('HR')")
    public PayrollSummaryResponse payrollReady(@RequestParam(required = false) String payrollMonth, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        return new PayrollSummaryResponse(commissionService.payrollReadySummary(parseMonth(payrollMonth), user));
    }

    /** A sales rep's own live monthly commission estimate — server-computed by CommissionService#monthlySummary
     * from the same tier/incentive config a real payroll run uses, replacing the frontend's former client-side
     * re-implementation of this math. Same role gate as #list (SALES, SALES_MANAGER, CEO). */
    @GetMapping("/monthly-summary")
    @PreAuthorize("hasAnyRole('SALES','SALES_MANAGER','CEO')")
    public CommissionMonthlySummaryResponse monthlySummary(
        @RequestParam(required = false) String payrollMonth,
        @RequestParam(required = false) Long salesRepId,
        HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        return new CommissionMonthlySummaryResponse(
            commissionService.monthlySummary(salesRepId, parseMonth(payrollMonth), user));
    }

    private LocalDate parseMonth(String value) {
        if (value == null || value.isBlank()) {
            return null;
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
