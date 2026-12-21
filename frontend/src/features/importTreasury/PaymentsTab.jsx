import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { FileUploadField } from '../../components/common/FileUploadField.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { OverflowMenu } from '../../components/common/OverflowMenu.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { SafeForm } from '../../components/common/SafeForm.jsx';
import { StatePanel } from '../../components/common/StatePanel.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { addDaysIso, bangkokTodayIso, formatThaiDate } from '../../utils/format.js';
import { dueDays, formatBaht, formatCellBaht, formatShortThaiDay, sumBaht, toBaht, uobRates } from './treasury.js';

const CURRENCIES = ['USD', 'EUR', 'THB', 'CNY'];

export const formatAmount = (amount, currency) => `${Number(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;

/** Invoice date plus the factory's credit days; '' when either is unknown (the user must type the due date). */
export function autoDueDate(invoiceDate, creditDays) {
  if (!invoiceDate || creditDays === null || creditDays === undefined) return '';
  return addDaysIso(invoiceDate, creditDays);
}

/** How soon an invoice is due: text plus tone (danger overdue, warning within 7 days, none otherwise). */
export function dueInfo(invoice) {
  if (invoice.status !== 'OPEN') return { text: '', tone: 'muted' };
  const d = invoice.daysToDue;
  if (d < 0) return { text: `เกินกำหนด ${-d} วัน`, tone: 'danger' };
  if (d === 0) return { text: 'วันนี้', tone: 'warning' };
  return { text: `อีก ${d} วัน`, tone: d <= 7 ? 'warning' : 'muted' };
}

const TONE_BADGE = { danger: 'danger', warning: 'warning', muted: 'neutral' };
const CELL_TONE = { danger: 'bg-danger-bg text-danger-dark', warning: 'bg-warning-bg text-warning-dark', muted: 'bg-border text-text-secondary' };

async function saveBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = fileName; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}

function Field({ id, label, hint, children }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-bold text-text-secondary">{label}</label>
      {children}
      {hint ? <small className="text-xs text-text-muted">{hint}</small> : null}
    </div>
  );
}

/** Add (invoice === null) or edit one invoice. */
function InvoiceFormModal({ invoice, factories, onClose, onSaved, showToast }) {
  const editing = Boolean(invoice);
  const rounds = useQuery({ queryKey: queryKeys.shipmentRounds(), queryFn: () => api.shipmentRounds.list(), retry: false });
  const [f, setF] = useState(() => ({
    factoryId: invoice ? String(invoice.factoryId) : '', invoiceNo: invoice?.invoiceNo ?? '', invoiceDate: invoice?.invoiceDate ?? bangkokTodayIso(),
    amount: invoice ? String(invoice.amount) : '', currency: invoice?.currency ?? 'USD', note: invoice?.note ?? '',
    shipmentRoundId: invoice?.shipmentRoundId ? String(invoice.shipmentRoundId) : '', dueDate: invoice?.dueDate ?? '',
  }));
  const [dueTouched, setDueTouched] = useState(editing);
  const [file, setFile] = useState(null);
  const [error, setError] = useState('');
  const factory = factories.find((x) => String(x.id) === f.factoryId);
  const credit = factory?.creditDays ?? null;
  const set = (patch) => setF((cur) => {
    const next = { ...cur, ...patch };
    if (!dueTouched) {
      const fac = factories.find((x) => String(x.id) === next.factoryId);
      next.dueDate = autoDueDate(next.invoiceDate, fac?.creditDays ?? null);
    }
    return next;
  });
  const save = useMutation({
    mutationFn: () => {
      const body = { invoiceNo: f.invoiceNo.trim(), invoiceDate: f.invoiceDate, amount: f.amount, currency: f.currency, dueDate: f.dueDate, note: f.note.trim(), shipmentRoundId: f.shipmentRoundId || null, clearShipmentRound: editing && !f.shipmentRoundId && !!invoice.shipmentRoundId };
      return editing ? api.importTreasury.updateSupplierInvoice(invoice.id, body)
        : api.importTreasury.createSupplierInvoice({ ...body, factoryId: f.factoryId, file });
    },
    onSuccess: () => { onSaved(); showToast?.('success', editing ? 'บันทึกการแก้ไขแล้ว' : 'เพิ่มใบแจ้งหนี้แล้ว'); onClose(); },
    onError: (e) => setError(e?.message ?? 'บันทึกไม่สำเร็จ'),
  });
  const dueRequired = !editing && credit === null && f.factoryId !== '';
  const valid = f.factoryId && f.invoiceNo.trim() && f.invoiceDate && Number(f.amount) > 0 && f.dueDate;
  return (
    <Modal title={editing ? 'แก้ไขใบแจ้งหนี้โรงงาน' : 'เพิ่มใบแจ้งหนี้โรงงาน'} onClose={onClose} testId="invoice-form-modal" size="md">
      <SafeForm className="flex flex-col gap-3" canSubmit={Boolean(valid) && !save.isPending} onSubmit={() => { setError(''); save.mutate(); }}>
        <Field id="inv-factory" label="โรงงาน">
          <select id="inv-factory" className="min-h-11 w-full text-base" value={f.factoryId} disabled={editing} onChange={(e) => set({ factoryId: e.target.value })}>
            <option value="">เลือกโรงงาน</option>
            {factories.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </Field>
        <Field id="inv-no" label="เลขที่ใบแจ้งหนี้">
          <input id="inv-no" type="text" maxLength={60} className="min-h-11 w-full text-base" value={f.invoiceNo} onChange={(e) => set({ invoiceNo: e.target.value })} />
        </Field>
        <Field id="inv-date" label="วันที่ในใบแจ้งหนี้">
          <ThaiDateInput id="inv-date" className="min-h-11 text-base" value={f.invoiceDate} onChange={(e) => set({ invoiceDate: e.target.value })} />
        </Field>
        <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-2">
          <Field id="inv-amount" label="จำนวนเงิน">
            <input id="inv-amount" type="number" inputMode="decimal" min="0" step="0.01" className="min-h-11 w-full text-base" value={f.amount} onChange={(e) => set({ amount: e.target.value })} />
          </Field>
          <Field id="inv-currency" label="สกุลเงิน">
            <select id="inv-currency" className="min-h-11 w-full text-base" value={f.currency} onChange={(e) => set({ currency: e.target.value })}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
        </div>
        <Field id="inv-due" label="ครบกำหนดจ่าย"
          hint={f.factoryId === '' ? undefined : credit === null ? 'โรงงานนี้ยังไม่มีวันเครดิต กรอกวันครบกำหนดเอง' : `เครดิต ${credit} วัน นับจากวันที่ในใบแจ้งหนี้ แก้ไขได้`}>
          <ThaiDateInput id="inv-due" className="min-h-11 text-base" value={f.dueDate} aria-required={dueRequired}
            onChange={(e) => { setDueTouched(true); setF((cur) => ({ ...cur, dueDate: e.target.value })); }} />
        </Field>
        {rounds.data?.rounds?.length ? (
          <Field id="inv-round" label="รอบนำเข้า (ไม่บังคับ)">
            <select id="inv-round" className="min-h-11 w-full text-base" value={f.shipmentRoundId} onChange={(e) => set({ shipmentRoundId: e.target.value })}>
              <option value="">ไม่ระบุ</option>
              {rounds.data.rounds.map((r) => <option key={r.id} value={r.id}>{`รอบ #${r.id}${r.factoryName ? ` · ${r.factoryName}` : ''}`}</option>)}
            </select>
          </Field>
        ) : null}
        <Field id="inv-note" label="หมายเหตุ (ไม่บังคับ)">
          <input id="inv-note" type="text" maxLength={255} className="min-h-11 w-full text-base" value={f.note} onChange={(e) => set({ note: e.target.value })} />
        </Field>
        {!editing ? (
          <Field id="inv-file" label="ไฟล์ใบแจ้งหนี้ (ไม่บังคับ)">
            <FileUploadField id="inv-file" accept=".pdf,.xlsx,.xls,.docx,.jpg,.jpeg,.png,.gif,.webp" helperText="PDF, Excel, Word หรือรูปภาพ ไม่เกิน 10 MB" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </Field>
        ) : null}
        {error ? <p role="alert" className="m-0 text-sm font-bold text-danger-dark" data-testid="invoice-form-error">{error}</p> : null}
        <Button type="submit" variant="primary" disabled={!valid || save.isPending} data-testid="invoice-save">บันทึก</Button>
      </SafeForm>
    </Modal>
  );
}

