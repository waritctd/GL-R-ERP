import { Link } from 'react-router-dom';
import { Button, buttonVariants } from '../../components/common/Button.jsx';
import { DataTable } from '../../components/common/DataTable.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { findStage } from '../tickets/stageCatalog.js';
import { addDaysIso, bangkokTodayIso, dealStageLabel, formatMoney, formatThaiDate } from '../../utils/format.js';
import { isoWeekdayIndex, timeLabel, visitIsDue } from '../salesBoard/visitWeek.js';
import { quarterLabel } from '../salesBoard/boardFormat.js';
import { addExpectedPaymentPath } from '../salesBoard/cashFormat.js';

const DAY_NAMES = ['จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์', 'อาทิตย์'];
const PAYMENT_KIND = { DEPOSIT: 'มัดจำ', ON_DELIVERY: 'รับชำระวันส่งมอบ', BALANCE: 'ส่วนที่เหลือ' };

/** The Bangkok calendar day of an instant (ISO timestamp), as an ISO date. */
export const bangkokDay = (instant) => bangkokTodayIso(new Date(instant));

/** "26 พ.ย." for an ISO date. */
export const dayMonth = (iso) => formatThaiDate(iso).split(' ').slice(0, 2).join(' ');

/** "23–27 พ.ย. 2569" for the working days of the week starting `monday`. */
export function weekRange(monday) {
  const friday = addDaysIso(monday, 4);
  const [d1, m1] = dayMonth(monday).split(' ');
  const [d2, m2, y2] = formatThaiDate(friday).split(' ');
  return m1 === m2 ? `${d1}–${d2} ${m2} ${y2}` : `${d1} ${m1} – ${d2} ${m2} ${y2}`;
}

const stageText = (catalog, code) => `${findStage(catalog, code)?.no ?? ''} · ${dealStageLabel(code).label}`.replace(/^ · /, '');
const nameOf = (o) => o.projectName || o.title || o.customerName || o.code;

function JobLink({ id, children }) {
  return <Link to={`/tickets/${id}`} className="font-bold text-link no-underline hover:underline">{children}</Link>;
}

function Sub({ children }) {
  return <small className="block truncate text-xs font-normal text-text-muted">{children}</small>;
}

function Card({ id, to, title, sub, right, rightSub, lines = [] }) {
  return (
    <Link to={to ?? `/tickets/${id}`} className="flex min-h-11 items-start justify-between gap-3 px-3.5 py-3 text-text no-underline">
      <span className="grid min-w-0 gap-0.5">
        <b className="text-sm">{title}</b>
        {sub ? <small className="text-xs text-text-muted">{sub}</small> : null}
        {lines.filter(Boolean).map((line) => <small key={line} className="text-xs text-text-muted">{line}</small>)}
      </span>
      <span className="grid shrink-0 justify-items-end gap-0.5 text-sm font-bold tabular-nums">{right}{rightSub}</span>
    </Link>
  );
}

const table = { showPagination: false, pageSize: 200 };

export function SectionTitle({ title, aside }) {
  return (
    <div className="mb-2 mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
      <h3 className="m-0 text-base font-extrabold">{title}</h3>
      {aside ? <span className="text-xs text-text-muted">{aside}</span> : null}
    </div>
  );
}

