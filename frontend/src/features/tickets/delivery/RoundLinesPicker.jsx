/* "รายการในคำขอนี้" (#94): the rep picks which items, and how many of each, go in this round. Folded to one line until
 * asked for, so sending everything costs no tap. `picks` is null until the rep edits (nothing is sent to the server
 * then), else { [itemId]: text }. On an order not yet confirmed `itemId` is the quotation line's id. */
import { useState } from 'react';
import { Button } from '../../../components/common/Button.jsx';
import { cn } from '../../../utils/cn.js';

const QTY = /^\d*(\.\d{0,2})?$/;
const num = (v) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 });
const textOf = (picks, line) => picks?.[line.itemId] ?? String(Number(line.coveredQty ?? 0));

/** Why these picks cannot be sent, or null. */
export function pickProblem(lines, picks) {
  if (!picks) return null;
  if (lines.some((l) => !Number.isFinite(Number(textOf(picks, l))))) return 'จำนวนไม่ถูกต้อง';
  const over = lines.find((l) => Number(textOf(picks, l)) > Number(l.remainingQty ?? l.coveredQty));
  if (over) return `${over.description}: ใส่ได้ไม่เกิน ${num(over.remainingQty ?? over.coveredQty)} ${over.unit ?? ''}`.trim();
  if (!lines.some((l) => Number(textOf(picks, l)) > 0)) return 'ยังไม่มีของในคำขอนี้';
  return null;
}

/** The payload for the save: every line, 0 = not this round. */
export const pickPayload = (lines, picks) => lines.map((l) => ({ itemId: l.itemId, qty: Number(textOf(picks, l) || 0) }));

export function RoundLinesPicker({ lines, picks, disabled, onChange, onCommit, onAll }) {
  const [open, setOpen] = useState(false);
  const chosen = lines.filter((l) => Number(textOf(picks, l)) > 0);
  const total = chosen.reduce((sum, l) => sum + Number(textOf(picks, l)), 0);
  const partial = lines.some((l) => Number(textOf(picks, l)) !== Number(l.remainingQty ?? l.coveredQty));
  const set = (line, value) => { if (QTY.test(value)) onChange({ ...picks, [line.itemId]: value }); };
  return (
    <section className="flex flex-col gap-2" data-testid="round-lines-picker">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="m-0 text-[0.8125rem] font-bold text-text-secondary">รายการในคำขอนี้</h3>
          <p className="m-0 text-base tabular-nums" data-testid="round-lines-summary">
            <b>{partial ? 'ส่งบางส่วน' : 'ส่งทั้งหมด'}</b> · {chosen.length} รายการ · {num(total)} {lines[0]?.unit ?? ''}
          </p>
        </div>
        <Button type="button" variant="secondary" className="min-h-11 shrink-0" aria-expanded={open} disabled={disabled}
          data-testid="round-lines-toggle" onClick={() => setOpen((v) => !v)}>
          {open ? 'ย่อ' : 'เลือกจำนวน'}
        </Button>
      </div>
      {open ? (
        <>
          <ul className="m-0 list-none divide-y divide-border-subtle overflow-hidden rounded-md border border-border bg-surface p-0">
            {lines.map((line) => {
              const value = textOf(picks, line);
              const max = Number(line.remainingQty ?? line.coveredQty);
              const short = line.availableQty != null && Number(value) > Number(line.availableQty);
              return (
                <li key={line.itemId} className="flex flex-col gap-1.5 px-3 py-2" data-testid="pick-line">
                  <span className="text-[0.9375rem] font-bold [overflow-wrap:anywhere]">{line.description}</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label={`จำนวนในคำขอนี้ ${line.description}`}
                      value={value}
                      disabled={disabled}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => set(line, e.target.value.trim())}
                      onBlur={onCommit}
                      className={cn('min-h-11 w-28 rounded-md border-[1.5px] bg-surface px-3 text-right text-base font-bold tabular-nums text-text',
                        Number(value) > max ? 'border-danger' : 'border-border-input')}
                      data-testid="pick-qty"
                    />
                    <span className="flex-1 text-sm text-text-secondary tabular-nums">จาก {num(max)} {line.unit}</span>
                    <Button type="button" variant="text" className="min-h-11 shrink-0" disabled={disabled || Number(value) === 0}
                      data-testid="pick-none" onClick={() => onCommit({ ...picks, [line.itemId]: '0' })}>
                      ไม่ส่ง
                    </Button>
                  </div>
                  {short ? <span className="text-xs text-warning" data-testid="pick-short">ของเข้าแล้ว {num(line.availableQty)}</span> : null}
                </li>
              );
            })}
          </ul>
          {partial ? <Button type="button" variant="text" className="min-h-11 self-start" disabled={disabled} data-testid="pick-all" onClick={onAll}>ส่งทั้งหมด</Button> : null}
        </>
      ) : null}
    </section>
  );
}
