import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Panel } from '../../components/common/Layout.jsx';
import { PhoneCard, PhoneRow, PhoneSection } from '../../components/common/phone.jsx';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { addDaysIso, bangkokTodayIso, formatMoney, formatThaiDate, formatThaiMonthYearFromMonthInputValue } from '../../utils/format.js';
import { timeLabel, visitIsDue, weekStartIso } from '../salesBoard/visitWeek.js';
import { addExpectedPaymentPath } from '../salesBoard/cashFormat.js';
import { isOrderedIn } from '../tickets/movementRange.js';
import { stageIndexIn, useStageCatalog } from '../tickets/stageCatalog.js';
import { WeeklyLedger } from './WeeklyLedger.jsx';
import { LandingTop } from './InsightSwitch.jsx';
import {
  ExpectedTable, MovementTable, OrderCards, OrdersTable, RepTable, SectionTitle, SlipTable, VisitsByDay, WeekCounts, Worklist, bangkokDay, weekRange,
} from './weeklyReportParts.jsx';

const TEAM_ROLES = ['sales_manager', 'ceo'];
const EXPECTED_SHOWN = 5;

/** The Mondays of the month holding `monday`'s Thursday: the weeks the stepper walks (a week belongs to one month). */
function monthWeeks(monday) {
  const month = addDaysIso(monday, 3).slice(0, 7);
  const weeks = [];
  for (let m = weekStartIso(`${month}-01`), i = 0; i < 6; m = addDaysIso(m, 7), i += 1) {
    if (addDaysIso(m, 3).slice(0, 7) === month) weeks.push(m);
  }
  return weeks;
}

// DataTable's phone cards read as rows of the section card, not cards inside a card.
const FLAT_ROWS = '[&_ul]:!gap-0 [&_ul]:!p-0 [&_.record-card]:!rounded-none [&_.record-card]:!border-0 [&_.record-card]:!border-b [&_.record-card]:!border-solid [&_.record-card]:!border-border-subtle [&_.record-card]:!p-0';

/** One report section: a desktop panel, or on a phone a heading outside its card (WR2, WR4). */
function Block({ phone, id, title, meta, panelTitle, actions, pad, children }) {
  if (!phone) return <Panel id={id} title={panelTitle ?? title} actions={actions}>{children}</Panel>;
  return (
    <div id={id} className="min-w-0">
      <PhoneSection title={title} meta={meta}><PhoneCard className={pad ? 'p-3.5' : FLAT_ROWS}>{children}</PhoneCard></PhoneSection>
    </div>
  );
}

const countMeta = (text) => <span className="text-xs text-text-muted">{text}</span>;

const asList = (data) => (Array.isArray(data) ? data : data?.visits ?? []);

function WeekStepper({ weeks, weekStart, currentWeek, onChange }) {
  const i = weeks.indexOf(weekStart);
  const step = (delta) => onChange(weeks[i + delta]);
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <div role="group" aria-label="เลือกสัปดาห์" className="inline-flex items-center gap-1 rounded-md border border-border bg-surface mobile:flex mobile:w-full mobile:justify-between">
        <Button variant="icon" aria-label="สัปดาห์ก่อนหน้า" disabled={i <= 0} onClick={() => step(-1)} className="border-0"><Icon name="chevronLeft" size={16} /></Button>
        <span className="grid justify-items-center gap-1 mobile:py-1.5">
          <b className="min-w-[8.5rem] text-center text-sm tabular-nums" aria-live="polite">{weekRange(weekStart)}</b>
          {weekStart === currentWeek ? <span className="hidden mobile:inline-flex"><StatusBadge tone="teal">สัปดาห์นี้</StatusBadge></span> : null}
        </span>
        <Button variant="icon" aria-label="สัปดาห์ถัดไป" disabled={i < 0 || i >= weeks.length - 1} onClick={() => step(1)} className="border-0"><Icon name="chevronRight" size={16} /></Button>
      </div>
      {weekStart === currentWeek ? <span className="mobile:hidden"><StatusBadge tone="teal">สัปดาห์นี้</StatusBadge></span> : null}
    </div>
  );
}

function LoadingBody() {
  return (
    <div className="grid gap-4" role="status" aria-busy="true" aria-label="กำลังโหลดรายงาน">
      <Skeleton height={220} />
      <Skeleton height={120} />
      <Skeleton height={160} />
    </div>
  );
}

