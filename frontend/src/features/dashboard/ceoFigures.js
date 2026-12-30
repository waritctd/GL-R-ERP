// Pure helpers of ภาพรวมผู้บริหาร (spec 0039). Inputs are the served figures of GET /api/dashboard/ceo, /api/sales-analytics/erp
// and /api/sales/team-overview; nothing here recomputes a business rule.
import { addDaysIso, bangkokTodayIso, formatMoney } from '../../utils/format.js';
import { bangkokMonth, monthLabel, previousMonth } from './insight/erpFormat.js';
import { dayMonth } from './weeklyReportParts.jsx';

const list = (v) => (Array.isArray(v) ? v : []);
const n = (v) => Number(v) || 0;

/** A decision has waited too long from this many days on. */
const LATE_DECISION_DAYS = 2;
/** A rep with open งาน and no update for this many days is worth a call. */
const SILENT_REP_DAYS = 7;
const TOP_QUIET = 3;

/** Whole Bangkok days between an instant and today. */
export function daysSince(instant, today = bangkokTodayIso()) {
  if (!instant) return null;
  const then = new Date(instant);
  if (Number.isNaN(then.getTime())) return null;
  return Math.max(0, Math.round((Date.parse(today) - Date.parse(bangkokTodayIso(then))) / 86_400_000));
}

/** "รอ 3 วัน" for a worklist row; null when the source carries no date. */
export function waitOf(instant, today) {
  const days = daysSince(instant, today);
  if (days === null) return null;
  return { text: days === 0 ? 'วันนี้' : `รอ ${days} วัน`, late: days >= LATE_DECISION_DAYS };
}

/** A price request: days since sales sent it, which is recorded; how long it has been with the CEO is not. */
export function requestedOf(instant, today) {
  const days = daysSince(instant, today);
  return days === null ? null : { text: days === 0 ? 'ขอราคาวันนี้' : `ขอราคามา ${days} วัน`, late: false };
}

export function monthProgress(today) {
  const [y, m, d] = today.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { day: d, days, pct: Math.round((d / days) * 100) };
}

/** Cash in against what the team expects this month; null when nobody has entered an expected payment. */
export function paceOf(received, forecast, today) {
  if (received == null || !(n(forecast) > 0)) return null;
  const pct = Math.round((n(received) / n(forecast)) * 100);
  const due = monthProgress(today).pct;
  return { pct, due, gap: due - pct, left: Math.max(0, n(forecast) - n(received)) };
}

/** Whole-percent change against `before`; null when there is nothing to compare with. */
export const changePct = (now, before) => (now == null || !(n(before) > 0) ? null : Math.round(((n(now) - n(before)) / n(before)) * 100));

/** Six months ending in the current one. null = nothing recorded yet (before the first order in the portal, or before the
 * money cutoff), which is not the same as a month with 0. */
export function sixMonths(E, ceo) {
  const orders = new Map(list(E?.ordersByMonth).map((m) => [m.month, n(m.value)]));
  const cash = new Map(list(ceo?.cash?.months).map((m) => [m.month, n(m.received)]));
  const months = [ceo?.today?.slice(0, 7) ?? bangkokMonth(E?.asOf)];
  while (months.length < 6) months.unshift(previousMonth(months[0]));
  const firstOrder = [...orders.keys()].sort()[0];
  return months.map((month, i) => ({
    month, label: monthLabel(month, false), now: i === 5, orders: orders.get(month) ?? (firstOrder && month > firstOrder ? 0 : null), cash: cash.has(month) ? cash.get(month) : null,
  }));
}

export function weekLabel(week, index) {
  const end = addDaysIso(week.weekStart, 6);
  if (index === 0) return `สัปดาห์นี้ ถึง ${dayMonth(end)}`;
  const [d1, m1] = dayMonth(week.weekStart).split(' ');
  return m1 === dayMonth(end).split(' ')[1] ? `${d1} ถึง ${dayMonth(end)}` : `${d1} ${m1} ถึง ${dayMonth(end)}`;
}

/** The four ages, oldest last, with the bar colour of each. */
export function ageRows(receivables) {
  return [
    ['ยังไม่ถึงกำหนด', 'notDue', 'bg-border-muted'],
    ['เกิน 1 ถึง 30 วัน', 'days1to30', 'bg-warning-border'],
    ['เกิน 31 ถึง 60 วัน', 'days31to60', 'bg-warning'],
    ['เกิน 60 วัน', 'over60', 'bg-danger'],
  ].map(([label, key, tone]) => ({ label, key, tone, n: n(receivables?.[key]?.n), value: n(receivables?.[key]?.value) }));
}
export const overdueOf = (receivables) => ageRows(receivables).slice(1).reduce((sum, r) => ({ n: sum.n + r.n, value: sum.value + r.value }), { n: 0, value: 0 });