function PaidModal({ invoice, onClose, onDone, showToast }) {
  const [paidOn, setPaidOn] = useState(bangkokTodayIso());
  const mark = useMutation({
    mutationFn: () => api.importTreasury.markSupplierInvoicePaid(invoice.id, paidOn),
    onSuccess: () => { onDone(); showToast?.('success', 'บันทึกว่าจ่ายแล้ว'); onClose(); },
    onError: (e) => showToast?.('error', e?.message ?? 'บันทึกไม่สำเร็จ'),
  });
  return (
    <Modal title={`จ่ายแล้ว · ${invoice.invoiceNo}`} onClose={onClose} testId="invoice-paid-modal" size="sm">
      <SafeForm className="flex flex-col gap-3" canSubmit={Boolean(paidOn) && !mark.isPending} onSubmit={() => mark.mutate()}>
        <Field id="paid-on" label="วันที่จ่าย">
          <ThaiDateInput id="paid-on" className="min-h-11 text-base" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
        </Field>
        <Button type="submit" variant="primary" disabled={!paidOn || mark.isPending} data-testid="invoice-paid-save">ยืนยันว่าจ่ายแล้ว</Button>
      </SafeForm>
    </Modal>
  );
}

/** เกินกำหนด / ครบกำหนดใน 7 วัน / ค้างจ่ายทั้งหมด, baht estimated at today's UOB selling TT. */
export function DueSummary({ open, rates, ratesDate, today }) {
  const phone = useIsMobile();
  const overdue = open.filter((i) => i.daysToDue < 0);
  const soon = open.filter((i) => i.daysToDue >= 0 && i.daysToDue <= 7);
  const total = sumBaht(open, rates);
  // Each amount per currency; a long list collapses to that currency's total.
  const perCurrency = [...new Set(open.map((i) => i.currency))].map((c) => {
    const amounts = open.filter((i) => i.currency === c).map((i) => Number(i.amount));
    const shown = amounts.length > 3 ? [amounts.reduce((n, a) => n + Math.round(a * 100), 0) / 100] : amounts;
    return `${shown.map((a) => a.toLocaleString('en-US', { maximumFractionDigits: 2 })).join(' + ')} ${c}`;
  });
  const cells = [
    { key: 'overdue', label: 'เกินกำหนด', rows: overdue, tone: 'text-danger-dark', sub: `${overdue.length} ใบ` },
    { key: 'soon', label: 'ครบกำหนดใน 7 วัน', rows: soon, tone: 'text-warning-dark', sub: `${soon.length} ใบ` },
    { key: 'total', label: 'ค้างจ่ายทั้งหมด', rows: open, tone: 'text-text', sub: [`${open.length} ใบ`, ...perCurrency].join(' · ') },
  ];
  return (
    <div>
      <div className={cn(phone ? 'grid grid-cols-2 gap-3' : 'grid grid-cols-3 rounded-xl border border-border bg-surface shadow-sm')} data-testid="due-summary">
        {cells.map((c, i) => {
          const sum = sumBaht(c.rows, rates);
          return (
            <div key={c.key} data-testid={`due-summary-${c.key}`}
              className={cn(phone ? 'rounded-xl border border-border bg-surface px-3.5 py-3' : 'px-6 py-5', phone && c.key === 'total' && 'col-span-2', !phone && i > 0 && 'border-l border-border')}>
              <div className="text-sm text-text-secondary">{c.label}</div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5">
                <b className={cn('tabular-nums leading-tight', phone ? 'text-2xl' : 'text-[32px]', c.rows.length ? c.tone : 'text-text')}>{sum.none ? '—' : formatBaht(sum.baht)}</b>
                {!phone ? <span className="text-text-muted">บาท</span> : c.key === 'total' ? <b className="text-2xl leading-tight">บาท</b> : null}
              </div>
              <div className="text-xs text-text-muted">{phone && c.key !== 'total' ? `${c.sub} · บาท` : c.sub}</div>
            </div>
          );
        })}
      </div>
      <p className="m-0 mt-1.5 text-xs text-text-muted" data-testid="due-summary-note">
        ยอดบาทประมาณจากอัตราขาย TT ของ UOB {ratesDate && ratesDate < today ? `ณ ${formatThaiDate(ratesDate)}` : 'วันนี้'}
        {total.missing ? ` · ไม่รวม ${total.missing} ใบที่ไม่มีอัตราแลกเปลี่ยน` : ''}
      </p>
    </div>
  );
}

