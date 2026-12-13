/* Tokens only. Spec 0023 p10-11: a proof of delivery attached by mistake is replaced or taken out (the old file stays, as
 * DELIVERY_PROOF_REMOVED). One piece for the round page and the job's ส่งของ tab, so both offer it to the same people with the
 * same words. The caller decides who sees it (the server's canChangeProof / the proof-writer rule) and passes `roundId`. */
import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../api/index.js';
import { queryKeys } from '../../../api/queryKeys.js';
import { ConfirmDialog } from '../../../components/common/ConfirmDialog.jsx';
import { OverflowMenu } from '../../../components/common/OverflowMenu.jsx';

/** -> { menuFor(file), host, busy, error }. `menuFor(file)` is the ⋯ for one DELIVERY_PROOF file; `host` is rendered once
 * (the hidden file picker and the confirm). Every screen that shows the request or its files is refreshed. */
export function useProofChange({ roundId, ticketId = null, disabled = false }) {
  const queryClient = useQueryClient();
  const replaceRef = useRef(null);
  const [replacing, setReplacing] = useState(null); // the proof a picked file replaces
  const [removing, setRemoving] = useState(null); // the proof waiting on its confirm
  const change = useMutation({
    mutationFn: ({ old, file }) => (file
      ? api.deliveryRequests.replaceProof(Number(roundId), old.attachmentId, file)
      : api.deliveryRequests.removeProof(Number(roundId), old.attachmentId)),
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.roundDetail(roundId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.deliveryTripsHome() }),
      queryClient.invalidateQueries({ queryKey: ['delivery-rounds'] }),
      ...(ticketId ? [
        queryClient.invalidateQueries({ queryKey: queryKeys.deliveryRequests(ticketId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.ticketAttachments(ticketId) }), // the deal's ไฟล์ count and list
      ] : []),
    ]),
  });
  const busy = change.isPending || disabled;
  const menuFor = (f) => (
    <OverflowMenu
      label="แก้หลักฐานส่งมอบ"
      sheetTitle="หลักฐานส่งมอบที่แนบผิด"
      triggerProps={{ 'data-testid': `round-proof-menu-${f.attachmentId}` }}
      items={[
        { key: 'replace', label: 'เปลี่ยนเป็นไฟล์ใหม่', icon: 'upload', disabled: busy, onSelect: () => { setReplacing(f); replaceRef.current?.click(); } },
        { key: 'remove', label: 'นำไฟล์นี้ออก', icon: 'close', tone: 'danger', disabled: busy, onSelect: () => setRemoving(f) },
      ]}
    />
  );
  const host = (
    <>
      <input ref={replaceRef} type="file" className="sr-only" tabIndex={-1} aria-hidden="true" data-testid="round-proof-replace-input"
        onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file && replacing) { change.reset(); change.mutate({ old: replacing, file }); } setReplacing(null); }} />
      {removing ? (
        <ConfirmDialog
          open
          title="นำหลักฐานส่งมอบออก"
          message={`${removing.fileName} จะไม่นับเป็นหลักฐานส่งมอบ แต่ยังเปิดดูได้ และบันทึกไว้ในประวัติ`}
          confirmLabel="นำไฟล์ออก"
          busy={busy}
          onConfirm={() => { change.reset(); change.mutate({ old: removing }); setRemoving(null); }}
          onCancel={() => setRemoving(null)}
        />
      ) : null}
    </>
  );
  return { menuFor, host, busy, error: change.error?.message ?? null };
}
