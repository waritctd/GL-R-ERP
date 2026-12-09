/* Tokens only. "ส่งของ": the delivery rounds of one order (phone designs M10 and M14). Self-contained: it takes the
 * deal's id and reads its own rounds, so the warehouse and issuer slices can mount it where they need it. The round's
 * four numbered steps, the request the rep sends (DeliveryRequestSheet), the warehouse's review actions, the invoice
 * issuer's TaxInvoiceStep, the delivery record (RecordDeliverySheet, M17/M18: sales or any warehouse staff, only against
 * an INVOICED round), and finished rounds folded away.
 */
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../../api/index.js';
import { queryKeys } from '../../../api/queryKeys.js';
import { Button, buttonVariants } from '../../../components/common/Button.jsx';
import { Icon } from '../../../components/common/Icon.jsx';
import { PhoneActionBar } from '../../../components/layout/PhoneShell.jsx';
import { cn } from '../../../utils/cn.js';
import { useIsDesktop, useIsMobile } from '../../../hooks/useIsMobile.js';
import { RemainingInvoiceDialog } from '../RemainingInvoiceDialog.jsx';
import { DeliveryRequestSheet } from './DeliveryRequestSheet.jsx';
import { ForwardSheet } from './ForwardSheet.jsx';
import { RoundInvoiceReplace } from './ReplaceInvoiceFile.jsx';
import { ShipStatusRow } from './ShipStatusSheet.jsx';
import { RoundDeliveryCards } from './RoundDeliveryCards.jsx';
import { RecordDeliverySheet } from './RecordDeliverySheet.jsx';
import { SendBackSheet } from './SendBackSheet.jsx';
import { TaxInvoiceStep } from './TaxInvoiceStep.jsx';
import { VoidInvoiceSheet } from './VoidInvoiceSheet.jsx';
import { canRequestDelivery, deliveryRoundsQueryOptions, isDelivered, openRoundsOf, requestActionLabel } from './deliveryRoundsQuery.js';
import { fileCaption, MAX_UPLOAD_BYTES, paymentStateLabel, useFileOpener, returnReasonText, returnedByLabel, ROUND_STEPS, roundQtyText, stepState, thaiDateTime } from './deliveryRound.js';
import { PhoneFileIcon } from '../../../components/common/phone.jsx';
import { formatThaiDate, formatMoney } from '../../../utils/format.js';

const OPEN = ['DRAFT', 'SENT', 'RETURNED', 'FORWARDED'];

function Step({ index, state, label, caption, pill, action = null }) {
  return (
    <li
      data-testid={`round-step-${index + 1}`}
      data-state={state}
      aria-current={state === 'now' ? 'step' : undefined}
      className="flex min-h-14 items-start gap-3 px-4 py-3"
    >
      <span
        className={cn(
          'grid size-7 shrink-0 place-items-center rounded-full text-sm font-bold',
          state === 'done' && 'bg-success text-surface',
          state === 'now' && 'bg-primary text-surface',
          state === 'todo' && 'border border-border-input bg-surface text-text-muted',
        )}
      >
        {state === 'done' ? <Icon name="check" size={16} /> : index + 1}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <b className={cn('text-base', state === 'todo' ? 'text-text-secondary' : 'text-text')}>{label}</b>
        {caption ? <small className="text-xs text-text-muted">{caption}</small> : null}
      </span>
      {action}
      {pill ? <span className="self-start rounded-full bg-warning-bg px-2.5 py-0.5 text-xs font-bold text-warning">{pill}</span> : null}
    </li>
  );
}

// `phone` (M16, M17): a finished step shows its time only.
function stepCaption(round, index, warehouse, phone) {
  const state = stepState(round.status, index);
  const who = (name) => (phone ? null : name);
  if (index === 0) {
    if (state === 'done') return [who(round.requestedByName), thaiDateTime(round.sentAt)].filter(Boolean).join(' · ');
    return round.status === 'RETURNED' ? `${returnedByLabel(round)}ให้แก้ไขเอกสาร` : ROUND_STEPS[0].hint;
  }
  if (index === 1 && state === 'now') return warehouse && round.viewer?.canReview ? 'รอคุณตรวจ' : 'รอคลังตรวจเอกสาร';
  if (index === 2 && state === 'now') return round.viewer?.canIssue ? 'รอคุณแนบใบกำกับที่ออกแล้ว' : 'รอผู้ออกใบกำกับภาษี';
  if (index === 2 && state === 'done') {
    return [who(round.invoice?.invoicedByName), thaiDateTime(round.invoice?.invoicedAt),
      // Only an invoice confirmed before 2026-12-05 recorded money itself.
      Number(round.invoice?.recordedAmount) > 0 ? 'บันทึกรับเงินแล้ว' : round.invoice?.slipSent ? 'ส่งหลักฐานให้ฝ่ายบัญชีแล้ว' : null].filter(Boolean).join(' · ');
  }
  if (index === 3 && state === 'now') return 'ฝ่ายขายหรือเจ้าหน้าที่คลังบันทึกได้';
  // M16: the issuer's own step 3 leaves step 4 bare.
  if (phone && index === 3 && round.viewer?.canIssue) return null;
  return state === 'done' && index === 1 && round.forwardedByName
    ? [who(round.forwardedByName), thaiDateTime(round.forwardedAt)].filter(Boolean).join(' · ')
    : ROUND_STEPS[index].hint;
}

/** `warehouse`: the warehouse's own view of a SENT or FORWARDED round: it may add files, and take back its own while SENT.
 * `proof`: { ticketId } when the viewer may add proof of delivery to an INVOICED round, also after it is delivered. */
