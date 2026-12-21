import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import {
  deskBody, deskFoot, DeskDl, DeskPanel, deskTable, DeskTag,
} from '../../components/common/desk.jsx';
import { SafeForm } from '../../components/common/SafeForm.jsx';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { StatePanel } from '../../components/common/StatePanel.jsx';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import { cn } from '../../utils/cn.js';
import { leaveStatusLabel, pendingApproverText } from '../../utils/format.js';
import { LEAVE_STATUS_OPTIONS } from './LeaveFilterBar.jsx';
import {
  formatCompactDateRange, formatDate, formatDateTime, formatDays, formatDaysOrDash,
} from './leaveFormatting.js';
import {
  LEAVE_PURPOSE_LABEL_BY_CODE, LeaveAttachment, ownRowActions, retryLeaveRequestHref,
} from './leaveRequestTable.jsx';

// The desktop (>=1041px) "ของฉัน" view, board DK02. Phone and tablet never render anything here.

export const deskBtn = '!min-h-[38px] !gap-[7px] !rounded-md !border-[1.5px] !px-[13px] !text-sm !font-bold';
export const deskBtnPrimary = cn(deskBtn, '!border-primary');

const TONE = { warning: 'warn', success: 'ok', danger: 'bad' };
// Board order of the everyday types.
const QUOTA_ORDER = ['VACATION', 'PERSONAL', 'SICK'];
const rowLine = 'grid gap-1.5 border-0 border-t border-solid border-border-subtle px-5 py-3 first:border-t-0';
const rowTop = 'flex items-baseline justify-between gap-3';
const small = 'text-xs text-text-muted';
const moreLine = 'flex items-center justify-between gap-3 border-0 border-t border-solid border-border-subtle px-5 py-2.5 text-sm text-text-muted';
const chip = '!min-h-[30px] cursor-pointer whitespace-nowrap !rounded-pill !border !border-solid !px-3 !text-sm !font-bold';
const chipTone = (on) => (on ? '!border-transparent !bg-primary-bg !text-primary' : '!border-border !bg-surface !text-link');
const plainSelect = '!m-0 !h-auto !min-h-0 !w-auto cursor-pointer !border-0 !bg-transparent !p-0 !text-sm !text-text-muted [appearance:none] [field-sizing:content]';

function StatusTag({ status }) {
  const { label, tone } = leaveStatusLabel(status);
  return <DeskTag tone={TONE[tone]}>{label}</DeskTag>;
}

function Head({ title, meta, className, children }) {
  return (
    <div className={cn('flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-5 pb-3 pt-4', className)}>
      <h2 className="m-0 text-lg font-bold">{title}</h2>
      {meta ? <span className={small}>{meta}</span> : null}
      {children}
    </div>
  );
}

function Loading({ label }) {
  return (
    <div className="grid gap-2.5 px-5 pb-4" aria-busy="true" aria-label={label}>
      {[0, 1, 2].map((index) => <Skeleton key={index} height={38} />)}
    </div>
  );
}

function pendingText(request) {
  return pendingApproverText(request.pendingApproverRole, request.pendingApproverName);
}

