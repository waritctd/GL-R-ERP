import { useCallback, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { hasPermission } from '../../app/permissions.js';
import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { DataTable } from '../../components/common/DataTable.jsx';
import { FormField } from '../../components/common/FormField.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { FilterRow, PageStack } from '../../components/common/Layout.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { OverflowMenu } from '../../components/common/OverflowMenu.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { TaxAllowanceReviewPhone } from './TaxAllowanceReviewPhone.jsx';
import { WorklistFilters } from '../../components/common/WorklistFilters.jsx';
import { formatMoney, formatShortDate } from '../../utils/format.js';
import { TaxAllowanceBreakdown } from './TaxAllowanceBreakdown.jsx';
import { TaxAllowanceEvidenceCount } from './TaxAllowanceEvidenceCount.jsx';
import { TaxAllowanceForm } from './TaxAllowanceForm.jsx';
import { buildAllowanceSubmitBody, declaredAllowanceTotal, defaultAllowanceValues } from './taxAllowanceSchema.js';
import {
  hasAllowanceDisagreement, resolvePayrollAllowance, taxAllowanceStatusInfo, taxAllowanceStatusShortLabel,
} from './taxAllowanceStatus.js';
import { Button } from '../../components/common/Button.jsx';

const REGISTER_GRID = 'grid-cols-[2.875rem_minmax(0,1.4fr)_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1.1fr)_minmax(0,0.9fr)_minmax(0,0.7fr)] nav-drawer:min-w-[900px] reflow-cards';

// `NONE` is the one chip that is NOT a backend status — it is the synthesized "this employee has
// no declaration" row, which only exists when the employee list can be enumerated. It is filtered
// out for a viewer without that access (see `visibleStatusChips` below), because for them it can
// only ever match zero rows.
//
// Labels come from `taxAllowanceStatusShortLabel` (taxAllowanceStatus.js), the canonical map,
// rather than a literal here (a local copy drifts). `''` (ทั้งหมด) isn't a status, so it keeps its
// own literal, and `requiresEmployeeList` is a register-only display concern, not status vocabulary.
const STATUS_CHIPS = [
  { key: '', label: 'ทั้งหมด' },
  { key: 'NONE', label: taxAllowanceStatusShortLabel('NONE'), requiresEmployeeList: true },
  // "Register shows what payroll actually uses": the queue of employees whose
  // hr.employee_tax_allowance row is still reducing withholding but was never reviewed through a
  // declaration (taxAllowanceStatusInfo's GRANDFATHERED_APPLIED branch, taxAllowanceStatus.js). Same
  // requiresEmployeeList reasoning as NONE just above: this key can only land on a synthesized
  // no-declaration row.
  { key: 'GRANDFATHERED_APPLIED', label: taxAllowanceStatusShortLabel('GRANDFATHERED_APPLIED'), requiresEmployeeList: true },
  // The MIRROR queue of GRANDFATHERED_APPLIED above: employees whose old allowance row lapsed
  // (EXPIRED_UNVERIFIED, taxAllowanceStatusInfo's GRANDFATHERED_EXPIRED branch) and so silently
  // STOPPED reducing withholding; HR needs to find those at least as much. Same
  // requiresEmployeeList reasoning as the two chips above.
  { key: 'GRANDFATHERED_EXPIRED', label: taxAllowanceStatusShortLabel('GRANDFATHERED_EXPIRED'), requiresEmployeeList: true },
  { key: 'PENDING', label: taxAllowanceStatusShortLabel('PENDING') },
  { key: 'APPROVED_UNAPPLIED', label: taxAllowanceStatusShortLabel('APPROVED_UNAPPLIED') },
  { key: 'APPLIED', label: taxAllowanceStatusShortLabel('APPLIED') },
  { key: 'EXPIRED', label: taxAllowanceStatusShortLabel('EXPIRED') },
  { key: 'REJECTED', label: taxAllowanceStatusShortLabel('REJECTED') },
];

/**
 * Backlog drain, not part of the flow: อนุมัติ promotes to payroll in the same transaction (the
 * whole-year ruling), so the only rows that can still reach this dialog are ones approved BEFORE
 * it and never applied: the ยังไม่ใช้กับเงินเดือน queue. It asks for no งวดเดือน (the backend
 * endpoint takes no body); a ล.ย.01 covers its whole tax year.
 */
function ApplyDialog({ row, onClose, onConfirm, busy }) {
  if (!row) return null;
  return (
    <Modal
      title="ใช้กับเงินเดือน"
      onClose={busy ? undefined : onClose}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>ยกเลิก</Button>
          <Button onClick={onConfirm} disabled={busy}>
            {busy ? 'กำลังดำเนินการ…' : 'ยืนยัน'}
          </Button>
        </>
      )}
    >
      <p className="confirm-dialog-message text-text-secondary leading-normal">
        จะเริ่มลดภาษีของ <strong>{row.employeeName}</strong> ตลอดปีภาษี {row.declaration?.taxYear}
      </p>
    </Modal>
  );
}

