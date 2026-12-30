// The panels of ภาพรวมผู้บริหาร (boards CE1 desktop, CE2 phone; spec 0039). Presentation only: figures arrive from CeoOverview.
import { Link } from 'react-router-dom';
import { DeskPanel, DeskTag, deskBody, deskTable } from '../../components/common/desk.jsx';
import { PHONE_PAD, PhoneCard, PhoneKv, PhonePill, PhoneRow, PhoneSection } from '../../components/common/phone.jsx';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { formatMoney } from '../../utils/format.js';
import { LOST_REASON_LABEL } from '../tickets/stageMeta.js';
import { sinceLabel } from '../salesBoard/boardFormat.js';
import { monthLabel, pipelineTotal, rateOf, ratePct, stageBands } from './insight/erpFormat.js';
import { ageRows, changePct, daysSince, overdueOf, sixMonths, weekLabel } from './ceoFigures.js';

const Muted = ({ children, className }) => <p className={cn('m-0 text-xs tabular-nums text-text-muted mobile:text-sm [&_b]:text-text', className)}>{children}</p>;
const money = (v) => (v == null ? '—' : formatMoney(v));
const share = (part, whole) => (whole > 0 ? Math.max(0, Math.min(100, (part / whole) * 100)) : 0);

function Tag({ tone, children }) {
  return useIsMobile() ? <span className="justify-self-start"><PhonePill tone={tone}>{children}</PhonePill></span> : <span className="justify-self-start"><DeskTag tone={tone}>{children}</DeskTag></span>;
}

/** A panel on the desktop, a section over a card on the phone. `state`: 'ready' | 'loading' | 'failed'. */
function Box({ title, meta, state = 'ready', flush = false, className, children }) {
  const isMobile = useIsMobile();
  const body = state === 'failed' ? <p className="m-0 text-sm font-bold text-danger">โหลดไม่สำเร็จ</p>
    : state === 'loading' ? <div role="status" aria-busy="true" aria-label={`กำลังโหลด${title}`}><Skeleton height={72} /></div> : null;
  if (isMobile) {
    return (
      <PhoneSection title={title} meta={meta}>
        <PhoneCard className={flush && !body ? undefined : PHONE_PAD}>{body ?? children}</PhoneCard>
      </PhoneSection>
    );
  }
  return (
    <DeskPanel title={title} meta={meta} aria-label={title} className={className}>
      {flush && !body ? children : <div className={deskBody}>{body ?? children}</div>}
    </DeskPanel>
  );
}

function Track({ value, max, tone, label }) {
  return (
    <div className="h-2.5 overflow-hidden rounded-pill bg-surface-subtle" role="img" aria-label={label}>
      <i className={cn('block h-full rounded-pill', tone)} style={{ width: `${value > 0 ? Math.max(2, share(value, max)) : 0}%` }} />
    </div>
  );
}

/** Rows of { key, label, note, value }, each with a bar against the largest. */
function BarList({ rows, tone }) {
  const max = Math.max(0, ...rows.map((r) => r.value));
  return (
    <ul className="m-0 grid list-none gap-3 p-0">
      {rows.map((r) => (
        <li key={r.key} className="grid gap-1">
          <span className="flex items-baseline justify-between gap-3 text-sm mobile:text-md">
            <span className="min-w-0 text-text-secondary">{r.label} <small className="text-xs text-text-muted mobile:text-sm">{r.note}</small></span>
            <b className="whitespace-nowrap tabular-nums">{money(r.value)}</b>
          </span>
          <Track value={r.value} max={max} tone={r.tone ?? tone} label={`${r.label} ${money(r.value)}`} />
        </li>
      ))}
    </ul>
  );
}

function AgeBar({ rows, tall }) {
  const total = rows.reduce((sum, r) => sum + r.value, 0);
  return (
    <div role="img" aria-label={rows.map((r) => `${r.label} ${Math.round(share(r.value, total))}%`).join(' ')}
      className={cn('flex gap-0.5 overflow-hidden rounded-pill bg-surface', tall ? 'h-5' : 'h-3', total === 0 && 'bg-surface-subtle')}>
      {rows.filter((r) => r.value > 0).map((r) => <i key={r.key} className={cn('block h-full', r.tone)} style={{ width: `${share(r.value, total)}%` }} />)}
    </div>
  );
}

