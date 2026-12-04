import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { FormField } from '../../components/common/FormField.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import { bangkokTodayIso, formatMoney, formatThaiDate } from '../../utils/format.js';

// Spec 0010: ใบลดหนี้ for short or damaged goods. The server decides who may read and who may act.

export const CREDIT_REASON = { SHORT: 'สินค้าขาด', DAMAGED: 'สินค้าเสียหาย', OTHER: 'อื่น ๆ' };
const CARD = 'grid gap-3 rounded-md border border-border bg-surface p-5 mobile:p-4';
const LINK = 'inline-flex min-h-11 items-center text-sm font-bold text-link hover:underline';
const invoiceKey = (v) => `${v.kind}|${v.number}`;
const emptyLine = () => ({ description: '', quantity: '', unit: 'แผ่น', unitPrice: '' });
const digits = (value) => value.replace(/[^0-9.]/g, '');
const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

function ErrorLine({ error }) {
  return error ? <p role="alert" className="m-0 text-sm font-bold text-danger [overflow-wrap:anywhere]">{error}</p> : null;
}

function useAction(mutationFn, onDone) {
  const queryClient = useQueryClient();
  const [error, setError] = useState('');
  const mutation = useMutation({
    mutationFn,
    onSuccess: () => {
      // The credit note changes what the deal owes, so every money read refetches.
      queryClient.invalidateQueries();
      onDone();
    },
    onError: (e) => setError(e.message || 'ทำรายการไม่สำเร็จ'),
  });
  return { mutation, error, setError };
}