function OnBehalfModal({ row, caps, onClose, onSubmit, submitting }) {
  if (!row) return null;
  const defaultValues = defaultAllowanceValues(row.declaration);
  return (
    <Modal title={`ยื่นแทนพนักงาน — ${row.employeeName}`} subtitle="HR เป็นผู้ยื่นแทน" onClose={onClose}>
      {/* sectioned=false: keeps this modal's ORIGINAL "every group expanded" layout. */}
      <TaxAllowanceForm
        caps={caps}
        defaultValues={defaultValues}
        submitting={submitting}
        submitLabel="บันทึกและอนุมัติ"
        formId="tax-allowance-on-behalf-form"
        onSubmit={(values) => onSubmit(row.employeeId, values)}
        sectioned={false}
      />
    </Modal>
  );
}

/**
 * HR/CEO register. `GET /declarations` INNER JOINs the declaration table
 * (TaxAllowanceDeclarationRepository#findRegister), so it never returns an employee with zero
 * declarations. "One row per active employee" (employees with no declaration must read as
 * ยังไม่ได้ยื่น, not be invisible) is therefore composed HERE, client-side, from two existing
 * reads: the full active-employee list plus the declarations register.
 *
 * That composition needs `canViewEmployees` (HR only, server-enforced: EmployeeController is
 * `requireAnyRole(user, "hr")`), which CEO does not have. CEO's `canViewTaxAllowanceRegister` still
 * lets this page load and its register read still works; CEO simply cannot enumerate every
 * employee, so CEO's table shows exactly the declarations that exist (no synthesized "ยังไม่ได้ยื่น"
 * rows) rather than silently 403ing. That degradation is <em>stated</em>: the subtitle, the chip
 * row (no "ยังไม่ได้ยื่น" chip, which could only match zero rows) and the empty state all key off
 * `canListEmployees`.
 *
 * <p><strong>"Register shows what payroll actually uses".</strong> A THIRD read joins in:
 * `GET /api/payroll/tax-allowances?year=` (hr.employee_tax_allowance,
 * `PayrollReconciliationDtos.EmployeeTaxAllowanceDto`), which is what `PayrollCalculator`
 * actually reads to compute withholding. It is a SEPARATE table from the declaration register,
 * joined into `rows` below by employeeId (`resolvePayrollAllowance`, taxAllowanceStatus.js), with
 * the same HR+CEO gate (`PayrollController#getTaxAllowances`: `hasAnyRole('HR','CEO')`), so no new
 * exposure. A no-declaration employee with a live payroll row is distinguishable from one with
 * genuinely nothing (`taxAllowanceStatusInfo`'s GRANDFATHERED_APPLIED/GRANDFATHERED_EXPIRED
 * branches); the two tables can also disagree for an employee who has BOTH, which the expanded row
 * (`TaxAllowanceBreakdown`) surfaces rather than the summary badge (no 9th column).
 */
