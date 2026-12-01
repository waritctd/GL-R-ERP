import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { DeskHead, DeskPanel, DeskTag, deskBody, deskCols, deskPage, deskStack, deskTable } from '../../components/common/desk.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { cn } from '../../utils/cn.js';
import { addDaysIso, bangkokTodayIso, formatBangkokTime, formatThaiDate } from '../../utils/format.js';
import { formatDays, formatDaysOrDash } from '../leave/leaveFormatting.js';
import { canSubmitOwnLeave } from '../leave/leaveSurfaceTabs.js';

// The employee home at >=1041px (board DK01). The phone layout stays in EmployeeSelfService/EmployeeDashboard.

export const DESK_BUTTON = 'inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-[7px] whitespace-nowrap rounded-md border-[1.5px] border-solid border-border-input bg-surface px-[13px] font-[inherit] text-sm font-bold text-icon-muted no-underline disabled:cursor-default disabled:opacity-60';
const DESK_BUTTON_PRIMARY = '!border-primary !bg-primary !text-surface';
const LINK = 'font-bold text-link no-underline';

export const PENDING_STATUSES = new Set(['SUBMITTED', 'MANAGER_APPROVED', 'pending', 'PENDING']);
// Withdrawn or stopped before anyone decided: a chain would claim a progress that never happened.
export const NO_CHAIN = new Set(['CANCELLED', 'AUTO_REJECTED', 'EXPIRED']);
const TAG_TONES = { warning: 'warn', info: 'now', success: 'ok', danger: 'bad' };
const REQUEST_PAGES = { leave: '/leave', ot: '/employee-requests?tab=ot', profile: '/profile', taxAllowance: '/tax-allowance' };

// ponytail: copy of the PROMPTS in taxAllowance/TaxAllowanceActionRow.jsx (the phone row). Export it from there
// and import it here when that folder is next open.
export const TAX_TASKS = {
  NONE: ['ยังไม่ได้ยื่นแบบแจ้ง ล.ย.01', 'ยื่นค่าลดหย่อนเพื่อให้หักภาษีเงินเดือนได้ถูกต้อง', 'ยื่นแบบแจ้ง ล.ย.01'],
  REJECTED: ['แบบแจ้ง ล.ย.01 ถูกปฏิเสธ', 'แก้ไขตามเหตุผลที่ HR แจ้ง แล้วยื่นฉบับใหม่', 'ยื่นฉบับใหม่'],
  EXPIRED: ['แบบแจ้ง ล.ย.01 หมดอายุแล้ว', 'ยืนยันใหม่เพื่อให้ยังได้รับสิทธิลดหย่อนในปีภาษีนี้', 'ยื่นฉบับใหม่'],
};

const WEEKDAYS = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
export const WEEKDAYS_SHORT = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
export const weekdayIndex = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();
// A bare date is read as local midnight, not UTC midnight.
export const thaiDate = (value) => formatThaiDate(value && value.length === 10 ? `${value}T00:00:00` : value);

/** Approval steps as [{ label, now }]: `now` marks who the request is waiting on. Never invents an approver. */
export function chainSteps({ type, status, request, chain }) {
  let steps = chain;
  if (type === 'leave') {
    // Leave has one stage: the direct manager, or HR when there is none (LeaveRepository#resolvePendingApproverRole).
    const waitingOn = { manager: 'ผู้จัดการ', hr: 'HR' }[request.pendingApproverRole];
    steps = [chain[0], { ...chain[1], label: waitingOn ?? 'ผู้อนุมัติ', done: status !== 'SUBMITTED' }];
  } else if (type === 'ot') {
    // Some requests go straight to the CEO.
    const direct = (status === 'SUBMITTED' && request.pendingApproverRole === 'ceo')
      || (status === 'APPROVED' && !request.managerApprovedAt && !request.managerApprovedByName);
    if (direct) steps = [chain[0], chain[2]];
  }
  const current = PENDING_STATUSES.has(status) ? steps.findIndex((step) => !step.done) : -1;
  return steps.map((step, index) => ({
    label: step.done && step.name ? `${step.label} · ${step.name}` : step.label,
    now: index === current,
  }));
}

function Chain({ row }) {
  if (NO_CHAIN.has(row.status)) return '-';
  return chainSteps(row).map((step, index) => (
    <span key={step.label}>
      {index > 0 ? ' › ' : null}
      {step.now ? <b>{step.label}</b> : step.label}
    </span>
  ));
}

