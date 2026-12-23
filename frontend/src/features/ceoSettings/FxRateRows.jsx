import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { PhoneChips } from '../../components/common/phone.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { formatThaiDate } from '../../utils/format.js';

// Mirrors FxResolver.MAX_RATE_AGE_DAYS.
const FX_RATE_MAX_AGE_DAYS = 7;
const MARGIN_MAX_PCT = 20; // mirrors UpdateFxMarginRequest
const RATE_ERROR = 'กรุณากรอกอัตราแลกเปลี่ยนที่ถูกต้อง';

// Mirrors FxResolver.resolve(): refused only when STRICTLY more than FX_RATE_MAX_AGE_DAYS old, so this stays `>`. Both
// dates are UTC midnight because the backend compares against its own LocalDate.now(), and the server runs in UTC.
// Advisory only: the backend's check is the one that counts.
function isFxRateStale(effectiveDate) {
  if (!effectiveDate) return false;
  const effectiveMs = Date.parse(`${effectiveDate}T00:00:00Z`);
  if (Number.isNaN(effectiveMs)) return false;
  const todayIso = new Date().toISOString().slice(0, 10);
  const ageDays = Math.round((Date.parse(`${todayIso}T00:00:00Z`) - effectiveMs) / 86400000);
  return ageDays > FX_RATE_MAX_AGE_DAYS;
}