export function TaxAllowanceReviewPage({ user, showToast }) {
  const isPhone = useIsMobile();
  const queryClient = useQueryClient();
  // `?q=` deep-links here from PayrollPage's per-employee drill-down; there is no employeeId filter
  // on GET /declarations to route-param instead, so this reuses the table's own search box.
  const [searchParams, setSearchParams] = useSearchParams();

  const canReview = hasPermission(user.role, 'canReviewTaxAllowances');
  const canListEmployees = hasPermission(user.role, 'canViewEmployees');

  // Year / status / search live in the URL rather than component state, so a filtered register is
  // shareable and survives a reload. The drill-down link (TaxAllowanceDrilldown.jsx) carries `?q=`
  // and `?year=`.
  const currentYear = new Date().getFullYear();
  const yearOptions = useMemo(
    () => [currentYear + 1, currentYear, currentYear - 1, currentYear - 2],
    [currentYear],
  );
  const requestedYear = Number(searchParams.get('year'));
  // An out-of-range or garbage `?year=` falls back to the current year instead of leaving the <select> on a
  // blank option that matches nothing in the list.
  const taxYear = yearOptions.includes(requestedYear) ? requestedYear : currentYear;
  const search = searchParams.get('q') || '';

  const visibleStatusChips = useMemo(
    () => STATUS_CHIPS.filter((chip) => canListEmployees || !chip.requiresEmployeeList),
    [canListEmployees],
  );
  const requestedStatus = searchParams.get('status') || '';
  // A `?status=NONE` deep-link handed to a viewer whose chip row does not offer NONE would otherwise pin them to
  // a permanently empty table with no visible chip to clear.
  const statusFilter = visibleStatusChips.some((chip) => chip.key === requestedStatus)
    ? requestedStatus
    : '';

  const updateParams = useCallback((patch) => {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      Object.entries(patch).forEach(([key, value]) => {
        if (value === '' || value == null) next.delete(key);
        else next.set(key, String(value));
      });
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  const [rejectTarget, setRejectTarget] = useState(null);
  const [approveTarget, setApproveTarget] = useState(null);
  const [applyTarget, setApplyTarget] = useState(null);
  const [reverifyTarget, setReverifyTarget] = useState(null);
  const [onBehalfTarget, setOnBehalfTarget] = useState(null);
  // Same expand-toggle idiom as CommissionPage.jsx's calc breakdown: one row expanded at a time,
  // via an explicit per-row control — DataTable's `renderExpanded` shows whatever a caller returns
  // unconditionally, so omitting this state would permanently expand every row instead of making
  // the breakdown opt-in.
  const [expandedEmployeeId, setExpandedEmployeeId] = useState(null);

  const capsQuery = useQuery({
    queryKey: queryKeys.taxAllowanceCaps(taxYear),
    queryFn: () => api.payroll.getTaxAllowanceCaps(taxYear).then((response) => response.caps || []),
  });
  const caps = capsQuery.data ?? [];

  const declarationsQuery = useQuery({
    queryKey: queryKeys.taxAllowanceDeclarationsRegister({ year: taxYear }),
    queryFn: () => api.payroll.getTaxAllowanceDeclarations({ year: taxYear }).then((response) => response.items || []),
  });
  // "Register shows what payroll actually uses": see this component's header comment.
  // hr.employee_tax_allowance, NOT hr.tax_allowance_declaration; joined into `rows` below.
  const payrollAllowancesQuery = useQuery({
    queryKey: queryKeys.taxAllowances(taxYear),
    queryFn: () => api.payroll.getTaxAllowances(taxYear).then((response) => response.items || []),
  });
  // Same queryKey/queryFn shape as useHrData's own employees query (no params) — deliberately, so this shares
  // one cache entry with it instead of colliding under the same key with a differently-filtered result. Filtered
  // to active employees locally instead.
  const employeesQuery = useQuery({
    queryKey: queryKeys.employees(),
    queryFn: () => api.employees.list().then((response) => response.employees || []),
    enabled: canListEmployees,
  });
  const activeEmployees = useMemo(
    () => (employeesQuery.data ?? []).filter((employee) => employee.active !== false),
    [employeesQuery.data],
  );

  const rows = useMemo(() => {
    const declarations = declarationsQuery.data ?? [];
    const payrollAllowances = payrollAllowancesQuery.data ?? [];
    // Prefer a non-terminal (not WITHDRAWN/SUPERSEDED) row over a terminal one when both exist for the same
    // employee — same "current declaration" rule as taxAllowanceStatus.selectCurrentDeclaration.
    const currentByEmployee = new Map();
    for (const item of declarations) {
      if (['WITHDRAWN', 'SUPERSEDED'].includes(item.status)) continue;
      const existing = currentByEmployee.get(item.employeeId);
      if (!existing || String(item.submittedAt || '').localeCompare(String(existing.submittedAt || '')) > 0) {
        currentByEmployee.set(item.employeeId, item);
      }
    }

    // Joins the SECOND source in (see this component's header comment). `payrollResolution` stays
    // authoritative only when `declaration` is null (taxAllowanceStatusInfo);
    // `hasDisagreement`/`payrollAllowance` feed the expanded row (TaxAllowanceBreakdown) regardless
    // of whether a declaration exists, since the two can disagree even when both are present.
    function buildRow(employeeId, employeeCode, employeeName, declaration) {
      const payrollResolution = resolvePayrollAllowance(payrollAllowances, employeeId, taxYear);
      const resolved = payrollResolution?.applying ?? payrollResolution?.expired ?? null;
      const payrollAllowance = resolved && { ...resolved, carriedFromYear: payrollResolution.carriedFromYear };
      // Sourced from the ONE shared predicate (taxAllowanceStatus.js) that TaxAllowanceBreakdown's
      // own expanded-row flag also reads, rather than an inline copy that can drift from it (see
      // that function's doc comment: an EXPIRED_UNVERIFIED `payrollAllowance` is excluded).
      const hasDisagreement = hasAllowanceDisagreement(declaration, payrollAllowance);
      return {
        employeeId,
        employeeCode,
        employeeName,
        declaration,
        payrollAllowance,
        hasDisagreement,
        statusInfo: taxAllowanceStatusInfo(declaration, payrollResolution),
      };
    }

    if (canListEmployees && employeesQuery.data) {
      return activeEmployees.map((employee) => buildRow(
        employee.id, employee.code, employee.nameTh, currentByEmployee.get(employee.id) ?? null,
      ));
    }
    // CEO fallback (no employee-list access): one row per employee that HAS a declaration.
    return [...currentByEmployee.entries()].map(([employeeId, declaration]) => buildRow(
      employeeId, declaration.employeeCode, declaration.employeeName, declaration,
    ));
  }, [declarationsQuery.data, payrollAllowancesQuery.data, employeesQuery.data, activeEmployees, canListEmployees, taxYear]);

  const filteredRows = useMemo(
    () => (statusFilter ? rows.filter((row) => row.statusInfo.key === statusFilter) : rows),
    [rows, statusFilter],
  );

  function invalidate() {
    queryClient.invalidateQueries({ queryKey: queryKeys.taxAllowanceDeclarationsRegister({ year: taxYear }) });
    // Approving/applying/reverifying a declaration can write hr.employee_tax_allowance
    // (TaxAllowanceDeclarationService#apply/#reverify; see taxAllowanceStatus.js), which is what
    // `payrollAllowancesQuery` above reads. Without this, the expanded row's payroll-side panel
    // (TaxAllowanceBreakdown) and the summary badge/disagreement flag would show pre-action data
    // until a manual reload. Bare-prefix form (not `queryKeys.taxAllowances(taxYear)`), the same
    // idiom `['tickets']`/`['payroll']`/`['pricingRequests']` use elsewhere for "invalidate the
    // whole namespace".
    queryClient.invalidateQueries({ queryKey: ['taxAllowances'] });
  }

  const approveMutation = useMutation({
    mutationFn: ({ id, reviewerNote }) => api.payroll.approveTaxAllowanceDeclaration(id, reviewerNote),
    onSuccess: () => { invalidate(); showToast?.('success', 'อนุมัติแบบแจ้งแล้ว มีผลกับเงินเดือนทั้งปีภาษีนี้'); setApproveTarget(null); },
    onError: (error) => showToast?.('error', error.message || 'อนุมัติไม่สำเร็จ'),
  });
  const rejectMutation = useMutation({
    mutationFn: ({ id, reviewerNote }) => api.payroll.rejectTaxAllowanceDeclaration(id, reviewerNote),
    onSuccess: () => { invalidate(); showToast?.('success', 'ปฏิเสธแบบแจ้งแล้ว'); setRejectTarget(null); },
    onError: (error) => showToast?.('error', error.message || 'ปฏิเสธไม่สำเร็จ'),
  });
  const applyMutation = useMutation({
    mutationFn: ({ id }) => api.payroll.applyTaxAllowanceDeclaration(id),
    onSuccess: () => { invalidate(); showToast?.('success', 'นำแบบแจ้งไปใช้กับเงินเดือนแล้ว'); setApplyTarget(null); },
    onError: (error) => showToast?.('error', error.message || 'ดำเนินการไม่สำเร็จ'),
  });
  const reverifyMutation = useMutation({
    mutationFn: (id) => api.payroll.reverifyTaxAllowanceDeclaration(id),
    onSuccess: () => { invalidate(); showToast?.('success', 'ยืนยันแบบแจ้งใหม่แล้ว'); setReverifyTarget(null); },
    onError: (error) => showToast?.('error', error.message || 'ยืนยันใหม่ไม่สำเร็จ'),
  });
  const onBehalfMutation = useMutation({
    mutationFn: ({ employeeId, values }) => api.payroll.createTaxAllowanceDeclarationOnBehalf({
      ...buildAllowanceSubmitBody(values, { taxYear }),
      employeeId,
    }),
    onSuccess: () => { invalidate(); showToast?.('success', 'สร้างและอนุมัติแบบแจ้งแทนพนักงานแล้ว'); setOnBehalfTarget(null); },
    onError: (error) => showToast?.('error', error.message || 'ยื่นแทนพนักงานไม่สำเร็จ'),
  });

  /** The decisions HR can take on one row, shared by the table menu and the phone list. */
  function rowActionItems(row) {
        const status = row.statusInfo.key;
        const items = [];
        if (status === 'PENDING') {
          items.push({ key: 'approve', label: 'อนุมัติ', icon: 'check', onSelect: () => setApproveTarget(row) });
          items.push({ key: 'reject', label: 'ปฏิเสธ', icon: 'close', tone: 'danger', onSelect: () => setRejectTarget(row) });
        }
        if (status === 'APPROVED_UNAPPLIED') {
          items.push({ key: 'apply', label: 'ใช้กับเงินเดือน', icon: 'badgeDollar', onSelect: () => setApplyTarget(row) });
        }
        if (status === 'EXPIRED') {
          items.push({ key: 'reverify', label: 'ยืนยันใหม่', icon: 'refresh', onSelect: () => setReverifyTarget(row) });
        }
        // "ยื่นแทนพนักงาน" is a CREATE verb (a new, HR-authored, auto-approved declaration), not a
        // review verb, so it is offered only for statuses where creating a fresh one makes sense
        // (OverflowMenu has no separator/group concept to set it apart):
        //  - NONE: the only path in for staff who never log in (decision #9) — always offered.
        //  - REJECTED / EXPIRED: that submission is already settled (a final HR decision) or lapsed
        //    (inert) — refiling starts fresh, it does not discard anything live. Always offered.
        //  - APPROVED_UNAPPLIED: HR's own prior approval, not an unreviewed employee claim, and the
        //    only way to correct it before it reaches payroll (there is no "unapprove"). The modal
        //    pre-fills the existing values, so nothing is silently blind-overwritten. Kept.
        //  - PENDING: dropped. The backend (TaxAllowanceDeclarationService#createOnBehalf) clears
        //    the way by unconditionally WITHDRAWING any pending row first — so next to อนุมัติ/
        //    ปฏิเสธ, the two actions that actually decide THIS submission, "ยื่นแทนพนักงาน" would
        //    silently discard an employee's own live, awaiting-review submission with no recorded
        //    reason. HR wanting to override a pending submission should reject it (which requires a
        //    reason) and refile from REJECTED, not skip past review.
        //  - APPLIED: dropped — the declaration is already in effect, so filing a new one is not a
        //    next step at all (the clear case: this status now shows no menu, nothing to do here).
        if (status !== 'PENDING' && status !== 'APPLIED') {
          items.push({ key: 'onBehalf', label: 'ยื่นแทนพนักงาน', icon: 'userPlus', onSelect: () => setOnBehalfTarget(row) });
        }
    return items;
  }

  const columns = [
    {
      key: 'expand',
      header: '',
      render: (row) => (
        <Button
          variant="icon"
          aria-expanded={expandedEmployeeId === row.employeeId}
          title="ดูรายละเอียดค่าลดหย่อนเทียบเพดาน"
          aria-label={`ดูรายละเอียดค่าลดหย่อนของ ${row.employeeName} เทียบเพดาน`}
          onClick={() => setExpandedEmployeeId((current) => (current === row.employeeId ? null : row.employeeId))}
        >
          <Icon name={expandedEmployeeId === row.employeeId ? 'chevronUp' : 'chevronDown'} size={14} />
        </Button>
      ),
    },
    {
      key: 'employee',
      header: 'พนักงาน',
      sortable: true,
      searchAccessor: (row) => `${row.employeeName} ${row.employeeCode}`,
      render: (row) => (
        <span>
          <strong className="block">{row.employeeName}</strong>
          <small className="text-text-muted">{row.employeeCode}</small>
        </span>
      ),
    },
    {
      key: 'status',
      header: 'สถานะ',
      // The disagreement flag rides in THIS column so the summary row still answers "is there a problem here" even
      // when a declaration exists and keeps its own ordinary badge; "what exactly" is the expanded row's job, not
      // this cell's.
      render: (row) => (
        <span className="inline-flex flex-wrap items-center gap-1.5 [&>.status-badge]:max-w-full [&>.status-badge]:whitespace-normal">
          <StatusBadge tone={row.statusInfo.tone}>{row.statusInfo.label}</StatusBadge>
          {row.hasDisagreement ? (
            <span
              className="inline-flex items-center gap-1 text-2xs font-bold text-warning-dark"
              // "ระบบเงินเดือนใช้จริง" (what payroll actually uses) would overclaim: the figure this
              // compares against is the RAW stored hr.employee_tax_allowance total, before
              // PayrollCalculator's caps, not the post-clamp applied amount (see
              // TaxAllowanceBreakdown.jsx's comment on `payrollTotal`). "บันทึกในระบบเงินเดือน"
              // (recorded in the payroll system) makes the same "these two disagree" point honestly.
              title="ยอดที่ประกาศไว้ในแบบ ล.ย.01 กับยอดที่บันทึกในระบบเงินเดือนไม่ตรงกัน — ดูรายละเอียดในแถวขยาย"
            >
              <Icon name="triangleAlert" size={12} />
              ยอดไม่ตรงกัน
            </span>
          ) : null}
        </span>
      ),
    },
    {
      key: 'declared',
      header: 'ค่าลดหย่อนที่ประกาศ',
      align: 'right',
      sortAccessor: (row) => declaredAllowanceTotal(row.declaration),
      sortable: true,
      render: (row) => <span className="font-mono">{row.declaration ? formatMoney(declaredAllowanceTotal(row.declaration)) : '-'}</span>,
    },
    {
      key: 'evidence',
      header: 'หลักฐาน (n)',
      // requireOwnerOrHr (TaxAllowanceDeclarationService) never grants CEO evidence access — a personal
      // medical/insurance/family document, distinct from the declaration's AMOUNTS CEO can see via this same
      // register.
      render: (row) => (canReview
        ? <TaxAllowanceEvidenceCount declarationId={row.declaration?.declarationId ?? null} />
        : <span className="text-text-muted" title="เฉพาะฝ่ายบุคคลดูหลักฐานได้">-</span>),
    },
    {
      key: 'applied',
      header: 'ใช้กับเงินเดือน',
      // Post-ruling rows all read 1 = the whole tax year. A pre-ruling row keeps naming its month, because it
      // genuinely only applies from that month on (see TaxAllowanceBreakdown's twin).
      render: (row) => (row.declaration?.appliedAt
        ? <span>{Number(row.declaration.appliedEffectiveMonth) === 1
          ? 'ทั้งปีภาษี'
          : `ตั้งแต่เดือน ${row.declaration.appliedEffectiveMonth}`}</span>
        : <span className="text-text-muted">-</span>),
    },
    {
      key: 'expires',
      header: 'หมดอายุ',
      render: (row) => (row.declaration?.expiresOn ? <span>{formatShortDate(row.declaration.expiresOn)}</span> : <span className="text-text-muted">-</span>),
    },
    {
      key: 'actions',
      header: 'การดำเนินการ',
      render: (row) => (canReview ? <OverflowMenu items={rowActionItems(row)} label={`การดำเนินการสำหรับ ${row.employeeName}`} /> : null),
    },
  ];

  const dialogs = (
    <>
      <ConfirmDialog
        open={!!approveTarget}
        title="อนุมัติแบบแจ้ง"
        message={approveTarget
          ? `อนุมัติแบบแจ้งของ ${approveTarget.employeeName} ยอดค่าลดหย่อนที่ประกาศ ${formatMoney(declaredAllowanceTotal(approveTarget.declaration))}`
            + ` — จะมีผลกับการหักภาษี ณ ที่จ่ายตลอดปีภาษี ${approveTarget.declaration?.taxYear} ทันที`
          : ''}
        busy={approveMutation.isPending}
        onConfirm={() => approveMutation.mutate({ id: approveTarget.declaration.declarationId })}
        onCancel={() => setApproveTarget(null)}
      />
      <ConfirmDialog
        open={!!rejectTarget}
        title="ปฏิเสธแบบแจ้ง"
        message={rejectTarget ? `ปฏิเสธแบบแจ้งของ ${rejectTarget.employeeName}` : ''}
        tone="danger"
        confirmLabel="ปฏิเสธ"
        requireReason
        reasonLabel="เหตุผลที่ปฏิเสธ"
        busy={rejectMutation.isPending}
        onConfirm={(reason) => rejectMutation.mutate({ id: rejectTarget.declaration.declarationId, reviewerNote: reason })}
        onCancel={() => setRejectTarget(null)}
      />
      <ConfirmDialog
        open={!!reverifyTarget}
        title="ยืนยันแบบแจ้งใหม่"
        message={reverifyTarget ? `ยืนยันแบบแจ้งของ ${reverifyTarget.employeeName} ใหม่ ให้กลับมาใช้กับเงินเดือน` : ''}
        busy={reverifyMutation.isPending}
        onConfirm={() => reverifyMutation.mutate(reverifyTarget.declaration.declarationId)}
        onCancel={() => setReverifyTarget(null)}
      />
      {applyTarget ? (
        <ApplyDialog
          row={applyTarget}
          busy={applyMutation.isPending}
          onClose={() => setApplyTarget(null)}
          onConfirm={() => applyMutation.mutate({ id: applyTarget.declaration.declarationId })}
        />
      ) : null}
      {onBehalfTarget ? (
        <OnBehalfModal
          row={onBehalfTarget}
          caps={caps}
          submitting={onBehalfMutation.isPending}
          onClose={() => setOnBehalfTarget(null)}
          onSubmit={(employeeId, values) => onBehalfMutation.mutate({ employeeId, values })}
        />
      ) : null}
    </>
  );

  if (isPhone) {
    return (
      <>
        <TaxAllowanceReviewPhone
          rows={filteredRows}
          allCount={rows.length}
          chips={visibleStatusChips}
          statusFilter={statusFilter}
          onStatus={(key) => updateParams({ status: key })}
          pendingCount={rows.filter((row) => row.statusInfo.key === 'PENDING').length}
          taxYear={taxYear}
          yearOptions={yearOptions}
          onYear={(year) => updateParams({ year })}
          search={search}
          onSearch={(value) => updateParams({ q: value })}
          loading={declarationsQuery.isLoading || payrollAllowancesQuery.isLoading || (canListEmployees && employeesQuery.isLoading)}
          canReview={canReview}
          actionsFor={rowActionItems}
          expandedEmployeeId={expandedEmployeeId}
          onToggle={(id) => setExpandedEmployeeId((current) => (current === id ? null : id))}
          breakdown={(row) => <TaxAllowanceBreakdown declaration={row.declaration} caps={caps} payrollAllowance={row.payrollAllowance} />}
        />
        {dialogs}
      </>
    );
  }

  return (
    <PageStack>
      <PageHeader
        // Matches the sidebar's own pattern (AppShell.jsx: ค่าลดหย่อนภาษี / ตรวจสอบค่าลดหย่อนภาษี) and
        // the employee page's noun order (TaxAllowancePage.jsx: "ค่าลดหย่อนภาษี (แบบ ล.ย.01)"): both
        // pages are titles for the same object, ล.ย.01.
        title="ตรวจสอบค่าลดหย่อนภาษี (แบบ ล.ย.01)"
        // The two audiences are looking at genuinely different tables, so they are told so. HR sees one row per active
        // employee (non-filers included, synthesized below); a viewer without employee-list access sees only
        // declarations that exist.
        subtitle={canListEmployees
          ? 'ใครมีค่าลดหย่อนอะไรบ้าง — ต่อการยื่นแบบ ล.ย.01 ของพนักงานทุกคน'
          // Appended, not edited in place: the original sentence stays byte-identical (existing
          // tests match it verbatim) and the new sentence states that the SAME "no employee list"
          // limitation also hides a no-declaration employee with a live payroll allowance
          // (GRANDFATHERED_APPLIED/GRANDFATHERED_EXPIRED; see this component's header comment).
          : 'เฉพาะแบบแจ้ง ล.ย.01 ที่ยื่นเข้ามาแล้ว — พนักงานที่ยังไม่ได้ยื่นจะไม่ปรากฏในตารางนี้ '
            + 'พนักงานที่มีค่าลดหย่อนเดิมจากก่อนระบบนี้แต่ไม่เคยยื่นแบบแจ้งก็จะไม่ปรากฏเช่นกัน'}
      />

      <FilterRow>
        <FormField label="ปีภาษี" htmlFor="tax-allowance-year">
          <select
            id="tax-allowance-year"
            value={taxYear}
            onChange={(event) => updateParams({ year: Number(event.target.value) })}
          >
            {yearOptions.map((year) => (
              <option key={year} value={year}>{year + 543}</option>
            ))}
          </select>
        </FormField>
        {/* `min-w-0 flex-1` so the chip row keeps its own horizontal scroller (WorklistFilters handles overflow + 44px
         * touch targets internally) instead of forcing the whole filter row wide at 360px. */}
        <div className="min-w-0 flex-1">
          <WorklistFilters
            items={visibleStatusChips}
            activeKey={statusFilter}
            onSelect={(key) => updateParams({ status: key })}
            ariaLabel="กรองตามสถานะ"
          />
        </div>
      </FilterRow>

      <DataTable
        columns={columns}
        rows={filteredRows}
        getRowKey={(row) => row.employeeId}
        gridClassName={REGISTER_GRID}
        searchable
        searchPlaceholder="ค้นหาพนักงาน…"
        searchValue={search}
        // Merges into the existing params instead of replacing them, so typing in the search box does
        // not wipe the year/status the viewer chose.
        onSearchChange={(value) => updateParams({ q: value })}
        loading={declarationsQuery.isLoading || payrollAllowancesQuery.isLoading || (canListEmployees && employeesQuery.isLoading)}
        error={declarationsQuery.error || payrollAllowancesQuery.error}
        onRetry={() => { declarationsQuery.refetch(); payrollAllowancesQuery.refetch(); }}
        // `rows` (pre-status-filter) vs `filteredRows` (what DataTable got) restores DataTable's
        // "(กรองจาก N)" screen-reader clause for the zero-row case, like TicketListPage's
        // `unfilteredTotal={allDeals.length}`. It does NOT change the visible empty-state text below:
        // DataTable's EmptyState `title` never reads `unfilteredTotal` (the visible `<strong>`
        // renders `emptyState.title` verbatim, aria-hidden; only the sr-only live region gets the
        // clause). The conditional title/description below fixes what a SIGHTED viewer sees, the
        // same split TicketListPage.jsx uses: the two props are a pair, not alternatives.
        unfilteredTotal={rows.length}
        emptyState={statusFilter && rows.length > 0
          ? {
            // Reachable from any chip whose bucket is empty for this tax year (e.g. REJECTED with
            // no rejections), distinct from "no employee data at all".
            icon: 'clipboard',
            title: 'ไม่พบพนักงานที่ตรงกับตัวกรองนี้',
            description: `ลองเลือก "ทั้งหมด" เพื่อดูพนักงานทั้งหมด ${rows.length} คน`,
          }
          : {
            icon: 'clipboard',
            title: canListEmployees ? 'ไม่มีข้อมูลพนักงานในปีนี้' : 'ยังไม่มีแบบแจ้ง ล.ย.01 ในปีนี้',
          }}
        renderExpanded={(row) => (row.employeeId === expandedEmployeeId
          ? <TaxAllowanceBreakdown declaration={row.declaration} caps={caps} payrollAllowance={row.payrollAllowance} />
          : null)}
      />

      {dialogs}
    </PageStack>
  );
}
