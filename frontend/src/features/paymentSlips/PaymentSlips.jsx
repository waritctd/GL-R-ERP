import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { FileUploadField } from '../../components/common/FileUploadField.jsx';
import { FormField } from '../../components/common/FormField.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { canRecordMoney } from '../../app/permissions.js';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import { bangkokTodayIso, formatMoney, formatThaiDate } from '../../utils/format.js';
import { MoneyKindFields, SlipAiBlock, SlipKindChip, useMoneyKind } from './MoneyKind.jsx';

// Spec 0006: the sales side sends the customer's slip, account confirms money only from it. The server decides who may.

export const SLIP_STATUS = {
  PENDING: { label: 'สลิปรอยืนยัน', tone: 'warning' },
  CONFIRMED: { label: 'ยืนยันแล้ว', tone: 'success' },
  RETURNED: { label: 'ส่งสลิปกลับ', tone: 'danger' },
  WITHDRAWN: { label: 'ถอนแล้ว', tone: 'neutral' },
};
const KIND_LABEL = { DEPOSIT: 'มัดจำ', BALANCE: 'ส่วนที่เหลือ' };
const CARD = 'grid gap-3 rounded-md border border-border bg-surface p-5 mobile:p-4';
const LINK = 'inline-flex min-h-11 items-center text-sm font-bold text-link hover:underline';

export function useSlips(filters = {}, enabled = true) {
  return useQuery({
    enabled,
    queryKey: queryKeys.paymentSlips(filters),
    queryFn: () => api.paymentSlips.list(filters).then((r) => r.slips ?? []),
    retry: false,
  });
}

function useMissing(enabled = true) {
  return useQuery({
    enabled,
    queryKey: queryKeys.paymentSlipsMissing(),
    queryFn: () => api.paymentSlips.missing().then((r) => r.receipts ?? []),
    retry: false,
  });
}

function useInvalidateSlips() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: ['payment-slips'] });
    queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
  };
}

function ErrorLine({ error }) {
  return error ? <p role="alert" className="m-0 text-sm font-bold text-danger [overflow-wrap:anywhere]">{error}</p> : null;
}

/** Advisory only, it never blocks sending: the typed amount is a baht or more away from what the deal asks for. */
export function amountMismatch(typed, due) {
  const value = Number(typed);
  return Number(due) > 0 && value > 0 && Math.abs(value - Number(due)) >= 1;
}

/** Who may correct the amount on a slip: the sender while it waits, comes back or is confirmed, a money recorder once confirmed. */
export function canEditSlipAmount(slip, user) {
  if (!slip) return false;
  const own = slip.submittedById === (user?.employeeId ?? user?.id);
  if (own) return ['PENDING', 'RETURNED', 'CONFIRMED'].includes(slip.status);
  return slip.status === 'CONFIRMED' && canRecordMoney(user);
}

/** Who may correct what a slip's money is (spec 0038): the sender while it waits, a money recorder also once confirmed. A
 * slip from a tax invoice is IV for good. */
function canEditSlipKind(slip, user) {
  if (!slip || slip.sourceInvoiceNumber) return false;
  if (slip.status === 'PENDING') return slip.submittedById === (user?.employeeId ?? user?.id) || canRecordMoney(user);
  return slip.status === 'CONFIRMED' && canRecordMoney(user);
}

/** A confirmed slip whose amount no longer matches the money accounting recorded for it. */
export function slipDiffersFromReceipt(slip) {
  return slip.status === 'CONFIRMED' && slip.receiptAmount != null && Math.abs(Number(slip.amount) - Number(slip.receiptAmount)) >= 0.005;
}

const EDIT_SOURCE = { SENDER: 'ผู้ส่งแก้', RECORDER: 'ฝ่ายบัญชีแก้', CONFIRM: 'ตามยอดที่รับจริงตอนยืนยัน', DEPOSIT_EDIT: 'ตามการปรับยอดรับเงิน' };

