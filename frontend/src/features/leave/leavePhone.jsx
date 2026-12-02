import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { PHONE_BTN, PHONE_PAD, PILL_TONE, PhoneCard, PhoneChips, PhoneKv, PhonePill, PhoneRow, PhoneSection } from '../../components/common/phone.jsx';
import { cn } from '../../utils/cn.js';
import { leaveStatusLabel, pendingApproverText } from '../../utils/format.js';
import { progressSteps } from './leaveDesktop.jsx';
import { LeaveRuleWarningList } from './LeaveRulePanel.jsx';
import { LEAVE_STATUS_OPTIONS } from './LeaveFilterBar.jsx';
import { formatCompactDateRange, formatDateTime, formatDays, formatDaysOrDash } from './leaveFormatting.js';
import { LEAVE_PURPOSE_LABEL_BY_CODE, LeaveAttachment, ownRowActions, retryLeaveRequestHref } from './leaveRequestTable.jsx';

// Phone (≤720px) pieces of the leave page: boards M84 (list), M86 (detail sheet), H07/H08 (review).

const STATUS_CHIPS = LEAVE_STATUS_OPTIONS.filter((option) => ['', 'SUBMITTED', 'APPROVED'].includes(option.value))
  .map((option) => ({ id: option.value, label: option.label }));
export const LEAVE_STATUS_CHIPS = STATUS_CHIPS;
const QUOTA_ORDER = ['VACATION', 'PERSONAL', 'SICK'];

/** The pills of a request row: its status, and the unpaid-days flag when some days carry no pay. */
export function LeavePills({ request, inline = false }) {
  const status = leaveStatusLabel(request.status);
  const unpaid = Number(request.unpaidDays || 0) > 0;
  const label = request.status === 'AUTO_REJECTED' ? 'โควตาไม่พอ' : status.label;
  return (
    <span className={inline ? 'mt-1 flex flex-wrap gap-1' : 'flex flex-none flex-col items-end gap-1'}>
      <PhonePill tone={PILL_TONE[status.tone]}>{label}</PhonePill>
      {unpaid ? <PhonePill tone="warn">ไม่รับค่าจ้าง {formatDays(request.unpaidDays)}</PhonePill> : null}
    </span>
  );
}

/** One leave request as a tappable row: dates, type and days, reason, who it waits on. */
export function LeaveRequestRow({ request, onOpen, extra, withEmployee = false, review = false }) {
  const waiting = request.status === 'SUBMITTED' ? pendingApproverText(request.pendingApproverRole, request.pendingApproverName) : null;
  const rejection = request.status === 'AUTO_REJECTED' && request.systemNote;
  return (
    <PhoneRow
      align="start"
      onClick={onOpen}
      title={formatCompactDateRange(request.startDate, request.endDate)}
      lines={[
        `${withEmployee ? `${request.employeeName || request.employeeCode} · ` : ''}${request.leaveTypeNameTh || request.leaveTypeCode} · ${formatDays(request.totalDays)}`,
        request.reason,
        waiting ? `รอ ${waiting}` : null,
        rejection ? <span key="auto" className="font-bold text-danger-dark">{request.systemNote}</span> : null,
        request.reviewerNote && ['REJECTED'].includes(request.status) ? `หมายเหตุผู้พิจารณา: ${request.reviewerNote}` : null,
        extra,
        // H07: the review queue puts the pills under the text and a chevron on the right.
        review ? <LeavePills key="pills" request={request} inline /> : null,
      ]}
      trailing={review ? null : <LeavePills request={request} />}
      chevron={review}
    />
  );
}

export function LeaveStatusChips({ value, onChange }) {
  return <PhoneChips label="กรองตามสถานะ" items={STATUS_CHIPS} value={value} onChange={onChange} />;
}

const STEP_CLASS = {
  done: 'bg-success text-surface',
  now: 'bg-info text-surface',
  next: 'bg-surface-subtle text-text-muted',
};