function IssueModal({ ticketId, invoices, vatPercent, onClose }) {
  const [choice, setChoice] = useState(invoices[0] ? invoiceKey(invoices[0]) : 'other');
  const [typed, setTyped] = useState('');
  const [typedAmount, setTypedAmount] = useState('');
  const [reasonCode, setReasonCode] = useState('SHORT');
  const [reasonText, setReasonText] = useState('');
  const [lines, setLines] = useState(() => [emptyLine()]);
  const picked = invoices.find((v) => invoiceKey(v) === choice) ?? null;
  const gone = choice !== 'other' && !picked;
  const net = lines.reduce((sum, l) => sum + round2((Number(l.quantity) || 0) * (Number(l.unitPrice) || 0)), 0);
  const total = round2(net + round2((net * vatPercent) / 100));
  const { mutation, error, setError } = useAction(() => api.creditNotes.create(ticketId, {
    invoiceKind: picked?.kind ?? 'OTHER',
    invoiceNumber: picked?.number ?? typed.trim(),
    invoiceAmount: picked || !typedAmount ? null : typedAmount,
    reasonCode,
    reasonText: reasonText.trim(),
    lines: lines.map((l) => ({ ...l, description: l.description.trim() })),
  }), onClose);
  const setLine = (index, field, value) => {
    setError('');
    setLines((all) => all.map((l, i) => (i === index ? { ...l, [field]: value } : l)));
  };
  const complete = (picked || (choice === 'other' && typed.trim())) && reasonText.trim()
    && lines.every((l) => l.description.trim() && Number(l.quantity) > 0 && Number(l.unitPrice) > 0);
  return (
    <Modal title="ออกใบลดหนี้" subtitle="ยอดที่ลูกค้าต้องชำระจะลดตามใบนี้" onClose={onClose}>
      <div className="grid gap-3">
        <FormField label="ใบแจ้งหนี้ / ใบกำกับที่ลดหนี้" htmlFor="cn-invoice">
          <select id="cn-invoice" value={choice} onChange={(e) => setChoice(e.target.value)}>
            {gone ? <option value={choice}>เอกสารที่เลือกถูกเปลี่ยนแล้ว เลือกใหม่</option> : null}
            {invoices.map((v) => <option key={invoiceKey(v)} value={invoiceKey(v)}>{`${v.number} · ${formatMoney(v.amount)}`}</option>)}
            <option value="other">พิมพ์เลขที่เอง</option>
          </select>
        </FormField>
        {choice === 'other' ? (<>
          <FormField label="เลขที่ใบแจ้งหนี้ / ใบกำกับ" htmlFor="cn-invoice-typed">
            <input id="cn-invoice-typed" value={typed} maxLength={60} onChange={(e) => { setTyped(e.target.value); setError(''); }} />
          </FormField>
          <FormField label="ยอดตามใบนั้น (ไม่บังคับ)" htmlFor="cn-invoice-amount" hint="ใส่แล้วใบลดหนี้จะแสดงยอดเดิมและยอดที่ถูกต้อง">
            <input id="cn-invoice-amount" inputMode="decimal" className="tabular-nums" value={typedAmount}
              onChange={(e) => { setTypedAmount(digits(e.target.value)); setError(''); }} />
          </FormField>
        </>) : null}
        <FormField label="สาเหตุ" htmlFor="cn-reason">
          <select id="cn-reason" value={reasonCode} onChange={(e) => setReasonCode(e.target.value)}>
            {Object.entries(CREDIT_REASON).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
          </select>
        </FormField>
        <FormField label="รายละเอียด" htmlFor="cn-reason-text">
          <textarea id="cn-reason-text" rows={2} maxLength={500} value={reasonText} placeholder="เช่น กระเบื้องแตก 3 แผ่น"
            onChange={(e) => { setReasonText(e.target.value); setError(''); }} />
        </FormField>
        {lines.map((line, i) => (
          <fieldset key={i} className="m-0 grid gap-2 rounded-md border border-border p-3">
            <legend className="px-1 text-sm font-bold">{`รายการที่ ${i + 1}`}</legend>
            <FormField label="สินค้า" htmlFor={`cn-desc-${i}`}>
              <input id={`cn-desc-${i}`} value={line.description} maxLength={300} onChange={(e) => setLine(i, 'description', e.target.value)} />
            </FormField>
            <div className="grid grid-cols-3 gap-2">
              <FormField label="จำนวน" htmlFor={`cn-qty-${i}`}>
                <input id={`cn-qty-${i}`} className="w-full min-w-0 tabular-nums" inputMode="decimal" value={line.quantity} onChange={(e) => setLine(i, 'quantity', digits(e.target.value))} />
              </FormField>
              <FormField label="หน่วย" htmlFor={`cn-unit-${i}`}>
                <input id={`cn-unit-${i}`} className="w-full min-w-0" value={line.unit} maxLength={20} onChange={(e) => setLine(i, 'unit', e.target.value)} />
              </FormField>
              <FormField label="ราคา/หน่วย" htmlFor={`cn-price-${i}`}>
                <input id={`cn-price-${i}`} className="w-full min-w-0 tabular-nums" inputMode="decimal" value={line.unitPrice} onChange={(e) => setLine(i, 'unitPrice', digits(e.target.value))} />
              </FormField>
            </div>
            {lines.length > 1 ? <Button type="button" variant="text" className="min-h-11 justify-self-start" onClick={() => setLines((all) => all.filter((_, n) => n !== i))}>ลบรายการ</Button> : null}
          </fieldset>
        ))}
        <Button type="button" variant="text" className="min-h-11 justify-self-start" onClick={() => setLines((all) => [...all, emptyLine()])}>+ เพิ่มรายการ</Button>
        <p className="m-0 text-md font-extrabold tabular-nums">{`ยอดลดหนี้รวม${vatPercent ? ' VAT' : ''} ${formatMoney(total)}`}</p>
        <ErrorLine error={error} />
        <Button type="button" className="min-h-11" loading={mutation.isPending} disabled={!complete} onClick={() => mutation.mutate()}>ออกใบลดหนี้</Button>
      </div>
    </Modal>
  );
}

function RefundModal({ note, refundable, onClose }) {
  const [amount, setAmount] = useState(() => Number(refundable).toFixed(2));
  const [date, setDate] = useState(() => bangkokTodayIso());
  const [memo, setMemo] = useState('');
  const [dateError, setDateError] = useState('');
  // The limit can drop while the dialog is open; say so before anyone transfers the old amount.
  const over = Number(amount) > refundable + 0.001;
  const { mutation, error, setError } = useAction(
    () => api.creditNotes.refund(note.id, { amount, refundedOn: date, note: memo.trim() }), onClose);
  return (
    <Modal title={`บันทึกคืนเงิน ${note.docNumber}`} subtitle="โอนคืนลูกค้าก่อน แล้วบันทึกที่นี่" onClose={onClose}>
      <div className="grid gap-3">
        <FormField label="ยอดที่คืน (บาท)" htmlFor="cn-refund-amount" hint={`คืนได้ไม่เกิน ${formatMoney(refundable)}`}>
          <input id="cn-refund-amount" inputMode="decimal" className="tabular-nums" value={amount} onChange={(e) => { setAmount(digits(e.target.value)); setError(''); }} />
        </FormField>
        <ErrorLine error={over ? `เกินยอดที่คืนได้ตอนนี้ (${formatMoney(refundable)})` : ''} />
        <FormField label="วันที่คืนเงิน" htmlFor="cn-refund-date">
          <ThaiDateInput id="cn-refund-date" value={date} max={bangkokTodayIso()} onChange={(e) => setDate(e.target.value)} onErrorChange={setDateError} />
        </FormField>
        <FormField label="หมายเหตุ (ไม่บังคับ)" htmlFor="cn-refund-note">
          <input id="cn-refund-note" value={memo} maxLength={300} onChange={(e) => setMemo(e.target.value)} />
        </FormField>
        <ErrorLine error={error} />
        <Button type="button" className="min-h-11" loading={mutation.isPending} disabled={!(Number(amount) > 0) || over || !date || Boolean(dateError)} onClick={() => mutation.mutate()}>บันทึกคืนเงิน</Button>
      </div>
    </Modal>
  );
}

function CancelModal({ note, onClose }) {
  const [reason, setReason] = useState('');
  const { mutation, error, setError } = useAction(() => api.creditNotes.cancel(note.id, reason.trim()), onClose);
  return (
    <Modal title={`ยกเลิกใบลดหนี้ ${note.docNumber}`} onClose={onClose}>
      <div className="grid gap-3">
        <FormField label="เหตุผล" htmlFor="cn-cancel-reason">
          <textarea id="cn-cancel-reason" rows={2} maxLength={500} value={reason} onChange={(e) => { setReason(e.target.value); setError(''); }} />
        </FormField>
        <ErrorLine error={error} />
        <Button type="button" className="min-h-11" loading={mutation.isPending} disabled={!reason.trim()} onClick={() => mutation.mutate()}>ยกเลิกใบลดหนี้</Button>
      </div>
    </Modal>
  );
}

/** A deal's credit notes, on the finance deal page and the sales deal page (money tab). */
export function CreditNotes({ ticketId, user }) {
  const [modal, setModal] = useState(null);
  const reader = ['sales', 'sales_manager', 'account', 'ceo'].includes(user?.role);
  const query = useQuery({
    queryKey: queryKeys.creditNotes(ticketId),
    queryFn: () => api.creditNotes.list(ticketId),
    enabled: reader,
    retry: false,
  });
  const data = query.data;
  const notes = data?.creditNotes ?? [];
  if (reader && query.isError && !data) {
    return (
      <section className={CARD}>
        <ErrorLine error="โหลดใบลดหนี้ไม่สำเร็จ" />
        <Button type="button" variant="secondary" className="min-h-11" onClick={() => query.refetch()}>ลองอีกครั้ง</Button>
      </section>
    );
  }
  // Nothing to show to someone who cannot issue one.
  if (!reader || !data || (!notes.length && !data.canManage)) return null;
  const refundable = Number(data.refundable ?? 0);
  // The note as it is now, not as it was when the dialog opened.
  const open = modal?.note ? notes.find((n) => n.id === modal.note.id) ?? modal.note : null;
  return (
    <section aria-labelledby="credit-notes-title" className={CARD}>
      <h2 id="credit-notes-title" className="m-0 text-lg font-extrabold">ใบลดหนี้</h2>
      {refundable > 0 ? <p className="m-0 text-sm font-bold text-warning-dark">{`รับเงินเกินยอดที่ต้องชำระ ${formatMoney(refundable)} รอคืนลูกค้า`}</p> : null}
      {notes.length ? (
        <ul className="m-0 grid list-none divide-y divide-border p-0">
          {notes.map((n) => {
            const issued = n.status === 'ISSUED';
            return (
              <li key={n.id} className="grid gap-1 py-3" data-testid="credit-note">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-md font-bold tabular-nums">{`${n.docNumber} · −${formatMoney(n.totalAmount)}`}</span>
                  <StatusBadge tone={issued ? 'success' : 'neutral'}>{issued ? 'ออกแล้ว' : 'ยกเลิก'}</StatusBadge>
                </div>
                <span className="text-sm [overflow-wrap:anywhere]">{`${CREDIT_REASON[n.reasonCode] ?? n.reasonCode}: ${n.reasonText}`}</span>
                {n.lines.map((l, i) => (
                  <span key={i} className="text-sm text-text-muted [overflow-wrap:anywhere]">{`${l.description} ${Number(l.quantity)} ${l.unit} × ${Number(l.unitPrice).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 })}`}</span>
                ))}
                <span className="text-sm text-text-muted">{`อ้างถึง ${n.invoiceNumber} · ${formatThaiDate(n.createdAt)} · ${n.createdByName ?? ''}`}</span>
                {Number(n.refundedAmount) > 0 ? <span className="text-sm font-bold">{`คืนเงินแล้ว ${formatMoney(n.refundedAmount)}`}</span> : null}
                {!issued && n.cancelReason ? <span className="text-sm text-text-muted [overflow-wrap:anywhere]">{`เหตุผลที่ยกเลิก: ${n.cancelReason}`}</span> : null}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <a className={LINK} href={api.creditNotes.fileUrl(n.id)} target="_blank" rel="noreferrer">เปิด PDF</a>
                  {data.canManage && issued && refundable > 0 && Number(n.totalAmount) > Number(n.refundedAmount) ? <Button type="button" variant="text" className="min-h-11" onClick={() => setModal({ kind: 'refund', note: n })}>บันทึกคืนเงิน</Button> : null}
                  {data.canManage && issued && !(Number(n.refundedAmount) > 0) ? <Button type="button" variant="text" className="min-h-11" onClick={() => setModal({ kind: 'cancel', note: n })}>ยกเลิก</Button> : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : <p className="m-0 text-sm text-text-muted">ยังไม่มีใบลดหนี้</p>}
      {data.canManage ? <Button type="button" variant="secondary" className="min-h-11" onClick={() => setModal({ kind: 'issue' })}>ออกใบลดหนี้</Button> : null}
      {query.isError ? <ErrorLine error="โหลดใบลดหนี้ล่าสุดไม่สำเร็จ ยอดที่เห็นอาจไม่ใช่ปัจจุบัน" /> : null}
      {modal?.kind === 'issue' ? <IssueModal ticketId={ticketId} invoices={data.invoices} vatPercent={Number(data.vatPercent)} onClose={() => setModal(null)} /> : null}
      {modal?.kind === 'refund' && open?.status === 'ISSUED' ? <RefundModal note={open} refundable={Math.max(0, Math.min(refundable, Number(open.totalAmount) - Number(open.refundedAmount)))} onClose={() => setModal(null)} /> : null}
      {modal?.kind === 'cancel' ? <CancelModal note={modal.note} onClose={() => setModal(null)} /> : null}
    </section>
  );
}
