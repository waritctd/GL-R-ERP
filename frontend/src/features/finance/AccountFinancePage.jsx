/* Hallmark · genre: modern-minimal · macrostructure: grouped worklist (a-fin-land) · tone: utilitarian · theme: project system (Sarabun + indigo, owner-locked) · redesign */
/* Hallmark · pre-emit critique: groups mirror ImportOverview's pattern; the server's ค้างรับทั้งหมด lead figure and the subgrid table moved to ทั้งหมด, unchanged */
import { MissingSlips, SlipQueue } from '../paymentSlips/PaymentSlips.jsx';
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { queryKeys } from '../../api/queryKeys.js';
import { Button, buttonVariants } from '../../components/common/Button.jsx';
import { EmptyState } from '../../components/common/EmptyState.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { FilterBar, FilterField, PageStack } from '../../components/common/Layout.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { Highlight, SearchField } from '../../components/common/SearchField.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { TabPanel, Tabs } from '../../components/common/Tabs.jsx';
import { PILL_TONE, PhoneCard, PhoneChips, PhonePill, PhoneRow, PhoneSection } from '../../components/common/phone.jsx';
import { PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.js';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { fetchDashboardSummary } from '../../hooks/useHrData.js';
import { cn } from '../../utils/cn.js';
import { bangkokTodayIso, dealStageLabel, formatMoney, formatThaiDate } from '../../utils/format.js';
import { ReceiptSourceChip } from './ReceiptSourceChip.jsx';
import { nextAccountAction } from '../tickets/accountActions.js';
import { dedupeById } from '../../api/listAllTickets.js';
import { rowAmount, useAccountTickets, useFinanceSearch } from './accountTickets.js';
import { findStage, useStageCatalog } from '../tickets/stageCatalog.js';
import { MONEY_TRACK, moneyMilestoneOf } from './moneyMilestone.js';
import { ExpressUploadCard } from './ReceiptsImportPage.jsx';
import { canPerformFinanceStep } from './financeActionPerformers.js';
import { FINANCE_WORK_GROUPS, groupFinanceWork } from './financeWorkGroups.js';

// The next-action filter. Keys are exactly nextAccountAction()'s own `action.key`, so filtering never drifts
// from what a row's action column shows.
const ACTION_FILTERS = [
  { key: 'chaseOverdue', label: 'ติดตามชำระ (เกินกำหนด)' },
  { key: 'confirmDeposit', label: 'ยืนยันรับมัดจำ' },
  { key: 'confirmFinalPayment', label: 'รับชำระส่วนที่เหลือ' },
  { key: 'confirmCloseReady', label: 'ยืนยันพร้อมปิดงาน' },
  { key: 'recordInvoiceCommission', label: 'บันทึกใบกำกับ' },
];

const money = (value) => (value == null ? '—' : formatMoney(value));

function Bone({ className }) {
  return <span aria-hidden="true" className={cn('block rounded-md bg-surface-muted motion-safe:animate-pulse', className)} />;
}

function DealRow({ row, catalog }) {
  const { ticket, action, milestone } = row;
  const stage = findStage(catalog, ticket.salesStage);
  const stageCode = stage?.businessCode;
  const chip = milestone
    ? `${milestone.index} · ${milestone.label}${stageCode ? ` · ${stageCode}` : ''}`
    : `${dealStageLabel(ticket.salesStage).label}${stageCode ? ` · ${stageCode}` : ''}`;
  return (
    <li className={cn('col-span-full grid grid-cols-subgrid border-b border-border last:border-b-0', action?.urgent && 'shadow-[inset_3px_0_0_var(--color-danger)]')}>
      <Link
        to={`/finance/deals/${ticket.id}`}
        className="col-span-full grid grid-cols-subgrid items-center gap-y-1.5 px-5 py-3 text-text no-underline hover:bg-surface-hover active:bg-surface-muted pointer-coarse:min-h-[44px] @max-[60rem]:px-4 @max-[60rem]:py-3.5"
      >
        <span className="grid min-w-0 gap-0.5 @max-[60rem]:col-start-1 @max-[60rem]:row-start-1">
          <strong className="min-w-0 text-md font-bold text-text [overflow-wrap:anywhere]">{ticket.customerName || ticket.title}</strong>
          <span className="min-w-0 text-sm text-text-muted [overflow-wrap:anywhere]">
            {[ticket.code, ticket.projectName].filter(Boolean).join(' · ')}
          </span>
        </span>
        <span className="contents @max-[60rem]:col-span-2 @max-[60rem]:col-start-1 @max-[60rem]:row-start-2 @max-[60rem]:flex @max-[60rem]:flex-wrap @max-[60rem]:items-center @max-[60rem]:gap-x-3 @max-[60rem]:gap-y-1">
          <span className="order-2 min-w-0 text-sm text-text-secondary [overflow-wrap:anywhere]">{chip}</span>
          <span className={cn('order-3 min-w-0 text-sm font-bold [overflow-wrap:anywhere]', action?.urgent ? 'text-danger' : 'text-text', !action && '@max-[60rem]:hidden')}>
            {action ? action.label : <span className="font-normal text-text-muted">—</span>}
          </span>
          <span className={cn('order-5 min-w-0 text-right text-sm @max-[60rem]:text-left', !ticket.overdue && !ticket.paymentDueDate && '@max-[60rem]:hidden')}>
            {ticket.overdue ? (
              <span className="inline-flex flex-wrap items-center justify-end gap-x-1 font-bold text-danger">
                <Icon name="triangleAlert" size={13} />
                <span>เกินกำหนดชำระ</span>
                {ticket.paymentDueDate ? <span className="font-medium tabular-nums">{formatThaiDate(ticket.paymentDueDate)}</span> : null}
              </span>
            ) : ticket.paymentDueDate ? (
              <span className="tabular-nums text-text-muted">{formatThaiDate(ticket.paymentDueDate)}</span>
            ) : (
              <span className="text-text-muted">—</span>
            )}
          </span>
        </span>
        <span className="order-4 whitespace-nowrap text-right text-md font-bold tabular-nums text-text @max-[60rem]:col-start-2 @max-[60rem]:row-start-1">
          {money(ticket.amountOutstanding)}
        </span>
      </Link>
    </li>
  );
}

// The row's button: the group's verb only for a viewer the server lets perform that step
// (financeActionPerformers.js, read from the Java); anyone else gets "เปิด", so no button is a dead end.
function rowButton(group, action, role) {
  const verb = group.buttonLabel !== 'เปิด' && canPerformFinanceStep(action.key, role);
  return { label: verb ? group.buttonLabel : 'เปิด', primary: verb && group.key === 'closeReady' };
}

// The one figure a grouped row shows is the old table's: the คงค้าง column, amountOutstanding, as sent. The step
// is the old table's ขั้นตอนที่ต้องทำ text, shown whenever the button does not already say it — except the overdue
// chase, whose step is its group's own name.
function workDetail(row, buttonLabel) {
  const { ticket, action } = row;
  const step = buttonLabel === action.label || action.key === 'chaseOverdue' ? null : action.label;
  return { amount: `คงค้าง ${money(ticket.amountOutstanding)}`, step };
}

/** Whole Asia/Bangkok calendar days from `dueIso` to `todayIso` — date arithmetic on the served paymentDueDate only. */
function daysPast(dueIso, todayIso = bangkokTodayIso()) {
  return Math.round((Date.parse(`${todayIso}T00:00:00Z`) - Date.parse(`${dueIso}T00:00:00Z`)) / 86_400_000);
}

// Slice 6.1: an overdue chase row counts the days ("เกินกำหนด 6 วัน") with the due date on the line beneath. Whether the
// row IS overdue stays the server's flag (TicketSummaryDto#overdue): a past date the server does not flag is only
// ครบกำหนด, and a flagged row whose date is not yet behind today's Bangkok date (clock skew) says เกินกำหนดชำระ uncounted.
function dueChip(ticket) {
  if (ticket.overdue) {
    const days = ticket.paymentDueDate ? daysPast(ticket.paymentDueDate) : 0;
    return (
      <span className="grid justify-items-start gap-0.5">
        <StatusBadge tone="danger">{days > 0 ? `เกินกำหนด ${days} วัน` : 'เกินกำหนดชำระ'}</StatusBadge>
        {ticket.paymentDueDate
          ? <span className="text-sm text-text-muted">{`ครบกำหนด ${formatThaiDate(ticket.paymentDueDate)}`}</span>
          : null}
      </span>
    );
  }
  if (ticket.paymentDueDate) return <StatusBadge tone="warning">{`ครบกำหนด ${formatThaiDate(ticket.paymentDueDate)}`}</StatusBadge>;
  return null;
}

/** Slice 6.3: where a close-ready deal's money came from (TicketSummaryDto#receiptSource) — both chips when mixed, none
 * when the server sends none. */
function SourceChips({ source }) {
  // MIXED = Express + hand-typed; a tax invoice among others arrives as the sources joined by '+'. One chip per source present.
  const sources = source === 'MIXED' ? ['EXPRESS', 'MANUAL'] : String(source).split('+');
  if (sources.length === 1) return <ReceiptSourceChip source={sources[0]} />;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {sources.map((one) => <ReceiptSourceChip key={one} source={one} />)}
    </span>
  );
}