/** One row per rep: orders and pipeline from the ERP figures, cash, quiet งาน and visits from the team overview. */
export function teamRows(E, team) {
  const rows = new Map();
  list(E?.reps).forEach((r) => rows.set(r.repId, { id: r.repId, name: r.repName, erp: r, board: null }));
  list(team?.reps).forEach((r) => rows.set(r.employeeId, { id: r.employeeId, name: r.name, erp: rows.get(r.employeeId)?.erp ?? null, board: r }));
  return [...rows.values()]
    .map(({ id, name, erp, board }) => ({
      id, name: name || `พนักงาน #${id}`,
      orders: { n: n(erp?.ordersThisMonth?.n), value: n(erp?.ordersThisMonth?.value) },
      lastMonth: n(erp?.ordersLastMonth?.value),
      pipeline: { n: n(erp?.pipeline?.n), value: n(erp?.pipeline?.value) },
      quiet: n(board?.quietDeals), received: n(board?.received), expected: n(board?.expected),
      visitsDone: n(board?.visitsDone), visitsPlanned: n(board?.visitsPlanned), lastUpdateAt: board?.lastUpdateAt ?? null,
    }))
    .filter((r) => r.orders.n || r.lastMonth || r.pipeline.n || r.quiet || r.received || r.expected || r.visitsPlanned)
    .sort((a, b) => b.orders.value - a.orders.value || b.pipeline.value - a.pipeline.value || a.id - b.id);
}

const dealName = (d) => d.projectName || d.title || d.customerName;

/** ควรดูวันนี้: what differs from normal, each only when there is something to say. `value` is drawn on the right. */
export function buildSignals({ E, team, ceo, today = bangkokTodayIso() }) {
  const out = [];
  const notice = list(E?.unpaidNotices).reduce((a, b) => (a && n(a.totalPayable) >= n(b.totalPayable) ? a : b), null);
  if (notice) {
    out.push({ id: 'notice', to: `/tickets/${notice.ticketId}`, title: 'ใบแจ้งมัดจำที่ค้างยอดมากที่สุด', value: formatMoney(notice.totalPayable),
      detail: [notice.customerName || 'ไม่ระบุลูกค้า', notice.days == null ? null : `ออกมาแล้ว ${notice.days} วัน ยังไม่รับเงิน`].filter(Boolean).join(' · ') });
  }
  const quiet = list(team?.stale).filter((d) => (d.currency ?? 'THB') === 'THB' && n(d.value) > 1)
    .sort((a, b) => n(b.value) - n(a.value)).slice(0, TOP_QUIET);
  if (quiet.length) {
    out.push({ id: 'quiet', to: `/tickets/${quiet[0].ticketId}`, title: `งานมูลค่าสูงที่เงียบ ${quiet.length} งาน`, value: formatMoney(quiet.reduce((sum, d) => sum + n(d.value), 0)),
      detail: `นานสุด ${Math.max(...quiet.map((d) => n(d.daysQuiet)))} วัน`,
      links: quiet.map((d) => ({ to: `/tickets/${d.ticketId}`, label: `${dealName(d)} ${n(d.daysQuiet)} วัน` })) });
  }
  const noNotice = list(E?.money).find((m) => m.paymentStatus === 'CUSTOMER_CONFIRMED');
  if (n(noNotice?.n) > 0) {
    out.push({ id: 'no-notice', to: '/?view=insight&tab=ops', title: 'ยืนยันออเดอร์แล้ว ยังไม่ออกใบแจ้งมัดจำ', value: formatMoney(noNotice.value), detail: `${noNotice.n} งาน` });
  }
  const ops = ceo?.operations;
  if (n(ops?.lateImports) > 0) {
    out.push({ id: 'imports', to: '/?view=insight&tab=ops', title: `สั่งโรงงานแล้วเกิน ${ops.lateImportDays} วัน`, value: `${ops.lateImports} รายการ`, detail: `นานสุด ${ops.oldestImportDays} วัน` });
  }
  const silent = teamRows(E, team).filter((r) => r.pipeline.n > 0 && n(daysSince(r.lastUpdateAt, today)) >= SILENT_REP_DAYS)
    .sort((a, b) => a.lastUpdateAt.localeCompare(b.lastUpdateAt))[0];
  if (silent) {
    out.push({ id: 'rep', to: `/tickets?owner=${silent.id}`, title: `${silent.name} ไม่มีบันทึก ${daysSince(silent.lastUpdateAt, today)} วัน`, value: formatMoney(silent.pipeline.value),
      detail: `ถืองาน ${silent.pipeline.n} งาน · เงียบ ${silent.quiet} งาน` });
  }
  return out;
}

/** The page's one-line summary after the decisions count. */
export function headlines({ pace, receivables }) {
  const out = [];
  if (pace) out.push(pace.gap > 0 ? `เงินเข้าเดือนนี้ช้ากว่าแผน ${pace.gap} จุด` : 'เงินเข้าเดือนนี้เป็นไปตามแผน');
  if (n(receivables?.newlyOverdue?.n) > 0) out.push(`เพิ่งเกินกำหนดใน 7 วัน ${formatMoney(receivables.newlyOverdue.value)}`);
  return out;
}
