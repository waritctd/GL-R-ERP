/* Tokens only. Swaps a wrong PDF on a confirmed tax invoice without cancelling it: number, amount and status stay. */
import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../api/index.js';
import { queryKeys } from '../../../api/queryKeys.js';
import { Button } from '../../../components/common/Button.jsx';
import { Modal } from '../../../components/common/Modal.jsx';
import { MAX_UPLOAD_BYTES } from './deliveryRound.js';

/** The server read another buyer off the attached PDF (spec 0014, AC-9). A warning only: nothing is blocked or stored. */
export function BuyerMismatchWarning({ mismatch }) {
  if (!mismatch) return null;
  const line = (name, taxId) => [name || 'อ่านชื่อไม่ได้', taxId ? `เลขผู้เสียภาษี ${taxId}` : null].filter(Boolean).join(' · ');
  return (
    <div role="alert" className="w-full rounded-md bg-warning-bg px-3 py-2 text-left text-sm text-warning [overflow-wrap:anywhere]" data-testid="invoice-buyer-mismatch">
      <b className="block">ชื่อผู้ซื้อในไฟล์ PDF ไม่ตรงกับลูกค้าของคำขอนี้ กรุณาตรวจใบกำกับ</b>
      <span className="block">ในไฟล์: {line(mismatch.pdfName, mismatch.pdfTaxId)}</span>
      <span className="block">ของคำขอนี้: {line(mismatch.roundName, mismatch.roundTaxId)}</span>
    </div>
  );
}

export function ReplaceInvoiceFile({ roundId, attachmentId, ticketId }) {
  const queryClient = useQueryClient();
  const picker = useRef(null);
  // Spec 0015 S2: a swapped file is a document correction, so the person says why (kept in the round's history).
  const [file, setFile] = useState(null);
  const [reason, setReason] = useState('');
  const replace = useMutation({
    mutationFn: ({ file: chosen, why }) => {
      if (chosen.size > MAX_UPLOAD_BYTES) throw new Error('ไฟล์มีขนาดใหญ่เกินไป (สูงสุด 10 MB)');
      return api.deliveryRequests.replaceInvoiceFile(roundId, chosen, attachmentId, why);
    },
    // Refetch on failure too: "the file was changed already" needs the new one on screen before a retry.
    onSettled: () => Promise.all([
      queryKeys.deliveryRequests(ticketId), queryKeys.issuedInvoices(), queryKeys.ticketAttachments(ticketId), queryKeys.ticketDetail(ticketId),
    ].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  });
  return (
    <div className="flex w-full flex-col items-center gap-1">
      <input ref={picker} type="file" accept="application/pdf,.pdf" hidden data-testid={`replace-invoice-input-${roundId}`}
        onChange={(e) => { const picked = e.target.files?.[0]; e.target.value = ''; if (picked) { setReason(''); setFile(picked); } }} />
      <Button type="button" variant="text" className="min-h-11" disabled={replace.isPending} data-testid={`replace-invoice-${roundId}`}
        onClick={() => picker.current?.click()}>
        {replace.isPending ? 'กำลังเปลี่ยนไฟล์…' : 'เปลี่ยนไฟล์ใบกำกับ'}
      </Button>
      <small className="text-center text-xs text-text-muted">เปลี่ยนเฉพาะไฟล์ PDF เลขที่และยอดคงเดิม</small>
      {file ? (
        <Modal title="เหตุผลที่เปลี่ยนไฟล์ใบกำกับ" size="sm" testId="replace-reason-sheet" onClose={() => setFile(null)}
          footer={(
            <div className="flex w-full flex-col gap-1">
              <Button type="button" variant="primary" className="min-h-11 w-full" data-testid="replace-reason-go"
                disabled={reason.trim().length < 5} onClick={() => { replace.mutate({ file, why: reason.trim() }); setFile(null); }}>
                เปลี่ยนไฟล์
              </Button>
              <Button type="button" variant="text" className="min-h-12 w-full" onClick={() => setFile(null)}>ไม่เปลี่ยน</Button>
            </div>
          )}>
          <label className="flex flex-col gap-1 text-sm font-bold text-text-secondary">
            เหตุผล <span className="font-normal text-text-muted">5 ถึง 1,000 ตัวอักษร</span>
            <textarea className="min-h-20 w-full rounded-md border border-border-input bg-surface px-3 py-2 text-base font-normal" value={reason}
              maxLength={1000} data-testid="replace-reason" onChange={(e) => setReason(e.target.value)} />
          </label>
        </Modal>
      ) : null}
      {replace.isSuccess ? <p role="status" className="m-0 text-sm text-success">เปลี่ยนไฟล์แล้ว</p> : null}
      <BuyerMismatchWarning mismatch={replace.data?.buyerMismatch} />
      {replace.isError ? <p role="alert" className="m-0 text-sm text-danger">{replace.error.message}</p> : null}
    </div>
  );
}

/** The round-card form: shown to the people who may correct the invoice (the ones the server gives a void answer to). */
export function RoundInvoiceReplace({ round, ticketId }) {
  const file = round.files.find((f) => f.kind === 'INVOICE');
  const mayCorrect = round.viewer?.canVoid || Boolean(round.viewer?.voidBlockedReason);
  if (round.status !== 'INVOICED' || !mayCorrect || !file) return null;
  return <ReplaceInvoiceFile roundId={round.id} attachmentId={file.attachmentId} ticketId={ticketId} />;
}
