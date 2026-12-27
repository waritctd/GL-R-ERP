import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { Button } from '../../components/common/Button.jsx';
import { PhoneCard, PhoneSection } from '../../components/common/phone.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { formatThaiDate } from '../../utils/format.js';
import { ReceiptSourceChip } from './ReceiptSourceChip.jsx';
import { money as figures } from './FinanceMilestoneSections.jsx';
import { paymentRowTitle } from './moneyMilestone.js';
import { REVERSAL_REASONS, baht } from './paymentReversal.js';

/** รับชำระ (drawing UP1): every receipt of the job. A reversed one stays, struck through; a live one can be reversed. */
export function ReceiptsPanel({ money, onReverse }) {
  const phone = useIsMobile();
  const live = money.payments ?? [];
  const reversed = money.reversedPayments ?? [];
  if (!live.length && !reversed.length) return null;
  const rows = [...live, ...reversed].sort((a, b) => a.id - b.id);
  let count = `${live.length} รายการ`;
  if (reversed.length) {
    count = phone ? `ใช้อยู่ ${live.length} · ยกเลิก ${reversed.length}` : `ใช้อยู่ ${live.length} รายการ · ยกเลิก ${reversed.length} รายการ`;
  }

  const title = (p) => (
    <span className="flex flex-wrap items-center gap-1.5">
      <b className={p.reversedAt ? 'text-text-muted' : 'text-text'}>{paymentRowTitle(p, money)}</b>
      <ReceiptSourceChip source={p.source} />
      {p.splitFromReceiptId != null ? <StatusBadge tone="info">แบ่งจากมัดจำ</StatusBadge> : null}
    </span>
  );
  const origin = (p) => [p.receiptRef ? `อ้างอิง ${p.receiptRef}` : null, p.fromSlip ? 'จากสลิป' : null].filter(Boolean).join(' · ');
  const reversedLine = (p) => [
    `ยกเลิกแล้วโดย ${p.reversedByName ?? '—'} ${formatThaiDate(p.reversedAt)}`,
    REVERSAL_REASONS[p.reversalReason] ?? p.reversalReason,
    p.reversalNote,
  ].filter(Boolean).join(' · ');
  const figure = (p) => (phone ? figures(p.amount) : baht(p.amount));
  const amount = (p) => (p.reversedAt
    ? <s className="whitespace-nowrap tabular-nums text-text-muted">{figure(p)}</s>
    : <b className="whitespace-nowrap tabular-nums text-text">{figure(p)}</b>);
  const button = (p, className) => (onReverse && !p.reversedAt ? (
    <Button type="button" variant="secondary" className={className} onClick={() => onReverse(p)}>ยกเลิกการรับเงิน</Button>
  ) : null);

  if (phone) {
    return (
      <PhoneSection title="รับชำระ" meta={count}>
        <PhoneCard>
          {rows.map((p) => (
            <div key={p.id} data-testid={`receipt-${p.id}`} className="grid gap-1.5 border-0 border-t border-solid border-border-subtle px-4 py-3.5 first:border-t-0">
              <div className="flex items-start justify-between gap-3">{title(p)}{amount(p)}</div>
              <small className="text-sm text-text-muted [overflow-wrap:anywhere]">
                {(p.reversedAt
                  ? [formatThaiDate(p.receivedAt), reversedLine(p)]
                  : [formatThaiDate(p.receivedAt), origin(p), p.note]).filter(Boolean).join(' · ')}
              </small>
              {button(p, 'min-h-11 w-full')}
            </div>
          ))}
        </PhoneCard>
      </PhoneSection>
    );
  }

  return (
    <section aria-label="รับชำระ" className="grid min-w-0 gap-3 rounded-md border border-border bg-surface p-5">
      <header className="flex items-baseline justify-between gap-3">
        <h2 className="m-0 text-md font-extrabold text-text">รับชำระ</h2>
        <span className="text-sm text-text-muted">{count}</span>
      </header>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-border text-left text-text-muted">
            <th scope="col" className="py-1.5 font-bold">รายการ</th>
            <th scope="col" className="py-1.5 pl-3 font-bold">วันที่ / ผู้บันทึก</th>
            <th scope="col" className="py-1.5 pl-3 text-right font-bold">ยอด</th>
            <th scope="col" className="py-1.5 pl-3"><span className="sr-only">จัดการ</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id} data-testid={`receipt-${p.id}`} className="border-b border-border align-top last:border-b-0">
              <td className="py-2.5 [overflow-wrap:anywhere]">
                {title(p)}
                <small className="block text-text-muted">{p.reversedAt ? reversedLine(p) : [origin(p), p.note].filter(Boolean).join(' · ')}</small>
              </td>
              <td className="py-2.5 pl-3 text-text-secondary">
                <span className="block whitespace-nowrap">{formatThaiDate(p.receivedAt)}</span>
                <span className="block text-text-muted">{p.recordedByName}</span>
              </td>
              <td className="py-2.5 pl-3 text-right">{amount(p)}</td>
              <td className="py-2.5 pl-3 text-right">{button(p, 'min-h-11 whitespace-nowrap')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