export function ApprovalSteps({ request }) {
  return (
    <PhoneCard>
      {progressSteps(request).map((step, index) => {
        const state = step.state || 'next';
        return (
          <div key={step.title} className="flex gap-3 border-0 border-t border-solid border-border-subtle px-4 py-3.5 first:border-t-0">
            <span className={cn('grid size-7 flex-none place-items-center rounded-full text-md font-bold', STEP_CLASS[state])}>
              {state === 'done' ? <Icon name="check" size={16} /> : index + 1}
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <b className={cn('text-lg', state === 'next' && 'font-semibold text-text-muted')}>{step.title}</b>
              {step.text ? <small className="text-sm text-text-muted [overflow-wrap:anywhere]">{step.text}</small> : null}
            </span>
          </div>
        );
      })}
    </PhoneCard>
  );
}

/** Facts of one request, shared by the employee sheet (M86) and the reviewer sheet (H08). */
export function LeaveFacts({ request }) {
  const timed = request.startTime || request.endTime;
  return (
    <PhoneCard className={PHONE_PAD}>
      <PhoneKv label="เหตุผล">{request.reason || '-'}</PhoneKv>
      <PhoneKv label="วันลาที่รับค่าจ้าง / ไม่รับค่าจ้าง">{formatDaysOrDash(request.paidDays)} / {formatDaysOrDash(request.unpaidDays)}</PhoneKv>
      <PhoneKv label="โควตาก่อนคำขอ / คงเหลือหลังคำขอ">{formatDays(request.quotaRemainingBefore)} / {formatDays(request.quotaRemainingAfter)}</PhoneKv>
      {request.purposeCode ? <PhoneKv label="เหตุผลการลากิจ">{LEAVE_PURPOSE_LABEL_BY_CODE.get(request.purposeCode) || request.purposeCode}</PhoneKv> : null}
      <PhoneKv label="ลากิจฉุกเฉิน">{request.emergencyFiling ? 'ใช่' : 'ไม่ใช่'}</PhoneKv>
      <PhoneKv label="พิจารณาเมื่อ">{formatDateTime(request.reviewedAt)}</PhoneKv>
      {timed ? <PhoneKv label={request.startDate === request.endDate ? 'ช่วงเวลา (ลาบางส่วนของวัน)' : 'ช่วงเวลา (วันเริ่ม - วันสิ้นสุด)'}>{request.startTime || '-'} - {request.endTime || '-'}</PhoneKv> : null}
    </PhoneCard>
  );
}

/** M86: the employee's own request as a bottom sheet. Cancel and re-file keep the rules of ownRowActions. */
export function LeaveDetailSheet({ request, user, onCancel, onClose, showToast }) {
  const navigate = useNavigate();
  const { canCancel, canRetry } = ownRowActions(request, user);
  const status = leaveStatusLabel(request.status);
  return (
    <Modal
      title="รายละเอียดคำขอลา"
      closeLabel="ปิด"
      onClose={onClose}
      testId="leave-detail-sheet"
      footer={canCancel || canRetry ? (
        <>
          {canRetry ? (
            <Button type="button" variant="secondary" className={PHONE_BTN} onClick={() => navigate(retryLeaveRequestHref(request))}>ยื่นคำขอใหม่</Button>
          ) : null}
          {canCancel ? (
            <Button type="button" variant="danger" className={cn(PHONE_BTN, '!border-danger !text-danger-dark')} onClick={() => onCancel(request.id)}>
              <Icon name="ban" size={18} />ยกเลิกคำขอลา
            </Button>
          ) : null}
        </>
      ) : null}
    >
      <div className="grid gap-4.5">
        <div className="grid gap-1">
          <p className="m-0 text-xl font-bold leading-[1.3]">{formatCompactDateRange(request.startDate, request.endDate)}</p>
          <p className="m-0 text-md text-text-muted">{request.leaveTypeNameTh || request.leaveTypeCode} · {formatDays(request.totalDays)}</p>
          <div className="mt-2 flex flex-wrap gap-1.5"><PhonePill tone={PILL_TONE[status.tone]}>{status.label}</PhonePill></div>
        </div>
        {request.status === 'AUTO_REJECTED' && request.systemNote ? (
          <div className="rounded-md bg-danger-bg px-3 py-2.5 text-md text-danger-dark">
            <b className="block">เหตุผลที่ระบบปฏิเสธอัตโนมัติ</b>
            {request.systemNote}
          </div>
        ) : null}
        <PhoneSection title="รายละเอียด">
          <LeaveFacts request={request} />
        </PhoneSection>
        <PhoneSection title="ความคืบหน้าการอนุมัติ">
          <ApprovalSteps request={request} />
        </PhoneSection>
        <LeaveAttachment request={request} showToast={showToast} />
        {canCancel ? (
          <p className="m-0 text-md text-text-muted">ยกเลิกได้เฉพาะคำขอของตัวเองที่ยังรออนุมัติ เมื่อยืนยันแล้วสถานะจะเปลี่ยนเป็น “ยกเลิกแล้ว” ถาวร และมีช่อง “หมายเหตุการยกเลิก (ถ้ามี)”</p>
        ) : null}
      </div>
    </Modal>
  );
}

