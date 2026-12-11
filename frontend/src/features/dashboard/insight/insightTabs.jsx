// The four tabs of วิเคราะห์ยอดขาย (spec 0018): ภาพรวม answers "what needs attention", the other three hold the detail.
import { useState } from 'react';
import { ErrorBoundary } from '../../../components/common/ErrorBoundary.jsx';
import { StatusBadge } from '../../../components/common/StatusBadge.jsx';
import { Figure } from '../dashboardParts.jsx';
import { CustomerList, MonthDetail, MonthPicker, MonthSummary, NowDetail } from './insightMonth.jsx';
import { FigureBand, InsightPanel, InsightTable, Pad, ProgressBar, Td } from './insightParts.jsx';
import { Comm, Cust, Designers, PipeByRep, PipeQuality, RepForecastAndQuality, Sales, TimeUse, TopDeals } from './insightSections.jsx';
import { PortalBrands, PortalPipeline, PortalTeamActivity, STALE, usePortalMetrics, weekChange } from './PortalMetrics.jsx';
import {
  availableSections, buildRecommendations, buildWatchList, isNum, millions, ml, pct, pctOf, quarterOf, rangeText, signed,
  staleValue, tabLabel, talkFlags, teamRows,
} from './insightFormat.js';
import { cn } from '../../../utils/cn.js';

const Fallback = () => <p role="alert" className="m-0 text-sm text-danger">แสดงหัวข้อนี้ไม่ได้</p>;
/** One boundary per block: a malformed optional section blanks only itself. */
const Guard = ({ children }) => <ErrorBoundary fallback={Fallback}>{children}</ErrorBoundary>;
const NOWRAP = '[&_td]:whitespace-nowrap [&_th]:whitespace-nowrap';

const sumOf = (rows, key) => rows.reduce((s, r) => s + (Number(r[key]) || 0), 0);

/** The month in progress (received vs forecast, reporters only), else the latest closed month. */
function MonthFigure({ K }) {
  if (K.now) {
    const rows = Array.isArray(K.now.rows) ? K.now.rows.filter((r) => r.recv != null) : [];
    const rc = sumOf(rows, 'recv');
    const fc = sumOf(rows, 'fc');
    return (
      <div className="grid gap-1.5">
        <Figure testId="insight-figure" lead label={`รับเงินแล้ว ${K.now.label} (รวม VAT)`} value={ml(rc)}
          caption={`${pctOf(rc, fc)} ของประมาณการ ${ml(fc)} · ${rows.length} คนที่รายงาน`} />
        <ProgressBar part={rc} whole={fc} tone="bg-primary" label={`รับแล้ว ${pctOf(rc, fc)} ของประมาณการ`} />
      </div>
    );
  }
  const last = K.months.length - 1;
  const d = K.monthly[last];
  return (
    <Figure testId="insight-figure" lead label={`รายรับ ${K.months[last]}`} value={ml(d.total)}
      caption={isNum(d.mom) ? `เทียบเดือนก่อน ${signed(d.mom)}` : 'ไม่รวม VAT'} />
  );
}

function Headline({ K }) {
  const { P } = usePortalMetrics();
  const q = quarterOf(K);
  const dedup = P.get('pipeline_value_dedup');
  const stale = P.get('pipeline_stale_share');
  const staleBaht = P.has ? staleValue(P) : null;
  const twelve = [rangeText(K), q ? `${q.label} เทียบ${q.prev_label} ${signed(q.chg)}` : null].filter(Boolean).join(' · ');
  return (
    <section data-testid="insight-headline" className="insight-rise rounded-md border border-border bg-surface">
      <FigureBand>
        <MonthFigure K={K} />
        <Figure testId="insight-figure" label="รายรับ 12 เดือน" value={ml(K.t12_total)} caption={twelve} danger={q ? q.chg < 0 : false} />
        <Figure testId="insight-figure" label="งานในมือ (นับโครงการละครั้ง)" value={P.has ? ml(dedup?.value) : '—'}
          caption={P.has ? weekChange(dedup?.value, dedup?.previous) : ''} />
        <Figure testId="insight-figure" label="งานในมือที่เงียบเกิน 14 วัน" value={P.has ? pct(stale?.value) : '—'} danger={isNum(stale?.value) && stale.value >= 0.3}
          caption={P.has ? (
            <>
              {staleBaht != null ? <span>{`ราว ${ml(staleBaht)}`}</span> : null}
              {staleBaht != null && isNum(stale?.previous) ? ' · ' : ''}
              {weekChange(stale?.value, stale?.previous, ...STALE)}
            </>
          ) : ''} />
      </FigureBand>
    </section>
  );
}

