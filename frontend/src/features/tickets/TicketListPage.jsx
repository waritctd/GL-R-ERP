import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, ROLE_PERMISSIONS } from '../../api/index.js';
import { listAllTickets } from '../../api/listAllTickets.js';
import { queryKeys } from '../../api/queryKeys.js';
import { isOversightReader, isSalesSupport } from '../../app/permissions.js';
import { Button } from '../../components/common/Button.jsx';
import { DataTable } from '../../components/common/DataTable.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { FilterBar } from '../../components/common/Layout.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { QuarterStepper } from '../../components/common/QuarterStepper.jsx';
import { WorklistFilters } from '../../components/common/WorklistFilters.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { SalesTabs } from '../sales/SalesTabs.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import {
  dealLifecycleLabel,
  dealLostReasonLabel,
  dealStageLabel,
  formatMoney,
  formatThaiDate,
  fulfilmentStatusLabel,
  overdueBadgeLabel,
  bangkokTodayIso,
} from '../../utils/format.js';
import {
  bangkokDateOf, dealAmountLabel, isNoMovement, lastMovementIso, rangeFromParams, setRangeEdge, shiftRange, sumAmount, WEEK_KEYS, weekPredicates,
} from './movementRange.js';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import { StageProgressBar } from './DealStageStepper.jsx';
import { dealHref } from '../finance/dealHref.js';
import { orderTotalLabel } from './orderChain.js';
import { dealInScope } from './salesViewScope.js';
import {
  EMPTY_STAGE_CATALOG, findStage, routePositionForChannel, stageIndexIn, useStageCatalog,
} from './stageCatalog.js';
import { routeName } from './stageMeta.js';
import { TicketCreateModal } from './TicketCreateModal.jsx';
import {
  currentQuarter, finishedAgainst, groupByFinishedQuarter, quarterLabel, quarterMonths,
} from '../../utils/quarter.js';
import { quarterFromParams } from './allDealsView.js';

// Same selector Modal.jsx traps on — kept identical so the two overlay surfaces agree on what "focusable"
// means.
const FOCUSABLE = 'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])';

// Role-scoped views, Phase A: roles whose list page distinguishes "my worklist" from "every deal I may read" —
// everyone else (sales already only ever receives its own deals from the API; ceo/sales_manager are oversight
// and want the full list) has no such distinction, so no toggle is shown.
const WORKLIST_ROLES = new Set(['import', 'account']);

function scopeCopy(role, inboxOnly) {
  if (role === 'import') {
    return {
      eyebrow: 'ขอบเขตฝ่ายนำเข้า',
      title: inboxOnly ? 'ต้องดำเนินการ' : 'ทั้งหมด',
      description: inboxOnly
        ? 'งานที่อยู่ในช่วงขอราคา จัดซื้อ หรือนำเข้า'
        : 'ทุกงานที่ฝ่ายนำเข้าอ่านได้',
    };
  }
  if (role === 'account') {
    return {
      eyebrow: 'ขอบเขตฝ่ายบัญชี',
      title: inboxOnly ? 'ต้องดำเนินการ' : 'ทั้งหมด',
      description: inboxOnly
        ? 'งานที่รอรับเงินหรือติดตามชำระ'
        : 'ทุกงานที่ฝ่ายบัญชีอ่านได้',
    };
  }
  if (role === 'sales') {
    return {
      eyebrow: 'ขอบเขตฝ่ายขาย',
      title: 'งานของฉัน',
      description: 'งานที่อยู่ในความรับผิดชอบของคุณ',
    };
  }
  if (role === 'sales_manager') {
    return {
      eyebrow: 'ขอบเขตผู้จัดการฝ่ายขาย',
      title: 'ภาพรวมทีมขาย',
      description: 'มุมมองกำกับดูแลของทีมขาย',
    };
  }
  if (role === 'ceo') {
    return {
      eyebrow: 'ขอบเขตผู้บริหาร',
      title: 'ทุกงานที่มองเห็นได้',
      description: 'มุมมองติดตามท่อขายและสถานะงาน',
    };
  }
  return {
    eyebrow: 'ขอบเขต',
    title: 'รายการที่มองเห็นได้',
    description: 'ตามสิทธิ์ของบทบาทปัจจุบัน',
  };
}

// One-line reason a deal is sitting in `role`'s worklist right now (per-card emphasis, e.g.
// account: the pending money action, import: lead with the pricing queue). Presentation only, like
// dealInScope in salesViewScope.js, but specific to this page's cards.
function worklistReason(role, deal, catalog = EMPTY_STAGE_CATALOG) {
  if (role === 'account') {
    if (deal.paymentStatus === 'DEPOSIT_NOTICE_ISSUED') return 'รอยืนยันรับมัดจำ';
    if (deal.paymentStatus === 'AWAITING_FINAL_PAYMENT') return 'รอชำระส่วนที่เหลือ';
    if (deal.overdue) return 'เกินกำหนดชำระ';
    return null;
  }
  if (role === 'import') {
    const meta = findStage(catalog, deal.salesStage);
    if (meta?.phase === 2 || meta?.phase === 3) return 'รอคำขอราคา';
    if (deal.salesStage === 'PROCUREMENT') return 'ดำเนินการนำเข้า (IR / จัดส่ง)';
    if (['DELIVERY_SCHEDULING', 'DELIVERED'].includes(deal.salesStage)) return 'ส่งมอบ / จองสต็อก';
    return null;
  }
  return null;
}

// Thai phase names. The phase ID LIST is the backend catalog's (see stageCatalog.js); only the wording is
// ours. Kept in step with DealStageStepper's own PHASE_NAME by the design system, not by a shared constant —
// these are two different renderings of the same five words.
const PHASE_NAME = { 1: 'การเข้าถึงโครงการ', 2: 'งานสเปค', 3: 'ประมูลและเจรจา', 4: 'คำสั่งซื้อและนำเข้า', 5: 'ส่งมอบและปิดงาน' };
const phaseName = (id) => PHASE_NAME[id] ?? `เฟส ${id}`;

// Per-phase dot accents. Static class map — Tailwind's scanner needs the full class names in source, so no
// `bg-phase-${id}` interpolation.
const PHASE_STYLES = {
  1: { dot: 'bg-phase-1' },
  2: { dot: 'bg-phase-2' },
  3: { dot: 'bg-phase-3' },
  4: { dot: 'bg-phase-4' },
  5: { dot: 'bg-phase-5' },
};

const WEEK_KEYS_SET = new Set(WEEK_KEYS);
const LIFECYCLE_FILTERS = [
  { value: '', label: 'ทั้งหมด', tone: 'neutral' },
  { value: 'ON_HOLD', label: dealLifecycleLabel('ON_HOLD').label, tone: dealLifecycleLabel('ON_HOLD').tone },
  { value: 'DORMANT', label: dealLifecycleLabel('DORMANT').label, tone: dealLifecycleLabel('DORMANT').tone },
  { value: 'CLOSED_LOST', label: dealLifecycleLabel('CLOSED_LOST').label, tone: dealLifecycleLabel('CLOSED_LOST').tone },
  { value: 'CANCELLED', label: dealLifecycleLabel('CANCELLED').label, tone: dealLifecycleLabel('CANCELLED').tone },
  { value: 'COMPLETED', label: dealLifecycleLabel('COMPLETED').label, tone: dealLifecycleLabel('COMPLETED').tone },
];
// Statuses meaning "goods are in and delivery hasn't started". Not imported from importActions.js either way —
// that list is module-private there, and this is a narrower, page-local grouping for the list filter, not the
// fulfilment-chain decision itself.
const AWAITING_DELIVERY_STATUSES = ['GOODS_RECEIVED', 'FROM_STOCK'];
const FLAG_FILTERS = [
  { value: 'overdue', label: overdueBadgeLabel(true).label, tone: overdueBadgeLabel(true).tone },
  {
    value: 'awaiting_delivery',
    // 'รอส่งมอบ' is a literal label, not fulfilmentStatusLabel(...).label — that helper labels ONE status
    // ('สินค้าถึงโกดังแล้ว' / 'สินค้าจากสต็อก'), but this filter groups TWO statuses under one "awaiting delivery"
    // flag, so no single call to it produces the right words.
    label: 'รอส่งมอบ',
    tone: fulfilmentStatusLabel('GOODS_RECEIVED').tone,
  },
  { value: 'partial_delivery', label: fulfilmentStatusLabel('PARTIALLY_DELIVERED').label, tone: fulfilmentStatusLabel('PARTIALLY_DELIVERED').tone },
];

function daysSince(iso) {
  if (!iso) return null;
  const diff = Date.now() - new Date(iso).getTime();
  return Math.max(0, Math.floor(diff / 86400000));
}

/** Days since the stage last changed — informational only. It paints no warning: the app's one meaning of
 * "quiet" is the 14-day QuietRule served as `deal.stale` (spec 2026-11-15 §7.5, review M5). */
