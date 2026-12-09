import { useEffect, useSyncExternalStore } from 'react';
import { Icon } from '../../components/common/Icon.jsx';
import { cn } from '../../utils/cn.js';
import { formatThaiDate } from '../../utils/format.js';
const num = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });

// แสดงชื่อ (feedback #119): which name leads a round in the warehouse lists. A per-person, per-browser convenience:
// 'invoice' (the default) or 'project'. One store, so every list on the screen follows the switch at once.
const NAME_MODE_KEY = 'glr.warehouse.nameMode.v1';
let nameModeUser = null;
let nameMode = 'invoice';
const listeners = new Set();
const notify = () => listeners.forEach((l) => l());
function readMode(userId) {
  try {
    return globalThis.localStorage?.getItem(`${NAME_MODE_KEY}:${userId ?? 'anon'}`) === 'project' ? 'project' : 'invoice';
  } catch {
    return 'invoice'; // blocked storage: the default
  }
}
/** The screen that shows the switch names whose choice it is. */
export function useNameModeOwner(userId) {
  useEffect(() => {
    nameModeUser = userId ?? null;
    nameMode = readMode(nameModeUser);
    notify();
  }, [userId]);
}
function setNameMode(mode) {
  nameMode = mode;
  try {
    globalThis.localStorage?.setItem(`${NAME_MODE_KEY}:${nameModeUser ?? 'anon'}`, mode);
  } catch {
    // not saved: the switch still works for this visit
  }
  notify();
}
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };
export const useNameMode = () => useSyncExternalStore(subscribe, () => nameMode, () => 'invoice');

const SWITCH = [['invoice', 'ชื่อออกใบกำกับ'], ['project', 'ชื่อโครงการ']];
/** `segmented` (desktop IR5): one bordered control in the page header; else chips under it (the phone). */
export function NameModeSwitch({ segmented = false }) {
  const mode = useNameMode();
  const buttons = SWITCH.map(([value, label]) => (
    <button key={value} type="button" role="radio" aria-checked={mode === value} onClick={() => setNameMode(value)}
      className={segmented
        ? cn('min-h-9 cursor-pointer border-0 px-3 font-[inherit] text-[0.8125rem] font-bold', mode === value ? 'bg-primary-bg text-primary' : 'bg-surface text-text-secondary')
        : cn('min-h-9 cursor-pointer rounded-full border-[1.5px] px-3 font-[inherit] text-sm font-bold',
          mode === value ? 'border-primary bg-primary-bg text-primary' : 'border-border-input bg-surface text-text-secondary')}>
      {label}
    </button>
  ));
  return (
    <div className={cn('flex items-center gap-2', segmented ? '' : 'px-1')} role="radiogroup" aria-label="แสดงชื่อในรายการ" data-testid="name-mode-switch">
      <span className="text-[0.8125rem] text-text-muted">แสดงชื่อ</span>
      {segmented ? (
        <span className="inline-flex overflow-hidden rounded-md border-[1.5px] border-border-input" data-testid="name-mode-segments">{buttons}</span>
      ) : buttons}
    </div>
  );
}

const firstName = (round) => round.deliveryContacts?.[0]?.name ?? null;
/** The list's pin line: a pickup, else the address and the first contact, else a pointer to the note. */
export function whereText(round) {
  if (round.customerPickup) return 'ลูกค้ามารับเอง';
  const parts = [round.deliveryAddress, firstName(round)].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'ยังไม่ระบุที่ส่ง · ดูหมายเหตุ';
}

/** A round's two name lines under the แสดงชื่อ choice: the lead, and the name that did not lead (the project, that there
 * is none, or the invoice name). When neither name is known the lead is the code and the second says there is no project. */
export function roundNames(round, mode) {
  const byProject = mode === 'project' && round.projectName;
  const lead = byProject ? round.projectName : round.customerName || round.projectName || round.displayCode;
  const project = round.projectName ? `โครงการ ${round.projectName}` : 'ไม่มีชื่อโครงการ';
  const second = byProject ? round.customerName : round.customerName ? project : !round.projectName ? 'ไม่มีชื่อโครงการ' : null;
  return { lead, second };
}

