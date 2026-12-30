import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';

/** The server's 409 POSSIBLE_DUPLICATE: the money may already be on the deal as an uploaded Express receipt. */
export function PossibleDuplicateDialog({ expressDocNo, busy, onConfirm, onCancel }) {
  return (
    <ConfirmDialog
      open
      title="อาจซ้ำกับรายการที่อัปโหลดแล้ว"
      confirmLabel="เป็นคนละรายการ บันทึกต่อ"
      cancelLabel="ไม่บันทึก"
      busy={busy}
      message={(
        <p className="m-0 text-text-secondary leading-normal">
          {'อาจซ้ำกับ ' + expressDocNo + ' ที่อัปโหลดแล้ว — ยอดเท่ากันและวันที่ใกล้กันบนงานนี้ บันทึกต่อเฉพาะเมื่อเป็นเงินคนละรายการ'}
        </p>
      )}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}