/** H08: one request to decide, as a sheet. The buttons open the page's own confirm dialogs (the reject reason is typed
 * there), so the approve / reject / cancel rules and the 409 handling are the ones ReviewQueueTab already has. */
export function LeaveDecisionSheet({ request, canReview, canCancel, busy, onApprove, onReject, onCancel, onClose, onDownload, downloading }) {
  const status = leaveStatusLabel(request.status);
  const unpaidByRule = Number(request.unpaidByRuleDays || 0);
  const timed = request.startTime || request.endTime;
  return (
    <Modal
      title="พิจารณาคำขอลา"
      onClose={onClose}
      testId="leave-decision-sheet"
      footer={canReview || canCancel ? (
        <>
          {canReview ? (
            <Button type="button" className={PHONE_BTN} disabled={busy} onClick={() => onApprove(request.id)}>
              {unpaidByRule > 0 ? `อนุมัติ (ไม่จ่ายค่าจ้าง ${formatDays(unpaidByRule)})` : 'อนุมัติ'}
            </Button>
          ) : null}
          {canCancel ? (
            <Button type="button" variant="danger" className={PHONE_BTN} disabled={busy} onClick={() => onCancel(request.id)}>
              <Icon name="ban" size={18} />ยกเลิกคำขอ
            </Button>
          ) : null}
        </>
      ) : null}
    >
      <div className="grid gap-4.5">
        <div className="grid gap-1">
          <p className="m-0 text-xl font-bold leading-[1.3]">คำขอลาของ{request.employeeName || request.employeeCode}</p>
          <p className="m-0 text-md text-text-muted">ตรวจสอบคำขอก่อนอนุมัติ</p>
          <div className="mt-2 flex flex-wrap gap-1.5"><PhonePill tone={PILL_TONE[status.tone]}>{status.label}</PhonePill></div>
        </div>
        {request.ruleWarnings?.length > 0 ? <LeaveRuleWarningList warnings={request.ruleWarnings} /> : null}
        <PhoneCard className={PHONE_PAD}>
          <PhoneKv label="ประเภท / ช่วงวันที่">{request.leaveTypeNameTh || request.leaveTypeCode} · {formatCompactDateRange(request.startDate, request.endDate)}</PhoneKv>
          <PhoneKv label="จำนวนวันลา">{formatDays(request.totalDays)}</PhoneKv>
          {timed ? <PhoneKv label={request.startDate === request.endDate ? 'ช่วงเวลา (ลาบางส่วนของวัน)' : 'ช่วงเวลา (วันเริ่ม - วันสิ้นสุด)'}>{request.startTime || '-'} - {request.endTime || '-'}</PhoneKv> : null}
          <PhoneKv label="เหตุผล">{request.reason || '-'}</PhoneKv>
          {request.purposeCode ? <PhoneKv label="เหตุผลการลากิจ">{LEAVE_PURPOSE_LABEL_BY_CODE.get(request.purposeCode) || request.purposeCode}</PhoneKv> : null}
          <PhoneKv label="ลากิจฉุกเฉิน">{request.emergencyFiling ? 'ใช่' : 'ไม่ใช่'}</PhoneKv>
          <PhoneKv label="พิจารณาเมื่อ">{formatDateTime(request.reviewedAt)}</PhoneKv>
          <PhoneKv label="วันลาที่รับค่าจ้าง / ไม่รับค่าจ้าง">{formatDaysOrDash(request.paidDays)} / {formatDaysOrDash(request.unpaidDays)}</PhoneKv>
          <PhoneKv label="โควตาก่อนคำขอ / คงเหลือหลังคำขอ">{formatDays(request.quotaRemainingBefore)} / {formatDays(request.quotaRemainingAfter)}</PhoneKv>
        </PhoneCard>
        {request.attachmentId ? (
          <Button type="button" variant="secondary" className={PHONE_BTN} disabled={downloading} onClick={() => onDownload(request)}>
            <Icon name="fileText" size={18} />{downloading ? 'กำลังดาวน์โหลด…' : `ดาวน์โหลด ${request.attachmentFileName || 'เอกสารแนบ'}`}
          </Button>
        ) : null}
        {canReview ? (
          <>
            <p className="m-0 text-md text-text-muted">สถานะจะเปลี่ยนเป็น “อนุมัติแล้ว”</p>
            <PhoneSection title="ปฏิเสธคำขอนี้">
              <PhoneCard className={PHONE_PAD}>
                <Button type="button" variant="danger" className={PHONE_BTN} disabled={busy} onClick={() => onReject(request.id)}>ปฏิเสธคำขอ</Button>
                <small className="text-sm text-text-muted">ระบุเหตุผลในขั้นถัดไป สถานะจะเปลี่ยนเป็น “ปฏิเสธแล้ว” และพนักงานจะเห็นเหตุผล</small>
              </PhoneCard>
            </PhoneSection>
          </>
        ) : null}
      </div>
    </Modal>
  );
}

