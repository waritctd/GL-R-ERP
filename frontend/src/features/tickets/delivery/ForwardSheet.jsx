/* Tokens only. Forwarding cannot be taken back, so the warehouse confirms it first: a short bottom sheet (phone design
 * M15 pattern) with one primary. */
import { useState } from 'react';
import { Button } from '../../../components/common/Button.jsx';
import { Modal } from '../../../components/common/Modal.jsx';
import { ThaiDateInput } from '../../../components/common/ThaiDateInput.jsx';
import { bangkokTodayIso } from '../../../utils/format.js';

/** mode 'check': the round was invoiced outside, so the invoice side already has it and this only records the warehouse check (spec 0028). */
export function ForwardSheet({ round, mode = 'forward', pending, error = null, onConfirm, onClose }) {
  const check = mode === 'check';
  // Feedback #120: the day the warehouse plans to ship, so the invoice issuer can work the queue in that order.
  const [shipDate, setShipDate] = useState('');
  return (
    <Modal
      title={check ? 'ตรวจเอกสารคำขอส่งของ' : 'ส่งต่อให้ออกใบกำกับ'}
      onClose={pending ? () => {} : onClose}
      testId="forward-sheet"
      footer={(
        <div className="flex w-full flex-col gap-1">
          <Button type="button" variant="primary" className="w-full" disabled={pending} data-testid="forward-confirm" onClick={() => onConfirm(shipDate)}>
            {pending ? (check ? 'กำลังบันทึก…' : 'กำลังส่งต่อ…') : (check ? 'ตรวจเอกสารแล้ว' : 'ส่งต่อ')}
          </Button>
          <Button type="button" variant="text" className="min-h-12 w-full" disabled={pending} onClick={onClose}>ยกเลิก</Button>
        </div>
      )}
    >
      <p className="m-0 text-base">
        {check
          ? `คำขอส่งของ ครั้งที่ ${round.roundNo} ฝ่ายออกใบกำกับมีเรื่องนี้อยู่แล้ว การตรวจนี้บันทึกว่าคลังตรวจเอกสารแล้ว และย้อนกลับไม่ได้`
          : `คำขอส่งของ ครั้งที่ ${round.roundNo} จะไปที่ผู้ออกใบกำกับภาษี และย้อนกลับไม่ได้`}
      </p>
      <label htmlFor="forward-ship-date" className="mt-3 grid gap-1.5">
        <span className="text-sm font-bold text-text">วันที่จะส่ง <span className="font-normal text-text-muted">ไม่บังคับ</span></span>
        <ThaiDateInput id="forward-ship-date" min={bangkokTodayIso()} value={shipDate} onChange={(e) => setShipDate(e.target.value)} />
      </label>
      {error ? <p role="alert" className="m-0 mt-2 text-sm text-danger" data-testid="forward-sheet-error">{error}</p> : null}
    </Modal>
  );
}

/** Feedback #120: change or clear the planned ship date of a round that still waits for its invoice. */
export function ShipDateSheet({ round, pending, error = null, onSave, onClose }) {
  const [shipDate, setShipDate] = useState(round.plannedShipDate ?? '');
  return (
    <Modal
      title="แก้วันที่จะส่ง"
      onClose={pending ? () => {} : onClose}
      testId="ship-date-sheet"
      footer={(
        <div className="flex w-full flex-col gap-1">
          <Button type="button" variant="primary" className="w-full" disabled={pending} data-testid="ship-date-save" onClick={() => onSave(shipDate || null)}>
            {pending ? 'กำลังบันทึก…' : 'บันทึก'}
          </Button>
          <Button type="button" variant="text" className="min-h-12 w-full" disabled={pending} onClick={onClose}>ยกเลิก</Button>
        </div>
      )}
    >
      <label htmlFor="ship-date-edit" className="grid gap-1.5">
        <span className="text-sm font-bold text-text">วันที่จะส่ง คำขอส่งของ ครั้งที่ {round.roundNo}<span className="font-normal text-text-muted">เว้นว่างเพื่อลบวันที่</span></span>
        <ThaiDateInput id="ship-date-edit" min={bangkokTodayIso()} value={shipDate} onChange={(e) => setShipDate(e.target.value)} />
      </label>
      {error ? <p role="alert" className="m-0 mt-2 text-sm text-danger" data-testid="ship-date-error">{error}</p> : null}
    </Modal>
  );
}