// One worklist line (design a-fin-land .wl): code · customer/project · figure · due chip · the group's ONE button.
// Five columns on a wide screen; below the nav-drawer breakpoint the code and name lead and the rest wraps
// beneath, never wider than the viewport. The button is the row's only control and goes where today's row link
// went — the deal's finance page, where the action's own confirm/modal lives.
function WorkRow({ group, row, role }) {
  const { ticket } = row;
  const name = ticket.customerName || ticket.title || ticket.code;
  const button = rowButton(group, row.action, role);
  const { amount, step } = workDetail(row, button.label);
  let chip = null;
  if (group.key === 'chase') chip = dueChip(ticket);
  else if (group.key === 'closeReady' && ticket.receiptSource) chip = <SourceChips source={ticket.receiptSource} />;
  // The chip track is max-content: a long overdue chip widens its own column (the fr columns give way and their
  // text wraps) instead of running under the button.
  return (
    <li
      data-testid={`fin-work-row-${ticket.id}`}
      className="grid grid-cols-[8rem_minmax(0,1.6fr)_minmax(0,1.2fr)_minmax(max-content,1fr)_auto] items-center gap-x-4 gap-y-1.5 border-t border-border-subtle px-5 py-3 first:border-t-0 nav-drawer:grid-cols-[minmax(0,1fr)_auto] mobile:px-3.5"
    >
      <span className="min-w-0 text-sm font-bold tabular-nums text-text-secondary [overflow-wrap:anywhere] nav-drawer:col-span-2">{ticket.code}</span>
      <span className="grid min-w-0 gap-0.5 nav-drawer:col-start-1">
        <strong className="min-w-0 text-md font-bold text-text [overflow-wrap:anywhere]">{name}</strong>
        {ticket.projectName ? <span className="min-w-0 text-sm text-text-muted [overflow-wrap:anywhere]">{ticket.projectName}</span> : null}
        {/* Slice 6.1: the deal's rep — createdByName, the same owner (sales.ticket.created_by) the boards use. */}
        {ticket.createdByName
          ? <span className="min-w-0 text-sm text-text-muted [overflow-wrap:anywhere]">{`ฝ่ายขาย ${ticket.createdByName}`}</span>
          : null}
      </span>
      <span className="grid min-w-0 gap-0.5 nav-drawer:col-start-1">
        <span className="text-sm font-bold tabular-nums text-text [overflow-wrap:anywhere]">{amount}</span>
        {step ? <span className="text-sm text-text-secondary [overflow-wrap:anywhere]">{step}</span> : null}
      </span>
      <span className={cn('min-w-0 nav-drawer:col-start-1', !chip && 'nav-drawer:hidden')}>{chip}</span>
      <span className="justify-self-end nav-drawer:col-start-2 nav-drawer:row-span-3 nav-drawer:row-start-2 nav-drawer:self-center">
        <Link
          to={`/finance/deals/${ticket.id}`}
          aria-label={`${button.label} · ${name}`}
          className={cn(
            buttonVariants({ variant: button.primary ? 'primary' : 'secondary', size: 'sm' }),
            'whitespace-nowrap no-underline mobile:min-h-11 pointer-coarse:min-h-11',
          )}
        >
          {button.label}
        </Link>
      </span>
    </li>
  );
}