/** Open invoices laid on a calendar strip, with the first one past the strip named below it. */
export function DueStrip({ open, rates, today }) {
  const phone = useIsMobile();
  const days = dueDays(today, phone);
  const first = days[0].iso;
  const last = days[days.length - 1].iso;
  const overdue = open.filter((i) => i.daysToDue < 0).length;
  const next = open.find((i) => i.dueDate > last);
  const nextBaht = next ? toBaht(next.amount, next.currency, rates) : null;
  const range = first.slice(0, 7) === last.slice(0, 7)
    ? `${Number(first.slice(8))} – ${formatThaiDate(last)}`
    : `${formatShortThaiDay(first)} – ${formatThaiDate(last)}`;
  return (
    <section className={cn('rounded-xl border border-border bg-surface shadow-sm', phone ? 'px-1.5 py-3' : 'px-5 pb-4 pt-5')} data-testid="due-strip">
      <div className={cn('flex flex-wrap items-baseline justify-between gap-x-3', phone ? 'mb-2 px-1.5' : 'mb-3')}>
        <h2 className="m-0 text-lg-plus font-semibold">ครบกำหนด {phone ? 7 : 14} วันข้างหน้า</h2>
        {phone
          ? overdue ? <span className="w-full text-xs font-semibold text-danger-dark" data-testid="due-strip-overdue">เกินกำหนดแล้ว {overdue} ใบ</span> : null
          : <span className="text-xs text-text-muted">{range}</span>}
      </div>
      <ol className={cn('m-0 flex list-none p-0', phone ? 'gap-0' : 'gap-1')}>
        {days.map((d) => (
          <li key={d.iso} data-testid={`due-day-${d.iso}`}
            className={cn('flex min-w-0 flex-1 flex-col gap-0.5 rounded-md px-0.5 py-1.5 text-center', d.weekend && 'bg-surface-muted', d.past && 'opacity-80',
              d.today && 'outline outline-2 -outline-offset-2 outline-primary')}>
            <span className="text-2xs text-text-muted">{d.weekday}</span>
            <span className={cn('text-lg', d.today ? 'font-bold' : 'font-semibold', d.past && 'text-text-muted')}>{d.date}</span>
            <span className="mt-1 flex min-h-11 flex-col gap-1">
              {d.today ? <span className="text-2xs font-semibold text-primary">วันนี้</span> : null}
              {open.filter((i) => i.dueDate === d.iso).map((i) => {
                const baht = toBaht(i.amount, i.currency, rates);
                return (
                  <span key={i.id} title={`${i.factoryName} ${formatAmount(i.amount, i.currency)}`} data-testid={`due-block-${i.id}`}
                    className={cn('block overflow-hidden rounded-md py-1 text-2xs font-semibold leading-tight tracking-tight', CELL_TONE[dueInfo(i).tone])}>
                    <span className="block truncate">{i.factoryName}</span>
                    {baht === null ? null : <span className="block">{formatCellBaht(baht)}</span>}
                  </span>
                );
              })}
            </span>
          </li>
        ))}
      </ol>
      {next ? (
        <p className={cn('m-0 mt-3 text-xs text-text-muted', phone && 'px-1.5')} data-testid="due-strip-next">
          ถัดไป: {next.factoryName} {nextBaht === null ? formatAmount(next.amount, next.currency) : `${formatBaht(nextBaht)} บาท`} ครบกำหนด {formatThaiDate(next.dueDate)}
        </p>
      ) : null}
    </section>
  );
}