function AmountModal({ slip, onClose }) {
  const [value, setValue] = useState(Number(slip.amount).toFixed(2));
  const [error, setError] = useState('');
  const invalidate = useInvalidateSlips();
  const save = useMutation({
    mutationFn: () => api.paymentSlips.editAmount(slip.id, value),
    onSuccess: () => { invalidate(); onClose(); },
    onError: (e) => setError(e.message || 'แก้ยอดสลิปไม่สำเร็จ'),
  });
  const confirmed = slip.status === 'CONFIRMED';
  return (
    <Modal title="แก้ยอดในสลิป" onClose={onClose}>
      <div className="grid gap-3">
        <FormField label="ยอดในสลิป (บาท)" htmlFor={`slip-edit-${slip.id}`}
          hint={confirmed ? 'แก้เฉพาะยอดที่แสดงบนสลิป ไม่เปลี่ยนเงินที่ฝ่ายบัญชียืนยันรับแล้ว' : 'ยอดตามที่เห็นในสลิปของลูกค้า'}>
          <input id={`slip-edit-${slip.id}`} type="text" inputMode="decimal" className="tabular-nums" value={value}
            onChange={(e) => { setValue(e.target.value.replace(/[^0-9.]/g, '')); setError(''); }} />
        </FormField>
        <ErrorLine error={error} />
        <Button type="button" className="min-h-11" loading={save.isPending} disabled={!(Number(value) > 0)} onClick={() => save.mutate()}>บันทึกยอด</Button>
      </div>
    </Modal>
  );
}

