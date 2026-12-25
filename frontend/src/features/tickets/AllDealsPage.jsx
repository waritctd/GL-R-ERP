import { useMemo, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, ROLE_PERMISSIONS } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { PageStack } from '../../components/common/Layout.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { QuarterStepper } from '../../components/common/QuarterStepper.jsx';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { DealBoard } from '../salesBoard/DealBoard.jsx';
import { otherCurrencyTotals, sumValue, totalLabel } from '../salesBoard/boardFormat.js';
import { currentQuarter, quarterLabel, quarterOf } from '../../utils/quarter.js';
import { dealLifecycleLabel, dealStageLabel } from '../../utils/format.js';
import {
  boardDealMatches, closedCounts, quarterFromParams, readStoredView, resolveDealsView, sortByQuiet, tableHref,
  writeStoredView,
} from './allDealsView.js';
import { isOversightReader } from './dealOwnership.js';
import { rangeFromParams } from './movementRange.js';
import { TicketCreateModal } from './TicketCreateModal.jsx';
import { TicketListPage } from './TicketListPage.jsx';
import { PhoneDealList } from './PhoneDealList.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';

/** Roles whose /tickets is งานทั้งหมด with a board (spec 2026-11-15 §7.1, review a-board). */
const BOARD_ROLES = new Set(['sales', 'sales_manager', 'ceo']);

/**
 * /tickets — งานทั้งหมด. sales / sales_manager / ceo open on the five-column board and can switch to the existing
 * table (ตาราง ⇄ บอร์ด); the choice is remembered per user. A deep link carrying a table-only filter
 * (`?owner=`, `?life=`, …) opens the table, so no existing link loses its filter. Any other role that reaches
 * this route gets the table alone, as before.
 */
export function AllDealsPage({ user, showToast }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [stored, setStored] = useState(() => readStoredView(user));

  if (!BOARD_ROLES.has(user.role)) return <TicketListPage user={user} showToast={showToast} />;

  const view = resolveDealsView(searchParams, stored);
  function switchTo(next) {
    writeStoredView(user, next);
    setStored(next);
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev);
      params.set('view', next);
      return params;
    }, { replace: true });
  }

  if (view === 'table') {
    return (
      <TicketListPage
        user={user}
        showToast={showToast}
        viewSwitch={(
          <Button type="button" variant="secondary" onClick={() => switchTo('board')}>
            <Icon name="dashboard" size={16} />
            บอร์ด
          </Button>
        )}
      />
    );
  }
  return <AllDealsBoard user={user} showToast={showToast} onShowTable={() => switchTo('table')} />;
}

const CHIP_CLASS = 'mobile:min-h-11';

/** The paused / closed deals the board leaves out, each a link to the table filtered to it (same quarter). */
function ClosedLinks({ counts, quarter }) {
  const items = [
    { life: 'ON_HOLD', label: 'พักไว้', always: true },
    { life: 'DORMANT', label: 'พักยาว', always: false },
    { life: 'CLOSED_LOST', label: 'เสียงาน', always: true },
    { life: 'CANCELLED', label: 'ยกเลิก', always: true },
  ].filter((item) => item.always || counts[item.life] > 0);
  return (
    <nav aria-label="งานที่พักไว้หรือปิดแล้ว" className="flex flex-wrap items-center gap-x-1 text-sm text-text-muted">
      {items.map((item, index) => (
        <span key={item.life} className="inline-flex items-center gap-1">
          {index > 0 ? <span aria-hidden="true">·</span> : null}
          <Link
            to={tableHref({ life: item.life }, quarter, currentQuarter())}
            className={`inline-flex items-center gap-1 rounded px-1 text-text-muted no-underline hover:text-text hover:underline focus-visible:underline ${CHIP_CLASS}`}
          >
            {item.label}{' '}<b className="font-bold tabular-nums">{counts[item.life]}</b>
          </Link>
        </span>
      ))}
      <Icon name="chevronRight" size={14} aria-hidden="true" />
    </nav>
  );
}

/** How many search hits outside the board to list before sending the reader to the table. */
const ELSEWHERE_LIMIT = 20;

