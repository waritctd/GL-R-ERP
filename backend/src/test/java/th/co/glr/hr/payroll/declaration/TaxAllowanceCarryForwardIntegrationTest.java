package th.co.glr.hr.payroll.declaration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import th.co.glr.hr.attachment.AttachmentRepository;
import th.co.glr.hr.attachment.FileStorageService;
import th.co.glr.hr.audit.AuditService;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.commission.CommissionAttachmentRepository;
import th.co.glr.hr.commission.CommissionCalculator;
import th.co.glr.hr.commission.CommissionRepository;
import th.co.glr.hr.commission.CommissionService;
import th.co.glr.hr.employee.EmployeeRepository;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.notification.SalesNotificationMailer;
import th.co.glr.hr.leave.LeaveRepository;
import th.co.glr.hr.notification.NotificationService;
import th.co.glr.hr.payroll.PayrollCalculator;
import th.co.glr.hr.payroll.PayrollRepository;
import th.co.glr.hr.payroll.PayrollService;
import th.co.glr.hr.payroll.PayslipRenderer;
import th.co.glr.hr.payroll.declaration.TaxAllowanceDeclarationDtos.TaxAllowanceDeclarationDto;
import th.co.glr.hr.payroll.declaration.TaxAllowanceDeclarationDtos.TaxAllowanceDeclarationSubmitRequest;
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;
import th.co.glr.hr.ticket.TicketRepository;

import th.co.glr.hr.config.AppProperties;
import th.co.glr.hr.notification.CeoApproverRepository;

import th.co.glr.hr.payroll.declaration.loryor01.LorYor01Renderer;

/** A ล.ย.01 does not expire at year end: it keeps applying, into later tax years, until a new one is filed
 * (owner ruling 2026-12-30). */
class TaxAllowanceCarryForwardIntegrationTest extends AbstractPostgresIntegrationTest {
    private TaxAllowanceDeclarationRepository declarationRepository;
    private TaxAllowanceDeclarationService service;
    private PayrollRepository payrollRepository;
    private PayrollService payrollService;

    private long hrEmployeeId;

    @BeforeEach
    void wireRealCollaborators() {
        declarationRepository = new TaxAllowanceDeclarationRepository(jdbc);
        payrollRepository = new PayrollRepository(jdbc);

        CommissionService commissionService = new CommissionService(
            new CommissionRepository(jdbc),
            mock(CommissionAttachmentRepository.class),
            new CommissionCalculator(),
            mock(FileStorageService.class),
            mock(AuditService.class),
            mock(NotificationService.class),
            mock(TicketRepository.class),
            mock(AttachmentRepository.class), new CeoApproverRepository(jdbc));
        payrollService = new PayrollService(
            payrollRepository,
            new PayrollCalculator(),
            commissionService,
            mock(AuditService.class),
            mock(PayslipRenderer.class),
            new LeaveRepository(jdbc),
            new th.co.glr.hr.payroll.export.KBankPctExporter(),
            new th.co.glr.hr.payroll.export.Pnd1Exporter(),
            new th.co.glr.hr.payroll.export.SsoExporter(),
            new th.co.glr.hr.payroll.export.PayrollDetailExporter(),
            new th.co.glr.hr.config.AppProperties(),
            new th.co.glr.hr.payroll.obligation.DeductionObligationService(
                new th.co.glr.hr.payroll.obligation.DeductionObligationRepository(jdbc),
                mock(th.co.glr.hr.employee.EmployeeRepository.class),
                mock(AuditService.class),
                new th.co.glr.hr.payroll.obligation.PayrollDeductionShortfallRepository(jdbc)));

        service = new TaxAllowanceDeclarationService(
            declarationRepository,
            payrollRepository,
            mock(EmployeeRepository.class),
            new TaxAllowanceCapCatalog(),
            mock(AuditService.class),
            mock(FileStorageService.class),
            payrollService,
            new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP),
            // Not under test here
            // (TaxAllowanceNotificationIntegrationTest covers the notification content).
            mock(NotificationService.class),
            new AppProperties(), new LorYor01Renderer());

