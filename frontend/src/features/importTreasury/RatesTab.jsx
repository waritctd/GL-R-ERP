import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { SafeForm } from '../../components/common/SafeForm.jsx';
import { StatePanel } from '../../components/common/StatePanel.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { bangkokTodayIso, formatBangkokTime, formatThaiDate } from '../../utils/format.js';
import { Segmented } from './Segmented.jsx';
import { formatShortThaiDay } from './treasury.js';

export const BANK_LABEL = { KBANK: 'KBank', UOB: 'UOB' };
const BANKS = ['UOB', 'KBANK'];
const CURRENCIES = ['USD', 'EUR'];
const BANK_STROKE = { UOB: { stroke: 'var(--color-primary)' }, KBANK: { stroke: 'var(--color-text-faint)', strokeDasharray: '4 3' } };

// Banks publish up to 4 decimals: every rate shows all four (nothing rounded), so tab, table, card and chart line up.
export const formatRate = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
const formatChange = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const readTime = (iso) => `${formatThaiDate(iso)} ${formatBangkokTime(iso)} น.`;

/** Up/down arrow with colour; nothing when the change is unknown. Up (rate rose, costs more baht per foreign unit) is red, down is green. */
export function ChangeArrow({ change, testId, className }) {
  if (change === null || change === undefined) return null;
  if (Number(change) === 0) return <span className={cn('text-sm text-text-muted', className)} data-testid={testId}>เท่าเดิม</span>;
  const up = Number(change) > 0;
  return (
    <span className={cn('whitespace-nowrap text-sm font-semibold', up ? 'text-danger-dark' : 'text-success', className)} data-testid={testId}>
      {up ? '▲' : '▼'} {formatChange(Math.abs(change))}<span className="sr-only">{up ? ' แพงขึ้น' : ' ถูกลง'}</span>
    </span>
  );
}

const H = 180;
const PAD = { l: 44, t: 16, b: 36 };
// Room right of the plot for the bold end value (13px: under 8 units a character, plus the 9 unit gap).
const endLabelRoom = (text) => 9 + text.length * 8 + 4;