/** What one invoice offers: the paid button (or its undo) and the ⋯ menu. */
function RowActionsFor({ inv, canWrite, wide, onEdit, onPaid, onUndo, onCancel, onDownload }) {
  const writable = canWrite && inv.status === 'OPEN';
  const items = [
    ...(inv.hasFile ? [{ key: 'file', label: 'ดาวน์โหลดไฟล์', onSelect: () => onDownload(inv) }] : []),
    ...(writable ? [
      { key: 'edit', label: 'แก้ไข', testId: `invoice-edit-${inv.id}`, onSelect: () => onEdit(inv) },
      { key: 'cancel', label: 'ยกเลิก', tone: 'danger', testId: `invoice-cancel-${inv.id}`, onSelect: () => onCancel(inv) },
    ] : []),
  ];
  return (
    <span className="flex items-center justify-end gap-2">
      {writable ? <Button type="button" variant="secondary" className={cn('min-h-11', wide && 'flex-1')} onClick={() => onPaid(inv)} data-testid={`invoice-paid-${inv.id}`}>บันทึกว่าจ่ายแล้ว</Button> : null}
      {canWrite && inv.status === 'PAID' ? <Button type="button" variant="secondary" className={cn('min-h-11', wide && 'flex-1')} onClick={() => onUndo(inv)}>ยกเลิกการจ่าย</Button> : null}
      <OverflowMenu items={items} label={writable ? 'แก้ไขหรือยกเลิก' : 'ไฟล์แนบ'} sheetTitle={`${inv.factoryName} · ${inv.invoiceNo}`}
        triggerProps={{ 'data-testid': `invoice-menu-${inv.id}` }} />
    </span>
  );
}