/** Where a งาน that is not on this board stands, in a few words: paused, lost, closed, or finished in another quarter. */
function elsewhereState(ticket) {
  const life = ticket.lifecycle ?? 'ACTIVE';
  const state = life === 'ACTIVE' ? dealStageLabel(ticket.salesStage).label : dealLifecycleLabel(life).label;
  const finished = quarterLabel(quarterOf(ticket.finishedOn));
  return finished ? `${state} · จบ ${finished}` : state;
}

/**
 * Search covers every period (spec 0035): the งาน that match the search but are not on this quarter's board, each a
 * link to its page. They show only because they match the words typed.
 */
function FoundElsewhere({ tickets, tableLink }) {
  if (!tickets.length) return null;
  const shown = tickets.slice(0, ELSEWHERE_LIMIT);
  return (
    <section aria-label="งานที่ไม่อยู่บนบอร์ดนี้" className="grid gap-2 rounded-md border border-border bg-surface p-3.5 mobile:p-2.5">
      <h2 className="m-0 text-sm font-extrabold text-text">
        <span className="tabular-nums">{`ไม่อยู่บนบอร์ดนี้ ${tickets.length} งาน`}</span>
        <span className="font-normal text-text-muted"> · แสดงเพราะตรงกับคำค้นหา</span>
      </h2>
      <ul className="m-0 grid list-none gap-0 p-0">
        {shown.map((ticket) => (
          <li key={ticket.id} className="border-t border-border-subtle first:border-t-0">
            <Link
              to={`/tickets/${ticket.id}`}
              data-testid={`found-elsewhere-${ticket.id}`}
              className="flex min-h-11 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2 text-text no-underline hover:underline"
            >
              <span className="min-w-0 break-words text-sm font-bold">
                {ticket.title || ticket.projectName || ticket.customerName}
                <code className="ml-2 font-mono text-xs font-normal text-text-muted">{ticket.code}</code>
              </span>
              <span className="text-xs text-text-muted">{elsewhereState(ticket)}</span>
            </Link>
          </li>
        ))}
      </ul>
      {tickets.length > shown.length ? (
        <Link to={tableLink} className="text-sm font-bold text-primary">{`ดูอีก ${tickets.length - shown.length} งานในตาราง`}</Link>
      ) : null}
    </section>
  );
}

