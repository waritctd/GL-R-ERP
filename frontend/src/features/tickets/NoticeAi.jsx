import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import { bangkokTodayIso, formatThaiDate } from '../../utils/format.js';
import { invalidateDealDocuments } from '../documentChain/documentChain.js';
import { holdsAllSalesDocumentsGrant } from './dealOwnership.js';
import { SlipAiBlock } from '../paymentSlips/MoneyKind.jsx';

// S9 (spec 0015, AC-13 / AC-14): the Express AI number on a notice and the "ทำใน Express แล้ว" tick on a received payment.

/** Who sees the controls: accounting, the CEO and Sales Support (an all-sales-documents grant holder). A UI hint only;
 * the server refuses everyone else with its own message. */
export function canActOnAi(user) {
  return user?.role === 'account' || holdsAllSalesDocumentsGrant(user);
}

/** The amber chip, same look as สลิปรอยืนยัน. Shown on a notice that has an AI number and no confirmed money. */
export function AiAwaitingChip({ notice }) {
  if (!notice?.aiAwaitingMoney) return null;
  return (
    <span className="inline-block rounded-full bg-warning-bg px-2 py-px text-xs font-bold text-warning" data-testid="ai-awaiting-chip">
      ออก AI แล้ว รอรับเงิน
    </span>
  );
}

/** "AI: <number> · <date>" text, for read-only lists. */
export function aiText(notice) {
  if (!notice?.aiNumber) return null;
  return `AI: ${notice.aiNumber}${notice.aiDate ? ` · ${formatThaiDate(notice.aiDate)}` : ''}`;
}

/** One small secondary line under a notice or payment row: the AI number, the chip, and (for who may act, on an ISSUED notice)
 * the แก้ AI / ใส่เลข AI button. `kind`: 'deposit' | 'remaining' | 'receipt' (a payment with no notice, spec 0037). */