function QuotaRow({ balance, byYear }) {
  const name = balance.leaveTypeNameTh || balance.leaveTypeCode;
  // Same arithmetic as the API's remainingDays: pending draws on the quota, carried-in days add to it.
  const used = Number(balance.approvedDays || 0) + Number(balance.pendingDays || 0);
  const carried = Number(balance.carriedInDays || 0);
  const cap = Number(balance.annualQuotaDays || 0) + carried;
  const percent = cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : 0;
  const over = used > cap;
  return (
    <li className={rowLine}>
      <span className={rowTop}>
        <b className="text-md">{name}</b>
        <span className="whitespace-nowrap text-sm font-bold tabular-nums">เหลือ {formatDays(balance.remainingDays)}</span>
      </span>
      <span className="block h-1.5 overflow-hidden rounded-pill bg-surface-subtle" role="img" aria-label={`ใช้ไปแล้ว ${percent} เปอร์เซ็นต์`}>
        <i className={cn('block h-full rounded-pill', over ? 'bg-danger' : 'bg-primary')} style={{ width: `${percent}%` }} />
      </span>
      <small className={small}>
        ใช้แล้ว {formatDays(balance.approvedDays)} · รออนุมัติ {formatDays(balance.pendingDays)} · สิทธิ์ {formatDays(balance.annualQuotaDays)}
        {carried > 0 ? ` (+ สะสมจากปีก่อน ${formatDays(carried)})` : ''}
      </small>
      {byYear ? <small className={small}>{byYear}</small> : null}
      {over ? <small className="text-xs font-bold text-danger-dark">ใช้วันลาเกินโควตาประจำปีแล้ว ส่วนที่เกินอาจถูกปฏิเสธอัตโนมัติ</small> : null}
    </li>
  );
}

/** Meters for the everyday types; the rare types (no meaningful quota) stay behind one select. */
export function DeskQuota({
  year, loading, balances, totalRemaining, otherTypes, otherCode, onOtherChange, otherDetail, yearBreakdown,
}) {
  const sorted = [...balances].sort((a, b) => QUOTA_ORDER.indexOf(a.leaveTypeCode) - QUOTA_ORDER.indexOf(b.leaveTypeCode));
  return (
    <DeskPanel aria-label="โควตาวันลา">
      <Head title="โควตาวันลา" meta={`ปี ${year + 543}`} />
      {loading ? <Loading label="กำลังโหลดข้อมูลโควตา" /> : sorted.length === 0 ? (
        <p className="m-0 px-5 pb-4 text-sm text-text-muted">ยังไม่มีข้อมูลโควตา</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {sorted.map((balance) => <QuotaRow key={balance.leaveTypeCode} balance={balance} byYear={yearBreakdown(balance)} />)}
          <li className={cn(rowLine, 'flex items-baseline justify-between gap-3')}>
            <span className={small}>คงเหลือรวมประเภทข้างต้น</span>
            <span className="text-right text-xs font-bold tabular-nums">{formatDays(totalRemaining)}</span>
          </li>
        </ul>
      )}
      {otherTypes.length > 0 ? (
        <div className={rowLine}>
          <select aria-label="เลือกประเภทการลาที่ต้องการดูโควตา" className="!w-full !text-sm" value={otherCode} onChange={(event) => onOtherChange(event.target.value)}>
            <option value="">ดูสิทธิ์ประเภทอื่น</option>
            {otherTypes.map((type) => <option key={type.code} value={type.code}>{type.nameTh || type.nameEn}</option>)}
          </select>
          {otherCode ? otherDetail : null}
        </div>
      ) : null}
      <div className={cn(moreLine, 'items-start')}>
        {/* The statutory minimums stay one click away under the reference line. */}
        <details className="min-w-0">
          <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">อ้างอิง พ.ร.บ. คุ้มครองแรงงาน พ.ศ. 2541</summary>
          <p className="m-0 mt-1 text-xs">ลากิจธุระจำเป็นไม่น้อยกว่า 3 วันต่อปี, ลาป่วยได้รับค่าจ้างไม่เกิน 30 วันทำงานต่อปี และลาพักร้อนไม่น้อยกว่า 6 วันต่อปีหลังทำงานครบ 1 ปี</p>
        </details>
        <a className="font-bold text-link no-underline" href="https://www.mol.go.th/employee/สิทธิตามกฎหมายแรงงาน" target="_blank" rel="noreferrer">กระทรวงแรงงาน</a>
      </div>
    </DeskPanel>
  );
}

