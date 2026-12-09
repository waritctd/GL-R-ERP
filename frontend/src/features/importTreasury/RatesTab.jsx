import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { SafeForm } from '../../components/common/SafeForm.jsx';
import { StatePanel } from '../../components/common/StatePanel.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { Panel } from '../../components/common/Layout.jsx';
import { bangkokTodayIso, formatBangkokTime, formatShortDate, formatThaiDate } from '../../utils/format.js';

export const BANK_LABEL = { KBANK: 'KBank', UOB: 'UOB' };
const BANKS = ['UOB', 'KBANK'];
const CURRENCIES = ['USD', 'EUR'];
const BANK_COLOR = { UOB: '#1d4ed8', KBANK: '#15803d' };

export const formatRate = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const readTime = (iso) => `${formatThaiDate(iso)} ${formatBangkokTime(iso)} น.`;

/** Up/down arrow with colour; nothing when the change is unknown. Up (rate rose, costs more baht per foreign unit) is red, down is green. */
export function ChangeArrow({ change, testId }) {
  if (change === null || change === undefined) return null;
  if (Number(change) === 0) return <span className="text-sm text-text-muted" data-testid={testId}>เท่าเดิม</span>;
  const up = Number(change) > 0;
  return (
    <span className={up ? 'text-sm font-bold text-danger-dark' : 'text-sm font-bold text-success-dark'} data-testid={testId}>
      {up ? '▲' : '▼'} {formatRate(Math.abs(change))}
    </span>
  );
}

const W = 600;
const H = 200;
const PAD = { l: 52, r: 12, t: 12, b: 28 };