function AllDealsBoard({ user, showToast, onShowTable }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [quietOnly, setQuietOnly] = useState(false);
  const [creating, setCreating] = useState(false);
  const isPhone = useIsMobile();
  // A read-all flag holder with the sales role reads the team board too (the server admits her; she keeps her create button).
  const isTeam = user.role !== 'sales' || isOversightReader(user);
  const searchText = searchParams.get('q') ?? '';
  const searching = searchText.trim() !== '';
  const canCreate = ROLE_PERMISSIONS.canCreateTickets.includes(user.role);
  // spec 0035: the board opens on this quarter. A งาน not finished shows in every quarter; a finished one only in the
  // quarter it finished. The quarter lives in the URL so board ⇄ table and back keep it.
  const thisQuarter = currentQuarter();
  const quarter = quarterFromParams(searchParams, thisQuarter);

  // A rep's board is their own my-work board (the same rows งานของฉัน shows); managers and the CEO read every rep's
  // open deals from the team board. Both are SalesBoardRepository rows: value, quarter and quiet come from the server.
  const boardQuery = useQuery({
    queryKey: isTeam ? queryKeys.salesBoardTeamBoard(quarter) : queryKeys.salesBoardMyWork(quarter),
    queryFn: () => (isTeam ? api.salesBoard.teamBoard({ quarter }) : api.salesBoard.myWork({ quarter })),
    placeholderData: keepPreviousData,
  });
  // The พักไว้ / เสียงาน / ยกเลิก counts and the งานเก่า count come from the same ticket list (and cache entry) the table
  // renders for this quarter, so each count equals the rows its link opens.
  const range = useMemo(() => rangeFromParams(null, null), []);
  const ticketsQuery = useQuery({
    queryKey: queryKeys.ticketListByRange(range.from, range.to, 'project', quarter),
    queryFn: () => api.tickets.list({ movementFrom: range.from, movementTo: range.to, fold: 'project', period: quarter })
      .then((response) => ({ tickets: response.tickets || [], olderCount: response.olderCount ?? null })),
    placeholderData: keepPreviousData,
  });
  // Search covers every period: the whole list, read only once something is typed (the table's search shares it).
  const everyPeriodQuery = useQuery({
    queryKey: queryKeys.ticketListByRange(range.from, range.to, 'project'),
    queryFn: () => api.tickets.list({ movementFrom: range.from, movementTo: range.to, fold: 'project' })
      .then((response) => response.tickets || []),
    enabled: searching,
  });

  const allDeals = boardQuery.data?.board;
  const searched = useMemo(
    () => (allDeals ?? []).filter((deal) => boardDealMatches(deal, searchText)),
    [allDeals, searchText],
  );
  const shown = useMemo(() => sortByQuiet(quietOnly ? searched.filter((d) => d.quiet) : searched), [quietOnly, searched]);
  const elsewhere = useMemo(() => {
    if (!searching || !allDeals) return [];
    const onBoard = new Set(allDeals.map((d) => d.ticketId));
    return (everyPeriodQuery.data ?? []).filter((t) => !onBoard.has(t.id) && boardDealMatches(t, searchText));
  }, [allDeals, everyPeriodQuery.data, searchText, searching]);
  // The toggle's n is the quiet deals in the search results: exactly the cards pressing it shows.
  const quietCount = searched.filter((d) => d.quiet).length;
  const narrowed = quietOnly || searching;
  const counts = closedCounts(ticketsQuery.data?.tickets);
  const olderCount = ticketsQuery.data?.olderCount ?? 0;
  const olderHref = tableHref({ older: '1' }, quarter, thisQuarter);
  const finished = shown.filter((d) => d.finishedOn != null);
  const open = shown.filter((d) => d.finishedOn == null);

  const createMutation = useMutation({
    mutationFn: (payload) => api.tickets.create(payload),
    onSuccess: (response) => {
      setCreating(false);
      showToast('success', 'สร้างงานเรียบร้อย');
      queryClient.invalidateQueries({ queryKey: ['tickets'] });
      const id = response?.ticket?.summary?.id;
      if (id != null) navigate(`/tickets/${id}`);
    },
  });

  function setParam(key, value) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set(key, value); else next.delete(key);
      return next;
    }, { replace: true });
  }
  const setSearch = (value) => setParam('q', value);
  const setQuarter = (next) => setParam('quarter', next === thisQuarter ? '' : next);

  function showEverything() {
    setQuietOnly(false);
    setSearch('');
  }

  const subtitle = boardQuery.isError && !allDeals ? 'โหลดงานไม่สำเร็จ'
    : allDeals
      ? `${quarterLabel(quarter)} · ${shown.length} งาน · กำลังดำเนินการ ${open.length} · ส่งของครบแล้ว ${finished.length} · มูลค่างานที่เปิดอยู่ ${totalLabel(sumValue(open), otherCurrencyTotals(open))}`
      : 'กำลังโหลดงาน…';

  const createSheet = creating ? (
    <TicketCreateModal
      user={user}
      onClose={() => setCreating(false)}
      onSubmit={async (payload) => {
        try {
          await createMutation.mutateAsync(payload);
        } catch (error) {
          showToast('error', error?.message || 'สร้างงานไม่สำเร็จ');
          throw error;
        }
      }}
    />
  ) : null;
  const foundElsewhere = <FoundElsewhere tickets={elsewhere} tableLink={tableHref({ q: searchText.trim() }, quarter, thisQuarter)} />;

  if (isPhone && allDeals) {
    return (
      <PageStack>
        <PhoneDealList
          deals={searched}
          searchText={searchText}
          onSearch={setSearch}
          canCreate={canCreate}
          onCreate={() => setCreating(true)}
          quarter={quarter}
          onQuarter={setQuarter}
          olderCount={olderCount}
          olderHref={olderHref}
          foundElsewhere={foundElsewhere}
          closedLinks={<ClosedLinks counts={counts} quarter={quarter} />}
        />
        {createSheet}
      </PageStack>
    );
  }

  return (
    <PageStack>
      <PageHeader
        title="งานทั้งหมด"
        subtitle={subtitle}
        subtitleClassName="tabular-nums"
        actionsClassName="mobile:grid mobile:w-full mobile:grid-cols-2 mobile:gap-2 [&>*:only-child]:mobile:col-span-2"
        actions={(
          <>
            <Button type="button" variant="secondary" onClick={onShowTable}>
              <Icon name="menu" size={16} />
              ตาราง
            </Button>
            {canCreate ? (
              <Button type="button" onClick={() => setCreating(true)}>
                <Icon name="plus" size={16} />
                งานใหม่
              </Button>
            ) : null}
          </>
        )}
      />

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <QuarterStepper value={quarter} onChange={setQuarter} />
        <label className="relative flex w-72 max-w-full items-center mobile:w-full">
          <span className="sr-only">ค้นหางาน</span>
          <Icon name="search" size={16} className="pointer-events-none absolute left-3 text-icon-muted" aria-hidden="true" />
          <input
            type="search"
            aria-label="ค้นหางาน"
            placeholder="ค้นทุกช่วงเวลา: โครงการ ลูกค้า ผู้ออกแบบ"
            value={searchText}
            onChange={(event) => setSearch(event.target.value)}
            className="min-h-[38px] w-full rounded-md border border-border-input bg-surface py-1.5 pl-9 pr-3 text-sm text-text placeholder:text-text-faint focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary mobile:min-h-11 mobile:text-base"
          />
        </label>
        <Button
          type="button"
          size="sm"
          variant={quietOnly ? 'primary' : 'secondary'}
          aria-pressed={quietOnly}
          className={CHIP_CLASS}
          onClick={() => setQuietOnly((on) => !on)}
        >
          {`เฉพาะงานเงียบ ${quietCount}`}
        </Button>
        <span className="flex-1 mobile:hidden" aria-hidden="true" />
        {olderCount > 0 ? (
          <Link to={olderHref} className={`inline-flex items-center gap-1 text-sm font-bold text-primary no-underline hover:underline ${CHIP_CLASS}`}>
            <span className="tabular-nums">{`งานเก่า ${olderCount} งาน`}</span>
            <Icon name="chevronRight" size={14} aria-hidden="true" />
          </Link>
        ) : null}
        <ClosedLinks counts={counts} quarter={quarter} />
      </div>
      <p className="m-0 -mt-2 text-xs text-text-muted">งานที่ยังไม่จบจะแสดงเสมอ แม้เริ่มก่อนไตรมาสนี้ · งานที่จบแล้วอยู่ในไตรมาสที่จบ</p>

      <section aria-label="บอร์ดงานทั้งหมด" className="min-w-0 rounded-md border border-border bg-surface p-3.5 mobile:p-2.5">
        {boardQuery.isError && !allDeals ? (
          // Fails soft (e.g. a backend image that predates /api/sales/team-board): say so, retry, or use the table,
          // which reads the ticket list and does not depend on the board endpoint.
          <div role="alert" className="flex flex-wrap items-center gap-3 px-1 py-2">
            <p className="m-0 text-sm font-bold text-danger">โหลดบอร์ดไม่สำเร็จ ลองอีกครั้ง หรือดูแบบตาราง</p>
            <span className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" size="sm" className={CHIP_CLASS} onClick={() => boardQuery.refetch()}>
                <Icon name="refresh" size={14} />
                ลองอีกครั้ง
              </Button>
              <Button type="button" size="sm" className={CHIP_CLASS} onClick={onShowTable}>
                <Icon name="menu" size={14} />
                เปิดแบบตาราง
              </Button>
            </span>
          </div>
        ) : !allDeals ? (
          <div className="grid gap-2" role="status" aria-busy="true" aria-label="กำลังโหลดงานทั้งหมด">
            <Skeleton height={36} />
            <Skeleton height={36} />
          </div>
        ) : (
          narrowed && shown.length === 0 ? (
            <div className="grid justify-items-start gap-2 px-1 py-6">
              <p className="m-0 text-sm font-bold text-text">
                {searching && searched.length === 0
                  ? `ไม่พบงานบนบอร์ดนี้ที่ตรงกับ “${searchText.trim()}”`
                  : 'ไม่มีงานในตัวกรองนี้'}
              </p>
              <Button type="button" variant="secondary" size="sm" className={CHIP_CLASS} onClick={showEverything}>
                แสดงงานทั้งหมด
              </Button>
            </div>
          ) : (
            <DealBoard
              deals={shown}
              showOwner={isTeam}
              columnLimit={8}
              olderDelivered={{ count: boardQuery.data?.olderFinished ?? 0, to: olderHref }}
            />
          )
        )}
      </section>
      {foundElsewhere}
      {createSheet}
    </PageStack>
  );
}