export function DeskUpcoming({ days, requests, loading }) {
  const items = requests
    .filter((request) => ['SUBMITTED', 'APPROVED'].includes(request.status))
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
    .slice(0, 8);
  return (
    <DeskPanel aria-label="วันลาที่กำลังจะถึง">
      <Head title="วันลาที่กำลังจะถึง" meta={`ใน ${days} วัน`} />
      {loading ? <Loading label="กำลังโหลดวันลาที่กำลังจะถึง" /> : items.length === 0 ? (
        <p className="m-0 px-5 pb-4 text-sm text-text-muted">ยังไม่มีวันลาที่กำลังจะถึง</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {items.map((request) => (
            <li key={request.id} className={rowLine}>
              <span className={rowTop}>
                <b className="text-md">{formatCompactDateRange(request.startDate, request.endDate)}</b>
                <StatusTag status={request.status} />
              </span>
              <small className={small}>
                {request.leaveTypeNameTh || request.leaveTypeCode} · {formatDays(request.totalDays)}
                {request.status === 'SUBMITTED' && pendingText(request) ? ` · รอ ${pendingText(request)}` : ''}
              </small>
            </li>
          ))}
        </ul>
      )}
    </DeskPanel>
  );
}

/** Company holidays in the same window, in the rail's row style (same read as the shared UpcomingHolidays). */
export function DeskHolidays({ from, to }) {
  const query = useQuery({
    queryKey: queryKeys.leaveCalendarContext(from, to),
    queryFn: () => api.leave.calendarContext({ from, to }).then((response) => response.calendarContext),
  });
  const holidays = [...(query.data?.holidays ?? [])].sort((a, b) => a.holidayDate.localeCompare(b.holidayDate)).slice(0, 8);
  return (
    <DeskPanel aria-label="วันหยุดที่จะถึง">
      <Head title="วันหยุดที่จะถึง" />
      {query.isLoading ? <Loading label="กำลังโหลดข้อมูลวันหยุด" /> : query.isError ? (
        <p role="alert" className="m-0 px-5 pb-4 text-sm text-danger-dark">โหลดข้อมูลวันหยุดไม่สำเร็จ</p>
      ) : holidays.length === 0 ? (
        <p className="m-0 px-5 pb-4 text-sm text-text-muted">ยังไม่มีข้อมูลวันหยุด</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {holidays.map((holiday) => (
            <li key={holiday.holidayDate} className={rowLine}>
              <b className="text-md">{formatDate(holiday.holidayDate)}</b>
              <small className={small}>{holiday.nameTh}</small>
            </li>
          ))}
        </ul>
      )}
    </DeskPanel>
  );
}

