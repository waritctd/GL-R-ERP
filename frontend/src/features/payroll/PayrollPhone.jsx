import { useState } from 'react';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import {
  PHONE_BTN, PHONE_PAD, PILL_TONE, PhoneCallout, PhoneCard, PhoneKv, PhonePill, PhoneRow, PhoneSection, PhoneStack,
} from '../../components/common/phone.jsx';
import { PhoneActionBar, PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { cn } from '../../utils/cn.js';
import { formatMoney, formatThaiMonthYearLongFromMonthInputValue } from '../../utils/format.js';

// Phone (≤720px) pieces of the payroll page: boards H20 (the month), H21 (one person) and H22 (documents and the
// typed-confirm processing sheet). PayrollPage owns every handler and rule; these only draw.

const SHOWN_FIRST = 3;
const FIELD = 'min-h-12 w-full rounded-md border-[1.5px] border-solid border-border-input bg-surface px-3.5 text-base text-text';

function Money({ value, className }) {
  return <span className={cn('text-right text-md font-bold whitespace-nowrap tabular-nums', className)}>{formatMoney(value)}</span>;
}

/** H20: the month, its totals, the people, the registers, and the sticky preview / documents / process bar. */
export function PayrollPhoneHome({
  month, onMonth, period, status, loading, canManage, draftLabel, draftTone, pendingLeaveCount, reconciled,
  lines, lineWarning, onSelect, saving, onSave, onOpenActions, processReady, taxSection, conflict, readOnlyNote,
}) {
  const [search, setSearch] = useState('');
  const [showAll, setShowAll] = useState(false);
  const query = search.trim().toLowerCase();
  const matches = query
    ? lines.filter((line) => `${line.employeeName} ${line.employeeCode} ${line.departmentName || ''}`.toLowerCase().includes(query))
    : lines;
  const shown = query || showAll ? matches : matches.slice(0, SHOWN_FIRST);
  const count = period?.lineCount || 0;
  const taxAndSso = Number(period?.totalWithholdingTax || 0) + Number(period?.totalSocialSecurity || 0);

  return (
    <PhoneStack>
      <PhoneHeader title="ประมวลผลเงินเดือน" back={{ to: '/menu', label: 'เมนู' }}
        action={<Button type="button" variant="icon" className="border-0 bg-transparent text-primary" aria-label="การดำเนินการเพิ่มเติม" onClick={() => onOpenActions(false)}><Icon name="moreHorizontal" size={22} /></Button>} />
      <div className="grid gap-2">
        <label className="grid gap-1.5 text-sm font-bold text-text-secondary">
          <span>รอบเดือน <span className="font-normal text-text-muted">(เปลี่ยนรอบเพื่อดูงวดอื่น)</span></span>
          <span className={cn(FIELD, 'relative flex items-center justify-between text-text')}>
            <b className="font-semibold">{formatThaiMonthYearLongFromMonthInputValue(month)}</b>
            <Icon name="calendarPlain" size={18} className="text-icon-muted" />
            {/* The native month picker sits invisibly over the Buddhist-era text; it always renders Gregorian. */}
            <input type="month" aria-label="รอบเดือน" value={month} onChange={(event) => onMonth(event.target.value)} className="absolute inset-0 size-full cursor-pointer opacity-0" />
          </span>
        </label>
        <div className="flex flex-wrap items-center gap-1.5">
          <PhonePill tone={PILL_TONE[status.tone]}>{status.label}</PhonePill>
          {draftLabel ? <PhonePill tone={draftTone}>{draftLabel}</PhonePill> : null}
          <span className="text-sm text-text-muted">{count} คน{period?.status === 'PREVIEW' ? ' · ยังไม่ปิดรอบ' : ''}</span>
        </div>
      </div>

      {readOnlyNote ? <PhoneCallout tone="info" icon="info">{readOnlyNote}</PhoneCallout> : null}
      {conflict}
      {pendingLeaveCount > 0 ? (
        <PhoneCallout tone="warn" icon="triangleAlert">
          <span role="status">
            มีคำขอลา {pendingLeaveCount} รายการที่ยังรอการอนุมัติในรอบเดือนนี้
            หากไม่อนุมัติก่อนประมวลผลเงินเดือน ระบบจะยังไม่หักวันลาดังกล่าวออกจากเงินเดือนงวดนี้
          </span>
        </PhoneCallout>
      ) : null}

      <PhoneSection title="สรุปงวดนี้">
        <PhoneCard className={PHONE_PAD}>
          {!loading && !period ? <p className="m-0 text-sm text-text-muted">ยังไม่มีข้อมูลสรุปเงินเดือน เลือกรอบเดือนที่มีข้อมูลพนักงาน หรือกดคำนวณตัวอย่างเพื่อโหลดข้อมูล</p> : (
            <>
              <PhoneKv label="รายได้รวม">{formatMoney(period?.totalGross)}</PhoneKv>
              <PhoneKv label="เงินหักรวม">{formatMoney(period?.totalDeductions)}</PhoneKv>
              <PhoneKv label="ภาษี / ประกันสังคม">{formatMoney(taxAndSso)}</PhoneKv>
              <div className="flex justify-between gap-3 text-lg">
                <span className="text-text">ยอดโอนสุทธิ</span>
                <b className="text-right tabular-nums text-primary">{formatMoney(period?.totalNet)}</b>
              </div>
              {count > 0 ? (
                <p className="m-0 flex flex-wrap items-center gap-2 text-sm text-text-muted">
                  <PhonePill tone={reconciled ? 'ok' : 'bad'}>{reconciled ? 'ตรงกับสรุป' : 'ไม่ตรงกับสรุป'}</PhonePill>
                  {reconciled ? 'ยอดรวมทุกคอลัมน์ตรงกับสรุปด้านบน' : 'ยอดรวมบางคอลัมน์ไม่ตรงกับสรุป ตรวจสอบก่อนประมวลผล'}
                </p>
              ) : null}
            </>
          )}
        </PhoneCard>
      </PhoneSection>

      <PhoneSection title={`พนักงาน ${count} คน`} meta={canManage ? 'แตะเพื่อดูและแก้ไขรายตัว' : 'แตะเพื่อดูรายตัว'}>
        <label className="relative block">
          <Icon name="search" size={18} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-icon-muted" />
          <input type="search" aria-label="ค้นหาพนักงาน" placeholder="ค้นหาพนักงาน" value={search} onChange={(event) => setSearch(event.target.value)} className={cn(FIELD, 'pl-10')} />
        </label>
        <PhoneCard>
          {loading ? <div className="px-4 py-3.5 text-sm text-text-muted">กำลังโหลด…</div> : null}
          {!loading && !matches.length ? <div className="px-4 py-3.5 text-sm text-text-muted">{lines.length ? 'ไม่พบพนักงานที่ค้นหา' : 'ยังไม่มีข้อมูลเงินเดือน เลือกรอบเดือนหรือกดคำนวณตัวอย่าง'}</div> : null}
          {shown.map((line) => {
            const warning = lineWarning(line);
            return (
              <PhoneRow
                key={line.employeeId}
                onClick={() => onSelect(line)}
                title={line.employeeName}
                chevron
                lines={[
                  <span key="code"><span className="font-mono text-phone-sm">{line.employeeCode}</span>{line.departmentName ? ` · ${line.departmentName}` : ''}</span>,
                  warning ? <span key="warn" className="text-warning-dark">{warning}</span> : null,
                ]}
                trailing={(
                  <span className="grid flex-none justify-items-end">
                    <Money value={line.netPay} />
                    <small className="text-sm text-text-muted">สุทธิ</small>
                  </span>
                )}
              />
            );
          })}
          {count > 0 && !loading ? (
            <div className="flex min-h-14 items-center gap-3 border-0 border-t border-solid border-border-subtle bg-surface-subtle px-4 py-2.5">
              <span className="flex min-w-0 flex-1 flex-col">
                <b className="text-lg">รวมทั้งงวด</b>
                <small className="text-sm text-text-muted">{count} คน{!query && !showAll && matches.length > SHOWN_FIRST ? ` · แสดง ${SHOWN_FIRST} คนแรก` : ''}</small>
              </span>
              <span className="grid justify-items-end">
                <Money value={period?.totalNet} />
                <small className="text-sm text-text-muted">สุทธิ</small>
              </span>
            </div>
          ) : null}
        </PhoneCard>
        {!query && !showAll && matches.length > SHOWN_FIRST ? (
          <Button type="button" variant="secondary" className={PHONE_BTN} onClick={() => setShowAll(true)}>แสดงพนักงานเพิ่ม ({matches.length - SHOWN_FIRST} คน)</Button>
        ) : null}
      </PhoneSection>

      <PhoneSection title="ภาษีหัก ณ ที่จ่าย"><PhoneCard>{taxSection}</PhoneCard></PhoneSection>

      <PhoneSection title="ทะเบียนที่เกี่ยวข้อง">
        <PhoneCard>
          <PhoneRow to="/payroll/deduction-shortfalls" title="ยอดค้างหักตามหมายบังคับคดี" />
          <PhoneRow to="/payroll/deduction-consents" title="ทะเบียนหนังสือยินยอมหักเงิน" />
        </PhoneCard>
      </PhoneSection>

      <PhoneActionBar>
        {onSave ? <Button type="button" className={PHONE_BTN} onClick={onSave} disabled={loading || saving}>{canManage ? 'บันทึกร่างและคำนวณตัวอย่าง' : 'คำนวณตัวอย่าง'}</Button> : null}
        <div className="flex gap-2">
          <Button type="button" variant="secondary" className="min-h-12 flex-1" onClick={() => onOpenActions(false)}>
            <Icon name="fileText" size={18} />
            เอกสาร
          </Button>
          {canManage ? (
            <Button type="button" variant="danger" className="min-h-12 flex-[1.4] !text-danger-dark" onClick={() => onOpenActions(true)} disabled={loading || saving || !processReady}>
              ประมวลผลเงินเดือน
            </Button>
          ) : null}
        </div>
        {canManage ? <p className="m-0 text-center text-phone-sm text-text-muted">ประมวลผลแล้วย้อนกลับไม่ได้ · {count} คน</p> : null}
      </PhoneActionBar>
    </PhoneStack>
  );
}

/** H21 head: back to the month, the person, and the net pay. */
export function PayrollPhonePersonHead({ line, month, status, draftLabel, saved }) {
  return (
    <PhoneStack className="mb-1">
      <PhoneHeader title={line.employeeName} back={{ to: '/payroll', label: 'เงินเดือน' }} />
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-sm text-text-muted">
          <span className="font-mono text-phone-sm">{line.employeeCode}</span>
          <span>· {line.departmentName || '-'}{line.payType === 'D' ? ' · รายวัน' : ''}</span>
          <PhonePill tone={PILL_TONE[status.tone]}>{status.label}</PhonePill>
        </div>
        <div className="flex items-baseline justify-between gap-3 text-phone-md">
          <span className="text-text-muted">เงินโอนสุทธิ งวด {formatThaiMonthYearLongFromMonthInputValue(month)}</span>
          <b className="text-2xl tabular-nums text-primary">{formatMoney(line.netPay)}</b>
        </div>
        {draftLabel ? <span role="status" className={cn('text-sm', saved ? 'text-text-muted' : 'font-bold text-warning-dark')}>{draftLabel}</span> : null}
      </div>
      <PhoneSection title="สรุป">
        <PhoneCard className={PHONE_PAD}>
          <PhoneKv label="ฐานเงินเดือน">{formatMoney(line.baseSalary)}</PhoneKv>
          <PhoneKv label="รายได้คิดภาษี">{formatMoney(line.grossTaxableIncome)}</PhoneKv>
          <PhoneKv label="ภาษีงวดนี้">{formatMoney(line.withholdingTax)}</PhoneKv>
          <PhoneKv label="เงินโอนสุทธิ">{formatMoney(line.netPay)}</PhoneKv>
        </PhoneCard>
      </PhoneSection>
    </PhoneStack>
  );
}

function FileRow({ icon, title, hint, onClick, disabled, doc, trailing }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="flex min-h-14 w-full cursor-pointer items-center gap-3 border-0 border-t border-solid border-border-subtle bg-transparent px-4 py-2 text-left font-[inherit] text-text first:border-t-0 disabled:cursor-not-allowed disabled:opacity-60">
      <span className={cn('grid size-9 flex-none place-items-center rounded-md', doc ? 'bg-primary-bg text-primary' : 'bg-surface-subtle text-icon-muted')}><Icon name={icon} size={20} /></span>
      <span className="flex min-w-0 flex-1 flex-col">
        <b className="text-md font-bold [overflow-wrap:anywhere]">{title}</b>
        {hint ? <small className="text-phone-sm text-text-muted">{hint}</small> : null}
      </span>
      {trailing}
    </button>
  );
}

