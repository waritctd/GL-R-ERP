// The import request waits for the deposit unless the CEO approves (request 143): docs/specs/0034. The server says
// whether the งาน is blocked and which buttons this viewer gets (availableActions); this card decides no permission.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { FieldLabel } from './dealDialogParts.jsx';

const DIALOGS = {
  ask: { title: 'ขอ CEO อนุมัติสั่งก่อนรับมัดจำ', submit: 'ส่งขออนุมัติ', field: 'เหตุผล', hint: 'CEO เป็นผู้อนุมัติ มัดจำยังต้องเก็บตามเดิม', required: true },
  approve: { title: 'อนุมัติให้สั่งก่อนรับมัดจำ', submit: 'อนุมัติ', field: 'หมายเหตุ', hint: 'งานนี้จะออกใบขอซื้อ (IR) ได้ทันที มัดจำยังต้องเก็บตามเดิม', required: false },
  direct: { title: 'อนุมัติให้สั่งก่อนรับมัดจำ', submit: 'อนุมัติ', field: 'เหตุผล', hint: 'งานนี้จะออกใบขอซื้อ (IR) ได้ทันที มัดจำยังต้องเก็บตามเดิม', required: true },
  reject: { title: 'ไม่อนุมัติ', submit: 'ยืนยันไม่อนุมัติ', field: 'เหตุผล', required: true },
};

export function DealIrBeforeDepositCard({ ticketId, availableActions, paymentStatus, depositPolicy, onUpdated, showToast }) {
  const queryClient = useQueryClient();
  const names = new Set(availableActions.map((a) => a.action));
  const [dialog, setDialog] = useState(null);
  const [text, setText] = useState('');
  const [targetId, setTargetId] = useState(null); // the request the open dialog is about
  // The payment status and policy are in the key: accounting confirming the deposit opens the IR without a reload.
  const queryKey = ['tickets', 'ir-before-deposit', Number(ticketId), paymentStatus ?? null, depositPolicy ?? null];
  // Always fresh on open: the CEO must see a request that came in since the page was last read.
  const { data } = useQuery({ queryKey, queryFn: () => api.tickets.getIrBeforeDeposit(ticketId), staleTime: 0 });
  const request = data?.request;
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['tickets', 'ir-before-deposit', Number(ticketId)] });

  const save = useMutation({
    mutationFn: (kind) => {
      if (kind === 'ask') return api.tickets.requestIrBeforeDeposit(ticketId, { reason: text.trim() });
      if (kind === 'cancel') return api.tickets.cancelIrBeforeDeposit(ticketId, { requestId: request.id });
      if (kind === 'direct') return api.tickets.decideIrBeforeDeposit(ticketId, { requestId: null, approve: true, note: text.trim() });
      return api.tickets.decideIrBeforeDeposit(ticketId, { requestId: targetId, approve: kind === 'approve', note: text.trim() || null });
    },
    onSuccess: (response) => {
      setDialog(null);
      onUpdated(response.ticket);
      refresh();
      showToast('success', 'บันทึกแล้ว');
    },
    onError: (error) => {
      showToast('error', error.message);
      setDialog(null); // read it again before deciding again
      refresh();
    },
  });
  const open = (kind) => { setText(''); setTargetId(request?.id ?? null); setDialog(kind); };

  if (!data) return null;
  const blocked = data.blocked;
  const pending = blocked && request?.status === 'PENDING';
  const rejected = blocked && request?.status === 'REJECTED';
  // Approved and the deposit still not in: say why the IR is open. Once the money is in, the note has no use.
  const approved = !blocked && request?.status === 'APPROVED' && depositPolicy === 'REQUIRED'
    && !['DEPOSIT_PAID', 'AWAITING_FINAL_PAYMENT', 'FULLY_PAID'].includes(paymentStatus);
  if (!blocked && !approved) return null;
  const canDecide = names.has('DECIDE_IR_BEFORE_DEPOSIT');
  const close = () => { if (!save.isPending) setDialog(null); };
  const copy = dialog ? DIALOGS[dialog] : null;

  return (
    <>
      <section data-testid="ir-before-deposit-card" aria-label="ใบขอซื้อ (IR) และมัดจำ" className="flex flex-col gap-2 rounded-md border border-border bg-surface px-4 py-3">
        {approved ? (
          <p className="m-0 text-sm">
            <strong>CEO อนุมัติให้สั่งก่อนรับมัดจำแล้ว</strong>
            <span className="block text-text-secondary">ออกใบขอซื้อ (IR) ได้ มัดจำยังต้องเก็บตามเดิม{request.decidedByName ? ` · อนุมัติโดย ${request.decidedByName}` : ''}</span>
          </p>
        ) : (
          <p className="m-0 text-sm">
            <strong>{pending ? 'ขอสั่งของก่อนรับมัดจำ · รอ CEO อนุมัติ' : 'ยังออกใบขอซื้อ (IR) ไม่ได้ · รอรับมัดจำ'}</strong>
            <span className="block text-text-secondary">
              {pending
                ? `${request.requestedByName ? `${request.requestedByName}: ` : ''}${request.reason}`
                : 'ออกได้เมื่อบัญชียืนยันรับมัดจำแล้ว หรือ CEO อนุมัติให้สั่งก่อนรับมัดจำ'}
            </span>
            {rejected ? <span className="block text-text-secondary">คำขอล่าสุดไม่ได้รับอนุมัติ{request.decisionNote ? `: ${request.decisionNote}` : ''}</span> : null}
          </p>
        )}
        {blocked ? (
          <div className="flex flex-wrap gap-2 [&>button]:min-h-[44px]">
            {names.has('REQUEST_IR_BEFORE_DEPOSIT') ? <Button type="button" onClick={() => open('ask')}>{rejected ? 'ขออนุมัติอีกครั้ง' : 'ขอ CEO อนุมัติ'}</Button> : null}
            {canDecide ? <Button type="button" onClick={() => open(pending ? 'approve' : 'direct')}>อนุมัติให้สั่งก่อนรับมัดจำ</Button> : null}
            {canDecide && pending ? <Button type="button" variant="danger" onClick={() => open('reject')}>ไม่อนุมัติ</Button> : null}
            {pending && names.has('CANCEL_IR_BEFORE_DEPOSIT') ? (
              <Button type="button" variant="secondary" disabled={save.isPending} onClick={() => save.mutate('cancel')}>ยกเลิกคำขอ</Button>
            ) : null}
          </div>
        ) : null}
      </section>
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
            <FieldLabel htmlFor="ir-before-deposit-text" required={copy.required} optional={!copy.required}>{copy.field}</FieldLabel>
            <textarea id="ir-before-deposit-text" className="min-h-20" maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
          </div>
        </Modal>
      ) : null}
    </>
  );
}