/** "คำขอของฉัน": status chips, date range behind its own chip, selectable rows, report period in the footer. */
export function DeskHistory({
  requestsQuery, rows, total, selectedId, onSelect, pageIndex, pageCount, onPage,
  filters, appliedFilters, onFilterChange, onFilterApply, onFilterSubmit, hasCustomFilters, onClearFilters,
  refreshing, emptyState, report,
}) {
  const hasDates = Boolean(appliedFilters.from || appliedFilters.to);
  const [datesOpen, setDatesOpen] = useState(false);
  const showDates = datesOpen || hasDates;
  const status = appliedFilters.status;
  const chipOptions = LEAVE_STATUS_OPTIONS.slice(0, 3);
  const otherOptions = LEAVE_STATUS_OPTIONS.slice(3);
  const otherOn = otherOptions.some((option) => option.value === status);
  const loading = requestsQuery.isPending;
  const denied = requestsQuery.isError && requestsQuery.error?.status === 403;
  const failed = requestsQuery.isError && !denied;

  let body;
  if (loading) {
    body = <Loading label="กำลังโหลดคำขอลา" />;
  } else if (denied) {
    body = <StatePanel state="denied" description={requestsQuery.error?.message || 'ไม่มีสิทธิ์เข้าถึงรายการนี้'} />;
  } else if (!failed && total === 0) {
    body = hasCustomFilters
      ? <StatePanel state="filtered" action={<Button type="button" variant="secondary" onClick={onClearFilters}>ล้างตัวกรอง</Button>} />
      : emptyState;
  } else {
    body = (
      <div className="overflow-x-auto">
        <table className={deskTable.table}>
          <thead>
            <tr>
              {['วันที่ลา', 'ประเภท', 'เหตุผล', 'สถานะ'].map((header) => <th key={header} className={deskTable.th}>{header}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((request) => {
              const on = request.id === selectedId;
              const cell = cn(deskTable.td, on && 'bg-primary-bg');
              return (
                // The date button is the keyboard route; the row click is a mouse convenience on top of it.
                <tr key={request.id} className="cursor-pointer" onClick={() => onSelect(request.id)}>
                  <td className={cn(cell, request.startDate.slice(0, 7) === request.endDate.slice(0, 7) && 'whitespace-nowrap')}>
                    <Button type="button" variant="text" aria-pressed={on} className="!min-h-0 !text-left !text-sm !leading-[1.45] !text-link" onClick={() => onSelect(request.id)}>
                      {formatCompactDateRange(request.startDate, request.endDate)}
                    </Button>
                    <small className={deskTable.small}>{formatDays(request.totalDays)}</small>
                  </td>
                  <td className={cn(cell, 'whitespace-nowrap')}>{request.leaveTypeNameTh || request.leaveTypeCode}</td>
                  <td className={cn(cell, '[overflow-wrap:anywhere]')}>
                    {request.reason}
                    {request.status === 'SUBMITTED' && pendingText(request) ? <small className={deskTable.small}>รอ {pendingText(request)}</small> : null}
                    {request.status === 'AUTO_REJECTED' && request.systemNote ? (
                      <small className={cn(deskTable.small, 'font-bold !text-danger-dark')}>ระบบปฏิเสธอัตโนมัติ: {request.systemNote}</small>
                    ) : request.reviewerNote ? (
                      <small className={deskTable.small}>หมายเหตุผู้พิจารณา: {request.reviewerNote}</small>
                    ) : null}
                  </td>
                  <td className={cell}>
                    <StatusTag status={request.status} />
                    {Number(request.unpaidDays || 0) > 0 ? <small className={deskTable.small}>ไม่รับค่าจ้าง {formatDays(request.unpaidDays)}</small> : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <DeskPanel aria-label="คำขอของฉัน">
      <Head title="คำขอของฉัน" className="items-center">
        <div className="flex flex-wrap justify-end gap-1.5" role="group" aria-label="กรองตามสถานะ">
          {chipOptions.map((option) => (
            <Button key={option.value} type="button" variant="text" aria-pressed={status === option.value} className={cn(chip, chipTone(status === option.value))} onClick={() => onFilterApply('status', option.value)}>
              {option.label}
            </Button>
          ))}
          <select aria-label="สถานะอื่น" className={cn(chip, chipTone(otherOn), '!m-0 !h-[30px] !w-auto !py-0 [appearance:none] [field-sizing:content]')} value={otherOn ? status : ''} onChange={(event) => onFilterApply('status', event.target.value)}>
            <option value="" disabled hidden>อื่น ๆ</option>
            {otherOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
          <Button type="button" variant="text" aria-expanded={showDates} className={cn(chip, chipTone(showDates))} onClick={() => setDatesOpen((open) => !open)}>
            ช่วงวันที่
          </Button>
        </div>
      </Head>
      {showDates ? (
        <SafeForm className="flex flex-wrap items-end gap-2.5 px-5 pb-3" onSubmit={onFilterSubmit}>
          {[['from', 'จากวันที่'], ['to', 'ถึงวันที่']].map(([field, label]) => (
            <label key={field} className="grid min-w-0 flex-1 gap-1 text-xs font-bold text-text-secondary">
              {label}
              <ThaiDateInput value={filters[field]} onChange={(event) => onFilterChange(field, event.target.value)} />
            </label>
          ))}
          <Button type="submit" className={deskBtnPrimary} disabled={loading}>ค้นหา</Button>
          {hasDates ? <Button type="button" variant="secondary" className={deskBtn} onClick={() => { onClearFilters(); setDatesOpen(false); }}>ล้างตัวกรอง</Button> : null}
        </SafeForm>
      ) : null}
      {failed ? (
        <div role="alert" className="flex items-center justify-between gap-3 px-5 pb-3 text-sm text-danger-dark">
          โหลดข้อมูลไม่สำเร็จ ข้อมูลเดิมจะยังแสดงอยู่ถ้ามีอยู่แล้ว
          <Button type="button" variant="secondary" className={deskBtn} onClick={() => requestsQuery.refetch()}>ลองอีกครั้ง</Button>
        </div>
      ) : null}
      {body}
      {pageCount > 1 ? (
        <div className={cn(moreLine, 'justify-end')}>
          <Button type="button" variant="secondary" className={deskBtn} disabled={pageIndex === 0} onClick={() => onPage(pageIndex - 1)}>หน้าก่อนหน้า</Button>
          <span>หน้า {pageIndex + 1} / {pageCount}</span>
          <Button type="button" variant="secondary" className={deskBtn} disabled={pageIndex >= pageCount - 1} onClick={() => onPage(pageIndex + 1)}>หน้าถัดไป</Button>
        </div>
      ) : null}
      <div className={moreLine}>
        <span aria-live="polite">{refreshing ? 'กำลังอัปเดต…' : `แสดง ${rows.length} จาก ${total} รายการ · เลือกแถวเพื่อดูรายละเอียดทางขวา`}</span>
        {report ? (
          <span className="flex shrink-0 items-baseline gap-1 whitespace-nowrap" title="ช่วงของรายงานที่ดาวน์โหลด">
            รายงาน ปี
            <select aria-label="ปีของรายงาน" className={plainSelect} value={report.year} onChange={(event) => report.setYear(event.target.value)}>
              {report.yearOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
            ·
            <select aria-label="เดือนของรายงาน" className={plainSelect} value={report.month} onChange={(event) => report.setMonth(event.target.value)}>
              {report.monthOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </span>
        ) : null}
      </div>
    </DeskPanel>
  );
}

export function progressSteps(request) {
  const { status } = request;
  const submitted = {
    state: 'done', title: 'ส่งคำขอ',
    text: [formatDateTime(request.requestedAt), request.requestedByName || request.employeeName].filter((part) => part && part !== '-').join(' · '),
  };
  if (status === 'SUBMITTED') {
    return [
      submitted,
      { state: 'now', title: pendingText(request) ? `รอ ${pendingText(request)} พิจารณา` : 'รอพิจารณา', text: request.reviewerNote || 'ยังไม่มีหมายเหตุจากผู้พิจารณา' },
      { title: 'ผลการพิจารณา', text: 'อนุมัติแล้ว หรือ ปฏิเสธแล้ว พร้อมหมายเหตุ (ถ้ามี)' },
    ];
  }
  const auto = status === 'AUTO_REJECTED';
  const cancelled = status === 'CANCELLED';
  const reviewed = [formatDateTime(request.reviewedAt), request.reviewedByName].filter((part) => part && part !== '-').join(' · ');
  const middle = auto
    ? { title: 'ระบบตรวจสอบอัตโนมัติ', text: 'ไม่ผ่านเงื่อนไขการลา' }
    : reviewed
      ? { title: 'พิจารณาแล้ว', text: reviewed }
      : { title: cancelled ? 'ยกเลิกก่อนการพิจารณา' : 'พิจารณาแล้ว', text: cancelled && request.cancelledAt ? formatDateTime(request.cancelledAt) : '' };
  return [
    submitted,
    { state: 'done', ...middle },
    { state: 'done', title: `ผลการพิจารณา: ${leaveStatusLabel(status).label}`, text: !auto && request.reviewerNote ? request.reviewerNote : '' },
  ];
}

const STEP_DOT = {
  done: 'border-transparent bg-success-bg text-success-dark',
  now: 'border-primary bg-primary text-surface',
  next: 'border-border-input text-text-muted',
};

/** The selected request: facts, approval progress, certificate, and the owner's cancel / re-file action. */
export function DeskRequestDetail({ request, user, onCancel, showToast }) {
  const navigate = useNavigate();
  const { canCancel, canRetry } = ownRowActions(request, user);
  const timed = request.startTime || request.endTime;
  return (
    <DeskPanel aria-label="รายละเอียดคำขอลา">
      <Head title={formatCompactDateRange(request.startDate, request.endDate)} className="pb-0">
        <StatusTag status={request.status} />
      </Head>
      <div className={cn(deskBody, 'pb-1.5 pt-3.5')}>
        <span className={small}>{request.leaveTypeNameTh || request.leaveTypeCode} · {formatDays(request.totalDays)}</span>
        {request.status === 'AUTO_REJECTED' && request.systemNote ? (
          <div className="mb-2 rounded-md bg-danger-bg px-3 py-2.5 text-sm text-danger-dark">
            <strong className="block">เหตุผลที่ระบบปฏิเสธอัตโนมัติ</strong>
            {request.systemNote}
          </div>
        ) : null}
      </div>
      <DeskDl
        rows={[
          ['เหตุผล', request.reason],
          ['วันลาที่รับค่าจ้าง / ไม่รับค่าจ้าง', `${formatDaysOrDash(request.paidDays)} / ${formatDaysOrDash(request.unpaidDays)}`],
          ['โควตาก่อนคำขอ / คงเหลือหลังคำขอ', `${formatDays(request.quotaRemainingBefore)} / ${formatDays(request.quotaRemainingAfter)}`],
          ['เหตุผลการลากิจ', request.purposeCode ? LEAVE_PURPOSE_LABEL_BY_CODE.get(request.purposeCode) || request.purposeCode : null],
          ['ลากิจฉุกเฉิน', request.emergencyFiling ? 'ใช่' : 'ไม่ใช่'],
          [request.startDate === request.endDate ? 'ช่วงเวลา (ลาบางส่วนของวัน)' : 'ช่วงเวลา (วันเริ่ม - วันสิ้นสุด)', timed ? `${request.startTime || '-'} - ${request.endTime || '-'}` : null],
        ]}
      />
      <div className="border-0 border-t border-solid border-border-subtle px-5 pb-[18px] pt-3.5">
        <h3 className="m-0 mb-3.5 text-sm font-bold">ความคืบหน้าการอนุมัติ</h3>
        <ol className="m-0 list-none p-0">
          {progressSteps(request).map((step, index) => (
            <li key={step.title} className="grid grid-cols-[24px_minmax(0,1fr)] gap-2.5 py-2">
              <span className={cn('grid size-6 place-items-center rounded-full border-[1.5px] border-solid text-xs font-bold', STEP_DOT[step.state || 'next'])}>{index + 1}</span>
              <span>
                <b className="block text-sm">{step.title}</b>
                {step.text ? <small className={cn(small, '[overflow-wrap:anywhere]')}>{step.text}</small> : null}
              </span>
            </li>
          ))}
        </ol>
        <LeaveAttachment request={request} showToast={showToast} />
      </div>
      {canCancel || canRetry ? (
        <div className={deskFoot}>
          {canCancel ? <span className="min-w-0 flex-1 text-sm text-text-muted">ยกเลิกได้เฉพาะคำขอที่ยังรออนุมัติ</span> : null}
          {canRetry ? (
            <Button type="button" variant="secondary" className={deskBtn} onClick={() => navigate(retryLeaveRequestHref(request))}>
              ยื่นคำขอใหม่
            </Button>
          ) : null}
          {canCancel ? (
            <Button type="button" variant="danger" className={cn(deskBtn, '!border-danger !text-danger-dark')} onClick={() => onCancel(request.id)}>
              ยกเลิกคำขอลา
            </Button>
          ) : null}
        </div>
      ) : null}
    </DeskPanel>
  );
}
