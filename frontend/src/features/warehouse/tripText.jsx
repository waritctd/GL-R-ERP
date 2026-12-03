import { formatThaiDate } from '../../utils/format.js';
const num = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });

/** `handover`: say how the customer gets the goods (the check list, where the manager reads it first). */
export function RoundText({ round, extra = null, handover = false }) {
  return (
    <span className="min-w-0 flex-1">
      <b className="block text-base [overflow-wrap:anywhere]">{round.projectName || round.customerName || round.displayCode}</b>
      <small className="block text-sm text-text-muted">
        {[round.displayCode, `รอบส่งที่ ${round.roundNo}`, Number(round.remaining) > 0 ? `${num(round.remaining)} แผ่น` : null, round.ownerName ? `ฝ่ายขาย ${round.ownerName}` : null, handover ? (round.customerPickup ? 'ลูกค้ามารับเอง' : 'ส่งให้ลูกค้า') : null].filter(Boolean).join(' · ')}
      </small>
      {Number(round.laterQty) > 0 ? <small className="block text-sm font-bold text-warning">ส่งบางส่วน · เหลือรอบหลัง {num(round.laterQty)}</small> : null}
      {round.requestedDate ? <b className="block text-sm">{round.customerPickup ? 'ลูกค้าจะมารับ' : 'ต้องการให้ส่ง'} {formatThaiDate(round.requestedDate)}</b> : null}
      {round.note || extra ? <small className="block text-sm text-text-muted">{[extra, round.note].filter(Boolean).join(' · ')}</small> : null}
    </span>
  );
}

const DOW_SHORT = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];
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
