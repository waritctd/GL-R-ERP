import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { FileUploadField } from '../../components/common/FileUploadField.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { SafeForm } from '../../components/common/SafeForm.jsx';
import { StatePanel } from '../../components/common/StatePanel.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import { Panel } from '../../components/common/Layout.jsx';
import { cn } from '../../utils/cn.js';
import { addDaysIso, bangkokTodayIso, formatThaiDate } from '../../utils/format.js';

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

const ROW_TONE = {
  danger: 'bg-danger-bg',
  warning: 'bg-warning-bg-soft',
  muted: '',
};
const TEXT_TONE = { danger: 'text-danger-dark font-bold', warning: 'text-warning-dark font-bold', muted: 'text-text-muted' };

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
          <Field id="inv-round" label="รอบขนส่ง (ไม่บังคับ)">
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

function InvoiceRow({ inv, canWrite, onEdit, onPaid, onUndo, onCancel, onDownload }) {
  const info = dueInfo(inv);
  const muted = inv.status !== 'OPEN';
  return (
    <div data-testid={`invoice-row-${inv.id}`} data-tone={muted ? 'inactive' : info.tone}
      className={cn('grid gap-2 border-t border-border-subtle px-4 py-3 first:border-t-0 tablet:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_auto] tablet:items-center', muted ? 'opacity-70' : ROW_TONE[info.tone])}>
      <span className="flex min-w-0 flex-col">
        <b className="[overflow-wrap:anywhere]">{inv.factoryName} · {inv.invoiceNo}</b>
        <small className="text-text-muted">ใบแจ้งหนี้ {formatThaiDate(inv.invoiceDate)}{inv.shipmentRoundLabel ? ` · ${inv.shipmentRoundLabel}` : ''}</small>
        {inv.note ? <small className="text-text-muted [overflow-wrap:anywhere]">{inv.note}</small> : null}
      </span>
      <b className="tabular-nums" data-testid={`invoice-amount-${inv.id}`}>{formatAmount(inv.amount, inv.currency)}</b>
      <span className="flex min-w-0 flex-col text-sm">
        {inv.status === 'OPEN' ? (
          <>
            <span>ครบกำหนด {formatThaiDate(inv.dueDate)}</span>
            <span className={TEXT_TONE[info.tone]} data-testid={`invoice-due-${inv.id}`}>{info.text}</span>
          </>
        ) : inv.status === 'PAID' ? (
          <><StatusBadge tone="success">จ่ายแล้ว</StatusBadge><small className="text-text-muted">{formatThaiDate(inv.paidOn)}{inv.paidByName ? ` · ${inv.paidByName}` : ''}</small></>
        ) : (
          <><StatusBadge tone="neutral">ยกเลิก</StatusBadge><small className="text-text-muted [overflow-wrap:anywhere]">{inv.cancelReason}{inv.cancelledByName ? ` · ${inv.cancelledByName}` : ''}</small></>
        )}
      </span>
      <span className="flex flex-wrap items-center gap-2">
        {inv.hasFile ? <Button type="button" size="sm" variant="secondary" className="mobile:min-h-11" onClick={() => onDownload(inv)}>ไฟล์</Button> : null}
        {canWrite && inv.status === 'OPEN' ? (
          <>
            <Button type="button" size="sm" variant="primary" className="mobile:min-h-11" onClick={() => onPaid(inv)} data-testid={`invoice-paid-${inv.id}`}>จ่ายแล้ว</Button>
            <Button type="button" size="sm" variant="secondary" className="mobile:min-h-11" onClick={() => onEdit(inv)}>แก้ไข</Button>
            <Button type="button" size="sm" variant="secondary" className="mobile:min-h-11" onClick={() => onCancel(inv)} data-testid={`invoice-cancel-${inv.id}`}>ยกเลิก</Button>
          </>
        ) : null}
        {canWrite && inv.status === 'PAID' ? <Button type="button" size="sm" variant="secondary" className="mobile:min-h-11" onClick={() => onUndo(inv)}>ยกเลิกการจ่าย</Button> : null}
      </span>
    </div>
  );
}

export function PaymentsTab({ canWrite, showToast }) {
  const queryClient = useQueryClient();
  const [showPaid, setShowPaid] = useState(false);
  const [form, setForm] = useState(null); // null | { invoice } (invoice null = add)
  const [paying, setPaying] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const status = showPaid ? 'ALL' : 'OPEN';
  const invoices = useQuery({ queryKey: queryKeys.importTreasuryInvoices(status), queryFn: () => api.importTreasury.supplierInvoices(status) });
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
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex min-h-11 items-center gap-2 text-sm font-bold">
          <input type="checkbox" checked={showPaid} onChange={(e) => setShowPaid(e.target.checked)} data-testid="show-paid" />
          แสดงที่จ่ายแล้ว
        </label>
        {canWrite ? <Button type="button" variant="primary" className="mobile:min-h-11" onClick={() => setForm({ invoice: null })} data-testid="invoice-add">เพิ่มใบแจ้งหนี้</Button> : null}
      </div>
      {invoices.isLoading ? <p className="m-0 text-sm text-text-muted">กำลังโหลด…</p> : null}
      {invoices.isError ? <StatePanel state="error" title="โหลดใบแจ้งหนี้ไม่สำเร็จ" /> : null}
      {invoices.isSuccess && items.length === 0 ? <StatePanel state="empty" title={showPaid ? 'ยังไม่มีใบแจ้งหนี้' : 'ไม่มีใบแจ้งหนี้ที่ค้างจ่าย'} /> : null}
      {items.length > 0 ? (
        <Panel flush>
          <div className="flex flex-col" data-testid="invoice-list">
            {items.map((inv) => (
              <InvoiceRow key={inv.id} inv={inv} canWrite={canWrite} onEdit={(i) => setForm({ invoice: i })} onPaid={setPaying}
                onUndo={(i) => undo.mutate(i)} onCancel={setCancelling} onDownload={download} />
            ))}
          </div>
        </Panel>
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
