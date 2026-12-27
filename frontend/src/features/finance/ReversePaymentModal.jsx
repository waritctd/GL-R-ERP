import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { canAccessPath } from '../../app/permissions.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { FieldLabel, InfoNote, PickChips } from '../tickets/dealDialogParts.jsx';
import { paymentRowTitle } from './moneyMilestone.js';
import { REVERSAL_REASONS, baht, figure, paymentStatusWords } from './paymentReversal.js';

const OPTIONS = Object.entries(REVERSAL_REASONS).map(([value, label]) => ({ value, label }));

function BlockerLink({ blocker, user, onClose }) {
  if (!blocker.link) return null;
  const className = 'inline-flex min-h-11 items-center whitespace-nowrap rounded-md border border-border bg-surface px-3 font-bold text-text hover:bg-surface-hover';
  if (!canAccessPath(blocker.link.split('?')[0], user)) return null;
  return <Link className={className} to={blocker.link} onClick={onClose}>{blocker.linkLabel}</Link>;
}

/** ยกเลิกการรับเงิน (drawing UP1): what the reversal changes, or what stands on the money and has to go first. */
export function ReversePaymentModal({ deal, receipt, user, onDone, onClose }) {
  const phone = useIsMobile();
  const [reason, setReason] = useState(null);
  const [note, setNote] = useState('');
  const preview = useQuery({
    queryKey: queryKeys.paymentReversal(deal.id, receipt.id),
    queryFn: () => api.finance.reversalPreview(deal.id, receipt.id).then((r) => r.preview),
    staleTime: 0,
    gcTime: 0,
  });
  const reverse = useMutation({
    mutationFn: () => api.finance.reversePayment(deal.id, receipt.id, { reason, note: note.trim() || undefined }),
    onSuccess: (response) => onDone(response.deal),
    // Someone else may have changed what stands on this money: ask again.
    onError: () => preview.refetch(),
  });
  const p = preview.data;
  const blockers = p?.blockers ?? [];
  const blocked = blockers.length > 0;
  const busy = reverse.isPending;
  const close = busy ? undefined : onClose;

  let footer;
  if (blocked) {
    footer = <Button type="button" variant="secondary" className={phone ? 'min-h-11 w-full' : undefined} onClick={() => onClose()}>ปิด</Button>;
  } else {
    const submit = (
      <Button type="button" variant="danger" className={phone ? 'min-h-11 w-full' : 'whitespace-nowrap'} disabled={!reason || !p} loading={busy} onClick={() => reverse.mutate()}>
        ยกเลิกการรับเงิน
      </Button>
    );
    footer = phone ? submit : (
      <>
        <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>กลับ</Button>
        {submit}
      </>
    );
  }

  const row = (label, value) => (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-b border-border py-2 last:border-b-0">
      <span className="text-text-muted">{label}</span>
      <b className="tabular-nums text-text">{value}</b>
    </div>
  );

  return (
    <Modal
      title="ยกเลิกการรับเงิน"
      closeLabel="กลับ"
      onClose={close}
      footer={footer}
    >
      <div className="grid gap-4 text-sm">
        {preview.isPending ? <p className="m-0 text-text-muted">กำลังตรวจสอบ…</p> : null}
        {preview.isError ? <p role="alert" className="m-0 font-bold text-danger">{preview.error.message}</p> : null}
        {reverse.isError && !blocked ? <p role="alert" className="m-0 font-bold text-danger">{reverse.error.message}</p> : null}
        {blocked ? (
          <div>
            <b className="text-md text-text">{`ยังยกเลิกไม่ได้ มี ${blockers.length} อย่างที่คิดจากเงินก้อนนี้`}</b>
            <p className="m-0 mt-1 mb-3 text-text-secondary">จัดการตามลำดับ แล้วกลับมายกเลิกการรับเงินได้</p>
          <ol className="m-0 grid list-none gap-0 p-0">
            {blockers.map((b, i) => (
              <li key={`${b.code}-${i}`} data-testid={`blocker-${b.code}`} className="flex items-center justify-between gap-3 border-t border-border py-2.5">
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <b className="text-text">{`${i + 1}. ${b.title}`}</b>
                  <span className="text-text-muted">{b.detail}</span>
                </span>
                <BlockerLink blocker={b} user={user} onClose={onClose} />
              </li>
            ))}
          </ol>
          </div>
        ) : null}
        {p && !blocked ? (
          <>
            <div>
              {row('รายการ', `${paymentRowTitle(receipt, deal.money)} ${baht(p.amount)}`)}
              {row('ยอดรับแล้ว', `${figure(p.paidBefore)} → ${baht(p.paidAfter)}`)}
              {row('ค้างรับ', `${figure(p.outstandingBefore)} → ${baht(p.outstandingAfter)}`)}
              {row('สถานะเงิน', p.paymentStatusBefore === p.paymentStatusAfter
                ? paymentStatusWords(p.paymentStatusAfter)
                : `${paymentStatusWords(p.paymentStatusBefore)} → ${paymentStatusWords(p.paymentStatusAfter)}`)}
            </div>
            {p.slipReturns ? <InfoNote testId="reversal-slip-note">สลิปของรายการนี้กลับไปเป็น “สลิปรอยืนยัน” ใช้ยืนยันใหม่หรือส่งกลับได้</InfoNote> : null}
            <div className="grid gap-1.5">
              <b className="text-text-secondary mobile:hidden">เหตุผล</b>
              <PickChips label="เหตุผล" rowsOnPhone value={reason} onChange={setReason} options={OPTIONS} />
            </div>
            <div className="grid gap-1.5">
              <FieldLabel htmlFor="reverse-payment-note" optional>หมายเหตุ</FieldLabel>
              <textarea id="reverse-payment-note" className="min-h-16" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </>
        ) : null}
      </div>
    </Modal>
  );
}