/** H20/H21 disclosure: title, small hint, then a value or pill and a chevron. Takes CollapsibleSection's props so
 * PayrollPage can swap one for the other around the same inputs. `fixed` is always open with no toggle. */
export function PayrollPhoneSection({ title, hint, subtitle, amount, pill, defaultOpen = false, fixed = false, children }) {
  const [open, setOpen] = useState(defaultOpen);
  const note = hint ?? subtitle;
  const head = (
    <>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <b className="text-lg font-bold">{title}</b>
        {note ? <small className="text-sm text-text-muted">{note}</small> : null}
      </span>
      {pill}
      {amount != null ? <Money value={amount} /> : null}
      {fixed ? null : <Icon name={open ? 'chevronDown' : 'chevronRight'} size={18} className="flex-none text-text-muted" />}
    </>
  );
  const row = 'flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left text-text';
  return (
    <section className="border-0 border-t border-solid border-border-subtle first:border-t-0">
      {fixed ? <h3 className={cn(row, 'm-0')}>{head}</h3> : (
        <h3 className="m-0">
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cn(row, 'cursor-pointer border-0 bg-transparent font-[inherit]')}>{head}</button>
        </h3>
      )}
      {fixed || open ? <div className="px-4 pb-3.5">{children}</div> : null}
    </section>
  );
}

