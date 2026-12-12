/* Tokens only. Feedback #119 (phone design IR1): on the request sheet, where the goods go and whom to call. Both are
 * optional and belong to this round only: the text box edits the round, never the customer record. A chip fills the
 * box; ลูกค้ามารับเอง is the round's existing customerPickup flag. หน้างาน is not offered: no job or project in the
 * system has a site address to fill it from.
 */
import { useEffect, useState } from 'react';
import { Button } from '../../../components/common/Button.jsx';
import { Icon } from '../../../components/common/Icon.jsx';
import { cn } from '../../../utils/cn.js';

const LABEL = 'flex items-baseline justify-between gap-2 text-[0.8125rem] font-bold text-text-secondary';
const INPUT = 'w-full rounded-md border-[1.5px] border-border-input bg-surface px-3 py-2 text-base font-normal text-text';
const OPTION = 'flex min-h-14 cursor-pointer items-center gap-3 rounded-md border-[1.5px] px-3 py-2';

/** The newest other round of the job that has an address ("เหมือนคำขอส่งของ ครั้งที่ N"), or null. */
export function previousDeliveryOf(rounds, roundId) {
  return [...(rounds ?? [])].filter((r) => r.id !== roundId && r.deliveryAddress)
    .sort((a, b) => b.roundNo - a.roundNo)[0] ?? null;
}

function Chip({ on, disabled, onClick, children }) {
  return (
    <button type="button" role="radio" aria-checked={on} disabled={disabled} onClick={onClick}
      className={cn('min-h-11 cursor-pointer rounded-full border-[1.5px] px-4 font-[inherit] text-[0.9375rem] font-bold disabled:cursor-not-allowed disabled:opacity-50',
        on ? 'border-primary bg-primary-bg text-primary' : 'border-border-input bg-surface text-text')}>
      {children}
    </button>
  );
}

/** `previous`: previousDeliveryOf(...). `onSave(patch)`: saves the patch onto the round (the sheet's update). */
export function DeliveryPlaceField({ round, previous = null, disabled = false, onSave }) {
  const source = round?.customerPickup ? 'PICKUP' : round?.deliveryAddressSource ?? null;
  const [picked, setPicked] = useState(source);
  const [text, setText] = useState(round?.deliveryAddress ?? '');
  const [mapUrl, setMapUrl] = useState(round?.deliveryMapUrl ?? '');
  // A reread round (another save, a reopened sheet) is the truth.
  useEffect(() => { setPicked(source); }, [source]);
  useEffect(() => { setText(round?.deliveryAddress ?? ''); }, [round?.deliveryAddress]);
  useEffect(() => { setMapUrl(round?.deliveryMapUrl ?? ''); }, [round?.deliveryMapUrl]);
  if (!round) return null;

  // A chip changes the address, so the old pin goes with it unless the chip brings its own (the map wins over the text).
  const fill = (next, address, map = '') => {
    setPicked(next);
    setText(address);
    setMapUrl(map);
    onSave({ customerPickup: false, deliveryAddressSource: next, deliveryAddress: address, deliveryMapUrl: map });
  };
  const chips = [
    round.customerAddress ? ['INVOICE_ADDRESS', 'ที่อยู่ใบกำกับ', () => fill('INVOICE_ADDRESS', round.customerAddress)] : null,
    previous ? ['PREVIOUS_ROUND', `เหมือนคำขอส่งของ ครั้งที่ ${previous.roundNo}`,
      () => fill('PREVIOUS_ROUND', previous.deliveryAddress, previous.deliveryMapUrl ?? '')] : null,
    ['PICKUP', 'ลูกค้ามารับเอง', () => { setPicked('PICKUP'); onSave({ customerPickup: true }); }],
    // An empty box saves nothing yet (a blank address clears it): the typing is saved when the box loses focus.
    ['TYPED', 'พิมพ์เอง', () => {
      if (text.trim()) fill('TYPED', text, mapUrl);
      else { setPicked('TYPED'); if (round.customerPickup) onSave({ customerPickup: false }); }
    }],
  ].filter(Boolean);
  const showBox = picked && picked !== 'PICKUP';

  return (
    <div className="flex flex-col gap-2" data-testid="delivery-place">
      <span className={LABEL}>ส่งของที่ไหน <span className="font-normal text-text-muted">เลือกได้ ไม่บังคับ</span></span>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="ส่งของที่ไหน">
        {chips.map(([key, label, pick]) => <Chip key={key} on={picked === key} disabled={disabled} onClick={pick}>{label}</Chip>)}
      </div>
      {showBox ? (
        <>
          <textarea rows={3} aria-label="ที่อยู่ส่งของ" className={INPUT} value={text} disabled={disabled} maxLength={1000}
            onChange={(e) => setText(e.target.value)}
            // An edited box is the rep's own text, no longer the invoice address or the earlier round's.
            onBlur={() => {
              if (text === (round.deliveryAddress ?? '')) return;
              setPicked('TYPED');
              onSave({ deliveryAddressSource: 'TYPED', deliveryAddress: text });
            }} />
          <input type="url" inputMode="url" aria-label="ลิงก์แผนที่ หรือปักหมุด" placeholder="ลิงก์แผนที่ หรือปักหมุด" className={INPUT}
            value={mapUrl} disabled={disabled} maxLength={1000} onChange={(e) => setMapUrl(e.target.value)}
            onBlur={() => { if (mapUrl !== (round.deliveryMapUrl ?? '')) onSave({ deliveryMapUrl: mapUrl }); }} />
          <p className="m-0 text-[0.8125rem] text-text-muted">แก้ที่อยู่ในกล่องนี้ได้ ไม่เปลี่ยนข้อมูลลูกค้า</p>
        </>
      ) : null}
    </div>
  );
}