export function DaysBadge({ stageUpdatedAt }) {
  const days = daysSince(stageUpdatedAt);
  if (days == null) return <span>-</span>;
  return (
    <span className="text-xs font-bold text-text-muted">
      {days === 0 ? 'วันนี้' : `${days} วัน`}
    </span>
  );
}

function matchesSearch(deal, query) {
  const value = query.trim().toLowerCase();
  if (!value) return true;
  return [
    deal.code,
    deal.customerName,
    deal.awardedBuyerName,
    deal.projectName,
    deal.title,
    deal.createdByName,
    ...(deal.orderCodes ?? []),
  ].filter(Boolean).join(' ').toLowerCase().includes(value);
}

// ── Manager live pipeline (sales_manager/ceo) ──
// `deal.stale` is the 14-day QuietRule (no activity, stage change or quotation issue for
// app.sales.quiet-days days; computed server-side, mirrored by dealTrackingMeta.js's computeStale). The
// DaysBadge above only reports days since the STAGE last changed and flags nothing.
const MANAGER_PIPELINE_ROLES = new Set(['sales_manager', 'ceo']);

/**
 * No-recent-activity badge, shown per-deal for the manager pipeline view. There is no win%
 * badge here: it is a forecast, not progress, and the win-weighted forecast already appears in
 * `TeamPipelineSummary` below the table.
 */
function TrackingBadges({ deal }) {
  if (!deal.stale) return null;
  return (
    <span className="flex flex-wrap items-center gap-1">
      <StatusBadge tone="warning">
        <Icon name="clock" size={11} /> เงียบ
      </StatusBadge>
    </span>
  );
}

/** Groups every deal the viewer may see into the three buckets that replace a rep's weekly Excel report: won
 * (stage ≥ ORDER_RECEIVED, still ACTIVE), expected (ACTIVE, pre-order — the win-weighted forecast), and lost
 * (CLOSED_LOST). */
function groupDealsForPipeline(deals, catalog) {
  const won = [];
  const expected = [];
  const lost = [];
  for (const deal of deals) {
    if (deal.lifecycle === 'CLOSED_LOST') { lost.push(deal); continue; }
    if (deal.lifecycle !== 'ACTIVE') continue;
    const idx = stageIndexIn(catalog, deal.salesStage);
    const orderReceivedIdx = stageIndexIn(catalog, 'ORDER_RECEIVED');
    // orderReceivedIdx is -1 until the catalog loads; without the guard every deal would count as "won" for a
    // frame, which would misstate the forecast on screen.
    (orderReceivedIdx >= 0 && idx >= orderReceivedIdx ? won : expected).push(deal);
  }
  const sumValue = (list) => list.reduce((sum, deal) => sum + (Number(deal.amountPayable) || 0), 0);
  const forecast = expected.reduce((sum, deal) => {
    // The SERVER's number (TicketSummaryDto.effectiveWinProbability). This is money-shaped output:
    // a hand-copied stage→% table drifted (it lacked QUOTE_OWNER, so every S5 deal contributed 0).
    // `?? 0` makes an unserved value under-count rather than turn the whole forecast into NaN.
    const win = deal.effectiveWinProbability ?? 0;
    return sum + (Number(deal.amountPayable) || 0) * (win / 100);
  }, 0);
  return {
    won: { deals: won, count: won.length, total: sumValue(won) },
    expected: { deals: expected, count: expected.length, total: sumValue(expected), forecast },
    lost: { deals: lost, count: lost.length, total: sumValue(lost) },
    staleActiveCount: [...won, ...expected].filter((deal) => deal.stale).length,
  };
}

/**
 * "ภาพรวมทีม": the live-pipeline replacement for the weekly report, computed off the same deal
 * list the table below renders.
 */
function TeamPipelineSummary({ groups, quietDays, period = null }) {
  const items = [
    { key: 'won', label: 'ยอดที่สั่งซื้อแล้ว', tone: 'success', group: groups.won },
    { key: 'expected', label: 'ยอดคาดหวัง', tone: 'info', group: groups.expected },
    { key: 'lost', label: 'ขายไม่ได้', tone: 'danger', group: groups.lost },
  ];
  return (
    <section className="ticket-pipeline-summary" aria-labelledby="ticket-pipeline-title">
      <div className="ticket-pipeline-heading">
        <h2 id="ticket-pipeline-title">{period ? `ภาพรวมทีม · ${period}` : 'ภาพรวมทีม'}</h2>
        {groups.staleActiveCount > 0 ? (
          <StatusBadge tone="warning">
            <Icon name="clock" size={12} /> {groups.staleActiveCount} งานเงียบ
            {quietDays != null ? ` (ไม่มีความเคลื่อนไหว ${quietDays} วัน)` : null}
          </StatusBadge>
        ) : null}
      </div>
      <dl className="ticket-pipeline-metrics">
        {items.map((item) => (
          <div key={item.key}>
            <dt>{item.label}</dt>
            <dd>
              <strong>{formatMoney(item.group.total)}</strong>
              <StatusBadge tone={item.tone}>{item.group.count} งาน</StatusBadge>
            </dd>
            {item.key === 'expected' ? (
              <small>คาดการณ์ถ่วงน้ำหนัก: {formatMoney(item.group.forecast)}</small>
            ) : null}
          </div>
        ))}
      </dl>
    </section>
  );
}

// `showTracking` (sales_manager/ceo only) renders the "เงียบ" stale badge here rather than in `ProgressCell`.
function WorkStageCell({ deal, role, catalog, showTracking = false }) {
  const reason = worklistReason(role, deal, catalog);
  return (
    <span className="flex min-w-0 flex-col gap-1">
      {reason ? <StatusBadge tone="info">{reason}</StatusBadge> : null}
      <DealStageCell deal={deal} catalog={catalog} />
      {showTracking ? <TrackingBadges deal={deal} /> : null}
    </span>
  );
}

// Lifecycles where the deal is not actively moving through the pipeline: a bare "ขั้นตอน N/14"
// for one of these would assert live progress. Naming the lifecycle alongside the fraction keeps
// it honest: "where it stood when it stopped", not "where it is heading".
const PAUSED_OR_TERMINAL_LIFECYCLES = new Set(['CANCELLED', 'COMPLETED', 'ON_HOLD', 'DORMANT']);

/**
 * Textual equivalent for the segmented progress bar's colour-coded fill (never colour alone).
 * `CLOSED_LOST` keeps its own fixed copy (no stage fraction reads as progress on a lost deal). A
 * deal with no resolvable `salesStage` has nothing to report a fraction of. Every other non-ACTIVE
 * lifecycle gets its label prefixed onto the fraction (see PAUSED_OR_TERMINAL_LIFECYCLES); a live
 * ACTIVE deal gets the bare fraction.
 */
function progressReadout(deal, catalog) {
  if (deal.lifecycle === 'CLOSED_LOST') return 'ไม่คืบหน้า (เสียงาน)';
  const idx = stageIndexIn(catalog, deal.salesStage);
  // The lifecycle prefix is decided BEFORE the "no resolvable stage" early return: a
  // CANCELLED/COMPLETED/ON_HOLD/DORMANT deal with a null/unrecognized `salesStage` has no fraction
  // but still has a lifecycle to report. This readout is the one place such a deal gets a
  // lifecycle mention at all (DealStageCell also badges CANCELLED/COMPLETED).
  const lifecyclePrefixed = PAUSED_OR_TERMINAL_LIFECYCLES.has(deal.lifecycle);
  if (idx < 0) {
    return lifecyclePrefixed ? dealLifecycleLabel(deal.lifecycle).label : 'ยังไม่ระบุขั้นตอน';
  }
  // Position and total are on THIS deal's route, so a buyer-direct deal at S8 reads 4/11 (same as
  // its deal page), not the catalog-wide 8/15. The route comes from the served `catalog.routes`
  // keyed by the row's `entryChannel`; a per-row decisions fetch would be an N+1. No served route
  // (UNSPECIFIED, unknown, absent) is all fifteen.
  const { position, total } = routePositionForChannel(catalog, deal.salesStage, deal.entryChannel);
  const fraction = `ขั้นตอน ${position}/${total}`;
  return lifecyclePrefixed ? `${dealLifecycleLabel(deal.lifecycle).label} · ${fraction}` : fraction;
}

/**
 * The `ความคืบหน้า` (progress) column: the segmented stage bar plus its textual equivalent. Only
 * the fraction is shown, with no completion percentage (it said the same thing twice).
 */
function ProgressCell({ deal, catalog }) {
  const lost = deal.lifecycle === 'CLOSED_LOST';
  return (
    <span className="flex min-w-0 flex-col gap-1">
      <StageProgressBar catalog={catalog} salesStage={deal.salesStage} lost={lost} entryChannel={deal.entryChannel} />
      <span className="text-2xs font-bold tabular-nums text-text-muted">
        {progressReadout(deal, catalog)}
      </span>
    </span>
  );
}

