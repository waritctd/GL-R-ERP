// Calendar quarters on the Asia/Bangkok clock (spec 0035). The API writes a quarter "YYYY-Qn"; the screen shows
// "Qn/yy" with a two digit Buddhist era year, the way the reps' workbook does.
import { bangkokTodayIso } from './format.js';

const SHORT_MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const QUARTER = /^(\d{4})-Q([1-4])$/;

function parts(quarter) {
  const match = QUARTER.exec(quarter ?? '');
  return match ? { year: Number(match[1]), q: Number(match[2]) } : null;
}

/** "2026-Q4" for an ISO day ("2026-12-26"), or null when the text is not a day. */
export function quarterOf(isoDay) {
  const match = /^(\d{4})-(\d{2})/.exec(isoDay ?? '');
  return match ? `${match[1]}-Q${Math.floor((Number(match[2]) - 1) / 3) + 1}` : null;
}

/** "2026-Q4" for today in Asia/Bangkok. */
export function currentQuarter(now = new Date()) {
  return quarterOf(bangkokTodayIso(now));
}

/** "2026-Q4" → "Q4/69". Null when the text is not a quarter. */
export function quarterLabel(quarter) {
  const p = parts(quarter);
  return p ? `Q${p.q}/${String(p.year + 543).slice(-2)}` : null;
}

/** "2026-Q4" → "ต.ค. – ธ.ค. 2569". `withYear: false` leaves the year out. */
export function quarterMonths(quarter, { withYear = true } = {}) {
  const p = parts(quarter);
  if (!p) return '';
  const first = (p.q - 1) * 3;
  return `${SHORT_MONTH[first]} – ${SHORT_MONTH[first + 2]}${withYear ? ` ${p.year + 543}` : ''}`;
}

/** The quarter `steps` quarters after (or, negative, before) this one. */
export function shiftQuarter(quarter, steps) {
  const p = parts(quarter);
  if (!p) return quarter;
  const index = p.year * 4 + (p.q - 1) + steps;
  return `${Math.floor(index / 4)}-Q${(index % 4) + 1}`;
}

/** First and last ISO day of the quarter: { from: "2026-10-01", to: "2026-12-31" }. */
export function quarterRange(quarter) {
  const p = parts(quarter);
  if (!p) return null;
  const firstMonth = (p.q - 1) * 3 + 1;
  const lastMonth = firstMonth + 2;
  const lastDay = new Date(Date.UTC(p.year, lastMonth, 0)).getUTCDate();
  const pad = (n) => String(n).padStart(2, '0');
  return { from: `${p.year}-${pad(firstMonth)}-01`, to: `${p.year}-${pad(lastMonth)}-${pad(lastDay)}` };
}

/** "YYYY-Qn" keys sort as text, so plain comparison orders quarters. */
export const isQuarter = (text) => QUARTER.test(text ?? '');

/**
 * Where a finished date sits against a quarter: 'in', 'before' or 'after'. A row with no finished date (work still to
 * do) is always 'in': unfinished work shows in every quarter.
 */
export function finishedAgainst(finishedOn, quarter) {
  const finishedQuarter = quarterOf(finishedOn);
  if (!finishedQuarter || finishedQuarter === quarter) return 'in';
  return finishedQuarter < quarter ? 'before' : 'after';
}

/**
 * Finished rows grouped by the quarter they finished, newest quarter first; rows keep their order inside a group.
 * Returns [{ quarter, rows }]. Rows with no finished date are left out.
 */
export function groupByFinishedQuarter(rows, finishedOf = (row) => row.finishedOn) {
  const groups = new Map();
  for (const row of rows ?? []) {
    const quarter = quarterOf(finishedOf(row));
    if (!quarter) continue;
    if (!groups.has(quarter)) groups.set(quarter, []);
    groups.get(quarter).push(row);
  }
  return [...groups.keys()].sort().reverse().map((quarter) => ({ quarter, rows: groups.get(quarter) }));
}