function Kpi({ testId, label, value, unit, children }) {
  return (
    <div data-testid={testId} className="grid min-w-0 content-start gap-2 rounded-md border border-solid border-border bg-surface px-5 pb-[18px] pt-4 mobile:rounded-none mobile:border-0 mobile:border-t mobile:border-border-subtle mobile:px-4 mobile:py-3.5 mobile:first:border-t-0">
      <small className="text-xs font-bold text-text-muted mobile:text-sm">{label}</small>
      <b className="text-xl leading-[1.2] tabular-nums mobile:text-2xl">{value}{unit ? <> <span className="whitespace-nowrap text-sm font-normal text-text-muted">{unit}</span></> : null}</b>
      {children}
    </div>
  );
}

/** Up or down against the same days of last month, in words as well as colour. */
function Versus({ change, className }) {
  if (change === null) return null;
  return <span className={cn('font-bold', change >= 0 ? 'text-success-dark' : 'text-danger-dark', className)}>{change >= 0 ? 'มากกว่า' : 'น้อยกว่า'} {Math.abs(change)}%</span>;
}

/** The four headline figures. Any source still loading shows a dash and leaves its own lines out. */
export function CeoKpis({ summary, E, team, ceo, pace, sales, day }) {
  const isMobile = useIsMobile();
  const thisMonth = ceo?.today?.slice(0, 7);
  const month = thisMonth ? monthLabel(thisMonth) : 'เดือนนี้';
  const lastSameDay = ceo ? `เดือนก่อน ณ วันที่ ${day}` : null;
  const orders = E ? (E.ordersByMonth.find((m) => m.month === thisMonth) ?? { n: 0, value: 0 }) : null;
  const orderChange = ceo && orders ? changePct(orders.value, ceo.ordersLastMonthToDate.value) : null;
  const ages = ceo ? ageRows(ceo.receivables) : null;
  const overdue = ceo ? overdueOf(ceo.receivables) : null;
  const pipeline = E ? pipelineTotal(E) : null;
  const quiet = team ? team.reps.reduce((sum, r) => sum + r.quietDeals, 0) : null;
  const tiles = (
    <>
      <Kpi testId="kpi-cash" label={`เงินรับแล้ว ${month}`} value={money(summary?.cashReceivedThisMonth)}>
        {pace ? (
          <>
            <div className="relative h-2.5 rounded-pill bg-surface-subtle" role="img" aria-label={`รับแล้ว ${pace.pct}% ของที่ทีมคาด วันนี้ควรถึง ${pace.due}%`}>
              <i className="block h-full rounded-pill bg-primary" style={{ width: `${Math.min(100, pace.pct)}%` }} />
              <span className="absolute -inset-y-1 w-0.5 bg-text" style={{ left: `${pace.due}%` }} />
            </div>
            <Muted><b>{pace.pct}%</b> ของที่ทีมคาด {money(team.cash.forecast)} · ขีดคือวันนี้ควรถึง {pace.due}%</Muted>
            <Tag tone={pace.gap > 0 ? 'warn' : 'ok'}>{pace.gap > 0 ? 'ช้ากว่าแผน' : 'ตามแผน'}{pace.left > 0 ? ` ต้องรับอีก ${money(pace.left)}` : ''}</Tag>
          </>
        ) : team ? <Muted>ทีมขายยังไม่ได้ระบุเงินที่คาดว่าจะเข้าเดือนนี้</Muted> : null}
        {ceo?.cash.lastMonthToDate != null ? <Muted>{lastSameDay} รับแล้ว {money(ceo.cash.lastMonthToDate)} <Versus change={changePct(summary?.cashReceivedThisMonth, ceo.cash.lastMonthToDate)} /></Muted> : null}
      </Kpi>
      {sales ? (
        <Kpi testId="kpi-orders" label={`ออเดอร์ใหม่ ${month}`} value={money(orders?.value)} unit={orders ? `${orders.n} งาน` : null}>
          {ceo ? <Muted>{lastSameDay} ได้ {money(ceo.ordersLastMonthToDate.value)} จาก {ceo.ordersLastMonthToDate.n} งาน</Muted> : null}
          {orderChange !== null ? <Tag tone={orderChange >= 0 ? 'ok' : 'warn'}>{orderChange >= 0 ? 'มากกว่า' : 'น้อยกว่า'}เดือนก่อนช่วงเดียวกัน {Math.abs(orderChange)}%</Tag> : null}
          {E ? <Muted>เสนอราคาแล้วได้ออเดอร์ <b>{ratePct(rateOf(E.conversion))}</b> ของงานทั้งหมด</Muted> : null}
        </Kpi>
      ) : null}
      <Kpi testId="kpi-outstanding" label="ค้างรับทั้งหมด" value={money(ages ? ages.reduce((sum, r) => sum + r.value, 0) : summary?.financeOutstanding)}>
        {ages ? (
          <>
            <AgeBar rows={ages} />
            <Muted>ยังไม่ถึงกำหนด {money(ages[0].value)}</Muted>
            <Tag tone={overdue.n > 0 ? 'bad' : 'ok'}>{overdue.n > 0 ? `เกินกำหนด ${money(overdue.value)} · ${overdue.n} งาน` : 'ไม่มีงานเกินกำหนด'}</Tag>
            {ceo.receivables.newlyOverdue.n > 0 ? <Muted>เพิ่งเกินกำหนดใน 7 วัน <span className="font-bold text-danger-dark">{money(ceo.receivables.newlyOverdue.value)}</span></Muted> : null}
          </>
        ) : null}
      </Kpi>
      {sales ? (
        <Kpi testId="kpi-pipeline" label="งานในมือ" value={money(pipeline?.value)} unit={pipeline ? `${pipeline.n} งาน` : null}>
          {pipeline ? <Muted>ประมาณการตามขั้นของงาน <b>{money(pipeline.weighted)}</b></Muted> : null}
          {quiet !== null ? <Tag tone={quiet > 0 ? 'warn' : 'ok'}>{quiet > 0 ? `เงียบเกิน ${team.quietDays} วัน ${quiet} งาน` : 'ทุกงานมีความเคลื่อนไหว'}</Tag> : null}
        </Kpi>
      ) : null}
    </>
  );
  if (isMobile) return <PhoneSection title="ตัวเลขสำคัญเดือนนี้"><PhoneCard>{tiles}</PhoneCard></PhoneSection>;
  return <section aria-label="ตัวเลขสำคัญเดือนนี้" className={cn('grid gap-[18px] nav-drawer:grid-cols-2', sales ? 'grid-cols-4' : 'grid-cols-2')}>{tiles}</section>;
}