export function NoticeAiLine({ kind, notice, ticketId, user, showToast }) {
  const [open, setOpen] = useState(false);
  const text = aiText(notice);
  const canEdit = (kind === 'receipt' || notice?.status === 'ISSUED') && canActOnAi(user);
  if (!notice || (!text && !canEdit)) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-secondary" data-testid={`notice-ai-${kind}`}>
      {text ? <span>{text}</span> : null}
      <AiAwaitingChip notice={notice} />
      {notice.aiAttachmentId ? (
        <a className="font-bold text-info" href={api.attachments.fileUrl(notice.aiAttachmentId)} target="_blank" rel="noreferrer">ดูไฟล์ AI</a>
      ) : null}
      {canEdit ? (
        <button type="button" className="font-bold text-info" onClick={() => setOpen(true)}>{text ? 'แก้ AI' : 'ใส่เลข AI'}</button>
      ) : null}
      {open ? <NoticeAiDialog kind={kind} notice={notice} ticketId={ticketId} showToast={showToast} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

/** The record sheet. {@code title}/{@code fieldLabel} default to the deal page's wording; {@code onSaved} lets a list outside the deal page refresh. */
export function NoticeAiDialog({ kind, notice, ticketId, receiptId = null, showToast, onClose, onSaved, title = 'เลข AI จาก Express', fieldLabel = 'เลข AI' }) {
  const queryClient = useQueryClient();
  // Spec 0038 AC-6: the name and address the sender gave on the slip this payment was confirmed from.
  const slips = useQuery({
    enabled: receiptId != null,
    queryKey: queryKeys.paymentSlips({ ticketId, status: 'CONFIRMED' }),
    queryFn: () => api.paymentSlips.list({ ticketId, status: 'CONFIRMED' }).then((r) => r.slips ?? []),
    retry: false,
  });
  const slip = slips.data?.find((s) => s.receiptId === receiptId && s.moneyKind === 'DEPOSIT');
  const [aiNumber, setAiNumber] = useState(notice.aiNumber ?? '');
  const [aiDate, setAiDate] = useState(notice.aiDate ?? bangkokTodayIso());
  const [otherJobs, setOtherJobs] = useState([]);
  const [file, setFile] = useState(null);
  const [keptId, setKeptId] = useState(notice.aiAttachmentId ?? null);
  const save = useMutation({
    mutationFn: async (body) => {
      let next = body;
      if (body.aiNumber && file) {
        const { attachment } = await api.attachments.upload(ticketId, file, 'AI_DOCUMENT');
        setKeptId(attachment.id); // a failed save then retries with the same file, not a second copy
        setFile(null);
        next = { ...body, attachmentId: attachment.id };
      }
      if (kind === 'receipt') return api.tickets.saveReceiptAi(notice.id, next);
      return kind === 'deposit' ? api.tickets.saveDepositNoticeAi(notice.id, next) : api.tickets.saveRemainingInvoiceAi(notice.id, next);
    },
    onSuccess: (res, body) => {
      invalidateDealDocuments(queryClient, ticketId);
      onSaved?.();
      queryClient.invalidateQueries({ queryKey: queryKeys.ticketPath(ticketId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.ticketAttachments(ticketId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.ticketPayments(ticketId) });
      const others = res.otherJobs ?? [];
      if (!body.aiNumber || others.length === 0) {
        showToast?.('success', body.aiNumber ? 'บันทึกเลข AI แล้ว' : 'ล้างเลข AI แล้ว');
        onClose();
      } else {
        showToast?.('success', 'บันทึกเลข AI แล้ว');
        setOtherJobs(others);
      }
    },
    onError: (err) => showToast?.('error', err.message || 'บันทึกเลข AI ไม่สำเร็จ'),
  });
  const submit = (clear) => save.mutate({ aiNumber: clear ? '' : aiNumber.trim(), aiDate: aiDate || bangkokTodayIso(), attachmentId: clear ? null : keptId });
  return (
    <Modal
      title={title} size="sm" onClose={onClose} testId="notice-ai-dialog"
      footer={otherJobs.length ? <Button type="button" variant="primary" onClick={onClose}>ปิด</Button> : (
        <>
          {notice.aiNumber ? <Button type="button" variant="secondary" disabled={save.isPending} onClick={() => submit(true)}>ล้างเลข AI</Button> : null}
          <Button type="button" variant="secondary" onClick={onClose}>ยกเลิก</Button>
          <Button type="button" variant="primary" disabled={save.isPending || !aiNumber.trim()} onClick={() => submit(false)}>บันทึก</Button>
        </>
      )}
    >
      {otherJobs.length ? (
        <p role="status" className="m-0 text-sm text-warning" data-testid="notice-ai-other-jobs">
          เลข AI นี้อยู่ในงานอื่นแล้ว: {otherJobs.map((j) => j.displayCode).join(', ')}
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          {slip ? <SlipAiBlock slip={slip} /> : null}
          <label className="flex flex-col gap-1 text-sm font-bold text-text">
            {fieldLabel}
            <input type="text" maxLength={60} value={aiNumber} onChange={(e) => setAiNumber(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-bold text-text">
            วันที่
            <ThaiDateInput value={aiDate} onChange={(e) => setAiDate(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 text-sm font-bold text-text">
            ไฟล์จาก Express (ไม่บังคับ)
            <input type="file" accept="application/pdf,image/jpeg,image/png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
          {keptId && !file ? (
            <p className="m-0 flex flex-wrap gap-x-3 text-sm">
              <a className="font-bold text-info" href={api.attachments.fileUrl(keptId)} target="_blank" rel="noreferrer">ดูไฟล์ที่แนบไว้</a>
              <button type="button" className="font-bold text-danger" onClick={() => setKeptId(null)}>เอาไฟล์ออก</button>
            </p>
          ) : null}
        </div>
      )}
    </Modal>
  );
}

/** A payment row's Express controls: its own AI number (spec 0037; hidden when a tax invoice or a numbered notice covers it)
 * beside the tick. */
export function ReceiptExpress({ receipt, ticketId, user, showToast }) {
  const own = !receipt.aiSuperseded && (receipt.aiNumber || receipt.aiOpen);
  return (
    <div className={own && receipt.aiNumber ? 'flex flex-col gap-1' : 'flex flex-wrap items-center gap-x-3 gap-y-1'}>
      {own ? (
        <NoticeAiLine kind="receipt" ticketId={ticketId} user={user} showToast={showToast}
          notice={{ id: receipt.receiptId, aiNumber: receipt.aiNumber, aiDate: receipt.aiDate, aiAttachmentId: receipt.aiAttachmentId }} />
      ) : null}
      <ExpressDoneTick receipt={receipt} ticketId={ticketId} user={user} showToast={showToast} />
    </div>
  );
}

/** The tick on a received-payment row. `receipt` is a PaymentReceiptDto (expressDoneAt / expressDoneByName). Shows the
 * state to everyone who reads the row; the control only to who may act. {@code onChanged} lets a list outside the deal
 * page refresh itself (S8's รับเงินแล้ว tab). */
export function ExpressDoneTick({ receipt, ticketId, user, showToast, onChanged }) {
  const queryClient = useQueryClient();
  const done = Boolean(receipt.expressDoneAt);
  const toggle = useMutation({
    mutationFn: () => (done ? api.tickets.clearReceiptExpressDone(receipt.receiptId) : api.tickets.setReceiptExpressDone(receipt.receiptId)),
    onSuccess: () => {
      if (ticketId != null) queryClient.invalidateQueries({ queryKey: queryKeys.ticketPayments(ticketId) });
      onChanged?.();
    },
    onError: (err) => showToast?.('error', err.message || 'บันทึกไม่สำเร็จ'),
  });
  const canAct = canActOnAi(user);
  if (!done && !canAct) return null;
  return (
    <small className="flex flex-wrap items-center gap-x-2 text-2xs text-text-muted" data-testid="express-done">
      {canAct ? (
        <label className="inline-flex items-center gap-1.5 font-bold text-text-secondary">
          <input type="checkbox" checked={done} disabled={toggle.isPending} onChange={() => toggle.mutate()} />
          ทำใน Express แล้ว
        </label>
      ) : <span className="font-bold text-text-secondary">ทำใน Express แล้ว</span>}
      {done ? <span>โดย {receipt.expressDoneByName || '-'} · {formatThaiDate(receipt.expressDoneAt)}</span> : null}
    </small>
  );
}
