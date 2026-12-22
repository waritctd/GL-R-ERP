/* Correcting a mistyped total on a confirmed tax invoice (boards IT3/IT4). Not a void: the invoice stands, its total
 * changes and its waiting slip follows. */
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../api/index.js';
import { queryKeys } from '../../../api/queryKeys.js';
import { Button } from '../../../components/common/Button.jsx';
import { Modal } from '../../../components/common/Modal.jsx';
import { formatMoney } from '../../../utils/format.js';
import { amountOf, isAmount } from './TaxInvoiceStep.jsx';

const field = 'w-full rounded-md border border-border-input bg-surface px-3 text-base';

/** `item`: a row of the issued list the viewer may correct (canEditTotal). */
export function EditInvoiceTotalSheet({ item, onClose }) {
  const queryClient = useQueryClient();
  const [total, setTotal] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState(null);
  const { ticketId, expected } = item;
  const mutation = useMutation({
    mutationFn: () => api.deliveryRequests.editInvoiceTotal(item.roundId, { total: Number(amountOf(total)), reason: reason.trim() }),
    onSuccess: () => {
      [queryKeys.deliveryRequests(ticketId), queryKeys.ticketPayments(ticketId), queryKeys.ticketDetail(ticketId),
        queryKeys.invoiceQueue(), queryKeys.issuedInvoices(), ['notifications']]
        .forEach((queryKey) => queryClient.invalidateQueries({ queryKey }));
      onClose();
    },
    onError: (e) => {
      setError(e?.message || 'บันทึกไม่สำเร็จ');
      queryClient.invalidateQueries({ queryKey: queryKeys.issuedInvoices() });
    },
  });
  const blocked = !isAmount(total) ? 'กรอกยอดรวมเป็นตัวเลขที่ไม่ติดลบ' : !reason.trim() ? 'ระบุเหตุผล' : null;
  return (
    <Modal
      title={`แก้ยอดใบกำกับ ${item.invoiceNumber}`}
      size="sm"
      onClose={mutation.isPending ? () => {} : onClose}
      testId="edit-invoice-total-sheet"
      footer={(
        <div className="flex w-full flex-col gap-1">
          {error ? <p role="alert" className="m-0 text-center text-sm text-danger">{error}</p> : null}
          {blocked ? <p role="status" className="m-0 text-center text-sm text-text-secondary">{blocked}</p> : null}
          <Button type="button" variant="primary" className="min-h-12 w-full" disabled={Boolean(blocked) || mutation.isPending} data-testid="edit-total-go" onClick={() => { setError(null); mutation.mutate(); }}>
            {mutation.isPending ? 'กำลังบันทึก…' : 'บันทึกยอดใหม่'}
          </Button>
          <Button type="button" variant="text" className="min-h-12 w-full" disabled={mutation.isPending} onClick={() => onClose()}>ยกเลิก</Button>
        </div>
      )}
    >
      <div className="flex flex-col gap-3">
        <p className="m-0 text-base">ยอดเดิม <b className="tabular-nums">{formatMoney(item.invoiceTotal)}</b></p>
        <label className="flex flex-col gap-1 text-sm font-bold text-text-secondary">
          <span>ยอดที่ถูกต้อง (บาท) <span className="font-normal text-text-muted">รวม VAT หลังหักมัดจำ</span></span>
          <input className={`${field} min-h-12 text-right font-bold tabular-nums`} value={total} inputMode="decimal" autoComplete="off" data-testid="edit-total-input" onChange={(e) => setTotal(e.target.value)} />
        </label>
        {expected ? (
          <p className="m-0 text-sm text-text-muted">
            ยอดที่คาดไว้ {formatMoney(expected.amount)} (มูลค่า {formatMoney(expected.goodsValue)} หักมัดจำ {formatMoney(expected.depositShare)})
          </p>
        ) : null}
        <label className="flex flex-col gap-1 text-sm font-bold text-text-secondary">
          เหตุผล
          <textarea className={`${field} min-h-24 py-2 font-normal`} value={reason} maxLength={500} required data-testid="edit-total-reason" onChange={(e) => setReason(e.target.value)} />
        </label>
        {item.slipPending ? (
          <p role="status" className="m-0 rounded-md bg-warning-bg px-3 py-2 text-sm text-warning" data-testid="edit-total-slip">
            {isAmount(total) && Number(amountOf(total)) === 0 ? 'สลิปที่ส่งจากใบกำกับนี้จะถูกถอนออก เพราะไม่มียอดต้องรับ' : 'ยอดสลิปที่รอยืนยันจะเปลี่ยนตามยอดใหม่'}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