/** `handover`: say a delivered round goes to the customer (the check list); a pickup says so on the pin line below. */
export function RoundText({ round, extra = null, handover = false }) {
  const { lead, second } = roundNames(round, useNameMode());
  return (
    <span className="min-w-0 flex-1">
      <b className="block text-base [overflow-wrap:anywhere]" data-testid="round-headline">{lead}</b>
      {second ? <span className="block text-[0.8125rem] text-text-secondary [overflow-wrap:anywhere]">{second}</span> : null}
      <small className="block text-sm text-text-muted">
        {[round.invoiceNumber, round.displayCode, `รอบส่งที่ ${round.roundNo}`, Number(round.remaining) > 0 ? `${num(round.remaining)} แผ่น` : null, round.ownerName ? `ฝ่ายขาย ${round.ownerName}` : null, handover && !round.customerPickup ? 'ส่งให้ลูกค้า' : null].filter(Boolean).join(' · ')}
      </small>
      <WhereLine round={round} />
      {Number(round.laterQty) > 0 ? <small className="block text-sm font-bold text-warning">ส่งบางส่วน · เหลือรอบหลัง {num(round.laterQty)}</small> : null}
      {round.requestedDate ? <b className="block text-sm">{round.customerPickup ? 'ลูกค้าจะมารับ' : 'ต้องการให้ส่ง'} {formatThaiDate(round.requestedDate)}</b> : null}
      {round.note || extra ? <small className="block text-sm text-text-muted">{[extra, round.note].filter(Boolean).join(' · ')}</small> : null}
    </span>
  );
}

/** A round's map: its own link, else a Google Maps search of its address; null without either. */
export function mapHref(round) {
  if (round.deliveryMapUrl) return round.deliveryMapUrl;
  return round.deliveryAddress ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(round.deliveryAddress)}` : null;
}
/** A phone number as a tel: link: digits and a leading +, up to an extension (ต่อ). */
export const telHref = (phone) => `tel:${String(phone).split(/ต่อ|ext|#/i)[0].replace(/[^\d+]/g, '')}`;

const contactLine = (c) => [c.name, c.role ? `(${c.role})` : null, c.phone].filter(Boolean).join(' ');
/** คัดลอกทุกจุดส่งไปส่ง LINE คนขับ: every stop as plain text, name, address, contact and phone, then the note. */
export function stopsText(trip) {
  const head = [`รอบส่ง ${formatThaiDate(trip.deliveryDate)}`, trip.route, trip.timeSlot].filter(Boolean).join(' · ');
  const stops = trip.rounds.map((r, i) => [
    `${i + 1}. ${r.customerName || r.projectName || r.displayCode}`,
    r.customerPickup ? 'ลูกค้ามารับเอง' : `ที่อยู่: ${r.deliveryAddress || 'ยังไม่ระบุ ดูหมายเหตุ'}`,
    r.deliveryMapUrl ? `แผนที่: ${r.deliveryMapUrl}` : null,
    ...(r.deliveryContacts ?? []).map((c) => `ติดต่อ: ${contactLine(c)}`),
    r.note ? `หมายเหตุ: ${r.note}` : null,
  ].filter(Boolean).join('\n'));
  return [head, ...stops].join('\n\n');
}

/** The pin line under a round in a list. */
export function WhereLine({ round }) {
  return (
    <small className="flex items-start gap-1 text-[0.8125rem] text-text-muted" data-testid="round-where">
      <Icon name="mapPin" size={14} className="mt-0.5 flex-none" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{whereText(round)}</span>
    </small>
  );
}

const DOW_SHORT =['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
const DOW_LONG = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
const parse = (iso) => new Date(`${iso}T00:00:00Z`);
const shift = (iso, days) => new Date(parse(iso).getTime() + days * 86400000).toISOString().slice(0, 10);
export const dowShort = (iso) => DOW_SHORT[parse(iso).getUTCDay()];
export const dowLong = (iso) => DOW_LONG[parse(iso).getUTCDay()];
/** "ศ. 27 พ.ย. 2569", the weekday in front of formatThaiDate. */
export const dowDate = (iso) => `${dowShort(iso)} ${formatThaiDate(iso)}`;
/** Monday to Sunday of the week holding `today`: { from, to } as ISO dates, and the next week's bounds. */
export function weekOf(today) {
  const from = shift(today, -((parse(today).getUTCDay() + 6) % 7));
  return { from, to: shift(from, 6), nextFrom: shift(from, 7), nextTo: shift(from, 13) };
}
/** "23–29 พ.ย. 2569" (the month and year of the last day; both months when the week straddles two). */
export function weekRangeText(week) {
  const [, m1, d1] = week.from.split('-');
  const last = formatThaiDate(week.to).split(' ');
  return m1 === week.to.split('-')[1] ? `${Number(d1)}–${last.join(' ')}` : `${formatThaiDate(week.from).replace(/ \d{4}$/, '')} – ${last.join(' ')}`;
}

export function tripDayLabel(trip, today) {
  if (trip.status === 'DONE') return 'ส่งแล้ว';
  if (trip.deliveryDate === today) return 'วันนี้';
  if (trip.deliveryDate === shift(today, 1)) return 'พรุ่งนี้';
  return trip.deliveryDate < today ? 'ค้างส่ง' : 'วางแผนแล้ว';
}