        hrEmployeeId = seedEmployee("CF-HR", new BigDecimal("50000.00"));
    }

    @Test
    void a2026DeclarationStaysApprovedAndFeedsJanuary2027Payroll() {
        long employeeId = seedEmployee("CF-A", new BigDecimal("50000.00"));
        long declarationId = submitApprovedAndApplied(employeeId, 2026, new BigDecimal("60000"));
        // What the rows applied before the ruling look like in production: a year-end date on both tables.
        jdbc.update("UPDATE hr.tax_allowance_declaration SET expires_on = DATE '2026-12-31' WHERE declaration_id = :id",
            Map.of("id", declarationId));
        jdbc.update("UPDATE hr.employee_tax_allowance SET verification_deadline = DATE '2026-12-31' WHERE employee_id = :id",
            Map.of("id", employeeId));

        assertThat(spouseAllowanceIn(employeeId, LocalDate.of(2027, 1, 1))).isEqualByComparingTo("60000");
        assertThat(spouseAllowanceIn(employeeId, LocalDate.of(2028, 6, 1))).isEqualByComparingTo("60000");

        TaxAllowanceDeclarationDto declaration = declarationRepository.findById(declarationId).orElseThrow();
        assertThat(declaration.status()).isEqualTo(TaxAllowanceDeclarationStatus.APPROVED);
        assertThat(declaration.expiresOn()).as("the old year-end date is not reported as a deadline").isNull();
        assertThat(payrollRepository.findTaxAllowanceRows(2026))
            .filteredOn(row -> row.employeeId() == employeeId)
            .singleElement()
            .satisfies(row -> assertThat(row.verificationDeadline()).isNull());

        // HR's 2027 register lists the row payroll carries, under its real year.
        assertThat(payrollRepository.findTaxAllowanceRows(2027))
            .filteredOn(row -> row.employeeId() == employeeId)
            .singleElement()
            .satisfies(row -> assertThat(row.taxYear()).isEqualTo(2026));
        // And the employee's own 2027 page gets the declaration, so it does not ask them to file again.
        assertThat(service.getOwn(2027, employeeActor(employeeId)).items())
            .singleElement()
            .satisfies(item -> {
                assertThat(item.declarationId()).isEqualTo(declarationId);
                assertThat(item.taxYear()).isEqualTo(2026);
            });
    }

    @Test
    void aRowFiledForTheNewYearTakesOverFromItsEffectiveMonth() {
        long employeeId = seedEmployee("CF-B", new BigDecimal("50000.00"));
        submitApprovedAndApplied(employeeId, 2026, new BigDecimal("60000"));
        jdbc.update("""
            INSERT INTO hr.employee_tax_allowance (employee_id, tax_year, effective_month, spouse_allowance)
            VALUES (:id, 2027, 3, 30000)
            """, Map.of("id", employeeId));

        assertThat(spouseAllowanceIn(employeeId, LocalDate.of(2027, 1, 1))).isEqualByComparingTo("60000");
        assertThat(spouseAllowanceIn(employeeId, LocalDate.of(2027, 2, 1))).isEqualByComparingTo("60000");
        assertThat(spouseAllowanceIn(employeeId, LocalDate.of(2027, 3, 1))).isEqualByComparingTo("30000");
        // Re-running a 2026 month never picks up the later year's row.
        assertThat(spouseAllowanceIn(employeeId, LocalDate.of(2026, 1, 1))).isEqualByComparingTo("60000");
        assertThat(spouseAllowanceIn(employeeId, LocalDate.of(2026, 12, 1))).isEqualByComparingTo("60000");
        // The row starts in March, so the register still shows what January and February use.
        assertThat(payrollRepository.findTaxAllowanceRows(2027))
            .filteredOn(row -> row.employeeId() == employeeId)
            .extracting(row -> row.taxYear() + "-" + row.effectiveMonth())
            .containsExactly("2026-1", "2027-3");
    }

    @Test
    void anExpiredUnverifiedYearIsExcludedAndDoesNotBringBackAnOlderOne() {
        long employeeId = seedEmployee("CF-C", new BigDecimal("50000.00"));
        jdbc.update("""
            INSERT INTO hr.employee_tax_allowance
                (employee_id, tax_year, effective_month, spouse_allowance, verification_status)
            VALUES (:id, 2025, 1, 60000, 'VERIFIED'), (:id, 2026, 1, 30000, 'EXPIRED_UNVERIFIED')
            """, Map.of("id", employeeId));

        assertThat(payrollRepository.findTaxAllowancesByEmployee(LocalDate.of(2026, 6, 1))).doesNotContainKey(employeeId);
        assertThat(payrollRepository.findTaxAllowancesByEmployee(LocalDate.of(2027, 1, 1))).doesNotContainKey(employeeId);
    }

    // --- helpers ---------------------------------------------------------------------------------

    private long submitApprovedAndApplied(long employeeId, int taxYear, BigDecimal spouseAllowance) {
        TaxAllowanceDeclarationSubmitRequest request = new TaxAllowanceDeclarationSubmitRequest(
            taxYear, spouseAllowance,
            null, null, null, null,
            null, null, null,
            null, null, null, null,
            null, null, null, null,
            null, null, null,
            null,
            null,
            null,
            null);                   // lorYor01 — no ล.ย.01 form detail in this fixture
        TaxAllowanceDeclarationDto declaration = service.submitOwn(request, employeeActor(employeeId));
        // One call, not two: approval promotes to payroll in its own transaction since the whole-year ruling
        // (2026-08-31). The name keeps "AndApplied" because that is still exactly what this leaves behind -- an
        // APPROVED declaration with applied_at set.
        approveSigned(declaration.declarationId());
        return declaration.declarationId();
    }

    private BigDecimal spouseAllowanceIn(long employeeId, LocalDate payrollMonth) {
        return payrollRepository.findTaxAllowancesByEmployee(payrollMonth).get(employeeId).spouseAllowance();
    }

    private long seedEmployee(String code, BigDecimal salary) {
        return jdbc.queryForObject(
            "INSERT INTO hr.employee (employee_code, current_salary, is_active) VALUES (:code, :salary, TRUE) RETURNING employee_id",
            Map.of("code", code, "salary", salary), Long.class);
    }

    private UserPrincipal employeeActor(long employeeId) {
        return new UserPrincipal(employeeId, "e" + employeeId + "@glr.co.th", "employee", "employee",
            employeeId, true, LocalDate.now(), false, null, false);
    }

    private UserPrincipal hrActor() {
        return new UserPrincipal(hrEmployeeId, "hr@glr.co.th", "HR", "hr", hrEmployeeId, true, LocalDate.now(), false, null, false);
    }

    /** Approves the way HR now has to: the signed ล.ย.01 must be attached first (owner decision #3). The failure
     * cases below deliberately do NOT use this — they assert on the role and status checks, which both run before
     * the signed-form check and so are unaffected by it. */
    private void approveSigned(long declarationId) {
        TaxAllowanceTestSupport.attachSignedForm(jdbc, declarationId);
        service.approve(declarationId, null, hrActor());
    }
}
