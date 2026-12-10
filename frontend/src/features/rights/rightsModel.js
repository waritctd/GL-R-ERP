import { thaiMonths } from '../../utils/format.js';

// The six rights, in the order of board RV8. Names are the backend `Capability` enum (auth/Capability.java).
export const CAPABILITIES = [
  ['CREATE_QUOTATION', 'สร้างใบเสนอราคา'],
  ['MANAGE_ALL_SALES_DOCUMENTS', 'จัดการเอกสารขายทุกงาน'],
  ['READ_ALL_SALES', 'ดูงานขายทั้งหมด'],
  ['ISSUE_TAX_INVOICE', 'ออกใบกำกับภาษี'],
  ['ISSUE_BILLING_NOTE', 'ออกใบวางบิล'],
  ['SEE_SHOWROOM_ORDERS', 'เห็นออเดอร์โชว์รูม'],
];
export const CAPABILITY_LABEL = Object.fromEntries(CAPABILITIES);

// SALES_OPERATIONS in Capability.java: the set is a constant, not a table.
export const SET_NAME = 'SALES_OPERATIONS';
export const SET_LABEL = 'ชุด ดูแลงานขายทั้งหมด';
export const SET_MEMBERS = ['MANAGE_ALL_SALES_DOCUMENTS', 'READ_ALL_SALES', 'ISSUE_TAX_INVOICE', 'ISSUE_BILLING_NOTE'];

const BUDDHIST_OFFSET = 543;
const bangkokParts = (iso) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok', day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return { d: Number(parts.day), m: Number(parts.month) - 1, y: Number(parts.year), hh: parts.hour, mm: parts.minute };
};

/** "1 ธ.ค. 2569" (desktop) or "1 ธ.ค." (phone, withYear false). Buddhist era; the stored value stays ISO. */
export function shortDate(iso, withYear = true) {
  if (!iso) return '';
  const { d, m, y } = bangkokParts(iso);
  return `${d} ${thaiMonths[m]}${withYear ? ` ${y + BUDDHIST_OFFSET}` : ''}`;
}

export function dateTime(iso) {
  const { d, m, hh, mm } = bangkokParts(iso);
  return `${d} ${thaiMonths[m]} ${hh}:${mm}`;
}

export const heldSet = (held) => SET_MEMBERS.every((c) => held.includes(c));

/** Row subtitle: "3 สิทธิ์ · ชุดดูแลงานขายทั้งหมด" or the right names when there is no full set. */
export function personSummary(capabilities) {
  const names = capabilities.length && heldSet(capabilities)
    ? 'ชุดดูแลงานขายทั้งหมด'
    : capabilities.map((c) => CAPABILITY_LABEL[c]).join(', ');
  return `${capabilities.length} สิทธิ์ · ${names}`;
}

/** Folds the four rows of one give/take of the set (same instant, same person) into one line; the rest stay single. */
export function historyLines(history) {
  const groups = new Map();
  history.forEach((h, i) => {
    const key = `${h.action}|${h.at}|${h.byName ?? ''}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ ...h, i });
  });
  const lines = [];
  groups.forEach((rows) => {
    const isSet = SET_MEMBERS.every((c) => rows.some((r) => r.capability === c));
    const base = (r) => ({ at: r.at, byName: r.byName, note: r.note, granted: r.action === 'GRANTED', order: r.i });
    if (isSet) {
      const first = rows[0];
      lines.push({ ...base(first), key: `${first.action}-${first.at}-set`, title: `${first.action === 'GRANTED' ? 'ให้' : 'ถอน'}${SET_LABEL}` });
      rows.filter((r) => !SET_MEMBERS.includes(r.capability)).forEach((r) => lines.push(single(r, base)));
    } else {
      rows.forEach((r) => lines.push(single(r, base)));
    }
  });
  return lines.sort((a, b) => b.at.localeCompare(a.at) || a.order - b.order);
}

function single(r, base) {
  return { ...base(r), key: `${r.action}-${r.at}-${r.capability}`, title: `${r.action === 'GRANTED' ? 'ให้สิทธิ์' : 'ถอนสิทธิ์'} ${CAPABILITY_LABEL[r.capability]}` };
}

export const historyNote = (line) => [line.byName ?? 'ระบบ', line.note === 'backfill' ? 'ย้ายจากค่าเดิม' : line.note].filter(Boolean).join(' · ');