const same = (a, b) => (a.contactId != null ? a.contactId === b.contactId : b.contactId == null && a.name === b.name && a.phone === b.phone);

export function DeliveryContactsField({ round, disabled = false, onSave }) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ name: '', role: '', phone: '' });
  if (!round) return null;
  const chosen = round.deliveryContacts ?? [];
  const choices = round.deliveryContactChoices ?? [];
  // Typed people, and picked ones no longer in the job's list (still on the round, so still removable).
  const others = chosen.map((c, i) => [c, i]).filter(([c]) => !choices.some((x) => same(x, c)));
  const save = (next) => onSave({ deliveryContacts: next });
  const toggle = (c) => save(chosen.some((x) => same(x, c)) ? chosen.filter((x) => !same(x, c)) : [...chosen, c]);
  const removeAt = (i) => save(chosen.filter((_, j) => j !== i));
  const add = () => {
    const trim = (v) => v.trim() || null;
    save([...chosen, { name: draft.name.trim(), role: trim(draft.role), phone: trim(draft.phone), contactId: null }]);
    setDraft({ name: '', role: '', phone: '' });
    setAdding(false);
  };
  const field = (key, label, extra = {}) => (
    <label className="grid gap-1 text-sm font-bold text-text-secondary">
      {label}
      <input className={INPUT} value={draft[key]} disabled={disabled} onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))} {...extra} />
    </label>
  );

  return (
    <fieldset className="m-0 flex flex-col gap-2 border-0 p-0" data-testid="delivery-contacts">
      <legend className={cn(LABEL, 'mb-2 w-full p-0')}>ติดต่อใครตอนส่ง <span className="font-normal text-text-muted">เลือกได้หลายคน</span></legend>
      {choices.map((c) => {
        const on = chosen.some((x) => same(x, c));
        return (
          // eslint-disable-next-line jsx-a11y/label-has-associated-control -- the checkbox is nested in its label
          <label key={c.contactId} className={cn(OPTION, on ? 'border-primary bg-primary-bg' : 'border-border-input bg-surface')}>
            <input type="checkbox" className="size-5 accent-[var(--color-primary)]" checked={on} disabled={disabled} onChange={() => toggle(c)} />
            <span className="flex min-w-0 flex-col">
              <b className="text-[0.9375rem]">{c.name}</b>
              <small className="text-xs text-text-muted">{[c.role, c.phone].filter(Boolean).join(' · ')}</small>
            </span>
          </label>
        );
      })}
      {others.map(([c, i]) => (
        <div key={i} className={cn(OPTION, 'cursor-default border-primary bg-primary-bg')}>
          <span className="flex min-w-0 flex-1 flex-col">
            <b className="text-[0.9375rem]">{c.name}</b>
            <small className="text-xs text-text-muted">{[c.role, c.phone].filter(Boolean).join(' · ')}</small>
          </span>
          <Button type="button" variant="icon" className="border-0" aria-label={`เอา ${c.name} ออก`} disabled={disabled} onClick={() => removeAt(i)}>
            <Icon name="close" size={18} />
          </Button>
        </div>
      ))}
      {adding ? (
        <div className="flex flex-col gap-2 rounded-md border border-border bg-surface-subtle p-3">
          {field('name', 'ชื่อ', { maxLength: 120 })}
          {field('role', 'หน้าที่', { maxLength: 80, placeholder: 'เช่น โฟร์แมน จัดซื้อ' })}
          {field('phone', 'เบอร์โทร', { maxLength: 40, type: 'tel', inputMode: 'tel' })}
          <div className="flex gap-2">
            <Button type="button" variant="secondary" className="flex-1" onClick={() => setAdding(false)}>ยกเลิก</Button>
            <Button type="button" variant="primary" className="flex-1" disabled={disabled || !draft.name.trim()} onClick={add}>เพิ่ม</Button>
          </div>
        </div>
      ) : (
        <Button type="button" variant="secondary" className="min-h-12 w-full gap-2 border-dashed" disabled={disabled || chosen.length >= 10} onClick={() => setAdding(true)}>
          <Icon name="plus" size={18} />เพิ่มชื่อและเบอร์ของคนอื่น
        </Button>
      )}
    </fieldset>
  );
}