/** One currency, one line per bank. Plain SVG: three gridlines, the latest value at the end, short Thai dates at both ends. */
export function RateChart({ currency, series }) {
  const phone = useIsMobile();
  const W = phone ? 340 : 540;
  const lines = series.filter((s) => s.points?.length);
  if (lines.length === 0) return <p className="m-0 text-sm text-text-muted" data-testid={`fx-chart-empty-${currency}`}>ยังไม่มีข้อมูลย้อนหลัง</p>;
  const all = lines.flatMap((s) => s.points);
  const main = lines.find((s) => s.bank === 'UOB') ?? lines[0];
  const end = main.points[main.points.length - 1];
  const endText = formatRate(end.sellingTt);
  const padR = endLabelRoom(endText);
  const times = all.map((p) => Date.parse(`${p.date}T00:00:00Z`));
  const t0 = Math.min(...times);
  const t1 = Math.max(...times);
  let lo = Math.floor(Math.min(...all.map((p) => p.sellingTt)) * 10) / 10;
  let hi = Math.ceil(Math.max(...all.map((p) => p.sellingTt)) * 10) / 10;
  if (hi === lo) { lo -= 0.1; hi += 0.1; }
  const x = (date) => (t1 === t0 ? (PAD.l + W - padR) / 2 : PAD.l + ((Date.parse(`${date}T00:00:00Z`) - t0) / (t1 - t0)) * (W - PAD.l - padR));
  const y = (v) => PAD.t + (1 - (v - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const day = (t) => formatShortThaiDay(new Date(t).toISOString().slice(0, 10));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full text-text-muted" role="img"
      aria-label={`กราฟอัตราขาย TT ${currency} สิ้นสุด ${formatRate(end.sellingTt)}`} data-testid={`fx-chart-${currency}`}>
      {[lo, (lo + hi) / 2, hi].map((v) => (
        <g key={v}>
          <line x1={PAD.l} x2={W - padR} y1={y(v)} y2={y(v)} style={{ stroke: 'var(--color-border)' }} />
          <text x={PAD.l - 8} y={y(v) + 4} textAnchor="end" fontSize="12" fill="currentColor">{v.toFixed(2)}</text>
        </g>
      ))}
      <text x={PAD.l} y={H - 10} fontSize="12" fill="currentColor">{day(t0)}</text>
      {t1 !== t0 ? <text x={W - padR} y={H - 10} textAnchor="end" fontSize="12" fill="currentColor">{day(t1)}</text> : null}
      {lines.map((s) => (s.points.length === 1
        ? <circle key={s.bank} data-testid={`fx-line-${currency}-${s.bank}`} cx={x(s.points[0].date)} cy={y(s.points[0].sellingTt)} r="4" style={{ fill: BANK_STROKE[s.bank].stroke }} />
        : <path key={s.bank} data-testid={`fx-line-${currency}-${s.bank}`} fill="none" style={BANK_STROKE[s.bank]} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round"
          d={s.points.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)} ${y(p.sellingTt).toFixed(1)}`).join('')} />))}
      <circle cx={x(end.date)} cy={y(end.sellingTt)} r="4.5" strokeWidth="2" style={{ fill: BANK_STROKE[main.bank].stroke, stroke: 'var(--color-surface)' }} />
      <text x={x(end.date) + 9} y={y(end.sellingTt) + 5} fontSize="13" fontWeight="700" style={{ fill: 'var(--color-text)' }}>{endText}</text>
    </svg>
  );
}

function Legend({ series }) {
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-text-secondary">
      {BANKS.map((bank) => {
        const empty = !series.some((s) => s.bank === bank && s.points?.length);
        return (
          <span key={bank} className={cn('inline-flex items-center gap-2', empty && 'text-text-muted')}>
            <svg width="28" height="8" viewBox="0 0 28 8" aria-hidden="true"><line x1="0" y1="4" x2="28" y2="4" strokeWidth="2" style={BANK_STROKE[bank]} /></svg>
            {BANK_LABEL[bank]}{empty ? ' ยังไม่มีข้อมูล' : ''}
          </span>
        );
      })}
    </div>
  );
}

const isStale = (rate) => Boolean(rate) && rate.rateDate < bangkokTodayIso();

/** Under a figure older than today: its own date, since the currencies of one bank can differ. */
function StaleNote({ rate }) {
  return isStale(rate) ? <span className="block text-xs font-normal text-text-muted">ณ {formatShortThaiDay(rate.rateDate)}</span> : null;
}

/** When a bank's figures were last read or typed; the oldest date shows if any is older than today. */
function sourceLine(bank, rows) {
  const r = [...rows].sort((a, b) => a.rateDate.localeCompare(b.rateDate))[0];
  if (!r) return null;
  const stale = isStale(r) ? `อัตราล่าสุด ณ ${formatThaiDate(r.rateDate)} · ` : '';
  const how = r.source === 'TYPED' ? 'กรอกเอง' : `อ่านจากเว็บ ${BANK_LABEL[bank]}`;
  return `${BANK_LABEL[bank]}: ${stale}${how} ${formatThaiDate(r.readAt)} ${formatBangkokTime(r.readAt)} น.`;
}

const TH = 'px-3 py-2 text-xs font-semibold text-text-muted';
const CARD = 'rounded-xl border border-border bg-surface shadow-sm';

function RateTable({ find }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full table-fixed border-collapse text-right tabular-nums">
        <thead className="bg-surface-muted">
          <tr>
            <th rowSpan={2} className={cn(TH, 'w-[14%] pl-5 text-left align-bottom')}>สกุลเงิน</th>
            <th colSpan={3} className={cn(TH, 'border-b border-border text-center text-text')}>UOB</th>
            <th colSpan={2} className={cn(TH, 'border-b border-l border-border text-center text-text')}>KBank</th>
          </tr>
          <tr>
            <th className={cn(TH, 'text-right')}>ขาย TT</th>
            <th className={cn(TH, 'text-right')}>ซื้อ TT</th>
            <th className={cn(TH, 'text-right')}>เทียบเมื่อวาน</th>
            <th className={cn(TH, 'border-l border-border text-right')}>ขาย TT</th>
            <th className={cn(TH, 'pr-5 text-right')}>ซื้อ TT</th>
          </tr>
        </thead>
        <tbody>
          {CURRENCIES.map((c) => {
            const u = find('UOB', c);
            const k = find('KBANK', c);
            return (
              <tr key={c} className="border-t border-border" data-testid={`fx-row-${c}`}>
                <th scope="row" className="px-5 py-4 text-left text-lg font-semibold">{c}</th>
                <td className="px-3 py-4 text-2xl font-bold" data-testid={`fx-selling-UOB-${c}`}>{u ? formatRate(u.sellingTt) : '—'}<StaleNote rate={u} /></td>
                <td className="px-3 py-4 text-text-secondary">{u ? formatRate(u.buyingTt) : '—'}</td>
                <td className="px-3 py-4"><ChangeArrow change={u?.change} testId={`fx-change-UOB-${c}`} className="text-md" /></td>
                <td className={cn('border-l border-border px-3 py-4 text-2xl font-bold', !k && 'text-text-muted')} data-testid={`fx-selling-KBANK-${c}`}>{k ? formatRate(k.sellingTt) : '—'}
                  <ChangeArrow change={k?.change} testId={`fx-change-KBANK-${c}`} className="block font-semibold" />
                  <StaleNote rate={k} />
                </td>
                <td className={cn('py-4 pl-3 pr-5', k ? 'text-text-secondary' : 'text-text-muted')}>{k ? formatRate(k.buyingTt) : '—'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Phone: one block per currency, UOB large, KBank underneath. */
function RateBlock({ currency, uob, kbank, onType }) {
  const typedToday = kbank && !isStale(kbank);
  return (
    <section className={cn(CARD, 'overflow-hidden')} data-testid={`fx-row-${currency}`}>
      <div className="p-4">
        <div className="flex items-center justify-between">
          <h2 className="m-0 text-lg-plus font-semibold">{currency}</h2>
          {uob?.change === null || uob?.change === undefined ? null : (
            <ChangeArrow change={uob.change} testId={`fx-change-UOB-${currency}`}
              className={cn('rounded-pill px-2.5 py-0.5', Number(uob.change) < 0 && 'bg-success-bg', Number(uob.change) > 0 && 'bg-danger-bg')} />
          )}
        </div>
        <div className="mt-1 flex items-baseline gap-1.5">
          <b className="text-[32px] leading-tight tabular-nums" data-testid={`fx-selling-UOB-${currency}`}>{uob ? formatRate(uob.sellingTt) : '—'}</b>
          <span className="text-text-muted">UOB ขาย TT</span>
        </div>
        {uob ? <div className="text-xs text-text-muted">ซื้อ TT {formatRate(uob.buyingTt)}{isStale(uob) ? ` · ณ ${formatShortThaiDay(uob.rateDate)}` : ''}</div> : null}
      </div>
      <div className="flex min-h-[52px] items-center justify-between gap-2 border-t border-border pl-4 pr-2">
        <span className={cn('text-sm', typedToday ? 'text-text-secondary' : 'text-warning-dark')} data-testid={`fx-kbank-${currency}`}>
          {kbank ? <>KBank ขาย TT <b data-testid={`fx-selling-KBANK-${currency}`}>{formatRate(kbank.sellingTt)}</b>{typedToday ? '' : ` ณ ${formatShortThaiDay(kbank.rateDate)}`} <ChangeArrow change={kbank.change} /></> : 'KBank ยังไม่ได้กรอกวันนี้'}
        </span>
        {onType ? <Button type="button" variant="text" className="min-h-11 min-w-16" onClick={() => onType(currency)} data-testid={`fx-type-${currency}`}>กรอก</Button> : null}
      </div>
    </section>
  );
}

function RateForm({ initialBank = 'KBANK', initialCurrency = 'USD', onSaved, showToast }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ bank: initialBank, currency: initialCurrency, buyingTt: '', sellingTt: '' });
  const [error, setError] = useState('');
  const valid = Number(f.buyingTt) > 0 && Number(f.sellingTt) > 0;
  const save = useMutation({
    mutationFn: () => api.importTreasury.saveFxRate({ ...f, buyingTt: Number(f.buyingTt), sellingTt: Number(f.sellingTt) }),
    onSuccess: () => {
      setError(''); setF((c) => ({ ...c, buyingTt: '', sellingTt: '' }));
      showToast?.('success', 'บันทึกอัตราแลกเปลี่ยนแล้ว');
      qc.invalidateQueries({ queryKey: ['importTreasury'] });
      onSaved?.();
    },
    onError: (e) => setError(e?.message || 'บันทึกไม่สำเร็จ'),
  });
  const set = (patch) => setF((c) => ({ ...c, ...patch }));
  return (
    <SafeForm className="grid gap-3 tablet:grid-cols-2" canSubmit={valid && !save.isPending} onSubmit={() => { setError(''); save.mutate(); }} data-testid="fx-form">
      <label className="flex flex-col gap-1 text-xs font-bold text-text-secondary">ธนาคาร
        <select className="min-h-11 text-base" value={f.bank} onChange={(e) => set({ bank: e.target.value })} aria-label="ธนาคาร">
          {BANKS.map((b) => <option key={b} value={b}>{BANK_LABEL[b]}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs font-bold text-text-secondary">สกุลเงิน
        <select className="min-h-11 text-base" value={f.currency} onChange={(e) => set({ currency: e.target.value })} aria-label="สกุลเงิน">
          {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs font-bold text-text-secondary">ซื้อ TT
        <input type="number" inputMode="decimal" min="0" step="0.0001" className="min-h-11 text-base" value={f.buyingTt} onChange={(e) => set({ buyingTt: e.target.value })} aria-label="ซื้อ TT" />
      </label>
      <label className="flex flex-col gap-1 text-xs font-bold text-text-secondary">ขาย TT
        <input type="number" inputMode="decimal" min="0" step="0.0001" className="min-h-11 text-base" value={f.sellingTt} onChange={(e) => set({ sellingTt: e.target.value })} aria-label="ขาย TT" />
      </label>
      {error ? <p role="alert" className="m-0 text-sm font-bold text-danger-dark tablet:col-span-2" data-testid="fx-form-error">{error}</p> : null}
      <Button type="submit" variant="primary" className="min-h-11 tablet:col-span-2" disabled={!valid || save.isPending} data-testid="fx-save">บันทึกเรทวันนี้</Button>
    </SafeForm>
  );
}

/** อัตราแลกเปลี่ยน (spec 0016 T5): today's TT rates per bank, 30/90 day chart, import types a rate or reads now. */
export function RatesTab({ canWrite, showToast }) {
  const qc = useQueryClient();
  const phone = useIsMobile();
  const [days, setDays] = useState(30);
  const [currency, setCurrency] = useState('USD');
  const [typing, setTyping] = useState(null); // { bank, currency } the typing dialog opens on
  const [results, setResults] = useState(null);
  const q = useQuery({ queryKey: queryKeys.importTreasuryFxRates(days), queryFn: () => api.importTreasury.fxRates(days), retry: false, placeholderData: keepPreviousData });
  const readNow = useMutation({
    mutationFn: () => api.importTreasury.readFxRatesNow(),
    onSuccess: (r) => { setResults(r?.results ?? []); qc.invalidateQueries({ queryKey: ['importTreasury'] }); },
    onError: (e) => { setResults(null); showToast?.('error', e?.message || 'อัปเดตไม่สำเร็จ'); },
  });
  if (q.isPending) return <StatePanel kind="loading" title="กำลังโหลดอัตราแลกเปลี่ยน" />;
  if (q.isError) return <StatePanel kind="error" title="โหลดอัตราแลกเปลี่ยนไม่สำเร็จ" description={q.error?.message} />;
  const { today = [], series = [], lastFailure = {}, autoBanks = [] } = q.data;
  const find = (bank, c) => today.find((r) => r.bank === bank && r.currency === c);
  const manual = !autoBanks.includes('KBANK');
  const sources = BANKS.map((bank) => sourceLine(bank, today.filter((r) => r.bank === bank))).filter(Boolean);
  const manualNote = 'KBank ต้องกรอกเอง เพราะเว็บธนาคารไม่ให้ระบบอ่าน';
  const readButton = canWrite ? (
    <Button type="button" variant="secondary" className="min-h-11" disabled={readNow.isPending} onClick={() => readNow.mutate()} data-testid="fx-read-now">อ่านเรท UOB อีกครั้ง</Button>
  ) : null;
  const typeButton = canWrite ? (
    <Button type="button" variant="primary" className="min-h-11" onClick={() => setTyping({ bank: 'KBANK', currency: 'USD' })} data-testid="fx-type">กรอกเรท KBank วันนี้</Button>
  ) : null;
  const notices = (
    <>
      {BANKS.filter((b) => lastFailure[b]).map((bank) => (
        <p key={bank} role="alert" className="m-0 rounded-md bg-warning-bg p-3 text-sm font-semibold text-warning-dark" data-testid={`fx-fail-${bank}`}>
          อ่านเรทจาก {BANK_LABEL[bank]} ไม่สำเร็จ เมื่อ {readTime(lastFailure[bank].triedAt)}
          {canWrite ? <Button type="button" variant="text" className="ml-2 min-h-11" onClick={() => setTyping({ bank, currency: 'USD' })} data-testid={`fx-type-${bank}-manual`}>กรอกเรท {BANK_LABEL[bank]} เอง</Button> : null}
        </p>
      ))}
      {results ? (
        <ul className="m-0 grid list-none gap-1 p-0 text-sm" data-testid="fx-read-results">
          {results.map((r) => (
            <li key={r.bank} className={r.ok ? 'text-success-dark' : 'font-semibold text-danger-dark'}>
              {BANK_LABEL[r.bank] ?? r.bank}: {r.ok ? 'อ่านเรทสำเร็จ' : (r.error || 'อ่านเรทไม่สำเร็จ')}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
  const range = (
    <Segmented label="ช่วงเวลา" value={days} onChange={setDays} className={phone ? undefined : 'w-[200px]'}
      items={[30, 90].map((d) => ({ id: d, label: `${d} วัน`, testId: `fx-days-${d}` }))} />
  );
  return (
    <div className={cn('grid', phone ? 'gap-3' : 'gap-4')}>
      {phone ? (
        <>
          {CURRENCIES.map((c) => <RateBlock key={c} currency={c} uob={find('UOB', c)} kbank={find('KBANK', c)} onType={canWrite ? (cur) => setTyping({ bank: 'KBANK', currency: cur }) : null} />)}
          {notices}
          <p className="m-0 text-xs text-text-muted">
            {sources.map((s) => <span key={s} className="block">{s}</span>)}
            {manual ? <span className="block" data-testid="fx-manual-KBANK">{manualNote}</span> : null}
          </p>
          {readButton}
        </>
      ) : (
        <section className={cn(CARD, 'overflow-hidden')}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4">
            <h2 className="m-0 text-lg-plus font-semibold">อัตราแลกเปลี่ยนวันนี้</h2>
            {readButton}
          </div>
          <RateTable find={find} />
          <div className="border-t border-border px-5 py-3 text-xs text-text-muted">
            {sources.length ? sources.map((s) => <span key={s} className="block">{s}</span>) : 'ยังไม่มีอัตรา'}
          </div>
          <div className="mx-5 mb-4 grid gap-2">
            {notices}
            {manual ? (
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-md bg-warning-bg px-3 py-2.5 text-warning-dark">
                <span className="text-sm font-medium" data-testid="fx-manual-KBANK">{manualNote}</span>
                {typeButton}
              </div>
            ) : typeButton}
          </div>
        </section>
      )}

      <section className={cn(CARD, phone ? 'p-4' : 'px-6 py-5')}>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="m-0 text-lg-plus font-semibold">อัตราขาย TT ย้อนหลัง</h2>
          {phone ? null : range}
        </div>
        {phone ? (
          <div className="mb-3 grid gap-2">
            <Segmented label="สกุลเงิน" value={currency} onChange={setCurrency} items={CURRENCIES.map((c) => ({ id: c, label: c, testId: `fx-currency-${c}` }))} />
            {range}
          </div>
        ) : null}
        <Legend series={series} />
        <div className={cn('mt-3 grid gap-6', !phone && 'grid-cols-2')}>
          {(phone ? [currency] : CURRENCIES).map((c) => (
            <div key={c} className="grid content-start gap-1">
              {phone ? null : <b>{c}</b>}
              <RateChart currency={c} series={series.filter((s) => s.currency === c)} />
            </div>
          ))}
        </div>
      </section>
      <p className="m-0 text-xs text-text-muted">เรท KBank ที่กรอกจะแสดงในตารางและกราฟทันที</p>
      {typing ? (
        <Modal title={`กรอกเรท ${BANK_LABEL[typing.bank]} วันนี้`} size="sm" testId="fx-modal" onClose={() => setTyping(null)}>
          <RateForm initialBank={typing.bank} initialCurrency={typing.currency} onSaved={() => setTyping(null)} showToast={showToast} />
        </Modal>
      ) : null}
    </div>
  );
}
