/* Tokens only. Step 3 for the invoice issuer (phone design M16): attach the issued tax invoice (an Express PDF), check
 * what the system read from it (or type it when it could not), then confirm. Confirming marks the round invoiced and tells
 * the warehouse it may deliver; it records no money. A PAID proof goes to account as a waiting slip (boards IS01–IS06). */
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../api/index.js';
import { queryKeys } from '../../../api/queryKeys.js';
import { Button } from '../../../components/common/Button.jsx';
import { ConfirmDialog } from '../../../components/common/ConfirmDialog.jsx';
import { Icon } from '../../../components/common/Icon.jsx';
import { Modal } from '../../../components/common/Modal.jsx';
import { ThaiDateInput } from '../../../components/common/ThaiDateInput.jsx';
import { useIsMobile } from '../../../hooks/useIsMobile.js';
import { PhoneActionBar } from '../../../components/layout/PhoneShell.jsx';
import { bangkokTodayIso, formatMoney, formatThaiDate } from '../../../utils/format.js';
import { BuyerMismatchWarning } from './BuyerMismatchWarning.jsx';
import { differsFrom, fileSizeText, MAX_UPLOAD_BYTES, openAttachedFile, PAYMENT_STATES, paymentStateLabel, PICK_SOURCE_LABELS, slipTexts } from './deliveryRound.js';

const AMOUNT = /^\d+(\.\d{1,2})?$/;
export const amountOf = (text) => String(text ?? '').replace(/,/g, '').trim();

/** A total as typed: a plain non-negative number (0 is real, the deposit covers the round), at most 2 decimals. */
export const isAmount = (text) => AMOUNT.test(amountOf(text));

/** What is wrong with the three values, or null: the reason the confirm button stays off. */
export function invoiceFormProblem({ number, date, total }) {
  if (!number.trim() || number.trim().length > 60) return 'กรอกเลขที่ใบกำกับ (ไม่เกิน 60 ตัวอักษร)';
  if (!date) return 'เลือกวันที่ของใบกำกับ';
  if (date > bangkokTodayIso()) return 'วันที่ใบกำกับต้องไม่เป็นวันในอนาคต';
  if (!isAmount(total)) return 'กรอกยอดรวมเป็นตัวเลขที่ไม่ติดลบ';
  return null;
}

