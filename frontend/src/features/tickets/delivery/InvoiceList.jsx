/* The rows of the ใบกำกับภาษี page (spec 0030, board TX03): one set of cells for its three lists, laid out as a table on a
 * wide screen and as one card per row below that. Everything but the viewer's own actions reads the same for every reader. */
import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../../api/index.js';
import { queryKeys } from '../../../api/queryKeys.js';
import { Button, buttonVariants } from '../../../components/common/Button.jsx';
import { DeskTag } from '../../../components/common/desk.jsx';
import { Icon } from '../../../components/common/Icon.jsx';
import { Modal } from '../../../components/common/Modal.jsx';
import { OverflowMenu } from '../../../components/common/OverflowMenu.jsx';
import { Highlight } from '../../../components/common/SearchField.jsx';
import { cn } from '../../../utils/cn.js';
import { formatThaiDate } from '../../../utils/format.js';
import { AttachInvoiceFile } from './AttachInvoiceFile.jsx';
import { EditInvoiceTotalSheet } from './EditInvoiceTotalSheet.jsx';
import { MAX_UPLOAD_BYTES, paymentStateLabel, slipTexts } from './deliveryRound.js';
import { ReplaceInvoiceFile } from './ReplaceInvoiceFile.jsx';
import { VoidInvoiceSheet } from './VoidInvoiceSheet.jsx';

const number = (value, digits = 0) => Number(value).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: 2 });
const moneyOf = (item) => item.money ?? { state: item.paymentState, amount: item.invoiceTotal };
const rowKey = (item) => item.voidId ?? item.roundId;

const PAY = {
  SLIP_PENDING: ['สลิปรอยืนยัน', 'text-warning-dark'],
  PAID: ['รับเงินแล้ว', 'text-success-dark'],
  UNPAID: ['ยังไม่ชำระ', 'text-text-secondary'],
  AFTER_DELIVERY: [paymentStateLabel('AFTER_DELIVERY'), 'text-warning-dark'],
  BILLING: [paymentStateLabel('BILLING'), 'text-info'],
};

function ShipDate({ item, kind, today }) {
  const date = item.facts.shipDate;
  const late = kind === 'waiting' && date && date < today;
  const now = kind === 'waiting' && date === today;
  return (
    <div className="flex flex-col items-start gap-1">
      <b className={cn('whitespace-nowrap', late && 'text-danger-dark')}>{date ? formatThaiDate(date) : 'ไม่ระบุ'}</b>
      {late ? <DeskTag tone="bad">เลยวันส่ง</DeskTag> : now ? <DeskTag tone="warn">ส่งวันนี้</DeskTag> : null}
      {/* Feedback #120: the day the customer asked for stays on the row once the warehouse planned another. */}
      {item.requestedDate && item.requestedDate !== date ? <small className="text-xs text-text-muted" data-testid="row-wanted-date">ลูกค้าต้องการ {formatThaiDate(item.requestedDate)}</small> : null}
    </div>
  );
}

function Buyer({ item, kind, term }) {
  const { taxId, branch, voidedBefore } = item.facts;
  return (
    <div className="flex min-w-0 flex-col items-start gap-0.5">
      <b className="[overflow-wrap:anywhere]"><Highlight text={item.buyerName || item.projectName || item.displayCode} term={term} /></b>
      {taxId || branch ? <small className="text-xs text-text-muted">{[taxId ? `เลขผู้เสียภาษี: ${taxId}` : null, branch].filter(Boolean).join(' • ')}</small> : null}
      {kind === 'waiting' && voidedBefore ? <DeskTag tone="warn">ยกเลิกแล้ว รอออกใหม่</DeskTag> : null}
    </div>
  );
}

function Items({ item, term, to }) {
  const { quotationNumber, irNumber, irCount, itemName, itemQty, itemCount, note } = item.facts;
  const ir = irNumber ? ` (${irNumber}${irCount > 1 ? ` +${irCount - 1}` : ''})` : '';
  const line = `${quotationNumber ? `${quotationNumber} | ` : ''}${item.displayCode}${ir}`;
  return (
    <div className="flex min-w-0 flex-col items-start gap-1 [overflow-wrap:anywhere]">
      <Link to={to} className="font-bold text-link no-underline hover:underline"><Highlight text={line} term={term} /></Link>
      {item.roundNo > 1 ? <small className="text-xs text-text-muted">คำขอส่งของ ครั้งที่ {item.roundNo}</small> : null}
      {itemName ? <span className="text-text-secondary">• {itemName}{itemQty != null ? ` (${number(itemQty)} แผ่น)` : ''}{itemCount > 1 ? <span className="whitespace-nowrap"> +{itemCount - 1} รายการ</span> : null}</span> : null}
      {note ? <small className="line-clamp-3 text-xs text-text-muted" title={note}>หมายเหตุ: {note}</small> : null}
      {item.invoiceFileUnconfirmed ? <DeskTag tone="warn"><span data-testid="queue-unconfirmed">แนบไฟล์แล้ว ยังไม่ยืนยัน</span></DeskTag> : null}
      {Number(item.laterQty) > 0 ? <DeskTag tone="warn">ส่งบางส่วน เหลือ {number(item.laterQty)} แผ่น</DeskTag> : null}
    </div>
  );
}

