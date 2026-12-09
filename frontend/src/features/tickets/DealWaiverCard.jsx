// No deposit by approval (feedback #105) and "goods are here, nothing was ordered" (#107): docs/specs/0008. Every
// button follows the server's availableActions; this card decides no permission of its own.
import { forwardRef, useImperativeHandle, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { FieldLabel } from './dealDialogParts.jsx';

const DIALOGS = {
  ask: { title: 'ขอไม่เก็บมัดจำ', submit: 'ส่งขออนุมัติ', field: 'เหตุผล', hint: 'ผู้จัดการฝ่ายขายหรือ CEO เป็นผู้อนุมัติ ไม่ต้องแก้ใบเสนอราคา', required: true },
  approve: { title: 'อนุมัติไม่เก็บมัดจำ', submit: 'อนุมัติ', field: 'หมายเหตุ', hint: 'งานจะข้ามมัดจำไปรอส่งสินค้า', required: false },
  reject: { title: 'ไม่อนุมัติ', submit: 'ยืนยันไม่อนุมัติ', field: 'เหตุผล', required: true },
  goods: { title: 'สินค้าถึงแล้ว ไม่ต้องสั่งซื้อ', submit: 'ยืนยัน ไปรอส่ง', field: 'เหตุผล', hint: 'ใช้เมื่อสินค้ามาจากรายการสั่งซื้ออื่น งานจะไปขั้นรอส่งสินค้า', required: true },
};

// A pending / rejected request shows on ภาพรวม (`inline`); asking and ไม่ต้องสั่งซื้อ are ⋯ menu items (U1), opened through the ref.
export const DealWaiverCard = forwardRef(function DealWaiverCard({ ticketId, availableActions, onUpdated, showToast, inline = true }, ref) {
  const queryClient = useQueryClient();
  const names = new Set(availableActions.map((a) => a.action));
  const [dialog, setDialog] = useState(null);
  const [text, setText] = useState('');
  const [targetId, setTargetId] = useState(null); // the request the open dialog is about
  const queryKey = ['tickets', 'deposit-waiver', Number(ticketId)];
  const { data, isError, refetch } = useQuery({ queryKey, queryFn: () => api.tickets.getDepositWaiver(ticketId) });
  const request = data?.request;

  const save = useMutation({
    mutationFn: (kind) => {
      if (kind === 'ask') return api.tickets.requestDepositWaiver(ticketId, { reason: text.trim() });
      if (kind === 'goods') return api.tickets.receiveGoodsWithoutOrder(ticketId, { reason: text.trim() });
      return api.tickets.decideDepositWaiver(ticketId, { requestId: targetId, approve: kind === 'approve', note: text.trim() || null });
    },
    onSuccess: (response) => {
      setDialog(null);
      onUpdated(response.ticket);
      queryClient.invalidateQueries({ queryKey });
      showToast('success', 'บันทึกแล้ว');
    },
    onError: (error) => {
      showToast('error', error.message);
      setDialog(null); // read it again before deciding again
      queryClient.invalidateQueries({ queryKey }); // show the request as it is now
    },
  });
  const open = (kind) => { setText(''); setTargetId(request?.id ?? null); setDialog(kind); };

  const pending = request?.status === 'PENDING';
  const rejected = request?.status === 'REJECTED' && names.has('REQUEST_DEPOSIT_WAIVER');
  const canAsk = names.has('REQUEST_DEPOSIT_WAIVER');
  const canDecide = pending && names.has('DECIDE_DEPOSIT_WAIVER');
  const canGoods = names.has('GOODS_WITHOUT_ORDER');
  useImperativeHandle(ref, () => ({
    ask: () => { if (canAsk) open('ask'); },
    goods: () => { if (canGoods) open('goods'); },
  }));
  // Only a viewer who may be asked to decide loses anything when the lookup fails.
  if (inline && isError && !data && names.has('DECIDE_DEPOSIT_WAIVER')) {
    return (
      <section data-testid="deal-waiver-card" className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-surface px-4 py-3">
        <p className="m-0 text-sm">โหลดคำขอไม่เก็บมัดจำไม่สำเร็จ</p>
        <Button type="button" variant="secondary" className="min-h-[44px]" onClick={() => refetch()}>ลองใหม่</Button>
      </section>
    );
  }
  if (!pending && !rejected && !canAsk && !canGoods) return null;
  // A save in flight owns the dialog: closing it would let its callback close the next one.
  const close = () => { if (!save.isPending) setDialog(null); };
  const copy = dialog ? DIALOGS[dialog] : null;

  const showInline = inline && (pending || rejected);

  return (
    <>
      {showInline ? (
    <section data-testid="deal-waiver-card" aria-label="มัดจำและการสั่งซื้อ" className="flex flex-col gap-2 rounded-md border border-border bg-surface px-4 py-3">
      {pending ? (
        <p className="m-0 text-sm">
          <strong>ขอไม่เก็บมัดจำ · รออนุมัติ</strong>
          <span className="block text-text-secondary">{request.requestedByName ? `${request.requestedByName}: ` : ''}{request.reason}</span>
        </p>
      ) : null}
      {rejected ? (
        <p className="m-0 text-sm text-text-secondary">คำขอไม่เก็บมัดจำไม่ได้รับอนุมัติ{request.decisionNote ? `: ${request.decisionNote}` : ''}</p>
      ) : null}
      <div className="flex flex-wrap gap-2 [&>button]:min-h-[44px]">
        {canDecide ? <Button type="button" onClick={() => open('approve')}>อนุมัติไม่เก็บมัดจำ</Button> : null}
        {canDecide ? <Button type="button" variant="danger" onClick={() => open('reject')}>ไม่อนุมัติ</Button> : null}
      </div>
    </section>
      ) : null}
      {copy ? (
        <Modal
          title={copy.title}
          subtitle={copy.hint}
          onClose={close}
          footer={(
            <>
              <Button type="button" variant="secondary" disabled={save.isPending} onClick={close}>ยกเลิก</Button>
              <Button type="button" disabled={save.isPending || (copy.required && !text.trim())} onClick={() => save.mutate(dialog)}>
                {save.isPending ? 'กำลังบันทึก…' : copy.submit}
              </Button>
            </>
          )}
        >
          <div className="grid gap-1.5">
            <FieldLabel htmlFor="deal-waiver-text" required={copy.required} optional={!copy.required}>{copy.field}</FieldLabel>
            <textarea id="deal-waiver-text" className="min-h-20" maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
          </div>
        </Modal>
      ) : null}
    </>
  );
});