// Phone (board M72): one tappable row per deal — name, code · rep (or the step), a status pill, and the balance. The
// pill is the due chip for a chase, else the group's own name; the row opens the deal exactly as the button did.
function phonePill(group, ticket) {
  if (group.key === 'chase') {
    if (ticket.overdue) {
      const days = ticket.paymentDueDate ? daysPast(ticket.paymentDueDate) : 0;
      return <PhonePill tone="bad">{days > 0 ? `เกินกำหนด ${days} วัน` : 'เกินกำหนดชำระ'}</PhonePill>;
    }
    return ticket.paymentDueDate ? <PhonePill tone="warn">{`ครบกำหนด ${formatThaiDate(ticket.paymentDueDate)}`}</PhonePill> : null;
  }
  return <PhonePill tone={group.key === 'closeReady' ? 'ok' : 'info'}>{group.label}</PhonePill>;
}

function PhoneWorkGroup({ group, role }) {
  return (
    <PhoneSection title={group.label} meta={[group.hint, group.rows.length].filter((x) => x != null).join(' · ')}>
      <PhoneCard data-testid={`fin-group-${group.key}`}>
        {group.rows.length === 0 ? <p className="m-0 px-4 py-3 text-md text-text-muted">ไม่มีรายการ</p> : group.rows.map((row) => {
          const { ticket } = row;
          const button = rowButton(group, row.action, role);
          const { step } = workDetail(row, button.label);
          return (
            <PhoneRow
              key={ticket.id}
              data-testid={`fin-work-row-${ticket.id}`}
              to={`/finance/deals/${ticket.id}`}
              title={ticket.customerName || ticket.title || ticket.code}
              lines={[
                <><span className="font-mono">{ticket.code}</span>{step || ticket.createdByName ? ` · ${step ?? `ฝ่ายขาย ${ticket.createdByName}`}` : ''}</>,
                phonePill(group, ticket),
              ]}
              trailing={<span className="whitespace-nowrap text-right text-phone-md font-bold tabular-nums"><span className="block">คงค้าง</span>{money(ticket.amountOutstanding)}</span>}
            />
          );
        })}
      </PhoneCard>
    </PhoneSection>
  );
}

