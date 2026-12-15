import { useEffect, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/common/Icon.jsx';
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

export const NAME_MODES = [['invoice', 'ชื่อออกใบกำกับ'], ['project', 'ชื่อโครงการ']];
export { setNameMode };

const firstName = (round) => round.deliveryContacts?.[0]?.name ?? null;
/** The list's pin line: a pickup, else the address and the first contact, else a pointer to the note. */
export function whereText(round) {
  if (round.customerPickup) return 'ลูกค้ามารับเอง';
  const parts = [round.deliveryAddress, firstName(round)].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'ยังไม่ระบุที่ส่ง · ดูหมายเหตุ';
}

/** `handover`: say a delivered round goes to the customer (the check list); a pickup says so on the pin line below. */
/** `dateText` replaces the ship-date part (null drops it) and `line2` adds a last line (ส่งของออก's รอบรถ and ส่งเมื่อ rows). `compact`: the dense list row, a name with an optional `chip`, then one muted line ending in the ship date (planned, else requested).
 * `nameTo`: the name becomes a link there (spec 0023 p2: the request's own page), carrying `nameState` for its back link. */
export function RoundText({ round, extra = null, handover = false, compact = false, chip = null, nameTo = null, nameState = null, dateText, line2 = null }) {
  const mode = useNameMode();
  const project = round.projectName ? `โครงการ ${round.projectName}` : 'ไม่มีชื่อโครงการ';
  const byProject = mode === 'project' && round.projectName;
  const lead = byProject ? round.projectName : round.customerName || round.projectName || round.displayCode;
  // The second line is the name that did not lead: the project (or that there is none), or the invoice name.
  const second = byProject ? round.customerName : round.customerName ? project : null;
  if (compact) {
    const short = (d) => formatThaiDate(d).replace(/ \d{4}$/, '');
    const date = dateText !== undefined ? dateText : round.plannedShipDate ? `คิวส่ง ${short(round.plannedShipDate)}`
      : round.requestedDate ? `${round.customerPickup ? 'ลูกค้าจะมารับ' : 'ต้องการให้ส่ง'} ${short(round.requestedDate)}` : 'คิวส่งยังไม่ระบุ';
    // Two grid items (the row places them): the name line, then one muted meta line.
    return (
      <>
        <span className="col-start-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <b className="min-w-0 text-md font-semibold [overflow-wrap:anywhere] mobile:text-phone-md mobile:font-bold" data-testid="round-headline">
            {nameTo && round.canOpen !== false ? <Link to={nameTo} state={nameState} className="text-primary underline-offset-2 hover:underline" data-testid={`round-link-${round.roundId}`}>{lead}</Link> : lead}
          </b>
          {chip}
        </span>
        <span className="col-start-1 min-w-0 text-xs text-text-muted mobile:text-sm [overflow-wrap:anywhere]">
          {[round.invoiceNumber, lead === round.displayCode ? null : round.displayCode, `คำขอส่งของ ครั้งที่ ${round.roundNo}`, Number(round.remaining) > 0 ? `${num(round.remaining)} แผ่น` : null, round.ownerName ? `ฝ่ายขาย ${round.ownerName}` : null, extra, date].filter(Boolean).join(' · ')}
          {line2 ? <span className="block">{line2}</span> : null}
        </span>
      </>
    );
  }
  return (
    <span className="min-w-0 flex-1">
      <b className="block text-base [overflow-wrap:anywhere]" data-testid="round-headline">{lead}</b>
      {second ? <span className="block text-[0.8125rem] text-text-secondary [overflow-wrap:anywhere]">{second}</span> : null}
      {!second && !round.customerName && !round.projectName ? <span className="block text-[0.8125rem] text-text-secondary">ไม่มีชื่อโครงการ</span> : null}
      <small className="block text-sm text-text-muted">
        {[round.invoiceNumber, round.displayCode, `คำขอส่งของ ครั้งที่ ${round.roundNo}`, Number(round.remaining) > 0 ? `${num(round.remaining)} แผ่น` : null, round.ownerName ? `ฝ่ายขาย ${round.ownerName}` : null, handover && !round.customerPickup ? 'ส่งให้ลูกค้า' : null].filter(Boolean).join(' · ')}
      </small>
      <WhereLine round={round} />
      {Number(round.laterQty) > 0 ? <small className="block text-sm font-bold text-warning">ส่งบางส่วน · เหลือคำขอถัดไป {num(round.laterQty)} แผ่น</small> : null}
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
/** The text the planner pastes to the driver's LINE: the trip's head (date, slot, vehicle type, driver, route, vehicle), then every
 * stop still on it (a delayed or removed one is not the driver's), each with its address, map, contacts and note. */
export function stopsText(trip) {
  const head = [`รอบรถ ${formatThaiDate(trip.deliveryDate)}`, trip.timeSlot, trip.vehicleType, trip.driver ? `คนขับ ${trip.driver}` : null, trip.route, trip.vehicle]
    .filter(Boolean).join(' · ');
  const stops = trip.rounds.filter((r) => r.state !== 'DELAYED').map((r, i) => [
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
