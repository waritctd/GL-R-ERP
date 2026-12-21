import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { WarnNote } from '../tickets/dealDialogParts.jsx';
import { CONFIRM_ORDER_FROM_QUOTATION_COPY } from './quotationMeta.js';

/** The price request the order overtakes: said first, since someone in ฝ่ายนำเข้า is still working on it. */
export function OpenRequestNote({ codes }) {
  if (!codes?.length) return null;
  return (
    <WarnNote testId="confirm-order-open-requests">
      <strong className="block">{CONFIRM_ORDER_FROM_QUOTATION_COPY.openRequests(codes)}</strong>
      {CONFIRM_ORDER_FROM_QUOTATION_COPY.cancelsRequests}
    </WarnNote>
  );
}

/** M52: on a phone the same facts read as a lead line, a next-steps card, a warning and a note. */
function PhoneMessage({ number, depositPercent, cancelledNumbers, openRequestCodes, undoable }) {
  const zero = depositPercent != null && Number(depositPercent) === 0;
  const steps = [
    ...(zero ? [] : [['ขั้นต่อไป', 'ออกใบแจ้งรับมัดจำ']]),
    [zero ? 'ขั้นต่อไป' : 'จากนั้น', 'สั่งสินค้า และส่งมอบ'],
  ];
  return (
    <div className="grid gap-4">
      <p className="m-0 text-lg leading-normal text-text">
        {CONFIRM_ORDER_FROM_QUOTATION_COPY.lead(number)} <strong>{CONFIRM_ORDER_FROM_QUOTATION_COPY.stage}</strong>
        {' '}พร้อมรายการสินค้าตามใบเสนอราคานี้
      </p>
      <dl className="m-0 grid gap-2 rounded-md border border-border bg-surface px-4 py-3.5">
        {steps.map(([term, value]) => (
          <div key={term} className="flex items-baseline justify-between gap-3">
            <dt className="text-sm text-text-muted">{term}</dt>
            <dd className="m-0 text-right text-base font-bold text-text">{value}</dd>
          </div>
        ))}
      </dl>
      <OpenRequestNote codes={openRequestCodes} />
      {cancelledNumbers?.length > 0 ? <WarnNote>{CONFIRM_ORDER_FROM_QUOTATION_COPY.cancels(cancelledNumbers)}</WarnNote> : null}
      <p className="m-0 text-md text-text-muted">
        {undoable
          ? `กดผิดยกเลิกได้ที่ “ยกเลิกการยืนยันคำสั่งซื้อ” ในหน้าใบเสนอราคา ${zero ? 'จนกว่างานจะเดินหน้าต่อ' : 'จนกว่าจะออกใบแจ้งรับมัดจำหรืองานเดินหน้าต่อ'}`
          : 'การดำเนินการนี้ย้อนกลับไม่ได้'}
      </p>
    </div>
  );
}

/**
 * The one confirm dialog in front of every door to ยืนยันคำสั่งซื้อ (deal-page panel, pricing-request
 * page, direct-quotation sticky CTA): same title, copy and button label everywhere. The caller owns the open state and
 * what confirming does; `undoable` is set by the direct-quotation doors only (the pricing-request ones have no undo);
 * `number` is the quotation / request code the copy names; `cancelledNumbers` the deal's other
 * open direct quotations the confirm cancels, and `openRequestCodes` its live pricing requests (direct-quotation doors only).
 */
export function ConfirmOrderDialog({ open, number, depositPercent, cancelledNumbers, openRequestCodes, undoable, busy, onCancel, onConfirm, cancelLabel }) {
  const phone = useIsMobile();
  return (
    <ConfirmDialog
      open={open}
      title="ยืนยันคำสั่งซื้อ"
      message={phone ? (
        <PhoneMessage number={number} depositPercent={depositPercent} cancelledNumbers={cancelledNumbers} openRequestCodes={openRequestCodes} undoable={undoable} />
      ) : (
        <>
          <p className="confirm-dialog-message m-0 leading-normal text-text-secondary">
            {CONFIRM_ORDER_FROM_QUOTATION_COPY.lead(number)} <strong>{CONFIRM_ORDER_FROM_QUOTATION_COPY.stage}</strong>
            {' '}{CONFIRM_ORDER_FROM_QUOTATION_COPY.tail(depositPercent, undoable)}
          </p>
          {cancelledNumbers?.length > 0 && (
            <p className="confirm-dialog-message m-0 mt-2 leading-normal text-text-secondary">
              {CONFIRM_ORDER_FROM_QUOTATION_COPY.cancels(cancelledNumbers)}
            </p>
          )}
          {openRequestCodes?.length > 0 ? <div className="mt-3"><OpenRequestNote codes={openRequestCodes} /></div> : null}
        </>
      )}
      confirmLabel="ยืนยันคำสั่งซื้อ"
      {...(cancelLabel ? { cancelLabel } : {})}
      busy={busy}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}