/**
 * รายงานสัปดาห์ (spec 0003, boards WR1-WR4): the weekly report the reps used to write by hand. A rep sees their own;
 * sales_manager / ceo see the team, and `?rep=<id>` opens one rep's report. The week lives in `?week=`. All figures
 * come from GET /api/sales/weekly-report; the expected-value table is the board's own pre-order rows and the visit
 * table is the existing visits API.
 */
export function WeeklyReport({ user, showToast, switcher = null, panelProps }) {
  const queryClient = useQueryClient();
  const phone = useIsMobile();
  const [params, setParams] = useSearchParams();
  const isTeamRole = TEAM_ROLES.includes(user?.role);
  const repId = isTeamRole ? Number(params.get('rep')) || null : null;
  const todayIso = bangkokTodayIso();
  const currentWeek = weekStartIso(todayIso);
  const weeks = monthWeeks(currentWeek);
  const requested = params.get('week');
  const weekStart = weeks.includes(requested) ? requested : currentWeek;
  const weekEnd = addDaysIso(weekStart, 6);
  const { catalog } = useStageCatalog();

  const reportQuery = useQuery({
    queryKey: queryKeys.salesBoardWeeklyReport(weekStart, repId),
    queryFn: () => api.salesBoard.weeklyReport({ week: weekStart, ownerId: repId ?? undefined }),
  });
  const visitsQuery = useQuery({
    queryKey: isTeamRole ? queryKeys.salesVisitsTeam(weekStart, weekEnd) : queryKeys.salesVisitsOwn(weekStart, weekEnd),
    queryFn: () => (isTeamRole ? api.salesVisits.team({ from: weekStart, to: weekEnd }) : api.salesVisits.list({ from: weekStart, to: weekEnd })).then(asList),
  });
  const report = reportQuery.data;
  const showExpected = report?.scope === 'OWN';
  const boardQuery = useQuery({
    queryKey: isTeamRole ? queryKeys.salesBoardTeamBoard() : queryKeys.salesBoardMyWork(),
    queryFn: () => (isTeamRole ? api.salesBoard.teamBoard() : api.salesBoard.myWork()),
    enabled: showExpected,
  });
  const markDone = useMutation({
    mutationFn: (id) => api.salesVisits.done(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['tickets'] }),
    onError: (error) => showToast?.('error', error?.message || 'บันทึกการเข้าพบไม่สำเร็จ'),
  });

  const setWeek = (next) => setParams((prev) => {
    const copy = new URLSearchParams(prev);
    if (next === currentWeek) copy.delete('week'); else copy.set('week', next);
    return copy;
  });
  const hrefFor = (rep) => {
    const copy = new URLSearchParams(params);
    if (rep) copy.set('rep', rep); else copy.delete('rep');
    return `?${copy.toString()}`;
  };

  const updatedAt = () => new Date(reportQuery.dataUpdatedAt).toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' });
  // Desktop (the landing passes its switch): switch and date first, outside the tabpanel they control.
  const frame = (body) => (switcher ? <div className="grid min-w-0 gap-[18px]"><LandingTop switcher={switcher} note={report ? `อัปเดตล่าสุด ${updatedAt()} น.` : null} /><div className="min-w-0" {...panelProps}>{body}</div></div> : body);

  if (reportQuery.isError && !report) {
    return frame(
      <Panel>
        <p className="m-0 text-sm font-bold text-danger">โหลดไม่สำเร็จ</p>
        <Button variant="secondary" className="mt-3" onClick={() => reportQuery.refetch()}>ลองอีกครั้ง</Button>
      </Panel>
    );
  }
  if (!report) return frame(<LoadingBody />);

  const team = report.scope === 'TEAM';
  const canMarkDone = !team && !repId; // only the report's own subject ticks a visit
  const visits = (visitsQuery.data ?? []).filter((v) => repId == null || v.ownerId === repId);
  const orders = report.orders;
  const pendingVisits = visits.filter((v) => visitIsDue(v, todayIso));

  // รายการที่ควรติดตาม: only what has a button that opens the fix.
  const undated = orders.filter((o) => !o.nextPayment && !o.estimate && o.outstanding > 0);
  const slipped = orders.filter((o) => o.slipped && o.nextPayment);
  const items = [];
  if (team && weekStart === currentWeek) {
    report.reps.filter((r) => r.entriesToday === 0 && (!r.lastEntryAt || bangkokDay(r.lastEntryAt) < weekStart)).forEach((r) => items.push({
      key: `quiet-${r.ownerId}`, count: 1, title: 'พนักงานขายที่ยังไม่มีการบันทึกในสัปดาห์นี้',
      detail: `${r.name} · อัปเดตล่าสุด ${r.lastEntryAt ? formatThaiDate(bangkokDay(r.lastEntryAt)) : 'ยังไม่มี'}`,
      to: hrefFor(r.ownerId), action: 'เปิดรายงาน',
    }));
  }
  if (team && slipped.length) {
    items.push({
      key: 'slipped', count: slipped.length, title: 'ยอดรับเงินที่เลื่อนกำหนด',
      detail: `${slipped.length} รายการ · ${formatMoney(slipped.reduce((t, o) => t + o.nextPayment.amount, 0))}`,
      onClick: () => document.getElementById('weekly-slips')?.scrollIntoView({ behavior: 'smooth' }), action: 'ดูรายการ',
    });
  }
  if (undated.length) {
    items.push({
      key: 'undated', count: undated.length, title: 'งานที่ยังไม่ระบุวันคาดว่าจะรับเงิน',
      detail: `สั่งซื้อแล้ว ${undated.length} งาน · ${formatMoney(undated.reduce((t, o) => t + o.outstanding, 0))} ยังไม่รวมในประมาณการ`,
      ...(team ? { to: '/tickets', action: 'ดูรายการ' }
        : undated.length === 1 ? { to: addExpectedPaymentPath(undated[0].ticketId), action: 'ระบุวันที่' }
          : { onClick: () => document.getElementById('weekly-orders')?.scrollIntoView({ behavior: 'smooth' }), action: 'ดูรายการ' }),
    });
  }
  if (team) {
    // A manager does not tick a rep's visit: one line per rep, opening that rep's report.
    const byRep = new Map();
    pendingVisits.forEach((v) => byRep.set(v.ownerId, [...(byRep.get(v.ownerId) ?? []), v]));
    byRep.forEach((list, ownerId) => items.push({
      key: `visits-${ownerId}`, count: list.length, title: `นัดเข้าพบที่รอบันทึกผล · ${list[0].ownerName} ${list.length} นัด`,
      detail: 'ผู้แทนขายยังไม่บันทึกผลการเข้าพบ', to: hrefFor(ownerId), action: 'ดูรายงาน',
    }));
  } else if (canMarkDone) {
    pendingVisits.forEach((v) => items.push({
      key: `visit-${v.id}`, count: 1, title: 'นัดเข้าพบที่รอบันทึกผล',
      detail: [formatThaiDate(v.plannedDate), timeLabel(v.plannedTime), v.contactName, v.ticketTitle].filter(Boolean).join(' · '),
      onClick: () => markDone.mutate(v.id), busy: markDone.isPending, action: 'เข้าพบแล้ว',
    }));
  }

  // ยอดคาดหวัง: pre-order board rows (already folded per project), biggest first.
  const catalogReady = stageIndexIn(catalog, 'ORDER_RECEIVED') >= 0;
  const isOrdered = isOrderedIn(catalog);
  const expectedAll = (boardQuery.data?.board ?? [])
    .filter((d) => (repId == null || d.ownerId === repId) && !isOrdered(d))
    .sort((a, b) => (Number(b.value) || 0) - (Number(a.value) || 0));
  const expectedTotal = expectedAll.reduce((t, d) => t + (Number(d.value) || 0), 0);

  const title = team ? 'รายงานประจำสัปดาห์ของทีมขาย' : repId ? `รายงานประจำสัปดาห์ของ ${report.reps[0]?.name ?? ''}` : 'รายงานประจำสัปดาห์';
  const confirmed = orders.filter((o) => o.orderConfirmedAt && bangkokDay(o.orderConfirmedAt) >= weekStart && bangkokDay(o.orderConfirmedAt) <= weekEnd);

  const lostText = `ยืนยันคำสั่งซื้อ ${confirmed.length} งาน · ปิดการขายไม่สำเร็จ ${report.reps.reduce((t, r) => t + r.lost, 0)} งาน`;
  const slipText = `${slipped.length} รายการ · ${formatMoney(slipped.reduce((t, o) => t + o.nextPayment.amount, 0))}`;
  const visitText = `เข้าพบแล้ว ${visits.filter((v) => v.status === 'DONE').length} จาก ${visits.filter((v) => v.status !== 'CANCELLED').length} นัด`;
  const weekCounts = (
    <Block phone={phone} pad title={`${team ? 'สัปดาห์นี้ทั้งทีม' : 'สัปดาห์นี้'} ${weekRange(weekStart).replace(/ \d{4}$/, '')}`}>
      <WeekCounts reps={report.reps} orders={orders} weekStart={weekStart} weekEnd={weekEnd} />
    </Block>
  );
  const visitsBlock = (
    <Block phone={phone} title="การเข้าพบลูกค้า" meta={visitText} actions={countMeta(team ? visitText : `${visitText} · ใช้แทนตารางเข้าพบในไฟล์เดิม`)}>
      {visitsQuery.isError ? (
        <p className="m-0 text-sm font-bold text-danger">โหลดไม่สำเร็จ</p>
      ) : visitsQuery.isLoading ? (
        <Skeleton height={100} />
      ) : (
        <VisitsByDay visits={visits} weekStart={weekStart} todayIso={todayIso} onDone={canMarkDone ? (id) => markDone.mutate(id) : null} busyId={markDone.isPending ? markDone.variables : null} showOwner={team} />
      )}
    </Block>
  );
  const shown = EXPECTED_SHOWN;
  const rest = expectedAll.slice(shown);
  const restTotal = formatMoney(rest.reduce((t, d) => t + (Number(d.value) || 0), 0));
  const expected = (
    <>
      {phone ? null : <SectionTitle title="ยอดคาดหวัง" aside={`${expectedAll.length} งาน · ${formatMoney(expectedTotal)} · เรียงตามมูลค่า`} />}
      {boardQuery.isError ? (
        <p className="m-0 text-sm font-bold text-danger">โหลดไม่สำเร็จ</p>
      ) : boardQuery.isLoading || !catalogReady ? (
        <Skeleton height={120} />
      ) : phone ? (
        <>
          <ExpectedTable rows={expectedAll.slice(0, shown)} catalog={catalog} />
          <PhoneRow to="/tickets" chevron title="ดูงานคาดหวังทั้งหมด" lines={rest.length ? [`อีก ${rest.length} งานรวม ${restTotal}`] : []} />
        </>
      ) : (
        <>
          <ExpectedTable rows={expectedAll.slice(0, shown)} catalog={catalog} />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
            <span>แสดง {Math.min(shown, expectedAll.length)} จาก {expectedAll.length} งาน{rest.length ? ` · อีก ${rest.length} งานรวม ${restTotal}` : ''}</span>
            <Link to="/tickets" className="inline-flex min-h-11 items-center text-xs font-bold text-link no-underline hover:underline">ดูงานคาดหวังทั้งหมด</Link>
          </div>
        </>
      )}
    </>
  );

  const Title = phone ? 'h2' : 'h1';
  const intro = (
    <p className="m-0 max-w-[52ch] text-xs text-text-muted mobile:hidden">
      ระบบจัดทำรายงานนี้จากข้อมูลงาน ใบเสนอราคา นัดเข้าพบ และยอดรับชำระที่ฝ่ายบัญชีบันทึกในพอร์ทัล{team ? '' : ' ผู้จัดการดูข้อมูลชุดเดียวกันได้โดยตรง จึงไม่ต้องจัดทำไฟล์หรือส่งอีเมล'}
    </p>
  );

  return frame(
    <div className="grid min-w-0 gap-[18px]">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3.5">
        <div className="grid gap-2.5 mobile:w-full">
        {repId ? (
          <Link to={hrefFor(null)} className="inline-flex min-h-11 items-center gap-1 text-sm font-bold text-link no-underline">
            <Icon name="chevronLeft" size={16} />กลับไปรายงานทีม
          </Link>
        ) : null}
        <Title className={repId ? 'm-0 text-xl font-extrabold' : 'm-0 text-2xl font-extrabold mobile:hidden'}>{title}</Title>
        <WeekStepper weeks={weeks} weekStart={weekStart} currentWeek={currentWeek} onChange={setWeek} />
        </div>
        {intro}
      </header>

      <div className="grid grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] items-start gap-[18px] nav-drawer:grid-cols-1">
        <Block
          phone={phone}
          pad
          title={`${team ? 'ยอดรับเงินของทีม' : 'ยอดรับเงิน'} ${formatThaiMonthYearFromMonthInputValue(report.ledger.month)}`}
          meta={`รวม VAT · ${team ? `${report.reps.length} คน` : `อัปเดต ${updatedAt()} น.`}`}
          actions={countMeta('ยอดเงินทั้งหมดรวม VAT')}
        >
          <WeeklyLedger ledger={report.ledger} moneyFrom={report.moneyFrom} formatDate={formatThaiDate} />
        </Block>
        <div className="grid gap-[18px]">
          <Block phone={phone} title="รายการที่ควรติดตาม" meta={`${items.length} รายการ`} actions={countMeta(`${items.length} รายการ`)}>
            {markDone.isError ? <p className="mb-2 mt-0 text-sm font-bold text-danger" role="alert">บันทึกการเข้าพบไม่สำเร็จ</p> : null}
            <div className="mobile:px-3.5"><Worklist items={items} /></div>
          </Block>
          {phone && team ? null : weekCounts}
        </div>
      </div>

      {team ? (
        <Block phone={phone} title="รายบุคคล" meta="เลือกชื่อเพื่อเปิดรายงานรายบุคคล" actions={countMeta('เลือกชื่อเพื่อเปิดรายงานรายบุคคล')}>
          <RepTable reps={report.reps} orders={orders} hrefFor={hrefFor} todayIso={todayIso} />
        </Block>
      ) : (
        <>
          <Block phone={phone} id="weekly-orders" panelTitle="งานของฉัน" title="ยอดที่สั่งซื้อแล้ว" meta={`${orders.length} งาน`} actions={countMeta('จัดกลุ่มตามชีต Sale Target เดิม')}>
            {phone ? <OrderCards orders={orders} catalog={catalog} weekStart={weekStart} weekEnd={weekEnd} /> : (
              <>
                <SectionTitle title="ยอดที่สั่งซื้อแล้ว" aside={`${orders.length} งาน · ${formatMoney(orders.reduce((t, o) => t + o.value, 0))}`} />
                <OrdersTable orders={orders} catalog={catalog} />
                {showExpected ? <div className="mt-5">{expected}</div> : null}
              </>
            )}
          </Block>
          {phone && showExpected ? (
            <Block phone title="ยอดคาดหวัง" meta={`${expectedAll.length} งาน · ${formatMoney(expectedTotal)}`}>{expected}</Block>
          ) : null}
        </>
      )}

      {team ? (
        <>
        <div className="grid grid-cols-2 items-start gap-[18px] nav-drawer:grid-cols-1">
            <Block phone={phone} title="ความเคลื่อนไหวของงานสัปดาห์นี้" meta={lostText} actions={countMeta(lostText)}>
              <MovementTable orders={confirmed} />
              <Link to="/tickets" className="flex min-h-11 items-center justify-end px-3.5 text-sm font-bold text-link no-underline">ดูทั้งหมดในรายการงาน</Link>
            </Block>
            <Block phone={phone} id="weekly-slips" title="ยอดรับเงินที่เลื่อนกำหนด" meta={slipText} actions={countMeta(slipText)}>
              <SlipTable orders={slipped} />
              <p className="mb-0 mt-2 text-xs text-text-muted mobile:px-3.5 mobile:pb-3">การเลื่อนกำหนดไม่ถือเป็นข้อผิดพลาด ส่วนนี้แสดงเพื่อให้ทราบว่ายอดใดมีการเปลี่ยนกำหนดรับเงิน</p>
            </Block>
          </div>
          <Block phone={phone} id="weekly-orders" panelTitle="งานที่สั่งซื้อแล้ว" title="ยอดที่สั่งซื้อแล้ว" meta={`${orders.length} งาน`}>
            {phone ? <OrderCards orders={orders} catalog={catalog} weekStart={weekStart} weekEnd={weekEnd} showOwner /> : (
              <>
                <SectionTitle title="ยอดที่สั่งซื้อแล้ว" aside={`${orders.length} งาน · ${formatMoney(orders.reduce((t, o) => t + o.value, 0))}`} />
                <OrdersTable orders={orders} catalog={catalog} showOwner />
              </>
            )}
          </Block>
          {visitsBlock}
          {phone ? weekCounts : null}
        </>
      ) : visitsBlock}
      <p className="m-0 hidden px-1 text-xs text-text-muted mobile:block">
        {team
          ? 'ใช้ตัวเลขชุดเดียวกับที่พนักงานขายแต่ละคนเห็นในหน้าของตนเอง ยอดรับชำระแล้วอ้างอิงจากที่ฝ่ายบัญชีบันทึกในพอร์ทัล'
          : 'ระบบจัดทำรายงานนี้จากข้อมูลงาน ใบเสนอราคา นัดเข้าพบ และยอดรับชำระที่ฝ่ายบัญชีบันทึกในพอร์ทัล'}
      </p>
    </div>
  );
}