function RoundFiles({ round, warehouse = null, foldOthers = false, proof = null }) {
  const queryClient = useQueryClient();
  const [openFile, openError] = useFileOpener();
  const pickerRef = useRef(null);
  const [uploading, setUploading] = useState([]);
  const [errors, setErrors] = useState([]);
  const canProve = Boolean(proof) && round.status === 'INVOICED';
  const canAttach = canProve || (Boolean(warehouse) && ['SENT', 'FORWARDED'].includes(round.status));
  // The issuer's own step shows the file it is about to confirm; listing it twice would only confuse.
  const files = round.viewer?.canIssue ? round.files.filter((f) => f.kind !== 'INVOICE') : round.files;
  const [showOthers, setShowOthers] = useState(false);
  const invoiceFile = foldOthers ? files.find((f) => f.kind === 'INVOICE') ?? null : null;
  const others = invoiceFile ? files.length - 1 : 0;
  const shown = invoiceFile && !showOthers ? [invoiceFile] : invoiceFile ? [invoiceFile, ...files.filter((f) => f !== invoiceFile)] : files;
  const refresh = () => {
    const ticketId = warehouse?.ticketId ?? proof?.ticketId;
    queryClient.invalidateQueries({ queryKey: queryKeys.deliveryRequests(ticketId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.ticketAttachments(ticketId) }); // the deal's ไฟล์ count
  };
  const remove = useMutation({
    mutationFn: (attachmentId) => api.attachments.delete(attachmentId),
    onSuccess: refresh,
    onError: (e) => setErrors([e?.message || 'เอาไฟล์ออกไม่สำเร็จ']),
  });
  const upload = async (fileList) => {
    setErrors([]);
    for (const file of Array.from(fileList ?? [])) {
      if (file.size > MAX_UPLOAD_BYTES) {
        setErrors((prev) => [...prev, `${file.name}: ไฟล์มีขนาดใหญ่เกินไป (สูงสุด 10 MB)`]);
        continue;
      }
      setUploading((prev) => [...prev, file.name]);
      try {
        await api.deliveryRequests.addFile(round.id, file);
      } catch (e) {
        setErrors((prev) => [...prev, `${file.name}: ${e?.message || 'อัปโหลดไม่สำเร็จ'}`]);
      } finally {
        setUploading((prev) => prev.filter((name) => name !== file.name));
      }
    }
    refresh();
  };
  if (files.length === 0 && !canAttach) return null;
  return (
    <section className="flex flex-col gap-2" data-testid="round-files">
      <h3 className="m-0 flex items-baseline justify-between px-1 text-[0.8125rem] font-bold text-text-secondary">
        เอกสารของรอบนี้ <span className="font-normal text-text-muted">{files.length} ไฟล์</span>
      </h3>
      {files.length > 0 ? (
        <ul className="m-0 list-none divide-y divide-border-subtle overflow-hidden rounded-md border border-border bg-surface p-0">
          {shown.map((file) => {
            const removable = Boolean(warehouse) && round.status === 'SENT' && file.kind !== 'SYSTEM_DOC' && file.uploadedById === warehouse.userId;
            return (
              <li key={file.attachmentId} className="flex items-center">
                <a
                  href={api.attachments.fileUrl(file.attachmentId)}
                  onClick={openFile(api.attachments.fileUrl(file.attachmentId), () => api.attachments.fileBlob(file.attachmentId))}
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-4 py-2 text-text no-underline"
                >
                  <PhoneFileIcon name={file.mimeType?.startsWith('image/') ? 'image' : 'fileText'} tone={file === invoiceFile ? 'ok' : 'neutral'} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <b className="truncate text-[0.9375rem]">{file === invoiceFile && round.invoice?.number ? `ใบกำกับภาษี ${round.invoice.number}` : file.fileName}</b>
                    <small className="text-xs text-text-muted">{file === invoiceFile ? `ผู้ออกใบกำกับแนบ · ${file.mimeType?.startsWith('image/') ? 'รูปภาพ' : 'PDF'}` : fileCaption(file)}</small>
                  </span>
                  {removable ? null : <Icon name="chevronRight" size={18} />}
                </a>
                {removable ? (
                  <Button
                    type="button"
                    variant="icon"
                    className="mr-2 border-0"
                    aria-label={`เอา ${file.fileName} ออก`}
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(file.attachmentId)}
                  >
                    <Icon name="close" size={18} />
                  </Button>
                ) : null}
              </li>
            );
          })}
          {others > 0 && !showOthers ? (
            <li>
              <button type="button" data-testid="round-files-more" onClick={() => setShowOthers(true)}
                className="flex min-h-14 w-full cursor-pointer items-center gap-3 border-0 bg-transparent px-4 py-2 text-left font-[inherit] text-text">
                <PhoneFileIcon />
                <span className="flex min-w-0 flex-1 flex-col">
                  <b className="text-[0.9375rem]">ไฟล์อื่นอีก {others} ไฟล์</b>
                  <small className="text-xs text-text-muted">ใบเสนอราคา ใบขอซื้อ สลิป และอื่น ๆ</small>
                </span>
                <Icon name="chevronRight" size={18} />
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}
      {uploading.map((name) => <p key={name} className="m-0 px-1 text-sm text-text-muted" aria-busy="true">{name} · กำลังอัปโหลด…</p>)}
      {openError ? <p role="alert" className="m-0 px-1 text-sm text-danger">{openError}</p> : null}
      {errors.map((message) => <p key={message} role="alert" className="m-0 px-1 text-sm text-danger">{message}</p>)}
      {canAttach ? (
        <>
          <Button
            type="button"
            variant="secondary"
            className="min-h-12 w-full gap-2 border-dashed"
            disabled={uploading.length > 0}
            data-testid="warehouse-attach"
            onClick={() => pickerRef.current?.click()}
          >
            <Icon name="plus" size={18} />
            {canProve ? 'แนบหลักฐานการส่งมอบ' : 'แนบไฟล์เพิ่ม'}
          </Button>
          <input
            ref={pickerRef}
            type="file"
            accept=".pdf,image/*,.xls,.xlsx"
            multiple
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            data-testid="warehouse-file-input"
            onChange={(e) => { upload(e.target.files); e.target.value = ''; }}
          />
        </>
      ) : null}
    </section>
  );
}

/** `warehouse`: { ticketId, userId } on the warehouse's own screen. */
// The warehouse's plan for this round: what sales tells the customer. A delivered round shows its delivery instead.
function TripPlan({ trip }) {
  if (!trip || trip.state === 'DELIVERED') return null;
  if (trip.state !== 'PLANNED') {
    return <p role="status" className="m-0 rounded-md border border-border bg-warning-bg px-3 py-2 text-sm text-warning-dark" data-testid="trip-plan">เลื่อนส่ง · รอจัดรอบส่งใหม่</p>;
  }
  return (
    <div role="status" className="rounded-md border border-border bg-surface px-3 py-2 text-sm" data-testid="trip-plan">
      <span className="block text-text-muted">จะส่งถึงลูกค้า</span>
      <b className="block text-lg">{formatThaiDate(trip.deliveryDate)}</b>
      <b className="block">{trip.route}</b>
      {[trip.timeSlot, trip.vehicle, trip.note].filter(Boolean).map((text) => <span key={text} className="block text-text-muted">{text}</span>)}
    </div>
  );
}

// `issuing` (IV2): the host shows the round's summary card, so no heading, steps or buyer line here.
// `rail` (desktop IR6): the three delivery cards go in a 400px right rail beside the round.
// `bare` (RV2): the round's row above already shows the status line.
function OpenRound({ round, orderLabel, proof = null, warehouse = null, onVoid = null, onRecord = null, issuing = false, onBill = null, ticketId, rail = false, bare = false }) {
  const isPhone = useIsMobile();
  const [filesOpen, setFilesOpen] = useState(false);
  // M16: on the issuer's phone the round's files wait behind step 2's ดูไฟล์.
  const filesBehindStep = isPhone && !warehouse && !issuing && Boolean(round.viewer?.canIssue)
    && round.files.some((f) => f.kind !== 'INVOICE');
  const otherCount = round.files.filter((f) => f.kind !== 'INVOICE').length;
  // M17: on a phone the round's goods sit under its four steps. Listed from the moment the request is sent (#94).
  const sent = !['DRAFT', 'RETURNED'].includes(round.status);
  const lines = sent && round.lines.length > 0 ? (
    <ul className="m-0 list-none divide-y divide-border-subtle overflow-hidden rounded-md border border-border bg-surface p-0" data-testid="round-lines">
      {round.lines.map((line) => (
        <li key={line.itemId} className="flex items-start justify-between gap-3 px-4 py-2">
          <span className="min-w-0 flex-1 text-[0.9375rem] font-bold [overflow-wrap:anywhere]">{line.description}</span>
          <span className="shrink-0 text-sm tabular-nums text-text-secondary">
            {round.status !== 'INVOICED' || (isPhone && !Number(line.deliveredQty || 0))
              ? <b className="text-text">{Number(line.coveredQty).toLocaleString('en-US')} {line.unit}</b>
              : <>ส่งแล้ว {Number(line.deliveredQty || 0).toLocaleString('en-US')} / {Number(line.coveredQty).toLocaleString('en-US')} {line.unit}</>}
          </span>
        </li>
      ))}
    </ul>
  ) : null;
  const cards = !issuing && round.status !== 'DRAFT' ? <RoundDeliveryCards round={round} /> : null;
  const railed = rail && cards;
  const body = (
    <section className="flex min-w-0 flex-col gap-2" data-testid="open-round">
      {issuing || bare ? null : <ShipStatusRow round={round} ticketId={ticketId} orderLabel={orderLabel} editableDate={Boolean(warehouse)} />}
      {round.customerPickup ? (
        <p role="status" className="m-0 rounded-md border border-border bg-surface px-3 py-2 text-sm" data-testid="pickup-plan">
          <b className="block text-base">{round.status === 'INVOICED' ? 'รอลูกค้ามารับ' : 'ลูกค้ามารับเอง'}</b>
          {round.status === 'INVOICED' && round.requestedDate ? <span className="text-text-muted">วันที่ลูกค้าจะมารับ {formatThaiDate(round.requestedDate)}</span> : null}
        </p>
      ) : <TripPlan trip={round.trip} />}
      {!issuing && !round.customerPickup && round.requestedDate && round.trip?.state !== 'PLANNED' ? <p className="m-0 text-sm text-text-muted">ต้องการให้ส่ง {formatThaiDate(round.requestedDate)}</p> : null}
      {round.status === 'INVOICED' ? (
        <div role="status" className="flex items-start gap-2 rounded-md border border-success bg-success-bg px-3 py-2 text-sm text-text" data-testid="invoiced-callout">
          {isPhone ? <Icon name="check" size={18} className="mt-0.5 flex-none text-success" /> : null}
          <div className="min-w-0">
          <b className="block text-base">ออกใบกำกับแล้ว ส่งของได้</b>
          {round.invoice?.number ? (
            <span>ใบกำกับ <b className="font-mono">{round.invoice.number}</b>{round.invoice.total != null ? ` · ${formatMoney(round.invoice.total)}` : ''}</span>
          ) : null}
          {round.invoice?.paymentState ? (
            <span className="block" data-testid="payment-state">
              {paymentStateLabel(round.invoice.paymentState)}
              {(() => {
                const proof = round.files.find((f) => f.kind === 'PAYMENT_PROOF');
                if (proof) return <> · <a href={api.attachments.fileUrl(proof.attachmentId)} target="_blank" rel="noreferrer" className="font-bold text-primary" data-testid="payment-proof-link">หลักฐานการรับเงิน</a></>;
                return round.invoice.paymentState === 'PAID' && !(Number(round.invoice.recordedAmount) > 0) ? ' · ไม่ได้แนบหลักฐาน' : null;
              })()}
            </span>
          ) : null}
          {/* Board IS07: where the money now goes. An invoice confirmed before 2026-12-05 recorded money itself. */}
          {round.invoice?.slipSent ? (
            <span className="block text-text-secondary" data-testid="slip-sent-line">ส่งหลักฐานให้ฝ่ายบัญชีแล้ว</span>
          ) : round.invoice?.paymentState === 'PAID' && !(Number(round.invoice.recordedAmount) > 0)
            && !round.files.some((f) => f.kind === 'PAYMENT_PROOF') ? (
            <span className="block text-text-secondary" data-testid="slip-missing-line">ฝ่ายขายส่งสลิปให้ฝ่ายบัญชีได้ที่แท็บเงิน</span>
          ) : round.invoice?.paymentState === 'PAID' && !(Number(round.invoice.recordedAmount) > 0) ? (
            <span className="block text-text-secondary" data-testid="slip-not-sent-line">ไม่ได้ส่งสลิปซ้ำ ฝ่ายบัญชีมีสลิปรอยืนยันหรือรับเงินครบแล้ว</span>
          ) : null}
          </div>
        </div>
      ) : null}
      {sent && Number(round.laterQty || 0) > 0 ? (
        <p className="m-0 rounded-md border border-warning-border bg-warning-bg px-3 py-2 text-sm text-text" data-testid="round-partial">
          <b>ส่งบางส่วน</b> · เหลือรอบหลัง {Number(round.laterQty).toLocaleString('en-US')} {round.lines[0]?.unit ?? ''}
        </p>
      ) : null}
      {isPhone ? null : lines}
      {issuing ? null : (
        <ol className="m-0 list-none divide-y divide-border-subtle overflow-hidden rounded-md border border-border bg-surface p-0">
          {ROUND_STEPS.map((step, index) => (
            <Step
              key={step.key}
              index={index}
              state={stepState(round.status, index)}
              label={index === 0 && stepState(round.status, 0) === 'done' ? 'ฝ่ายขายส่งเรื่อง' : step.label}
              caption={filesBehindStep && index === 1
                ? [stepCaption(round, index, false, true), `${otherCount} ไฟล์`].filter(Boolean).join(' · ')
                : stepCaption(round, index, Boolean(warehouse), isPhone && !warehouse)}
              action={filesBehindStep && index === 1 ? (
                <button type="button" aria-expanded={filesOpen} data-testid="round-step-files" onClick={() => setFilesOpen((v) => !v)}
                  className="min-h-11 shrink-0 cursor-pointer self-center border-0 bg-transparent px-1 font-[inherit] text-sm font-bold text-primary">ดูไฟล์</button>
              ) : null}
              pill={(index === 1 && warehouse && round.viewer?.canReview) || (index === 2 && round.viewer?.canIssue) ? 'ถึงคิวคุณ' : null}
            />
          ))}
        </ol>
      )}
      {isPhone && lines ? <h3 className="m-0 px-1 text-[0.8125rem] font-bold text-text-secondary">สินค้าของรอบนี้</h3> : null}
      {isPhone ? lines : null}
      {railed ? null : cards}
      {round.status === 'RETURNED' && returnReasonText(round) ? (
        <div role="status" className="flex flex-col gap-2 rounded-md border border-warning-border bg-warning-bg px-3 py-2 text-sm text-text" data-testid="returned-reason">
          <p className="m-0"><b>{returnedByLabel(round)}:</b> {returnReasonText(round)}</p>
        </div>
      ) : null}
      {round.status !== 'DRAFT' && round.note ? (
        <div className="rounded-md border border-border bg-surface px-4 py-3" data-testid="round-note">
          <small className="block text-xs font-bold text-text-secondary">หมายเหตุจากฝ่ายขาย</small>
          <p className="m-0 mt-1 whitespace-pre-wrap text-base">{round.note}</p>
        </div>
      ) : null}
      {round.status !== 'DRAFT' && (!filesBehindStep || filesOpen)
        ? <RoundFiles round={round} warehouse={warehouse} proof={proof} foldOthers={isPhone && !warehouse && round.status === 'INVOICED'} /> : null}
      {onBill && sent ? (
        <Button type="button" variant="secondary" className="min-h-12 w-full" data-testid={`round-invoice-${round.roundNo}`} onClick={() => onBill(round)}>
          ใบแจ้งหนี้ เฉพาะรอบส่งที่ {round.roundNo}
        </Button>
      ) : null}
      {onRecord ? (
        <Button type="button" variant="secondary" className="min-h-12 w-full" data-testid={`record-delivery-secondary-${round.roundNo}`} onClick={() => onRecord(round)}>
          บันทึกการส่งสินค้า รอบส่งที่ {round.roundNo}
        </Button>
      ) : null}
      {round.status === 'INVOICED' && round.viewer?.recordBlockedReason ? (
        <p role="status" className="m-0 rounded-md border border-warning-border bg-warning-bg px-3 py-2 text-sm text-text" data-testid="record-blocked-reason">
          บันทึกการส่งยังไม่ได้: {round.viewer.recordBlockedReason}
        </p>
      ) : null}
      <RoundInvoiceReplace round={round} ticketId={ticketId} />
      {round.status === 'INVOICED' && round.viewer?.canVoid && onVoid ? (
        <Button type="button" variant="text" className="min-h-12 w-full text-danger" data-testid="void-invoice-button" onClick={() => onVoid(round)}>
          ยกเลิกใบกำกับนี้
        </Button>
      ) : null}
      {round.status === 'INVOICED' && !round.viewer?.canVoid && round.viewer?.voidBlockedReason ? (
        <p className="m-0 text-sm text-text-secondary" data-testid="void-blocked-reason">ยกเลิกใบกำกับนี้ไม่ได้: {round.viewer.voidBlockedReason}</p>
      ) : null}
    </section>
  );
  return railed ? (
    <div className="grid items-start gap-5 desktop:grid-cols-[minmax(0,1fr)_400px]" data-testid="round-two-column">
      {body}
      <aside className="flex min-w-0 flex-col gap-5" data-testid="round-rail">{cards}</aside>
    </div>
  ) : body;
}

function PastBody({ round, proof, onBill = null, ticketId }) {
  return (
    <>
      <RoundFiles round={round} proof={proof} />
      <RoundInvoiceReplace round={round} ticketId={ticketId} />
      {onBill && round.status === 'INVOICED' ? (
        <Button type="button" variant="secondary" className="min-h-12 w-full" data-testid={`round-invoice-${round.roundNo}`} onClick={() => onBill(round)}>
          ใบแจ้งหนี้ เฉพาะรอบส่งที่ {round.roundNo}
        </Button>
      ) : null}
    </>
  );
}

function PastRound({ round, proof, onBill = null, ticketId }) {
  const isPhone = useIsMobile();
  const collected = round.customerPickup && round.collected;
  // M10: a delivered round says when; a pickup already does below.
  const deliveredOn = !round.customerPickup && round.collected ? formatThaiDate(round.collected.on) : null;
  const row = (
    <details className="rounded-md border border-border bg-surface" data-testid={`past-round-${round.roundNo}`}>
      <summary className="flex min-h-14 cursor-pointer items-center gap-3 px-4 py-2">
        <span className="flex min-w-0 flex-1 flex-col">
          {isPhone
            ? <b className="text-base">{collected ? 'ลูกค้ารับของแล้ว' : 'ส่งของแล้ว'}</b>
            : <b className="text-base">รอบส่งที่ {round.roundNo} <span className="font-normal text-text-muted">{roundQtyText(round)}</span></b>}
          <small className="text-xs text-text-muted">
            {collected
              ? `${isPhone ? '' : 'ลูกค้ารับของแล้ว · '}${formatThaiDate(round.collected.on)} · โดย ${round.collected.by}`
              : `${isPhone ? '' : `ส่งของแล้ว · ${deliveredOn ? `${deliveredOn} · ` : ''}`}ใบกำกับ ${round.invoice?.number ?? '-'}`}
          </small>
        </span>
        <span className="rounded-full bg-success-bg px-2.5 py-0.5 text-xs font-bold text-success">เสร็จ</span>
      </summary>
      <div className="px-4 pb-3">
        <ShipStatusRow round={round} ticketId={ticketId} />
        <PastBody round={round} proof={proof} onBill={onBill} ticketId={ticketId} />
      </div>
    </details>
  );
  if (!isPhone) return row;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="m-0 flex items-baseline justify-between gap-2 px-1 text-[0.8125rem] font-bold text-text-secondary">
        รอบส่งที่ {round.roundNo} <span className="font-normal text-text-muted">{[roundQtyText(round), deliveredOn].filter(Boolean).join(' · ')}</span>
      </h3>
      {row}
    </section>
  );
}

/**
 * `ticketId`: the order (deal) on screen. `showRequestButton={false}`: the host shows the request action itself (the deal
 * page puts it in its sticky bar) and opens the sheet with `?request=open`.
 * `warehouseUserId`: set on the warehouse's screen (RoundWorkView): it reads no deal, shows no delivered total, and a SENT
 * round gets its review actions: forward (the one primary) or send back with a reason.
 * `dealless`: mounted where the viewer reads no deal (an invoice issuer in RoundWorkView, account's finance page): no
 * deal read, no delivered total, no request button.
 * `hostHasPrimary`: the host (the deal page) owns the one primary action of the view; the panel then draws no primary of
 * its own for recording. `hostRecordRoundId`: the host shows this round's "บันทึกการส่งสินค้า" itself and opens the sheet
 * with `?record=<round id>`; the panel draws no button for that round.
 * `canRecordNoInvoice`: the server advertises recording a delivery to this viewer (the sales side). While goods are still to
 * deliver, the panel then always offers a secondary "บันทึกการส่งโดยยังไม่มีใบกำกับ" (a note/reference is required).
 * `quiet`: a host that only shows the panel when there is something to show (the finance page): nothing at all for an
 * order with no rounds, or when the rounds cannot be read.
 * Whoever holds the issuer grant gets the TaxInvoiceStep on a FORWARDED round (`round.viewer.canIssue`, the server's call).
 */
export function DeliveryRoundsPanel({ ticketId, user = null, showRequestButton = true, hostRecordRoundId = null, hostHasPrimary = false, canRecordNoInvoice = false, onCreateIr, showToast, warehouseUserId = null, dealless = false, quiet = false, pinInvoiceActions = true, hostShowsSummary = false, phoneIncoming = null, multiOrder = false, pinInvoiceToShell = false, canBillRound = false, canAddProof = false, railCards = false, reviewActionsSlot = null }) {
  // Desktop IR6 (the warehouse's round page): the host asks for the cards' rail and gives its header for the review buttons.
  const desk = useIsDesktop();
  const rail = railCards && desk;
  const isPhone = useIsMobile();
  const [searchParams, setSearchParams] = useSearchParams();
  const [localOpen, setLocalOpen] = useState(false);
  const isWarehouse = warehouseUserId != null;
  const readsNoDeal = isWarehouse || dealless;
  const queryClient = useQueryClient();
  const [sendBackFor, setSendBackFor] = useState(null);
  const [forwardFor, setForwardFor] = useState(null);
  const [voiding, setVoiding] = useState(null);
  const [recordFor, setRecordFor] = useState(null);
  const [noInvoiceOpen, setNoInvoiceOpen] = useState(false);
  const [billing, setBilling] = useState(null);
  // RV2: which round rows the viewer opened (true) or closed (false); unset follows the round's own need.
  const [openRows, setOpenRows] = useState({});
  // The last delivery saved from this screen (it stays up after the refetch moves the round on).
  const [doneNotice, setDoneNotice] = useState(null);
  // Why the last warehouse action did not go through: stays up after the refetch hides the review block.
  const [forwardError, setForwardError] = useState(null);
  const [forwardSheetError, setForwardSheetError] = useState(null);
  // Set while the rep is away creating an IR from the sheet: the way back to the same request.
  const [irTrip, setIrTrip] = useState(false);
  const sheetOpen = !readsNoDeal && (localOpen || searchParams.get('request') === 'open');
  const roundsQuery = useQuery(deliveryRoundsQueryOptions(ticketId));
  // Same key as the deal page's own read; fresh for a while, so mounting here never refetches what the page just loaded.
  const ticketQuery = useQuery({
    queryKey: queryKeys.ticketDetail(ticketId),
    queryFn: () => api.tickets.get(ticketId).then((r) => r.ticket),
    enabled: Boolean(ticketId) && !readsNoDeal,
    staleTime: 30_000,
  });

  const forward = useMutation({
    mutationFn: ({ rid, plannedShipDate }) => api.deliveryRequests.forward(rid, plannedShipDate ? { plannedShipDate } : undefined),
    onSuccess: () => {
      setForwardFor(null);
      queryClient.invalidateQueries({ queryKey: queryKeys.deliveryRequests(ticketId) });
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (e) => {
      // A refused ship date (400) stays inside the sheet so it can be corrected; anything else closes it as before.
      if (e?.status === 400) { setForwardSheetError(e.message || 'ส่งต่อไม่สำเร็จ'); return; }
      setForwardFor(null);
      setForwardError(e?.message || 'ส่งต่อไม่สำเร็จ');
      queryClient.invalidateQueries({ queryKey: queryKeys.deliveryRequests(ticketId) });
    },
  });

  const closeRecord = () => {
    setRecordFor(null);
    setNoInvoiceOpen(false);
    if (searchParams.get('record')) {
      const next = new URLSearchParams(searchParams);
      next.delete('record');
      setSearchParams(next, { replace: true });
    }
  };
  const recordDone = () => {
    closeRecord();
    setDoneNotice('บันทึกการส่งสินค้าแล้ว');
    showToast?.('success', 'บันทึกการส่งสินค้าแล้ว');
    queryClient.invalidateQueries({ queryKey: queryKeys.deliveryRequests(ticketId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.ticketDetail(ticketId) });
    queryClient.invalidateQueries({ queryKey: ['notifications'] });
  };

  const closeSheet = () => {
    setLocalOpen(false);
    if (searchParams.get('request')) {
      const next = new URLSearchParams(searchParams);
      next.delete('request');
      setSearchParams(next, { replace: true });
    }
  };

  // The IR generator lives on this tab (DealFulfilmentPanel): close the sheet (the draft stays on the server), open it,
  // and keep a way back to the request.
  // The way-back bar shows only when the IR flow really opened (the generator answers false when it refused).
  const createIr = onCreateIr ? () => { closeSheet(); setIrTrip(onCreateIr() === true); } : undefined;
  const backToRequest = () => { setIrTrip(false); setLocalOpen(true); };

  // The phone's incoming goods ride in this panel; they must survive its loading / failed / quiet states.
  if (quiet && (roundsQuery.isError || (roundsQuery.data && roundsQuery.data.rounds.length === 0))) return phoneIncoming;
  if (roundsQuery.isError && readsNoDeal && roundsQuery.error?.status === 403) {
    return (
      <section className="flex flex-col gap-3" data-testid="rounds-none">
        <p role="status" className="m-0 text-base text-text-secondary">{isWarehouse ? 'งานนี้ยังไม่มีคำขอที่ส่งถึงคลัง' : 'งานนี้ยังไม่มีรอบที่ส่งต่อให้คุณออกใบกำกับ'}</p>
        <Link to="/" className="inline-flex min-h-12 items-center font-bold text-primary">กลับหน้าแรก</Link>
      </section>
    );
  }
  if (roundsQuery.isError) {
    return (
      <>
      <section className="flex flex-col gap-2" data-testid="rounds-error">
        <p role="alert" className="m-0 text-sm text-danger">โหลดรอบส่งของไม่สำเร็จ</p>
        <Button type="button" variant="secondary" className="w-full sm:w-auto" onClick={() => roundsQuery.refetch()}>ลองใหม่</Button>
      </section>
      {phoneIncoming}
      </>
    );
  }
  if (roundsQuery.isLoading || !roundsQuery.data) {
    return <><div className="h-48 animate-pulse rounded-md bg-surface-subtle" data-testid="rounds-skeleton" aria-busy="true" />{phoneIncoming}</>;
  }

  const { data } = roundsQuery;
  const { order, rounds, startBlockedReason, approvedQuotations } = data;
  // Every unfinished round is shown. The viewer's actionable rounds (issuer: FORWARDED, warehouse: SENT) each show their
  // action; the oldest gets the one primary button, the others a secondary one on their card.
  const openRounds = openRoundsOf(roundsQuery.data);
  // An INVOICED round with quantity left waits for its delivery: sales or any warehouse staff records it (canRecordDelivery).
  const recordable = rounds.filter((r) => r.viewer?.canRecordDelivery);
  const actionable = [...openRounds.filter((r) => r.viewer?.canIssue || r.viewer?.canReview), ...recordable]
    .sort((a, b) => a.roundNo - b.roundNo);
  const primaryId = actionable[0]?.id ?? null;
  // An INVOICED round stays a full card until everything it covers is delivered, then it folds away with the finished ones.
  const invoicedRounds = rounds.filter((r) => r.status === 'INVOICED' && !isDelivered(r)).sort((a, b) => a.roundNo - b.roundNo);
  const pastRounds = rounds.filter((r) => (!OPEN.includes(r.status) && r.status !== 'INVOICED') || (r.status === 'INVOICED' && isDelivered(r)));
  // `?record=<round id>` opens that round's sheet; `?record=next` (the deal page's sticky "บันทึกส่งมอบ") opens the oldest
  // recordable round's, or the no-invoice sheet when there is none.
  const recordRaw = searchParams.get('record');
  const recordParam = Number(recordRaw) || null;
  const recordNext = recordRaw === 'next';
  const oldestRecordable = [...recordable].sort((a, b) => a.roundNo - b.roundNo)[0] ?? null;
  const recordRound = recordable.find((r) => r.id === (recordFor ?? recordParam)) ?? (recordNext ? oldestRecordable : null);
  const primaryRecord = hostHasPrimary ? null : (recordable.find((r) => r.id === primaryId) ?? null);
  const canRequest = canRequestDelivery(roundsQuery.data);
  const items = ticketQuery.data?.items ?? [];
  const marked = items.reduce((sum, i) => sum + Number(i.qtyNotDelivered || 0), 0);
  const ordered = items.reduce((sum, i) => sum + Number(i.qty || 0), 0) - marked; // deliverable, as the deal's ส่งมอบ %
  const delivered = items.reduce((sum, i) => sum + Number(i.qtyDelivered || 0), 0);
  const percent = ordered > 0 ? Math.min(100, Math.round((delivered / ordered) * 100)) : 0;
  // The warehouse reads no deal: it may still record before the invoice through the oldest sent round it can see.
  const uninvoiced = isWarehouse ? [...rounds].filter((r) => ['SENT', 'FORWARDED'].includes(r.status)).sort((a, b) => a.roundNo - b.roundNo)[0] ?? null : null;
  const missing = items.some((i) => Number(i.qty || 0) - Number(i.qtyNotDelivered || 0) - Number(i.qtyDelivered || 0) > 0);
  // The no-invoice path (a note is required) is always a SECONDARY way to record while goods are still to deliver.
  const salesNoInvoice = canRecordNoInvoice && !readsNoDeal && missing;
  const noInvoiceSheet = noInvoiceOpen || (recordNext && !recordRound && salesNoInvoice);
  const orderLabel = multiOrder || order.orderNo > 1 || order.parentCode ? `ออเดอร์ ${order.orderNo} · ` : '';
  const left = Math.max(0, ordered - delivered);
  // M10: nothing is open yet, so a phone shows the next round's four steps still to do.
  const nextRoundNo = isPhone && !readsNoDeal && data.canStart && openRounds.length === 0 && invoicedRounds.length === 0
    ? Math.max(0, ...rounds.map((r) => r.roundNo)) + 1 : null;

  const proof = isWarehouse || canAddProof ? { ticketId } : null;

  const issueOnly = (round) => hostShowsSummary && openRounds.length === 1 && Boolean(round.viewer?.canIssue);

  const dense = !readsNoDeal && !hostShowsSummary && !rail; // the desktop rail page keeps the round's full body
  const warehouseCtx = isWarehouse ? { ticketId, userId: warehouseUserId } : null;
  const renderOpen = (round, bare = false) => (
    <div key={round.id} className="flex flex-col gap-4">
      <OpenRound ticketId={ticketId} round={round} orderLabel={orderLabel} warehouse={warehouseCtx} issuing={issueOnly(round)} onBill={canBillRound ? setBilling : null} bare={bare} rail={rail} />
      {round.viewer?.canIssue ? (
        <TaxInvoiceStep round={round} ticketId={ticketId} showToast={showToast} dealName={roundsQuery.data.order?.customerName ?? null} invoiceable={roundsQuery.data.invoiceable ?? null} primary={round.id === primaryId} pinActions={pinInvoiceActions} pinToShell={hostShowsSummary || (pinInvoiceToShell && round.id === primaryId)} heading={!issueOnly(round)} />
      ) : null}
      {isWarehouse && round.viewer?.canReview && round.id !== primaryId ? (
        <div className="flex flex-col gap-1" data-testid={`review-actions-${round.roundNo}`}>
          <Button type="button" variant="secondary" className="w-full" data-testid={`forward-button-${round.roundNo}`}
            onClick={() => { setForwardError(null); setForwardSheetError(null); setForwardFor(round); }}>
            ส่งต่อให้ออกใบกำกับ รอบส่งที่ {round.roundNo}
          </Button>
          <Button type="button" variant="text" className="min-h-12 w-full" onClick={() => setSendBackFor(round)}>
            ข้อมูลไม่ครบ ส่งกลับฝ่ายขาย
          </Button>
        </div>
      ) : null}
    </div>
  );
  const renderInvoiced = (round, bare = false) => (
    <OpenRound
      ticketId={ticketId}
      key={round.id}
      round={round}
      proof={proof}
      orderLabel={orderLabel}
      warehouse={warehouseCtx}
      onVoid={setVoiding}
      onBill={canBillRound ? setBilling : null}
      onRecord={round.viewer?.canRecordDelivery && round.id !== hostRecordRoundId && (hostHasPrimary || round.id !== primaryId) ? setRecordFor : null}
      bare={bare}
      rail={rail}
    />
  );
  const renderPast = (round, bare = false) => (bare
    ? <PastBody key={round.id} round={round} proof={proof} onBill={canBillRound ? setBilling : null} ticketId={ticketId} />
    : <PastRound key={round.id} ticketId={ticketId} round={round} proof={proof} onBill={canBillRound ? setBilling : null} />);
  // RV2 (job page, sales view): one dense row per round, oldest first; the round's old body opens under its row.
  const denseRows = dense
    ? [...openRounds.map((r) => [r, renderOpen]), ...invoicedRounds.map((r) => [r, renderInvoiced]), ...pastRounds.map((r) => [r, renderPast])]
      .sort((a, b) => a[0].roundNo - b[0].roundNo)
    : [];
  const rowOpen = (round) => openRows[round.id] ?? (['DRAFT', 'RETURNED'].includes(round.status) || Boolean(round.viewer?.canIssue || round.viewer?.canReview));
  const requestButton = canRequest && showRequestButton && !readsNoDeal ? (
    <Button type="button" variant={recordable.length > 0 ? 'secondary' : 'primary'} className={dense && !isPhone ? '' : 'w-full'} data-testid="request-delivery-button" onClick={() => setLocalOpen(true)}>
      {requestActionLabel(roundsQuery.data)}
    </Button>
  ) : null;
  const requestInHeader = dense && !isPhone;
  const progress = ordered + marked > 0 ? (
    <div className={cn(isPhone ? 'flex items-baseline justify-between gap-3 px-1' : 'border-b border-border-subtle px-4 pb-3 pt-3')} data-testid="delivered-summary">
      <div className={cn('flex items-baseline justify-between gap-3', isPhone ? 'w-full' : 'text-xs text-text-secondary')}>
        {isPhone ? <><span className="text-sm text-text-muted">ส่งแล้ว</span><b className="tabular-nums">{delivered.toLocaleString('en-US')} จาก {ordered.toLocaleString('en-US')} แผ่น · {rounds.length} รอบ</b></>
          : <><span>ส่งแล้ว {delivered.toLocaleString('en-US')} จาก {ordered.toLocaleString('en-US')} แผ่น</span><span>{rounds.length} รอบ</span></>}
      </div>
      {marked > 0 && !isPhone ? <p className="m-0 mt-1 text-xs text-text-muted" data-testid="delivered-summary-marked">สั่ง {(ordered + marked).toLocaleString('en-US')} · ไม่ได้รับของ {marked.toLocaleString('en-US')} แผ่น</p> : null}
      {isPhone ? null : (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-muted" role="img" aria-label={`ส่งมอบแล้วร้อยละ ${percent}`}>
          <div className="h-full bg-success" style={{ width: `${percent}%` }} />
        </div>
      )}
    </div>
  ) : null;

  return (
    <section className="flex flex-col gap-4" data-testid="delivery-rounds-panel">
      {doneNotice ? <p role="status" className="m-0 rounded-md border border-success bg-success-bg px-3 py-2 text-sm font-bold text-success" data-testid="record-done">{doneNotice}</p> : null}
      {forwardError ? <p role="alert" className="m-0 rounded-md border border-danger bg-surface px-3 py-2 text-sm text-danger" data-testid="forward-error">{forwardError}</p> : null}
      {!dense && ordered + marked > 0 && !readsNoDeal ? (
        <div className="rounded-md border border-border bg-surface px-4 py-3" data-testid="delivered-summary">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-sm text-text-muted">ส่งมอบแล้ว</span>
            <b className="tabular-nums">{delivered.toLocaleString('en-US')} / {ordered.toLocaleString('en-US')} แผ่น</b>
          </div>
          {marked > 0 ? (
            <p className="m-0 mt-1 text-xs text-text-muted" data-testid="delivered-summary-marked">
              สั่ง {(ordered + marked).toLocaleString('en-US')} · ไม่ได้รับของ {marked.toLocaleString('en-US')} แผ่น
            </p>
          ) : null}
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-muted" role="img" aria-label={`ส่งมอบแล้วร้อยละ ${percent}`}>
            <div className="h-full bg-success" style={{ width: `${percent}%` }} />
          </div>
          {isPhone && items.length > 0 ? (
            <p className="m-0 mt-2 text-xs text-text-muted" data-testid="delivered-summary-left">
              {items.length === 1 && items[0].model ? `${[items[0].brand, items[0].model, items[0].size].filter(Boolean).join(' ')} · ` : ''}เหลือ {left.toLocaleString('en-US')} แผ่น
            </p>
          ) : null}
        </div>
      ) : null}
      {!dense && invoicedRounds.length === 0 ? phoneIncoming : null}

      {irTrip ? (
        <button
          type="button"
          onClick={backToRequest}
          data-testid="back-to-request"
          className="flex min-h-12 w-full cursor-pointer items-center justify-between gap-3 rounded-md border-[1.5px] border-primary bg-primary-bg px-4 text-left text-base font-bold text-primary"
        >
          สร้างใบขอซื้อเสร็จแล้ว? กลับไปที่คำขอ
          <Icon name="chevronRight" size={16} />
        </button>
      ) : null}

      {dense ? (
        <section className={cn('overflow-hidden', !isPhone && 'rounded-md border border-border bg-surface')} data-testid="shipping-card">
          {isPhone ? progress : (
            <>
              <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
                <h2 className="m-0 text-base font-bold">ส่งของ</h2>
                {requestInHeader ? requestButton : null}
              </header>
              {progress}
            </>
          )}
          {denseRows.length > 0 ? (
            <div className={cn('divide-y divide-border-subtle', isPhone && 'mt-3 overflow-hidden rounded-md border border-border bg-surface')}>
              {denseRows.map(([round, render]) => {
                const open = rowOpen(round);
                const bodyId = `round-body-${round.id}`;
                return (
                  <div key={round.id} data-testid={`round-row-${round.roundNo}`}>
                    <ShipStatusRow flat round={round} ticketId={ticketId} orderLabel={orderLabel}
                      toggle={{ open, id: bodyId, onToggle: () => setOpenRows((prev) => ({ ...prev, [round.id]: !open })) }} />
                    {open ? <div id={bodyId} className="flex flex-col gap-3 border-t border-border-subtle bg-surface-subtle px-4 py-3">{render(round, true)}</div> : null}
                  </div>
                );
              })}
            </div>
          ) : null}
        </section>
      ) : (
        <>
          {openRounds.map((round) => renderOpen(round))}
          {invoicedRounds.map((round) => renderInvoiced(round))}
        </>
      )}
      {dense ? phoneIncoming : null}
      {dense && !isPhone && items.length > 0 ? (
        <section className="overflow-hidden rounded-md border border-border bg-surface" data-testid="shipped-items">
          <h2 className="m-0 border-b border-border px-4 py-3 text-base font-bold">สินค้าที่ส่ง</h2>
          <table aria-label="สินค้าที่ส่ง" className="w-full border-collapse text-sm">
            <thead>
              <tr className="bg-surface-subtle text-left text-xs font-semibold text-text-muted">
                <th scope="col" className="px-4 py-2 font-semibold">รายการ</th>
                <th scope="col" className="px-4 py-2 text-right font-semibold">สั่ง</th>
                <th scope="col" className="px-4 py-2 text-right font-semibold">ส่งแล้ว</th>
                <th scope="col" className="px-4 py-2 text-right font-semibold">เหลือ</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const qty = Number(item.qty || 0);
                const done = Number(item.qtyDelivered || 0);
                const rest = Math.max(0, qty - Number(item.qtyNotDelivered || 0) - done);
                return (
                  <tr key={item.id} className="border-t border-border-subtle">
                    <td className="px-4 py-2 [overflow-wrap:anywhere]">{[item.brand, item.model, item.size].filter(Boolean).join(' ')}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{qty.toLocaleString('en-US')}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{done.toLocaleString('en-US')}</td>
                    <td className="px-4 py-2 text-right font-bold tabular-nums">{rest.toLocaleString('en-US')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      ) : null}
      {nextRoundNo ? (
        <section className="flex flex-col gap-2" data-testid="next-round">
          <h3 className="m-0 flex items-baseline justify-between gap-2 px-1 text-[0.8125rem] font-bold text-text-secondary">
            {orderLabel}รอบส่งที่ {nextRoundNo}
            {left > 0 ? <span className="font-normal text-text-muted">{left.toLocaleString('en-US')} แผ่น</span> : null}
          </h3>
          <ol className="m-0 list-none divide-y divide-border-subtle overflow-hidden rounded-md border border-border bg-surface p-0">
            {ROUND_STEPS.map((step, index) => (
              <Step key={step.key} index={index} state={index === 0 ? 'now' : 'todo'} label={step.label} caption={index === 3 ? 'บันทึกได้เมื่อมีใบกำกับภาษีของรอบนี้' : step.hint} />
            ))}
          </ol>
        </section>
      ) : null}
      {rounds.length === 0 && !nextRoundNo ? (
        <p className="m-0 rounded-md border border-dashed border-border-input px-4 py-5 text-center text-text-muted" data-testid="rounds-empty">
          ยังไม่ได้ขอออกใบกำกับ
        </p>
      ) : null}

      {dense ? null : pastRounds.map((round) => renderPast(round))}
      {!dense && invoicedRounds.length > 0 ? phoneIncoming : null}

      {isWarehouse && actionable.find((r) => r.id === primaryId)?.viewer?.canReview ? (
        reviewActionsSlot && desk ? createPortal(
          // IR6: the page header holds them on desktop, send-back first, then the primary.
          <div className="flex items-center gap-2.5" data-testid="review-actions">
            <Button type="button" variant="secondary" data-testid="send-back-button" onClick={() => setSendBackFor(actionable.find((r) => r.id === primaryId))}>
              ข้อมูลไม่ครบ ส่งกลับฝ่ายขาย
            </Button>
            <Button type="button" variant="primary" data-testid="forward-button"
              onClick={() => { setForwardError(null); setForwardSheetError(null); setForwardFor(actionable.find((r) => r.id === primaryId)); }}>
              ส่งต่อให้ออกใบกำกับ
            </Button>
          </div>,
          reviewActionsSlot,
        ) : (
          // M14: pinned above the tabs on a phone; in the card elsewhere.
          <PhoneActionBar className="flex flex-col gap-1" data-testid="review-actions">
            <Button
              type="button"
              variant="primary"
              className="w-full"
              data-testid="forward-button"
              onClick={() => { setForwardError(null); setForwardSheetError(null); setForwardFor(actionable.find((r) => r.id === primaryId)); }}
            >
              ส่งต่อให้ออกใบกำกับ
            </Button>
            <Button type="button" variant="text" className="min-h-12 w-full" data-testid="send-back-button" onClick={() => setSendBackFor(actionable.find((r) => r.id === primaryId))}>
              ข้อมูลไม่ครบ ส่งกลับฝ่ายขาย
            </Button>
          </PhoneActionBar>
        )
      ) : null}
      {isWarehouse && uninvoiced ? (
        <Button type="button" variant="secondary" className="min-h-12 w-full" data-testid="record-no-invoice-button" onClick={() => setNoInvoiceOpen(true)}>
          บันทึกการส่งโดยยังไม่มีใบกำกับ
        </Button>
      ) : null}
      {salesNoInvoice ? (
        <Button type="button" variant="secondary" className="min-h-12 w-full" data-testid="record-no-invoice-button" onClick={() => setNoInvoiceOpen(true)}>
          บันทึกการส่งโดยยังไม่มีใบกำกับ
        </Button>
      ) : null}
      {primaryRecord ? (
        <div
          className="sticky bottom-0 z-10 -mx-1 flex flex-col gap-1 border-t border-border bg-surface px-1 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-3"
          data-testid="record-actions"
        >
          <Button type="button" variant="primary" className="w-full" data-testid="record-delivery-button" onClick={() => setRecordFor(primaryRecord.id)}>
            บันทึกการส่งสินค้า
          </Button>
        </div>
      ) : null}
      {noInvoiceSheet ? (
        <RecordDeliverySheet
          order={order}
          events={ticketQuery.data?.events ?? null}
          ticketId={ticketId}
          items={items}
          uninvoicedRound={isWarehouse ? uninvoiced : null}
          fulfilmentStatus={ticketQuery.data?.summary?.fulfillmentStatus ?? null}
          onClose={closeRecord}
          onDone={recordDone}
        />
      ) : null}
      {recordRound ? (
        <RecordDeliverySheet round={recordRound} order={order} ticketId={ticketId} events={ticketQuery.data?.events ?? null} items={ticketQuery.data?.items ?? []} fulfilmentStatus={ticketQuery.data?.summary?.fulfillmentStatus ?? null} onClose={closeRecord} onDone={recordDone} />
      ) : null}
      {voiding ? <VoidInvoiceSheet round={voiding} ticketId={ticketId} onClose={() => setVoiding(null)} /> : null}
      {forwardFor ? (
        <ForwardSheet
          round={forwardFor}
          pending={forward.isPending}
          error={forwardSheetError}
          onConfirm={(plannedShipDate) => forward.mutate({ rid: forwardFor.id, plannedShipDate })}
          onClose={() => setForwardFor(null)}
        />
      ) : null}
      {sendBackFor ? (
        <SendBackSheet
          ticketId={ticketId}
          order={order}
          round={sendBackFor}
          onClose={(notice) => { setSendBackFor(null); if (notice) setForwardError(notice); }}
        />
      ) : null}

      {requestInHeader ? null : requestButton}
      {!canRequest && startBlockedReason && !readsNoDeal ? (
        <div className="flex flex-col gap-2">
          <p role="status" className="m-0 text-sm text-text-secondary" data-testid="request-blocked-reason">{startBlockedReason}</p>
          {approvedQuotations.length === 0 && !openRounds.length && startBlockedReason === 'ต้องมีใบเสนอราคาที่อนุมัติแล้ว' ? (
            <Link to={`/quotations/new?ticket=${ticketId}`} className={cn(buttonVariants({ variant: 'secondary' }), 'w-full')} data-testid="create-quotation-link">
              สร้างใบเสนอราคา
            </Link>
          ) : null}
        </div>
      ) : null}

      {billing ? (
        <RemainingInvoiceDialog
          ticketId={ticketId}
          canWrite
          showToast={showToast}
          deliveryRequestId={billing.id}
          roundNo={billing.roundNo}
          onClose={() => { setBilling(null); queryClient.invalidateQueries({ queryKey: queryKeys.documentChain(ticketId) }); }}
        />
      ) : null}

      {sheetOpen ? (
        <DeliveryRequestSheet
          ticketId={ticketId}
          user={user}
          order={order}
          approvedQuotations={approvedQuotations}
          summary={ticketQuery.data?.summary}
          rounds={rounds}
          onCreateIr={createIr}
          showToast={showToast}
          onClose={closeSheet}
        />
      ) : null}
    </section>
  );
}