// NOTE: 'lost' keys on lifecycle, never on lostReason. Since V57 the reason SURVIVES a reopen, so a live
// reopened deal still carries one — testing the reason would render it as เสียงาน and drop it out of the phase
// counts.
function DealStageCell({ deal, catalog }) {
  if (deal.lifecycle === 'CLOSED_LOST') {
    const lost = dealLostReasonLabel(deal.lostReason);
    return <StatusBadge tone="danger">เสียงาน · {lost.label}</StatusBadge>;
  }
  const stage = dealStageLabel(deal.salesStage, deal.entryChannel);
  // null (render nothing) for UNSPECIFIED / unknown / absent: a route is never invented.
  const route = routeName(deal.entryChannel);
  const meta = findStage(catalog, deal.salesStage);
  // Badges CANCELLED/COMPLETED too (not only ON_HOLD/DORMANT): in the 721–1040px tablet band
  // (see styles.css) the `progress` column is hidden, so this column is the only other place those
  // lifecycles get a mention. Reuses PAUSED_OR_TERMINAL_LIFECYCLES so the two stay in sync.
  const showLifecycleBadge = PAUSED_OR_TERMINAL_LIFECYCLES.has(deal.lifecycle);
  const lifecycle = dealLifecycleLabel(deal.lifecycle);
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span className="flex flex-wrap items-center gap-1">
        <StatusBadge tone={stage.tone}>
          {meta ? `${meta.no}. ` : ''}{stage.label}
        </StatusBadge>
        {showLifecycleBadge ? <StatusBadge tone={lifecycle.tone}>{lifecycle.label}</StatusBadge> : null}
      </span>
      {route ? <span data-testid="deal-route-marker" className="pl-0.5 text-2xs text-text-muted">{route}</span> : null}
    </span>
  );
}

/**
 * Mobile record card for a deal: identity, stage, progress, owner, freshness. `reason`, when
 * given, is a one-line worklist chip ("why this deal is in your queue right now") shown under the
 * customer name; import's card uses it to lead with the pricing/procurement queue. `showTracking`
 * (sales_manager/ceo only) adds the win%/stale badges below the stage, the mobile equivalent of
 * the manager-only DataTable column.
 *
 * Mobile-only: the desktop table's whole row is the open target (DataTable's onRowClick), but a
 * card isn't a table row, so it keeps this explicit button (see DataTable.jsx's onRowClick doc).
 */
function DealOpenButton({ deal, onOpen }) {
  return (
    <Button
      variant="secondary"
      size="sm"
      type="button"
      className="ticket-card-open-button"
      onClick={() => onOpen(deal)}
      aria-label={`เปิดงาน ${deal.code}`}
    >
      เปิด
      <Icon name="chevronRight" size={14} />
    </Button>
  );
}

function DealCard({ deal, catalog, reason = null, showTracking = false, onOpen }) {
  const stage = dealStageLabel(deal.salesStage, deal.entryChannel);
  const route = routeName(deal.entryChannel);
  const stageMetaInfo = findStage(catalog, deal.salesStage);
  const freshnessText = overdueBadgeLabel(deal.stageUpdatedAt)?.label || formatThaiDate(deal.stageUpdatedAt ?? deal.updatedAt);
  return (
    <>
      <div className="ticket-card-topline">
        <span className="min-w-0">
          <code>{deal.code}</code>
          {deal.orderCount > 1 ? <span className="text-xs text-text-muted">{` · ${deal.orderCount} ออเดอร์`}</span> : null}
        </span>
        <span>{freshnessText}</span>
      </div>

      <strong className="ticket-card-title">
        {deal.awardedBuyerName || deal.customerName || deal.title}
      </strong>
      {deal.projectName ? (
        <span className="ticket-card-project">{deal.projectName}</span>
      ) : null}

      <div className="ticket-card-work">
        <span>ขั้นตอน / เหตุผลงาน</span>
        <strong>{stageMetaInfo ? `${stageMetaInfo.no}. ` : ''}{stage.label}</strong>
        {route ? <span data-testid="deal-route-marker">{route}</span> : null}
        {reason ? <small>{reason}</small> : null}
      </div>
      <StageProgressBar
        catalog={catalog}
        salesStage={deal.salesStage}
        lost={deal.lifecycle === 'CLOSED_LOST'}
        entryChannel={deal.entryChannel}
      />
      {showTracking ? <TrackingBadges deal={deal} /> : null}

      <span className="ticket-card-owner">
        {[deal.createdByName, formatThaiDate(deal.createdAt)].filter(Boolean).join(' · ')}
      </span>
      <DealOpenButton deal={deal} onOpen={onOpen} />
    </>
  );
}

/** Account's money-worklist card: leads with the amount and the specific pending money action instead of the
 * pipeline stage (account doesn't act on the pipeline stage directly — it acts on a payment). */
function MoneyWorklistCard({ deal, onOpen }) {
  const reason = worklistReason('account', deal);
  return (
    <>
      <div className="ticket-card-topline">
        <code>{deal.code}</code>
        <DaysBadge stageUpdatedAt={deal.stageUpdatedAt} />
      </div>

      <strong className="ticket-card-title">
        {deal.awardedBuyerName || deal.customerName || deal.title}
      </strong>

      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <strong className="text-lg font-extrabold text-text">
          {formatMoney(deal.amountOutstanding ?? 0)}
        </strong>
        <span className="text-2xs text-text-muted">
          คงเหลือ จากยอด {formatMoney(deal.amountPayable ?? 0)}
        </span>
      </div>

      {reason ? (
        <StatusBadge tone={deal.overdue ? 'danger' : 'warning'}>{reason}</StatusBadge>
      ) : (
        <StatusBadge tone="neutral">ไม่มีรายการรอดำเนินการ</StatusBadge>
      )}

      <span className="ticket-card-owner">
        {[deal.createdByName, formatThaiDate(deal.createdAt)].filter(Boolean).join(' · ')}
      </span>
      <DealOpenButton deal={deal} onOpen={onOpen} />
    </>
  );
}

// ── sales / sales_manager / ceo movement list ──
const SALES_GRID = 'ticket-sales-table grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_minmax(0,0.9fr)_minmax(0,1.1fr)_minmax(0,1.1fr)]';
const OWNER_GRID = 'ticket-sales-table grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,0.9fr)_minmax(0,1.1fr)_minmax(0,1.1fr)]';
const WEEK_CHIPS = [
  { key: '', label: 'ทั้งหมด' },
  { key: 'moved', label: 'ขยับขั้น' },
  { key: 'activity', label: 'มีกิจกรรม' },
  { key: 'due', label: 'นัดติดตาม' },
  { key: 'overdue', label: 'เลยนัด' },
  { key: 'silent', label: 'ไม่เคลื่อนไหว' },
];

function ActivityCell({ deal }) {
  const today = bangkokTodayIso();
  const last = lastMovementIso(deal);
  const days = last ? Math.max(0, Math.round((new Date(`${today}T00:00:00Z`) - new Date(`${last}T00:00:00Z`)) / 86400000)) : null;
  const silent = isNoMovement(deal);
  if (days == null) return <span className="text-text-muted">-</span>;
  return (
    <span className="flex min-w-0 flex-col">
      <span className={`text-sm tabular-nums ${silent ? 'font-extrabold text-danger' : 'font-bold text-text'}`}>
        {days === 0 ? 'วันนี้' : days === 1 ? 'เมื่อวาน' : `${days} วันก่อน`}
      </span>
      <span className="text-2xs text-text-muted">{formatThaiDate(last)}</span>
    </span>
  );
}

function NextFollowUpCell({ deal }) {
  const next = bangkokDateOf(deal.nextFollowUpAt);
  const today = bangkokTodayIso();
  if (!next) return <span className="text-xs text-text-muted">ยังไม่ได้นัด</span>;
  if (next < today) return <StatusBadge tone="danger">เลยนัด {formatThaiDate(next)}</StatusBadge>;
  if (next === today) return <StatusBadge tone="teal">นัดวันนี้</StatusBadge>;
  return <span className="text-sm text-text">{formatThaiDate(next)}</span>;
}