const extraLine = (inv) => [inv.shipmentRoundLabel, inv.note].filter(Boolean).join(' · ');

function DueChip({ inv }) {
  const info = dueInfo(inv);
  if (inv.status === 'OPEN') return <span data-testid={`invoice-due-${inv.id}`}><StatusBadge tone={TONE_BADGE[info.tone]}>{info.text}</StatusBadge></span>;
  return <StatusBadge tone={inv.status === 'PAID' ? 'success' : 'neutral'}>{inv.status === 'PAID' ? 'จ่ายแล้ว' : 'ยกเลิก'}</StatusBadge>;
}

/** When an invoice was settled or cancelled and by whom. */
function closedText(inv) {
  if (inv.status === 'PAID') return [`จ่ายเมื่อ ${formatThaiDate(inv.paidOn)}`, inv.paidByName].filter(Boolean).join(' · ');
  if (inv.status === 'CANCELLED') return [inv.cancelReason, inv.cancelledByName].filter(Boolean).join(' · ');
  return '';
}

function InvoiceCard({ inv, rates, ...actions }) {
  const baht = toBaht(inv.amount, inv.currency, rates);
  return (
    <li data-testid={`invoice-row-${inv.id}`} className={cn('border-t border-border p-4 first:border-t-0', inv.status !== 'OPEN' && 'opacity-70')}>
      <div className="flex items-start justify-between gap-2">
        <span className="min-w-0 [overflow-wrap:anywhere]">
          <b className="block">{inv.factoryName}</b>
          <span className="block text-xs text-text-muted">{inv.invoiceNo}</span>
          {extraLine(inv) ? <span className="block text-xs text-text-muted">{extraLine(inv)}</span> : null}
        </span>
        <DueChip inv={inv} />
      </div>
      <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2">
        <b className="text-lg tabular-nums" data-testid={`invoice-amount-${inv.id}`}>{formatAmount(inv.amount, inv.currency)}</b>
        {baht === null ? null : <span className="text-xs tabular-nums text-text-muted">≈ {formatBaht(baht, 2)} บาท</span>}
      </div>
      <div className="mt-0.5 text-xs text-text-muted [overflow-wrap:anywhere]">ครบกำหนด {formatThaiDate(inv.dueDate)}{closedText(inv) ? ` · ${closedText(inv)}` : ''}</div>
      <div className="mt-3 [&>span>div:only-child]:ml-auto"><RowActionsFor inv={inv} wide {...actions} /></div>
    </li>
  );
}