const TONE_DOT = { bad: 'bg-danger', warn: 'bg-warning', info: 'bg-text-muted' };
const TONE_WORD = { bad: 'ด่วน', warn: 'ควรดู', info: 'ข้อมูล' };

/** ควรดูสัปดาห์นี้: red, then amber, then grey; each opens the tab holding its figures. */
function WatchList({ K, onTab }) {
  const { P } = usePortalMetrics();
  const items = buildWatchList(K, P);
  if (!items.length) return null;
  return (
    <InsightPanel title="ควรดูสัปดาห์นี้" side="เรียงจากเรื่องด่วน">
      <ol data-testid="insight-watch" className="m-0 list-none p-0">
        {items.map((x) => (
          <li key={x.head} data-tone={x.tone} className="flex gap-3 border-b border-border-subtle px-5 py-3.5 last:border-b-0 mobile:px-3.5">
            <span aria-hidden="true" className={cn('mt-2 inline-block size-2 flex-none rounded-pill', TONE_DOT[x.tone])} />
            <div className="grid min-w-0 gap-0.5">
              <strong className="text-md"><span className="sr-only">{TONE_WORD[x.tone]}: </span>{x.head}</strong>
              {x.detail ? <p className="m-0 text-sm text-text-muted">{x.detail}</p> : null}
              <button type="button" onClick={() => onTab(x.tab)}
                className="w-fit cursor-pointer border-0 bg-transparent p-0 text-sm font-semibold text-link underline underline-offset-2 hover:text-info">
                {`ดู${tabLabel(x.tab)}`}
              </button>
            </div>
          </li>
        ))}
      </ol>
    </InsightPanel>
  );
}

/** Chart, the selected month in one line, and its detail on request. */
function Months({ K }) {
  const [picked, setPicked] = useState(null);
  const [open, setOpen] = useState(false);
  const last = K.months.length - 1;
  const sel = picked === 'now' && K.now ? 'now' : picked != null && picked >= 0 && picked <= last ? picked : last;
  return (
    <div className="grid min-w-0 content-start gap-3">
      <MonthPicker K={K} sel={sel} onSelect={setPicked} />
      <MonthSummary K={K} sel={sel} open={open} onToggle={() => setOpen((v) => !v)} />
      {open ? (
        <div id="insight-month-detail-region">
          {/* Keyed on the selection: picking another month remounts the detail, so a malformed month can be left. */}
          <ErrorBoundary key={sel} fallback={() => <p role="alert" className="m-0 text-sm text-danger">แสดงเดือนนี้ไม่ได้{K.months.length > 1 || K.now ? ' เลือกเดือนอื่น' : ''}</p>}>
            {sel === 'now' ? <NowDetail now={K.now} /> : <MonthDetail K={K} sel={sel} />}
          </ErrorBoundary>
        </div>
      ) : null}
    </div>
  );
}

const nowCell = (r) => (!r.now ? '—' : r.now.recv == null ? `ยังไม่รายงาน / ${ml(r.now.fc)}` : `${millions(r.now.recv)} / ${ml(r.now.fc)}`);
const fcTone = (v) => (v >= 0.85 && v <= 1.15 ? 'success' : v >= 0.5 && v <= 2 ? 'warning' : 'danger');
const share = (v, bad) => (isNum(v) ? (bad(v) ? <StatusBadge tone="danger">{pct(v)}</StatusBadge> : pct(v)) : '—');
const coverageCell = (c) => {
  if (!c) return '—';
  if (c.stale_wk > 3) return <StatusBadge tone="danger">ขาด {c.stale_wk} สัปดาห์</StatusBadge>;
  if (isNum(c.weeks) && isNum(c.of) && c.weeks / c.of >= 0.8) return <StatusBadge tone="success">ส่งครบ {c.weeks}/{c.of}</StatusBadge>;
  return <StatusBadge tone="warning">ส่ง {c.weeks ?? '—'}/{c.of ?? '—'} สัปดาห์</StatusBadge>;
};
const qHeader = (K) => {
  const q = quarterOf(K);
  return q ? `${q.label} เทียบ${q.prev_label}` : 'เทียบไตรมาสก่อน';
};
const nowHeader = (K) => `${K.now?.label ?? 'เดือนนี้'} รับแล้ว / ประมาณการ`;

