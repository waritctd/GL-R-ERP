import { useState } from 'react';
import { Button, buttonVariants } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import {
  PHONE_BTN, PHONE_PAD, PILL_TONE, PhoneCallout, PhoneCard, PhoneChips, PhoneKv, PhonePill, PhoneRow, PhoneSection,
} from '../../components/common/phone.jsx';
import { PhoneActionBar, PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { api } from '../../api/index.js';
import { cn } from '../../utils/cn.js';
import {
  commissionStatusLabel as statusInfo,
  formatMoney,
  formatThaiDate,
  formatThaiMonthYearFromMonthInputValue as shortMonth,
  formatThaiMonthYearLongFromMonthInputValue as longMonth,
} from '../../utils/format.js';
import { CHIPS, STAGES, baseOf, chipHidden, rowsForChip, shiftMonth } from './approvalShared.js';
import { MANUAL_KIND_LABELS, describeCommissionWeight, isManualKind, jobOf, jobSearchText, jobSubline, monthOf } from './commissionRecord.js';

// The commission approval board on a phone (boards H48, H49): expanded approval cards, one flat list of the round,
// and a standalone invoice view. Desktop and tablet keep ApprovalBoard's own layout. Presentation only: every
// approve / reject / edit handler is the page's own.
const BLEED = '-mt-[var(--deal-scroll-pad-y)] -mr-[var(--deal-scroll-pad-x)] -ml-[var(--deal-scroll-pad-left)]';
const Code = ({ children }) => <span className="font-mono">{children}</span>;
const ghost = 'border-0 bg-transparent text-primary';
const pillOf = (record) => {
  const status = statusInfo(record.status);
  return <PhonePill tone={PILL_TONE[status.tone]}>{status.label}</PhonePill>;
};
const labelOf = (record) => (isManualKind(record.kind) ? (MANUAL_KIND_LABELS[record.kind] || record.kind) : record.invoiceDetails.invoiceNumber);
const who = (name, at) => (at ? `${name || '-'} · ${formatThaiDate(at)}` : '-');

function CycleHeader({ month, currentMonth, onMonth, counts, stage, canCreateManual, onManual }) {
  const total = counts.reduce((sum, c) => sum + c.n, 0);
  const done = counts[2].n;
  const notes = ['', 'รอบนี้ของคุณ', 'พร้อมเข้า Payroll'];
  return (
    <PhoneSection title={null}>
      <PhoneCard className="flex items-center px-2 py-1">
        <Button type="button" variant="icon" aria-label="รอบก่อนหน้า" className={ghost} onClick={() => onMonth(shiftMonth(month, -1))}><Icon name="chevronLeft" size={22} /></Button>
        <div className="flex-1 text-center">
          <small className="block text-sm text-text-muted">รอบจ่ายค่าคอม</small>
          <b className="text-xl">{longMonth(month)}</b>
          {month === currentMonth ? <> <PhonePill tone="info">รอบจ่ายถัดไป</PhonePill></> : null}
        </div>
        <Button type="button" variant="icon" aria-label="รอบถัดไป" className={ghost} onClick={() => onMonth(shiftMonth(month, 1))}><Icon name="chevronRight" size={22} /></Button>
      </PhoneCard>
      <p className="m-0 px-1 text-md text-text-muted">{`จากยอดรับเงิน ${shortMonth(shiftMonth(month, -1))} · จ่ายพร้อมเงินเดือน ${shortMonth(month)}`}</p>
      <PhoneCard className={PHONE_PAD}>
        <PhoneKv label="อนุมัติแล้ว">{`${done} จาก ${total} รายการ`}</PhoneKv>
        <div role="img" aria-label={`${done} จาก ${total} รายการอนุมัติแล้ว`} className="h-1.5 overflow-hidden rounded-pill bg-surface-subtle">
          <i className="block h-full bg-success" style={{ width: `${total ? Math.round((done / total) * 100) : 0}%` }} />
        </div>
      </PhoneCard>
      <PhoneCard>
        {counts.map((c, i) => (
          <PhoneRow
            key={c.status}
            data-testid={`cycle-box-${c.status}`}
            aria-current={c.status === stage ? 'true' : undefined}
            className={c.status === stage ? 'bg-info-bg' : undefined}
            title={STAGES[i].label.split(' · ')[0]}
            lines={[c.status === stage ? notes[1] : notes[i]]}
            trailing={(
              <span className="whitespace-nowrap text-right text-phone-md font-bold tabular-nums">
                {`${c.n} รายการ`}
                <small className="block text-sm font-normal">{formatMoney(c.sum)}</small>
                {c.manualSum !== 0 ? <small className="block text-sm font-normal">{`+ กรอกเอง ${formatMoney(c.manualSum)}`}</small> : null}
              </span>
            )}
          />
        ))}
      </PhoneCard>
      {canCreateManual ? (
        <Button type="button" variant="secondary" className={PHONE_BTN} onClick={onManual}><Icon name="plus" size={18} />เพิ่มค่าคอมด้วยตนเอง</Button>
      ) : null}
    </PhoneSection>
  );
}

function Callout({ tone, icon, children, label, onGo }) {
  return (
    <PhoneCallout tone={tone} icon={icon}>
      {children}
      <br />
      <Button type="button" variant="text" className="min-h-11" onClick={onGo}>{label}</Button>
    </PhoneCallout>
  );
}

function QueueCard({ entry, isCeo, stageWho, saving, onApprove, onReject, onOpen }) {
  const { commission: record } = entry;
  const manual = isManualKind(record.kind);
  const weight = Number(entry.effectiveWeight ?? 1);
  const badge = manual ? null : describeCommissionWeight(record);
  return (
    <li data-testid={`queue-row-${record.id}`} className="grid gap-2 border-0 border-t border-solid border-border-subtle px-4 py-3 first:border-t-0">
      <div className="flex justify-between gap-2">
        <span className="flex min-w-0 flex-col gap-0.5">
          {manual ? <b className="text-lg">{MANUAL_KIND_LABELS[record.kind] || record.kind}</b> : <b className="font-mono text-phone-md">{record.invoiceDetails?.invoiceNumber}</b>}
          <small className="text-sm text-text-muted">
            {manual
              ? `${record.salesRepName || record.salesRepId} · กรอกเอง`
              : [record.salesRepName || record.salesRepId, isCeo ? `ผู้จัดการ: ${record.managerApprovedByName || '-'}` : jobOf(record) ? [jobOf(record).customerName, jobOf(record).code].filter(Boolean).join(' · ') : entry.ticketCode, record.managerApprovedAt && formatThaiDate(record.managerApprovedAt)].filter(Boolean).join(' · ')}
          </small>
        </span>
        <span className="self-start">{manual ? <PhonePill tone="info">Manual</PhonePill> : pillOf(record)}</span>
      </div>
      {badge || record.dealAmountMismatch ? (
        <div className="flex flex-wrap gap-1.5">
          {badge ? <PhonePill tone="info">{badge.label}</PhonePill> : null}
          {record.dealAmountMismatch ? <PhonePill tone="warn">ยอดต่างจากยอดที่เรียกเก็บ</PhonePill> : null}
        </div>
      ) : null}
      {manual ? (
        <>
          <PhoneKv label="จำนวนเงิน">{formatMoney(record.manualAmount)}</PhoneKv>
          <p className="m-0 text-md text-text-muted">{`เหตุผล: ${record.manualReason || '-'}`}</p>
        </>
      ) : (
        <>
          <PhoneKv label="จำนวนเงิน">{formatMoney(record.invoiceDetails?.grossAmount ?? record.actualReceived)}</PhoneKv>
          <PhoneKv label={weight !== 1 ? 'ฐานค่าคอม (หลังถ่วง)' : 'ฐานค่าคอม'}>{formatMoney(entry.weightedCommissionableBase)}</PhoneKv>
          {weight !== 1 ? <PhoneKv label="น้ำหนัก">{`×${weight}`}</PhoneKv> : null}
          <PhoneKv label="ค่าคอมโดยประมาณ">{formatMoney(entry.estimatedCommission)}</PhoneKv>
          <Button type="button" variant="text" className="min-h-11 !w-auto justify-self-start" onClick={onOpen}>ดูรายละเอียด</Button>
        </>
      )}
      <div className="flex gap-2">
        <Button type="button" variant="secondary" className="min-h-12 flex-1" disabled={saving} onClick={onApprove}>{`${stageWho}อนุมัติ`}</Button>
        <Button type="button" variant="secondary" className="min-h-12 flex-1 !border-danger !text-danger-dark" disabled={saving} onClick={onReject}>ไม่อนุมัติ</Button>
      </div>
    </li>
  );
}

/** The whole board on a phone. `data` is what ApprovalBoard already derived; `on` are the page's own handlers. */
export function PhoneApproval({ data, on }) {
  const { month, currentMonth, counts, stage, isCeo, stageWho, queue, pending, carry, upcoming, reps, summaries, pickedRepId, counted, rejectedRows, saving, savingIds, canCreateManual, manualForm } = data;
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [shown, setShown] = useState(20);
  const needle = search.trim().toLowerCase();
  const base = rowsForChip(filter, counted, rejectedRows);
  const rows = base.filter((r) => !needle || `${labelOf(r)} ${jobSearchText(r)} ${r.salesRepName ?? ''} ${r.manualReason ?? ''}`.toLowerCase().includes(needle));
  const countOf = (key) => rowsForChip(key, counted, rejectedRows).length;
  const chipItems = CHIPS.filter((chip) => !chipHidden(chip.key, countOf(chip.key))).map((chip) => ({ id: chip.key, label: `${chip.label} ${countOf(chip.key)}` }));
  const target = (items) => monthOf(items[0].commission);
  return (
    <>
      <PhoneHeader
        title="อนุมัติค่าคอมมิชชัน"
        action={canCreateManual ? (
          <Button type="button" variant="icon" aria-label="เพิ่มค่าคอมด้วยตนเอง" className={ghost} onClick={on.manual}><Icon name="plus" size={22} /></Button>
        ) : null}
      />
      <CycleHeader month={month} currentMonth={currentMonth} onMonth={on.month} counts={counts} stage={stage} canCreateManual={canCreateManual} onManual={on.manual} />
      {manualForm}
      {carry.length ? (
        <span data-testid="carry-over-callout" className="contents">
          <Callout tone="warn" icon="triangleAlert" label={`ไปที่รอบ ${shortMonth(target(carry))}`} onGo={() => on.month(target(carry))}>
            <b>{`ค้างจากรอบก่อน: ${carry.length} รายการ`}</b>
            {` · ${carry.map((e) => `${e.commission.invoiceDetails?.invoiceNumber ?? `#${e.commission.id}`} (${e.commission.salesRepName || e.commission.salesRepId} · รอบ ${shortMonth(monthOf(e.commission))})`).join(', ')} ยังไม่ได้อนุมัติ`}
          </Callout>
        </span>
      ) : null}
      {upcoming.length ? (
        <span data-testid="upcoming-callout" className="contents">
          <Callout tone="info" icon="info" label={`ไปที่รอบ ${shortMonth(target(upcoming))}`} onGo={() => on.month(target(upcoming))}>
            <b>{`รอบถัดไป ${shortMonth(target(upcoming))}: ${upcoming.filter((e) => monthOf(e.commission) === target(upcoming)).length} รายการรอคุณอนุมัติ`}</b>
          </Callout>
        </span>
      ) : null}

      <PhoneSection title="รอคุณอนุมัติ" meta={`${queue.length} รายการ · ${isCeo ? `อนุมัติแล้วเข้ารอบ Payroll ${shortMonth(month)}` : 'ส่งต่อ CEO หลังอนุมัติ'}`}>
        {pending == null ? (
          <p className="m-0 px-1 text-md text-text-muted">กำลังโหลดรายการรออนุมัติ…</p>
        ) : queue.length === 0 ? (
          <PhoneCallout tone="ok" icon="check">{`ไม่มีรายการรอคุณอนุมัติในรอบ ${shortMonth(month)}`}</PhoneCallout>
        ) : (
          <PhoneCard>
            <ul className="m-0 list-none p-0">
              {queue.map((entry) => (
                <QueueCard
                  key={entry.commission.id}
                  entry={entry}
                  isCeo={isCeo}
                  stageWho={stageWho}
                  saving={saving || savingIds.has(entry.commission.id)}
                  onApprove={() => on.approve(entry.commission.id)}
                  onReject={() => on.reject(entry.commission.id)}
                  onOpen={() => on.open(entry.commission.id)}
                />
              ))}
            </ul>
          </PhoneCard>
        )}
      </PhoneSection>

      <PhoneSection title={`สรุปรายคน · ${shortMonth(month)}`} meta="แตะชื่อเพื่อดูใบสรุปค่าคอม">
        <PhoneCard>
          {reps.length === 0 ? <p className="m-0 px-4 py-3 text-md text-text-muted">{`ยังไม่มีรายการในรอบ ${shortMonth(month)}`}</p> : reps.map((rep) => (
            <PhoneRow
              key={rep.id}
              onClick={() => on.pickRep(String(pickedRepId) === String(rep.id) ? '' : rep.id)}
              aria-pressed={String(pickedRepId) === String(rep.id)}
              chevron
              className={String(pickedRepId) === String(rep.id) ? 'bg-surface-subtle' : undefined}
              title={rep.name}
              lines={[`${rep.n} รายการ · อนุมัติแล้ว ${rep.by.APPROVED}/${rep.n}`]}
              trailing={(
                <span className="whitespace-nowrap text-right text-phone-md font-bold tabular-nums">
                  {formatMoney(rep.base)}
                  {summaries[rep.id] ? <small className="block text-sm font-normal">{`ค่าคอมประมาณ ${formatMoney(summaries[rep.id].totalCommission)}`}</small> : null}
                </span>
              )}
            />
          ))}
        </PhoneCard>
      </PhoneSection>
      {data.statement}

      <PhoneSection title="รายการทั้งหมดในรอบนี้" meta={`${counted.length} รายการ`}>
        <label className="flex min-h-12 items-center gap-2 rounded-md border-[1.5px] border-solid border-border-input bg-surface px-3.5 text-text-muted">
          <Icon name="search" size={18} aria-hidden="true" />
          <span className="sr-only">ค้นหางาน / ลูกค้า / ใบกำกับ / ชื่อ Sales</span>
          <input type="search" placeholder="ค้นหางาน / ลูกค้า / ใบกำกับ / Sales" value={search} onChange={(e) => { setSearch(e.target.value); setShown(20); }} className="min-w-0 flex-1 border-0 bg-transparent py-2 text-lg text-text outline-none placeholder:text-text-muted" />
        </label>
        <PhoneChips items={chipItems} value={filter} onChange={(v) => { setFilter(v); setShown(20); }} label="สถานะ" />
        {rows.length === 0 ? (
          <p className="m-0 px-1 py-3 text-center text-md text-text-muted">ยังไม่มีรายการค่าคอมในรอบนี้</p>
        ) : (
          <PhoneCard>
            {rows.slice(0, shown).map((record) => {
              const manual = isManualKind(record.kind);
              const job = jobOf(record);
              const who = [record.salesRepName || record.salesRepId, record.managerApprovedAt ? `ผู้จัดการ: ${formatThaiDate(record.managerApprovedAt)}` : null].filter(Boolean).join(' · ');
              return (
                <PhoneRow
                  key={record.id}
                  data-testid={`all-row-${record.id}`}
                  onClick={() => on.open(record.id)}
                  title={manual ? (MANUAL_KIND_LABELS[record.kind] || record.kind)
                    : job ? (job.customerName || job.code)
                      : <span className="text-warning-dark">ยังไม่ผูกงาน</span>}
                  lines={manual ? [who] : [
                    job ? jobSubline(job) : null,
                    <span key="iv"><Code>{record.invoiceDetails.invoiceNumber}</Code>{` · ${who}`}</span>,
                  ].filter(Boolean)}
                  trailing={(
                    <>
                      <span className={cn('whitespace-nowrap text-phone-md font-bold tabular-nums', manual && Number(record.manualAmount) < 0 && 'text-danger-dark')}>{formatMoney(manual ? record.manualAmount : baseOf(record))}</span>
                      {pillOf(record)}
                    </>
                  )}
                />
              );
            })}
          </PhoneCard>
        )}
        {rows.length > shown ? <Button type="button" variant="secondary" className={PHONE_BTN} onClick={() => setShown((n) => n + 20)}>{`แสดงเพิ่ม (${rows.length - shown})`}</Button> : null}
        <p className="m-0 px-1 text-md text-text-muted">บันทึกหักคืนทำได้ในหน้ารายละเอียดของแต่ละรายการ</p>
      </PhoneSection>
    </>
  );
}

/** H49: one invoice on its own screen: hero, the shared detail panel (calculation, weights, approval, edit form) and
 * the approve / reject bar for whoever may review it. */
export function PhoneInvoiceDetail({ record, panel, canReview, canOpenInvoiceFile, stageWho, busy, onApprove, onReject, onClawback }) {
  if (!record) {
    return (
      <>
        <PhoneHeader title="รายละเอียดใบกำกับ" back={{ label: 'อนุมัติ' }} />
        <PhoneCallout tone="warn" icon="triangleAlert">ไม่พบรายการนี้ในรอบที่เลือก</PhoneCallout>
      </>
    );
  }
  const manual = isManualKind(record.kind);
  const badge = manual ? null : describeCommissionWeight(record);
  const invoice = record.invoiceDetails;
  return (
    <>
      <PhoneHeader title={<Code>{labelOf(record)}</Code>} back={{ label: 'อนุมัติ' }} />
      <header className={cn('grid gap-2 bg-surface px-4 pt-3 pb-3.5', BLEED)}>
        <h2 className="m-0 text-xl font-bold leading-[1.25]">{manual ? labelOf(record) : `ใบกำกับ ${invoice.invoiceNumber}`}</h2>
        <div className="flex flex-wrap gap-1.5">
          {pillOf(record)}
          {badge ? <PhonePill tone="info">{badge.label}</PhonePill> : null}
          {record.dealAmountMismatch ? <PhonePill tone="warn">ยอดต่างจากยอดที่เรียกเก็บ</PhonePill> : null}
        </div>
        <p className="m-0 text-md text-text-muted">{record.salesRepName || record.salesRepId}</p>
        {invoice ? <p className="m-0 text-md text-text-muted">{[`ใบกำกับ ${invoice.invoiceNumber}`, formatThaiDate(invoice.invoiceDate), invoice.invoiceAttachmentFileName ? `ไฟล์ ${invoice.invoiceAttachmentFileName}` : null].filter(Boolean).join(' · ')}</p> : null}
        {record.managerApprovedAt || record.ceoApprovedAt ? (
          <p className="m-0 text-sm text-text-muted">{`ผู้จัดการ: ${who(record.managerApprovedByName, record.managerApprovedAt)} · CEO: ${who(record.ceoApprovedByName, record.ceoApprovedAt)}`}</p>
        ) : null}
      </header>
      {canOpenInvoiceFile && invoice?.invoiceAttachmentId ? (
        <a
          href={api.commissions.invoiceFileUrl(record.id)}
          target="_blank"
          rel="noreferrer"
          className={cn(buttonVariants({ variant: 'secondary' }), PHONE_BTN, 'mx-4 mt-3 no-underline')}
        >
          <Icon name="fileText" aria-hidden="true" />เปิดไฟล์ใบกำกับ
        </a>
      ) : null}
      {panel}
      {canReview || (record.kind === 'SALE' && record.status === 'APPROVED') ? (
        <PhoneActionBar>
          {canReview ? <Button type="button" className={PHONE_BTN} disabled={busy} onClick={onApprove}>{`${stageWho}อนุมัติ`}</Button> : null}
          {canReview ? <Button type="button" variant="secondary" className={cn(PHONE_BTN, '!border-danger !text-danger-dark')} disabled={busy} onClick={onReject}>ไม่อนุมัติ</Button> : null}
          {record.kind === 'SALE' && record.status === 'APPROVED' ? <Button type="button" variant="secondary" className={PHONE_BTN} disabled={busy} onClick={onClawback}>บันทึกหักคืน</Button> : null}
        </PhoneActionBar>
      ) : null}
    </>
  );
}