export function SignalsPanel({ signals, state }) {
  const isMobile = useIsMobile();
  return (
    <Box title="ควรดูวันนี้" meta={state === 'ready' && signals.length ? `${signals.length} เรื่องที่ต่างจากปกติ` : null} state={state} flush={signals.length > 0}>
      {signals.length === 0 ? <p className="m-0 text-sm text-text-muted">ไม่มีเรื่องที่ต่างจากปกติ</p> : isMobile ? signals.map((s) => (
        <PhoneRow key={s.id} data-testid={`signal-${s.id}`} to={s.to} title={s.title} lines={[s.detail, <b key="value" className="tabular-nums text-text">{s.value}</b>]} />
      )) : (
        <ul className="m-0 list-none p-0">
          {signals.map((s) => (
            <li key={s.id} data-testid={`signal-${s.id}`} className="flex items-start gap-3 border-0 border-t border-solid border-border-subtle px-5 py-3">
              <span className="grid min-w-0 flex-1 gap-0.5">
                <Link to={s.to} className="text-md font-bold text-link no-underline hover:underline">{s.title}</Link>
                <small className="text-xs text-text-muted">{s.detail}</small>
                {s.links?.map((l) => <Link key={l.to} to={l.to} className="truncate text-xs text-link no-underline hover:underline">{l.label}</Link>)}
              </span>
              <b className="whitespace-nowrap text-right text-sm tabular-nums">{s.value}</b>
            </li>
          ))}
        </ul>
      )}
    </Box>
  );
}

export function StagePanel({ E, state }) {
  const bands = stageBands(E?.stages);
  const lost = E?.lost ?? [];
  const lostN = lost.reduce((sum, r) => sum + r.n, 0);
  return (
    <Box title="งานในมือตามขั้น" meta={E ? `${pipelineTotal(E).n} งาน` : null} state={state}>
      {bands.length === 0 ? <Muted>ยังไม่มีงานที่เปิดอยู่</Muted> : (
        <BarList tone="bg-primary" rows={bands.map((b, i) => ({ key: b.label, label: b.label, note: `${b.n} งาน`, value: b.value, tone: i === bands.length - 1 ? 'bg-success' : undefined }))} />
      )}
      {lostN > 0 ? <Muted>เสียงานสะสม <b>{lostN} งาน {money(lost.reduce((sum, r) => sum + Number(r.value), 0))}</b> · เหตุผลหลักคือ{LOST_REASON_LABEL[lost[0].reason] ?? 'ไม่ระบุ'} {lost[0].n} งาน</Muted> : null}
    </Box>
  );
}

