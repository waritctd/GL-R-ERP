import { useState } from 'react';
import { Button } from '../../components/common/Button.jsx';
import { DialogCallout } from '../../components/common/DocumentDialogParts.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { formatMoney } from '../../utils/format.js';
import { dealQuotationStatusLabel, quotationRecipientOption } from '../quotations/quotationMeta.js';

/**
 * The draft notice's "เลือกใบเสนอราคาอ้างอิง" sheet (board Q07). A deal with several buyer quotations has ONE notice: the
 * draft may be re-pointed to another of them until it is issued. Nothing is written here: `onConfirm(number)` sets the
 * reference on the form, and the page's own save sends it (DepositNoticeService#update re-points a DRAFT and refuses
 * anything else, so the server stays the judge of what is billable).
 */
export function ReferenceQuotationSheet({ quotations, current, onClose, onConfirm }) {
  const [picked, setPicked] = useState(current);
  const chosen = quotations.find((q) => q.number === picked);
  const changed = picked !== current;
  const first = quotations[0];
  const deal = [first?.ticketCode ? `งาน ${first.ticketCode}` : null, first?.projectName].filter(Boolean).join(' · ');
  const buyers = quotations.length;
  return (
    <Modal
      title="เลือกใบเสนอราคาอ้างอิง"
      onClose={onClose}
      placement="sheet-on-phone"
      testId="reference-quotation-sheet"
      footer={(
        <div className="flex w-full flex-col gap-2">
          <Button className="w-full" disabled={!changed} onClick={() => onConfirm(picked)} data-testid="reference-use">{`ใช้ ${picked}`}</Button>
          <Button variant="secondary" className="w-full" onClick={onClose}>ยกเลิก</Button>
        </div>
      )}
    >
      <div className="grid gap-3">
        <p className="m-0 text-sm text-text-muted">
          {`${deal ? `${deal} ` : ''}มีใบเสนอราคาของผู้ซื้อ ${buyers} ราย เลือกรายที่จะรับใบแจ้งมัดจำนี้`}
        </p>
        <div role="radiogroup" aria-label="ใบเสนอราคาอ้างอิง" className="grid gap-2">
          {quotations.map((q) => {
            const on = q.number === picked;
            const detail = [quotationRecipientOption(q.recipientType)?.label ?? 'ผู้ซื้อ / ผู้รับเหมา', dealQuotationStatusLabel(q.docStatus).label, q.grandTotal != null ? formatMoney(q.grandTotal) : null].filter(Boolean).join(' · ');
            return (
              <label
                key={q.id}
                className={`flex min-h-[64px] cursor-pointer items-center gap-3 rounded-md border px-3 py-2.5 ${on ? 'border-primary bg-primary-bg' : 'border-border bg-surface'}`}
              >
                <input type="radio" name="reference-quotation" checked={on} onChange={() => setPicked(q.number)} className="size-6 shrink-0 accent-info-dot" />
                <span className="flex min-w-0 flex-col gap-0.5 text-sm font-bold text-text [overflow-wrap:anywhere]">
                  <code>{q.number}</code>
                  {q.customerName ?? '-'}
                  <small className="text-xs font-normal text-text-muted">{detail}</small>
                </span>
              </label>
            );
          })}
        </div>
        {changed && chosen ? (
          <DialogCallout tone="warn" testId="reference-change-warning">
            <b>เปลี่ยนแล้ว</b>{` ชื่อ เลขผู้เสียภาษี และที่อยู่ ในใบแจ้งมัดจำจะเปลี่ยนเป็นของ ${chosen.customerName ?? '-'} ตามใบเสนอราคา ${chosen.number}`}
          </DialogCallout>
        ) : null}
        <p className="m-0 flex items-start gap-2 text-sm text-text-muted">
          <Icon name="info" size={16} className="mt-0.5 shrink-0" />
          <span>เปลี่ยนใบเสนอราคาอ้างอิงได้เฉพาะฉบับร่าง เมื่อออกเลขที่เอกสารแล้วจะเปลี่ยนไม่ได้</span>
        </p>
      </div>
    </Modal>
  );
}