export function ReviewQueuePhone({ rows, cancelOnly, totals, onOpen, onCancel, savingId }) {
  return (
    <>
      <PhoneSection title="รอคุณพิจารณา">
        <PhoneCard className={PHONE_PAD}>
          <PhoneKv label="รอคุณพิจารณา อนุมัติ / ปฏิเสธได้">{totals.awaitingDecision}</PhoneKv>
          <PhoneKv label="เริ่มใน 7 วัน ควรพิจารณาก่อน">{totals.startingSoon}</PhoneKv>
          <PhoneKv label="วันลารวม ที่รอพิจารณา">{formatDays(totals.pendingDays)}</PhoneKv>
          <PhoneKv label="พนักงาน ที่ยื่นคำขอ">{totals.people} คน</PhoneKv>
        </PhoneCard>
      </PhoneSection>
      {rows.length > 0 ? (
        <PhoneSection title="คำขอลา" meta="เริ่มก่อน อยู่บน">
          <PhoneCard>
            {rows.map((request) => <LeaveRequestRow key={request.id} request={request} withEmployee review onOpen={() => onOpen(request.id)} />)}
          </PhoneCard>
        </PhoneSection>
      ) : null}
      {cancelOnly.length > 0 ? (
        <PhoneSection title="ยกเลิกแทนได้" meta="อนุมัติไปแล้ว">
          <PhoneCard>
            {cancelOnly.map((request) => (
              <PhoneRow
                key={request.id}
                align="start"
                title={formatCompactDateRange(request.startDate, request.endDate)}
                lines={[`${request.employeeName || request.employeeCode} · ${request.leaveTypeNameTh || request.leaveTypeCode} · ${formatDays(request.totalDays)}`, <LeavePills key="p" request={request} inline />]}
                trailing={<Button type="button" variant="text" className="min-h-11" disabled={savingId === request.id} onClick={() => onCancel(request.id)}>ยกเลิกคำขอ</Button>}
              />
            ))}
          </PhoneCard>
        </PhoneSection>
      ) : null}
    </>
  );
}