const inMillions = (v) => (v / 1e6).toFixed(1);
const inWords = (v) => (v === null ? 'ไม่มีข้อมูล' : inMillions(v));

function Column({ value, max, now, tone, outline }) {
  return (
    <span className="flex h-full w-[22px] flex-col items-center justify-end gap-0.5 text-2xs tabular-nums text-text-muted">
      {value === null ? '—' : inMillions(value)}
      <i className={cn('block w-full rounded-t-[4px]', now ? cn('border-2 border-b-0 border-solid bg-surface', outline) : tone)} style={{ height: `${share(value ?? 0, max) * 0.85}%` }} />
    </span>
  );
}

const Key = ({ tone, children }) => <span className="inline-flex items-center gap-1.5"><i className={cn('size-2.5 rounded-[3px]', tone)} />{children}</span>;

export function SixMonthsPanel({ E, ceo, state }) {
  const rows = state === 'ready' ? sixMonths(E, ceo) : [];
  const max = Math.max(0, ...rows.flatMap((r) => [r.orders ?? 0, r.cash ?? 0]));
  const before = rows.slice(0, -1);
  const mean = (values) => (values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null);
  const meanOf = (key) => mean(before.map((r) => r[key]).filter((v) => v !== null));
  const [orderMean, cashMean] = [meanOf('orders'), meanOf('cash')];
  return (
    <Box title="ออเดอร์และเงินเข้า 6 เดือน" meta="ล้านบาท" state={state}>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-text-secondary">
        <Key tone="bg-primary">ออเดอร์ใหม่</Key><Key tone="bg-phase-2">เงินรับแล้ว</Key><Key tone="border-2 border-solid border-text-muted">เดือนนี้ ยังไม่จบเดือน</Key>
      </div>
      <div>
        <div className="grid h-[150px] grid-cols-6 gap-2.5" role="img"
          aria-label={rows.map((r) => `${r.label} ออเดอร์ ${inWords(r.orders)} เงินรับ ${inWords(r.cash)}`).join(', ')}>
          {rows.map((r) => (
            <div key={r.month} className="flex h-full items-end justify-center gap-[3px]">
              <Column value={r.orders} max={max} now={r.now} tone="bg-primary" outline="border-primary" />
              <Column value={r.cash} max={max} now={r.now} tone="bg-phase-2" outline="border-phase-2" />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-6 gap-2.5 border-0 border-t border-solid border-border-strong pt-1.5 text-center text-xs text-text-muted">
          {rows.map((r) => (r.now ? <b key={r.month} className="text-text">{r.label}</b> : <span key={r.month}>{r.label}</span>))}
        </div>
      </div>
      {orderMean !== null || cashMean !== null ? <Muted>เฉลี่ยต่อเดือนก่อนหน้านี้ ออเดอร์ <b>{money(orderMean)}</b> · เงินเข้า <b>{money(cashMean)}</b></Muted> : null}
    </Box>
  );
}

export function ExpectedPanel({ ceo, state }) {
  const e = ceo?.expected;
  return (
    <Box title="เงินที่คาดว่าจะเข้า" meta="ตามสัปดาห์ที่พนักงานขายระบุ" state={state}>
      {e ? (
        <>
          <BarList tone="bg-phase-2" rows={e.weeks.map((w, i) => ({ key: w.weekStart, label: weekLabel(w, i), note: `${w.n} งาน`, value: Number(w.value) }))} />
          {e.late.n > 0 ? <Muted>เลยสัปดาห์ที่คาดแล้วยังไม่เข้า <b>{money(e.late.value)}</b> จาก {e.late.n} งาน</Muted> : null}
          {e.noDate.n > 0 ? <Muted>อีก <b>{money(e.noDate.value)}</b> จาก {e.noDate.n} งานยังไม่ระบุสัปดาห์รับเงิน</Muted> : null}
        </>
      ) : null}
    </Box>
  );
}

export function AgingPanel({ ceo, state }) {
  const rows = ageRows(ceo?.receivables);
  const oldest = ceo?.receivables.oldest;
  return (
    <Box title="ค้างรับตามอายุ" meta={ceo ? `รวม ${money(rows.reduce((sum, r) => sum + r.value, 0))}` : null} state={state}>
      <AgeBar rows={rows} tall />
      <ul className="m-0 grid list-none p-0">
        {rows.map((r) => (
          <li key={r.key} data-testid={`age-${r.key}`} className="flex items-center gap-2.5 border-0 border-t border-solid border-border-subtle py-2 text-sm first:border-t-0 mobile:text-md">
            <i className={cn('size-2.5 flex-none rounded-[3px]', r.tone)} />
            <span className="min-w-0 flex-1 text-text-secondary">{r.label} <small className="whitespace-nowrap text-xs text-text-muted">{r.n} งาน</small></span>
            <b className="whitespace-nowrap tabular-nums">{money(r.value)}</b>
          </li>
        ))}
      </ul>
      {oldest ? <Muted>ค้างนานสุด <Link to={`/tickets/${oldest.ticketId}`} className="text-link no-underline hover:underline">{oldest.customerName || 'ไม่ระบุลูกค้า'}</Link> {oldest.days} วัน <b>{money(oldest.value)}</b></Muted> : null}
    </Box>
  );
}

const orNone = (value) => (value > 0 ? money(value) : 'ยังไม่มี');
const pctOf = (part, whole) => Math.round((part / whole) * 100);
/** A rep silent for a week or more stands out. */
const isSilent = (row) => row.pipeline.n > 0 && (daysSince(row.lastUpdateAt) ?? 0) >= 7;

export function TeamTable({ rows, month, state }) {
  const isMobile = useIsMobile();
  const { th, td, num, small, foot } = deskTable;
  if (isMobile) {
    return (
      <Box title="ทีมขาย" meta={`ออเดอร์ ${month}`} state={state} flush={rows.length > 0}>
        {rows.length === 0 ? <Muted>ยังไม่มีข้อมูลทีมขาย</Muted> : rows.map((r) => (
          <PhoneRow key={r.id} data-testid={`team-row-${r.id}`} to={`/tickets?owner=${r.id}`} title={r.name}
            lines={[`งานในมือ ${r.pipeline.n} งาน · ${r.quiet > 0 ? `เงียบ ${r.quiet}` : 'ไม่มีงานเงียบ'}`,
              r.expected > 0 ? `เงินเข้า ${pctOf(r.received, r.expected)}% ของที่คาด` : r.received > 0 ? `เงินเข้า ${money(r.received)}` : null,
              isSilent(r) ? <span key="silent" className="font-bold text-danger-dark">ไม่มีบันทึก {daysSince(r.lastUpdateAt)} วัน</span> : null]}
            trailing={<b className="whitespace-nowrap text-phone-md tabular-nums">{orNone(r.orders.value)}</b>} />
        ))}
      </Box>
    );
  }
  const sum = (pick) => rows.reduce((total, r) => total + pick(r), 0);
  return (
    <Box title="ทีมขาย" meta="เลือกชื่อเพื่อเปิดงานของคนนั้น" state={state} flush={rows.length > 0}>
      {rows.length === 0 ? <Muted>ยังไม่มีข้อมูลทีมขาย</Muted> : (
        <div className="overflow-x-auto">
          <table className={deskTable.table}>
            <thead>
              <tr>
                <th scope="col" className={th}>พนักงานขาย</th>
                {[`ออเดอร์ ${month}`, 'เทียบเดือนก่อนทั้งเดือน', 'งานในมือ'].map((h) => <th key={h} scope="col" className={cn(th, num)}>{h}</th>)}
                <th scope="col" className={th}>งานเงียบ</th>
                {['เงินเข้าจากที่คาด', 'เข้าพบสัปดาห์นี้', 'บันทึกล่าสุด'].map((h) => <th key={h} scope="col" className={cn(th, num)}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} data-testid={`team-row-${r.id}`}>
                  <td className={td}><Link to={`/tickets?owner=${r.id}`} className="font-bold text-link no-underline hover:underline">{r.name}</Link></td>
                  <td className={cn(td, num)}><b>{orNone(r.orders.value)}</b>{r.orders.n > 0 ? <small className={small}>{r.orders.n} งาน</small> : null}</td>
                  <td className={cn(td, num)}>{orNone(r.lastMonth)}{r.lastMonth > 0 ? <small className={small}>ถึงแล้ว {pctOf(r.orders.value, r.lastMonth)}%</small> : null}</td>
                  <td className={cn(td, num)}>{orNone(r.pipeline.value)}<small className={small}>{r.pipeline.n} งาน</small></td>
                  <td className={td}><DeskTag tone={r.quiet > 0 ? 'warn' : 'neutral'}>{r.quiet > 0 ? `${r.quiet} งาน` : 'ไม่มี'}</DeskTag></td>
                  <td className={cn(td, num)}>
                    {orNone(r.received)}
                    {r.expected > 0 ? (
                      <>
                        <small className={small}>จาก {money(r.expected)}</small>
                        <span className="ml-auto mt-1 block w-24"><Track value={r.received} max={r.expected} tone="bg-primary" label={`รับแล้ว ${pctOf(r.received, r.expected)}%`} /></span>
                      </>
                    ) : null}
                  </td>
                  <td className={cn(td, num)}>{r.visitsPlanned > 0 ? `${r.visitsDone} จาก ${r.visitsPlanned} นัด` : 'ไม่มีนัด'}</td>
                  <td className={cn(td, num)}>{isSilent(r) ? <DeskTag tone="bad">{sinceLabel(r.lastUpdateAt)}</DeskTag> : sinceLabel(r.lastUpdateAt)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr data-testid="team-total">
                <td className={foot}>รวมทีม {rows.length} คน</td>
                <td className={cn(foot, num)}>{money(sum((r) => r.orders.value))}</td>
                <td className={cn(foot, num)}>{money(sum((r) => r.lastMonth))}</td>
                <td className={cn(foot, num)}>{money(sum((r) => r.pipeline.value))}</td>
                <td className={foot}>{sum((r) => r.quiet)} งาน</td>
                <td className={cn(foot, num)}>{money(sum((r) => r.received))}</td>
                <td className={cn(foot, num)}>{sum((r) => r.visitsDone)} จาก {sum((r) => r.visitsPlanned)} นัด</td>
                <td className={foot} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </Box>
  );
}

export function OpsStrip({ ceo, E, summary }) {
  const isMobile = useIsMobile();
  const ops = ceo?.operations;
  const transit = E?.imports?.filter((s) => ['IN_TRANSIT', 'AWAITING_CUSTOMS'].includes(s.step)).reduce((sum, s) => sum + s.n, 0);
  const active = summary?.headcount?.active;
  const late = summary?.attendance?.lateToday;
  const cells = [
    ['นำเข้า อยู่ระหว่างทาง', transit == null ? '—' : `${transit} รายการ`, ops ? `รอโรงงานเกิน ${ops.lateImportDays} วัน ${ops.lateImports} รายการ` : null],
    ['ส่งของสัปดาห์นี้', ops ? (ops.deliveriesPlannedThisWeek > 0 ? `${ops.deliveriesDoneThisWeek} จาก ${ops.deliveriesPlannedThisWeek} รอบ` : 'ไม่มีรอบส่ง') : '—', ops?.deliveriesPlannedThisWeek > 0 ? `ส่งแล้ว ${ops.deliveriesDoneThisWeek} รอบ` : null],
    ['ใบกำกับภาษีรอออก', ops ? `${ops.taxInvoicesWaiting} ฉบับ` : '—', ops?.oldestTaxInvoiceDays != null ? `นานสุดรอ ${ops.oldestTaxInvoiceDays} วัน` : null],
    ['ทีมงานวันนี้', active == null ? '—' : `${active} คน`, [ops ? `ลา ${ops.onLeaveToday} คน` : null, late == null ? null : `มาสาย ${late} คน`].filter(Boolean).join(' · ')],
  ];
  if (isMobile) {
    return (
      <Box title="ฝ่ายอื่นวันนี้">
        {cells.map(([label, value, note]) => (
          <div key={label} className="grid gap-0.5"><PhoneKv label={label}>{value}</PhoneKv>{note ? <small className="text-right text-sm text-text-muted">{note}</small> : null}</div>
        ))}
      </Box>
    );
  }
  return (
    <section aria-label="ฝ่ายอื่นวันนี้" className="rounded-md border border-solid border-border bg-surface px-5 py-4">
      <dl className="m-0 grid grid-cols-4 gap-x-6 gap-y-4 nav-drawer:grid-cols-2">
        {cells.map(([label, value, note]) => (
          <div key={label} className="grid content-start gap-0.5">
            <dt className="!m-0 !text-xs !font-bold !text-text-muted">{label}</dt>
            <dd className="m-0 text-xl font-bold tabular-nums !text-text">{value}</dd>
            {note ? <dd className="m-0 text-xs !text-text-muted">{note}</dd> : null}
          </div>
        ))}
      </dl>
    </section>
  );
}