function Payment({ item }) {
  const { state, slipId } = moneyOf(item);
  const [label, tone] = PAY[state] ?? ['ไม่ได้ระบุ', 'text-text-secondary'];
  return (
    <div className="flex flex-col items-start">
      <b className={tone}>{label}</b>
      {slipId ? (
        <a href={api.paymentSlips.fileUrl(slipId, true)} target="_blank" rel="noreferrer" className="inline-flex min-h-6 items-center text-link no-underline hover:underline nav-drawer:min-h-11">(กดดูสลิปได้)</a>
      ) : null}
    </div>
  );
}

function Amount({ item }) {
  const { amount, depositAmount, depositNumber } = moneyOf(item);
  return (
    <div className="flex flex-col gap-0.5">
      <b className="text-md tabular-nums">{amount == null ? '—' : `${number(amount, 2)} บาท`}</b>
      {depositAmount != null ? <small className="text-xs font-bold text-warning-dark">หักมัดจำ{depositNumber ? ` ${depositNumber}` : ''}: {number(depositAmount, 2)}</small> : null}
    </div>
  );
}

const fileLink = 'inline-flex min-h-6 items-center gap-1 font-bold text-link no-underline hover:underline [overflow-wrap:anywhere] nav-drawer:min-h-11';

function InvoiceNumber({ item, term, holder }) {
  const text = item.invoiceNumber ? <Highlight text={item.invoiceNumber} term={term} /> : 'ไม่มีเลขเดิม';
  if (item.voidId) return <b className="[overflow-wrap:anywhere]">{text}</b>;
  return (
    <div className="flex min-w-0 flex-col items-start gap-0.5">
      {item.attachmentId
        ? <a href={api.attachments.fileUrl(item.attachmentId)} target="_blank" rel="noreferrer" title={item.fileName} className={fileLink}><Icon name="fileText" size={14} className="flex-none" /><span>{text}</span></a>
        : <><b className="[overflow-wrap:anywhere]">{text}</b><DeskTag tone="warn">ยังไม่มีไฟล์</DeskTag></>}
      <small className="text-xs text-text-muted">{formatThaiDate(item.invoiceDate)}</small>
      {holder && !item.attachmentId ? <AttachInvoiceFile roundId={item.roundId} ticketId={item.ticketId} className="px-0 nav-drawer:min-h-11 mobile:min-h-11" invoice={{ number: item.invoiceNumber, date: item.invoiceDate, total: item.invoiceTotal }} /> : null}
    </div>
  );
}

function Reason({ item }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 [overflow-wrap:anywhere]">
      <span>{item.reason || 'ไม่มีเหตุผลเดิม'}</span>
      <small className="text-xs text-text-muted">{[item.voidedByName, formatThaiDate(item.voidedAt)].filter(Boolean).join(' • ')}</small>
    </div>
  );
}

/** Attaches the payment slip of an invoice confirmed without one; account gets it as a waiting slip. */
function AttachSlip({ item, message, setMessage }) {
  const queryClient = useQueryClient();
  const picker = useRef(null);
  const attach = useMutation({
    mutationFn: (file) => api.deliveryRequests.attachPaymentProof(item.roundId, file, item.invoiceIssuance),
    onSuccess: (res) => setMessage({ text: slipTexts[res.slip] ?? slipTexts.NONE }),
    onError: (e) => setMessage({ text: e?.message || 'อัปโหลดไม่สำเร็จ', error: true }),
    // a stale `invoiceIssuance` reloads, so the next try carries the current one
    onSettled: () => Promise.all([queryKeys.issuedInvoices(), queryKeys.deliveryRequests(item.ticketId), queryKeys.ticketAttachments(item.ticketId)]
      .map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  });
  const pick = (file) => {
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) { setMessage({ text: 'ไฟล์มีขนาดใหญ่เกินไป (สูงสุด 10 MB)', error: true }); return; }
    setMessage(null);
    attach.mutate(file);
  };
  return (
    <>
      <input ref={picker} type="file" accept="image/*,application/pdf" hidden data-testid="attach-slip-input"
        onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
      {item.hasPaymentProof ? null : <Button variant="text" className="px-0 nav-drawer:min-h-11 mobile:min-h-11" disabled={attach.isPending} onClick={() => picker.current?.click()}>{attach.isPending ? 'กำลังแนบ…' : 'แนบสลิป'}</Button>}
      {message ? <small role="status" className={cn('text-xs', message.error ? 'text-danger-dark' : 'text-text-muted')}>{message.text}</small> : null}
    </>
  );
}

