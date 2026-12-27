import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { dealStageLabel } from '../../utils/format.js';
import { FieldLabel, PickChips } from './dealDialogParts.jsx';
import { CANCEL_UNDO_REASON_LABEL, labelledReasons } from './stageMeta.js';

/** เปิดงานที่ยกเลิกอีกครั้ง (drawing UC1): what comes back, what does not, one required reason, an optional note. */
export function ReopenCancelledModal({ ticketId, entryChannel, onClose, onSubmit, submitting }) {
  const [reason, setReason] = useState(null);
  const [note, setNote] = useState('');
  const preview = useQuery({
    queryKey: queryKeys.ticketCancelUndo(ticketId),
    queryFn: () => api.tickets.cancelUndoPreview(ticketId),
  });
  const lost = preview.data?.unrestoredPricingRequests ?? 0;

  return (
    <Modal
      title="เปิดงานที่ยกเลิกอีกครั้ง"
      closeLabel="กลับ"
      onClose={onClose}
      footer={(
        <>
          <Button type="button" variant="secondary" onClick={onClose}>กลับ</Button>
          <Button
            type="button"
            variant="primary"
            disabled={!reason || submitting || !preview.data}
            onClick={() => onSubmit({ reason, note: note.trim() || undefined })}
          >
            {submitting ? 'กำลังบันทึก…' : 'เปิดงานอีกครั้ง'}
          </Button>
        </>
      )}
    >
      <div className="flex flex-col gap-4">
        {preview.isError ? <p role="alert" className="m-0 text-sm font-bold text-danger">{preview.error.message}</p> : null}
        {preview.data ? (
          <div data-testid="cancel-undo-returns" className="grid gap-1 rounded-lg bg-info-bg px-3.5 py-3 text-sm leading-relaxed">
            <b>สิ่งที่จะกลับมา</b>
            <span>งานกลับไปขั้น {dealStageLabel(preview.data.salesStage, entryChannel).label} เหมือนก่อนยกเลิก</span>
            <span>{lost > 0 ? 'เงินที่รับแล้ว และการส่งของ อยู่ครบเหมือนเดิม' : 'ใบเสนอราคา เงินที่รับแล้ว และการส่งของ อยู่ครบเหมือนเดิม'}</span>
          </div>
        ) : null}
        {lost > 0 ? (
          <div data-testid="cancel-undo-lost" className="grid gap-1 rounded-lg bg-warning-bg px-3.5 py-3 text-sm leading-relaxed">
            <b>ราคาโรงงานของคำขอราคา {lost} ใบ ไม่กลับมาเอง</b>
            <span>งานนี้ยกเลิกก่อนระบบเก็บค่าเดิมไว้ เปิดงานแล้วส่งคำขอราคาใหม่ให้ฝ่ายนำเข้า ใบเสนอราคาของคำขอเหล่านั้นต้องออกใหม่</span>
          </div>
        ) : null}
        <div className="grid gap-1.5">
          <b className="text-sm text-text-secondary mobile:hidden">เหตุผล</b>
          <PickChips
            label="เหตุผล"
            rowsOnPhone
            value={reason}
            onChange={setReason}
            options={labelledReasons(Object.keys(CANCEL_UNDO_REASON_LABEL), CANCEL_UNDO_REASON_LABEL)
              .map((r) => ({ value: r.code, label: r.label }))}
          />
        </div>
        <div className="grid gap-1.5">
          <FieldLabel htmlFor="reopen-cancelled-note" optional>หมายเหตุ</FieldLabel>
          <textarea id="reopen-cancelled-note" className="min-h-16" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
      </div>
    </Modal>
  );
}