/** One currency, one line per bank. Plain SVG: min/max labels on the y axis, short Buddhist-era dates at both ends. */
export function RateChart({ currency, series }) {
  const lines = series.filter((s) => s.points?.length);
  if (lines.length === 0) return <p className="m-0 text-sm text-text-muted" data-testid={`fx-chart-empty-${currency}`}>ยังไม่มีข้อมูลย้อนหลัง</p>;
  const all = lines.flatMap((s) => s.points);
  const times = all.map((p) => Date.parse(`${p.date}T00:00:00Z`));
  const t0 = Math.min(...times);
  const t1 = Math.max(...times);
  let lo = Math.min(...all.map((p) => p.sellingTt));
  let hi = Math.max(...all.map((p) => p.sellingTt));
  if (hi === lo) { lo -= 0.1; hi += 0.1; }
  const x = (date) => (t1 === t0 ? (PAD.l + W - PAD.r) / 2 : PAD.l + ((Date.parse(`${date}T00:00:00Z`) - t0) / (t1 - t0)) * (W - PAD.l - PAD.r));
  const y = (v) => PAD.t + (1 - (v - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const firstDate = new Date(t0).toISOString().slice(0, 10);
  const lastDate = new Date(t1).toISOString().slice(0, 10);
  return (
    <div className="grid max-w-xl gap-1" data-testid={`fx-chart-${currency}`}>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`กราฟอัตราขาย TT ${currency}`}>
        <line x1={PAD.l} x2={W - PAD.r} y1={y(hi)} y2={y(hi)} stroke="currentColor" strokeOpacity="0.12" />
        <line x1={PAD.l} x2={W - PAD.r} y1={y(lo)} y2={y(lo)} stroke="currentColor" strokeOpacity="0.12" />
        <text x={PAD.l - 6} y={y(hi) + 4} textAnchor="end" fontSize="12" fill="currentColor">{formatRate(hi)}</text>
        <text x={PAD.l - 6} y={y(lo) + 4} textAnchor="end" fontSize="12" fill="currentColor">{formatRate(lo)}</text>
        <text x={PAD.l} y={H - 8} textAnchor="start" fontSize="12" fill="currentColor">{formatShortDate(firstDate)}</text>
        {t1 !== t0 ? <text x={W - PAD.r} y={H - 8} textAnchor="end" fontSize="12" fill="currentColor">{formatShortDate(lastDate)}</text> : null}
        {lines.map((s) => (s.points.length === 1
          ? <circle key={s.bank} data-testid={`fx-line-${currency}-${s.bank}`} cx={x(s.points[0].date)} cy={y(s.points[0].sellingTt)} r="4" fill={BANK_COLOR[s.bank]} />
          : <path key={s.bank} data-testid={`fx-line-${currency}-${s.bank}`} fill="none" stroke={BANK_COLOR[s.bank]} strokeWidth="2" strokeLinejoin="round"
            d={s.points.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)} ${y(p.sellingTt).toFixed(1)}`).join('')} />))}
      </svg>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-secondary">
        {lines.map((s) => (
          <span key={s.bank} className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block h-0.5 w-4" style={{ background: BANK_COLOR[s.bank] }} />{BANK_LABEL[s.bank]}
          </span>
        ))}
      </div>
    </div>
  );
}

function RateCard({ rate }) {
  const id = `${rate.bank}-${rate.currency}`;
  return (
    <div className="grid gap-1 rounded-md border border-border bg-surface p-4" data-testid={`fx-today-${id}`}>
      <span className="flex flex-wrap items-baseline justify-between gap-2">
        <b className="text-sm">{BANK_LABEL[rate.bank]} · {rate.currency}</b>
        {rate.source === 'TYPED' ? <StatusBadge tone="neutral">พิมพ์เอง</StatusBadge> : null}
      </span>
      <span className="flex flex-wrap items-baseline gap-x-3">
        <span className="text-2xl font-extrabold tabular-nums" data-testid={`fx-selling-${id}`}>{formatRate(rate.sellingTt)}</span>
        <ChangeArrow change={rate.change} testId={`fx-change-${id}`} />
      </span>
      <span className="text-xs text-text-secondary">ขาย TT · ซื้อ TT {formatRate(rate.buyingTt)}</span>
      <span className="text-xs text-text-muted">{rate.rateDate < bangkokTodayIso() ? 'อัตราล่าสุด ณ' : 'อัตราวันที่'} {formatShortDate(rate.rateDate)} · อ่านเมื่อ {readTime(rate.readAt)}</span>
    </div>
  );
}

function BankBanner({ bank, auto, failure }) {
  if (failure) {
    return <p role="alert" className="m-0 rounded-md bg-warning-bg-soft p-3 text-sm font-bold text-warning-dark" data-testid={`fx-fail-${bank}`}>
      อ่านเรทจาก {BANK_LABEL[bank]} ไม่สำเร็จ เมื่อ {readTime(failure.triedAt)}</p>;
  }
  if (!auto) {
    return <p className="m-0 rounded-md bg-surface-subtle p-3 text-sm text-text-secondary" data-testid={`fx-manual-${bank}`}>
      {BANK_LABEL[bank]} ต้องกรอกเรทเอง (เว็บไซต์ธนาคารไม่ให้ระบบอ่านอัตโนมัติ)</p>;
  }
  return null;
}

function RateForm({ showToast }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ bank: 'KBANK', currency: 'USD', buyingTt: '', sellingTt: '' });
  const [error, setError] = useState('');
  const valid = Number(f.buyingTt) > 0 && Number(f.sellingTt) > 0;
  const save = useMutation({
    mutationFn: () => api.importTreasury.saveFxRate({ ...f, buyingTt: Number(f.buyingTt), sellingTt: Number(f.sellingTt) }),
    onSuccess: () => {
      setError(''); setF((c) => ({ ...c, buyingTt: '', sellingTt: '' }));
      showToast?.('success', 'บันทึกอัตราแลกเปลี่ยนแล้ว');
      qc.invalidateQueries({ queryKey: ['importTreasury'] });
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
  const [days, setDays] = useState(30);
  const [results, setResults] = useState(null);
  const q = useQuery({ queryKey: queryKeys.importTreasuryFxRates(days), queryFn: () => api.importTreasury.fxRates(days), retry: false });
  const readNow = useMutation({
    mutationFn: () => api.importTreasury.readFxRatesNow(),
    onSuccess: (r) => { setResults(r?.results ?? []); qc.invalidateQueries({ queryKey: ['importTreasury'] }); },
    onError: (e) => { setResults(null); showToast?.('error', e?.message || 'อัปเดตไม่สำเร็จ'); },
  });
  if (q.isPending) return <StatePanel kind="loading" title="กำลังโหลดอัตราแลกเปลี่ยน" />;
  if (q.isError) return <StatePanel kind="error" title="โหลดอัตราแลกเปลี่ยนไม่สำเร็จ" description={q.error?.message} />;
  const { today = [], series = [], lastFailure = {}, autoBanks = [] } = q.data;
  return (
    <div className="grid gap-4">
      {BANKS.map((bank) => {
        const rows = today.filter((r) => r.bank === bank);
        return (
          <Panel key={bank} className="grid gap-3 p-4">
            <h2 className="m-0 text-md font-extrabold">{BANK_LABEL[bank]}</h2>
            <BankBanner bank={bank} auto={autoBanks.includes(bank)} failure={lastFailure[bank]} />
            {rows.length ? <div className="grid gap-3 tablet:grid-cols-2">{rows.map((r) => <RateCard key={r.currency} rate={r} />)}</div>
              : <p className="m-0 text-sm text-text-muted" data-testid={`fx-none-${bank}`}>ยังไม่มีอัตรา</p>}
          </Panel>
        );
      })}

      {canWrite ? (
        <Panel className="grid gap-3 p-4" data-testid="fx-write">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="m-0 text-md font-extrabold">อัปเดตเรท</h2>
            <Button type="button" variant="secondary" className="min-h-11" disabled={readNow.isPending} onClick={() => readNow.mutate()} data-testid="fx-read-now">อัปเดตตอนนี้</Button>
          </div>
          {results ? (
            <ul className="m-0 grid list-none gap-1 p-0 text-sm" data-testid="fx-read-results">
              {results.map((r) => (
                <li key={r.bank} className={r.ok ? 'text-success-dark' : 'font-bold text-danger-dark'}>
                  {BANK_LABEL[r.bank] ?? r.bank}: {r.ok ? 'อ่านเรทสำเร็จ' : (r.error || 'อ่านเรทไม่สำเร็จ')}
                </li>
              ))}
            </ul>
          ) : null}
          <h3 className="m-0 text-sm font-extrabold">พิมพ์เรทวันนี้เอง</h3>
          <RateForm showToast={showToast} />
        </Panel>
      ) : null}

      <Panel className="grid gap-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="m-0 text-md font-extrabold">อัตราขาย TT ย้อนหลัง</h2>
          <div className="flex gap-2" role="group" aria-label="ช่วงเวลา">
            {[30, 90].map((d) => (
              <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)} data-testid={`fx-days-${d}`}
                className={`inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-bold ${days === d ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-surface text-text'}`}>
                {d} วัน
              </button>
            ))}
          </div>
        </div>
        {CURRENCIES.map((c) => (
          <div key={c} className="grid gap-1">
            <b className="text-sm">{c}</b>
            <RateChart currency={c} series={series.filter((s) => s.currency === c)} />
          </div>
        ))}
      </Panel>
    </div>
  );
}