const TH = 'bg-surface-muted px-3 py-2.5 text-xs font-semibold text-text-muted';

function InvoiceTable({ items, rates, ...actions }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-surface shadow-sm">
      <table className="w-full table-fixed border-collapse" data-testid="invoice-list">
        <thead>
          <tr>
            <th className={cn(TH, 'w-[22%] pl-5 text-left')}>โรงงาน / เลขใบแจ้งหนี้</th>
            <th className={cn(TH, 'w-[15%] text-right')}>ยอด</th>
            <th className={cn(TH, 'w-[15%] text-right')}>≈ บาท</th>
            <th className={cn(TH, 'w-[20%] text-left')}>ครบกำหนด</th>
            <th className={cn(TH, 'w-[28%]')}><span className="sr-only">การดำเนินการ</span></th>
          </tr>
        </thead>
        <tbody>
          {items.map((inv) => {
            const baht = toBaht(inv.amount, inv.currency, rates);
            return (
              <tr key={inv.id} data-testid={`invoice-row-${inv.id}`} className={cn('border-t border-border', inv.status !== 'OPEN' && 'opacity-70')}>
                <td className="px-5 py-3.5 [overflow-wrap:anywhere]">
                  <b className="block">{inv.factoryName}</b>
                  <span className="block text-xs text-text-muted">{inv.invoiceNo}</span>
                  {extraLine(inv) ? <span className="block text-xs text-text-muted">{extraLine(inv)}</span> : null}
                </td>
                <td className="px-3 py-3.5 text-right tabular-nums" data-testid={`invoice-amount-${inv.id}`}>{formatAmount(inv.amount, inv.currency)}</td>
                <td className="px-3 py-3.5 text-right tabular-nums">{baht === null ? <span className="text-text-muted">—</span> : formatBaht(baht, 2)}</td>
                <td className="px-3 py-3.5">
                  <span className="block">{formatThaiDate(inv.dueDate)}</span>
                  <span className="mt-1 block"><DueChip inv={inv} /></span>
                  {closedText(inv) ? <span className="mt-1 block text-xs text-text-muted [overflow-wrap:anywhere]">{closedText(inv)}</span> : null}
                </td>
                <td className="px-5 py-3.5"><RowActionsFor inv={inv} {...actions} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function PaymentsTab({ canWrite, showToast }) {
  const queryClient = useQueryClient();
  const [showPaid, setShowPaid] = useState(false);
  const [form, setForm] = useState(null); // null | { invoice } (invoice null = add)
  const [paying, setPaying] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const phone = useIsMobile();
  const status = showPaid ? 'ALL' : 'OPEN';
  const invoices = useQuery({ queryKey: queryKeys.importTreasuryInvoices(status), queryFn: () => api.importTreasury.supplierInvoices(status) });
  // Open invoices feed the summary and the strip whether or not paid ones are listed (same key as the list when not).
  const openQuery = useQuery({ queryKey: queryKeys.importTreasuryInvoices('OPEN'), queryFn: () => api.importTreasury.supplierInvoices('OPEN') });
  const fx = useQuery({ queryKey: queryKeys.importTreasuryFxRates(30), queryFn: () => api.importTreasury.fxRates(30), retry: false });
  const factories = useQuery({ queryKey: queryKeys.importTreasuryFactories(), queryFn: () => api.importTreasury.factories(), enabled: canWrite });
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['importTreasury', 'invoices'] });
    queryClient.invalidateQueries({ queryKey: queryKeys.importTreasurySummary() });
  };
  const fail = (msg) => (e) => showToast?.('error', e?.message ?? msg);
  const undo = useMutation({ mutationFn: (inv) => api.importTreasury.undoSupplierInvoicePaid(inv.id), onSuccess: () => { refresh(); showToast?.('success', 'ยกเลิกการจ่ายแล้ว'); }, onError: fail('ยกเลิกการจ่ายไม่สำเร็จ') });
  const cancel = useMutation({
    mutationFn: ({ inv, reason }) => api.importTreasury.cancelSupplierInvoice(inv.id, reason),
    onSuccess: () => { setCancelling(null); refresh(); showToast?.('success', 'ยกเลิกใบแจ้งหนี้แล้ว'); },
    onError: (e) => { setCancelling(null); showToast?.('error', e?.message ?? 'ยกเลิกไม่สำเร็จ'); },
  });
  async function download(inv) {
    try { saveBlob(await api.importTreasury.downloadSupplierInvoiceFile(inv.id), inv.fileName || `${inv.invoiceNo}`); }
    catch (e) { showToast?.('error', e?.message ?? 'ดาวน์โหลดไม่สำเร็จ'); }
  }
  // Unpaid first by due date; paid and cancelled after, newest due first.
  const items = [...(invoices.data?.items ?? [])].sort((a, b) => (a.status === 'OPEN' ? 0 : 1) - (b.status === 'OPEN' ? 0 : 1)
    || (a.status === 'OPEN' ? a.dueDate.localeCompare(b.dueDate) : b.dueDate.localeCompare(a.dueDate)));
  const open = [...(openQuery.data?.items ?? [])].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const rates = uobRates(fx.data?.today);
  const ratesDate = fx.data?.today?.filter((r) => r.bank === 'UOB').map((r) => r.rateDate).sort()[0];
  const today = bangkokTodayIso();
  const actions = { canWrite, onEdit: (i) => setForm({ invoice: i }), onPaid: setPaying, onUndo: (i) => undo.mutate(i), onCancel: setCancelling, onDownload: download };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex min-h-11 items-center gap-2 text-md font-normal text-text-secondary">
          <input type="checkbox" checked={showPaid} onChange={(e) => setShowPaid(e.target.checked)} data-testid="show-paid" />
          แสดงที่จ่ายแล้ว
        </label>
        {canWrite ? <Button type="button" variant="primary" className="min-h-11" onClick={() => setForm({ invoice: null })} data-testid="invoice-add"><Icon name="plus" size={18} />เพิ่มใบแจ้งหนี้</Button> : null}
      </div>
      {invoices.isLoading ? <p className="m-0 text-sm text-text-muted">กำลังโหลด…</p> : null}
      {invoices.isError ? <StatePanel state="error" title="โหลดใบแจ้งหนี้ไม่สำเร็จ" /> : null}
      {invoices.isSuccess && items.length === 0 ? <StatePanel state="empty" title={showPaid ? 'ยังไม่มีใบแจ้งหนี้' : 'ไม่มีใบแจ้งหนี้ที่ค้างจ่าย'} /> : null}
      {openQuery.isSuccess && fx.isFetched && open.length > 0 ? (
        <>
          <DueSummary open={open} rates={rates} ratesDate={ratesDate} today={today} />
          <DueStrip open={open} rates={rates} today={today} />
        </>
      ) : null}
      {items.length > 0 ? (
        !phone ? <InvoiceTable items={items} rates={rates} {...actions} />
          : (
            <ul className="m-0 list-none rounded-xl border border-border bg-surface p-0 shadow-sm" data-testid="invoice-list">
              {items.map((inv) => <InvoiceCard key={inv.id} inv={inv} rates={rates} {...actions} />)}
            </ul>
          )
      ) : null}
      {form ? <InvoiceFormModal invoice={form.invoice} factories={factories.data?.items ?? []} onClose={() => setForm(null)} onSaved={refresh} showToast={showToast} /> : null}
      {paying ? <PaidModal invoice={paying} onClose={() => setPaying(null)} onDone={refresh} showToast={showToast} /> : null}
      <ConfirmDialog
        open={Boolean(cancelling)}
        title="ยกเลิกใบแจ้งหนี้นี้?"
        message={cancelling ? `${cancelling.factoryName} · ${cancelling.invoiceNo} จะไม่นับเป็นยอดค้างจ่าย (ระบบเก็บประวัติว่าใครยกเลิกเมื่อไร)` : ''}
        confirmLabel="ยกเลิกใบแจ้งหนี้"
        requireReason
        reasonLabel="เหตุผลที่ยกเลิก"
        busy={cancel.isPending}
        onConfirm={(reason) => cancel.mutate({ inv: cancelling, reason })}
        onCancel={() => setCancelling(null)}
      />
    </div>
  );
}