/** H21 เงินพิเศษบริษัท: only the non-zero slots until the person asks for all of them. */
export function PayrollPhoneSpecial({ rows, total, canManage, children }) {
  const [all, setAll] = useState(false);
  const paid = rows.filter((row) => row.value !== 0);
  const zero = rows.length - paid.length;
  return (
    <PhoneCard className={PHONE_PAD}>
      <h3 className="m-0 flex items-baseline justify-between gap-3 text-lg">
        <b>เงินพิเศษบริษัท</b>
        <b className="tabular-nums">{formatMoney(total)}</b>
      </h3>
      {all ? children : paid.map((row) => <PhoneKv key={row.label} label={row.label}>{formatMoney(row.value)}</PhoneKv>)}
      <Button type="button" variant="secondary" className={cn(PHONE_BTN, '!px-2 !text-sm')} aria-expanded={all} onClick={() => setAll(!all)}>
        {all ? 'ย่อเงินพิเศษ' : `${canManage ? 'แก้ไข' : 'ดู'}เงินพิเศษทั้ง ${rows.length} ช่อง${zero ? ` (อีก ${zero} ช่องเป็น ฿0.00)` : ''}`}
      </Button>
    </PhoneCard>
  );
}

/** H22: documents of the month, the other actions, and the typed-confirm processing step (the phrase gate
 * is the same one the desktop dialog uses; nothing here loosens it). */
