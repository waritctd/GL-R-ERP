package th.co.glr.hr.commission;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import th.co.glr.hr.attachment.AttachmentRepository;
import th.co.glr.hr.attachment.FileStorageService;
import th.co.glr.hr.audit.AuditService;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.employee.EmployeeCodeGenerator;
import th.co.glr.hr.employee.EmployeeReferenceRepository;
import th.co.glr.hr.employee.EmployeeRepository;
import th.co.glr.hr.employee.UpsertEmployeeRequest;
import th.co.glr.hr.notification.CeoApproverRepository;
import th.co.glr.hr.notification.NotificationService;
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;
import th.co.glr.hr.ticket.TicketRepository;

/** Stage L (release runbook) — L1, top priority. Owner decision: gate it to match the frontend's
 * canListCommissionRecords exactly — NOT hr (payroll-ready feed) and NOT account (createFromDeal only). a
 * plain employee/warehouse/qc) could read every rep's commission amounts. */
class CommissionListScopeIntegrationTest extends AbstractPostgresIntegrationTest {
    private static final LocalDate PAYROLL_MONTH = LocalDate.of(2026, 6, 1);

    private CommissionRepository commissions;
    private CommissionService commissionService;
    private EmployeeRepository employees;

    private long repAId;
    private long repBId;
    private UserPrincipal repAActor;
    private UserPrincipal accountActor;
    private UserPrincipal hrActor;
    private UserPrincipal managerActor;
    private UserPrincipal importActor;
    private UserPrincipal employeeActor;
    private UserPrincipal warehouseActor;
    private UserPrincipal qcActor;

    @BeforeEach
    void wireRealCollaborators() {
        commissions = new CommissionRepository(jdbc);
        employees = new EmployeeRepository(jdbc, new EmployeeReferenceRepository(jdbc), new EmployeeCodeGenerator(jdbc));
        commissionService = new CommissionService(
            commissions,
            mock(CommissionAttachmentRepository.class),
            new CommissionCalculator(),
            mock(FileStorageService.class),
            mock(AuditService.class),
            mock(NotificationService.class),
            mock(TicketRepository.class),
            mock(AttachmentRepository.class), new CeoApproverRepository(jdbc));

        repAId = createEmployee("พนักงานขาย เอ", "commission-list-a@glr.co.th", "SA", "แผนกขาย");
        repBId = createEmployee("พนักงานขาย บี", "commission-list-b@glr.co.th", "SA", "แผนกขาย");
        long accountId = createEmployee("ฝ่ายบัญชี ลิสต์", "commission-list-account@glr.co.th", "ACCT", "ฝ่ายบัญชี");
        long managerId = createEmployee("ผู้จัดการขาย ลิสต์", "commission-list-manager@glr.co.th", "SA", "แผนกขาย");

        repAActor = principal(repAId, "sales");
        accountActor = principal(accountId, "account");
        hrActor = principal(999_888L, "hr");
        managerActor = principal(managerId, "sales_manager");
        // Denied viewer roles — rejected at the role gate before any DB lookup, so synthetic ids. hr reads commissions
        // via the payroll-ready feed (PAYROLL_ROLES), account only does createFromDeal — neither may call the list,
        // per canListCommissionRecords.
        importActor = principal(999_777L, "import");
        employeeActor = principal(999_666L, "employee");
        warehouseActor = principal(999_555L, "warehouse");
        qcActor = principal(999_444L, "qc");
    }

    // ── L1: sales_rep_id row-scope (the load-bearing wrong-way-round case) ──────────────────

    /** MUTATION-CHECK RECORD (actually run, not simulated): temporarily changed CommissionRepository#findRecords
     * from WHERE (:salesRepId::bigint IS NULL OR cr.sales_rep_id = :salesRepId) AND ... to WHERE (TRUE) AND ...
     * (neutralizing the only authz this class exists to prove) and ran this class. */
    @Test
    void listAsRepA_excludesRepBsRow() {
        long recordA = seedManualCommission(repAId, PAYROLL_MONTH);
        long recordB = seedManualCommission(repBId, PAYROLL_MONTH);

        List<Long> idsSeenByRepA = idsIn(commissionService.list(PAYROLL_MONTH, repAActor));

        assertThat(idsSeenByRepA).contains(recordA);
        assertThat(idsSeenByRepA).doesNotContain(recordB);
    }

    /** The role gate (LIST_VIEWER_ROLES = sales/sales_manager/ceo) added 2026-07-24. */
    @Test
    void listAsUnprivilegedRole_isForbidden() {
        seedManualCommission(repAId, PAYROLL_MONTH);
        List<UserPrincipal> denied =
            List.of(importActor, employeeActor, warehouseActor, qcActor, hrActor, accountActor);
        for (UserPrincipal actor : denied) {
            assertThatThrownBy(() -> commissionService.list(PAYROLL_MONTH, actor))
                .isInstanceOfSatisfying(ApiException.class,
                    e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        }
    }

    /** Owner ruling 2026-12-09: a sales person holding the sales-operations grant (Sales Support) gets 403 on every
     * rep-facing commission read; a plain rep and the sales manager (even with the grant) keep their access. */
    @Test
    void salesSupportHolderIsForbidden_plainRepAndManagerAreNot() {
        seedManualCommission(repAId, PAYROLL_MONTH);
        jdbc.getJdbcOperations().update(
            "INSERT INTO hr.employee_grant (employee_id, capability) SELECT employee_id, 'MANAGE_ALL_SALES_DOCUMENTS' FROM hr.employee WHERE employee_id = ? ON CONFLICT (employee_id, capability) WHERE revoked_at IS NULL DO NOTHING", repBId);
        UserPrincipal supportActor = principal(repBId, "sales");

        assertThatThrownBy(() -> commissionService.list(PAYROLL_MONTH, supportActor))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        assertThatThrownBy(() -> commissionService.monthlySummary(null, PAYROLL_MONTH, supportActor))
            .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.FORBIDDEN));
        assertThat(commissionService.list(PAYROLL_MONTH, repAActor)).isNotEmpty();
        assertThat(commissionService.list(PAYROLL_MONTH, managerActor)).isNotEmpty();
    }

    // ── helpers ───────────────────────────────────────────────────────────────────────────

    /** Seeds one real commission row via the real CommissionService#createManualCommission path (a sales_manager
     * actor, CommissionKind#ADJUSTMENT) — avoids building a full ticket/deal/invoice fixture chain this test
     * doesn't otherwise need; list() makes no distinction between SALE and manual-kind rows. */
    private long seedManualCommission(long salesRepId, LocalDate payrollMonth) {
        return commissionService.createManualCommission(
            salesRepId, CommissionKind.ADJUSTMENT, new BigDecimal("1000.00"),
            "commission-list-scope seed", payrollMonth, managerActor).id();
    }

    private static List<Long> idsIn(List<CommissionRecord> rows) {
        return rows.stream().map(CommissionRecord::id).toList();
    }

    private long createEmployee(String nameTh, String email, String divisionSourceCode, String divisionNameTh) {
        return employees.create(new UpsertEmployeeRequest(
            null, null, nameTh, null, null, null, null, null, null, null,
            email, null, divisionSourceCode, divisionNameTh, divisionNameTh,
            null, null, null, "ACT", new BigDecimal("30000"), null, null, null, null, null, null, null));
    }

    private static UserPrincipal principal(long employeeId, String role) {
        return new UserPrincipal(employeeId, role + "-" + employeeId + "@glr.co.th", role, role, employeeId, true,
            LocalDate.of(2020, 1, 1), false, null, false);
    }
}