const th = 'border-0 border-y border-solid border-border-subtle bg-surface-muted px-1.5 py-2 text-left align-middle text-xs font-bold text-text-muted first:pl-5 last:pr-5';
const td = 'border-0 border-b border-solid border-border-subtle px-1.5 py-3.5 align-top [tr:last-child>&]:border-b-0 first:pl-5 last:pr-5';

/** `kind`: waiting | issued | cancelled. `holder`: the viewer issues, so the row acts; everyone else only opens the งาน.
 * `repFilter`: the rep picker, which sits in its own column's header on a table. */
export function InvoiceList({ kind, items, user, holder, term, today, wide, repFilter }) {
  // Only the round id: the file id changes after each replacement, so the row is read from the latest list.
  const [replacingRoundId, setReplacingRoundId] = useState(null);
  const replacing = kind === 'issued' ? items.find((i) => i.roundId === replacingRoundId) : null;
  const [voiding, setVoiding] = useState(null);
  const [editing, setEditing] = useState(null);
  // the outcome stays on the row after the slip lands (the button itself goes once the round has one)
  const [slipNotes, setSlipNotes] = useState({});

  const to = (item) => (holder ? `/tickets/${item.ticketId}?view=issue` : user.role === 'account' ? `/finance/deals/${item.ticketId}` : `/tickets/${item.ticketId}`);
  const slip = (item) => (kind === 'issued' && holder && (!item.hasPaymentProof || slipNotes[item.roundId])
    ? <AttachSlip item={item} message={slipNotes[item.roundId]} setMessage={(m) => setSlipNotes((n) => ({ ...n, [item.roundId]: m }))} /> : null);
  const issues = holder && kind === 'waiting';
  const action = (item) => {
    const label = issues ? 'ออกใบกำกับ' : 'เปิดงาน';
    // Account without the grant gets the total correction only; replacing the file and voiding stay with the issuer here.
    const menu = kind === 'issued' && (holder || item.canEditTotal) ? [
      ...(holder && item.attachmentId ? [{ key: 'replace', label: 'เปลี่ยนไฟล์ใบกำกับ', icon: 'upload', onSelect: () => setReplacingRoundId(item.roundId) }] : []),
      ...(item.canEditTotal ? [{ key: 'total', label: 'แก้ยอดใบกำกับ', icon: 'pencil', testId: 'issued-edit-total', onSelect: () => setEditing(item) }] : []),
      ...(holder && item.canVoid ? [{ key: 'void', label: 'ยกเลิกใบกำกับ', icon: 'ban', tone: 'danger', testId: 'issued-void', onSelect: () => setVoiding(item) }] : []),
    ] : [];
    return (
      <div className="flex items-center justify-end gap-1">
        <Link to={to(item)} aria-label={`${label} ${item.buyerName || item.displayCode}`} className={cn(buttonVariants({ variant: issues ? 'primary' : 'secondary', size: 'sm' }), 'whitespace-nowrap no-underline nav-drawer:min-h-11')}>{label}</Link>
        {menu.length > 0 ? <OverflowMenu label={`การดำเนินการเพิ่มเติม ${item.invoiceNumber}`} sheetTitle={item.invoiceNumber} items={menu} /> : null}
      </div>
    );
  };

  const issued = kind !== 'waiting';
  const cancelled = kind === 'cancelled';
  return (
    <>
      {wide ? (
        <div className="overflow-x-auto">
          <table className={cn('w-full table-fixed border-collapse text-sm leading-[1.4]', cancelled ? 'min-w-[1140px]' : issued ? 'min-w-[1040px]' : 'min-w-[900px]')} data-testid={`invoices-${kind}`}>
            <colgroup>
              {/* The cancelled list has a column more, so its others give way to the items. */}
              {(cancelled ? ['w-[102px]', 'w-[158px]', '', 'w-[108px]', 'w-[124px]', 'w-[112px]', 'w-[142px]', 'w-[118px]', 'w-[102px]']
                : issued ? ['w-[108px]', 'w-[19%]', '', 'w-[124px]', 'w-[148px]', 'w-[120px]', 'w-[128px]', 'w-[132px]']
                  : ['w-[108px]', 'w-[19%]', '', 'w-[124px]', 'w-[148px]', 'w-[128px]', 'w-[118px]']).map((width, i) => <col key={i} className={width} />)}
            </colgroup>
            <thead>
              <tr>
                <th className={th}>วันที่ส่งสินค้า</th>
                <th className={th}>ชื่อลูกค้าที่ออกใบกำกับภาษี</th>
                <th className={th}>รายการ / เลขเอกสาร (QT / DL / IR)</th>
                <th className={th}>สถานะการรับเงิน</th>
                <th className={th}>ยอดออกใบกำกับ</th>
                {issued ? <th className={th}>เลขที่ใบกำกับ</th> : null}
                {cancelled ? <th className={th}>เหตุผลที่ยกเลิก</th> : null}
                <th className={th}><span className="mb-1 block">ฝ่ายขาย</span>{repFilter}</th>
                <th className={cn(th, 'text-right')}>ดำเนินการ</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={rowKey(item)} data-testid="invoice-row">
                  <td className={td}><ShipDate item={item} kind={kind} today={today} /></td>
                  <td className={td}><Buyer item={item} kind={kind} term={term} /></td>
                  <td className={td}><Items item={item} term={term} to={to(item)} /></td>
                  <td className={td}><Payment item={item} />{slip(item)}</td>
                  <td className={td}><Amount item={item} /></td>
                  {issued ? <td className={td}><InvoiceNumber item={item} term={term} holder={holder} /></td> : null}
                  {cancelled ? <td className={td}><Reason item={item} /></td> : null}
                  <td className={cn(td, '[overflow-wrap:anywhere]')}><Highlight text={item.facts.repName ?? '-'} term={term} /></td>
                  <td className={td}>{action(item)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="m-0 grid list-none gap-3 p-0" data-testid={`invoices-${kind}`}>
          {items.map((item) => (
            <li key={rowKey(item)} data-testid="invoice-row" className="grid min-w-0 gap-2 rounded-md border border-solid border-border bg-surface p-3.5 text-sm leading-[1.4]">
              <ShipDate item={item} kind={kind} today={today} />
              <div className="text-md"><Buyer item={item} kind={kind} term={term} /></div>
              <Items item={item} term={term} to={to(item)} />
              <div className="grid grid-cols-2 gap-2 border-0 border-t border-solid border-border-subtle pt-2">
                <div className="min-w-0"><small className="block text-xs text-text-muted">สถานะการรับเงิน</small><Payment item={item} />{slip(item)}</div>
                <div className="min-w-0 text-right"><small className="block text-xs text-text-muted">ยอดออกใบกำกับ</small><Amount item={item} /></div>
              </div>
              {issued ? <div className="flex items-start justify-between gap-3"><span className="flex-none text-text-muted">เลขที่ใบกำกับ</span><InvoiceNumber item={item} term={term} holder={holder} /></div> : null}
              {cancelled ? <div className="rounded-md bg-warning-bg px-2.5 py-2"><b className="block text-xs text-warning-dark">เหตุผลที่ยกเลิก</b><Reason item={item} /></div> : null}
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0 text-text-muted [overflow-wrap:anywhere]">ฝ่ายขาย <Highlight text={item.facts.repName ?? '-'} term={term} /></span>
                {action(item)}
              </div>
            </li>
          ))}
        </ul>
      )}
      {replacing ? (
        <Modal title={`เปลี่ยนไฟล์ใบกำกับ ${replacing.invoiceNumber}`} onClose={() => setReplacingRoundId(null)}>
          <ReplaceInvoiceFile roundId={replacing.roundId} attachmentId={replacing.attachmentId} ticketId={replacing.ticketId} />
        </Modal>
      ) : null}
      {editing ? <EditInvoiceTotalSheet item={editing} onClose={() => setEditing(null)} /> : null}
      {voiding ? (
        <VoidInvoiceSheet round={{ id: voiding.roundId, invoice: { number: voiding.invoiceNumber, recordedAmount: voiding.recordedAmount } }} ticketId={voiding.ticketId} onClose={() => setVoiding(null)} />
      ) : null}
    </>
  );
}