// ── Search results (design FS1, GL&R Portal Prototype) ──────────────────────────────────────────────────────────
// The server matches code, title, customer, project and document numbers. When the typed text is in none of the
// fields this page shows, the match was a document number (a quotation, notice, invoice or receipt), so say so.
function matchedOnDocument(ticket, term) {
  const needle = term.toLowerCase();
  return ![ticket.code, ticket.title, ticket.customerName, ticket.projectName].some((v) => String(v ?? '').toLowerCase().includes(needle));
}

/** The one status a search row carries: overdue first, then finance's own next step, else the deal's stage. */
function searchStatus({ ticket, action }) {
  if (ticket.overdue) {
    const days = ticket.paymentDueDate ? daysPast(ticket.paymentDueDate) : 0;
    return { label: days > 0 ? `เกินกำหนด ${days} วัน` : 'เกินกำหนดชำระ', tone: 'danger' };
  }
  if (action) return { label: action.label, tone: 'info' };
  const stage = dealStageLabel(ticket.salesStage);
  return { label: stage.label, tone: stage.tone };
}

function SearchRow({ row, term }) {
  const { ticket } = row;
  const name = ticket.customerName || ticket.title || ticket.code;
  const status = searchStatus(row);
  return (
    <li
      data-testid={`fin-search-row-${ticket.id}`}
      className="grid grid-cols-[8rem_minmax(0,1.6fr)_minmax(0,1.1fr)_minmax(max-content,1fr)_auto] items-center gap-x-4 gap-y-1.5 border-t border-border-subtle px-5 py-3 first:border-t-0 nav-drawer:grid-cols-[minmax(0,1fr)_auto] mobile:px-3.5"
    >
      <span className="min-w-0 text-sm font-bold tabular-nums text-text-secondary [overflow-wrap:anywhere] nav-drawer:col-span-2"><Highlight text={ticket.code} term={term} /></span>
      <span className="grid min-w-0 gap-0.5 nav-drawer:col-start-1">
        <strong className="min-w-0 text-md font-bold text-text [overflow-wrap:anywhere]"><Highlight text={name} term={term} /></strong>
        {ticket.projectName ? <span className="min-w-0 text-sm text-text-muted [overflow-wrap:anywhere]"><Highlight text={ticket.projectName} term={term} /></span> : null}
        {ticket.createdByName ? <span className="min-w-0 text-sm text-text-muted [overflow-wrap:anywhere]">{`ฝ่ายขาย ${ticket.createdByName}`}</span> : null}
        {matchedOnDocument(ticket, term) ? <span className="min-w-0 text-sm text-text-secondary">ตรงกับเลขที่เอกสารของงานนี้</span> : null}
      </span>
      <span className="text-sm font-bold tabular-nums text-text [overflow-wrap:anywhere] nav-drawer:col-start-1">{`คงค้าง ${money(ticket.amountOutstanding)}`}</span>
      <span className="min-w-0 nav-drawer:col-start-1"><StatusBadge tone={status.tone}>{status.label}</StatusBadge></span>
      <span className="justify-self-end nav-drawer:col-start-2 nav-drawer:row-span-3 nav-drawer:row-start-2 nav-drawer:self-center">
        <Link
          to={`/finance/deals/${ticket.id}`}
          aria-label={`เปิด · ${name}`}
          className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'whitespace-nowrap no-underline mobile:min-h-11 pointer-coarse:min-h-11')}
        >
          เปิด
        </Link>
      </span>
    </li>
  );
}

function PhoneSearchRow({ row, term }) {
  const { ticket } = row;
  const status = searchStatus(row);
  const name = ticket.customerName || ticket.title || ticket.code;
  return (
    <PhoneRow
      data-testid={`fin-search-row-${ticket.id}`}
      to={`/finance/deals/${ticket.id}`}
      title={<Highlight text={name} term={term} />}
      lines={[
        <span key="code"><span className="font-mono"><Highlight text={ticket.code} term={term} /></span>{ticket.createdByName ? ` · ฝ่ายขาย ${ticket.createdByName}` : ''}</span>,
        matchedOnDocument(ticket, term) ? 'ตรงกับเลขที่เอกสารของงานนี้' : null,
        <PhonePill key="status" tone={PILL_TONE[status.tone] ?? 'neutral'}>{status.label}</PhonePill>,
      ]}
      trailing={<span className="whitespace-nowrap text-right text-phone-md font-bold tabular-nums"><span className="block">คงค้าง</span>{money(ticket.amountOutstanding)}</span>}
    />
  );
}