function Stat({ label, value, children }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 border-0 border-l border-solid border-border-subtle px-5 py-3.5 first:border-l-0">
      <small className="text-xs leading-[1.45] text-text-muted">{label}</small>
      <b className="text-xl leading-[1.2] tabular-nums">{value}</b>
      <span className="text-xs leading-[1.45] tabular-nums text-text-muted">{children}</span>
    </div>
  );
}

export function EmployeeDeskHome({ title, rows, requestsLoaded, today, employeeId, user, taxAllowanceSummary, extraActions, extraRail }) {
  const todayIso = bangkokTodayIso();
  const year = Number(todayIso.slice(0, 4));
  const balances = useQuery({
    queryKey: queryKeys.leaveBalances(employeeId, year),
    queryFn: () => api.leave.balances({ employeeId, year }).then((response) => response.balances || []),
    enabled: !!employeeId,
  });
  const to = addDaysIso(todayIso, 90);
  const calendar = useQuery({
    queryKey: queryKeys.leaveCalendarContext(todayIso, to),
    queryFn: () => api.leave.calendarContext({ from: todayIso, to }).then((response) => response.calendarContext),
  });

  // The leave/OT lists also return direct reports (and everything, for HR/CEO): this page is the caller's own.
  const own = rows.filter((row) => row.request.employeeId == null || !['leave', 'ot'].includes(row.type)
    || Number(row.request.employeeId) === Number(employeeId));
  const listed = own.slice(0, 8);
  const pending = own.filter((row) => PENDING_STATUSES.has(row.status));
  const pendingByKind = Object.entries(pending.reduce((counts, row) => ({ ...counts, [row.kind]: (counts[row.kind] ?? 0) + 1 }), {}))
    .map(([kind, count]) => `${kind} ${count}`)
    .join(' · ');

  const remaining = (code) => balances.data?.find((balance) => balance.leaveTypeCode === code)?.remainingDays;
  const vacation = remaining('VACATION');
  const personal = remaining('PERSONAL');
  const vacationText = formatDaysOrDash(vacation);
  const wholeDays = /^(\S+)\u00a0วัน$/.exec(vacationText)?.[1];

  const holidays = [...(calendar.data?.holidays ?? [])].sort((a, b) => a.holidayDate.localeCompare(b.holidayDate)).slice(0, 4);
  const next = holidays[0];
  const nextText = next?.nameTh ?? (calendar.data ? 'ไม่มีวันหยุดใน 90 วันข้างหน้า' : '');

  const statusKey = taxAllowanceSummary?.statusInfo?.key;
  const task = TAX_TASKS[statusKey];
  const taskNote = (statusKey === 'REJECTED' && taxAllowanceSummary.statusInfo.note) || task?.[1];

  const checkedIn = Boolean(today?.check_in);

  return (
    <div className={deskPage}>
      <DeskHead
        title={title}
        sub={(
          <>
            {WEEKDAYS[weekdayIndex(todayIso)]} {thaiDate(todayIso)}
            {' · '}คำขอรออนุมัติ <b className="tabular-nums text-text">{requestsLoaded ? pending.length : '-'}</b>
            {' · '}วันลาพักร้อนคงเหลือ <b className="tabular-nums text-text">{wholeDays ?? vacationText}</b>{wholeDays ? ' วัน' : null}
          </>
        )}
      >
        {extraActions}
        <Link to="/employee-requests?tab=ot" className={DESK_BUTTON}>ขอ OT</Link>
        {/* hr/ceo cannot file their own leave (/leave/new refuses them). */}
        {canSubmitOwnLeave(user) ? (
          <Link to="/leave/new" className={cn(DESK_BUTTON, DESK_BUTTON_PRIMARY)}>
            <Icon name="plus" size={16} />
            ขอลา
          </Link>
        ) : null}
      </DeskHead>

      <DeskPanel aria-label="วันนี้">
        <div className="grid grid-cols-4">
          <Stat label="วันนี้" value={checkedIn ? 'เข้างานแล้ว' : 'ยังไม่ลงเวลา'}>
            {checkedIn ? `เข้างาน ${formatBangkokTime(today.check_in)} น.` : 'วันนี้ยังไม่มีการสแกนเข้างาน'}
            {' · '}
            <Link to="/attendance" className="text-link no-underline">ดูเวลาเข้า-ออกงาน</Link>
          </Stat>
          <Stat label="คำขอรออนุมัติ" value={requestsLoaded ? `${pending.length} รายการ` : '-'}>{pendingByKind}</Stat>
          <Stat label="วันลาคงเหลือ" value={vacationText}>
            {personal == null ? 'ลาพักร้อน' : `ลาพักร้อน · ลากิจเหลือ ${formatDays(personal)}`}
          </Stat>
          <Stat label="วันหยุดถัดไป" value={next ? `${WEEKDAYS_SHORT[weekdayIndex(next.holidayDate)]} ${thaiDate(next.holidayDate).replace(/ \d{4}$/, '')}` : '-'}>
            {/* Official names can run to four lines; the full one is in the list below. */}
            <span className="block truncate" title={nextText}>{nextText}</span>
          </Stat>
        </div>
      </DeskPanel>

      <div className={deskCols}>
        <DeskPanel aria-label="คำขอของฉัน">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-5 pb-3 pt-4">
            <h2 className="m-0 text-lg font-bold leading-[1.45]">คำขอของฉัน</h2>
            <span className="text-xs leading-[1.45] text-text-muted">ล่าสุด {listed.length} รายการ</span>
          </div>
          <table className={deskTable.table}>
            <thead>
              <tr>
                {['คำขอ', 'วันที่', 'ขั้นอนุมัติ', 'สถานะ'].map((heading) => <th key={heading} className={cn(deskTable.th, 'leading-[1.45]')}>{heading}</th>)}
              </tr>
            </thead>
            <tbody>
              {listed.length === 0 ? (
                <tr><td colSpan={4} className={cn(deskTable.td, 'py-8 text-center text-text-muted')}>ยังไม่มีคำขอล่าสุด</td></tr>
              ) : listed.map((row) => (
                <tr key={row.id}>
                  <td className={deskTable.td}>
                    <Link to={REQUEST_PAGES[row.type]} className={LINK}>{row.type === 'ot' ? `OT ${thaiDate(row.date)}` : row.title}</Link>
                  </td>
                  <td className={cn(deskTable.td, 'whitespace-nowrap')}>{thaiDate(row.date)}</td>
                  <td className={deskTable.td}><Chain row={row} /></td>
                  <td className={deskTable.td}><DeskTag tone={TAG_TONES[row.statusInfo.tone]}>{row.statusInfo.label}</DeskTag></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex items-center justify-between gap-3 border-0 border-t border-solid border-border-subtle px-5 py-2.5 text-sm text-text-muted">
            <span>รวมคำขอลา OT และคำขอแก้ไขข้อมูล</span>
            <span className="flex gap-4">
              <Link to="/leave" className={LINK}>ดูคำขอลา</Link>
              <Link to="/employee-requests" className={LINK}>ดูคำขอ OT</Link>
            </span>
          </div>
        </DeskPanel>

        <div className={deskStack}>
          {task ? (
            <DeskPanel title="สิ่งที่ต้องทำ" meta="1 รายการ" aria-label="สิ่งที่ต้องทำ" className="[&_h2]:leading-[1.45] [&_h2+span]:leading-[1.45]">
              <div className={deskBody}>
                <div className="rounded-md border border-solid border-transparent bg-warning-bg px-3 py-2.5 text-sm text-warning-dark">
                  <b>{task[0]}</b>
                  <br />
                  {taskNote}
                </div>
                <Link to="/tax-allowance" className={DESK_BUTTON}>{task[2]}</Link>
              </div>
            </DeskPanel>
          ) : null}
          {extraRail}
          <DeskPanel aria-label="วันหยุดที่จะถึง">
            <h2 className="m-0 px-5 pb-3 pt-4 text-lg font-bold leading-[1.45]">วันหยุดที่จะถึง</h2>
            {holidays.length === 0 ? (
              <p className="m-0 px-5 pb-4 text-sm text-text-muted">
                {calendar.isError ? 'โหลดข้อมูลวันหยุดไม่สำเร็จ' : calendar.data ? 'ไม่มีวันหยุดบริษัทในช่วงที่แสดงนี้' : 'กำลังโหลดข้อมูลวันหยุด...'}
              </p>
            ) : (
              <ul className="m-0 list-none p-0">
                {holidays.map((holiday) => (
                  <li key={holiday.holidayDate} className="flex items-baseline justify-between gap-3 border-0 border-t border-solid border-border-subtle px-5 py-3 first:border-t-0">
                    <b className="whitespace-nowrap text-md">{WEEKDAYS_SHORT[weekdayIndex(holiday.holidayDate)]} {thaiDate(holiday.holidayDate)}</b>
                    <span className="min-w-0 text-right text-sm tabular-nums">{holiday.nameTh}</span>
                  </li>
                ))}
              </ul>
            )}
          </DeskPanel>
        </div>
      </div>
    </div>
  );
}
