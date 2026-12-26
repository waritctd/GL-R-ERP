import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { QuarterStepper } from '../../components/common/QuarterStepper.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { WorklistFilters } from '../../components/common/WorklistFilters.jsx';
import { PhoneHeader, PhoneLargeTitle } from '../../components/layout/PhoneShell.jsx';
import { dealStageLabel } from '../../utils/format.js';
import { baht, cardMoneyChip } from '../salesBoard/boardFormat.js';
import { orderTotalLabel } from './orderChain.js';
import { findStage, useStageCatalog } from './stageCatalog.js';

// M01 (phone): the quarter, two chips and one-line cards (spec 0036). The server decides nothing here; both chips are
// a filter over the board rows AllDealsBoard already holds (quiet and overdue are served by SalesBoardRepository).
const needsAction = (d) => Boolean(d.quiet || d.overdue);
const CHIPS = [
  { key: 'todo', label: 'ต้องทำ', match: needsAction },
  { key: 'all', label: 'ทั้งหมด', match: () => true },
];
/** About a screen and a half of rows, then "ดูอีก". */
const PAGE = 20;

function statusPill(deal) {
  const chip = cardMoneyChip(deal);
  if (chip?.tone === 'danger') return { tone: 'danger', text: chip.text };
  if (deal.quiet) return { tone: 'warning', text: `เงียบ ${deal.daysQuiet} วัน` };
  return chip ? { tone: chip.tone, text: chip.text } : null;
}

function DealRow({ deal, catalog }) {
  const stage = dealStageLabel(deal.salesStage);
  const meta = findStage(catalog, deal.salesStage);
  const pill = statusPill(deal);
  const total = orderTotalLabel(deal);
  return (
    <li className="border-t border-border-subtle first:border-t-0">
      <Link
        to={`/tickets/${deal.ticketId}`}
        data-testid={`phone-deal-${deal.ticketId}`}
        className="flex min-h-14 items-center gap-3 px-4 py-2.5 text-text no-underline"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <b className="text-lg font-bold">{deal.title || deal.projectName || deal.customerName}</b>
          <small className="text-sm text-text-muted">
            <code className="font-mono">{deal.orderCodes?.[0]}</code>
            {deal.orderCount > 1 ? ` · ${deal.orderCount} ออเดอร์` : ''}
          </small>
          <span className="mt-1 flex flex-wrap gap-1.5">
            <StatusBadge tone="info">{meta ? `${meta.no}. ` : ''}{stage.label}</StatusBadge>
            {pill ? <StatusBadge tone={pill.tone}>{pill.text}</StatusBadge> : null}
          </span>
        </span>
        <span className="text-right text-phone-md font-bold tabular-nums whitespace-nowrap">
          {baht(deal.value)}
          {total ? <small className="block text-sm font-normal text-text-muted">{total}</small> : null}
        </span>
        <Icon name="chevronRight" size={18} className="flex-none text-text-muted" aria-hidden="true" />
      </Link>
    </li>
  );
}

export function PhoneDealList({
  deals, searchText, onSearch, canCreate, onCreate, closedLinks, quarter, onQuarter, olderCount = 0, olderHref,
  foundElsewhere = null,
}) {
  const { catalog } = useStageCatalog();
  const [choice, setChoice] = useState(null);
  const [limit, setLimit] = useState(PAGE);
  const counts = useMemo(() => Object.fromEntries(CHIPS.map((c) => [c.key, deals.filter(c.match).length])), [deals]);
  // Opens on ต้องทำ when something needs doing, else on everything, so the first screen is never empty.
  const active = choice ?? (counts.todo > 0 ? 'todo' : 'all');
  const matched = deals.filter(CHIPS.find((c) => c.key === active).match);
  const shown = matched.slice(0, limit);
  const items = CHIPS.map((c) => ({ key: c.key, label: c.label, count: counts[c.key] }));
  return (
    <>
      <PhoneHeader
        title="งาน"
        action={canCreate ? (
          <Button type="button" variant="icon" aria-label="สร้างงานใหม่" onClick={onCreate}>
            <Icon name="plus" size={22} />
          </Button>
        ) : null}
      />
      <PhoneLargeTitle title="งานทั้งหมด" subtitle={`${deals.length} งาน · งานที่ยังไม่จบแสดงเสมอ`} />
      <QuarterStepper value={quarter} onChange={onQuarter} />
      <label className="flex min-h-12 items-center gap-2.5 rounded-md border-[1.5px] border-border-input bg-surface px-3.5 text-text-muted">
        <Icon name="search" size={18} aria-hidden="true" />
        <span className="sr-only">ค้นหางาน</span>
        <input
          type="search"
          aria-label="ค้นหางาน"
          placeholder="ค้นทุกช่วงเวลา"
          value={searchText}
          onChange={(event) => onSearch(event.target.value)}
          className="min-w-0 flex-1 border-0 bg-transparent py-2 text-lg text-text outline-none placeholder:text-text-muted"
        />
      </label>
      <WorklistFilters items={items} activeKey={active} onSelect={(key) => { setChoice(key); setLimit(PAGE); }} ariaLabel="กรองงาน" chipClassName="mobile:gap-1 mobile:px-2 mobile:text-sm" />
      {shown.length === 0 ? (
        <p className="m-0 px-1 py-6 text-center text-md text-text-muted">
          {searchText.trim() ? 'ไม่พบงานในไตรมาสนี้ที่ตรงกับคำค้นหา' : 'ไม่มีงานในตัวกรองนี้'}
        </p>
      ) : (
        <ul className="m-0 list-none overflow-hidden rounded-md border border-border bg-surface p-0">
          {shown.map((deal) => <DealRow key={deal.ticketId} deal={deal} catalog={catalog} />)}
        </ul>
      )}
      {matched.length > shown.length ? (
        <Button type="button" variant="secondary" className="min-h-11" onClick={() => setLimit((n) => n + PAGE)}>
          {`ดูอีก ${Math.min(PAGE, matched.length - shown.length)} งาน`}
        </Button>
      ) : null}
      {foundElsewhere}
      {olderCount > 0 ? (
        <Link
          to={olderHref}
          data-testid="phone-older-deals"
          className="flex min-h-14 items-center gap-3 rounded-md border border-border bg-surface px-4 py-2.5 text-text no-underline"
        >
          <span className="flex min-w-0 flex-1 flex-col">
            <b className="text-lg font-bold tabular-nums">{`งานเก่า ${olderCount} งาน`}</b>
            <small className="text-sm text-text-muted">จบก่อนไตรมาสนี้ · ค้นหาเจอได้เสมอ</small>
          </span>
          <Icon name="chevronRight" size={18} className="flex-none text-text-muted" aria-hidden="true" />
        </Link>
      ) : null}
      {closedLinks}
    </>
  );
}