/** ภาพรวม's short team table: revenue share, quarter, this month, and what to talk about. */
function TeamSummary({ K, onTab }) {
  const { P } = usePortalMetrics();
  const rows = teamRows(K, P);
  const top = Math.max(0, ...rows.map((r) => Number(r.rev) || 0));
  return (
    <InsightPanel className={NOWRAP} title="ทีมขายโดยย่อ" side={(
      <button type="button" onClick={() => onTab('team')} className="cursor-pointer border-0 bg-transparent p-0 text-sm font-semibold text-link underline underline-offset-2">ดูทุกตัวชี้วัด</button>
    )}>
      <InsightTable testId="insight-team-summary" cols={[['พนักงานขาย'], ['รายรับ 12 เดือน', true], ['สัดส่วนของทั้งบริษัท'], [qHeader(K), true], [nowHeader(K), true], ['เรื่องที่ควรคุย']]}>
        {rows.map((r, i) => {
          const flags = talkFlags(r);
          return (
            <tr key={`${i}-${r.rep}`}>
              <Td><b>{r.rep}</b></Td>
              <Td right>{ml(r.rev)}</Td>
              <Td><div className="flex min-w-32 items-center gap-2"><div className="flex-1"><ProgressBar part={r.rev} whole={top} label={`${r.rep}: ${pctOf(r.rev, K.t12_total, 1)} ของรายรับ`} /></div><span className="w-12 text-right text-xs tabular-nums">{pctOf(r.rev, K.t12_total, 1)}</span></div></Td>
              <Td right>{isNum(r.qchg) ? <StatusBadge tone={r.qchg < 0 ? 'danger' : 'success'}>{signed(r.qchg)}</StatusBadge> : '—'}</Td>
              <Td right>{nowCell(r)}</Td>
              <Td className="whitespace-normal">{flags.length ? <span className="flex flex-wrap gap-1">{flags.map((f) => <StatusBadge key={f.text} tone={f.tone}>{f.text}</StatusBadge>)}</span> : <span className="text-text-muted">ไม่มี</span>}</Td>
            </tr>
          );
        })}
      </InsightTable>
    </InsightPanel>
  );
}

function Recommendations({ K }) {
  const recs = buildRecommendations(K);
  return recs.length ? (
    <InsightPanel id="recs" title="ข้อเสนอแนะ เรียงตามผลที่คาดว่าจะได้">
      <Pad><ol className="m-0 grid gap-3 pl-5">{recs.map(([head, detail]) => <li key={head}><b>{head}</b><br /><span className="text-xs text-text-muted">{detail}</span></li>)}</ol></Pad>
    </InsightPanel>
  ) : null;
}

export function DataNotes() {
  return (
    <section className="rounded-md border border-border bg-surface px-5 py-4 mobile:px-3.5">
      <details>
        <summary className="cursor-pointer font-bold">หมายเหตุข้อมูล</summary>
        <ul className="mb-0 mt-2 grid gap-1.5 pl-5 text-xs text-text-muted">
          <li>รายรับมาจากไฟล์ค่าคอมของเซลส์ (ถอด VAT แล้ว)</li>
          <li>ประมาณการเทียบกับยอดรับจริง × 1.07 เพราะเซลส์ประมาณการรวม VAT</li>
          <li>งานคาดหวังนับจากไฟล์ล่าสุดของแต่ละคน ตัดรายการซ้ำแล้ว</li>
          <li>งานในมือ งานเงียบ และข้อมูลงานครบ มาจากพอร์ทัล คำนวณใหม่ทุกเช้า 06:00 เทียบกับสิ้นสัปดาห์ก่อน จับคู่กับไฟล์ด้วยชื่อพนักงานที่ตรงกันเท่านั้น</li>
          <li>หน้านี้มีตัวเลขภายใน ห้ามส่งต่อนอก GL&amp;R</li>
        </ul>
      </details>
    </section>
  );
}

