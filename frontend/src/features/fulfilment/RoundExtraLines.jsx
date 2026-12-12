import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { formatQty } from './shipmentRounds.js';
import { invalidateAfterRoundChange } from './useRoundUndo.jsx';

function ExtraLineModal({ round, showToast, onClose }) {
  const queryClient = useQueryClient();
  const [description, setDescription] = useState('');
  const [qty, setQty] = useState('');
  const [unit, setUnit] = useState('ชิ้น');
  const save = useMutation({
    mutationFn: () => api.shipmentRounds.addExtraLine(round.id, { description: description.trim(), qty: Number(qty), unit: unit.trim() }),
    onSuccess: () => { invalidateAfterRoundChange(queryClient, round); showToast?.('success', 'เพิ่มรายการสินค้าแล้ว'); onClose(); },
    onError: (e) => showToast?.('error', e?.message ?? 'บันทึกไม่สำเร็จ'),
  });
  const ready = description.trim() && Number(qty) > 0 && unit.trim();
  return (
    <Modal
      title="เพิ่มรายการสินค้า"
      onClose={onClose}
      testId="round-extra-line-modal"
      footer={<Button type="button" variant="primary" disabled={save.isPending || !ready} data-testid="extra-line-save" onClick={() => save.mutate()}>บันทึก</Button>}
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <label htmlFor="extra-desc" className="text-xs font-bold text-text-secondary">รายการ (เช่น ตัวอย่าง แคตตาล็อก)</label>
          <input id="extra-desc" type="text" maxLength={200} className="min-h-11 w-full text-base" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="flex flex-col gap-1">
            <label htmlFor="extra-qty" className="text-xs font-bold text-text-secondary">จำนวน</label>
            <input id="extra-qty" type="number" inputMode="decimal" min="0" step="any" className="min-h-11 w-full text-base" value={qty} onChange={(e) => setQty(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="extra-unit" className="text-xs font-bold text-text-secondary">หน่วย</label>
            <input id="extra-unit" type="text" maxLength={20} className="min-h-11 w-full text-base" value={unit} onChange={(e) => setUnit(e.target.value)} />
          </div>
        </div>
        <p className="m-0 text-xs text-text-muted">ของที่โรงงานแถมมาในใบ Invoice ไม่นับรวมกับงานใดและไม่มีผลกับขั้นตอนของรอบนำเข้า</p>
      </div>
    </Modal>
  );
}

/** รายการสินค้าเพิ่มเติม: samples and catalogues the factory adds to its invoice. Import and the CEO only (like the documents). */
export function RoundExtraLines({ round, showToast }) {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const open = round.importStep !== 'RECEIVED';
  const remove = useMutation({
    mutationFn: (line) => api.shipmentRounds.removeExtraLine(round.id, line.id),
    onSuccess: () => { invalidateAfterRoundChange(queryClient, round); showToast?.('success', 'ลบรายการแล้ว'); },
    onError: (e) => showToast?.('error', e?.message ?? 'ลบไม่สำเร็จ'),
  });
  const lines = round.extraLines ?? [];
  if (!open && lines.length === 0) return null;
  return (
    <div className="flex flex-col gap-1" data-testid="round-extra-lines">
      {lines.length > 0 ? <h3 className="m-0 text-sm font-bold">รายการสินค้าเพิ่มเติม</h3> : null}
      {lines.map((l) => (
        <div key={l.id} className="flex min-h-11 items-center justify-between gap-2 border-t border-border-subtle py-2 first:border-t-0">
          <span className="min-w-0 text-sm [overflow-wrap:anywhere]">{l.description} · {formatQty(l.qty)} {l.unit}</span>
          {open ? <Button type="button" size="sm" variant="secondary" disabled={remove.isPending} onClick={() => remove.mutate(l)}>ลบ</Button> : null}
        </div>
      ))}
      {open ? <Button type="button" variant="secondary" className="w-full sm:w-auto" onClick={() => setAdding(true)} data-testid="extra-line-add">เพิ่มรายการสินค้า</Button> : null}
      {adding ? <ExtraLineModal round={round} showToast={showToast} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}