export function PayrollPhoneActions({
  open, onClose, month, period, payDate, onPayDate, payDateDisabled, documentItems, canSaveDraft,
  onReload, onConfirm, confirmBlockedReason, busy, phrase, totals,
}) {
  const [typed, setTyped] = useState('');
  if (!open) return null;
  const armed = typed === phrase && !confirmBlockedReason && !busy;
  const monthName = formatThaiMonthYearLongFromMonthInputValue(month);
  // An emptied month picker would make Intl throw on an invalid date.
  const shortName = /^\d{4}-\d{2}$/.test(month)
    ? new Intl.DateTimeFormat('th-TH', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`)).replace('พ.ศ. ', '')
    : monthName;
  return (
    <Modal
      title="เอกสารและการดำเนินการ"
      closeLabel="ปิด"
      onClose={onClose}
      footer={onConfirm ? (
        <>
          <Button type="button" variant="danger" className="!border-danger !text-danger-dark" disabled={!armed} onClick={onConfirm}>ยืนยันประมวลผล</Button>
          <Button type="button" onClick={() => onClose()}>กลับไปบันทึกร่างต่อ</Button>
        </>
      ) : undefined}
    >
      <div className="grid gap-4.5">
        <PhoneSection title={`เอกสารของงวด ${shortName}`}>
          <label className="grid gap-1.5 text-sm font-bold text-text-secondary">
            <span>วันที่เอกสาร <span className="font-normal text-text-muted">(ใช้ตั้งชื่อไฟล์ธนาคาร ภ.ง.ด.1 ประกันสังคม และรายละเอียด)</span></span>
            <ThaiDateInput value={payDate} onChange={(event) => onPayDate(event.target.value)} disabled={payDateDisabled} />
          </label>
          <PhoneCard>
            {documentItems.map((item) => (
              <FileRow
                key={item.key}
                doc={item.key.startsWith('export-')}
                icon={item.icon}
                title={item.label.replace(' (Excel)', '')}
                hint={item.disabledReason || item.hint}
                disabled={item.disabled}
                onClick={item.onSelect}
              />
            ))}
          </PhoneCard>
        </PhoneSection>
        <PhoneSection title="การดำเนินการอื่น">
          <PhoneCard>
            {canSaveDraft ? <FileRow icon="refresh" title="โหลดข้อมูลใหม่" hint="ใช้เมื่อมีผู้ใช้อื่นบันทึกร่างของงวดนี้ไปแล้ว" onClick={onReload} /> : null}
            <PhoneRow to="/payroll/deduction-shortfalls" title="ยอดค้างหักตามหมายบังคับคดี" />
            <PhoneRow to="/payroll/deduction-consents" title="ทะเบียนหนังสือยินยอมหักเงิน" />
          </PhoneCard>
        </PhoneSection>
        {onConfirm ? (
          <PhoneSection title="ยืนยันประมวลผลเงินเดือน" meta="ขั้นตอนสุดท้าย">
            <PhoneCard className={cn(PHONE_PAD, 'border-danger-border')}>
              <p className="m-0 text-md font-bold">ยืนยันประมวลผลเงินเดือนรอบ {monthName} สำหรับพนักงาน {period?.lineCount || 0} คน? การดำเนินการนี้ไม่สามารถย้อนกลับได้</p>
              <p className="m-0 text-sm text-text-muted">หลังยืนยัน OT ที่อนุมัติหลังจากนี้จะจ่ายในงวดถัดไป และไม่มีทางยกเลิกการประมวลผล</p>
              <PhoneKv label="รายได้รวม">{formatMoney(totals.gross)}</PhoneKv>
              <PhoneKv label="เงินหักรวม">{formatMoney(totals.deductions)}</PhoneKv>
              <PhoneKv label="ยอดโอนสุทธิ">{formatMoney(totals.net)}</PhoneKv>
              {confirmBlockedReason ? <p role="note" className="m-0 text-sm text-text-muted">{confirmBlockedReason}</p> : null}
              <label className="grid gap-1.5 text-sm font-bold text-text-secondary">
                <span>ยืนยันบนมือถือ <span className="font-normal text-text-muted">(พิมพ์คำว่า {phrase})</span></span>
                <input type="text" value={typed} onChange={(event) => setTyped(event.target.value)} placeholder={`พิมพ์คำว่า ${phrase}`} autoComplete="off" className={FIELD} />
              </label>
            </PhoneCard>
          </PhoneSection>
        ) : null}
      </div>
    </Modal>
  );
}
