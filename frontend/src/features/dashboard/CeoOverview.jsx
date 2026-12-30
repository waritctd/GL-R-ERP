import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { buttonVariants } from '../../components/common/Button.jsx';
import { cn } from '../../utils/cn.js';
import { api } from '../../api/index.js';
import { listAllTickets } from '../../api/listAllTickets.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Icon } from '../../components/common/Icon.jsx';
import { DeskHead } from '../../components/common/desk.jsx';
import { PageStack, Panel } from '../../components/common/Layout.jsx';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { bangkokMonthStartIso, bangkokTodayIso, formatMoney, formatThaiDate, greetingName } from '../../utils/format.js';
import { isManualKind } from '../commissions/commissionRecord.js';
import { WorklistGroup, WorklistTotal, failed } from './dashboardParts.jsx';
import { InsightLanding, LandingTop } from './InsightSwitch.jsx';
import { SALES_ENABLED } from '../../app/features.js';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { PhoneLanding, PhoneWorklist } from './ExecPhone.jsx';
import { PhoneCard, PhoneSection, PHONE_BTN, PHONE_PAD } from '../../components/common/phone.jsx';
import { UnmatchedReceiptsSummary } from '../salesBoard/UnmatchedReceipts.jsx';
import { monthLabel } from './insight/erpFormat.js';
import { useSalesErp } from './insight/erpPanels.jsx';
import { AgingPanel, CeoKpis, ExpectedPanel, OpsStrip, SignalsPanel, SixMonthsPanel, StagePanel, TeamTable } from './CeoPanels.jsx';
import { buildSignals, headlines, monthProgress, paceOf, requestedOf, teamRows, waitOf } from './ceoFigures.js';

/** CEO exec-cockpit landing (plan: docs/agent-handoffs/valiant-watching-map.md "6. Every row here deep-links to
 * the real page that owns the mutation — this component never calls an approve/verify/decide endpoint itself
 * (see docs/role-scoped-views.md "never duplicate a mutation"). */

// Step 3 (CEO Selling Price Decision): a pricing request is CEO-actionable in either of these two statuses —
// see pricingRequestMeta.js's ALLOWED_TRANSITIONS.
const CEO_PRICE_STATUSES = ['READY_FOR_CEO_REVIEW', 'CEO_REVIEWING'];

// Mirrors CommissionPage.jsx's local `kindLabel` (not exported) — duplicated here in miniature since the
// worklist row only needs a short label, not the full calc-breakdown view.
const COMMISSION_KIND_LABELS = {
  SALE: 'ค่าคอมขาย',
  ADJUSTMENT: 'ปรับปรุง/รับช่วงงาน',
  MANAGER: 'ค่าคอมผู้จัดการ/ทีม',
  STOCK_BONUS: 'โบนัสขายสต็อก',
  INCENTIVE: 'Incentive ตามเป้า',
};

function commissionKindLabel(kind) {
  return COMMISSION_KIND_LABELS[kind] ?? 'ค่าคอม';
}

function formatWorkDate(value) {
  if (!value) return '-';
  const date = new Date(`${value}T00:00:00+07:00`);
  if (Number.isNaN(date.getTime())) return '-';
  return new Intl.DateTimeFormat('th-TH', {
    dateStyle: 'medium',
    timeZone: 'Asia/Bangkok',
  }).format(date);
}

// Group header dot + the page the group's "ดูทั้งหมด" / "อีก N รายการ" open. Price takes the
// override colour so the CEO's own pricing decision stands out from the approvals below it.
const GROUP_META = {
  price: { label: 'ตั้งราคา', dot: 'bg-override', to: '/pricing-requests' },
  close: { label: 'ตรวจปิดงาน', dot: 'bg-success', to: '/tickets' },
  commission: {
    label: 'ค่าคอมมิชชัน',
    sub: 'ผู้จัดการอนุมัติแล้ว',
    dot: 'bg-primary',
    to: '/commissions?view=pending',
  },
  ot: { label: 'OT', dot: 'bg-warning', to: '/employee-requests?tab=ot' },
  leave: { label: 'ลา', dot: 'bg-text-muted', to: '/leave' },
};

const CEO_TITLE = 'ภาพรวมผู้บริหาร';

/** Landing page: today's worklist, or (?view=insight) the sales-analytics snapshot. */
export function CeoOverview(props) {
  return (
    <InsightLanding title={CEO_TITLE} user={props.user} showToast={props.showToast} renderToday={(switcher, panelProps) => <CeoToday {...props} switcher={switcher} panelProps={panelProps} />} />
  );
}