function QuotaRow({ balance, byYear }) {
  const name = balance.leaveTypeNameTh || balance.leaveTypeCode;
  // Same arithmetic as the API's remainingDays: pending draws on the quota, carried-in days add to it.
  const used = Number(balance.approvedDays || 0) + Number(balance.pendingDays || 0);
  const carried = Number(balance.carriedInDays || 0);
  const cap = Number(balance.annualQuotaDays || 0) + carried;
  const percent = cap > 0 ? Math.min(100, Math.round((used / cap) * 100)) : 0;
  return (
    <PhoneRow
      align="start"
      title={name}
      lines={[
        `ใช้แล้ว ${formatDays(balance.approvedDays)} · รออนุมัติ ${formatDays(balance.pendingDays)} · สิทธิ์ ${formatDays(balance.annualQuotaDays)}${carried > 0 ? ` (+ สะสมจากปีก่อน ${formatDays(carried)})` : ''}`,
        byYear,
        <span key="meter" className="mt-1.5 block h-1.5 overflow-hidden rounded-pill bg-surface-subtle" role="img" aria-label={`ใช้ไปแล้ว ${percent} เปอร์เซ็นต์`}>
          <i className={cn('block h-full', used > cap ? 'bg-danger' : 'bg-success')} style={{ width: `${percent}%` }} />
        </span>,
        used > cap ? <span key="over" className="font-bold text-danger-dark">ใช้วันลาเกินโควตาประจำปีแล้ว ส่วนที่เกินอาจถูกปฏิเสธอัตโนมัติ</span> : null,
      ]}
      trailing={<span className="whitespace-nowrap text-phone-md font-bold tabular-nums">เหลือ {formatDays(balance.remainingDays)}</span>}
    />
  );
}

