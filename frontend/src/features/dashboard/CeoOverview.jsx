import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { buttonVariants } from '../../components/common/Button.jsx';
import { cn } from '../../utils/cn.js';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Icon } from '../../components/common/Icon.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { PageStack, Panel } from '../../components/common/Layout.jsx';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { bangkokMonthStartIso, formatMoney, formatThaiDate, greetingName } from '../../utils/format.js';
import { isManualKind } from '../commissions/commissionRecord.js';
import { Figure, WorklistGroup, WorklistTotal, failed } from './dashboardParts.jsx';
import { defaultRange } from '../tickets/movementRange.js';
import { TeamMovementPanel } from './TeamMovementPanel.jsx';
import { InsightLanding } from './InsightSwitch.jsx';
import { SALES_ENABLED } from '../../app/features.js';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { PhoneFigures, PhoneLanding, PhoneWorklist } from './ExecPhone.jsx';
import { PhoneCard, PhoneKv, PhonePill, PhoneSection, PHONE_BTN, PHONE_PAD } from '../../components/common/phone.jsx';
import { TeamOverview } from '../salesBoard/TeamOverview.jsx';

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
  // The team-movement panel reads the same list with the default 7-day range (server flags per row).
  const teamRange = useMemo(() => defaultRange(), []);
  const ticketsQuery = useQuery({
    queryKey: queryKeys.ticketListByRange(teamRange.from, teamRange.to),
    queryFn: () => api.tickets.list({ movementFrom: teamRange.from, movementTo: teamRange.to })
      .then((r) => (Array.isArray(r) ? r : (r?.tickets ?? []))),
  });
  // The panel reads one row per project (like the list it links to); the close-verify worklist below stays per order.
  const projectTicketsQuery = useQuery({
    queryKey: queryKeys.ticketListByRange(teamRange.from, teamRange.to, 'project'),
    queryFn: () => api.tickets.list({ movementFrom: teamRange.from, movementTo: teamRange.to, fold: 'project' })
      .then((r) => r?.tickets ?? []),
  });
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

  // ── ผลบริษัทเดือนนี้: เงินรับแล้ว / ค้างรับ / ยอดคาดการณ์ come from /api/dashboard/summary (server
  // totals; เกินกำหนดชำระ is the sum of the deal list's overdue flags, counted on the server). ────
  const outstanding = dashboardSummary?.financeOutstanding;
  const forecast = dashboardSummary?.forecastValue;
  const cashReceived = dashboardSummary?.cashReceivedThisMonth;
  const overdue = dashboardSummary?.overdueOutstanding;
  const headcountActive = dashboardSummary?.headcount?.active ?? null;
  const lateToday = dashboardSummary?.attendance?.lateToday ?? null;

  // ── ยอดตามทีม/ฝ่าย: this month's cash received split per sales rep, served by the dashboard
  // summary (cashReceivedByRep; its rows add up to เงินรับแล้ว). Tickets carry no divisionId and
  // employees.list() is hr-only, so a division breakdown is not derivable for the CEO. No target/
  // quota field exists, so bars are sized relative to this month's top rep, never against a quota.
  const repBreakdown = useMemo(
    () =>
      [...(dashboardSummary?.cashReceivedByRep ?? [])]
        .map((row) => ({ name: row.repName, amount: Number(row.amount) || 0 }))
        .sort((a, b) => b.amount - a.amount),
    [dashboardSummary?.cashReceivedByRep],
  );
  const repBreakdownMax = repBreakdown.reduce((max, row) => Math.max(max, row.amount), 0);

  // ── the cross-domain worklist: one group per source, in money-blocking order. Each group is
  // null (loading) until its own query lands. ─────────────────────────────────────────────
  const priceGroup = useMemo(
    () =>
      priceApprovalRows?.map((pr) => ({
        testId: `worklist-row-price-${pr.id}`,
        entity: pr.customerName || pr.ticketCode || pr.requestCode,
        meta: [pr.requestCode, pr.ticketCode].filter(Boolean).join(' · '),
        ctaLabel: 'ตั้งราคา',
        to: `/pricing-requests/${pr.id}`,
      })) ?? null,
    [priceApprovalRows],
  );
  const closeGroup = useMemo(
    () =>
      closeVerifyRows?.map((t) => ({
        testId: `worklist-row-close-${t.id}`,
        entity: t.customerName || t.title || t.code,
        meta: [t.code, t.closeConfirmedByName ? `ยืนยันโดย ${t.closeConfirmedByName}` : null].filter(Boolean).join(' · '),
        ctaLabel: 'ตรวจปิดงาน',
        to: `/tickets/${t.id}`,
      })) ?? null,
    [closeVerifyRows],
  );
  // Commission is ONE row: every rep once (however many records wait) plus the kinds involved.
  const commissionGroup = useMemo(() => {
    if (!commissionRows) return null;
    if (commissionRows.length === 0) return [];
    const reps = [...new Set(commissionRows.map((c) => c.salesRepName || `พนักงาน #${c.salesRepId}`))];
    const kinds = [...new Set(commissionRows.map((c) => commissionKindLabel(c.kind)))];
    return [
      {
        testId: 'worklist-row-commission',
        entity: reps.join(', '),
        meta: kinds.join(' · '),
        ctaLabel: 'เปิดหน้าอนุมัติ',
        to: '/commissions?view=pending',
      },
    ];
  }, [commissionRows]);
  const otGroup = useMemo(
    () =>
      otRows?.map((r) => ({
        testId: `worklist-row-ot-${r.id}`,
        entity: r.employeeName || r.employeeCode || `พนักงาน #${r.employeeId}`,
        meta: formatWorkDate(r.workDate),
        ctaLabel: 'อนุมัติ',
        to: '/employee-requests?tab=ot',
      })) ?? null,
    [otRows],
  );
  const leaveGroup = useMemo(
    () =>
      leaveRows?.map((r) => ({
        testId: `worklist-row-leave-${r.id}`,
        entity: r.employeeName || r.employeeCode || `พนักงาน #${r.employeeId}`,
        meta: [r.leaveTypeNameTh, r.startDate && r.endDate ? `${formatWorkDate(r.startDate)} - ${formatWorkDate(r.endDate)}` : null]
          .filter(Boolean)
          .join(' · '),
        ctaLabel: 'อนุมัติ',
        to: '/leave',
      })) ?? null,
    [leaveRows],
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

  const today = formatThaiDate(new Date().toISOString());
  const greeting = `สวัสดี, ${greetingName(employee?.nickName || employee?.nameTh || user?.name)}`;
  const money = (value) => (value == null ? '—' : formatMoney(value));

  if (isMobile) {
    const PILL = { price: ['info', 'ตั้งราคา'], close: ['ok', 'ตรวจปิดงาน'], commission: ['info', 'เปิดหน้าอนุมัติ'], ot: ['info', 'อนุมัติ'], leave: ['info', 'อนุมัติ'] };
    const phoneGroups = groups.filter(([, rows, count, isFailed]) => isFailed || rows === null || count > 0).map(([key, rows, count, isFailed]) => ({
      key, label: GROUP_META[key].label, sub: GROUP_META[key].sub, count, failed: isFailed, to: GROUP_META[key].to,
      pill: PILL[key][0], rows: rows?.map((r) => ({ ...r, cta: PILL[key][1] })) ?? null,
    }));
    return (
      <PhoneLanding title={CEO_TITLE} switcher={switcher} subtitle={`${greeting} · ${today}`}>
        <div className="grid gap-4" {...panelProps}>
          <PhoneSection title="รอคุณตัดสินใจ" meta={allLoaded ? `รวม ${total} รายการ` : null}>
            {!anyLoaded ? <PhoneCard className={PHONE_PAD} role="status" aria-busy="true"><Skeleton height={36} /></PhoneCard> : allLoaded && allEmpty ? (
              <PhoneCard className={PHONE_PAD}><span className="text-md font-bold text-text-muted">ไม่มีรายการที่รอการตัดสินใจจากคุณตอนนี้</span></PhoneCard>
            ) : <PhoneWorklist groups={phoneGroups} onOpen={onOpen} />}
            {phoneGroups.some((g) => g.key === 'price') ? (
              <Link to={GROUP_META.price.to} className="inline-flex min-h-11 items-center justify-self-start px-1 text-phone-md font-bold text-link no-underline">ดูทั้งหมด (ตั้งราคา) →</Link>
            ) : null}
          </PhoneSection>
          <PhoneSection title="ผลบริษัทเดือนนี้">
            <PhoneFigures figures={[
              { lead: true, label: 'เงินรับแล้ว (เดือนนี้)', value: money(cashReceived), caption: 'เงินที่บัญชียืนยันรับแล้ว' },
              { label: 'ค้างรับ', value: money(outstanding), caption: 'ยอดคงค้างรวม (หน้าการเงิน)' },
              { label: 'เกินกำหนดชำระ', value: money(overdue), caption: 'งานที่เลยกำหนดชำระ', danger: true, tag: overdue > 0 ? <PhonePill tone="bad">ต้องตาม</PhonePill> : null },
              { label: 'ยอดคาดการณ์', value: money(forecast), caption: 'งานที่ยังไม่ได้รับคำสั่งซื้อ' },
            ]} />
          </PhoneSection>
          <TeamMovementPanel deals={projectTicketsQuery.data ?? null} orders={ticketsQuery.data ?? null} ordersFailed={failed(ticketsQuery)} range={teamRange} />
          {SALES_ENABLED ? <Link to="?view=report" className={cn(buttonVariants({ variant: 'secondary' }), PHONE_BTN, 'no-underline')}>ดูภาพรวมทีมขาย</Link> : null}
          <PhoneSection title="เงินรับตามพนักงานขาย" meta="เทียบกับคนที่ยอดสูงสุดเดือนนี้">
            <PhoneCard className={PHONE_PAD}>
              {repBreakdown.length === 0 ? <p className="m-0 text-sm text-text-muted">ยังไม่มีเงินรับเข้าเดือนนี้</p> : repBreakdown.map((row, index) => (
                <div key={`${row.name}-${index}`} data-testid="rep-row" className="grid gap-1">
                  <div className="flex items-baseline justify-between gap-3">
                    <b data-testid="rep-name" className="min-w-0 truncate text-md">{index + 1}. {row.name}</b>
                    <b data-testid="rep-amount" className="shrink-0 text-md tabular-nums">{formatMoney(row.amount)}</b>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-pill bg-surface-subtle"><i className="block h-full bg-primary" style={{ width: `${repBreakdownMax > 0 ? Math.max(4, (row.amount / repBreakdownMax) * 100) : 0}%` }} /></div>
                </div>
              ))}
            </PhoneCard>
          </PhoneSection>
          <PhoneSection title="ทีมงานวันนี้">
            <PhoneCard className={PHONE_PAD}>
              <PhoneKv label="กำลังพล">{headcountActive != null ? `${headcountActive} คน` : '-'}</PhoneKv>
              <PhoneKv label="มาสายวันนี้">{lateToday != null ? `${lateToday} คน` : '-'}</PhoneKv>
            </PhoneCard>
          </PhoneSection>
        </div>
      </PhoneLanding>
    );
  }

  return (
    <PageStack>
      <PageHeader title={CEO_TITLE} subtitle={`${greeting} · ${today}`} actions={switcher} />
      <PageStack {...panelProps}>

      {/* Spec 2026-11-15 §7.4: the team's deals and quiet list first. */}
      {SALES_ENABLED ? <TeamOverview /> : null}

      <section className="rounded-md border border-border bg-surface p-5 mobile:p-3.5" aria-label="ผลบริษัทเดือนนี้">
        <dl className="m-0 grid grid-cols-[1.5fr_1fr_1fr_1fr] gap-x-6 nav-drawer:grid-cols-2 nav-drawer:gap-y-4 mobile:grid-cols-1 mobile:divide-y mobile:divide-border mobile:[&>div]:py-2.5">
          <Figure lead label="เงินรับแล้ว (เดือนนี้)" value={money(cashReceived)} caption="เงินที่บัญชียืนยันรับแล้ว" />
          <Figure label="ค้างรับ" value={money(outstanding)} caption="ยอดคงค้างรวม (หน้าการเงิน)" />
          <Figure
            danger
            label="เกินกำหนดชำระ"
            value={money(overdue)}
            caption="งานที่เลยกำหนดชำระ"
          />
          <Figure label="ยอดคาดการณ์" value={money(forecast)} caption="งานที่ยังไม่ได้รับคำสั่งซื้อ" />
        </dl>
      </section>

      <TeamMovementPanel deals={projectTicketsQuery.data ?? null} orders={ticketsQuery.data ?? null} ordersFailed={failed(ticketsQuery)} range={teamRange} />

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
          <Panel title="เงินรับตามพนักงานขาย">
            {/* No target/quota field exists on any endpoint the CEO can reach
                (see the repBreakdown comment above) — bars are sized against
                this month's own top performer, and no % is shown, so this
                never implies a quota that does not exist. Grouped by sales
                rep, not division: tickets carry no divisionId and
                employees.list() is hr-only, so a real division breakdown is
                not derivable from any endpoint the CEO can call. */}
            {repBreakdown.length === 0 ? (
              <p className="m-0 text-sm text-text-muted">ยังไม่มีเงินรับเข้าเดือนนี้</p>
            ) : (
              <div className="flex flex-col gap-3">
                {repBreakdown.map((row, index) => (
                  <div key={`${row.name}-${index}`} data-testid="rep-row" className="grid gap-1">
                    <div className="flex items-baseline justify-between gap-3">
                      <span data-testid="rep-name" className="min-w-0 truncate text-sm font-bold text-text">
                        {row.name}
                      </span>
                      <span data-testid="rep-amount" className="shrink-0 text-sm tabular-nums text-text-muted">
                        {formatMoney(row.amount)}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-surface-subtle">
                      <div
                        className="h-2 rounded-full bg-primary"
                        style={{
                          width: `${repBreakdownMax > 0 ? Math.max(4, (row.amount / repBreakdownMax) * 100) : 0}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel title="ทีมงานวันนี้">
            <dl className="m-0 grid grid-cols-2 gap-4">
              {[
                ['กำลังพล', headcountActive != null ? `${headcountActive} คน` : '-'],
                ['มาสายวันนี้', lateToday != null ? `${lateToday} คน` : '-'],
              ].map(([term, value]) => (
                <div key={term} className="grid gap-0.5">
                  <dt className="!m-0 !text-xs !font-bold !text-text-muted">{term}</dt>
                  <dd className="m-0 text-xl font-extrabold !text-text">{value}</dd>
                </div>
              ))}
            </dl>
          </Panel>
        </div>
      </div>
      </PageStack>
    </PageStack>
  );
}
