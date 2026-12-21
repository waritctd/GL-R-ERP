// "ปรับสถานะให้ตรงกับความจริง": an old deal is brought up to its real stage (or real rep) by approval, spec 0009.
// Every button follows the server's availableActions; this card decides no permission of its own.
import { forwardRef, useImperativeHandle, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { FieldLabel } from './dealDialogParts.jsx';
import { stageIndexIn } from './stageCatalog.js';

const CASES = [
  { kase: 'A', label: 'ส่งสินค้าแล้ว และจ่ายคอมมิชชันแล้ว', stage: 'CLOSED_PAID', result: 'ปิดงาน ชำระครบ (งานยังเปิดอยู่)' },
  { kase: 'E', label: 'ส่งสินค้าแล้ว ยังไม่จ่ายคอมมิชชัน', stage: 'DELIVERED', result: 'ส่งมอบแล้ว' },
  { kase: 'B', label: 'รับมัดจำแล้ว ไม่ต้องออก IR', stage: 'DELIVERY_SCHEDULING', result: 'รอส่งสินค้า' },
  { kase: 'C', label: 'ลูกค้าได้รับยกเว้นมัดจำ', stage: 'DELIVERY_SCHEDULING', result: 'รอส่งสินค้า' },
  { kase: 'D', label: 'ผู้อื่นบันทึกงานแทน ขอย้ายให้พนักงานขายตัวจริง', stage: null, result: 'เปลี่ยนเจ้าของงาน ขั้นงานคงเดิม' },
];
const caseOf = (kase) => CASES.find((c) => c.kase === kase);
const summaryOf = (r) => `${caseOf(r.kase)?.label ?? r.kase}${r.kase === 'D' ? `: ${r.toOwnerName}` : ` → ${caseOf(r.kase)?.result}`}`;

const DIALOGS = {
  ask: { title: 'ปรับสถานะให้ตรงกับความจริง', submit: 'ส่งขออนุมัติ', field: 'เหตุผล', hint: 'ผู้จัดการฝ่ายขายหรือ CEO เป็นผู้อนุมัติ', required: true },
  approve: { title: 'อนุมัติปรับสถานะ', submit: 'อนุมัติ', field: 'หมายเหตุ', required: false },
  reject: { title: 'ไม่อนุมัติ', submit: 'ยืนยันไม่อนุมัติ', field: 'เหตุผล', required: true },
  revert: { title: 'ย้อนการปรับสถานะ', submit: 'ยืนยันย้อนกลับ', field: 'เหตุผล', hint: 'งานจะกลับไปเป็นอย่างก่อนอนุมัติ', required: true },
};

// The card shows a pending / decided request on ภาพรวม (`inline`); asking is a ⋯ menu item (U1), opened through the ref.
export const DealStageCorrectionCard = forwardRef(function DealStageCorrectionCard({
  ticketId, salesStage, ownerId, catalog, availableActions, onUpdated, showToast, inline = true,
}, ref) {
  const queryClient = useQueryClient();
  const names = new Set(availableActions.map((a) => a.action));
  const [dialog, setDialog] = useState(null);
  const [text, setText] = useState('');
  const [kase, setKase] = useState('');
  const [newOwnerId, setNewOwnerId] = useState('');
  const [targetId, setTargetId] = useState(null); // the request the open dialog is about
  const queryKey = ['tickets', 'stage-correction', Number(ticketId)];
  const canAsk = names.has('REQUEST_STAGE_CORRECTION');
  const canDecideAny = names.has('DECIDE_STAGE_CORRECTION') || names.has('REVERT_STAGE_CORRECTION');
  // Always read: a requester whose request is pending has no correction action left.
  const { data, isError, refetch } = useQuery({ queryKey, queryFn: () => api.tickets.getStageCorrection(ticketId) });
  const request = data?.request;
  const revertible = data?.revertible;
  const owners = useQuery({
    queryKey: queryKeys.dealQuotationDisplayNameOptions(),
    queryFn: () => api.dealQuotations.displayNameOptions().then((r) => r.items ?? []),
    enabled: dialog === 'ask' && kase === 'D',
  });

  const save = useMutation({
    mutationFn: (kind) => {
      if (kind === 'ask') {
        return api.tickets.requestStageCorrection(ticketId, { kase, newOwnerId: kase === 'D' ? Number(newOwnerId) : null, reason: text.trim() });
      }
      if (kind === 'revert') return api.tickets.revertStageCorrection(ticketId, { requestId: targetId, reason: text.trim() });
      return api.tickets.decideStageCorrection(ticketId, { requestId: targetId, approve: kind === 'approve', note: text.trim() || null });
    },
    onSuccess: (response) => {
      setDialog(null);
      onUpdated(response.ticket);
      queryClient.invalidateQueries({ queryKey });
      showToast('success', 'บันทึกแล้ว');
    },
    onError: (error) => {
      // A refusal means what was read is stale: close and read again. Anything else keeps the draft for a retry.
      if (![403, 409].includes(error.status)) return;
      showToast('error', error.message);
      setDialog(null);
      queryClient.invalidateQueries({ queryKey });
    },
  });
  const open = (kind) => {
    setText(''); setKase(''); setNewOwnerId(''); save.reset();
    setTargetId((kind === 'revert' ? revertible : request)?.id ?? null);
    setDialog(kind);
  };

  useImperativeHandle(ref, () => ({ ask: () => { if (canAsk) open('ask'); } }));

  const pending = request?.status === 'PENDING';
  const canDecide = pending && names.has('DECIDE_STAGE_CORRECTION');
  const canRevert = Boolean(revertible) && names.has('REVERT_STAGE_CORRECTION');
  if (inline && isError && !data && canDecideAny) {
    return (
      <section data-testid="deal-stage-correction-card" className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-surface px-4 py-3">
        <p className="m-0 text-sm">โหลดคำขอปรับสถานะไม่สำเร็จ</p>
        <Button type="button" variant="secondary" className="min-h-[44px]" onClick={() => refetch()}>ลองใหม่</Button>
      </section>
    );
  }
  if (!pending && !canAsk && !canRevert) return null;
  // A save in flight owns the dialog: closing it would let its callback close the next one.
  const close = () => { if (!save.isPending) setDialog(null); };
  const copy = dialog ? DIALOGS[dialog] : null;
  // Forward only; D moves the owner, not the stage. An unloaded catalog filters nothing (the server refuses anyway).
  const choices = CASES.filter((c) => !c.stage || stageIndexIn(catalog, c.stage) < 0
    || stageIndexIn(catalog, c.stage) > stageIndexIn(catalog, salesStage));
  const incomplete = (dialog === 'ask' && (!kase || (kase === 'D' && !newOwnerId))) || (copy?.required && !text.trim());

  const showInline = inline && (pending || (request?.status === 'REJECTED' && canAsk) || canRevert);

  return (
    <>
      {showInline ? (
    <section data-testid="deal-stage-correction-card" aria-label="ปรับสถานะงาน" className="flex flex-col gap-2 rounded-md border border-border bg-surface px-4 py-3">
      {pending ? (
        <p className="m-0 text-sm">
          <strong>ขอปรับสถานะ · รออนุมัติ</strong>
          <span className="block">{summaryOf(request)}</span>
          <span className="block text-text-secondary">{request.requestedByName ? `${request.requestedByName}: ` : ''}{request.reason}</span>
        </p>
      ) : null}
      {request?.status === 'REJECTED' && canAsk ? (
        <p className="m-0 text-sm text-text-secondary">คำขอปรับสถานะไม่ได้รับอนุมัติ{request.decisionNote ? `: ${request.decisionNote}` : ''}</p>
      ) : null}
      {canRevert ? <p className="m-0 text-sm text-text-secondary">ปรับสถานะแล้ว: {summaryOf(revertible)}</p> : null}
      <div className="flex flex-wrap gap-2 [&>button]:min-h-[44px]">
        {canDecide ? <Button type="button" onClick={() => open('approve')}>อนุมัติปรับสถานะ</Button> : null}
        {canDecide ? <Button type="button" variant="danger" onClick={() => open('reject')}>ไม่อนุมัติ</Button> : null}
        {canRevert ? <Button type="button" variant="secondary" onClick={() => open('revert')}>ย้อนการปรับสถานะ</Button> : null}
      </div>
    </section>
      ) : null}
      {copy ? (
        <Modal
          title={copy.title}
          subtitle={copy.hint ?? (request ? summaryOf(request) : undefined)}
          onClose={close}
          footer={(
            <>
              <Button type="button" variant="secondary" disabled={save.isPending} onClick={close}>ยกเลิก</Button>
              <Button type="button" disabled={save.isPending || incomplete} onClick={() => save.mutate(dialog)}>
                {save.isPending ? 'กำลังบันทึก…' : copy.submit}
              </Button>
            </>
          )}
        >
          <div className="grid gap-3">
            {dialog === 'ask' ? (
              <fieldset className="m-0 grid gap-2 border-0 p-0">
                <legend className="mb-1.5 p-0 text-sm font-medium">งานนี้ตรงกับกรณีใด</legend>
                {choices.map((c) => (
                  <label key={c.kase} className="flex min-h-[44px] cursor-pointer items-start gap-2 rounded-md border border-border px-3 py-2 text-sm">
                    <input type="radio" name="stage-correction-case" className="mt-1" checked={kase === c.kase} onChange={() => setKase(c.kase)} />
                    <span>{c.label}<span className="block text-text-secondary">→ {c.result}</span></span>
                  </label>
                ))}
              </fieldset>
            ) : null}
            {dialog === 'ask' && kase === 'D' ? (
              <div className="grid gap-1.5">
                <FieldLabel htmlFor="stage-correction-owner" required>พนักงานขายตัวจริง</FieldLabel>
                <select id="stage-correction-owner" value={newOwnerId} onChange={(e) => setNewOwnerId(e.target.value)}>
                  <option value="">เลือกพนักงานขาย</option>
                  {(owners.data ?? []).filter((o) => o.id !== ownerId).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
                {owners.isError ? (
                  <p className="m-0 flex flex-wrap items-center gap-2 text-sm">
                    โหลดรายชื่อไม่สำเร็จ
                    <Button type="button" variant="secondary" className="min-h-[44px]" onClick={() => owners.refetch()}>ลองใหม่</Button>
                  </p>
                ) : null}
              </div>
            ) : null}
            <div className="grid gap-1.5">
              <FieldLabel htmlFor="stage-correction-text" required={copy.required} optional={!copy.required}>{copy.field}</FieldLabel>
              <textarea id="stage-correction-text" className="min-h-20" maxLength={2000} value={text} onChange={(e) => { setText(e.target.value); if (save.isError) save.reset(); }} />
            </div>
            {save.isError ? <p role="alert" className="m-0 text-sm text-danger">{save.error.message}</p> : null}
          </div>
        </Modal>
      ) : null}
    </>
  );
});
