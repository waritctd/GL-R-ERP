import { useState } from 'react';
import { Icon } from './Icon.jsx';

// spec 0036 (AC-12): a request list opens on รอตัดสิน. The decided requests fold to one line per month, newest month
// first. Shared by the four HR request lists.
const DATE_FIELDS = ['ceoApprovedAt', 'reviewedAt', 'decidedAt', 'approvedAt', 'rejectedAt', 'cancelledAt',
  'managerApprovedAt', 'updatedAt', 'requestedAt', 'createdAt', 'workDate'];

/** "2026-12": the Bangkok month a request was decided in (its newest decision date, else when it was asked). */
export function decidedMonthOf(row) {
  const value = DATE_FIELDS.map((field) => row?.[field]).find(Boolean);
  if (!value) return '';
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text.slice(0, 7);
  const day = new Date(text);
  return Number.isNaN(day.getTime()) ? '' : day.toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' }).slice(0, 7);
}

/** "ธันวาคม 2569" for "2026-12". */
export function decidedMonthLabel(key) {
  return key
    ? new Date(`${key}-01T00:00:00Z`).toLocaleDateString('th-TH', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    : 'ไม่ระบุเดือน';
}

/** { pending, months: [{ key, rows }] }, months newest first, each list in the order it was given. */
export function splitByDecision(rows, isPending) {
  const pending = [];
  const byMonth = new Map();
  for (const row of rows ?? []) {
    if (isPending(row)) { pending.push(row); continue; }
    const key = decidedMonthOf(row);
    if (!byMonth.has(key)) byMonth.set(key, []);
    byMonth.get(key).push(row);
  }
  const months = [...byMonth.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([key, list]) => ({ key, rows: list }));
  return { pending, months };
}

const HEAD = 'flex min-h-9 w-full items-center gap-2 bg-surface-subtle px-4 text-left text-xs font-extrabold text-text-secondary';
const plain = (node, key) => <div key={key}>{node}</div>;

/**
 * Returns `group(renderRow, wrap)`: the list's nodes with รอตัดสิน on top and the decided months as lines that open.
 * `wrap(node, key)` puts a heading in the list's own row element (a table list passes one that makes a `<tr>`).
 * With `enabled` false (a status filter is on) the rows come back as they are.
 */
export function useDecisionGroups(rows, { isPending, enabled = true }) {
  const [open, setOpen] = useState(() => new Set());
  const toggle = (key) => setOpen((current) => {
    const next = new Set(current);
    if (!next.delete(key)) next.add(key);
    return next;
  });
  return (renderRow, wrap = plain) => {
    if (!enabled) return rows.map(renderRow);
    const { pending, months } = splitByDecision(rows, isPending);
    const decided = months.reduce((sum, month) => sum + month.rows.length, 0);
    return [
      wrap(<div className={HEAD} data-testid="decision-head-pending">รอตัดสิน <span className="tabular-nums text-text-muted">{pending.length}</span></div>, 'head-pending'),
      ...(pending.length ? pending.map(renderRow)
        : [wrap(<p className="m-0 px-4 py-3 text-sm text-text-muted">ไม่มีคำขอที่รอตัดสิน</p>, 'none-pending')]),
      ...(decided ? [wrap(<div className={HEAD} data-testid="decision-head-decided">ตัดสินแล้ว <span className="tabular-nums text-text-muted">{decided}</span></div>, 'head-decided')] : []),
      ...months.flatMap((month) => [
        wrap(
          <button
            type="button"
            aria-expanded={open.has(month.key)}
            data-testid={`decision-month-${month.key}`}
            onClick={() => toggle(month.key)}
            className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 border-0 border-t border-solid border-border-subtle bg-transparent px-4 text-left font-[inherit] text-sm font-bold text-text"
          >
            <span>{`${decidedMonthLabel(month.key)} · ${month.rows.length} รายการ`}</span>
            <Icon name={open.has(month.key) ? 'chevronUp' : 'chevronDown'} size={14} />
          </button>,
          `month-${month.key}`,
        ),
        ...(open.has(month.key) ? month.rows.map(renderRow) : []),
      ]),
    ];
  };
}
