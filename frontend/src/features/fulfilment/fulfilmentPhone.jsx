import { Link } from 'react-router-dom';
import { PHONE_PAD, PILL_TONE, PhoneCard, PhonePill, PhoneRow, PhoneSection } from '../../components/common/phone.jsx';
import { cn } from '../../utils/cn.js';
import { formatThaiDate } from '../../utils/format.js';
import { irRows, stepPillText, stepTone } from './shipmentRounds.js';

// Phone (≤720px) queue of /fulfilment, board M63: one card per deal, one block per factory IR. A round is still the unit
// that moves (the button advances every IR on it), so an IR block shows its round's step.

const LINK = 'inline-flex min-h-11 min-w-11 items-center text-phone-md font-bold text-link no-underline';

/** Rounds regrouped by deal: [{ key, ticketId, code, title, entries: [{ round, ir }] }], in the order the rounds come. */
export function dealGroups(rounds) {
  const map = new Map();
  rounds.forEach((round) => irRows(round).forEach((ir) => {
    const lot = round.lots.find((l) => l.importRequestId === ir.key);
    const key = lot.ticketId ?? `none:${ir.who}`;
    if (!map.has(key)) map.set(key, { key, ticketId: lot.ticketId, code: lot.ticketCode, title: ir.who, entries: [] });
    map.get(key).entries.push({ round, ir });
  }));
  return [...map.values()];
}

const etaText = (round) => {
  const f = round.facts ?? {};
  if (f.arrivedOn) return `ถึงไทยแล้ว ${formatThaiDate(f.arrivedOn)}`;
  return f.etaOn ? `ETA ${formatThaiDate(f.etaOn)}` : 'ยังไม่ระบุ ETA';
};

function IrBlock({ entry, dealPath, advanceButton, first }) {
  const { round, ir } = entry;
  return (
    <div className={cn(PHONE_PAD, !first && 'border-0 border-t border-solid border-border-subtle')} data-testid="round-card" data-round-id={round.id}>
      <div className="flex justify-between gap-3 text-phone-md">
        <b className="min-w-0 text-text">{round.factoryName || '—'}</b>
        <PhonePill tone={PILL_TONE[stepTone(round.importStep)]}>{stepPillText(round.importStep)}</PhonePill>
      </div>
      <p className="m-0 text-sm text-text-muted"><code className="font-mono">{ir.docNumber}</code> · {etaText(round)}</p>
      <div className="flex items-center gap-2">
        {dealPath ? <Link to={dealPath} className={LINK}>อีเมลสั่งซื้อ</Link> : null}
        <Link to={`/fulfilment/rounds/${round.id}`} className={LINK}>รายละเอียดรอบ</Link>
        {advanceButton(round, 'ml-auto min-h-11 px-3.5')}
      </div>
    </div>
  );
}

/** Deal cards, then (when `showDone`) the deals whose every IR has reached the warehouse. */
export function RoundQueuePhone({ rounds, canOpenDeal, advanceButton, showDone = true }) {
  const groups = dealGroups(rounds);
  const finished = (g) => g.entries.every((e) => e.round.importStep === 'RECEIVED');
  const open = groups.filter((g) => !(showDone && finished(g)));
  const done = showDone ? groups.filter(finished) : [];
  const path = (g) => (g.ticketId != null && canOpenDeal ? `/import/deals/${g.ticketId}` : null);
  return (
    <>
      {open.map((g) => (
        <PhoneSection key={g.key} title={g.title} meta={`ถึงโกดัง ${g.entries.filter((e) => e.round.importStep === 'RECEIVED').length}/${g.entries.length} โรงงาน`}>
          <PhoneCard>
            {g.code ? (
              <div className={cn(PHONE_PAD, 'pb-1.5')}>
                {path(g) ? <Link to={path(g)} className={cn(LINK, 'font-mono text-sm')}>{g.code}</Link> : <code className="font-mono text-sm text-text-muted">{g.code}</code>}
              </div>
            ) : null}
            {g.entries.map((entry, i) => <IrBlock key={`${entry.round.id}-${entry.ir.key}`} entry={entry} dealPath={path(g)} advanceButton={advanceButton} first={i === 0 && !g.code} />)}
          </PhoneCard>
        </PhoneSection>
      ))}
      {done.length > 0 ? (
        <PhoneSection title="รับครบแล้ว · รอฝ่ายขายส่งมอบ" meta={`${done.length} งาน`}>
          <PhoneCard>
            {done.map((g) => (
              <PhoneRow key={g.key} to={path(g) ?? undefined} title={g.title}
                lines={[`${g.code ? `${g.code} · ` : ''}ครบทุกโรงงาน (${g.entries.length}) → ส่งต่อส่งมอบ`]} />
            ))}
          </PhoneCard>
        </PhoneSection>
      ) : null}
    </>
  );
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
