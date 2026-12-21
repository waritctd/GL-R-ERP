import { addDaysIso } from '../../utils/format.js';
import { formatShortThaiDay } from '../pricingRequests/factoryContactMeta.js';

export { formatShortThaiDay };

/** Today's UOB selling TT per currency, from a list of rate rows; THB is 1. */
export function uobRates(rows = []) {
  return Object.fromEntries([['THB', 1], ...rows.filter((r) => r.bank === 'UOB').map((r) => [r.currency, r.sellingTt])]);
}

/** Baht estimate rounded HALF_UP to 2 dp, in whole satang and ten-thousandths to avoid binary float drift; null when there is no rate. */
export function toBaht(amount, currency, rates) {
  const rate = rates[currency];
  if (!rate) return null;
  return Math.round((Math.round(Number(amount) * 100) * Math.round(Number(rate) * 10000)) / 10000) / 100;
}

/** Sum of the baht estimates, plus how many rows had no rate and so are not in it. */
export function sumBaht(rows, rates) {
  let satang = 0;
  let missing = 0;
  rows.forEach((r) => {
    const baht = toBaht(r.amount, r.currency, rates);
    if (baht === null) missing += 1;
    else satang += Math.round(baht * 100);
  });
  return { baht: satang / 100, missing, none: rows.length > 0 && missing === rows.length };
}

export const formatBaht = (n, digits = 0) => Number(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** A strip cell fits about seven characters, so a million and up reads as 1.23M. */
export const formatCellBaht = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2)}M` : formatBaht(n));

const WEEKDAYS = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.'];

/** Cells of the due strip: desktop runs 3 days back to 11 ahead (15 cells), a phone 7 days from today. */
export function dueDays(todayIso, phone) {
  const start = phone ? todayIso : addDaysIso(todayIso, -3);
  return Array.from({ length: phone ? 7 : 15 }, (_, i) => {
    const iso = addDaysIso(start, i);
    const day = new Date(`${iso}T00:00:00Z`).getUTCDay();
    return { iso, date: Number(iso.slice(8)), weekday: WEEKDAYS[day], weekend: day === 0 || day === 6, today: iso === todayIso, past: iso < todayIso };
  });
}
