import { useNavigate } from 'react-router-dom';
import { Button } from '../../components/common/Button.jsx';
import { deskFoot, DeskPanel, DeskTag } from '../../components/common/desk.jsx';
import { Panel } from '../../components/common/Layout.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { useIsDesktop, useIsMobile } from '../../hooks/useIsMobile.js';
import { PHONE_BTN, PILL_TONE, PHONE_PAD, PhoneCard, PhoneKv, PhonePill, PhoneSection } from '../../components/common/phone.jsx';
import { cn } from '../../utils/cn.js';
import { formatMoney, formatShortDate } from '../../utils/format.js';

/** Profile summary panel (issue #387 screen 4) — status + totals only, never the full 21-field form. `summary`
 * is computed and passed down from App.jsx/useHrData.js, the same "fetch once at the top, pass as a prop"
 * pattern `profileRequests` already uses on this page — not fetched inside this component. */

// The action the employee can actually take next, per state. Mirrors TaxAllowancePage's own
// EDITABLE_STATUS_KEYS: only these three states accept a new submission — PENDING and both APPROVED variants
// are read-only there, so promising "ยื่นฉบับใหม่" would be a dead link.
const ACTIONABLE_KEYS = new Set(['NONE', 'REJECTED', 'EXPIRED']);

function ctaLabel(statusKey) {
  if (statusKey === 'NONE') return 'ยื่นแบบแจ้ง ล.ย.01';
  if (ACTIONABLE_KEYS.has(statusKey)) return 'ยื่นฉบับใหม่';
  return 'ดูแบบแจ้ง ล.ย.01';
}

const TAG_TONES = { success: 'ok', warning: 'warn', danger: 'bad', info: 'now' };

export function TaxAllowanceSummaryPanel({ summary }) {
  const navigate = useNavigate();
  const isDesktop = useIsDesktop();
  const isMobile = useIsMobile();
  const statusInfo = summary?.statusInfo ?? { label: 'ยังไม่ได้ยื่น', tone: 'neutral', key: 'NONE' };
  const statusKey = statusInfo.key ?? 'NONE';
  const needsAction = ACTIONABLE_KEYS.has(statusKey) && statusKey !== 'NONE';

  const needsActionText = statusKey === 'REJECTED'
    ? `ถูกปฏิเสธ${statusInfo.note ? ` — ${statusInfo.note}` : ''} · ยื่นฉบับใหม่ได้เลย`
    : 'แบบแจ้งหมดอายุแล้ว — ต้องยื่นฉบับใหม่เพื่อให้ยังได้รับสิทธิลดหย่อน';
  const declared = summary?.declaredTotal ? formatMoney(summary.declaredTotal) : '-';
  const evidence = `${summary?.evidenceCount ?? 0} ไฟล์`;
  const expires = summary?.expiresOn ? formatShortDate(summary.expiresOn) : '-';

  if (isDesktop) {
    return (
      <DeskPanel aria-label="ค่าลดหย่อนภาษี">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-5 pt-4">
          <h2 className="m-0 text-lg font-bold leading-[1.45]">ค่าลดหย่อนภาษี (แบบ ล.ย.01)</h2>
          <DeskTag tone={TAG_TONES[statusInfo.tone]}>{statusInfo.label}</DeskTag>
        </div>
        <div className="mt-3 grid grid-cols-3 border-0 border-t border-solid border-border-subtle">
          {[['ค่าลดหย่อนที่ประกาศ', declared], ['หลักฐานที่แนบ', evidence], ['หมดอายุ', expires]].map(([label, value], i) => (
            <div key={label} className={cn('flex min-w-0 flex-col gap-0.5 px-5 py-3.5', i > 0 && 'border-0 border-l border-solid border-border-subtle')}>
              <small className="text-xs text-text-muted">{label}</small>
              <b className={cn('text-xl leading-[1.2] tabular-nums', i === 2 && statusKey === 'EXPIRED' && 'text-danger')}>{value}</b>
            </div>
          ))}
        </div>
        <div className={deskFoot}>
          <span className={cn('flex-1 text-sm', needsAction ? 'font-bold text-danger' : 'text-text-muted')}>
            {needsAction ? needsActionText : null}
            {statusKey === 'NONE' ? 'ยื่นค่าลดหย่อนเพื่อให้หักภาษีเงินเดือนได้ถูกต้อง' : null}
          </span>
          <Button
            type="button"
            variant={ACTIONABLE_KEYS.has(statusKey) ? 'primary' : 'secondary'}
            className="text-sm"
            onClick={() => navigate('/tax-allowance')}
          >
            {ctaLabel(statusKey)}
          </Button>
        </div>
      </DeskPanel>
    );
  }

  if (isMobile) {
    return (
      <PhoneSection title="ค่าลดหย่อนภาษี (แบบ ล.ย.01)" meta={<PhonePill tone={PILL_TONE[statusInfo.tone]}>{statusInfo.label}</PhonePill>}>
        <PhoneCard className={PHONE_PAD}>
          {needsAction ? <p className="m-0 border-0 border-l-2 border-solid border-danger-border pl-3 text-sm font-bold text-danger">{needsActionText}</p> : null}
          <PhoneKv label="ค่าลดหย่อนที่ประกาศ">{declared}</PhoneKv>
          <PhoneKv label="หลักฐานที่แนบ">{evidence}</PhoneKv>
          <PhoneKv label="หมดอายุ">{expires}</PhoneKv>
          <Button type="button" variant="secondary" className={`${PHONE_BTN} text-link`} onClick={() => navigate('/tax-allowance')}>
            {ctaLabel(statusKey)}
          </Button>
        </PhoneCard>
      </PhoneSection>
    );
  }

  return (
    <Panel
      title="ค่าลดหย่อนภาษี (แบบ ล.ย.01)"
      actions={<StatusBadge tone={statusInfo.tone}>{statusInfo.label}</StatusBadge>}
    >
      {/* A single inline line, not a nested card — this panel already sits among three others on /profile, and a
       * boxed alert inside a box is exactly the density this page does not need. */}
      {needsAction ? (
        <p className="m-0 mb-3 border-l-2 border-danger-border pl-3 text-sm font-bold text-danger">
          {needsActionText}
        </p>
      ) : null}

      <div className="grid grid-cols-3 gap-3 mobile:grid-cols-1">
        <div>
          <small className="block text-text-muted">ค่าลดหย่อนที่ประกาศ</small>
          <strong className="text-lg">{declared}</strong>
        </div>
        <div>
          <small className="block text-text-muted">หลักฐานที่แนบ</small>
          <strong className="text-lg">{evidence}</strong>
        </div>
        <div>
          <small className="block text-text-muted">หมดอายุ</small>
          <strong className={`text-lg ${statusKey === 'EXPIRED' ? 'text-danger' : ''}`}>
            {expires}
          </strong>
        </div>
      </div>
      {/* Full-width CTA below 720px: a right-aligned secondary button is a small target on a phone, and this is the
       * panel's only action. */}
      <div className="mt-4 flex justify-end mobile:block">
        <Button
          type="button"
          variant="secondary"
          className="mobile:w-full"
          onClick={() => navigate('/tax-allowance')}
        >
          {ctaLabel(statusKey)}
        </Button>
      </div>
    </Panel>
  );
}