/** What the amount on a slip went through: what sales first told, the mismatch with the money, and every change. */
function SlipAmountNotes({ slip }) {
  const edits = slip.edits ?? [];
  const kept = slip.submittedAmount != null && Number(slip.submittedAmount) !== Number(slip.amount);
  return (
    <>
      {kept ? <span className="text-sm text-text-muted tabular-nums">{`ยอดที่เซลแจ้ง ${formatMoney(slip.submittedAmount)}`}</span> : null}
      {slipDiffersFromReceipt(slip) ? (
        <p role="alert" data-testid="slip-receipt-mismatch" className="m-0 rounded-md border border-danger-border bg-danger-bg px-3 py-2 text-sm font-bold text-danger">
          {`ยอดในสลิปไม่ตรงกับยอดที่รับจริง ${formatMoney(slip.receiptAmount)}`}
        </p>
      ) : null}
      {edits.length ? (
        <details data-testid="slip-edit-history" className="text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center font-bold text-link">{`ประวัติแก้ยอด (${edits.length})`}</summary>
          <ul className="m-0 grid list-none gap-1 p-0">
            {edits.map((e, i) => (
              <li key={i} className="text-text-muted [overflow-wrap:anywhere]">
                {`${formatThaiDate(e.editedAt)} · ${e.editedByName ?? '—'} · ${formatMoney(e.oldAmount)} → ${formatMoney(e.newAmount)} · ${EDIT_SOURCE[e.source] ?? e.source}`}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </>
  );
}

/** Corrects the type and AI customer of a sent slip (spec 0038 AC-8). */
function KindModal({ slip, onClose }) {
  const money = useMoneyKind(slip.ticketId, { current: slip });
  const [error, setError] = useState('');
  const invalidate = useInvalidateSlips();
  const save = useMutation({
    mutationFn: () => api.paymentSlips.changeKind(slip.id, money.payload()),
    onSuccess: () => { invalidate(); onClose(); },
    onError: (e) => setError(e.message || 'แก้ประเภทสลิปไม่สำเร็จ'),
  });
  return (
    <Modal title="แก้ประเภท / ชื่อที่ออก AI" onClose={onClose}>
      <div className="grid gap-3">
        <MoneyKindFields idPrefix={`slip-kind-${slip.id}`} state={money} />
        <ErrorLine error={(money.kind ? money.error : '') || error} />
        <Button type="button" className="min-h-11" loading={save.isPending}
          onClick={() => { setError(''); if (!money.check()) save.mutate(); }}>บันทึก</Button>
      </div>
    </Modal>
  );
}

/** The type, file, amount and transfer date. `amountDue` only prefills; the sender types what the slip says. */
export function SlipFields({ ticketId, amountDue, submitLabel = 'แนบสลิป', defaultNote = '', invoiceNumber, onSent }) {
  const [file, setFile] = useState(null);
  const [typed, setTyped] = useState(null);
  const [date, setDate] = useState(() => bangkokTodayIso());
  const [note, setNote] = useState(defaultNote);
  const [error, setError] = useState('');
  const money = useMoneyKind(ticketId, { forced: invoiceNumber ? 'BALANCE' : null });
  const invalidate = useInvalidateSlips();
  const sending = useRef(false);
  const amount = typed ?? (amountDue != null && amountDue > 0 ? Number(amountDue).toFixed(2) : '');
  const send = useMutation({
    mutationFn: () => api.paymentSlips.submit({ ticketId, file, amount, transferDate: date, note: note.trim(), invoiceNumber, ...money.payload() }),
    onSuccess: (r) => { invalidate(); onSent?.(r.slip); },
    onError: (e) => setError(e.message || 'แนบสลิปไม่สำเร็จ'),
    onSettled: () => { sending.current = false; },
  });
  function submit() {
    if (sending.current) return;
    setError('');
    if (money.check()) return;
    if (!file) { setError('เลือกรูปหรือไฟล์สลิปก่อน'); return; }
    if (!(Number(amount) > 0)) { setError('กรอกยอดเงินในสลิป'); return; }
    if (!date) { setError('เลือกวันที่โอน'); return; }
    setError('');
    sending.current = true;
    send.mutate();
  }
  return (
    <div className="grid gap-3">
      <MoneyKindFields idPrefix={`slip-${ticketId}`} state={money} />
      <FormField label="สลิปของลูกค้า" htmlFor={`slip-file-${ticketId}`} hint="รูป JPG, PNG หรือ PDF ไม่ใช้ภาพยอดเงินในบัญชีธนาคาร">
        <FileUploadField id={`slip-file-${ticketId}`} accept="image/jpeg,image/png,application/pdf" buttonLabel="เลือกสลิป"
          onChange={(e) => { setFile(e.target.files?.[0] ?? null); setError(''); }} />
      </FormField>
      <FormField label="ยอดในสลิป (บาท)" htmlFor={`slip-amount-${ticketId}`}>
        <input id={`slip-amount-${ticketId}`} type="text" inputMode="decimal" className="tabular-nums" value={amount}
          onChange={(e) => { setTyped(e.target.value.replace(/[^0-9.]/g, '')); setError(''); }} />
      </FormField>
      {amountMismatch(amount, amountDue) ? (
        <p role="status" data-testid="slip-amount-hint" className="m-0 rounded-md border border-warning-border bg-warning-bg-soft px-3 py-2 text-sm font-bold text-warning-dark">
          {`ยอดไม่ตรงกับยอดที่ต้องชำระ ${formatMoney(amountDue)} — ตรวจตัวเลขในสลิปอีกครั้ง`}
        </p>
      ) : null}
      <FormField label="วันที่โอน" htmlFor={`slip-date-${ticketId}`}>
        <ThaiDateInput id={`slip-date-${ticketId}`} value={date} max={bangkokTodayIso()} onChange={(e) => setDate(e.target.value)} />
      </FormField>
      <FormField label="หมายเหตุ (ไม่บังคับ)" htmlFor={`slip-note-${ticketId}`}>
        <input id={`slip-note-${ticketId}`} value={note} maxLength={500} readOnly={Boolean(defaultNote)} onChange={(e) => setNote(e.target.value)} />
      </FormField>
      <ErrorLine error={(money.kind ? money.error : '') || error} />
      <Button type="button" className="min-h-11" loading={send.isPending} onClick={submit}>{submitLabel}</Button>
    </div>
  );
}

export function SlipModal({ title, ticketId, amountDue, submitLabel, defaultNote, invoiceNumber, onClose }) {
  return (
    <Modal title={title} onClose={onClose}>
      <SlipFields ticketId={ticketId} amountDue={amountDue} submitLabel={submitLabel} defaultNote={defaultNote} invoiceNumber={invoiceNumber} onSent={onClose} />
    </Modal>
  );
}

function ReturnModal({ slip, onClose }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const invalidate = useInvalidateSlips();
  const send = useMutation({
    mutationFn: () => api.paymentSlips.sendBack(slip.id, reason.trim()),
    onSuccess: () => { invalidate(); onClose(); },
    onError: (e) => setError(e.message || 'ส่งสลิปกลับไม่สำเร็จ'),
  });
  return (
    <Modal title="ส่งสลิปกลับให้ฝ่ายขาย" onClose={onClose}>
      <div className="grid gap-3">
        <FormField label="เหตุผล" htmlFor="slip-return-reason">
          <textarea id="slip-return-reason" rows={3} maxLength={500} value={reason} placeholder="เช่น รูปไม่ชัด หรือยอดไม่ตรง"
            onChange={(e) => { setReason(e.target.value); setError(''); }} />
        </FormField>
        <ErrorLine error={error} />
        <Button type="button" className="min-h-11" loading={send.isPending} disabled={!reason.trim()} onClick={() => send.mutate()}>ส่งสลิปกลับ</Button>
      </div>
    </Modal>
  );
}

function LinkModal({ slip, receipts, onClose }) {
  const [receiptId, setReceiptId] = useState(receipts[0]?.id ?? '');
  const [error, setError] = useState('');
  const invalidate = useInvalidateSlips();
  const link = useMutation({
    mutationFn: () => api.paymentSlips.link(slip.id, Number(receiptId)),
    onSuccess: () => { invalidate(); onClose(); },
    onError: (e) => setError(e.message || 'ผูกสลิปไม่สำเร็จ'),
  });
  return (
    <Modal title="ผูกสลิปกับเงินที่บันทึกแล้ว" subtitle="ไม่บันทึกรับเงินเพิ่ม" onClose={onClose}>
      <div className="grid gap-3">
        <FormField label="รายการรับเงิน" htmlFor="slip-link-receipt">
          <select id="slip-link-receipt" value={receiptId} onChange={(e) => setReceiptId(e.target.value)}>
            {receipts.map((r) => (
              <option key={r.id} value={r.id}>{`${KIND_LABEL[r.kind] ?? r.kind} ${formatMoney(r.amount)} · ${formatThaiDate(r.receivedAt)}`}</option>
            ))}
          </select>
        </FormField>
        <ErrorLine error={error} />
        <Button type="button" className="min-h-11" loading={link.isPending} disabled={!receiptId} onClick={() => link.mutate()}>ผูกสลิป</Button>
      </div>
    </Modal>
  );
}

/** One slip: what it says, its state, view and download, plus whatever the viewer may do with it. */
export function SlipRow({ slip, user, receipts, showDeal = false, extra = null }) {
  const [modal, setModal] = useState(null);
  const [error, setError] = useState('');
  const invalidate = useInvalidateSlips();
  const withdraw = useMutation({
    mutationFn: () => api.paymentSlips.withdraw(slip.id),
    onSuccess: invalidate,
    onError: (e) => setError(e.message || 'ถอนสลิปไม่สำเร็จ'),
  });
  const status = SLIP_STATUS[slip.status] ?? { label: slip.status, tone: 'neutral' };
  const pending = slip.status === 'PENDING';
  return (
    <li className="grid gap-1 py-3" data-testid="payment-slip">
      {showDeal ? <strong className="text-sm [overflow-wrap:anywhere]">{`${slip.ticketCode} · ${slip.customerName ?? ''}`}</strong> : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-md font-bold tabular-nums">{formatMoney(slip.amount)}</span>
          <SlipKindChip slip={slip} />
        </span>
        <span className="flex flex-wrap items-center gap-x-1">
          <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
          {slip.status === 'CONFIRMED' && slip.receiptCount > 1
            ? <span className="text-sm text-text-muted">{`· ใช้กับ ${slip.receiptCount} รายการรับชำระ`}</span> : null}
        </span>
      </div>
      <span className="text-sm text-text-muted">{`โอน ${formatThaiDate(slip.transferDate)} · ส่งโดย ${slip.submittedByName ?? '—'}`}</span>
      <SlipAmountNotes slip={slip} />
      {slip.note ? <span className="text-sm text-text-muted [overflow-wrap:anywhere]">{slip.note}</span> : null}
      {slip.status === 'RETURNED' ? <span className="text-sm font-bold text-danger [overflow-wrap:anywhere]">{`เหตุผล: ${slip.returnReason}`}</span> : null}
      <SlipAiBlock slip={slip} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <a className={LINK} href={api.paymentSlips.fileUrl(slip.id, true)} target="_blank" rel="noreferrer">ดูสลิป</a>
        <a className={LINK} href={api.paymentSlips.fileUrl(slip.id)} download>ดาวน์โหลด</a>
        {pending && canRecordMoney(user) ? (
          <>
            <Button type="button" variant="text" className="min-h-11" onClick={() => setModal('return')}>ส่งสลิปกลับ</Button>
            {receipts?.length ? <Button type="button" variant="text" className="min-h-11" onClick={() => setModal('link')}>ผูกกับเงินที่บันทึกแล้ว</Button> : null}
          </>
        ) : null}
        {pending && slip.submittedById === (user?.employeeId ?? user?.id) ? (
          <Button type="button" variant="text" className="min-h-11" loading={withdraw.isPending} onClick={() => withdraw.mutate()}>ถอน</Button>
        ) : null}
        {canEditSlipAmount(slip, user) ? <Button type="button" variant="text" className="min-h-11" onClick={() => setModal('amount')}>แก้ยอดในสลิป</Button> : null}
        {canEditSlipKind(slip, user) ? <Button type="button" variant="text" className="min-h-11" onClick={() => setModal('kind')}>แก้ประเภท / ชื่อที่ออก AI</Button> : null}
        {extra}
      </div>
      <ErrorLine error={error} />
      {modal === 'kind' ? <KindModal slip={slip} onClose={() => setModal(null)} /> : null}
      {modal === 'amount' ? <AmountModal slip={slip} onClose={() => setModal(null)} /> : null}
      {modal === 'return' ? <ReturnModal slip={slip} onClose={() => setModal(null)} /> : null}
      {modal === 'link' ? <LinkModal slip={slip} receipts={receipts} onClose={() => setModal(null)} /> : null}
    </li>
  );
}

/** U4 (spec 0015): what the viewer may do with one slip, on its row of the job page's เงิน card. `slip` may be null (nothing sent
 * yet) or the newest slip of that row. Same gates as SlipRow: the server still decides. `receipts`: a money recorder's link choices. */
export function SlipActions({ slip, user, ticketId, amountDue, defaultNote, invoiceNumber, receipts = [], variant = null }) {
  const [modal, setModal] = useState(null);
  const [error, setError] = useState('');
  const invalidate = useInvalidateSlips();
  const withdraw = useMutation({
    mutationFn: () => api.paymentSlips.withdraw(slip.id),
    onSuccess: invalidate,
    onError: (e) => setError(e.message || 'ถอนสลิปไม่สำเร็จ'),
  });
  const role = user?.role;
  const sender = ['sales', 'sales_manager', 'account'].includes(role);
  const pending = slip?.status === 'PENDING';
  const returned = slip?.status === 'RETURNED';
  const own = slip && slip.submittedById === (user?.employeeId ?? user?.id);
  const attachLabel = returned ? 'แนบสลิปใหม่' : 'แนบสลิป';
  const linkable = receipts.filter((r) => ['DEPOSIT', 'BALANCE'].includes(r.kind));
  return (
    <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 mobile:justify-end">
      {slip ? <SlipKindChip slip={slip} /> : null}
      {slip ? <a className={LINK} href={api.paymentSlips.fileUrl(slip.id, true)} target="_blank" rel="noreferrer">ดูสลิป</a> : null}
      {canEditSlipKind(slip, user) ? <Button type="button" variant="text" className="mobile:min-h-11" onClick={() => setModal('kind')}>แก้ประเภท / ชื่อที่ออก AI</Button> : null}
      {pending && own ? <Button type="button" variant="text" className="mobile:min-h-11" loading={withdraw.isPending} onClick={() => withdraw.mutate()}>ถอน</Button> : null}
      {canEditSlipAmount(slip, user) ? <Button type="button" variant="text" className="mobile:min-h-11" onClick={() => setModal('amount')}>แก้ยอดในสลิป</Button> : null}
      {pending && canRecordMoney(user) ? (
        <>
          <Button type="button" variant="secondary" className="mobile:min-h-11" onClick={() => setModal('return')}>ส่งสลิปกลับ</Button>
          {linkable.length ? <Button type="button" variant="text" className="mobile:min-h-11" onClick={() => setModal('link')}>ผูกกับเงินที่บันทึกแล้ว</Button> : null}
        </>
      ) : null}
      {pending && (canRecordMoney(user) || role === 'ceo') ? (
        <Link to={canRecordMoney(user) && slip?.id != null ? `/finance/deals/${ticketId}?slip=${slip.id}` : `/finance/deals/${ticketId}`} className="inline-flex items-center rounded-md bg-info px-4 py-2 mobile:min-h-11 text-sm font-bold text-surface no-underline">ยืนยันรับเงิน</Link>
      ) : null}
      {sender && (!slip || (returned && slip.dealOpen !== false)) ? (
        <Button type="button" variant={variant ?? (role === 'account' ? 'secondary' : 'primary')} className="mobile:min-h-11" onClick={() => setModal('attach')}>{attachLabel}</Button>
      ) : null}
      <ErrorLine error={error} />
      {modal === 'attach' ? <SlipModal title={attachLabel} ticketId={Number(ticketId)} amountDue={amountDue} defaultNote={defaultNote} invoiceNumber={invoiceNumber} onClose={() => setModal(null)} /> : null}
      {modal === 'amount' ? <AmountModal slip={slip} onClose={() => setModal(null)} /> : null}
      {modal === 'return' ? <ReturnModal slip={slip} onClose={() => setModal(null)} /> : null}
      {modal === 'link' ? <LinkModal slip={slip} receipts={linkable} onClose={() => setModal(null)} /> : null}
      {modal === 'kind' ? <KindModal slip={slip} onClose={() => setModal(null)} /> : null}
    </div>
  );
}

/** The board's ใครทำอะไรกับสลิป table. Mirrors PaymentSlipService (ceo reads and confirms on the finance page; account and Sales Support send back and confirm). */
export function SlipWhoTable() {
  const rows = [
    ['แนบสลิป', 'ครั้งแรก', 'เซลล์ · Sales Support'],
    ['สลิปรอยืนยัน', 'รอฝ่ายบัญชี', 'ดูอย่างเดียว'],
    ['ยืนยันรับเงิน', null, 'ฝ่ายบัญชี · Sales Support · CEO'],
    ['ส่งสลิปกลับ', 'ต้องใส่เหตุผล', 'ฝ่ายบัญชี · Sales Support'],
    ['แนบสลิปใหม่', 'หลังถูกส่งกลับ', 'เซลล์ · Sales Support'],
  ];
  return (
    <section data-testid="slip-who-table" className="min-w-0 overflow-hidden rounded-md border border-border bg-surface mobile:hidden">
      <h3 className="m-0 border-b border-border px-4 py-3 text-md font-extrabold">ใครทำอะไรกับสลิป</h3>
      <table className="w-full border-collapse text-sm">
        <thead><tr className="bg-surface-muted text-left text-xs text-text-muted"><th className="px-4 py-2 font-medium">คำ</th><th className="px-4 py-2 font-medium">ใคร</th></tr></thead>
        <tbody>
          {rows.map(([word, sub, who]) => (
            <tr key={word} className="border-t border-border">
              <td className="px-4 py-2.5"><b className="block">{word}</b>{sub ? <small className="text-xs text-text-muted">{sub}</small> : null}</td>
              <td className="px-4 py-2.5">{who}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** A deal's slips, on the sales deal page (money tab) and the finance deal page. `receipts`: account's link choices. */
export function TicketSlips({ ticketId, ticketCode, user, amountDue, receipts }) {
  const [adding, setAdding] = useState(false);
  const sales = ['sales', 'sales_manager'].includes(user?.role);
  const account = user?.role === 'account';
  // Mirrors PaymentSlipService: the CEO reads the slips but not the missing list; other roles get nothing.
  const reader = sales || account || user?.role === 'ceo';
  const slips = useSlips({ ticketId }, reader);
  const missing = useMissing(sales || account);
  // The same amount the slips page offers: the open notice's total while a deposit is awaited, else what is owed.
  const due = useQuery({
    queryKey: queryKeys.paymentSlipsOpenDeals(ticketCode),
    queryFn: () => api.paymentSlips.openDeals(ticketCode).then((r) => r.deals ?? []),
    enabled: adding && sales && Boolean(ticketCode),
    retry: false,
  });
  const prefill = amountDue ?? due.data?.find((d) => d.ticketId === Number(ticketId))?.amountDue;
  const noSlip = (missing.data ?? []).filter((r) => r.ticketId === Number(ticketId));
  const linkable = canRecordMoney(user) ? (receipts ?? []).filter((r) => ['DEPOSIT', 'BALANCE'].includes(r.kind)) : [];
  const label = 'แนบสลิป';
  if (!reader) return null;
  return (
    <section aria-labelledby="slips-title" className={CARD}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="slips-title" className="m-0 text-lg font-extrabold">สลิป</h2>
        {noSlip.length ? <StatusBadge tone="warning">{`ยังไม่แนบสลิป ${noSlip.length} รายการ`}</StatusBadge> : null}
      </div>
      {slips.error ? <ErrorLine error={slips.error.message || 'โหลดสลิปไม่สำเร็จ'} /> : null}
      {slips.data?.length ? (
        <ul className="m-0 grid list-none divide-y divide-border p-0">
          {slips.data.map((s) => <SlipRow key={s.id} slip={s} user={user} receipts={linkable} />)}
        </ul>
      ) : <p className="m-0 text-sm text-text-muted">{slips.isLoading ? 'กำลังโหลด…' : 'ยังไม่แนบสลิป'}</p>}
      {sales || account ? (
        <Button type="button" variant={sales ? 'primary' : 'secondary'} className="min-h-11" onClick={() => setAdding(true)}>{label}</Button>
      ) : null}
      {adding ? (
        <SlipModal title={label} ticketId={Number(ticketId)} amountDue={prefill}
          submitLabel={account ? 'แนบสลิป' : undefined} onClose={() => setAdding(false)} />
      ) : null}
    </section>
  );
}

/** Inside account's confirm dialogs: pick the waiting slip the money is recorded from, or attach one here. */
export function SlipPicker({ ticketId, value, onChange, amountDue }) {
  const [adding, setAdding] = useState(false);
  const slips = useSlips({ ticketId, status: 'PENDING' });
  const pending = slips.data ?? [];
  const twin = pending.find((a) => a.id === value
    && pending.some((b) => b.id !== a.id && b.amount === a.amount && b.transferDate === a.transferDate));
  return (
    <fieldset className="m-0 grid gap-2 border-0 p-0">
      <legend className="mb-1 p-0 text-sm font-bold">สลิปที่ใช้ยืนยันรับเงิน</legend>
      {pending.map((s) => (
        <div key={s.id} className="flex flex-wrap items-center gap-x-3 rounded-md border border-border px-3">
          <span className="w-full pt-2"><SlipKindChip slip={s} /></span>
          <label className="flex min-h-11 flex-1 items-center gap-2 text-sm">
            <input type="radio" name={`slip-${ticketId}`} checked={value === s.id} onChange={() => onChange(s)} />
            <span className="grid min-w-0">
              <span className="tabular-nums">{`${formatMoney(s.amount)} · โอน ${formatThaiDate(s.transferDate)} · ${s.submittedByName ?? ''}`}</span>
              {s.note ? <small className="text-xs text-text-muted [overflow-wrap:anywhere]">{s.note}</small> : null}
            </span>
          </label>
          <a className={LINK} href={api.paymentSlips.fileUrl(s.id, true)} target="_blank" rel="noreferrer">ดู</a>
          {s.moneyKind === 'DEPOSIT' && s.ai ? <div className="w-full pb-2"><SlipAiBlock slip={s} /></div> : null}
        </div>
      ))}
      {!pending.length && !slips.isLoading ? <p className="m-0 text-sm text-text-muted">ยังไม่มีสลิปรอยืนยัน ฝ่ายขายแนบให้ หรือแนบเองด้านล่าง</p> : null}
      {twin ? <p className="m-0 text-sm font-bold text-warning-dark">มีสลิปอีกใบที่ยอดและวันที่เท่ากัน ตรวจว่าไม่ใช่รายการเดียวกัน</p> : null}
      {adding
        ? <SlipFields ticketId={Number(ticketId)} amountDue={amountDue} submitLabel="แนบสลิป" onSent={(s) => { setAdding(false); onChange(s); }} />
        : <Button type="button" variant="text" className="min-h-11 justify-self-start" onClick={() => setAdding(true)}>+ แนบสลิป</Button>}
    </fieldset>
  );
}

/** Account home: slips waiting, oldest first. Renders nothing when there are none. */
export function SlipQueue({ user }) {
  const slips = useSlips({ status: 'PENDING' });
  if (user?.role !== 'account' || !slips.data?.length) return null;
  return (
    <section aria-labelledby="slip-queue-title" className={CARD}>
      <h2 id="slip-queue-title" className="m-0 text-lg font-extrabold">{`สลิปรอยืนยัน (${slips.data.length})`}</h2>
      <ul className="m-0 grid list-none divide-y divide-border p-0">
        {slips.data.map((s) => (
          <li key={s.id}>
            <Link to={`/finance/deals/${s.ticketId}`} className="grid min-h-11 gap-0.5 py-2.5 text-text no-underline">
              <span className="flex flex-wrap justify-between gap-2">
                <strong className="[overflow-wrap:anywhere]">{`${s.ticketCode} · ${s.customerName ?? ''}`}</strong>
                <span className="font-bold tabular-nums">{formatMoney(s.amount)}</span>
              </span>
              <span className="text-sm text-text-muted">{`โอน ${formatThaiDate(s.transferDate)} · ส่งโดย ${s.submittedByName ?? '—'}`}</span>
              <span className="justify-self-start"><SlipKindChip slip={s} /></span>
              {s.note ? <span className="text-sm text-text-muted [overflow-wrap:anywhere]">{s.note}</span> : null}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Slips account sent back that the viewer has not replaced yet. */
export function unreplacedReturns(slips) {
  return slips.filter((s) => s.status === 'RETURNED'
    && !slips.some((n) => n.ticketId === s.ticketId && n.id > s.id && n.status !== 'WITHDRAWN' && n.status !== 'RETURNED'));
}

/** The ones still waiting to be re-sent: a closed job accepts no new slip. */
export function unresolvedReturns(slips) {
  return unreplacedReturns(slips).filter((s) => s.dealOpen !== false);
}

/** Sales today screen: a returned slip is work to do. */
export function ReturnedSlipsCard() {
  const slips = useSlips({});
  const count = unresolvedReturns(slips.data ?? []).length;
  if (!count) return null;
  return (
    <Link to="/payment-slips" className="flex min-h-11 items-center justify-between gap-3 rounded-md border border-danger-border bg-danger-bg px-4 py-3 text-sm font-bold text-danger no-underline">
      <span>{`บัญชีส่งสลิปกลับ ${count} รายการ ต้องแนบใหม่`}</span>
      <span aria-hidden="true">›</span>
    </Link>
  );
}

export function MissingSlips({ user }) {
  const missing = useMissing();
  const rows = missing.data ?? [];
  const sales = ['sales', 'sales_manager'].includes(user?.role);
  const [adding, setAdding] = useState(null);
  if (!rows.length) return null;
  return (
    <details className={CARD}>
      <summary className="flex min-h-11 cursor-pointer items-center text-lg font-extrabold">{`ยังไม่แนบสลิป (${rows.length})`}</summary>
      <ul className="m-0 grid list-none divide-y divide-border p-0">
        {rows.map((r) => (
          <li key={r.receiptId} className="grid gap-0.5 py-2.5">
            <span className="flex flex-wrap justify-between gap-2">
              <strong className="[overflow-wrap:anywhere]">{`${r.ticketCode} · ${r.customerName ?? ''}`}</strong>
              <span className="font-bold tabular-nums">{formatMoney(r.amount)}</span>
            </span>
            <span className="text-sm text-text-muted">{`${KIND_LABEL[r.kind] ?? r.kind} · รับเมื่อ ${formatThaiDate(r.receivedAt)}${r.pendingSlip ? ' · มีสลิปรอยืนยัน' : ''}`}</span>
            {sales ? <Button type="button" variant="text" className="min-h-11 justify-self-start" onClick={() => setAdding(r)}>แนบสลิปของรายการนี้</Button>
              : <Link to={`/finance/deals/${r.ticketId}`} className={LINK}>เปิดงาน</Link>}
          </li>
        ))}
      </ul>
      {adding ? <SlipModal title={`แนบสลิป ${adding.ticketCode}`} ticketId={adding.ticketId} amountDue={adding.amount} onClose={() => setAdding(null)} /> : null}
    </details>
  );
}