function CeoToday({ user, employee, dashboardSummary, switcher, panelProps }) {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const onOpen = useCallback((to) => navigate(to), [navigate]);

  // Shares the same cache entries PricingRequestQueuePage
  // already populate for a CEO session — one company-wide fetch each, no
  // per-row detail calls (see the tickets.list() mock-parity note below for
  // why that matters for the close-verify worklist).
  const ticketsQuery = useQuery({ queryKey: queryKeys.ticketList(''), queryFn: () => listAllTickets({}) });
  // Everything below the worklist: the CEO-only figures, the live sales figures and the team's board.
  const ceoQuery = useQuery({ queryKey: queryKeys.ceoDashboard(), queryFn: () => api.dashboard.ceo(), staleTime: 60_000 });
  const erpQuery = useSalesErp();
  const teamQuery = useQuery({ queryKey: queryKeys.salesBoardTeam(), queryFn: () => api.salesBoard.teamOverview(), enabled: SALES_ENABLED });
  const pricingQueueQuery = useQuery({
    queryKey: queryKeys.pricingRequestQueue({ activeOnly: true }),
    queryFn: () => api.pricingRequests.queue({ activeOnly: true }).then((r) => r.items ?? []),
  });
  // The CEO's commission queue is what the approval page shows (ApprovalBoard): SALE records from
  // pending-approval (MANAGER_APPROVED, any month) plus this round's manual entries, which are
  // inserted MANAGER_APPROVED and so never appear in pending-approval.
  const pendingCommissionsQuery = useQuery({
    queryKey: queryKeys.commissionsPendingApproval(),
    // Cached as the endpoint returns it ({commission, ticketCode, …} entries), the same shape the
    // sales-manager landing stores under this key; the CEO's view of it is derived below.
    queryFn: () => api.commissions.pendingApproval().then((r) => r.commissions ?? []),
  });
  const thisMonth = bangkokMonthStartIso().slice(0, 7);
  const manualCommissionsQuery = useQuery({
    queryKey: queryKeys.commissionsList(thisMonth),
    // The month's records as returned (this key is "every record for the month"); filtered below.
    queryFn: () => api.commissions.list({ payrollMonth: thisMonth }).then((r) => r.commissions ?? []),
  });
  // Two bounded, status-filtered fetches (both params are real/optional on OvertimeController) instead of one
  // unbounded all-history fetch.
  const otManagerApprovedQuery = useQuery({
    queryKey: queryKeys.overtimeRequests({ status: 'MANAGER_APPROVED' }),
    queryFn: () => api.overtime.list({ status: 'MANAGER_APPROVED' }).then((r) => r.requests ?? []),
  });
  const otSubmittedQuery = useQuery({
    queryKey: queryKeys.overtimeRequests({ status: 'SUBMITTED' }),
    queryFn: () => api.overtime.list({ status: 'SUBMITTED' }).then((r) => r.requests ?? []),
  });
  const leaveSubmittedQuery = useQuery({
    queryKey: queryKeys.leaveRequests({ status: 'SUBMITTED' }),
    queryFn: () => api.leave.list({ status: 'SUBMITTED' }).then((r) => r.requests ?? []),
  });

  // A source that is still loading is null: its group shows its own skeleton while the rest
  // of the page is already on screen (no all-or-nothing gate).
  const tickets = ticketsQuery.data ?? null;
  const pricingQueue = pricingQueueQuery.data ?? null;
  const commissions = useMemo(() => {
    if (!pendingCommissionsQuery.data || !manualCommissionsQuery.data) return null;
    const sale = pendingCommissionsQuery.data.map((entry) => entry.commission);
    const manual = manualCommissionsQuery.data.filter((c) => isManualKind(c.kind) && c.status === 'MANAGER_APPROVED');
    const seen = new Set();
    return [...sale, ...manual].filter((c) => !seen.has(c.id) && seen.add(c.id));
  }, [pendingCommissionsQuery.data, manualCommissionsQuery.data]);
  const otManagerApproved = otManagerApprovedQuery.data ?? null;
  const otSubmitted = otSubmittedQuery.data ?? null;
  const leaveSubmitted = leaveSubmittedQuery.data ?? null;

  // ── ราคา: PricingRequest at READY_FOR_CEO_REVIEW / CEO_REVIEWING ──────────
  const priceApprovalRows = useMemo(() => pricingQueue?.filter((pr) => CEO_PRICE_STATUSES.includes(pr.status)), [pricingQueue]);

  // ปิดงาน: ฝ่ายบัญชี already confirmed close-ready, CEO has not verified ── Mirrors TicketService.verifyClose's
  // own precondition (closeConfirmedAt != null, deal still ACTIVE/not yet closed) — see the mock-parity comment
  // on tickets.list() in mockApi.js for why this field is safe to read here.
  const closeVerifyRows = useMemo(
    () => tickets?.filter((t) => (t.lifecycle ?? 'ACTIVE') === 'ACTIVE' && t.status !== 'closed' && t.closeConfirmedAt),
    [tickets],
  );

  // ── ค่าคอม: MANAGER_APPROVED, awaiting the CEO's own final step ───────────
  const commissionRows = commissions;

  // OT: MANAGER_APPROVED (normal 2-step chain) PLUS SUBMITTED requests with no manager stage at all — the
  // employee's ฝ่าย has no ผู้จัดการ, or they are one themselves. Keyed off the server's own
  // `hasManagerApprover`, which is the same expression OvertimeService.approve() routes on.
  const otDirectToCeo = useMemo(() => otSubmitted?.filter((r) => r.hasManagerApprover === false), [otSubmitted]);
  const otRows = useMemo(() => (otManagerApproved && otDirectToCeo ? [...otManagerApproved, ...otDirectToCeo] : null), [otManagerApproved, otDirectToCeo]);

  // ลา: SUBMITTED, all of it. This used to filter to `managerEmployeeId === user.employeeId` on the premise that
  // canReviewLeave only ever granted hr, or the employee's literal FK manager -- so a CEO-reviewable leave
  // request was by definition one whose manager FK was the CEO.
  const leaveRows = leaveSubmitted;

  const ceo = ceoQuery.data ?? null;
  const erp = erpQuery.data ?? null;
  const team = teamQuery.data ?? null;
  const today = ceo?.today ?? bangkokTodayIso();
  const progress = monthProgress(today);
  const pace = paceOf(dashboardSummary?.cashReceivedThisMonth, team?.cash?.forecast, today);
  const stateOf = (...queries) => (queries.some(failed) ? 'failed' : queries.every((q) => q.data !== undefined) ? 'ready' : 'loading');
  const signals = buildSignals({ E: erp, team, ceo, today });
  const reps = teamRows(erp, team);
  const month = monthLabel(today.slice(0, 7), false);

  // A pricing request and a close carry the งาน's own value, read from the ticket list.
  const ticketValue = useMemo(() => new Map((tickets ?? []).map((t) => [t.id, Number(t.amountPayable) > 0 ? formatMoney(t.amountPayable) : null])), [tickets]);

  // ── the cross-domain worklist: one group per source, in money-blocking order. Each group is
  // null (loading) until its own query lands. ─────────────────────────────────────────────
  const priceGroup = useMemo(
    () =>
      priceApprovalRows?.map((pr) => ({
        testId: `worklist-row-price-${pr.id}`,
        entity: pr.customerName || pr.ticketCode || pr.requestCode,
        meta: [pr.requestCode, pr.ticketCode].filter(Boolean).join(' · '),
        amount: ticketValue.get(pr.ticketId) ?? null,
        wait: requestedOf(pr.submittedAt ?? pr.createdAt, today),
        ctaLabel: 'ตั้งราคา',
        to: `/pricing-requests/${pr.id}`,
      })) ?? null,
    [priceApprovalRows, ticketValue, today],
  );
  const closeGroup = useMemo(
    () =>
      closeVerifyRows?.map((t) => ({
        testId: `worklist-row-close-${t.id}`,
        entity: t.customerName || t.title || t.code,
        meta: [t.code, t.closeConfirmedByName ? `ยืนยันโดย ${t.closeConfirmedByName}` : null].filter(Boolean).join(' · '),
        amount: ticketValue.get(t.id) ?? null,
        wait: waitOf(t.closeConfirmedAt, today),
        ctaLabel: 'ตรวจปิดงาน',
        to: `/tickets/${t.id}`,
      })) ?? null,
    [closeVerifyRows, ticketValue, today],
  );
  // Commission is ONE row: every rep once (however many records wait) plus the kinds involved.
  const commissionGroup = useMemo(() => {
    if (!commissionRows) return null;
    if (commissionRows.length === 0) return [];
    const reps = [...new Set(commissionRows.map((c) => c.salesRepName || `พนักงาน #${c.salesRepId}`))];
    // The oldest one waiting; a manual entry has no manager step, so it waits from the day it was entered.
    const oldest = commissionRows.map((c) => c.managerApprovedAt ?? c.createdAt).filter(Boolean).sort()[0];
    const kinds = [...new Set(commissionRows.map((c) => commissionKindLabel(c.kind)))];
    return [
      {
        testId: 'worklist-row-commission',
        entity: reps.join(', '),
        meta: kinds.join(' · '),
        wait: waitOf(oldest, today),
        ctaLabel: 'เปิดหน้าอนุมัติ',
        to: '/commissions?view=pending',
      },
    ];
  }, [commissionRows, today]);
  const otGroup = useMemo(
    () =>
      otRows?.map((r) => ({
        testId: `worklist-row-ot-${r.id}`,
        entity: r.employeeName || r.employeeCode || `พนักงาน #${r.employeeId}`,
        meta: formatWorkDate(r.workDate),
        wait: waitOf(r.managerApprovedAt ?? r.requestedAt, today),
        ctaLabel: 'อนุมัติ',
        to: '/employee-requests?tab=ot',
      })) ?? null,
    [otRows, today],
  );
  const leaveGroup = useMemo(
    () =>
      leaveRows?.map((r) => ({
        testId: `worklist-row-leave-${r.id}`,
        entity: r.employeeName || r.employeeCode || `พนักงาน #${r.employeeId}`,
        meta: [r.leaveTypeNameTh, r.startDate && r.endDate ? `${formatWorkDate(r.startDate)} - ${formatWorkDate(r.endDate)}` : null]
          .filter(Boolean)
          .join(' · '),
        wait: waitOf(r.requestedAt, today),
        ctaLabel: 'อนุมัติ',
        to: '/leave',
      })) ?? null,
    [leaveRows, today],
  );

  const groups = [
    ['price', priceGroup, priceGroup?.length ?? 0, failed(pricingQueueQuery)],
    ['close', closeGroup, closeGroup?.length ?? 0, failed(ticketsQuery)],
    ['commission', commissionGroup, commissionRows?.length ?? 0, failed(pendingCommissionsQuery) || failed(manualCommissionsQuery)],
    ['ot', otGroup, otGroup?.length ?? 0, failed(otManagerApprovedQuery) || failed(otSubmittedQuery)],
    ['leave', leaveGroup, leaveGroup?.length ?? 0, failed(leaveSubmittedQuery)],
  ];
  const total = groups.reduce((sum, [, , count]) => sum + count, 0);
  // A source is settled once it has rows or has failed; the total badge waits for all of them,
  // since a partial sum would read as the real figure.
  const settled = groups.map(([, rows, , failed]) => rows !== null || failed);
  const allLoaded = settled.every(Boolean);
  const allEmpty = groups.every(([, , count, failed]) => count === 0 && !failed);
  // Until the first source settles there is nothing to place a group around, so one panel-level
  // skeleton stands in; after that each group loads (and shows its own skeleton) independently.
  const anyLoaded = settled.some(Boolean);

  const greeting = `สวัสดี, ${greetingName(employee?.nickName || employee?.nameTh || user?.name)}`;
  const summaryLine = [allLoaded ? `รอคุณตัดสินใจ ${total} รายการ` : null, ...headlines({ pace, receivables: ceo?.receivables })].filter(Boolean).join(' · ') || greeting;
  const passed = `ผ่านไปแล้ว ${progress.day} จาก ${progress.days} วันของเดือน`;
  const priceCount = priceGroup?.length ?? 0;

  const kpis = <CeoKpis summary={dashboardSummary} E={erp} team={team} ceo={ceo} pace={pace} sales={SALES_ENABLED} day={progress.day} />;
  const signalsPanel = SALES_ENABLED ? <SignalsPanel signals={signals} state={stateOf(erpQuery, teamQuery, ceoQuery)} /> : null;
  const stagePanel = SALES_ENABLED ? <StagePanel E={erp} state={stateOf(erpQuery)} /> : null;
  const sixMonthsPanel = <SixMonthsPanel E={erp} ceo={ceo} state={stateOf(erpQuery, ceoQuery)} />;
  const expectedPanel = <ExpectedPanel ceo={ceo} state={stateOf(ceoQuery)} />;
  const agingPanel = <AgingPanel ceo={ceo} state={stateOf(ceoQuery)} />;
  const teamTable = SALES_ENABLED ? <><TeamTable rows={reps} month={month} state={stateOf(erpQuery, teamQuery)} /><UnmatchedReceiptsSummary /></> : null;
  const opsStrip = <OpsStrip ceo={ceo} E={erp} summary={dashboardSummary} />;

  if (isMobile) {
    const PILL = { price: ['info', 'ตั้งราคา'], close: ['ok', 'ตรวจปิดงาน'], commission: ['info', 'เปิดหน้าอนุมัติ'], ot: ['info', 'อนุมัติ'], leave: ['info', 'อนุมัติ'] };
    const phoneGroups = groups.filter(([, rows, count, isFailed]) => isFailed || rows === null || count > 0).map(([key, rows, count, isFailed]) => ({
      key, label: GROUP_META[key].label, sub: GROUP_META[key].sub, count, failed: isFailed, to: GROUP_META[key].to,
      pill: PILL[key][0], rows: rows?.map((r) => ({ ...r, cta: PILL[key][1] })) ?? null,
    }));
    return (
      <PhoneLanding title={CEO_TITLE} switcher={switcher} subtitle={`${formatThaiDate(today)} · ${passed}`}>
        <div className="grid gap-4" {...panelProps}>
          <PhoneSection title="รอคุณตัดสินใจ" meta={allLoaded ? `รวม ${total} รายการ` : null}>
            {!anyLoaded ? <PhoneCard className={PHONE_PAD} role="status" aria-busy="true"><Skeleton height={36} /></PhoneCard> : allLoaded && allEmpty ? (
              <PhoneCard className={PHONE_PAD}><span className="text-md font-bold text-text-muted">ไม่มีรายการที่รอการตัดสินใจจากคุณตอนนี้</span></PhoneCard>
            ) : <PhoneWorklist groups={phoneGroups} onOpen={onOpen} />}
            {phoneGroups.some((g) => g.key === 'price') ? (
              <Link to={GROUP_META.price.to} className="inline-flex min-h-11 items-center justify-self-start px-1 text-phone-md font-bold text-link no-underline">ดูทั้งหมด (ตั้งราคา) →</Link>
            ) : null}
          </PhoneSection>
          {kpis}
          {signalsPanel}
          {sixMonthsPanel}
          {expectedPanel}
          {agingPanel}
          {stagePanel}
          {teamTable}
          {opsStrip}
          <Link to="/tickets" className={cn(buttonVariants({ variant: 'secondary' }), PHONE_BTN, 'no-underline')}>งานทั้งหมด</Link>
        </div>
      </PhoneLanding>
    );
  }

  return (
    <PageStack>
      <LandingTop switcher={switcher} note={passed} />
      <PageStack {...panelProps}>
      <DeskHead title={CEO_TITLE} sub={summaryLine}>
        {priceCount > 0 ? <Link to={GROUP_META.price.to} className={cn(buttonVariants({ variant: 'primary' }), 'no-underline')}>ตั้งราคา {priceCount} รายการ</Link> : null}
        <Link to="/tickets" className={cn(buttonVariants({ variant: 'secondary' }), 'no-underline')}>งานทั้งหมด</Link>
      </DeskHead>

      {kpis}

      <div className="grid items-start gap-[18px] grid-cols-[1.6fr_1fr] nav-drawer:grid-cols-1">
        <Panel
          flush
          title="รอคุณตัดสินใจ"
          actions={
            allLoaded ? (
              <WorklistTotal total={total} />
            ) : null
          }
        >
          {!anyLoaded ? (
            <div className="grid gap-2 px-5 py-4 mobile:px-3.5" role="status" aria-busy="true" aria-label="กำลังโหลดรายการที่รอคุณตัดสินใจ">
              <Skeleton width="30%" height={14} />
              <Skeleton height={36} />
              <Skeleton height={36} />
            </div>
          ) : allLoaded && allEmpty ? (
            <div className="flex items-center gap-3 px-5 py-4 text-text-muted">
              <Icon name="check" size={18} />
              <span className="text-sm font-bold">ไม่มีรายการที่รอการตัดสินใจจากคุณตอนนี้</span>
            </div>
          ) : (
            groups.map(([key, rows, count, isFailed]) => (
              <WorklistGroup
                key={key}
                groupKey={key}
                label={GROUP_META[key].label}
                dot={GROUP_META[key].dot}
                override={key === 'price'}
                summary={GROUP_META[key].sub ? `${count} รายการ · ${GROUP_META[key].sub}` : `${count} รายการ`}
                rows={rows}
                count={count}
                failed={isFailed}
                to={GROUP_META[key].to}
                onOpen={onOpen}
              />
            ))
          )}
        </Panel>

        <div className="grid gap-[18px]">
          {signalsPanel}
          {stagePanel}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-[18px] nav-drawer:grid-cols-1">
        {sixMonthsPanel}
        {expectedPanel}
        {agingPanel}
      </div>

      {teamTable}
      {opsStrip}
      </PageStack>
    </PageStack>
  );
}
