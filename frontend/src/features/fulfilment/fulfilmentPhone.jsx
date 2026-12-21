import { Link } from 'react-router-dom';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { PHONE_BTN, PHONE_PAD, PILL_TONE, PhoneCard, PhonePill, PhoneRow, PhoneSection } from '../../components/common/phone.jsx';
import { importStepMeta } from '../importProgress/importSteps.js';
import { cn } from '../../utils/cn.js';
import { bangkokTodayIso, formatThaiDate } from '../../utils/format.js';
import { DownloadIrButton } from './DownloadIrButton.jsx';
import { EditIrCodeButtons } from './EditIrCodeButtons.jsx';
import { IrNo } from './IrNo.jsx';
import { formatQty, irRows, lotWho, roundName, roundSummaryLine, roundTypedName, singaporeArrivalFlag, stepPillText, stepTone } from './shipmentRounds.js';

// Phone (≤720px) queue of /fulfilment, board N01: the IRs waiting for a round, then one card per shipment round with its
// lots inline. A round is the unit that moves: the button advances every IR on it.

const LINK = 'inline-flex min-h-11 min-w-11 items-center text-phone-md font-bold text-link no-underline';

const etaText = (round) => {
  const f = round.facts ?? {};
  if (f.arrivedOn) return `ถึงไทยแล้ว ${formatThaiDate(f.arrivedOn)}`;
  return f.etaOn ? `คาดว่าถึง ${formatThaiDate(f.etaOn)}` : '';
};

/** "รอจัดรอบนำเข้า":every ISSUED IR with quantity on no round, and the button that plans one. */
export function WaitingPhone({ waiting, canOpenDeal, canDownloadIr, canEditCode = false, showToast, onPlan }) {
  return (
    <PhoneSection title="รอจัดรอบนำเข้า" meta={`${waiting.length} ใบขอซื้อ · ${new Set(waiting.map((w) => w.factoryName)).size} โรงงาน`}>
      <PhoneCard data-testid="waiting-section">
        {waiting.map((w) => (
          <div key={w.importRequestId} className={cn(ROW, 'items-start justify-between')} data-testid="waiting-card">
            <span className="flex min-w-0 flex-col gap-0.5">
              <b className="text-lg">{w.factoryName}</b>
              <small className="text-sm text-text-muted">
                {w.ticketId == null ? <code>{w.docNumber}</code> : <IrNo row={w} open={canOpenDeal} />}
                {' · '}{lotWho(w)} · เหลือ {w.lines.map((l) => `${formatQty(l.remainingQty)} ${l.unit ?? ''}`.trim()).join(', ')}
              </small>
              {w.ticketId == null ? <DownloadIrButton hidden={!canDownloadIr} importRequestId={w.importRequestId} docNumber={w.docNumber} factoryName={w.factoryName} showToast={showToast} /> : null}
              {w.ticketId == null ? <EditIrCodeButtons hidden={!canEditCode} lines={w.lines} docNumber={w.docNumber} showToast={showToast} /> : null}
            </span>
            <PhonePill tone="warn">รอจัดรอบนำเข้า</PhonePill>
          </div>
        ))}
        {onPlan ? (
          <div className="border-0 border-t border-solid border-border-subtle p-3">
            <Button type="button" variant="primary" className={PHONE_BTN} onClick={onPlan} data-testid="plan-round"><Icon name="plus" size={18} />จัดรอบนำเข้า</Button>
          </div>
        ) : null}
      </PhoneCard>
    </PhoneSection>
  );
}

const ROW = 'flex min-h-14 gap-3 border-0 border-t border-solid border-border-subtle px-4 py-2.5 first:border-t-0';

/** One card per round: factory and round name over its step, the dates, a row per IR (lot and quantity), then the actions. */
export function RoundQueuePhone({ rounds, canOpenDeal, advanceButton }) {
  return rounds.map((r) => {
    const rows = irRows(r);
    const flag = singaporeArrivalFlag(r, bangkokTodayIso());
    const line = [roundSummaryLine(r), roundSummaryLine(r).includes('ถึง') ? '' : etaText(r)].filter(Boolean).join(' · ');
    return (
      <PhoneSection key={r.id} title={[r.factoryName || '—', roundName(r)].filter(Boolean).join(' · ')} meta={[roundTypedName(r), `${rows.length} ใบขอซื้อ`].filter(Boolean).join(' · ')}>
        <PhoneCard data-testid="round-card" data-round-id={r.id}>
          <div className={PHONE_PAD}>
            <div className="flex items-start justify-between gap-3">
              <b className="min-w-0 flex-1 text-lg">{importStepMeta(r.importStep)?.label ?? stepPillText(r.importStep)}</b>
              <PhonePill tone={PILL_TONE[stepTone(r.importStep)]}>{stepPillText(r.importStep)}</PhonePill>
            </div>
            <p className="m-0 text-sm text-text-muted">{line || 'ยังไม่ระบุกำหนด'}</p>
          </div>
          {rows.map((row) => {
            const to = row.ticketId != null && canOpenDeal ? `/import/deals/${row.ticketId}` : null;
            const body = (
              <>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <b className="text-lg">{row.who}</b>
                  <small className="text-sm text-text-muted"><code className="font-mono">{row.docNumber}</code> · {row.lotText}{flag ? ` · ${flag}` : ''}</small>
                </span>
                <b className="max-w-[45%] flex-none text-right text-phone-md tabular-nums">{row.qtyText}</b>
              </>
            );
            return to
              ? <Link key={row.key} to={to} className={cn(ROW, 'items-center text-text no-underline')}>{body}</Link>
              : <div key={row.key} className={cn(ROW, 'items-center')}>{body}</div>;
          })}
          <div className={cn(ROW, 'items-center justify-between')}>
            <Link to={`/fulfilment/rounds/${r.id}`} className={LINK}>รายละเอียดรอบนำเข้า</Link>
            {advanceButton(r, 'min-h-11 px-3.5')}
          </div>
        </PhoneCard>
      </PhoneSection>
    );
  });
}

/** Legacy deals (no IR rows yet): one row each, opened on the deal page. */
export function LegacyDealsPhone({ deals }) {
  return (
    <PhoneSection title="งานอื่นที่ยังไม่ติดตามรายโรงงาน">
      <PhoneCard data-testid="fulfilment-legacy">
        {deals.map((deal) => (
          <PhoneRow key={deal.id} to={`/import/deals/${deal.id}`} data-testid="fulfilment-legacy-deal"
            title={deal.customerName || deal.title || deal.code} lines={[`เปิดงาน ${deal.code}${deal.overdue ? ' · เกินกำหนด' : ''}`]} />
        ))}
      </PhoneCard>
      <p className="m-0 px-1 text-sm text-text-muted">เปิดที่หน้ารายละเอียดงานเพื่อดำเนินการ</p>
    </PhoneSection>
  );
}