function SalesDealCard({ deal, catalog, showOwner = false, onOpen }) {
  return (
    <>
      <div className="ticket-card-topline">
        <span className="min-w-0">
          <code>{deal.code}</code>
          {deal.orderCount > 1 ? <span className="text-xs text-text-muted">{` · ${deal.orderCount} ออเดอร์`}</span> : null}
        </span>
        <span className="flex flex-col items-end">
          <strong className="tabular-nums">{dealAmountLabel(deal)}</strong>
          {orderTotalLabel(deal) ? <small className="text-xs font-normal text-text-muted">{orderTotalLabel(deal)}</small> : null}
        </span>
      </div>
      <strong className="ticket-card-title">{deal.awardedBuyerName || deal.customerName || deal.title}</strong>
      {deal.projectName ? <span className="ticket-card-project">{deal.projectName}</span> : null}
      {showOwner ? <span className="text-xs text-text-muted">ผู้ดูแล: {deal.createdByName}</span> : null}
      <DealStageCell deal={deal} catalog={catalog} />
      <div className="grid grid-cols-2 gap-2">
        <span className="flex min-w-0 flex-col gap-0.5">
          <small className="text-2xs text-text-muted">ความเคลื่อนไหวล่าสุด</small>
          <ActivityCell deal={deal} />
        </span>
        <span className="flex min-w-0 flex-col items-start gap-0.5">
          <small className="text-2xs text-text-muted">นัดติดตามถัดไป</small>
          <NextFollowUpCell deal={deal} />
        </span>
      </div>
      <DealOpenButton deal={deal} onOpen={onOpen} />
    </>
  );
}

/** `finished` (งานเก่า): the last column is the day the งาน finished, since a finished งาน has no next follow-up. */
function buildSalesColumns({ role, catalog, finished = false }) {
  const base = buildDealColumns({ role, isManagerView: false, catalog });
  const [customer, owner, stage] = base;
  return [
    customer,
    ...(role !== 'sales' ? [owner] : []),
    { ...stage, header: 'ขั้นตอน', render: (deal) => <DealStageCell deal={deal} catalog={catalog} /> },
    {
      key: 'value',
      header: 'มูลค่า',
      sortable: true,
      sortAccessor: (deal) => Number(deal.amountPayable) || 0,
      render: (deal) => (
        <span className="block text-right text-sm font-bold tabular-nums text-text">
          {dealAmountLabel(deal)}
          {orderTotalLabel(deal) ? <small className="block text-xs font-normal text-text-muted">{orderTotalLabel(deal)}</small> : null}
        </span>
      ),
    },
    {
      key: 'date',
      header: 'ความเคลื่อนไหวล่าสุด',
      sortable: true,
      sortAccessor: (deal) => lastMovementIso(deal) ?? '',
      render: (deal) => <ActivityCell deal={deal} />,
    },
    finished ? {
      key: 'finished',
      header: 'จบเมื่อ',
      sortable: true,
      sortAccessor: (deal) => deal.finishedOn ?? '',
      render: (deal) => <span className="text-sm tabular-nums text-text">{deal.finishedOn ? formatThaiDate(deal.finishedOn) : '-'}</span>,
    } : {
      key: 'next',
      header: 'นัดติดตามถัดไป',
      sortable: true,
      sortAccessor: (deal) => bangkokDateOf(deal.nextFollowUpAt) ?? '9999',
      render: (deal) => <NextFollowUpCell deal={deal} />,
    },
  ];
}

function buildDealColumns({ role, isManagerView, catalog }) {
  return [
    {
      key: 'customer',
      header: 'งาน / ลูกค้า / โครงการ',
      searchAccessor: (deal) => [deal.code, deal.customerName, deal.awardedBuyerName, deal.projectName, deal.title, ...(deal.orderCodes ?? [])].filter(Boolean).join(' '),
      // This Link (not the row's `onRowClick`, a mouse-only convenience) is the row's keyboard and
      // assistive-tech activation target, like PricingRequestQueuePage.jsx's `requestCode` column.
      // The 721–1040px tablet band renders this desktop table (`useIsMobile` is <=720px) with no
      // hover, so it is also the only visible cue that a row is tappable.
      render: (deal) => (
        <span className="flex min-w-0 flex-col gap-0.5">
          <Link
            to={dealHref(role, deal.id)}
            className="block truncate font-bold text-link underline decoration-1 underline-offset-2 hover:decoration-2"
          >
            {deal.awardedBuyerName || deal.customerName || deal.title}
          </Link>
          <span className="block truncate text-2xs text-text-muted">
            {[deal.projectName, deal.code].filter(Boolean).join(' · ')}
          </span>
          {deal.orderCount > 1 ? <span className="mt-0.5 inline-block w-fit self-start rounded-full bg-surface-subtle px-2 text-xs font-bold text-text-secondary">{`${deal.orderCount} ออเดอร์`}</span> : null}
        </span>
      ),
    },
    {
      key: 'createdByName',
      header: 'ผู้ดูแล',
      searchAccessor: (deal) => deal.createdByName || '',
      render: (deal) => <span>{deal.createdByName}</span>,
    },
    {
      key: 'stage',
      header: 'ขั้นตอน / เหตุผลงาน',
      sortable: true,
      sortAccessor: (deal) => (deal.lifecycle === 'CLOSED_LOST' ? -1 : findStage(catalog, deal.salesStage)?.no ?? 0),
      render: (deal) => <WorkStageCell deal={deal} role={role} catalog={catalog} showTracking={isManagerView} />,
    },
    {
      key: 'progress',
      header: 'ความคืบหน้า',
      render: (deal) => <ProgressCell deal={deal} catalog={catalog} />,
    },
    {
      key: 'date',
      header: 'อัปเดตล่าสุด',
      sortable: true,
      sortAccessor: (deal) => new Date(deal.stageUpdatedAt ?? deal.updatedAt),
      render: (deal) => <DaysBadge stageUpdatedAt={deal.stageUpdatedAt ?? deal.updatedAt} />,
    },
    // Row-level navigation (onRowClick, wired on the <DataTable> below) replaces a repeated
    // `เปิด ›` button. There is no "ขั้นตอนถัดไป" next-action column (dealWorklistActions.js):
    // `/tickets` is gated on canViewDealPipeline (sales/sales_manager/ceo only, permissions.js), and
    // that resolver only returned a verb for account/import, who never reach this page.
  ];
}

/**
 * `viewSwitch` (from AllDealsPage) is the งานทั้งหมด header's บอร์ด button, rendered beside งานใหม่; absent when the
 * table is rendered on its own.
 */
