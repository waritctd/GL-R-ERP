import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { WorklistFilters } from '../../components/common/WorklistFilters.jsx';
import { PhoneHeader, PhoneLargeTitle } from '../../components/layout/PhoneShell.jsx';
import { dealStageLabel } from '../../utils/format.js';
import { baht, cardMoneyChip } from '../salesBoard/boardFormat.js';
import { orderTotalLabel } from './orderChain.js';
import { findStage, useStageCatalog } from './stageCatalog.js';

// M01 (phone): chips over one-line cards. The server decides nothing here; every chip is a filter over the
// board rows AllDealsBoard already holds (quiet, overdue and boardColumn are served by SalesBoardRepository).
const needsAction = (d) => Boolean(d.quiet || d.overdue);
const CHIPS = [
  { key: 'todo', label: 'ต้องทำ', match: needsAction },
  { key: 'ship', label: 'รอส่งของ', match: (d) => d.boardColumn === 5 },
  { key: 'quote', label: 'เสนอราคา', match: (d) => d.boardColumn === 3 || d.boardColumn === 4 },
  { key: 'all', label: 'ทั้งหมด', match: () => true },
];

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

export function PhoneDealList({ deals, searchText, onSearch, canCreate, onCreate, closedLinks, subtitleCount }) {
  const { catalog } = useStageCatalog();
  const [choice, setChoice] = useState(null);
  const counts = useMemo(() => Object.fromEntries(CHIPS.map((c) => [c.key, deals.filter(c.match).length])), [deals]);
  // Opens on ต้องทำ when something needs doing, else on everything, so the first screen is never empty.
  const active = choice ?? (counts.todo > 0 ? 'todo' : 'all');
  const shown = deals.filter(CHIPS.find((c) => c.key === active).match);
  const items = CHIPS.map((c) => ({ key: c.key, label: c.label, count: c.key === 'all' ? null : counts[c.key] }));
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
      <PhoneLargeTitle title="งานทั้งหมด" subtitle={`${subtitleCount} งานที่เปิดอยู่ · เรียงตามสิ่งที่ต้องทำก่อน`} />
      <WorklistFilters items={items} activeKey={active} onSelect={setChoice} ariaLabel="กรองงาน" chipClassName="mobile:gap-1 mobile:px-2 mobile:text-sm" />
      <label className="flex min-h-12 items-center gap-2.5 rounded-md border-[1.5px] border-border-input bg-surface px-3.5 text-text-muted">
        <Icon name="search" size={18} aria-hidden="true" />
        <span className="sr-only">ค้นหางาน</span>
        <input
          type="search"
          aria-label="ค้นหางาน"
          placeholder="ค้นหาโครงการ ลูกค้า เลขที่งาน"
          value={searchText}
          onChange={(event) => onSearch(event.target.value)}
          className="min-w-0 flex-1 border-0 bg-transparent py-2 text-lg text-text outline-none placeholder:text-text-muted"
        />
      </label>
      {shown.length === 0 ? (
        <p className="m-0 px-1 py-6 text-center text-md text-text-muted">ไม่มีงานในตัวกรองนี้</p>
      ) : (
        <ul className="m-0 list-none overflow-hidden rounded-md border border-border bg-surface p-0">
          {shown.map((deal) => <DealRow key={deal.ticketId} deal={deal} catalog={catalog} />)}
        </ul>
      )}
      {closedLinks}
    </>
  );
}