export function OverviewTab({ K, onTab }) {
  return (
    <>
      <Guard><Headline K={K} /></Guard>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] items-start gap-[18px] nav-drawer:grid-cols-1">
        <Guard><WatchList K={K} onTab={onTab} /></Guard>
        <Months K={K} />
      </div>
      {K.reps.length ? <Guard><TeamSummary K={K} onTab={onTab} /></Guard> : null}
      <Guard><Recommendations K={K} /></Guard>
    </>
  );
}

/** ทีมขาย: one row per rep from both sources, then every per rep table that was on the page before. */
function TeamTable({ K }) {
  const { P } = usePortalMetrics();
  const rows = teamRows(K, P);
  return (
    <InsightPanel className={NOWRAP} title="ทีมขาย: หนึ่งคนหนึ่งแถว" side={rangeText(K) ? `12 เดือน ${rangeText(K)}` : null}
      foot="รับจริงต่อประมาณการ 85–115% ถือว่าแม่น · งานเงียบเกิน 50% และข้อมูลงานครบต่ำกว่า 50% ขึ้นสีแดง">
      <InsightTable testId="insight-team" cols={[['พนักงานขาย'], ['รายรับ 12 เดือน', true], [qHeader(K), true], [nowHeader(K), true], ['งานในมือ', true],
        ['รับจริงต่อประมาณการ', true], ['งานเงียบเกิน 14 วัน', true], ['ข้อมูลงานครบ', true], ['รายงานสัปดาห์']]}>
        {rows.map((r, i) => (
          <tr key={`${i}-${r.rep}`}>
            <Td><b>{r.rep}</b></Td>
            <Td right>{ml(r.rev)}</Td>
            <Td right>{isNum(r.qchg) ? <StatusBadge tone={r.qchg < 0 ? 'danger' : 'success'}>{signed(r.qchg)}</StatusBadge> : '—'}</Td>
            <Td right>{nowCell(r)}</Td>
            <Td right>{r.pipe ? ml(r.pipe.exp) : '—'}</Td>
            <Td right>{isNum(r.fc) ? <StatusBadge tone={fcTone(r.fc)}>{pct(r.fc)}</StatusBadge> : '—'}</Td>
            <Td right>{share(r.quiet, (v) => v > 0.5)}</Td>
            <Td right>{share(r.hygiene, (v) => v < 0.5)}</Td>
            <Td>{coverageCell(r.coverage)}</Td>
          </tr>
        ))}
      </InsightTable>
    </InsightPanel>
  );
}

export function TeamTab({ K }) {
  const have = availableSections(K);
  return (
    <>
      {K.reps.length ? <Guard><TeamTable K={K} /></Guard> : null}
      <details data-testid="insight-team-detail" className="group rounded-md border border-border bg-surface open:border-transparent open:bg-transparent">
        <summary className="cursor-pointer px-5 py-4 font-bold group-open:px-0 group-open:pt-0 mobile:px-3.5">ตารางรายละเอียด</summary>
        <div className="grid gap-[18px]">
          {have.sales ? <div data-testid="insight-section-sales" className="grid gap-[18px]"><Guard><Sales K={K} /></Guard></div> : null}
          {have.pipe ? <Guard><PipeByRep K={K} /></Guard> : null}
          <Guard><RepForecastAndQuality K={K} /></Guard>
          <Guard><PortalTeamActivity /></Guard>
          <Guard><TimeUse K={K} /></Guard>
        </div>
      </details>
    </>
  );
}

export function PipeTab({ K }) {
  const have = availableSections(K);
  return (
    <>
      <Guard><PortalPipeline /></Guard>
      {K ? <Guard><TopDeals K={K} /></Guard> : null}
      <Guard><PortalBrands /></Guard>
      {have.pipe ? <Guard><PipeQuality K={K} /></Guard> : null}
      <Guard><Designers K={K} /></Guard>
    </>
  );
}

export function CustTab({ K }) {
  const have = availableSections(K);
  return (
    <>
      {have.cust ? <Guard><Cust K={K} /></Guard> : <Guard><CustomerList id="topc" testId="insight-customers-year" title="ลูกค้ารายใหญ่" side="12 เดือนล่าสุด" rows={K.top_customers} total={K.t12_total} /></Guard>}
      {have.comm ? <Guard><Comm K={K} /></Guard> : null}
    </>
  );
}