export function TicketListPage({ user, showToast, viewSwitch = null }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // Phase filter + search live in the URL so list → detail → back keeps them. The stage cell does
  // not show the legacy ticket status.
  const [searchParams, setSearchParams] = useSearchParams();
  const phaseFilter = searchParams.get('phase') ?? '';
  const lifecycleFilter = searchParams.get('life') ?? '';
  // sales, sales_manager and ceo share the range/movement UI; the latter two keep ผู้ดูแล.
  const isSales = ['sales', 'sales_manager', 'ceo'].includes(user.role);
  const showOwnerCol = user.role !== 'sales';
  const ownerParam = showOwnerCol ? searchParams.get('owner') ?? '' : '';
  const weekFilter = isSales ? searchParams.get('week') ?? '' : '';
  const flagFilter = searchParams.get('flag') ?? '';
  // Role-scoped views, Phase A: import/account default to their own worklist (dealInScope) — ?inbox=0 opts back
  // into every deal the role may read. sales/ceo/sales_manager have no such distinction (see WORKLIST_ROLES).
  const hasWorklistDistinction = WORKLIST_ROLES.has(user.role);
  const inboxOnly = hasWorklistDistinction && searchParams.get('inbox') !== '0';
  const searchText = searchParams.get('q') ?? '';
  // spec 0036 (sales roles): the table opens on this quarter. `?older=1` is งานเก่า, the งาน finished before it, grouped
  // by the quarter they finished. A search reads every period and says which hits are outside the quarter.
  const thisQuarter = currentQuarter();
  const quarter = isSales ? quarterFromParams(searchParams, thisQuarter) : null;
  const olderView = isSales && searchParams.get('older') === '1';
  const searching = isSales && searchText.trim() !== '';
  // Manager live pipeline, sales_manager/ceo only.
  const isManagerView = MANAGER_PIPELINE_ROLES.has(user.role);
  const [creating, setCreating] = useState(false);
  const filterToggleRef = useRef(null);
  const filterSheetRef = useRef(null);
  // The LIFECYCLE/FLAGS chip rows sit behind a collapsed "ตัวกรองเพิ่มเติม" expander (collapsed by
  // default for every role), opened automatically when one becomes active (e.g. a deep link with
  // ?life=... or ?flag=...).
  //
  // Openness is state-driven, not `open || hasActiveFilter`: that made the sheet impossible to
  // dismiss while a filter was applied (close button, scrim and Escape became no-ops), which is
  // unacceptable for a modal bottom sheet at <=720px. An applied filter is still never hidden: the
  // always-visible "ตัวกรองที่ใช้" summary row and the toggle's count badge keep reporting it.
  const [moreFiltersOpen, setMoreFiltersOpen] = useState(
    () => Boolean(searchParams.get('life') || searchParams.get('flag')),
  );

  const canCreate = ROLE_PERMISSIONS.canCreateTickets.includes(user.role);

  // The pipeline's shape (stage order, phases, gates), fetched once from GET /api/meta/deal-stages. Deliberately
  // NOT folded into `loading` below: the deal list must still render if the enumeration is slow. Every lookup
  // over it is written to answer safely for the empty catalog.
  const { catalog: stageCatalog } = useStageCatalog();

  // Date range (URL from/to; absent = last 7 days). Only the movement roles send it to the server.
  const fromParam = searchParams.get('from');
  const toParam = searchParams.get('to');
  const range = useMemo(() => rangeFromParams(fromParam, toParam), [fromParam, toParam]);
  // The quiet threshold (app.sales.quiet-days) is served with the team overview; the ภาพรวมทีม badge names it
  // instead of hard-coding 14 (round-2 LOW 4). Manager view only (the endpoint is sales_manager/ceo), on its own key
  // with a 60 s staleTime so a ['tickets'] invalidation never refetches the team overview for one number.
  const teamOverviewQuery = useQuery({
    queryKey: queryKeys.salesBoardQuietDays(),
    queryFn: () => api.salesBoard.teamOverview(),
    enabled: isManagerView,
    staleTime: 60_000,
  });
  const quietDays = teamOverviewQuery.data?.quietDays ?? null;
  // A period entry holds { tickets, olderCount }; the every-period entry (a search, and the other roles) is the plain
  // array other screens share. See queryKeys.ticketListByRange.
  // A movement filter (a week chip or a custom date range, e.g. the dashboard's ทีมขยับ links) also reads every period:
  // what moved in those days is the question, whenever the งาน finished.
  const customRange = isSales && Boolean(fromParam || toParam);
  const byMovement = isSales && (Boolean(weekFilter) || customRange);
  const periodScope = olderView ? 'older' : undefined;
  const byPeriod = isSales && !searching && !byMovement;
  const ticketsQuery = useQuery({
    queryKey: !isSales ? queryKeys.ticketList('')
      : byPeriod ? queryKeys.ticketListByRange(range.from, range.to, 'project', quarter, periodScope)
        : queryKeys.ticketListByRange(range.from, range.to, 'project'),
    // The project list is served whole; the per-order one (import, account) is paged by the server.
    queryFn: () => (!isSales ? listAllTickets({}) : api.tickets.list({
      movementFrom: range.from, movementTo: range.to, fold: 'project', ...(byPeriod ? { period: quarter, periodScope } : {}),
    }).then((response) => (byPeriod
      ? { tickets: response.tickets || [], olderCount: response.olderCount ?? null }
      : response.tickets || []))),
    // keep the previous rows on screen while a shifted range or quarter loads
    placeholderData: isSales ? keepPreviousData : undefined,
  });
  // The งานเก่า link's count: the last one a period read gave, kept while a search reads every period.
  const [olderCount, setOlderCount] = useState(null);
  const servedOlderCount = Array.isArray(ticketsQuery.data) ? undefined : ticketsQuery.data?.olderCount;
  useEffect(() => {
    if (servedOlderCount != null) setOlderCount(servedOlderCount);
  }, [servedOlderCount]);
  // sales / sales_manager / ceo read ONE ROW PER PROJECT (server-side fold, so every count, total and filter below is
  // computed from project rows); import and account keep one row per order.
  const allDeals = useMemo(
    () => (Array.isArray(ticketsQuery.data) ? ticketsQuery.data : ticketsQuery.data?.tickets ?? []),
    [ticketsQuery.data],
  );
  const loading = ticketsQuery.isLoading;
  const refreshing = ticketsQuery.isFetching && !ticketsQuery.isLoading;
  const openDeal = useCallback((deal) => {
    navigate(dealHref(user.role, deal.id));
  }, [navigate, user.role]);

  useEffect(() => {
    if (ticketsQuery.error) showToast('error', ticketsQuery.error.message || 'โหลดข้อมูลไม่สำเร็จ');
  }, [ticketsQuery.error, showToast]);

  // Phase strip doubles as a compact filter — never a 14-stage tab bar. Lifecycle buckets live in the additional
  // filters below, so phase counts stay active-only.
  const phaseCounts = useMemo(() => {
    const counts = {};
    for (const phaseId of stageCatalog.phases) counts[phaseId] = 0;
    for (const deal of allDeals) {
      if (deal.lifecycle === 'ACTIVE') {
        const meta = findStage(stageCatalog, deal.salesStage);
        if (meta) counts[meta.phase] += 1;
      }
    }
    return counts;
  }, [allDeals, stageCatalog]);

  const lifecycleCounts = useMemo(() => {
    const counts = {
      '': allDeals.length,
      ON_HOLD: 0,
      DORMANT: 0,
      CLOSED_LOST: 0,
      CANCELLED: 0,
      COMPLETED: 0,
    };
    for (const deal of allDeals) {
      const key = deal.lifecycle;
      if (Object.hasOwn(counts, key)) counts[key] += 1;
    }
    return counts;
  }, [allDeals]);

  const flagCounts = useMemo(() => ({
    overdue: allDeals.filter((deal) => deal.overdue).length,
    awaiting_delivery: allDeals.filter((deal) => AWAITING_DELIVERY_STATUSES.includes(deal.fulfillmentStatus)).length,
    partial_delivery: allDeals.filter((deal) => deal.fulfillmentStatus === 'PARTIALLY_DELIVERED').length,
  }), [allDeals]);

  // Manager live pipeline: computed off the FULL unfiltered list (independent of the
  // phase/lifecycle/flag chips), like flagCounts/lifecycleCounts above, so the overview is stable
  // whatever the table is filtered to.
  const pipelineGroups = useMemo(
    () => (isManagerView ? groupDealsForPipeline(allDeals, stageCatalog) : null),
    [allDeals, isManagerView, stageCatalog],
  );

  // How many of allDeals are in this role's worklist right now (counts-from-allDeals, independent
  // of the other filters); used by the inbox toggle chips below.
  const inboxCounts = useMemo(() => (hasWorklistDistinction ? {
    inbox: allDeals.filter((deal) => dealInScope(user.role, deal, stageCatalog)).length,
    all: allDeals.length,
  } : null), [allDeals, hasWorklistDistinction, stageCatalog, user.role]);

  // Every filter EXCEPT the movement chip: the chips' counts are taken over exactly these rows, so a chip's
  // number equals the rows it leaves when clicked.
  const baseDeals = useMemo(() => {
    return allDeals.filter((deal) => {
      const lost = deal.lifecycle === 'CLOSED_LOST';
      // Phase cards are the active-pipeline funnel (counts are ACTIVE-only), so the phase filter matches on ACTIVE
      // too — paused/terminal deals are reached via the lifecycle chips below. This keeps each phase card's count
      // equal to the rows it filters to.
      if (ownerParam && String(deal.createdById) !== ownerParam) return false;
      const phaseOk = !phaseFilter
        || (deal.lifecycle === 'ACTIVE' && findStage(stageCatalog, deal.salesStage)?.phase === Number(phaseFilter));
      const lifeOk = !lifecycleFilter || (lifecycleFilter === 'CLOSED_LOST' ? lost : deal.lifecycle === lifecycleFilter);
      const flagOk = !flagFilter
        || (flagFilter === 'overdue' && deal.overdue)
        || (flagFilter === 'awaiting_delivery' && AWAITING_DELIVERY_STATUSES.includes(deal.fulfillmentStatus))
        || (flagFilter === 'partial_delivery' && deal.fulfillmentStatus === 'PARTIALLY_DELIVERED');
      const inboxOk = !inboxOnly || dealInScope(user.role, deal, stageCatalog);
      const searchOk = matchesSearch(deal, searchText);
      return phaseOk && lifeOk && flagOk && inboxOk && searchOk;
    });
  }, [allDeals, flagFilter, lifecycleFilter, phaseFilter, inboxOnly, stageCatalog, user.role, searchText, ownerParam]);

  const todayIso = bangkokTodayIso();
  const weekMatches = useCallback((key, deal) => weekPredicates[key](deal, range, todayIso), [range, todayIso]);
  const weekCounts = useMemo(() => (isSales
    ? Object.fromEntries(WEEK_CHIPS.map((c) => [c.key, c.key ? baseDeals.filter((d) => weekMatches(c.key, d)).length : baseDeals.length]))
    : null), [isSales, baseDeals, weekMatches]);
  const deals = useMemo(
    () => (isSales && WEEK_KEYS_SET.has(weekFilter) ? baseDeals.filter((d) => weekMatches(weekFilter, d)) : baseDeals),
    [isSales, baseDeals, weekFilter, weekMatches],
  );

  // One table as before, or (spec 0036) one table per group: งานเก่า by the quarter each finished, a search by whether
  // the hit sits in the quarter on screen.
  const groups = useMemo(() => {
    if (olderView && byPeriod) {
      return groupByFinishedQuarter(deals).map(({ quarter: q, rows }) => ({
        key: q, rows, title: `${quarterLabel(q)} · ${quarterMonths(q)}`,
        detail: `${rows.length} งาน · ${formatMoney(sumAmount(rows))}`,
      }));
    }
    if (searching) {
      const inside = deals.filter((d) => finishedAgainst(d.finishedOn, quarter) === 'in');
      const outside = deals.filter((d) => finishedAgainst(d.finishedOn, quarter) !== 'in');
      return [
        { key: 'in', rows: inside, title: `ใน ${quarterLabel(quarter)}`, detail: `${inside.length} งาน` },
        { key: 'out', rows: outside, title: `นอก ${quarterLabel(quarter)}`, detail: `${outside.length} งาน · แสดงเพราะตรงกับคำค้นหา`, finished: true },
      ].filter((g) => g.rows.length > 0);
    }
    return null;
  }, [byPeriod, deals, olderView, quarter, searching]);

  const hasActiveMoreFilters = Boolean(lifecycleFilter || flagFilter);
  const showMoreFilters = moreFiltersOpen;
  // The sales roles keep phase, date range and movement behind ตัวกรอง too (spec 0036: almost no chips on the page).
  const activeMoreFiltersCount = (lifecycleFilter ? 1 : 0) + (flagFilter ? 1 : 0)
    + (isSales ? (phaseFilter ? 1 : 0) + (weekFilter ? 1 : 0) + (customRange ? 1 : 0) : 0);
  // <=720px the same markup is a fixed bottom sheet over a scrim (a real modal); above that it is
  // an inline disclosure panel with the scrim hidden (styles.css: .ticket-filter-backdrop). Modal
  // semantics are breakpoint-scoped: Escape closes at any width, but the focus trap, initial focus
  // move and inerting the page behind only apply where the sheet covers the page.
  const isMobile = useIsMobile();
  const mobileSheetOpen = showMoreFilters && isMobile;

  // A lifecycle/flag filter becoming active reveals the sheet, so a deep link or an external filter change is
  // never silently applied behind a closed panel.
  useEffect(() => {
    if (hasActiveMoreFilters) setMoreFiltersOpen(true);
  }, [hasActiveMoreFilters]);
  const scope = scopeCopy(isOversightReader(user) ? 'sales_manager' : user.role, inboxOnly);
  const activeFilterCount = [
    searchText.trim(),
    phaseFilter,
    weekFilter,
    lifecycleFilter,
    flagFilter,
    hasWorklistDistinction && searchParams.get('inbox') === '0' ? 'all' : '',
  ].filter(Boolean).length;
  const activeFilters = useMemo(() => {
    const filters = [];
    if (searchText.trim()) filters.push(isSales ? 'ค้นหาทุกช่วงเวลา' : 'ค้นหาในรายการ');
    if (phaseFilter) {
      if (stageCatalog.phases.includes(Number(phaseFilter))) {
        filters.push(`เฟส ${phaseFilter}: ${phaseName(Number(phaseFilter))}`);
      }
    }
    if (weekFilter) filters.push(`ช่วงวันที่: ${WEEK_CHIPS.find((c) => c.key === weekFilter)?.label ?? weekFilter}`);
    if (customRange) filters.push(`ความเคลื่อนไหว ${formatThaiDate(range.from)} – ${formatThaiDate(range.to)}`);
    if (lifecycleFilter) filters.push(`สถานะงาน: ${dealLifecycleLabel(lifecycleFilter).label}`);
    if (flagFilter) {
      const flag = FLAG_FILTERS.find((item) => item.value === flagFilter);
      if (flag) filters.push(`สัญญาณ: ${flag.label}`);
    }
    if (hasWorklistDistinction && searchParams.get('inbox') === '0') filters.push('ขอบเขต: ทั้งหมด');
    return filters;
  }, [customRange, flagFilter, hasWorklistDistinction, isSales, lifecycleFilter, phaseFilter, range, searchParams, searchText, stageCatalog, weekFilter]);

  // Phase chips, WorklistFilters-driven. The "all" chip is named after its action ("ทั้งหมด"),
  // since clicking it clears the phase filter and lists every deal including
  // CLOSED_LOST/CANCELLED/COMPLETED, and it carries no count: the filtered total is stated once, in
  // DataTable's own footer, and the per-phase chips keep counts that match what selecting them
  // filters to.
  const phaseChipItems = useMemo(() => [
    { key: '', label: 'ทั้งหมด' },
    ...stageCatalog.phases.map((phaseId) => ({
      key: String(phaseId),
      label: `เฟส ${phaseId} · ${phaseName(phaseId)}`,
      count: phaseCounts[phaseId],
      dotClassName: PHASE_STYLES[phaseId]?.dot,
    })),
  ], [phaseCounts, stageCatalog]);

  function selectPhase(key) {
    // Clicking the already-active chip clears back to "all".
    updateParam('phase', key && key === phaseFilter ? '' : key);
  }

  // Memoized like phaseChipItems: WorklistFilters keys its scroll/resize-affordance effect on
  // `[items]`, so a new array identity each render would tear down and re-attach its listener.
  const inboxChipItems = useMemo(() => (hasWorklistDistinction ? [
    { key: '', label: 'ต้องดำเนินการ', count: inboxCounts.inbox },
    { key: '0', label: 'ทั้งหมด', count: inboxCounts.all },
  ] : null), [hasWorklistDistinction, inboxCounts]);

  const weekChipItems = useMemo(() => (weekCounts
    ? WEEK_CHIPS.map((c) => ({ ...c, count: weekCounts[c.key] })) : null), [weekCounts]);

  const tableColumns = useMemo(
    () => (isSales ? buildSalesColumns({ role: user.role, catalog: stageCatalog, finished: olderView && byPeriod })
      : buildDealColumns({ role: user.role, isManagerView, catalog: stageCatalog })),
    [byPeriod, isSales, isManagerView, olderView, stageCatalog, user.role],
  );
  const finishedColumns = useMemo(
    () => (isSales ? buildSalesColumns({ role: user.role, catalog: stageCatalog, finished: true }) : null),
    [isSales, stageCatalog, user.role],
  );

  const emptyDescription = useMemo(() => {
    if (searchText.trim()) return 'ไม่พบงานที่ตรงกับคำค้นหาและตัวกรองที่เลือก';
    if (phaseFilter) {
      return stageCatalog.phases.includes(Number(phaseFilter))
        ? `ไม่มีงานในเฟส ${phaseFilter} · ${phaseName(Number(phaseFilter))}`
        : 'ไม่มีงานในเฟสที่เลือก';
    }
    if (flagFilter === 'overdue') return 'ไม่มีงานที่เกินกำหนดชำระ';
    if (flagFilter === 'awaiting_delivery') return 'ไม่มีงานที่รอส่งมอบ';
    if (flagFilter === 'partial_delivery') return 'ไม่มีงานที่ส่งมอบบางส่วน';
    if (lifecycleFilter) return `ไม่มีงานในสถานะ${dealLifecycleLabel(lifecycleFilter).label}`;
    if (inboxOnly) return 'ไม่มีงานที่ต้องดำเนินการตอนนี้ — ลองดูแท็บ "ทั้งหมด"';
    return 'ยังไม่มีงานในเงื่อนไขที่เลือก';
  }, [flagFilter, lifecycleFilter, inboxOnly, phaseFilter, searchText, stageCatalog]);

  function invalidateTicketsList() {
    return queryClient.invalidateQueries({ queryKey: ['tickets', 'list'] });
  }

  function updateParam(key, value) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set(key, value); else next.delete(key);
      return next;
    }, { replace: true });
  }

  const ownerName = ownerParam ? (allDeals.find((d) => String(d.createdById) === ownerParam)?.createdByName ?? ownerParam) : '';

  function setRangeParams(from, to) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('from', from);
      next.set('to', to);
      return next;
    }, { replace: true });
  }
  const shiftBy = (days) => {
    const next = shiftRange(range, days);
    setRangeParams(next.from, next.to);
  };
  const resetRange = () => setSearchParams((prev) => {
    const next = new URLSearchParams(prev);
    next.delete('from');
    next.delete('to');
    return next;
  }, { replace: true });
  function setRange(which, value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
    const next = setRangeEdge(range, which, value);
    setRangeParams(next.from, next.to);
  }

  function clearFilters() {
    setSearchParams(new URLSearchParams(), { replace: true });
    setMoreFiltersOpen(false);
  }

  const closeMoreFilters = useCallback(() => {
    setMoreFiltersOpen(false);
    const restoreFocus = typeof window.requestAnimationFrame === 'function'
      ? window.requestAnimationFrame
      : (callback) => window.setTimeout(callback, 0);
    restoreFocus(() => filterToggleRef.current?.focus());
  }, []);

  // Escape closes the sheet at every width; Tab is only trapped when the sheet is the mobile modal. Mirrors the
  // keyboard contract of Modal.jsx so the two overlay surfaces behave identically for a keyboard user.
  useEffect(() => {
    if (!showMoreFilters) return undefined;

    function onKeyDown(event) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeMoreFilters();
        return;
      }
      if (event.key !== 'Tab' || !mobileSheetOpen) return;
      const sheet = filterSheetRef.current;
      const items = Array.from(sheet?.querySelectorAll(FOCUSABLE) ?? []);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      // Focus that has escaped the sheet (or never entered it) is pulled back in. `inert` already does this in
      // browsers that support it; this keeps the trap correct where it does not.
      if (!sheet?.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
        return;
      }
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [showMoreFilters, mobileSheetOpen, closeMoreFilters]);

  // Opening the modal sheet moves focus into it. Focus is restored to the toggle by closeMoreFilters, which
  // every dismissal path routes through.
  useEffect(() => {
    if (!mobileSheetOpen) return;
    const sheet = filterSheetRef.current;
    const items = Array.from(sheet?.querySelectorAll(FOCUSABLE) ?? []);
    (items[0] ?? sheet)?.focus();
  }, [mobileSheetOpen]);

  const createMutation = useMutation({
    mutationFn: (payload) => api.tickets.create(payload),
    onSuccess: (response) => {
      setCreating(false);
      showToast('success', 'สร้างงานเรียบร้อย');
      invalidateTicketsList();
      // Commit 6: a new deal starts as an empty DRAFT with no price-request flow of its own any more (see
      // TicketService.create, commit 5) — land the user straight on the deal page, where PricingRequestPanel prompts
      // them to create the pricing request that actually starts pricing.
      const newTicketId = response?.ticket?.summary?.id;
      if (newTicketId != null) navigate(`/tickets/${newTicketId}`);
    },
  });

  async function handleCreate(payload) {
    await createMutation.mutateAsync(payload);
  }

  // One DataTable for a set of rows: the whole list, or one group of it.
  const renderTable = (rows, columns, grouped = false) => (
      <DataTable
        columns={columns}
        rows={rows}
        getRowKey={(deal) => deal.id}
        gridClassName={isSales ? (showOwnerCol ? OWNER_GRID : SALES_GRID) : 'ticket-worklist-table'}
        // No repeated `เปิด ›` column: the row's onClick is a mouse-only convenience for opening
        // the deal. The identity cell's own `<Link to={`/tickets/${deal.id}`}>` above is the
        // keyboard/assistive-tech affordance, since a `<tr role="button">` would prune every other
        // cell (customer name, ผู้ดูแล, stage badge, "ขั้นตอน N/14") from the accessibility tree.
        // Mobile cards come from `mobileCard` below, separate from `columns`, and carry their own
        // `DealOpenButton`.
        onRowClick={openDeal}
        // `allDeals` is the whole role-scoped population before the phase/lifecycle/flag/inbox/search
        // filters; it gives the "filtered out of how many" denominator. DataTable appends the
        // clause only when it differs from what matched.
        unfilteredTotal={grouped ? undefined : allDeals.length}
        pageSize={grouped ? 10 : 20}
        hideSinglePage={grouped}
        footerRow={isSales ? ({ rows }) => (
          <tr className={`${showOwnerCol ? OWNER_GRID : SALES_GRID} data-row`} data-testid="deal-list-footer">
            <td className="text-sm font-extrabold">รวม {rows.length} รายการ</td>
            {showOwnerCol ? <td /> : null}
            <td />
            <td className="text-right text-sm font-extrabold tabular-nums">{formatMoney(sumAmount(rows))}</td>
            <td />
            <td />
          </tr>
        ) : undefined}
        mobileCard={(deal) => (
          isSales ? <SalesDealCard deal={deal} catalog={stageCatalog} showOwner={showOwnerCol} onOpen={openDeal} /> : user.role === 'account'
            ? <MoneyWorklistCard deal={deal} onOpen={openDeal} />
            : <DealCard deal={deal} catalog={stageCatalog} reason={worklistReason(user.role, deal, stageCatalog)} showTracking={isManagerView} onOpen={openDeal} />
        )}
        initialSort={{ key: 'date', dir: 'desc' }}
        loading={loading}
        error={ticketsQuery.error}
        onRetry={() => ticketsQuery.refetch()}
        emptyState={{
          icon: 'fileText',
          title: activeFilterCount > 0 ? 'ไม่พบงานที่ตรงกับตัวกรอง' : 'ไม่มีงาน',
          description: emptyDescription,
        }}
      />
  );

  // The modal sheet is portalled to <body> so the page root itself can be marked inert while it is open — an
  // ancestor cannot inert its own overlay. On desktop the sheet must stay in the page's normal flow (it is a
  // `.page-stack` child), so it renders in place there.
  function renderFilterSheet(sheet) {
    return mobileSheetOpen ? createPortal(sheet, document.body) : sheet;
  }

  return (
    <div
      className="grid w-full grid-cols-1 gap-[18px] min-w-0 max-w-page ticket-list-page"
      // `inert` removes the page behind the sheet from focus order, pointer hit-testing and the
      // accessibility tree. Must be a boolean: React 19 drops an empty string. aria-hidden covers
      // browsers without inert.
      {...(mobileSheetOpen ? { inert: true, 'aria-hidden': 'true' } : {})}
    >
      <SalesTabs role={user.role} salesSupport={isSalesSupport(user)} />
      <PageHeader
        title="งานทั้งหมด"
        subtitle="ติดตามงานตามขอบเขตบทบาทและตัวกรองที่เลือก"
        // Denser mobile heading/actions treatment, set here directly: a legacy-layer override via
        // a `.ticket-list-page` ancestor selector in styles.css would lose to Tailwind's utilities
        // layer (see styles-css-loses-to-tailwind-utilities).
        headingClassName="mobile:leading-[1.15]"
        subtitleClassName="mobile:mt-0.5 mobile:text-sm mobile:leading-[1.35]"
        actionsClassName={`mobile:grid mobile:w-full mobile:gap-2 [&>*:only-child]:mobile:col-start-1 ${viewSwitch ? 'mobile:grid-cols-[44px_minmax(0,1fr)_minmax(0,1fr)]' : 'mobile:grid-cols-[44px_minmax(0,1fr)]'}`}
        actions={(
          <>
            <Button
              variant="icon"
              type="button"
              onClick={invalidateTicketsList}
              loading={refreshing}
              title="รีเฟรชงานทั้งหมด"
              aria-label="รีเฟรชงานทั้งหมด"
            >
              <Icon name="refresh" />
            </Button>
            {viewSwitch}
            {canCreate ? (
              <Button type="button" onClick={() => setCreating(true)}>
                <Icon name="plus" />
                งานใหม่
              </Button>
            ) : null}
          </>
        )}
      />

      {/* One bordered filter band: scope + phase + search/more-filters/clear. DataTable's own
          footer stays the single statement of "how many rows matched". */}
      <section
        className="flex flex-col gap-3 rounded-md border border-border bg-surface p-3.5 mobile:gap-2.5 mobile:p-2.5"
        aria-label="ขอบเขตและตัวกรองงานทั้งหมด"
      >
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="text-2xs font-extrabold text-text-muted">{scope.eyebrow}</span>
          {!hasWorklistDistinction ? <StatusBadge tone="neutral">{scope.title}</StatusBadge> : null}
          <span className="text-xs text-text-muted">{scope.description}</span>
        </div>

        {inboxChipItems ? (
          <WorklistFilters
            ariaLabel="เลือกขอบเขตรายการ"
            items={inboxChipItems}
            activeKey={searchParams.get('inbox') ?? ''}
            onSelect={(key) => updateParam('inbox', key)}
          />
        ) : null}

        {isSales && byMovement && !searching ? (
          <p className="m-0 text-sm text-text-muted">กำลังกรองตามความเคลื่อนไหว · แสดงงานทุกช่วงเวลา</p>
        ) : isSales ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <QuarterStepper value={quarter} onChange={(next) => updateParam('quarter', next === thisQuarter ? '' : next)} />
            {olderView && byPeriod ? (
              <>
                <b className="text-sm font-extrabold text-text">{`งานเก่า · จบก่อน ${quarterLabel(quarter)}`}</b>
                <button type="button" className="ticket-filter-chip" onClick={() => updateParam('older', '')}>
                  <Icon name="chevronLeft" size={12} />
                  <span>{quarter === thisQuarter ? 'กลับไตรมาสนี้' : `กลับ ${quarterLabel(quarter)}`}</span>
                </button>
              </>
            ) : olderCount > 0 ? (
              <button type="button" className="ticket-filter-chip" onClick={() => updateParam('older', '1')}>
                <span className="tabular-nums">{`งานเก่า ${olderCount} งาน`}</span>
                <Icon name="chevronRight" size={12} />
              </button>
            ) : null}
            <span className="text-xs text-text-muted">
              {searching ? 'กำลังค้นหาทุกช่วงเวลา'
                : olderView ? 'งานเก่ากลับมาเองเมื่อมีความเคลื่อนไหว · ค้นหาเจอได้เสมอ' : 'งานที่ยังไม่จบจะแสดงเสมอ แม้เริ่มก่อนไตรมาสนี้'}
            </span>
          </div>
        ) : (
          <WorklistFilters
            ariaLabel="ตัวกรองเฟสของงาน"
            items={phaseChipItems}
            activeKey={phaseFilter}
            onSelect={selectPhase}
          />
        )}

        {isSales && ownerParam ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="ticket-filter-chip is-active"
              aria-label={`ผู้ดูแล: ${ownerName} (ล้างตัวกรอง)`}
              onClick={() => updateParam('owner', '')}
            >
              <span>ผู้ดูแล: {ownerName}</span>
              <Icon name="close" size={12} />
            </button>
          </div>
        ) : null}

        {/* Spacing/reflow live here as utilities, not in styles.css: index.css orders
            `@layer theme, legacy, utilities`, so a `.ticket-filter-bar` rule in the legacy layer
            always loses to FilterBar's own utilities. `mobile:` is the shared <=720px variant. */}
        <FilterBar
          className="ticket-filter-bar !border-0 !bg-transparent !p-0 gap-3 mobile:grid mobile:grid-cols-[minmax(0,1fr)_auto] mobile:items-center mobile:gap-2"
          aria-label="ค้นหาและตัวกรองงานทั้งหมด"
        >
          <label className="ticket-filter-search search-field">
            <span className="sr-only">ค้นหางาน</span>
            <Icon name="search" />
            <input
              type="search"
              value={searchText}
              placeholder={isSales ? 'ค้นทุกช่วงเวลา: เลขที่ / บริษัท / โครงการ' : 'ค้นหาเลขที่ / บริษัท / โครงการ / ผู้ดูแล'}
              onChange={(event) => updateParam('q', event.target.value)}
              aria-label="ค้นหางาน"
            />
          </label>
          <Button
            ref={filterToggleRef}
            variant="secondary"
            type="button"
            aria-expanded={showMoreFilters}
            onClick={() => setMoreFiltersOpen((current) => !current)}
          >
            <Icon name="setting" size={16} />
            ตัวกรอง
            {activeMoreFiltersCount > 0 ? (
              <StatusBadge tone="info">{activeMoreFiltersCount}</StatusBadge>
            ) : null}
          </Button>
          {activeFilterCount > 0 ? (
            <Button variant="text" type="button" className="ticket-filter-clear" onClick={clearFilters}>
              ล้างทั้งหมด
            </Button>
          ) : null}
          <StatusBadge tone={activeFilterCount > 0 ? 'info' : 'neutral'}>
            {activeFilterCount > 0 ? `${activeFilterCount} ตัวกรอง` : 'ไม่มีตัวกรอง'}
          </StatusBadge>
        </FilterBar>

        {activeFilters.length > 0 ? (
          <div className="ticket-active-filters" aria-label="ตัวกรองที่ใช้">
            <span>ตัวกรองที่ใช้</span>
            {activeFilters.map((filter) => (
              <StatusBadge key={filter} tone="neutral">{filter}</StatusBadge>
            ))}
          </div>
        ) : null}
      </section>

      {showMoreFilters ? renderFilterSheet(
        <>
          <button
            type="button"
            className="ticket-filter-backdrop"
            aria-label="ปิดตัวกรองเพิ่มเติม"
            onClick={closeMoreFilters}
          />
          <section
            ref={filterSheetRef}
            className="ticket-filter-sheet"
            aria-label="ตัวกรองเพิ่มเติม"
            // Only the mobile bottom sheet is a modal dialog. On desktop the same node stays an inline labelled region, so
            // announcing it as a dialog there would be a lie to a screen reader.
            role={mobileSheetOpen ? 'dialog' : 'region'}
            aria-modal={mobileSheetOpen ? 'true' : undefined}
            tabIndex={mobileSheetOpen ? -1 : undefined}
          >
            <div className="ticket-filter-sheet-header">
              <h2>ตัวกรองเพิ่มเติม</h2>
              <Button
                variant="icon"
                size="sm"
                type="button"
                title="ปิดตัวกรองเพิ่มเติม"
                aria-label="ปิดตัวกรองเพิ่มเติม"
                onClick={closeMoreFilters}
              >
                <Icon name="close" size={16} />
              </Button>
            </div>
            {isSales ? (
              <div className="grid gap-2">
                <WorklistFilters
                  ariaLabel="ตัวกรองเฟสของงาน"
                  items={phaseChipItems}
                  activeKey={phaseFilter}
                  onSelect={selectPhase}
                />
              </div>
            ) : null}
        {isSales ? (
          <>
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="ช่วงวันที่">
              <span className="shrink-0 text-2xs font-extrabold text-text-muted">ช่วงวันที่</span>
              <Button variant="icon" type="button" aria-label="เลื่อนช่วงวันที่ย้อนหลัง 1 วัน" title="เลื่อนช่วงวันที่ย้อนหลัง 1 วัน" onClick={() => shiftBy(-1)}>
                <Icon name="chevronLeft" size={16} />
              </Button>
              <div className="w-44 shrink-0"><ThaiDateInput key={range.from} className="text-base" aria-label="ตั้งแต่วันที่" value={range.from} onChange={(e) => setRange('from', e.target.value)} /></div>
              <span aria-hidden="true">–</span>
              <div className="w-44 shrink-0"><ThaiDateInput key={range.to} className="text-base" aria-label="ถึงวันที่" value={range.to} onChange={(e) => setRange('to', e.target.value)} /></div>
              <Button variant="icon" type="button" aria-label="เลื่อนช่วงวันที่ไปข้างหน้า 1 วัน" title="เลื่อนช่วงวันที่ไปข้างหน้า 1 วัน" onClick={() => shiftBy(1)}>
                <Icon name="chevronRight" size={16} />
              </Button>
              <Button variant="text" type="button" size="sm" className="mobile:min-h-[44px]" onClick={resetRange}>7 วันล่าสุด</Button>
            </div>
            <WorklistFilters
              ariaLabel="ตัวกรองความเคลื่อนไหว"
              items={weekChipItems}
              activeKey={weekFilter}
              onSelect={(key) => updateParam('week', key)}
            />
          </>
        ) : null}
            <div className="ticket-filter-group">
              <span>สถานะงาน</span>
              {LIFECYCLE_FILTERS.map((item) => {
                const active = lifecycleFilter === item.value;
                return (
                  <button
                    key={item.value || 'all'}
                    type="button"
                    aria-pressed={active}
                    className={`ticket-filter-chip${active ? ' is-active' : ''}`}
                    onClick={() => updateParam('life', active ? '' : item.value)}
                  >
                    <span>{item.label}</span>
                    <StatusBadge tone={item.tone}>{lifecycleCounts[item.value] ?? 0}</StatusBadge>
                  </button>
                );
              })}
            </div>
            <div className="ticket-filter-group">
              <span>สัญญาณงาน</span>
              {FLAG_FILTERS.map((item) => {
                const active = flagFilter === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    aria-pressed={active}
                    className={`ticket-filter-chip${active ? ' is-active' : ''}`}
                    onClick={() => updateParam('flag', active ? '' : item.value)}
                  >
                    <span>{item.label}</span>
                    <StatusBadge tone={item.tone}>{flagCounts[item.value] ?? 0}</StatusBadge>
                  </button>
                );
              })}
            </div>
          </section>
        </>,
      ) : null}

      {groups && groups.length > 0 ? groups.map((group) => (
        <section key={group.key} aria-label={group.title} className="grid gap-2">
          <h2 className="m-0 flex flex-wrap items-baseline gap-x-2 text-md font-extrabold text-text">
            {group.title}
            <span className="text-sm font-normal tabular-nums text-text-muted">{group.detail}</span>
          </h2>
          {renderTable(group.rows, group.finished ? finishedColumns : tableColumns, true)}
        </section>
      )) : renderTable(deals, tableColumns)}

      {/* Summary metrics come after the worklist ("next action before summary metrics"). */}
      {/* Built from the rows on screen, so it shows only on the plain quarter view and names that quarter. */}
      {isManagerView && pipelineGroups && byPeriod && !olderView
        ? <TeamPipelineSummary groups={pipelineGroups} quietDays={quietDays} period={quarterLabel(quarter)} /> : null}

      {creating ? (
        <TicketCreateModal user={user} onClose={() => setCreating(false)} onSubmit={handleCreate} />
      ) : null}
    </div>
  );
}
