/* Tokens only. Forwarding cannot be taken back, so the warehouse confirms it first: a short bottom sheet (phone design
 * M15 pattern) with one primary. */
import { useState } from 'react';
import { Button } from '../../../components/common/Button.jsx';
import { Modal } from '../../../components/common/Modal.jsx';
import { ThaiDateInput } from '../../../components/common/ThaiDateInput.jsx';
import { bangkokTodayIso } from '../../../utils/format.js';

export function ForwardSheet({ round, pending, onConfirm, onClose }) {
  // Feedback #120: the day the warehouse plans to ship, so the invoice issuer can work the queue in that order.
  const [shipDate, setShipDate] = useState('');
  return (
    <Modal
      title="ส่งต่อให้ออกใบกำกับ"
      onClose={pending ? () => {} : onClose}
      testId="forward-sheet"
      footer={(
        <div className="flex w-full flex-col gap-1">
          <Button type="button" variant="primary" className="w-full" disabled={pending} data-testid="forward-confirm" onClick={() => onConfirm(shipDate)}>
            {pending ? 'กำลังส่งต่อ…' : 'ส่งต่อ'}
          </Button>
          <Button type="button" variant="text" className="min-h-12 w-full" disabled={pending} onClick={onClose}>ยกเลิก</Button>
        </div>
      )}
    >
      <p className="m-0 text-base">รอบส่งที่ {round.roundNo} จะไปที่ผู้ออกใบกำกับภาษี และย้อนกลับไม่ได้</p>
      <label htmlFor="forward-ship-date" className="mt-3 grid gap-1.5">
        <span className="text-sm font-bold text-text">วันที่จะส่ง <span className="font-normal text-text-muted">ไม่บังคับ</span></span>
        <ThaiDateInput id="forward-ship-date" min={bangkokTodayIso()} value={shipDate} onChange={(e) => setShipDate(e.target.value)} />
      </label>
    </Modal>
  );
}