/** One line per thing the rep or manager should chase; `to` navigates, `onClick` acts in place. */
export function Worklist({ items }) {
  if (!items.length) {
    return (
      <p className="m-0 flex items-center gap-2 text-sm font-bold text-text-muted">
        <Icon name="check" size={18} />ไม่มีรายการที่ต้องติดตามในสัปดาห์นี้
      </p>
    );
  }
  return (
    <ul className="m-0 grid list-none divide-y divide-border-subtle p-0">
      {items.map((item) => (
        <li key={item.key} className="flex items-center gap-3 py-3">
          <span className="grid size-7 shrink-0 place-items-center rounded-md bg-warning-bg text-sm font-extrabold tabular-nums text-warning-dark">{item.count}</span>
          <span className="min-w-0 flex-1">
            <b className="block text-sm">{item.title}</b>
            <small className="text-xs text-text-muted">{item.detail}</small>
          </span>
          {item.to ? (
            <Link to={item.to} className={`${buttonVariants({ variant: 'secondary' })} border-solid no-underline`}>{item.action}</Link>
          ) : (
            <Button variant="secondary" onClick={item.onClick} disabled={item.busy}>{item.action}</Button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The week's counts, summed over the reps in scope. */
export function WeekCounts({ reps, orders, weekStart, weekEnd }) {
  const sum = (key) => reps.reduce((total, rep) => total + rep[key], 0);
  const confirmed = orders.filter((o) => o.orderConfirmedAt && bangkokDay(o.orderConfirmedAt) >= weekStart && bangkokDay(o.orderConfirmedAt) <= weekEnd);
  const waiting = sum('visitsDue') - sum('visitsDueWithResult');
  const rows = [
    ['งานใหม่', `${sum('newDeals')}`, 'งาน'],
    ['งานที่เลื่อนขั้น', `${sum('stageMoves')}`, 'ครั้ง'],
    ['ใบเสนอราคาที่ออก', `${sum('quotationsIssued')}`, 'ใบ'],
    ['ยืนยันคำสั่งซื้อ', `${confirmed.length}`, 'งาน', formatMoney(confirmed.reduce((t, o) => t + o.value, 0))],
    ['ปิดการขายไม่สำเร็จ', `${sum('lost')}`, 'งาน'],
    ['เข้าพบแล้ว / นัดหมาย', `${sum('visitsDone')} / ${sum('visitsPlanned')}`, '', waiting > 0 ? `รอบันทึกผล ${waiting}` : ''],
  ];
  // Desktop draws label/value rows (WR1); a phone draws tiles (WR2): the number large, the detail under it.
  return (
    <dl className="m-0 grid grid-cols-1 mobile:grid-cols-2 mobile:gap-2">
      {rows.map(([label, number, unit, detail]) => (
        <div key={label} className="flex items-baseline justify-between gap-3 border-0 border-b border-solid border-border-subtle py-2.5 last:border-b-0 mobile:grid mobile:justify-normal mobile:gap-0.5 mobile:content-start mobile:rounded-md mobile:border mobile:border-solid mobile:border-border-subtle mobile:p-3">
          <dt className="text-xs font-bold text-text-muted">{label}</dt>
          <dd className="m-0 text-sm font-bold tabular-nums">
            <span className="mobile:text-2xl">{number}{unit ? ` ${unit}` : ''}</span>
            {detail ? <span className="mobile:block mobile:text-xs mobile:font-normal mobile:text-text-muted"><span className="mobile:hidden"> · </span>{detail}</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const dueWeek = (week) => weekRange(week).replace(/ \d{4}$/, '');

/** The system's guess, tagged, with a way to correct it (opens the same form as ระบุวันที่). */
function EstimateTag({ order }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <StatusBadge tone="info">ระบบประมาณให้</StatusBadge>
      <Link to={addExpectedPaymentPath(order.ticketId)} className="inline-flex min-h-11 items-center text-xs font-bold text-link no-underline hover:underline">แก้ไข</Link>
    </span>
  );
}

function DueCell({ order }) {
  const next = order.nextPayment;
  if (!next && order.estimate) {
    return (
      <span className="grid gap-0.5">
        <span>{dueWeek(order.estimate.week)}</span>
        {order.slipped ? <StatusBadge tone="warning">เลื่อนกำหนด</StatusBadge> : null}
        <EstimateTag order={order} />
      </span>
    );
  }
  if (next) {
    return (
      <span className="grid gap-0.5">
        <span>{weekRange(next.week).replace(/ \d{4}$/, '')}</span>
        {order.slipped ? <StatusBadge tone="warning">เลื่อนกำหนด</StatusBadge> : null}
      </span>
    );
  }
  if (!(order.value > 0)) return <span className="text-text-muted">ยังไม่มียอด</span>;
  if (order.outstanding <= 0) return <span className="text-text-muted">รับชำระครบ</span>;
  return <Link to={addExpectedPaymentPath(order.ticketId)} className={buttonVariants({ variant: 'secondary', size: 'sm' })}>ระบุวันที่</Link>;
}

/** ยอดที่สั่งซื้อแล้ว: one row per order ticket; `showOwner` adds the rep under the project (team view). */
const ORDERS_GRID = 'grid-cols-[minmax(0,2.2fr)_minmax(6rem,1fr)_minmax(0,1.5fr)_minmax(6rem,1fr)_minmax(6rem,1fr)_minmax(6.5rem,1fr)]';

export function OrdersTable({ orders, catalog, showOwner = false }) {
  const columns = [
    {
      key: 'project', header: 'โครงการ',
      render: (o) => (
        <span className="min-w-0">
          <JobLink id={o.ticketId}>{nameOf(o)}</JobLink>
          <Sub>{[o.code, showOwner ? o.ownerName : o.customerName].filter(Boolean).join(' · ')}</Sub>
        </span>
      ),
    },
    { key: 'value', header: 'มูลค่าที่สั่งซื้อ', align: 'right', render: (o) => formatMoney(o.value) },
    { key: 'stage', header: 'ขั้นงาน', render: (o) => <span className="text-xs">{stageText(catalog, o.salesStage)}</span> },
    { key: 'received', header: 'รับชำระแล้ว', align: 'right', render: (o) => (o.received > 0 ? formatMoney(o.received) : '–') },
    {
      key: 'next', header: 'ยอดรับงวดถัดไป', align: 'right',
      render: (o) => {
        const p = o.nextPayment ?? o.estimate;
        return p ? <span>{formatMoney(p.amount)}<Sub>{PAYMENT_KIND[p.kind]}</Sub></span> : '–';
      },
    },
    { key: 'due', header: 'กำหนดรับเงิน', render: (o) => <DueCell order={o} /> },
  ];
  return (
    <DataTable
      {...table}
      columns={columns}
      rows={orders}
      getRowKey={(o) => o.ticketId}
      gridClassName={ORDERS_GRID}
      footerRow={({ rows }) => {
        const sum = (pick) => formatMoney(rows.reduce((t, o) => t + (pick(o) || 0), 0));
        const cell = 'text-right text-sm font-extrabold tabular-nums';
        return (
          <tr className={`${ORDERS_GRID} data-row`} data-testid="orders-total">
            <td className="text-sm font-extrabold">รวม {rows.length} งาน</td>
            <td className={cell}>{sum((o) => o.value)}</td>
            <td />
            <td className={cell}>{sum((o) => o.received)}</td>
            <td className={cell}>{sum((o) => (o.nextPayment ?? o.estimate)?.amount)}</td>
            <td />
          </tr>
        );
      }}
      mobileCard={(o) => (
        <Card
          id={o.ticketId}
          title={nameOf(o)}
          sub={[o.code, showOwner ? o.ownerName : null].filter(Boolean).join(' · ')}
          lines={[stageText(catalog, o.salesStage), o.nextPayment || o.estimate ? `${PAYMENT_KIND[(o.nextPayment ?? o.estimate).kind]} ${formatMoney((o.nextPayment ?? o.estimate).amount)} · กำหนดรับ ${dueWeek((o.nextPayment ?? o.estimate).week)}` : o.outstanding > 0 ? `${formatMoney(o.outstanding)} ยังไม่ระบุวันรับเงิน` : o.value > 0 ? 'รับชำระครบ' : 'ยังไม่มียอดสั่งซื้อ']}
          right={formatMoney(o.value)}
          rightSub={<>{o.slipped ? <StatusBadge tone="warning">เลื่อนกำหนด</StatusBadge> : null}{!o.nextPayment && o.estimate ? <StatusBadge tone="info">ระบบประมาณให้</StatusBadge> : null}</>}
        />
      )}
      emptyState={{ title: 'ยังไม่มีงานที่สั่งซื้อ', description: 'เมื่อยืนยันคำสั่งซื้อในพอร์ทัล งานจะปรากฏที่นี่' }}
    />
  );
}

/** WR2's phone list: one card of ordered jobs, each saying what is due next, with the totals under them. */
export function OrderCards({ orders, catalog, weekStart, weekEnd, showOwner = false }) {
  if (!orders.length) return <p className="m-0 px-3.5 py-3 text-sm text-text-muted">ยังไม่มีงานที่สั่งซื้อ</p>;
  const total = (key) => formatMoney(orders.reduce((t, o) => t + o[key], 0));
  return (
    <div className="divide-y divide-border-subtle">
      {orders.map((o) => {
        const next = o.nextPayment ?? o.estimate;
        const undated = !next && o.outstanding > 0;
        const confirmedDay = o.orderConfirmedAt ? bangkokDay(o.orderConfirmedAt) : null;
        return (
          <Card
            key={o.ticketId}
            id={o.ticketId}
            to={undated ? addExpectedPaymentPath(o.ticketId) : undefined}
            title={nameOf(o)}
            sub={[o.code, showOwner ? o.ownerName : null, stageText(catalog, o.salesStage)].filter(Boolean).join(' · ')}
            lines={[next ? `${PAYMENT_KIND[next.kind]} ${formatMoney(next.amount)} · กำหนดรับ ${dueWeek(next.week)}` : undated ? `${formatMoney(o.outstanding)} ยังไม่ระบุวันรับเงิน` : o.value > 0 ? 'รับชำระครบ' : 'ยังไม่มียอดสั่งซื้อ']}
            right={formatMoney(o.value)}
            rightSub={(
              <>
                {undated ? <span className={buttonVariants({ variant: 'secondary', size: 'sm' })}>ระบุวันที่</span> : null}
                {o.slipped ? <StatusBadge tone="warning">เลื่อนกำหนด</StatusBadge> : null}
                {!o.nextPayment && o.estimate ? <StatusBadge tone="info">ระบบประมาณให้</StatusBadge> : null}
                {confirmedDay && confirmedDay >= weekStart && confirmedDay <= weekEnd ? <StatusBadge tone="success">ยืนยัน {dayMonth(confirmedDay)}</StatusBadge> : null}
              </>
            )}
          />
        );
      })}
      <div className="flex items-start justify-between gap-3 px-3.5 py-3 text-sm font-extrabold">
        <span>รวม {orders.length} งาน<small className="block text-xs font-normal text-text-muted">รับชำระแล้วรวม {total('received')}</small></span>
        <span className="tabular-nums">{total('value')}</span>
      </div>
    </div>
  );
}

/** ยอดคาดหวัง: the first five pre-order rows by value, the rest behind the all-deals link. */
export function ExpectedTable({ rows, catalog }) {
  const columns = [
    {
      key: 'project', header: 'โครงการ',
      render: (d) => (<span className="min-w-0"><JobLink id={d.ticketId}>{nameOf(d)}</JobLink><Sub>{d.orderCodes?.[0] ?? d.quotationNumber ?? 'ยังไม่มีใบเสนอราคา'}</Sub></span>),
    },
    { key: 'value', header: 'มูลค่า', align: 'right', render: (d) => (d.value != null ? formatMoney(d.value) : '–') },
    { key: 'stage', header: 'ขั้นงาน', render: (d) => <span className="text-xs">{stageText(catalog, d.salesStage)}</span> },
    { key: 'buyer', header: 'ผู้ออกแบบ / ผู้ซื้อ', render: (d) => <span className="text-xs">{d.designerName || '–'}<Sub>{d.buyerName}</Sub></span> },
    { key: 'quarter', header: 'ไตรมาสที่คาด', render: (d) => quarterLabel(d.expectedQuarter) || '–' },
    { key: 'touched', header: 'อัปเดตล่าสุด', render: (d) => (d.lastTouchedAt ? dayMonth(bangkokDay(d.lastTouchedAt)) : '–') },
  ];
  return (
    <DataTable
      {...table}
      columns={columns}
      rows={rows}
      getRowKey={(d) => d.ticketId}
      gridClassName="grid-cols-[minmax(0,2.2fr)_minmax(6rem,1fr)_minmax(0,1.6fr)_minmax(0,1.4fr)_minmax(5rem,0.8fr)_minmax(5rem,0.8fr)]"
      mobileCard={(d) => (
        <Card
          id={d.ticketId}
          title={nameOf(d)}
          sub={[d.orderCodes?.[0], quarterLabel(d.expectedQuarter) && `คาด ${quarterLabel(d.expectedQuarter)}`].filter(Boolean).join(' · ')}
          lines={[stageText(catalog, d.salesStage)]}
          right={d.value != null ? formatMoney(d.value) : '–'}
        />
      )}
      emptyState={{ title: 'ไม่มีงานที่รอใบสั่งซื้อ' }}
    />
  );
}

/** Visits grouped by day; a due PLANNED visit offers เข้าพบแล้ว when `onDone` is given (not for a manager). */
export function VisitsByDay({ visits, weekStart, todayIso, onDone, busyId, showOwner = false }) {
  const phone = useIsMobile();
  const days = Array.from({ length: 7 }, (_, i) => addDaysIso(weekStart, i))
    .filter((iso) => isoWeekdayIndex(iso) < 5 || visits.some((v) => v.plannedDate === iso && v.status !== 'CANCELLED'));
  return (
    <div className="grid grid-cols-5 gap-3 nav-drawer:grid-cols-1 mobile:gap-0 mobile:divide-y mobile:divide-border-subtle">
      {days.map((iso) => {
        const mine = visits.filter((v) => v.plannedDate === iso && v.status !== 'CANCELLED');
        const done = mine.filter((v) => v.status === 'DONE').length;
        return (
          <div key={iso} className={phone ? `grid grid-cols-[3.25rem_minmax(0,1fr)] gap-2 px-3.5 py-3 ${iso === todayIso ? 'bg-primary-bg' : ''}` : 'grid content-start gap-1.5 rounded-md border border-border-subtle p-3'}>
            {phone ? (
              <h4 className="m-0 grid content-start justify-items-start text-xl font-extrabold leading-tight">
                {Number(iso.slice(8))}
                <small className="text-xs font-normal text-text-muted">{DAY_NAMES[isoWeekdayIndex(iso)]}</small>
                <small className="text-xs font-normal tabular-nums text-text-muted">{done} / {mine.length}</small>
                {iso === todayIso ? <small className="text-xs font-bold text-primary">วันนี้</small> : null}
              </h4>
            ) : (
            <h4 className="m-0 flex items-baseline justify-between gap-2 text-sm font-extrabold">
                <span>{DAY_NAMES[isoWeekdayIndex(iso)]} {Number(iso.slice(8))}{iso === todayIso ? <small className="ml-1 text-xs font-bold text-primary">วันนี้</small> : null}</span>
                <small className="text-xs font-normal tabular-nums text-text-muted">{done} / {mine.length}</small>
              </h4>
            )}
            <div className="grid min-w-0 content-start gap-1.5">
            {mine.length === 0 ? <small className="text-xs text-text-faint">ไม่มีนัด</small> : null}
            {mine.map((v) => (
              <div key={v.id} className="flex items-start gap-2 text-sm">
                <Icon name={v.status === 'DONE' ? 'check' : 'calendar'} size={16} className={v.status === 'DONE' ? 'mt-0.5 text-success' : 'mt-0.5 text-text-faint'} />
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="font-bold">{v.contactName}</span>
                  <small className="text-xs text-text-muted">{[timeLabel(v.plannedTime), v.ticketTitle, showOwner ? v.ownerName : null].filter(Boolean).join(' · ')}</small>
                  {onDone && visitIsDue(v, todayIso) ? (
                    <Button variant="secondary" size="sm" className="mt-1 justify-self-start mobile:min-h-[44px]" disabled={busyId === v.id} onClick={() => onDone(v.id)}>เข้าพบแล้ว</Button>
                  ) : null}
                </span>
              </div>
            ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Team: one row per rep; the name opens that rep's own report. */
export function RepTable({ reps, orders, hrefFor, todayIso }) {
  const columns = [
    { key: 'name', header: 'พนักงานขาย', render: (r) => <Link to={hrefFor(r.ownerId)} className="font-bold text-link no-underline hover:underline">{r.name}</Link> },
    { key: 'orders', header: 'สั่งซื้อแล้ว', align: 'right', render: (r) => `${r.ordersOpen} งาน · ${formatMoney(orders.filter((o) => o.ownerId === r.ownerId).reduce((t, o) => t + o.value, 0))}` },
    { key: 'dated', header: 'ระบุวันรับเงินแล้ว', align: 'right', render: (r) => `${r.ordersWithDate} / ${r.ordersOpen}` },
    { key: 'confirmed', header: 'ยืนยันคำสั่งซื้อ', align: 'right', render: (r) => r.ordersConfirmed },
    { key: 'moves', header: 'เลื่อนขั้น', align: 'right', render: (r) => r.stageMoves },
    { key: 'quotes', header: 'ใบเสนอราคา', align: 'right', render: (r) => r.quotationsIssued },
    { key: 'visits', header: 'เข้าพบ', align: 'right', render: (r) => `${r.visitsDone} / ${r.visitsPlanned}` },
    { key: 'last', header: 'อัปเดตล่าสุด', render: (r) => (!r.lastEntryAt ? '–' : bangkokDay(r.lastEntryAt) === todayIso ? 'วันนี้' : dayMonth(bangkokDay(r.lastEntryAt))) },
  ];
  return (
    <DataTable
      {...table}
      columns={columns}
      rows={reps}
      getRowKey={(r) => r.ownerId}
      gridClassName="grid-cols-[minmax(0,1.6fr)_minmax(0,1.7fr)_minmax(0,1.1fr)_repeat(4,minmax(4.5rem,0.8fr))_minmax(5rem,0.9fr)]"
      mobileCard={(r) => {
        const value = orders.filter((o) => o.ownerId === r.ownerId).reduce((t, o) => t + o.value, 0);
        const pct = r.ordersOpen > 0 ? Math.round((r.ordersWithDate / r.ordersOpen) * 100) : 0;
        return (
          <Link to={hrefFor(r.ownerId)} className="grid gap-2 px-3.5 py-3 text-text no-underline">
            <b className="text-base">{r.name}</b>
            <b className="text-xl tabular-nums">{formatMoney(value)}</b>
            <div className="h-2 overflow-hidden rounded-full bg-surface-subtle" role="img" aria-label={`ระบุวันรับเงินแล้ว ${pct} เปอร์เซ็นต์`}>
              <i className="block h-full bg-accent" style={{ width: `${pct}%` }} />
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
              <span className="flex justify-between gap-2"><span className="text-text-muted">สั่งซื้อแล้ว</span><b>{r.ordersOpen} งาน</b></span>
              <span className="flex justify-between gap-2"><span className="text-text-muted">ระบุวันรับเงิน</span><b>{r.ordersWithDate} / {r.ordersOpen}</b></span>
              <span className="flex justify-between gap-2"><span className="text-text-muted">เลื่อนขั้น</span><b>{r.stageMoves}</b></span>
              <span className="flex justify-between gap-2"><span className="text-text-muted">ใบเสนอราคา</span><b>{r.quotationsIssued}</b></span>
              <span className="flex justify-between gap-2"><span className="text-text-muted">ยืนยันคำสั่งซื้อ</span><b>{r.ordersConfirmed}</b></span>
              <span className="flex justify-between gap-2"><span className="text-text-muted">เข้าพบ</span><b>{r.visitsDone} / {r.visitsPlanned}</b></span>
            </div>
            <small className="text-xs text-text-muted">อัปเดตล่าสุด {!r.lastEntryAt ? '–' : bangkokDay(r.lastEntryAt) === todayIso ? 'วันนี้' : dayMonth(bangkokDay(r.lastEntryAt))}</small>
          </Link>
        );
      }}
      emptyState={{ title: 'ยังไม่มีพนักงานขายในทีม' }}
    />
  );
}

/** Team: orders confirmed this week. Deals lost have counts only (no per-deal list in the report). */
export function MovementTable({ orders }) {
  const columns = [
    { key: 'project', header: 'โครงการ', render: (o) => (<span className="min-w-0"><JobLink id={o.ticketId}>{nameOf(o)}</JobLink><Sub>{[o.code, o.ownerName].filter(Boolean).join(' · ')}</Sub></span>) },
    { key: 'what', header: 'ความเคลื่อนไหว', render: () => 'ยืนยันคำสั่งซื้อ' },
    { key: 'value', header: 'มูลค่า', align: 'right', render: (o) => formatMoney(o.value) },
  ];
  return (
    <DataTable
      {...table}
      columns={columns}
      rows={orders}
      getRowKey={(o) => o.ticketId}
      gridClassName="grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(6rem,1fr)]"
      mobileCard={(o) => <Card id={o.ticketId} title={nameOf(o)} sub={[o.code, o.ownerName].filter(Boolean).join(' · ')} right={formatMoney(o.value)} rightSub={<StatusBadge tone="success">ยืนยันคำสั่งซื้อ</StatusBadge>} />}
      emptyState={{ title: 'สัปดาห์นี้ยังไม่มีการยืนยันคำสั่งซื้อ' }}
    />
  );
}

/** Team: orders whose next payment is past due (a slip, not an error). */
export function SlipTable({ orders }) {
  const columns = [
    { key: 'project', header: 'โครงการ', render: (o) => (<span className="min-w-0"><JobLink id={o.ticketId}>{nameOf(o)}</JobLink><Sub>{[o.code, o.ownerName].filter(Boolean).join(' · ')}</Sub></span>) },
    { key: 'amount', header: 'ยอด', align: 'right', render: (o) => (<span>{formatMoney(o.nextPayment.amount)}<Sub>{PAYMENT_KIND[o.nextPayment.kind]}</Sub></span>) },
    { key: 'was', header: 'กำหนดเดิม', render: (o) => weekRange(o.nextPayment.week).replace(/ \d{4}$/, '') },
  ];
  return (
    <DataTable
      {...table}
      columns={columns}
      rows={orders}
      getRowKey={(o) => o.ticketId}
      gridClassName="grid-cols-[minmax(0,2fr)_minmax(6rem,1fr)_minmax(0,1.2fr)]"
      mobileCard={(o) => <Card id={o.ticketId} title={nameOf(o)} sub={[o.code, o.ownerName].filter(Boolean).join(' · ')} lines={[`กำหนดเดิม ${weekRange(o.nextPayment.week).replace(/ \d{4}$/, '')}`]} right={formatMoney(o.nextPayment.amount)} rightSub={<small className="text-xs font-normal text-text-muted">{PAYMENT_KIND[o.nextPayment.kind]}</small>} />}
      emptyState={{ title: 'ไม่มียอดรับเงินที่เลื่อนกำหนด' }}
    />
  );
}