function SearchResults({ term, rows, waiting, error, onRetry, onClear, isMobile }) {
  if (waiting) return <p role="status" className="m-0 py-6 text-sm text-text-muted">กำลังค้นหา…</p>;
  if (error) {
    return (
      <div className="grid max-w-[520px] justify-items-start gap-3 py-6">
        <p role="alert" className="m-0 flex items-start gap-2 text-sm font-bold text-danger [overflow-wrap:anywhere]">
          <Icon name="triangleAlert" size={16} className="mt-0.5 shrink-0" />
          <span>{error.message || 'ค้นหางานไม่สำเร็จ'}</span>
        </p>
        <Button type="button" variant="secondary" className="whitespace-nowrap" onClick={onRetry}>ลองอีกครั้ง</Button>
      </div>
    );
  }
  if (rows.length === 0) {
    return (
      <EmptyState
        icon="search"
        title={`ไม่พบงานที่ตรงกับ “${term}”`}
        description="ลองพิมพ์เลขงานบางส่วน ชื่อลูกค้า ชื่อโครงการ หรือเลขที่เอกสาร ค้นหาได้เฉพาะงานที่คุณเปิดดูได้ในงานการเงิน"
        action={<Button type="button" variant="secondary" className="mt-2 whitespace-nowrap mobile:min-h-11" onClick={onClear}>ล้างคำค้น</Button>}
      />
    );
  }
  const count = (
    <p role="status" className="m-0 text-sm text-text-secondary">
      พบ <strong className="text-text">{rows.length}</strong> งาน
      {isMobile ? null : ' · รวมงานที่ปิดแล้วและงานที่ยังไม่มีขั้นตอนต้องทำ'}
    </p>
  );
  return isMobile ? (
    <div className="grid gap-2" data-testid="fin-search-results">
      {count}
      <PhoneCard>{rows.map((row) => <PhoneSearchRow key={row.ticket.id} row={row} term={term} />)}</PhoneCard>
    </div>
  ) : (
    <div data-testid="fin-search-results" className="overflow-hidden rounded-md border border-border bg-surface">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-surface-subtle px-5 py-2.5">
        {count}
        <Button type="button" variant="secondary" size="sm" className="ml-auto whitespace-nowrap" onClick={onClear}>ล้างคำค้น</Button>
      </div>
      <ul className="m-0 list-none p-0">{rows.map((row) => <SearchRow key={row.ticket.id} row={row} term={term} />)}</ul>
    </div>
  );
}

function WorkGroup({ group, role }) {
  return (
    <section data-testid={`fin-group-${group.key}`} aria-label={group.label} className="border-b border-border last:border-b-0">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 bg-surface-subtle px-5 py-2.5 mobile:px-3.5">
        <h2 className="m-0 text-md font-extrabold text-text">{group.label}</h2>
        <span data-testid="group-count" className="rounded-full bg-surface-muted px-2 text-sm font-bold tabular-nums text-text-secondary">
          {group.rows.length}
        </span>
        {group.hint ? <small className="min-w-0 text-sm text-text-muted">{group.hint}</small> : null}
      </div>
      {group.rows.length === 0 ? (
        <p className="m-0 px-5 py-3 text-sm text-text-muted mobile:px-3.5">ไม่มีรายการ</p>
      ) : (
        <ul className="m-0 list-none p-0">
          {group.rows.map((row) => <WorkRow key={row.ticket.id} group={group} row={row} role={role} />)}
        </ul>
      )}
    </section>
  );
}

/** งานการเงิน — finance's landing (design a-fin-land). The default view is the worklist grouped by the next thing
 * finance must do (financeWorkGroups.js, built on nextAccountAction), each row carrying its group's one button;
 * "ทั้งหมด" is the former flat table with its filters, sorting and the ค้างรับทั้งหมด figure. A filter deep link
 * (?action= / ?stage= / ?milestone=, e.g. from AccountOverview) still opens that filtered table. Same data-scope note
 * as before: which deals appear is decided server-side (account's list scope); this page filters and orders what
 * it is given. */
