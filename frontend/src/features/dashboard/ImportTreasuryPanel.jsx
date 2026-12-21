import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { cn } from '../../utils/cn.js';
import { bangkokTodayIso, formatBangkokTime } from '../../utils/format.js';
import { formatAmount } from '../importTreasury/PaymentsTab.jsx';
import { BANK_LABEL, ChangeArrow, formatRate } from '../importTreasury/RatesTab.jsx';
import { formatBaht, formatShortThaiDay, sumBaht, uobRates } from '../importTreasury/treasury.js';

const LINK = 'inline-flex min-h-11 items-center font-semibold text-primary no-underline';

/** Factory payments due in 7 days and today's selling TT, one panel with two halves (spec 0016 AC-10). */
export function ImportTreasuryPanel({ summary }) {
  const payments = summary?.factoryPayments;
  const fx = summary?.fxRates;
  // Only to name the oldest overdue invoice; the counts come from the summary.
  const invoices = useQuery({
    queryKey: queryKeys.importTreasuryInvoices('OPEN'),
    queryFn: () => api.importTreasury.supplierInvoices('OPEN'),
    enabled: Boolean(payments?.overdueCount),
    retry: false,
  });
  // The summary carries no read time; the rates tab's own read does (shared cache key).
  const live = useQuery({ queryKey: queryKeys.importTreasuryFxRates(30), queryFn: () => api.importTreasury.fxRates(30), enabled: Boolean(fx), retry: false });
  const rates = ['USD', 'EUR'].map((currency) => {
    const rows = fx?.rates?.filter((r) => r.currency === currency) ?? [];
    return rows.find((r) => r.bank === 'UOB') ?? rows[0];
  }).filter(Boolean);
  if (!payments && !rates.length) return null;
  const banks = [...new Set(rates.map((r) => r.bank))];
  const readAt = live.data?.today?.find((r) => r.bank === banks[0])?.readAt;
  const oldest = rates.map((r) => r.rateDate).filter(Boolean).sort()[0];
  const stale = Boolean(oldest) && oldest < bangkokTodayIso();
  const totals = payments?.totals ?? [];
  const baht = sumBaht(totals, uobRates(fx?.rates));
  const overdue = (invoices.data?.items ?? []).find((i) => i.daysToDue < 0);
  return (
    <section className="grid grid-cols-2 rounded-xl border border-border bg-surface shadow-sm mobile:grid-cols-1" data-testid="import-treasury-panel">
      {payments ? (
        <div className="px-6 py-5 mobile:p-4" data-testid="card-factory-payments">
          <h2 className="m-0 text-md font-semibold">จ่ายโรงงาน 7 วัน</h2>
          <p className="m-0 mt-1 text-2xl font-bold tabular-nums">
            {payments.count} ใบ{totals.length && !baht.missing ? ` · ${formatBaht(baht.baht)} บาท` : ''}
          </p>
          {totals.length && baht.missing ? (
            <p className="m-0 text-xs text-text-muted">{totals.map((t) => formatAmount(t.amount, t.currency)).join(' · ')} · ไม่มีอัตราแลกเปลี่ยนครบ จึงไม่แสดงยอดบาท</p>
          ) : null}
          {payments.overdueCount > 0 ? (
            <p className="m-0 mt-0.5 text-sm font-medium text-danger-dark" data-testid="card-factory-overdue">
              เกินกำหนด {payments.overdueCount} ใบ{overdue ? ` (${overdue.factoryName} ${formatShortThaiDay(overdue.dueDate)})` : ''}
            </p>
          ) : null}
          <Link to="/import-treasury" className={LINK}>ดูทั้งหมด</Link>
        </div>
      ) : null}
      {rates.length ? (
        <div className={cn('px-6 py-5 mobile:p-4', payments && 'border-l border-border mobile:border-l-0 mobile:border-t')} data-testid="card-fx-rates">
          <h2 className="m-0 text-md font-semibold">อัตราขาย TT {stale ? 'ล่าสุด' : 'วันนี้'}{banks.length === 1 ? ` · ${BANK_LABEL[banks[0]] ?? banks[0]}` : ''}</h2>
          <p className="m-0 mt-1 flex flex-wrap gap-x-7 gap-y-1 text-2xl font-bold tabular-nums mobile:gap-x-3 mobile:text-lg">
            {rates.map((r) => (
              <span key={r.currency} className="inline-flex items-baseline gap-1.5 whitespace-nowrap mobile:gap-1" data-testid={`card-fx-${r.currency}`}>
                {r.currency} {formatRate(r.sellingTt)}
                {banks.length > 1 ? <small className="text-xs font-normal text-text-muted">{BANK_LABEL[r.bank] ?? r.bank}</small> : null}
                <ChangeArrow change={r.change} />
              </span>
            ))}
          </p>
          {stale ? <p className="m-0 mt-0.5 text-xs text-warning-dark">ณ {formatShortThaiDay(oldest)}</p>
            : readAt ? <p className="m-0 mt-0.5 text-xs text-text-muted">อ่านเมื่อ {formatBangkokTime(readAt)} น.</p> : null}
          <Link to="/import-treasury?tab=rates" className={LINK}>ดูอัตรา</Link>
        </div>
      ) : null}
    </section>
  );
}
