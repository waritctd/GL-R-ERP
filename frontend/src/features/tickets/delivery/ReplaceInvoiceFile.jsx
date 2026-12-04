/* Tokens only. Swaps a wrong PDF on a confirmed tax invoice without cancelling it: number, amount and status stay. */
import { useRef } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../api/index.js';
import { queryKeys } from '../../../api/queryKeys.js';
import { Button } from '../../../components/common/Button.jsx';
import { MAX_UPLOAD_BYTES } from './deliveryRound.js';

export function ReplaceInvoiceFile({ roundId, attachmentId, ticketId }) {
  const queryClient = useQueryClient();
  const picker = useRef(null);
  const replace = useMutation({
    mutationFn: (file) => {
      if (file.size > MAX_UPLOAD_BYTES) throw new Error('ไฟล์มีขนาดใหญ่เกินไป (สูงสุด 10 MB)');
      return api.deliveryRequests.replaceInvoiceFile(roundId, file, attachmentId);
    },
    // Refetch on failure too: "the file was changed already" needs the new one on screen before a retry.
    onSettled: () => Promise.all([
      queryKeys.deliveryRequests(ticketId), queryKeys.issuedInvoices(), queryKeys.ticketAttachments(ticketId), queryKeys.ticketDetail(ticketId),
    ].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  });
  return (
    <div className="flex w-full flex-col items-center gap-1">
      <input ref={picker} type="file" accept="application/pdf,.pdf" hidden data-testid={`replace-invoice-input-${roundId}`}
        onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) replace.mutate(file); }} />
      <Button type="button" variant="secondary" className="min-h-12 w-full" disabled={replace.isPending} data-testid={`replace-invoice-${roundId}`}
        onClick={() => picker.current?.click()}>
        {replace.isPending ? 'กำลังเปลี่ยนไฟล์…' : 'เปลี่ยนไฟล์ใบกำกับ'}
      </Button>
      <small className="text-center text-xs text-text-muted">เปลี่ยนเฉพาะไฟล์ PDF เลขที่และยอดคงเดิม</small>
      {replace.isSuccess ? <p role="status" className="m-0 text-sm text-success">เปลี่ยนไฟล์แล้ว</p> : null}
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