export function AccountFinancePage({ user, showToast }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const view = searchParams.get('view') === 'all' ? 'all' : 'todo';
  const milestoneFilter = searchParams.get('milestone') ?? '';
  // `?action=` is the param; the old `?stage=` (the filter's former name) is still read so existing links work.
  const actionFilter = searchParams.get('action') ?? searchParams.get('stage') ?? '';
  const { catalog } = useStageCatalog();
  const isMobile = useIsMobile();
  const [chip, setChip] = useState('all');

  // Search (design FS1): the text lives in `?q=` so going back from a deal keeps the results. `typed` drives what is
  // shown at once (clearing is instant); the server is asked only for the debounced text.
  const [searchText, setSearchText] = useState(searchParams.get('q') ?? '');
  const typed = searchText.trim();
  const term = useDebouncedValue(typed, 250);
  const searching = typed !== '';
  const searchWaiting = searching && term !== typed;
  const search = useFinanceSearch(searching ? term : '');
  const urlTerm = (searchParams.get('q') ?? '').trim();
  useEffect(() => {
    if (term === urlTerm) return;
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (term) next.set('q', term); else next.delete('q');
      return next;
    }, { replace: true });
    // urlTerm is read only to skip a write that changes nothing; it must not re-trigger one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term]);
  const clearSearch = () => setSearchText('');

  const { scopedQuery, closedPaidQuery } = useAccountTickets(showToast);

  // The same query (key + fetch) as useHrData's, so one cache entry serves the dashboard and this header,
  // and FinanceDealPage's invalidation of it keeps คงค้างรวม fresh.
  const summaryQuery = useQuery({
    queryKey: queryKeys.dashboardSummary(),
    queryFn: fetchDashboardSummary,
  });
  const serverOutstanding = summaryQuery.data?.financeOutstanding ?? null;

  const loading = scopedQuery.isLoading || closedPaidQuery.isLoading;
  const loadError = scopedQuery.error || closedPaidQuery.error;

  const allRows = useMemo(() => {
    const tickets = dedupeById(scopedQuery.data ?? [], closedPaidQuery.data ?? []);
    return tickets
      // GLA-118: pass the viewer's role so the CEO (who reaches this page too) is never offered confirmDeposit /
      // confirmFinalPayment — see nextAccountAction's `viewerRole` Javadoc.
      .map((ticket) => ({
        ticket,
        action: nextAccountAction(ticket, user?.role),
        milestone: moneyMilestoneOf(ticket.salesStage, ticket.noDeposit),
      }))
      .sort((a, b) => {
        const ua = a.action?.urgent === true;
        const ub = b.action?.urgent === true;
        if (ua !== ub) return ua ? -1 : 1;
        const dueA = a.ticket.paymentDueDate ? new Date(a.ticket.paymentDueDate).getTime() : Infinity;
        const dueB = b.ticket.paymentDueDate ? new Date(b.ticket.paymentDueDate).getTime() : Infinity;
        if (dueA !== dueB) return dueA - dueB;
        return rowAmount(b.ticket) - rowAmount(a.ticket);
      });
  }, [scopedQuery.data, closedPaidQuery.data, user?.role]);

  const actionable = useMemo(() => allRows.filter((r) => r.action != null), [allRows]);

  // The summary always describes the actionable set, whichever view is showing.
  const stats = useMemo(() => {
    const overdueCount = actionable.filter((r) => r.ticket.overdue).length;
    const dueTimes = actionable
      .map((r) => (r.ticket.paymentDueDate ? new Date(r.ticket.paymentDueDate).getTime() : null))
      .filter((t) => t != null && !Number.isNaN(t));
    const nextDue = dueTimes.length ? new Date(Math.min(...dueTimes)).toISOString() : null;
    return { overdueCount, nextDue };
  }, [actionable]);
  const summary = `ต้องดำเนินการ ${actionable.length} งาน · ค้างรับทั้งหมด ${serverOutstanding == null ? '—' : formatMoney(serverOutstanding)}`;
  // Grouped from the already-sorted rows, so each group keeps the page's urgent/due/outstanding order.
  const groups = useMemo(() => groupFinanceWork(allRows), [allRows]);

  const rows = useMemo(() => {
    const base = view === 'all' ? allRows : actionable;
    return base.filter((r) => (
      (!milestoneFilter || String(r.milestone?.index ?? '') === milestoneFilter)
      && (!actionFilter || r.action?.key === actionFilter)
    ));
  }, [view, allRows, actionable, milestoneFilter, actionFilter]);

  const filtered = Boolean(milestoneFilter || actionFilter);
  // The groups are the unfiltered "ต้องดำเนินการ" view; any filter (a deep link, or the selects in ทั้งหมด) shows the table.
  const showGroups = view === 'todo' && !filtered && !searching;
  const groupedEmpty = groups.every((g) => g.rows.length === 0);
  const searchRows = useMemo(() => search.tickets.map((ticket) => ({
    ticket,
    action: nextAccountAction(ticket, user?.role),
    milestone: moneyMilestoneOf(ticket.salesStage, ticket.noDeposit),
  })), [search.tickets, user?.role]);
  const searchField = (
    <SearchField
      value={searchText}
      onChange={setSearchText}
      onClear={clearSearch}
      ariaLabel="ค้นหางาน"
      placeholder={isMobile ? 'ค้นหาเลขงาน ลูกค้า โครงการ' : 'ค้นหาเลขงาน ลูกค้า โครงการ หรือเลขที่เอกสาร'}
    />
  );

  function setParam(name, value) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (name === 'action') next.delete('stage');
      if (value) next.set(name, value); else next.delete(name);
      return next;
    });
  }

  function clearFilters() {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('milestone');
      next.delete('action');
      next.delete('stage');
      return next;
    });
  }

  const tabItems = [
    { id: 'todo', label: 'ต้องดำเนินการ', badge: loading ? null : actionable.length, badgeLabel: `${actionable.length} งาน` },
    { id: 'all', label: 'ทั้งหมด', badge: loading ? null : allRows.length, badgeLabel: `${allRows.length} งาน` },
  ];
  // Board M72: the tabs read "ต้องดำเนินการ 6" and share the row; the chips narrow the groups (todo view only).
  const phoneTabs = tabItems.map(({ id, label, badge }) => ({ id, label: badge == null ? label : `${label} ${badge}` }));
  const chipItems = [{ id: 'all', label: 'ทุกขั้น' }, ...FINANCE_WORK_GROUPS.map((g) => ({ id: g.key, label: g.label }))];
  const shownGroups = chip === 'all' ? groups : groups.filter((g) => g.key === chip);
  const tabsOnChange = (v) => setParam('view', v === 'all' ? 'all' : '');

  return (
    <PageStack className="mobile:gap-4">
      {isMobile ? <PhoneHeader title="งานการเงิน" /> : <PageHeader title="งานการเงิน" subtitle="รับเงินมาจากไฟล์ Express · ที่เหลือคือสิ่งที่ต้องทำต่อ" />}
      <SlipQueue user={user} />
      <MissingSlips user={user} />
      {isMobile ? (
        <div className="-mt-[var(--deal-scroll-pad-y)] bg-surface">
          <div className="-mx-4 px-4 pb-3 pt-3">{searchField}</div>
          {searching ? null : (
          <Tabs
            items={phoneTabs}
            value={view}
            onChange={tabsOnChange}
            ariaLabel="มุมมองรายการ"
            idPrefix="fin-view"
            onSurface
            tabClassName="min-h-11 flex-1 justify-center text-phone-md"
          />
          )}
          {showGroups ? (
            <div className="-mx-4 px-4 pb-3 pt-3">
              <PhoneChips items={chipItems} value={chip} onChange={setChip} label="กรองตามขั้น" scroll />
            </div>
          ) : null}
        </div>
      ) : null}
      {/* Receipts come in from the Express file first (spec 2026-11-15 §7.11 item 5); the worklist follows. */}
      <ExpressUploadCard />

      {isMobile ? null : searchField}

      {isMobile || searching ? null : (
      <Tabs
        items={tabItems}
        value={view}
        onChange={tabsOnChange}
        ariaLabel="มุมมองรายการ"
        idPrefix="fin-view"
      />
      )}

      {searching ? (
        <SearchResults
          term={term || typed}
          rows={searchRows}
          waiting={searchWaiting || search.loading}
          error={search.error}
          onRetry={search.refetch}
          onClear={clearSearch}
          isMobile={isMobile}
        />
      ) : (
      <TabPanel id={view} idPrefix="fin-view" active>
      {/* The drawing drops the receivable figures from the landing; they stay with the full list. */}
      {loading || view !== 'all' ? null : (
        <section aria-label="สรุปงานการเงิน" className="grid min-w-0 grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] items-end gap-x-8 gap-y-4 border-b border-border pb-5 nav-drawer:grid-cols-[minmax(0,1fr)]">
          {/* The screen-reader sentence; the visible block below shows the same figures as a lead stat. */}
          <p className="sr-only">{summary}</p>
          <div className="grid min-w-0 gap-1">
            <p className="m-0 text-sm font-bold text-text-secondary">ค้างรับทั้งหมด</p>
            <p className="m-0 text-4xl font-extrabold leading-tight tabular-nums text-text [overflow-wrap:anywhere] mobile:text-3xl">
              {serverOutstanding == null ? '—' : formatMoney(serverOutstanding)}
            </p>
          </div>
          <dl className="m-0 grid grid-cols-3 gap-x-4 gap-y-2 mobile:grid-cols-1">
            <div className="grid min-w-0 gap-0.5">
              <dt className="text-sm text-text-muted">งานที่รอดำเนินการ</dt>
              <dd className="m-0 text-lg font-extrabold tabular-nums text-text">{`${actionable.length} งาน`}</dd>
            </div>
            <div className="grid min-w-0 gap-0.5">
              <dt className="text-sm text-text-muted">ในนั้นเกินกำหนด</dt>
              <dd className={cn('m-0 text-lg font-extrabold tabular-nums', stats.overdueCount > 0 ? 'text-danger' : 'text-text')}>{`${stats.overdueCount} งาน`}</dd>
            </div>
            <div className="grid min-w-0 gap-0.5">
              <dt className="text-sm text-text-muted">ครบกำหนดใกล้สุด</dt>
              <dd className="m-0 text-lg font-extrabold tabular-nums text-text">{stats.nextDue ? formatThaiDate(stats.nextDue) : '—'}</dd>
            </div>
          </dl>
        </section>
      )}

      {showGroups ? null : (
      <FilterBar>
        <FilterField label="ขั้นการเงิน" htmlFor="fin-filter-milestone" className="basis-[200px]">
          <select id="fin-filter-milestone" value={milestoneFilter} onChange={(e) => setParam('milestone', e.target.value)}>
            <option value="">ทุกขั้น</option>
            {MONEY_TRACK.map((m) => <option key={m.key} value={String(m.index)}>{`${m.index} ${m.label}`}</option>)}
          </select>
        </FilterField>
        <FilterField label="ขั้นตอนที่ต้องทำ" htmlFor="fin-filter-action" className="basis-[220px]">
          <select id="fin-filter-action" value={actionFilter} onChange={(e) => setParam('action', e.target.value)}>
            <option value="">ทุกขั้นตอน</option>
            {ACTION_FILTERS.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
          </select>
        </FilterField>
      </FilterBar>
      )}

      {loading ? (
        <div aria-busy="true" aria-label="กำลังโหลดงานการเงิน" className="grid">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="grid gap-2 border-b border-border px-5 py-3.5">
              <Bone className="h-4 w-2/5" />
              <Bone className="h-3 w-3/5" />
            </div>
          ))}
        </div>
      ) : loadError ? (
        <div className="grid max-w-[520px] justify-items-start gap-3 py-6">
          <p role="alert" className="m-0 flex items-start gap-2 text-sm font-bold text-danger [overflow-wrap:anywhere]">
            <Icon name="triangleAlert" size={16} className="mt-0.5 shrink-0" />
            <span>{loadError.message || 'โหลดงานการเงินไม่สำเร็จ'}</span>
          </p>
          <Button
            type="button" variant="secondary" className="whitespace-nowrap"
            onClick={() => { scopedQuery.refetch(); closedPaidQuery.refetch(); }}
          >
            ลองอีกครั้ง
          </Button>
        </div>
      ) : showGroups ? (
        groupedEmpty ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border bg-surface p-5 text-text-muted mobile:p-3.5">
            <Icon name="check" size={18} />
            <span className="text-md font-bold">ไม่มีงานการเงินที่ต้องทำตอนนี้</span>
            <span className="text-sm">ดูงานที่เสร็จแล้วได้ที่มุมมอง &quot;ทั้งหมด&quot;</span>
          </div>
        ) : (
          isMobile ? (
            <div className="grid gap-4">
              {shownGroups.map((group) => <PhoneWorkGroup key={group.key} group={group} role={user?.role} />)}
            </div>
          ) : (
            <div className="overflow-hidden rounded-md border border-border bg-surface">
              {groups.map((group) => <WorkGroup key={group.key} group={group} role={user?.role} />)}
            </div>
          )
        )
      ) : rows.length === 0 ? (
        <div className="grid justify-items-center gap-3">
          <EmptyState
            icon="badgeDollar"
            title={filtered ? (milestoneFilter ? 'ไม่มีงานในขั้นนี้' : 'ไม่มีงานที่ตรงกับตัวกรอง') : 'ไม่มีงานที่ต้องดำเนินการตอนนี้'}
            description={filtered
              ? 'ตัวกรองที่เลือกไม่ตรงกับงานใดในมุมมองนี้'
              : view === 'all' ? 'ยังไม่มีงานในขอบเขตงานการเงินของคุณ' : 'ดูงานที่เสร็จแล้วได้ที่มุมมอง "ทั้งหมด"'}
          />
          {filtered ? <Button type="button" variant="secondary" className="whitespace-nowrap" onClick={clearFilters}>ล้างตัวกรอง</Button> : null}
        </div>
      ) : (
        <div className="@container overflow-hidden rounded-md border border-border bg-surface">
          {/* Column tracks are declared ONCE here; the header and every row are subgrids of them, so each column (and the
           * money figures' right edge) lines up down the whole list. */}
          <ul className="m-0 grid list-none grid-cols-[minmax(0,2.2fr)_minmax(0,1.8fr)_minmax(0,1.3fr)_minmax(7rem,auto)_minmax(7rem,auto)] gap-x-4 p-0 @max-[60rem]:grid-cols-[minmax(0,1fr)_auto]">
            <li
              aria-hidden="true"
              className="col-span-full grid grid-cols-subgrid items-center border-b border-border bg-surface-muted px-5 py-3 text-2xs font-extrabold uppercase text-text-muted @max-[60rem]:hidden"
            >
              <span>งาน</span>
              <span>ขั้นการเงิน</span>
              <span>ขั้นตอนที่ต้องทำ</span>
              <span className="text-right">คงค้าง</span>
              <span className="text-right">ครบกำหนด</span>
            </li>
            {rows.map((row) => <DealRow key={row.ticket.id} row={row} catalog={catalog} />)}
          </ul>
        </div>
      )}
      </TabPanel>
      )}
    </PageStack>
  );
}
