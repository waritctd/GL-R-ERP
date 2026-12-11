export const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** 1.2 ล้าน — the snapshot's headline unit; "—" for a missing figure. */
/** A number, or a non-blank numeric string; '' / ' ' / text / null are "missing", never 0. */
const numeric = (v) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && isNum(Number(v));
export const ml = (n) => (numeric(n) ? `${(Number(n) / 1e6).toFixed(1)} ล้าน` : '—');
export const pct = (v) => (numeric(v) ? `${Math.round(Number(v) * 100)}%` : '—');
/** Signed percent for a month-over-month style delta; null means "no comparison month". */
export const signed = (v) => (isNum(v) ? `${v > 0 ? '+' : ''}${v}%` : '—');

/** An optional number with its unit suffix, or "—" when the snapshot did not carry it (never "undefined" / "NaN"). */
export const num = (v, suffix = '') => (isNum(v) ? `${v}${suffix}` : '—');
/** The "from – to" months of the 12-month window, '' when absent or not a list. */
export const rangeText = (K) => (Array.isArray(K.t12_range) ? K.t12_range.join(' – ') : '');
/** `K.quarter` only when it can be printed whole (labels and a numeric change); the quarter UI is omitted otherwise. */
export const quarterOf = (K) => {
  const q = K.quarter;
  return q && typeof q === 'object' && q.label && q.prev_label && isNum(q.chg) ? q : null;
};

/** The one ratio guard: part/whole as a number, or null when the whole is 0 / not a number. */
export function ratio(part, whole) {
  const a = Number(part);
  const b = Number(whole);
  return Number.isFinite(a) && Number.isFinite(b) && b !== 0 ? a / b : null;
}
/** part/whole as a percent string with `digits` decimals ("—" when undefined). */
export function pctOf(part, whole, digits = 0) {
  const r = ratio(part, whole);
  return r == null ? '—' : `${(r * 100).toFixed(digits)}%`;
}
/** Bar width 0–100: 0 for nothing (or an undefined ratio), at least `min` (default 2) for something so it stays visible. */
export function barWidth(part, whole, min = 2) {
  const r = ratio(part, whole);
  if (r == null || r <= 0) return 0;
  return Math.min(100, Math.max(min, r * 100));
}

/** A snapshot the page can render: months and the two month series agree, every month has a numeric total and reps. */
export function isUsable(K) {
  if (!K || typeof K !== 'object' || !Array.isArray(K.months) || K.months.length === 0) return false;
  if (!Array.isArray(K.monthly) || !Array.isArray(K.monthly_total) || !Array.isArray(K.reps)) return false;
  if (K.monthly.length !== K.months.length || K.monthly_total.length !== K.months.length) return false;
  const repRows = (rows) => rows.every((r) => r && typeof r === 'object' && typeof r.rep === 'string');
  return K.monthly.every((m) => m && typeof m === 'object' && isNum(m.total) && Array.isArray(m.reps) && repRows(m.reps))
    && K.monthly_total.every(isNum) && repRows(K.reps);
}

/** The page's five tabs (spec 0018, `ops` added by spec 0020), the same for every role; `overview` has no `?tab`. */
export const TABS = [
  { id: 'overview', label: 'ภาพรวม' },
  { id: 'team', label: 'ทีมขาย' },
  { id: 'pipe', label: 'งานในมือ' },
  { id: 'ops', label: 'เก็บเงินและนำเข้า' },
  { id: 'cust', label: 'ลูกค้าและค่าคอมมิชชัน' },
];

const obj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/** Which sections the snapshot has data for (a section whose source keys are absent is omitted, not blank). */
export function availableSections(K) {
  return {
    sales: K.reps.length > 0,
    comm: obj(K.comm),
    cust: obj(K.cust),
  };
}

// ---- Spec 0018: the portal's weekly figures read alongside the snapshot. ----

/** Look-ups over a /metrics response; every reader gets undefined for a missing figure, never 0. */
export function portalIndex(d) {
  const metrics = Array.isArray(d?.metrics) ? d.metrics : [];
  const by = new Map(metrics.map((x) => [`${x.key}|${x.dimension}`, x]));
  const get = (key, dim = '') => by.get(`${key}|${dim}`);
  return { has: Boolean(d?.weekStart), metrics, get, val: (key, dim) => get(key, dim)?.value };
}

/** The one name-join rule between sources: exact after trimming, no fuzzy matching (spec 0018, kept by spec 0020). */
export const repKey = (name) => (typeof name === 'string' ? name.trim() : '');

/** The file's 12-month row for a rep named `name` in another source (ERP), or null when no file rep has that name. */
export function fileRep(K, name) {
  const key = repKey(name);
  if (!K || !key || !Array.isArray(K.reps)) return null;
  return K.reps.find((r) => repKey(r.rep) === key) ?? null;
}

/** "0.4" — millions with one decimal and no unit, for "รับแล้ว / ประมาณการ" pairs; "—" when missing. */
export const millions = (n) => (numeric(n) ? (Number(n) / 1e6).toFixed(1) : '—');