/** M84: the employee's own leave page on a phone. All data comes from MyLeaveTab; nothing is fetched here. */
export function MyLeavePhone({
  user, year, quotaLoading, balances, yearBreakdown, otherTypes, otherCode, onOtherChange, otherDetail,
  upcoming, upcomingLoading, requests, requestsQuery, totals, status, onStatus, hasCustomFilters, onClearFilters,
  onCancel, showToast,
}) {
  const [openId, setOpenId] = useState(null);
  const open = requests.find((request) => request.id === openId) ?? upcoming.find((request) => request.id === openId);
  const nearest = upcoming.filter((request) => ['SUBMITTED', 'APPROVED'].includes(request.status))
    .slice().sort((a, b) => a.startDate.localeCompare(b.startDate)).slice(0, 8);
  const empty = !requestsQuery.isPending && requests.length === 0;
  return (
    <>
      <PhoneSection title="โควตาวันลา" meta={`ปี ${year + 543}`}>
        <PhoneCard>
          {quotaLoading ? <p className="m-0 px-4 py-6 text-center text-text-muted" aria-busy="true">กำลังโหลดข้อมูลโควตา…</p> : [...balances].sort((a, b) => QUOTA_ORDER.indexOf(a.leaveTypeCode) - QUOTA_ORDER.indexOf(b.leaveTypeCode)).map((balance) => (
            <QuotaRow key={balance.leaveTypeCode} balance={balance} byYear={yearBreakdown(balance)} />
          ))}
        </PhoneCard>
        {otherTypes.length > 0 ? (
          <label className="grid gap-1 px-1 text-sm font-semibold text-text-muted">
            ประเภทอื่น ๆ
            <select aria-label="เลือกประเภทการลาที่ต้องการดูโควตา" value={otherCode} onChange={(event) => onOtherChange(event.target.value)}>
              <option value="">เลือกประเภท</option>
              {otherTypes.map((type) => <option key={type.code} value={type.code}>{type.nameTh || type.nameEn}</option>)}
            </select>
          </label>
        ) : null}
        {otherCode ? <PhoneCard className={PHONE_PAD}>{otherDetail}</PhoneCard> : null}
        <p className="m-0 px-1 text-md text-text-muted">
          อ้างอิง พ.ร.บ. คุ้มครองแรงงาน พ.ศ. 2541: ลากิจธุระจำเป็นไม่น้อยกว่า 3 วันต่อปี, ลาป่วยได้รับค่าจ้างไม่เกิน 30 วันทำงานต่อปี และลาพักร้อนไม่น้อยกว่า 6 วันต่อปีหลังทำงานครบ 1 ปี
        </p>
        <a href="https://www.mol.go.th/employee/สิทธิตามกฎหมายแรงงาน" target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center self-start px-1 text-phone-md font-bold text-link no-underline">กระทรวงแรงงาน</a>
      </PhoneSection>

      <Link to="/leave/policy" className="flex items-center gap-3 rounded-md border border-solid border-border bg-surface px-4 py-3 text-text no-underline">
        <span className="grid size-9 flex-none place-items-center rounded-md bg-primary-bg text-primary"><Icon name="fileText" size={18} /></span>
        <span className="flex min-w-0 flex-1 flex-col">
          <b className="text-phone-md">ประกาศวันลา (PDF)</b>
          <small className="text-sm text-text-muted">กฎระเบียบพนักงาน เรื่องวันเวลาทำงานและการลาหยุดงาน (มีผล 1 ต.ค. 2567) ข้อ 5 คือที่มาของกฎการลาทั้งหมด</small>
        </span>
        <Icon name="chevronRight" size={18} className="flex-none text-text-muted" />
      </Link>

      <PhoneSection title="วันลาที่กำลังจะถึง" meta="ใน 90 วันข้างหน้า">
        <PhoneCard>
          {upcomingLoading ? <p className="m-0 px-4 py-6 text-center text-text-muted" aria-busy="true">กำลังโหลด…</p>
            : nearest.length === 0 ? <p className="m-0 px-4 py-4 text-sm text-text-muted">ยังไม่มีวันลาที่กำลังจะถึง</p>
              : nearest.map((request) => {
                const info = leaveStatusLabel(request.status);
                return (
                  <PhoneRow
                    key={request.id}
                    onClick={() => setOpenId(request.id)}
                    chevron
                    title={formatCompactDateRange(request.startDate, request.endDate)}
                    lines={[`${request.leaveTypeNameTh || request.leaveTypeCode} · ${formatDays(request.totalDays)}`]}
                    trailing={<PhonePill tone={PILL_TONE[info.tone]}>{info.label}</PhonePill>}
                  />
                );
              })}
        </PhoneCard>
      </PhoneSection>

      <PhoneSection title="คำขอของฉัน" meta={`${hasCustomFilters ? 'ในช่วงที่เลือก' : '12 เดือนก่อนและหลังวันนี้'} · ทั้งหมด ${requests.length} · รออนุมัติ ${totals.submitted} · อนุมัติแล้ว ${totals.approved}`}>
        <LeaveStatusChips value={status} onChange={onStatus} />
        <PhoneCard>
          {requestsQuery.isPending ? <p className="m-0 px-4 py-6 text-center text-text-muted" aria-busy="true">กำลังโหลด…</p>
            : requestsQuery.isError ? <p className="m-0 px-4 py-6 text-center text-danger" role="alert">โหลดคำขอลาไม่สำเร็จ</p>
              : empty ? (
                <div className="grid gap-2 px-4 py-6 text-center text-text-muted">
                  <span>ยังไม่มีคำขอลา</span>
                  {hasCustomFilters ? <Button type="button" variant="text" onClick={onClearFilters}>ล้างตัวกรอง</Button> : null}
                </div>
              ) : requests.map((request) => <LeaveRequestRow key={request.id} request={request} onOpen={() => setOpenId(request.id)} />)}
        </PhoneCard>
        <p className="m-0 px-1 text-md text-text-muted">ยังไม่มีคำขอลา? กด “ขอลา” เลือกประเภทและช่วงวันที่ ระบบจะตรวจโควตาให้ก่อน จากนั้นส่งให้ผู้อนุมัติพิจารณา</p>
      </PhoneSection>
      {open ? <LeaveDetailSheet request={open} user={user} onCancel={onCancel} onClose={() => setOpenId(null)} showToast={showToast} /> : null}
    </>
  );
}
