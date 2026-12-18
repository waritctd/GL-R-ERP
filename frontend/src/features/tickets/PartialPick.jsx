import { Button } from '../../components/common/Button.jsx';
import { formatMoney } from '../../utils/format.js';

const cents = (v) => Math.round(Number(v ?? 0) * 100);

/** Picks start at everything left on each line (a string per seq, so a decimal can be typed). */
export function startingPicks(lines, current = null, missing = null) {
  return Object.fromEntries((lines ?? []).map((l) => [l.seq, String(current?.[l.seq] ?? missing ?? l.leftQty)]));
}

/** The picks as the request's `lines`; empty and 0 entries are left out. `lines` (the options' goods lines) adds the text
 * each pick was chosen against, so the server can tell a changed quotation. */
export function picksToLines(picks, lines = []) {
  return Object.entries(picks).map(([seq, qty]) => ({
    seq: Number(seq), qty: Number(qty), description: lines.find((l) => l.seq === Number(seq))?.description,
  })).filter((l) => l.qty > 0);
}

/** Why the picks cannot be saved, or null. The server checks the same again. */
export function pickProblem(lines, picks) {
  if (!picksToLines(picks).length) return 'เลือกจำนวนอย่างน้อย 1 รายการ';
  for (const l of lines) {
    const q = Number(picks[l.seq] ?? 0);
    if (!(q >= 0) || Math.abs(q * 100 - Math.round(q * 100)) > 1e-6) return `${l.description}: ทศนิยมไม่เกิน 2 ตำแหน่ง`;
    if (q > Number(l.leftQty)) return `${l.description}: เหลือเรียกเก็บได้ ${l.leftQty}`;
  }
  return null;
}

/**
 * The live total of the picks, as RemainingInvoiceService#buildPartial computes it (pro rata share of the line values;
 * the deposit follows the same share). The server decides on save, and the last notice takes the exact remainder there.
 */
export function partialLiveMoney(options, lines, picks) {
  const sumGoods = lines.reduce((s, l) => s + Number(l.amount), 0);
  const picked = lines.reduce((s, l) => s + (Number(l.amount) * Number(picks[l.seq] || 0)) / Number(l.qty), 0);
  const share = sumGoods > 0 ? picked / sumGoods : 0;
  const itemsTotal = cents(options.itemsTotal) * share;
  const deposit = cents(options.depositAmount) * share;
  const goods = Math.round(itemsTotal);
  const dep = Math.round(deposit);
  const net = goods - dep;
  const noVat = Number(options.vatAmount) === 0 && Number(options.netAmount) !== 0;
  const vat = noVat ? 0 : Math.round(net * 0.07);
  return { goods: goods / 100, deposit: dep / 100, net: net / 100, vat: vat / 100, grand: (net + vat) / 100 };
}

/** The `เรียกเก็บบางรายการ` switch, and, when on, one row per goods line and the live total. */
export function PartialPick({ options, lines, picks, setPicks, enabled, onToggle, locked = false }) {
  const money = enabled ? partialLiveMoney(options, lines, picks) : null;
  const problem = enabled ? pickProblem(lines, picks) : null;
  return (
    <section className="flex flex-col gap-3" data-testid="partial-pick">
      <div className="flex flex-col">
        <label htmlFor="partial-switch" className="flex min-h-[44px] items-center gap-3 text-base font-bold text-text">
          <input id="partial-switch" type="checkbox" role="switch" className="h-5 w-5" checked={enabled} disabled={locked}
            onChange={(e) => onToggle(e.target.checked)} data-testid="partial-switch" />
          เรียกเก็บบางรายการ
        </label>
        <p className="m-0 pl-8 text-sm text-text-muted">
          {locked ? 'งานนี้มีใบแจ้งหนี้บางส่วนแล้ว ส่วนที่เหลือเรียกเก็บทีละบางรายการ' : 'ปิดไว้ = เรียกเก็บทุกรายการที่เหลือ'}
        </p>
      </div>
      {enabled ? (
        <>
          <div className="flex flex-col gap-2" data-testid="partial-lines">
            {lines.map((l) => (
              <div key={l.seq} className="flex flex-col gap-1.5 rounded-md border border-border p-3" data-testid={`partial-line-${l.seq}`}>
                <span className="font-bold [overflow-wrap:anywhere]">{l.description}</span>
                <div className="flex flex-wrap items-center gap-2">
                  <input type="text" inputMode="decimal" className="w-28 text-right tabular-nums" aria-label={`จำนวน ${l.description}`}
                    value={picks[l.seq] ?? ''} onChange={(e) => setPicks({ ...picks, [l.seq]: e.target.value })}
                    data-testid={`partial-qty-${l.seq}`} />
                  <span className="text-sm text-text-muted">{`เหลือเรียกเก็บ ${Number(l.leftQty)} ${l.unit ?? ''}`.trim()}</span>
                  <Button type="button" variant="secondary" className="ml-auto" onClick={() => setPicks({ ...picks, [l.seq]: '0' })}
                    data-testid={`partial-zero-${l.seq}`}>ไม่เรียกเก็บ</Button>
                </div>
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-1.5 rounded-md border border-border bg-surface px-4 py-3" data-testid="partial-total">
            {[['ยอดสินค้าที่เลือก', money.goods], ['หักมัดจำ (ส่วนของรายการในใบนี้)', money.deposit], ['รวมเป็นเงิน', money.net], ['ภาษีมูลค่าเพิ่ม 7%', money.vat]].map(([label, v]) => (
              <div key={label} className="flex justify-between gap-3 text-base text-text-muted"><span>{label}</span><b className="tabular-nums text-text">{formatMoney(v)}</b></div>
            ))}
            <div className="flex justify-between gap-3 border-t border-border-subtle pt-2 text-lg font-bold"><span>ยอดชำระ</span><b className="tabular-nums">{formatMoney(money.grand)}</b></div>
          </div>
          {problem ? <p className="m-0 text-sm font-bold text-danger" role="alert" data-testid="partial-problem">{problem}</p> : null}
        </>
      ) : null}
    </section>
  );
}
