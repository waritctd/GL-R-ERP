import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { cn } from '../../utils/cn.js';
import { Modal } from '../../components/common/Modal.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { formatDateNote, formatThaiDate } from '../../utils/format.js';
import { IMPORT_STEPS, importStepIndex } from '../importProgress/importSteps.js';
import { formatQty, STEP_DATE_KEY, stepLabel, stepTone } from '../fulfilment/shipmentRounds.js';

// 'ครบทั้งใบ' = one lot carries the whole IR, and it must not sit beside a shortage
const lotNote = (lot) => (lot.lotCount > 1 || (lot.receivedQty != null && Number(lot.receivedQty) < Number(lot.qty))
  ? `ล็อต ${lot.lotNo} จาก ${lot.lotCount}` : 'ครบทั้งใบ');
const lotQtyText = (lot) => (lot.receivedQty != null && Number(lot.receivedQty) !== Number(lot.qty)
  ? `${formatQty(lot.receivedQty)} จาก ${formatQty(lot.qty)} ${lot.unit ?? ''}`
  : `${formatQty(lot.qty)} ${lot.unit ?? ''}`).trim();

// Short arrival: what is missing of a received lot (null when it arrived in full or has not arrived).
const lotShortfall = (lot) => (lot.receivedQty != null && Number(lot.receivedQty) < Number(lot.qty)
  ? `ขาด ${formatQty(Number(lot.qty) - Number(lot.receivedQty))} ${lot.unit ?? ''}`.trim() : null);

/** N06: one lot, read-only: its steps with dates, the vessel, the customer's wanted date, and a message to import. */
export function LotSheet({ ticketId, ir, lot: initialLot = null, lots = null, wantedBy, canMessage, showToast, onClose }) {
  const list = lots ?? (initialLot ? [initialLot] : []);
  const [pickedId, setPickedId] = useState(initialLot?.lotId ?? list[0]?.lotId);
  const lot = list.find((l) => l.lotId === pickedId) ?? null;
  const [message, setMessage] = useState('');
  const [writing, setWriting] = useState(false);
  const send = useMutation({
    // A deal comment that also rings import's bell (toImport, #147); import reads it on its own deal page. No lot yet: the IR number alone heads it.
    mutationFn: () => api.tickets.comment(ticketId, { message: `ถึงฝ่ายนำเข้า · ${ir.docNumber}${lot ? ` · ${lot.product} (${lotNote(lot)})` : ''}: ${message.trim()}`, toImport: true }),
    onSuccess: () => { showToast?.('success', 'ส่งข้อความถึงฝ่ายนำเข้าแล้ว'); setWriting(false); setMessage(''); },
    onError: (e) => showToast?.('error', e?.message ?? 'ส่งข้อความไม่สำเร็จ'),
  });
  const current = lot ? importStepIndex(lot.step) : 0;
  const isDone = (i) => i < current || lot?.step === 'RECEIVED';
  return (
    <Modal title={lot ? `ล็อต ${lot.lotNo} จาก ${lot.lotCount}` : `ใบขอซื้อ ${ir.docNumber}`} closeLabel="ปิด" onClose={onClose} testId="incoming-lot-sheet">
      <div className="flex flex-col gap-4">
        {list.length > 1 ? (
          <select value={pickedId} onChange={(e) => setPickedId(Number(e.target.value))} aria-label="เลือกล็อต" className="min-h-11 rounded-md border border-border-input px-2 text-base" data-testid="incoming-lot-select">
            {list.map((l) => <option key={l.lotId} value={l.lotId}>{`${l.product} · ล็อต ${l.lotNo}/${l.lotCount}`}</option>)}
          </select>
        ) : null}
        {lot ? (<>
        <div>
          <p className="m-0 text-xl font-bold leading-[1.3]">{lot.product} · {lotQtyText(lot)}</p>
          <p className="m-0 mt-1 text-sm text-text-muted">{ir.factoryName} · {ir.docNumber}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <StatusBadge tone={stepTone(lot.step)}>{stepLabel(lot.step)}</StatusBadge>
          <span>{lotNote(lot)}</span>
          {lotShortfall(lot) ? <b className="text-danger-dark" data-testid="lot-shortfall">{lotShortfall(lot)}</b> : null}
        </div>
        <ol className="m-0 flex list-none flex-col p-0" aria-label="ขั้นตอนของล็อต">
          {IMPORT_STEPS.map((s, i) => (
            <li key={s.code} data-step={s.code} className="flex min-h-11 items-center justify-between gap-3 border-t border-border-subtle py-2 first:border-t-0">
              <span aria-hidden="true" className={cn('grid size-7 shrink-0 place-items-center rounded-full text-sm font-bold',
                isDone(i) ? 'bg-success text-surface' : i === current ? 'bg-primary text-surface' : 'bg-surface-subtle text-text-muted')}>
                {isDone(i) ? <Icon name="check" size={16} /> : i + 1}
              </span>
              <b className={cn('flex-1 text-sm', i > current && 'text-text-muted')}>{s.label}</b>
              <span className="text-xs text-text-muted">{lot[STEP_DATE_KEY[s.code]] ? formatThaiDate(lot[STEP_DATE_KEY[s.code]]) : i > current ? 'ยังไม่ถึง' : '-'}</span>
            </li>
          ))}
        </ol>
        <div className="flex flex-col text-sm">
          {[['ชื่อเรือ / เที่ยวบิน / รถ', lot.vessel], ['ท่าเรือ', lot.port], ['ออกจากต้นทาง', lot.etdActualOn && formatThaiDate(lot.etdActualOn)],
            ['คาดว่าถึงไทย', lot.etaOn && formatThaiDate(lot.etaOn)], ['ลูกค้าต้องการของ', formatDateNote(wantedBy)]].filter(([, v]) => v).map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3 border-t border-border-subtle py-1.5 first:border-t-0"><span className="text-text-muted">{k}</span><b className="text-right">{v}</b></div>
          ))}
        </div>
        </>) : <p className="m-0 text-sm text-text-muted">{ir.factoryName ? `${ir.factoryName} · ` : ''}{ir.docNumber} · ยังไม่ได้จัดรอบนำเข้า</p>}
        {canMessage ? (writing ? (
          <div className="flex flex-col gap-2">
            <label htmlFor="incoming-message" className="text-xs font-bold text-text-secondary">ข้อความถึงฝ่ายนำเข้า</label>
            <textarea id="incoming-message" className="min-h-24 w-full text-base" value={message} onChange={(e) => setMessage(e.target.value)} />
            <Button type="button" variant="primary" disabled={send.isPending || !message.trim()} onClick={() => send.mutate()} data-testid="incoming-message-send">ส่งข้อความ</Button>
          </div>
        ) : (
          <Button type="button" variant="secondary" onClick={() => setWriting(true)} data-testid="incoming-message-open">ส่งข้อความถึงฝ่ายนำเข้า</Button>
        )) : null}
      </div>
    </Modal>
  );
}
