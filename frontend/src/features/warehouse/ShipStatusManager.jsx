/* Tokens only. จัดการสถานะ (request #141): the warehouse manager's own delivery statuses. The built-in eight are locked; her own are
 * added, renamed, stopped (เลิกใช้) and resumed (ใช้อีกครั้ง), never deleted. Each counts as the queue (คิวรอส่ง) or ส่งสินค้าแล้ว, and that
 * is fixed once a request uses it. The server (ShipStatusCatalog) makes every rule; this only asks. */
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { cn } from '../../utils/cn.js';
import { useShipStatuses } from '../tickets/delivery/shipStatusCatalog.js';

const GROUPS = [['QUEUE', 'คิวรอส่ง'], ['DELIVERED', 'ส่งสินค้าแล้ว']];
const FIELD = 'min-h-11 min-w-0 rounded-md border border-border-input bg-surface px-3 text-sm';

function OwnRow({ status, onSave, busy }) {
  const [label, setLabel] = useState(status.label);
  const changed = label.trim() !== status.label;
  return (
    <li className="grid gap-2 py-2.5" data-testid={`status-row-${status.code}`}>
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="ชื่อสถานะ" className={cn(FIELD, 'min-w-0 flex-1')} value={label} maxLength={40} disabled={busy} onChange={(e) => setLabel(e.target.value)} />
        <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-bold text-text-secondary">{GROUPS.find(([g]) => g === status.group)?.[1]}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {!status.active ? <span className="text-xs text-text-muted">เลิกใช้แล้ว</span> : null}
        <Button type="button" variant="secondary" className="min-h-11" disabled={!changed || !label.trim() || busy} data-testid={`status-rename-${status.code}`}
          onClick={() => onSave(status.code, { label: label.trim() })}>บันทึกชื่อ</Button>
        <Button type="button" variant="text" className="min-h-11" disabled={busy} data-testid={`status-toggle-${status.code}`}
          onClick={() => onSave(status.code, { active: !status.active })}>{status.active ? 'เลิกใช้' : 'ใช้อีกครั้ง'}</Button>
      </div>
    </li>
  );
}

export function ShipStatusManager({ onClose }) {
  const queryClient = useQueryClient();
  const statuses = useShipStatuses();
  const [label, setLabel] = useState('');
  const [group, setGroup] = useState('QUEUE');
  const [error, setError] = useState(null);
  const done = (res) => {
    setError(null);
    queryClient.setQueryData(queryKeys.shipStatuses(), res.statuses);
    queryClient.invalidateQueries({ queryKey: queryKeys.shipStatuses() });
    queryClient.invalidateQueries({ queryKey: queryKeys.deliveryTripsHome() });
  };
  const add = useMutation({ mutationFn: () => api.deliveryRequests.addShipStatus({ label: label.trim(), group }), onSuccess: (res) => { setLabel(''); done(res); }, onError: (e) => setError(e?.message || 'บันทึกไม่สำเร็จ') });
  const update = useMutation({ mutationFn: ({ code, body }) => api.deliveryRequests.updateShipStatus(code, body), onSuccess: done, onError: (e) => setError(e?.message || 'บันทึกไม่สำเร็จ') });
  const busy = add.isPending || update.isPending;
  const own = statuses.filter((s) => !s.system);
  const system = statuses.filter((s) => s.system);
  return (
    <Modal title="จัดการสถานะ" subtitle="เพิ่มสถานะของคลังเอง และเลือกว่านับเป็นคิวรอส่งหรือส่งสินค้าแล้ว" size="sm" onClose={onClose} testId="status-manager" closeLabel="ปิด"
      footer={<Button type="button" variant="secondary" className="min-h-11 w-full md:w-auto" onClick={onClose}>ปิด</Button>}>
      <div className="grid gap-4">
        {error ? <p role="alert" className="m-0 text-sm text-danger" data-testid="status-manager-error">{error}</p> : null}
        <section className="grid gap-2" aria-label="เพิ่มสถานะ">
          <b className="text-sm">เพิ่มสถานะ</b>
          <input aria-label="ชื่อสถานะใหม่" placeholder="ชื่อสถานะ (ไม่เกิน 40 ตัวอักษร)" className={cn(FIELD, 'w-full')} value={label} maxLength={40} data-testid="status-new-label" onChange={(e) => setLabel(e.target.value)} />
          <div role="radiogroup" aria-label="นับเป็น" className="flex flex-wrap gap-2">
            {GROUPS.map(([g, text]) => (
              <label key={g} className={cn('flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm', group === g ? 'border-primary bg-primary-bg font-bold' : 'border-border')}>
                <input type="radio" name="status-group" className="sr-only" checked={group === g} onChange={() => setGroup(g)} data-testid={`status-new-group-${g}`} />{text}
              </label>
            ))}
          </div>
          <Button type="button" variant="primary" className="min-h-11" disabled={!label.trim() || busy} data-testid="status-add" onClick={() => add.mutate()}>เพิ่มสถานะ</Button>
        </section>
        <section aria-label="สถานะของคลัง">
          <b className="text-sm">สถานะของคลัง</b>
          {own.length ? (
            <ul className="m-0 list-none divide-y divide-border-subtle p-0">
              {own.map((s) => <OwnRow key={`${s.code}-${s.label}-${s.active}`} status={s} busy={busy} onSave={(code, body) => update.mutate({ code, body })} />)}
            </ul>
          ) : <p className="m-0 mt-1 text-sm text-text-muted">ยังไม่มีสถานะที่คลังเพิ่มเอง</p>}
        </section>
        <section aria-label="สถานะของระบบ">
          <b className="text-sm">สถานะของระบบ <span className="font-normal text-text-muted">(แก้ไขไม่ได้)</span></b>
          <ul className="m-0 mt-1 list-none p-0 text-sm text-text-secondary">
            {system.map((s) => <li key={s.code} className="flex min-h-9 items-center justify-between gap-2"><span>{s.label}</span><span className="text-xs text-text-muted">{s.group === 'DELIVERED' ? 'ส่งสินค้าแล้ว' : 'คิวรอส่ง'}</span></li>)}
          </ul>
        </section>
      </div>
    </Modal>
  );
}