function rateText(value) {
  return Number(value).toLocaleString('th-TH', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
}

/** Preview of FxRateDto.forCosting(): a BOT rate plus the margin; a hand-typed rate is used as typed. */
function costingRate(fx, marginPct) {
  return fx.source === 'BOT' ? Number(fx.rateToThb) * (1 + Number(marginPct || 0) / 100) : Number(fx.rateToThb);
}

function marginError(value) {
  const text = String(value).trim();
  if (text === '' || !Number.isFinite(Number(text)) || Number(text) < 0 || Number(text) > MARGIN_MAX_PCT) {
    return `ใส่ได้ 0 ถึง ${MARGIN_MAX_PCT}%`;
  }
  return /^\d*\.?\d{0,2}$/.test(text) ? null : 'ใส่ทศนิยมได้ไม่เกิน 2 ตำแหน่ง';
}

function SourceBadge({ fx }) {
  return fx.source === 'BOT'
    ? <span className="rounded-[10px] bg-info-bg px-2 py-0.5 text-2xs font-semibold text-info">ธปท. อัตโนมัติ</span>
    : <span className="rounded-[10px] bg-surface-subtle px-2 py-0.5 text-2xs text-text-muted">กรอกเอง</span>;
}

function StaleBadge({ fx }) {
  // THB needs no rate row (FxResolver short-circuits it to 1), so only a non-THB row can be refused for its age.
  if (fx.currency === 'THB' || !isFxRateStale(fx.effectiveDate)) return null;
  return (
    <span
      className="inline-flex items-center gap-1 whitespace-nowrap rounded-[10px] bg-warning-bg px-2 py-0.5 text-2xs font-semibold text-warning-dark"
      title={`อัตรานี้มีผลมาแล้วเกิน ${FX_RATE_MAX_AGE_DAYS} วัน — ระบบจะปฏิเสธการคำนวณต้นทุนด้วยอัตรานี้จนกว่าจะปรับปรุงวันที่มีผล`}
      data-testid={`fx-rate-stale-${fx.currency}`}
    >
      <Icon name="triangleAlert" size={12} />
      เก่าเกิน {FX_RATE_MAX_AGE_DAYS} วัน — จะบล็อกการคำนวณต้นทุน
    </span>
  );
}

function MarginText({ fx }) {
  const margin = Number(fx.marginPct || 0);
  if (margin === 0) return <span className="text-text-muted">ไม่เผื่อ</span>;
  if (fx.source !== 'BOT') {
    return <span className="text-text-muted">พักไว้<small className="block text-2xs">ตั้งไว้ {margin}%</small></span>;
  }
  return <strong>+{margin}%</strong>;
}

/** The rate list of ตั้งค่าการคำนวณราคา: a table on desktop, rows with one แก้ไข on a phone. One row edits at a time. */
export function FxRateRows({ fxRates, showToast }) {
  const isMobile = useIsMobile();
  const queryClient = useQueryClient();
  const [edit, setEdit] = useState(null); // { currency, mode: 'margin' | 'rate', value, rateError }

  // The field opens in the row that was tapped, so typing can start at once.
  const inputRef = useRef(null);
  useEffect(() => { inputRef.current?.focus(); }, [edit?.currency, edit?.mode]);

  const save = useMutation({
    mutationFn: ({ currency, mode, value }) => (mode === 'margin'
      ? api.fxRates.updateMargin(currency, { marginPct: Number(value) })
      : api.fxRates.upsert(currency, { rateToThb: Number(value) })),
    onSuccess: (_data, { currency, mode }) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.fxRates() });
      // Another row may be open by now: close only the one that was saved.
      setEdit((e) => (e?.currency === currency && e.mode === mode ? null : e));
      showToast('success', mode === 'margin' ? `ตั้งส่วนเผื่อ ${currency} แล้ว` : `อัปเดตอัตรา ${currency} แล้ว`);
    },
    onError: (e) => showToast('error', e.message || 'บันทึกไม่สำเร็จ'),
  });

  const open = (fx, mode) => setEdit({
    currency: fx.currency, mode, value: String(mode === 'margin' ? Number(fx.marginPct || 0) : fx.rateToThb), rateError: null,
  });
  const editOf = (fx, mode) => (edit?.currency === fx.currency && (!mode || edit.mode === mode) ? edit : null);
  const errorOf = (current) => (current.mode === 'margin' ? marginError(current.value) : current.rateError);

  function submit() {
    if (edit.mode === 'rate' && !(Number(edit.value) > 0)) {
      setEdit({ ...edit, rateError: RATE_ERROR });
      return;
    }
    if (errorOf(edit)) return;
    save.mutate(edit);
  }

  function input(fx, current, className) {
    const error = errorOf(current);
    const id = `fx-${current.mode}-${fx.currency}`;
    return (
      <>
        <input
          id={id}
          type="text"
          inputMode="decimal"
          ref={inputRef}
          aria-label={`${current.mode === 'margin' ? 'ส่วนเผื่อ (%)' : 'อัตรา (บาท)'} ${fx.currency}`}
          value={current.value}
          onChange={(e) => setEdit({ ...current, value: e.target.value, rateError: null })}
          onKeyDown={(e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') setEdit(null); }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className={`rounded-md border border-solid px-2 ${error ? 'border-danger' : 'border-border-input'} ${className}`}
        />
        {current.mode === 'margin' && !isMobile ? ' %' : null}
        {error ? <p id={`${id}-error`} role="alert" className="m-0 mt-1 text-2xs font-semibold text-danger">{error}</p> : null}
      </>
    );
  }

  const saveDisabled = (current) => save.isPending || (current.mode === 'margin' && Boolean(errorOf(current)));
  const previewText = (fx, current) => {
    if (current?.mode === 'margin') return errorOf(current) ? '–' : rateText(costingRate(fx, current.value));
    if (current?.mode === 'rate') return Number(current.value) > 0 ? rateText(current.value) : '–';
    return rateText(costingRate(fx, fx.marginPct));
  };

  if (isMobile) {
    return (
      <ul className="m-0 list-none p-0">
        {fxRates.map((fx) => {
          const current = editOf(fx);
          const margin = Number(fx.marginPct || 0);
          const isBot = fx.source === 'BOT';
          return (
            <li key={fx.currency} className="border-0 border-b border-solid border-border-subtle px-4 py-2.5 last:border-b-0">
              <div className="flex items-start gap-3">
                <div className="grid min-w-0 flex-1 justify-items-start gap-0.5 text-sm">
                  <strong>{fx.currency}</strong>
                  {fx.currency === 'THB' ? null : (
                    <>
                      <span className="text-text-muted">
                        {isBot
                          ? `ธปท. ${rateText(fx.rateToThb)} ${margin > 0 ? `+ เผื่อ ${margin}%` : '· ไม่เผื่อ'}`
                          : margin > 0 ? `ไม่บวกส่วนเผื่อ (ตั้งไว้ ${margin}%)` : 'ไม่บวกส่วนเผื่อ'}
                      </span>
                      <span className="text-text-muted">วันที่มีผล {formatThaiDate(fx.effectiveDate)}</span>
                      <SourceBadge fx={fx} />
                      <StaleBadge fx={fx} />
                    </>
                  )}
                </div>
                <strong>{rateText(costingRate(fx, fx.marginPct))}</strong>
                {fx.currency !== 'THB' && !current ? (
                  <Button type="button" variant="secondary" aria-label={`แก้ไข ${fx.currency}`} onClick={() => open(fx, 'margin')}>แก้ไข</Button>
                ) : null}
              </div>
              {current ? (
                <div className="mt-3 grid gap-3">
                  <PhoneChips
                    label="วิธีตั้งเรต"
                    value={current.mode}
                    onChange={(mode) => open(fx, mode)}
                    items={[{ id: 'margin', label: 'ส่วนเผื่อ (%)' }, { id: 'rate', label: 'กรอกเรตเอง' }]}
                  />
                  <div>{input(fx, current, 'min-h-11 w-full text-base')}</div>
                  <div className="flex justify-between text-sm">
                    <span className="text-text-muted">เรตที่ใช้คิดต้นทุน</span>
                    <strong data-testid={`fx-costing-rate-${fx.currency}`}>{previewText(fx, current)}</strong>
                  </div>
                  <div className="flex gap-2">
                    <Button type="button" className="flex-1" disabled={saveDisabled(current)} onClick={submit}>{save.isPending ? 'กำลังบันทึก…' : 'บันทึก'}</Button>
                    <Button type="button" variant="secondary" className="flex-1" onClick={() => setEdit(null)}>ยกเลิก</Button>
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="bg-surface-muted text-left text-icon-muted">
            {['สกุลเงิน', 'เรตตั้งต้น (บาท)', 'ส่วนเผื่อ', 'เรตที่ใช้คิดต้นทุน', 'วันที่มีผล', 'แหล่งข้อมูล', ''].map((h, i) => (
              <th key={h || 'actions'} className={`border-b border-border px-4 py-2 font-semibold whitespace-nowrap ${i === 1 || i === 3 ? 'text-right' : ''}`}>
                {h || <span className="sr-only">แก้ไข</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {fxRates.map((fx) => {
            const current = editOf(fx);
            const isThb = fx.currency === 'THB';
            const stale = !isThb && isFxRateStale(fx.effectiveDate);
            return (
              <tr key={fx.currency} className={`border-b border-surface-subtle${stale ? ' bg-warning-bg-soft' : ''}`}>
                <td className="px-4 py-2 font-bold">{fx.currency}</td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {editOf(fx, 'rate') ? input(fx, current, 'min-h-9 w-[110px] text-right text-sm') : rateText(fx.rateToThb)}
                </td>
                <td className="px-4 py-2">
                  {isThb ? null : editOf(fx, 'margin') ? (
                    <>
                      {input(fx, current, 'min-h-9 w-[84px] text-sm')}
                      {errorOf(current) ? null : <small className="block text-2xs text-text-muted">เดิม {Number(fx.marginPct || 0)}%</small>}
                    </>
                  ) : <MarginText fx={fx} />}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  <strong data-testid={`fx-costing-rate-${fx.currency}`}>{previewText(fx, current)}</strong>
                </td>
                <td className="px-4 py-2 text-xs text-text-muted">
                  {isThb ? null : (
                    <div className="flex flex-col items-start gap-1">
                      <span>{formatThaiDate(fx.effectiveDate)}</span>
                      <StaleBadge fx={fx} />
                    </div>
                  )}
                </td>
                <td className="px-4 py-2">{isThb ? null : <SourceBadge fx={fx} />}</td>
                <td className="px-4 py-2">
                  <div className="flex justify-end gap-1.5">
                    {current ? (
                      <>
                        <Button type="button" size="sm" disabled={saveDisabled(current)} onClick={submit}>{save.isPending ? 'กำลังบันทึก…' : 'บันทึก'}</Button>
                        <Button type="button" size="sm" variant="secondary" onClick={() => setEdit(null)}>ยกเลิก</Button>
                      </>
                    ) : isThb ? null : (
                      <>
                        <Button type="button" size="sm" variant="secondary" onClick={() => open(fx, 'margin')}>ตั้งส่วนเผื่อ</Button>
                        <Button type="button" size="sm" variant="secondary" onClick={() => open(fx, 'rate')}>แก้ไขเอง</Button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