/** One attached file shown inline in the review (PDF in a frame, image as is), with a link to open it full screen. */
function ReviewFile({ file, label, icon, testId, mobile }) {
  const [src, setSrc] = useState(null);
  const [failed, setFailed] = useState(false);
  const { attachmentId } = file;
  useEffect(() => {
    let url = null;
    let live = true;
    api.attachments.fileBlob(attachmentId).then((blob) => {
      if (!live) return;
      url = URL.createObjectURL(blob);
      setSrc(url);
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [attachmentId]);
  const isPdf = file.mimeType === 'application/pdf' || /\.pdf$/i.test(file.fileName || '');
  const height = mobile ? 'h-[480px]' : 'h-[560px]';
  const [openError, setOpenError] = useState(null);
  const open = openAttachedFile(api.attachments.fileUrl(attachmentId), () => api.attachments.fileBlob(attachmentId), setOpenError);
  const openLink = <a href={api.attachments.fileUrl(attachmentId)} target="_blank" rel="noreferrer" className="text-sm" onClick={open}>เปิดเต็มจอ</a>;
  return (
    <figure className="m-0 flex min-w-0 flex-col gap-2" data-testid={testId}>
      <figcaption className="flex items-center gap-2">
        <Icon name={icon} size={18} className="flex-none text-text-muted" />
        <span className="flex min-w-0 flex-1 flex-col">
          <b className="text-sm">{label}</b>
          <small className="truncate text-xs text-text-muted">{[file.fileName, fileSizeText(file.fileSize)].filter(Boolean).join(' · ')}</small>
        </span>
        {openLink}
      </figcaption>
      <div className={`${height} overflow-hidden rounded-md border border-border bg-surface-muted`}>
        {failed ? <p className="m-3 text-sm text-text-muted">แสดงไฟล์ไม่ได้ {openLink}</p>
          : !src ? <p className="m-3 text-sm text-text-muted">กำลังโหลดไฟล์…</p>
            : isPdf ? <iframe title={label} src={src} className="h-full w-full border-0" />
              : <img alt={label} src={src} className="h-full w-full object-contain" />}
      </div>
      {openError ? <p role="alert" className="m-0 text-sm text-danger">{openError}</p> : null}
    </figure>
  );
}

function ReviewSheet({ values, invoiceable, paymentState, file, proof, pending, error, onConfirm, onClose }) {
  const mobile = useIsMobile();
  const showProof = paymentState === 'PAID' && proof;
  const row = (label, value, extra = {}) => (
    <div className="flex justify-between gap-3" data-testid={extra.testId}><dt className="text-text-muted">{label}</dt><dd className={`m-0 text-right ${extra.plain ? '' : 'font-bold'} ${extra.num ? 'tabular-nums' : ''}`}>{value}</dd></div>
  );
  const details = (
    <dl className="m-0 flex flex-col gap-2 text-base">
      {row('เลขที่ใบกำกับ', values.number.trim())}
      {row('วันที่', formatThaiDate(values.date))}
      {row('ยอดรวม รวม VAT', formatMoney(amountOf(values.total)), { num: true })}
      {invoiceable != null ? row('ออกใบกำกับได้อีก', formatMoney(invoiceable), { testId: 'invoiceable-line', plain: true, num: true }) : null}
      {paymentState ? row('การรับเงิน', paymentStateLabel(paymentState)) : null}
      {paymentState === 'PAID' ? row('สลิป', proof ? 'แนบแล้ว' : 'ไม่ได้แนบ', { testId: 'confirm-proof-line' }) : null}
    </dl>
  );
  const note = <p className="m-0 text-sm text-text-secondary">ตรวจว่าเลขที่ วันที่ และยอดตรงกับไฟล์ เมื่อยืนยันแล้วจะลบไฟล์และเปลี่ยนสลิปไม่ได้ ส่วนไฟล์ใบกำกับยังเปลี่ยนได้ภายหลัง คลังจะได้รับแจ้งว่าส่งของได้ ยอดเงินบันทึกเมื่อฝ่ายบัญชียืนยันรับเงินจากสลิป</p>;
  const errorLine = error ? <p role="alert" className="m-0 text-center text-sm text-danger" data-testid="invoice-confirm-error">{error}</p> : null;
  const go = (
    <Button type="button" variant="primary" className="w-full" disabled={pending} data-testid="invoice-confirm-go" onClick={onConfirm}>
      {pending ? 'กำลังบันทึก…' : 'ยืนยันและแจ้งคลัง'}
    </Button>
  );
  const invoiceFigure = file ? <ReviewFile file={file} label="ใบกำกับภาษี" icon="fileText" testId="review-invoice-file" mobile={mobile} /> : null;
  const proofFigure = showProof ? <ReviewFile file={proof} label="สลิป" icon="image" testId="review-proof-file" mobile={mobile} /> : null;
  return (
    <Modal
      size="lg"
      title={mobile ? 'ตรวจก่อนยืนยัน' : 'ตรวจไฟล์ก่อนยืนยันใบกำกับภาษี'}
      closeLabel="กลับไปแก้"
      onClose={pending ? () => {} : onClose}
      testId="invoice-confirm-sheet"
      footer={mobile ? <div className="flex w-full flex-col gap-1">{errorLine}{go}</div> : undefined}
    >
      {mobile ? (
        <div className="flex flex-col gap-4">
          <div className="rounded-md border border-border bg-surface p-3">{details}</div>
          {invoiceFigure}
          {proofFigure}
          {note}
        </div>
      ) : (
        <div className="flex gap-5">
          <div className="grid min-w-0 flex-1 gap-4" style={{ gridTemplateColumns: showProof ? '3fr 2fr' : '1fr' }}>
            {invoiceFigure}
            {proofFigure}
          </div>
          <aside className="flex w-[300px] flex-none flex-col gap-3 border-l border-border pl-5">
            <h4 className="m-0 text-[0.8125rem] font-bold text-text-secondary">ข้อมูลที่จะยืนยัน</h4>
            {details}
            {note}
            {errorLine}
            {go}
            <Button type="button" variant="secondary" className="w-full" disabled={pending} onClick={() => onClose()}>กลับไปแก้</Button>
          </aside>
        </div>
      )}
    </Modal>
  );
}

/** Asks before removing an attached file; the delete itself runs in the caller. */
function RemoveFileDialog({ target, busy, onConfirm, onCancel }) {
  const isInvoice = target?.kind === 'INVOICE';
  return (
    <ConfirmDialog
      open={Boolean(target)}
      tone="danger"
      title={isInvoice ? 'ลบใบกำกับภาษี?' : 'ลบสลิป?'}
      message={target ? `${target.fileName} จะถูกลบออกจากคำขอนี้ แนบไฟล์ใหม่ได้ก่อนยืนยันใบกำกับ` : ''}
      confirmLabel="ลบไฟล์"
      cancelLabel="ยกเลิก"
      busy={busy}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

/** The buyer to type into Express (the round's tax invoice customer, spec 0014): each value has its own copy button. */
function BuyerCard({ round, dealName }) {
  const [copied, setCopied] = useState(null);
  const copy = async (key, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
    } catch {
      setCopied('failed');
    }
  };
  const rows = [['name', 'ชื่อผู้ซื้อ', round.customerName], ['taxId', 'เลขผู้เสียภาษี', round.taxId], ['branch', 'สาขา', round.branch],
    ['address', 'ที่อยู่', round.customerAddress]];
  return (
    <div className="flex flex-col gap-1 rounded-md border border-border bg-surface px-4 py-3" data-testid="invoice-buyer">
      <h4 className="m-0 text-[0.8125rem] font-bold text-text-secondary">ออกใบกำกับภาษีในชื่อ</h4>
      {round.invoiceCustomerSource ? (
        <p className="m-0 text-xs text-text-muted" data-testid="invoice-buyer-source">ฝ่ายขายเลือกจาก {PICK_SOURCE_LABELS[round.invoiceCustomerSource]}</p>
      ) : null}
      {rows.map(([key, label, value]) => (
        <div key={key} className="flex min-h-12 items-center justify-between gap-3">
          <span className="flex min-w-0 flex-col">
            <small className="text-xs text-text-muted">{label}</small>
            <b className="text-base [overflow-wrap:anywhere]" data-testid={`invoice-buyer-${key}`}>{value || '—'}</b>
          </span>
          <Button type="button" variant="secondary" className="min-h-11 shrink-0" disabled={!value} aria-label={`คัดลอก${label}`} data-testid={`invoice-buyer-copy-${key}`} onClick={() => copy(key, value)}>
            {copied === key ? 'คัดลอกแล้ว' : 'คัดลอก'}
          </Button>
        </div>
      ))}
      {copied === 'failed' ? <p role="alert" className="m-0 text-sm text-danger">คัดลอกไม่สำเร็จ เลือกข้อความแล้วคัดลอกเอง</p> : null}
      {differsFrom(round.customerName, dealName) ? (
        <p className="m-0 rounded-md bg-warning-bg px-3 py-2 text-sm text-warning" data-testid="invoice-buyer-differs">ชื่อนี้ต่างจากลูกค้าของงาน ({dealName})</p>
      ) : null}
      {round.customerFromDeal ? <p className="m-0 text-xs text-text-muted" data-testid="invoice-buyer-from-deal">ใบเสนอราคานี้ไม่ได้ระบุลูกค้า ใช้ลูกค้าของงานแทน</p> : null}
    </div>
  );
}

/** A wrong name found by the issuer goes back to sales, who alone pick it (spec 0014). Nothing is deleted. */
function ReturnToSales({ roundId, onDone, showToast, busy = false }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const send = useMutation({
    mutationFn: () => api.deliveryRequests.sendBackForwarded(roundId, { reason: reason.trim() }),
    onSuccess: () => {
      showToast?.('success', 'ส่งกลับให้ฝ่ายขายแล้ว ฝ่ายขายได้รับแจ้งพร้อมเหตุผล');
      setOpen(false);
      onDone();
    },
    onError: (e) => { if (e?.status === 409) onDone(); },
  });
  return (
    <>
      <Button type="button" variant="text" className="min-h-12 w-full" data-testid="issuer-return" disabled={busy} onClick={() => { send.reset(); setOpen(true); }}>ส่งกลับให้ฝ่ายขาย</Button>
      {open ? (
        <Modal
          title="ส่งกลับให้ฝ่ายขาย"
          testId="issuer-return-sheet"
          onClose={send.isPending ? () => {} : () => setOpen(false)}
          footer={(
            <div className="flex w-full flex-col gap-1">
              {send.isError ? <p role="alert" className="m-0 text-center text-sm text-danger">{send.error?.message || 'ส่งกลับไม่สำเร็จ'}</p> : null}
              <Button type="button" variant="primary" className="w-full" data-testid="issuer-return-go" disabled={!reason.trim() || send.isPending} onClick={() => send.mutate()}>
                {send.isPending ? 'กำลังส่งกลับ…' : 'ส่งกลับให้ฝ่ายขาย'}
              </Button>
              <Button type="button" variant="text" className="min-h-12 w-full" disabled={send.isPending} onClick={() => setOpen(false)}>ยกเลิก</Button>
            </div>
          )}
        >
          <label className="flex flex-col gap-1 text-sm font-bold text-text-secondary">
            เหตุผลที่ส่งกลับ
            <textarea className="min-h-24 w-full rounded-md border border-border-input bg-surface px-3 py-2 text-base font-normal" maxLength={300} value={reason}
              placeholder="เช่น ลูกค้าแจ้งเปลี่ยนชื่อในใบกำกับ ให้ฝ่ายขายเลือกใหม่" onChange={(e) => setReason(e.target.value)} />
          </label>
          <p className="mt-3 text-sm text-text-secondary">คำขอนี้กลับไปเป็น &quot;ส่งกลับแก้ไข&quot; ฝ่ายขายเปลี่ยนชื่อแล้วส่งมาใหม่ได้ ไฟล์ที่แนบไว้ไม่ถูกลบ</p>
        </Modal>
      ) : null}
    </>
  );
}

/** `round`: a FORWARDED round the viewer may issue (viewer.canIssue). */
/** `primary`: false when another round of the order is also waiting on this viewer; its action then sits on the card as a secondary button. */
export function TaxInvoiceStep({ round, ticketId, dealName = null, showToast, invoiceable = null, primary = true, pinActions = true, pinToShell = false, heading = true }) {
  const queryClient = useQueryClient();
  const pickerRef = useRef(null);
  const file = round.files.find((f) => f.kind === 'INVOICE') ?? null;
  // PDFs the rep or Sales Support attached earlier: the issuer may use one instead of uploading it again.
  const attachedPdfs = round.files.filter((f) => f.kind === 'OTHER' && f.mimeType === 'application/pdf');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState(null);
  // null until a file was read in this visit; { readOk } after.
  const [readOk, setReadOk] = useState(null);
  const fromRep = file && readOk !== true && round.files.some((f) => f.kind === 'OTHER' && f.fileName === file.fileName);
  const [totalWeak, setTotalWeak] = useState(false);
  const [mismatch, setMismatch] = useState(null);
  const [number, setNumber] = useState('');
  const [date, setDate] = useState('');
  const [total, setTotal] = useState('');
  const [paymentState, setPaymentState] = useState('');
  const [proofBusy, setProofBusy] = useState(false);
  const [proofError, setProofError] = useState(null);
  const [proofNote, setProofNote] = useState(null);
  const proofRef = useRef(null);
  const proof = round.files.find((f) => f.kind === 'PAYMENT_PROOF') ?? null;
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmError, setConfirmError] = useState(null);
  const [removeTarget, setRemoveTarget] = useState(null);
  const [removing, setRemoving] = useState(false);
  const mobile = useIsMobile();

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.deliveryRequests(ticketId) });
    queryClient.invalidateQueries({ queryKey: ['notifications'] });
    queryClient.invalidateQueries({ queryKey: queryKeys.ticketPayments(ticketId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.ticketDetail(ticketId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.invoiceQueue() });
    queryClient.invalidateQueries({ queryKey: queryKeys.issuedInvoices() });
  };

  const upload = (picked) => {
    if (!picked) return;
    if (picked.size > MAX_UPLOAD_BYTES) {
      setUploadError('ไฟล์มีขนาดใหญ่เกินไป (สูงสุด 10 MB)');
      return;
    }
    attach(() => api.deliveryRequests.attachTaxInvoice(round.id, picked));
  };

  // Both a fresh upload and "use an attached file" end the same way: read what the system found, then refresh.
  const attach = async (run) => {
    setUploadError(null);
    setUploading(true);
    try {
      const res = await run();
      setReadOk(Boolean(res.readOk));
      setTotalWeak(Boolean(res.totalWeak));
      setMismatch(res.buyerMismatch ?? null);
      // What was typed survives replacing the file with one that reads nothing.
      if (res.read?.invoiceNumber) setNumber(res.read.invoiceNumber);
      if (res.read?.invoiceDate) setDate(res.read.invoiceDate);
      if (res.read?.total != null) setTotal(String(res.read.total));
      refresh();
    } catch (e) {
      setUploadError(e?.message || 'อัปโหลดไม่สำเร็จ');
    } finally {
      setUploading(false);
    }
  };

  // Optional, never needed to confirm. Before the confirm it is record only; on a confirmed invoice it goes to account as a slip.
  const uploadProof = async (picked) => {
    if (!picked) return;
    setProofError(null);
    setProofNote(null);
    if (picked.size > MAX_UPLOAD_BYTES) {
      setProofError('ไฟล์มีขนาดใหญ่เกินไป (สูงสุด 10 MB)');
      return;
    }
    setProofBusy(true);
    try {
      const res = await api.deliveryRequests.attachPaymentProof(round.id, picked, round.invoiceIssuance);
      if (res?.slip) setProofNote(slipTexts[res.slip] ?? slipTexts.NONE);
      refresh();
    } catch (e) {
      setProofError(e?.message || 'อัปโหลดไม่สำเร็จ');
      refresh(); // a stale `invoiceIssuance` reloads, so the next try carries the current one
    } finally {
      setProofBusy(false);
    }
  };

  const removeFile = async () => {
    const target = removeTarget;
    setRemoving(true);
    try {
      await api.attachments.delete(target.attachmentId);
      if (target.kind === 'INVOICE') { setReadOk(null); setTotalWeak(false); setMismatch(null); }
      setRemoveTarget(null);
      refresh();
    } catch (e) {
      // ConfirmDialog has no error slot: close it and show the message beside the file.
      (target.kind === 'INVOICE' ? setUploadError : setProofError)(e?.message || 'ลบไฟล์ไม่สำเร็จ');
      setRemoveTarget(null);
      refresh();
    } finally {
      setRemoving(false);
    }
  };

  const confirm = useMutation({
    mutationFn: () => api.deliveryRequests.confirmInvoice(round.id, {
      invoiceNumber: number.trim(), invoiceDate: date, total: Number(amountOf(total)), ...(paymentState ? { paymentState } : {}),
    }),
    onSuccess: () => { setConfirmOpen(false); refresh(); },
    onError: (e) => {
      setConfirmError(e?.message || 'ยืนยันไม่สำเร็จ');
      // 409: another confirm got there first or the round moved on; the screen refreshes behind the sheet.
      if (e?.status === 409) refresh();
    },
  });

  // A confirm during a proof upload would unmount this step and swallow the upload's error.
  const isZero = isAmount(total) && Number(amountOf(total)) === 0;
  const problem = proofBusy ? 'กำลังอัปโหลดสลิป รอสักครู่'
    : !file ? 'แนบไฟล์ใบกำกับภาษีก่อน' : invoiceFormProblem({ number, date, total });
  // On the round page the one primary round pins its confirm above the phone tabs (board IV2). Deal pages pin their
  // own bar, so there it just sits in the card.
  const pinned = primary && pinActions && pinToShell;
  const Actions = pinned ? PhoneActionBar : 'div';
  const fieldClass = 'min-h-12 w-full rounded-md border border-border-input bg-surface px-3 text-base';

  return (
    <section className="flex flex-col gap-3" data-testid="tax-invoice-step">
      {heading ? (
        <h3 className="m-0 px-1 text-[0.8125rem] font-bold text-text-secondary">
          ใบกำกับภาษีที่ออกแล้ว
          {file || proof ? <span className="ml-2 text-xs font-normal text-text-muted">ลบหรือเปลี่ยนไฟล์ได้จนกว่าจะยืนยัน</span> : null}
        </h3>
      ) : null}
      {round.customerName ? <BuyerCard round={round} dealName={dealName} /> : null}
      {file ? (
        <div className="flex min-h-14 items-center gap-3 rounded-md border border-border bg-surface px-4 py-2" data-testid="invoice-file">
          <Icon name="fileText" size={20} />
          <a href={api.attachments.fileUrl(file.attachmentId)} target="_blank" rel="noreferrer" className="flex min-h-12 min-w-0 flex-1 flex-col justify-center text-text no-underline" data-testid="invoice-open">
            <b className="truncate text-[0.9375rem]">{file.fileName}</b>
            <small className="text-xs text-text-muted">{['แนบแล้ว · เปิดดู', fileSizeText(file.fileSize)].filter(Boolean).join(' · ')}</small>
          </a>
          <Button type="button" variant="text" className="min-h-12" disabled={uploading} data-testid="invoice-replace" onClick={() => pickerRef.current?.click()}>แนบไฟล์อื่น</Button>
          <Button type="button" variant="danger" className={`${mobile ? 'min-h-12' : ''} gap-1`} disabled={uploading || proofBusy || removing} data-testid="invoice-remove" onClick={() => setRemoveTarget({ kind: 'INVOICE', ...file })}>
            <Icon name="trash" size={16} />
            ลบ
          </Button>
        </div>
      ) : (
        <>
          {attachedPdfs.length > 0 ? (
            <div className="flex flex-col gap-2 rounded-md border border-border bg-surface px-4 py-3" data-testid="invoice-attached-list">
              <h4 className="m-0 text-[0.8125rem] font-bold text-text-secondary">ใช้ไฟล์ที่แนบมา</h4>
              {attachedPdfs.map((f) => (
                <div key={f.attachmentId} className="flex min-h-12 items-center gap-3">
                  <Icon name="fileText" size={18} className="flex-none text-text-muted" />
                  <a href={api.attachments.fileUrl(f.attachmentId)} target="_blank" rel="noreferrer" className="flex min-h-12 min-w-0 flex-1 flex-col justify-center text-text no-underline" data-testid={`invoice-attached-open-${f.attachmentId}`}>
                    <b className="truncate text-sm">{f.fileName}</b>
                    <small className="text-xs text-text-muted">{['เปิดดู', f.uploadedByName, fileSizeText(f.fileSize)].filter(Boolean).join(' · ')}</small>
                  </a>
                  <Button type="button" variant="secondary" className="min-h-12 shrink-0" disabled={uploading} data-testid={`invoice-use-${f.attachmentId}`}
                    onClick={() => attach(() => api.deliveryRequests.attachTaxInvoiceFromAttachment(round.id, f.attachmentId))}>ใช้ไฟล์นี้</Button>
                </div>
              ))}
            </div>
          ) : null}
          <Button type="button" variant="secondary" className="min-h-12 w-full gap-2 border-dashed" disabled={uploading} data-testid="invoice-attach" onClick={() => pickerRef.current?.click()}>
            <Icon name="paperclip" size={18} />
            {uploading ? 'กำลังอ่านไฟล์…' : attachedPdfs.length > 0 ? 'หรือแนบไฟล์ใหม่ (PDF)' : 'แนบใบกำกับภาษี (PDF)'}
          </Button>
        </>
      )}
      <input
        ref={pickerRef}
        type="file"
        accept="application/pdf,.pdf"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        data-testid="invoice-file-input"
        onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }}
      />
      {uploadError ? <p role="alert" className="m-0 px-1 text-sm text-danger" data-testid="invoice-upload-error">{uploadError}</p> : null}

      {file ? (
        <>
          <BuyerMismatchWarning mismatch={mismatch} />
          {readOk !== null || fromRep ? (
            <p role="status" className={`m-0 rounded-md px-3 py-2 text-sm ${readOk && !totalWeak && !fromRep ? 'bg-success-bg text-success' : 'bg-warning-bg text-warning'}`} data-testid="invoice-read-hint">
              {fromRep ? 'ไฟล์นี้เป็นไฟล์ที่ฝ่ายขายแนบ ไม่ใช่ใบกำกับภาษี? กด "แนบไฟล์อื่น" เพื่อแนบใบกำกับภาษี' : !readOk ? 'อ่านจากไฟล์ไม่ได้ กรอกเอง' : totalWeak ? 'อ่านจากไฟล์ให้แล้ว กรุณาตรวจยอด' : 'อ่านจากไฟล์ให้แล้ว ตรวจและแก้ได้ก่อนยืนยัน'}
            </p>
          ) : null}
          <div className="flex flex-col gap-3 rounded-md border border-border bg-surface p-4">
            <label className="flex flex-col gap-1 text-sm font-bold text-text-secondary">
              เลขที่ใบกำกับ
              <input className={fieldClass} value={number} maxLength={60} autoComplete="off" data-testid="invoice-number" onChange={(e) => setNumber(e.target.value)} />
            </label>
            <div className="flex flex-col gap-1 text-sm font-bold text-text-secondary">
              <label htmlFor="invoice-date">วันที่</label>
              <ThaiDateInput id="invoice-date" value={date} max={bangkokTodayIso()} onChange={(e) => setDate(e.target.value)} />
            </div>
            <label className="flex flex-col gap-1 text-sm font-bold text-text-secondary">
              <span>ยอดรวม <span className="font-normal text-text-muted">รวม VAT</span>{invoiceable != null ? <span className="font-normal text-text-muted" data-testid="invoiceable-hint"> · ออกใบกำกับได้อีก {formatMoney(invoiceable)}</span> : null}</span>
              <input className={`${fieldClass} text-right font-bold tabular-nums`} value={total} inputMode="decimal" autoComplete="off" data-testid="invoice-total" onChange={(e) => setTotal(e.target.value)} />
            </label>
          </div>
          {round.expected ? (
            <div className="rounded-md border border-border bg-surface px-4 py-3 text-sm" data-testid="invoice-expected">
              <b className="block text-base">ยอดที่คาดไว้ {formatMoney(round.expected.amount)}</b>
              <span className="text-text-muted">มูลค่าของคำขอนี้{formatMoney(round.expected.goodsValue)} · หักส่วนมัดจำ {formatMoney(round.expected.depositShare)}</span>
              {Number(amountOf(total)) > 0 && Math.abs(Number(amountOf(total)) - Number(round.expected.amount)) > 1 ? (
                <p role="status" className="m-0 mt-2 rounded-md bg-warning-bg px-3 py-2 text-warning" data-testid="invoice-expected-mismatch">
                  ยอดที่กรอกไม่ตรงกับยอดที่คาดไว้ กรุณาตรวจสอบ ยืนยันได้ถ้ายอดตามใบกำกับถูกต้อง
                </p>
              ) : null}
              {isZero && Number(round.expected.depositShare) > 0 ? (
                <p role="status" className="m-0 mt-2 rounded-md bg-success-bg px-3 py-2 text-success" data-testid="invoice-zero-covered">
                  ใบกำกับนี้หักมัดจำครบ ยอดรวม 0.00 ยืนยันได้ ไม่ต้องแนบสลิป
                </p>
              ) : null}
            </div>
          ) : null}
          <div className="flex flex-col gap-2 rounded-md border border-border bg-surface p-4" data-testid="payment-state-box">
            <label className="flex flex-col gap-1 text-sm font-bold text-text-secondary">
              การรับเงิน <span className="font-normal text-text-muted">ไม่บังคับ · ถ้ารับเงินแล้ว แนบสลิป ระบบจะส่งให้ฝ่ายบัญชียืนยัน</span>
              <select className={fieldClass} value={paymentState} data-testid="payment-state" onChange={(e) => setPaymentState(e.target.value)}>
                <option value="">ไม่ระบุ</option>
                {PAYMENT_STATES.map((s) => <option key={s.code} value={s.code}>{s.label}</option>)}
              </select>
            </label>
            {isZero ? <p className="m-0 text-sm text-text-muted" data-testid="invoice-zero-no-slip">ไม่มีเงินต้องรับเพิ่ม ระบบจะไม่ส่งสลิปให้ฝ่ายบัญชี</p> : null}
            {paymentState === 'PAID' ? (
              <>
                {proof ? (
                  <div className="flex min-h-12 items-center gap-3" data-testid="payment-proof-file">
                    <Icon name="image" size={18} className="flex-none text-text-muted" />
                    <a href={api.attachments.fileUrl(proof.attachmentId)} target="_blank" rel="noreferrer" className="flex min-w-0 flex-1 flex-col text-text no-underline">
                      <b className="truncate text-sm">{proof.fileName}</b>
                      <small className="text-xs text-text-muted">{['แนบแล้ว', fileSizeText(proof.fileSize), 'ส่งให้ฝ่ายบัญชีเมื่อยืนยัน'].filter(Boolean).join(' · ')}</small>
                    </a>
                    <Button type="button" variant="text" className="min-h-12" disabled={proofBusy} data-testid="payment-proof-attach" onClick={() => proofRef.current?.click()}>
                      {proofBusy ? 'กำลังอัปโหลด…' : 'เปลี่ยน'}
                    </Button>
                    <Button type="button" variant="danger" className={`${mobile ? 'min-h-12' : ''} gap-1`} disabled={uploading || proofBusy || removing} data-testid="payment-proof-remove" onClick={() => setRemoveTarget({ kind: 'PAYMENT_PROOF', ...proof })}>
                      <Icon name="trash" size={16} />
                      ลบ
                    </Button>
                  </div>
                ) : (
                  <>
                    <p role="status" className="m-0 flex items-start gap-2 text-sm text-text-muted" data-testid="payment-proof-hint">
                      <Icon name="info" size={16} className="mt-0.5 flex-none" />
                      <span>ฝ่ายบัญชีต้องใช้สลิปเพื่อบันทึกรับเงิน แนบก่อนยืนยันใบกำกับ หลังยืนยันแล้วแนบเพิ่มที่นี่ไม่ได้</span>
                    </p>
                    <Button type="button" variant="secondary" className="min-h-12 w-full gap-2" disabled={proofBusy} data-testid="payment-proof-attach" onClick={() => proofRef.current?.click()}>
                      <Icon name="paperclip" size={18} />
                      {proofBusy ? 'กำลังอัปโหลด…' : 'แนบสลิป'}
                    </Button>
                    <small className="text-center text-xs text-text-muted">รูป JPG, PNG หรือ PDF</small>
                  </>
                )}
                <input ref={proofRef} type="file" accept="application/pdf,image/jpeg,image/png" className="sr-only" tabIndex={-1} aria-hidden="true" data-testid="payment-proof-input"
                  onChange={(e) => { uploadProof(e.target.files?.[0]); e.target.value = ''; }} />
                {proofError ? <p role="alert" className="m-0 text-sm text-danger">{proofError}</p> : null}
                {proofNote ? <p role="status" className="m-0 text-sm text-text-muted">{proofNote}</p> : null}
              </>
            ) : null}
          </div>
          <p className="m-0 px-1 text-sm text-text-muted">เมื่อยืนยัน คลังจะได้รับแจ้งว่าส่งของได้ ยอดเงินจะบันทึกเมื่อฝ่ายบัญชียืนยันรับเงินจากสลิป</p>
        </>
      ) : null}

      <Actions className={pinned ? 'sticky bottom-0 z-10 -mx-1 flex flex-col gap-1 border-t border-border bg-surface px-1 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-3' : 'flex flex-col gap-1'} data-testid="invoice-actions">
        {problem ? <p role="status" className="m-0 text-center text-sm text-text-secondary" data-testid="invoice-blocked">{problem}</p> : null}
        <Button type="button" variant={primary ? 'primary' : 'secondary'} className="w-full" disabled={Boolean(problem) || uploading} data-testid="invoice-confirm" onClick={() => { setConfirmError(null); setConfirmOpen(true); }}>
          ตรวจไฟล์และยืนยัน
        </Button>
      </Actions>
      <ReturnToSales roundId={round.id} onDone={refresh} showToast={showToast} busy={uploading || proofBusy} />
      {confirmOpen ? (
        <ReviewSheet
          values={{ number, date, total }}
          invoiceable={invoiceable}
          paymentState={paymentState}
          file={file}
          proof={proof}
          pending={confirm.isPending}
          error={confirmError}
          onConfirm={() => confirm.mutate()}
          onClose={() => setConfirmOpen(false)}
        />
      ) : null}
      <RemoveFileDialog target={removeTarget} busy={removing} onConfirm={removeFile} onCancel={() => setRemoveTarget(null)} />
    </section>
  );
}
