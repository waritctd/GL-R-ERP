// The ERP panels of วิเคราะห์ยอดขาย (spec 0020): figures the server computes live from the sales tables
// (GET /api/sales-analytics/erp). Every panel carries a source chip; the two file lines on a rep card carry the file's.
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../../api/index.js';
import { queryKeys } from '../../../api/queryKeys.js';
import { formatMoney, formatThaiDate, dealStageLabel } from '../../../utils/format.js';
import { CANCEL_REASON_LABEL, LOST_REASON_LABEL } from '../../tickets/stageMeta.js';
import { IMPORT_STEPS, importStepMeta } from '../../importProgress/importSteps.js';
import { cn } from '../../../utils/cn.js';
import { InsightPanel, InsightTable, Pad, ProgressBar, Td } from './insightParts.jsx';
import { fileRep, isNum, millions, ml } from './insightFormat.js';
import { usePortalMetrics, weekChange } from './PortalMetrics.jsx';
import {
  PAYMENT_STEP_LABEL, bangkokMonth, buildErpAlerts, ml2, monthLabel, pipelineTotal, previousMonth, rateOf, ratePct, rateTone,
  stageBands, toCollect, weightsText,
} from './erpFormat.js';

/** The one /erp query. The server computes on every request, so a minute of staleness is the only cache. */
export function useSalesErp() {
  return useQuery({ queryKey: queryKeys.salesAnalyticsErp(), queryFn: () => api.salesAnalytics.erp(),
    refetchOnWindowFocus: true, staleTime: 60_000 });
}

const CHIP = { erp: ['ERP', 'bg-success-bg text-success-dark'], file: ['ไฟล์ค่าคอม', 'bg-primary-bg text-primary'] };
/** Where a figure comes from: "ERP" (live) or "ไฟล์ค่าคอม" (the uploaded file). */
export function SourceChip({ source }) {
  const [label, tone] = CHIP[source];
  return (
    <span data-testid="source-chip" data-source={source}
      className={cn('inline-block whitespace-nowrap rounded-pill px-2 py-0.5 text-2xs font-bold leading-normal', tone)}>
      {label}
    </span>
  );
}
const Erp = () => <SourceChip source="erp" />;

const bangkokTime = (iso) => new Date(iso).toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' });

/** The header's two source lines. */
export function InsightSources({ E, K, uploadedAt }) {
  const lastMonth = K?.months?.[K.months.length - 1];
  return (
    <div data-testid="insight-sources" className="grid gap-1 text-xs text-text-secondary">
      <p className="m-0">
        <SourceChip source="erp" />{' '}
        <span>{`คำนวณสดเมื่อเปิดหน้านี้${E?.asOf ? ` · ล่าสุด ${formatThaiDate(E.asOf)} ${bangkokTime(E.asOf)} น.` : ''}`}</span>
      </p>
      <p className="m-0">
        <SourceChip source="file" />{' '}
        <span>{lastMonth
          ? `อัปโหลดราววันที่ 25 · ถึง ${lastMonth}${uploadedAt ? ` · อัปโหลดล่าสุด ${formatThaiDate(uploadedAt)}` : ''}`
          : 'อัปโหลดราววันที่ 25 · ยังไม่มีไฟล์'}</span>
      </p>
    </div>
  );
}

/** One ERP headline card: label + chip, the figure, one line under it. */
function Card({ label, value, sub, tone }) {
  return (
    <section data-testid="erp-figure" className="insight-rise grid min-w-0 content-start gap-1 rounded-md border border-border bg-surface px-4 py-3.5">
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-bold text-text-muted">{label}</span>
        <Erp />
      </div>
      <b className={cn('text-[26px] leading-tight tabular-nums mobile:text-xl', tone === 'warning' ? 'text-warning-dark' : 'text-text')}>{value}</b>
      <small className="text-xs text-text-muted">{sub}</small>
    </section>
  );
}

export function ErpHeadline({ E }) {
  const { P } = usePortalMetrics();
  const thisMonth = bangkokMonth(E.asOf);
  const lastMonth = previousMonth(thisMonth);
  const month = (ym) => (E.ordersByMonth ?? []).find((m) => m.month === ym) ?? { n: 0, value: 0 };
  const now = month(thisMonth);
  const before = month(lastMonth);
  const owed = toCollect(E);
  const pipe = pipelineTotal(E);
  const raw = P.get('pipeline_value_raw');
  const c = E.conversion ?? {};
  const rate = rateOf(c);
  return (
    <div data-testid="erp-headline" className="grid grid-cols-4 gap-4 nav-drawer:grid-cols-2 mobile:grid-cols-1">
      <Card label={`ออเดอร์ ${monthLabel(thisMonth)} (ถึงวันนี้)`} value={ml2(now.value)}
        sub={`${now.n} งาน · ${monthLabel(lastMonth, false)} ทั้งเดือน ${ml2(before.value)} ${before.n} งาน`} />
      <Card label="เงินรอเก็บ" tone="warning" value={ml(owed.value)}
        sub={`ใบแจ้งมัดจำค้าง ${E.unpaidNoticeCount ?? 0} ใบ ${ml(E.unpaidNoticeTotal)} (รวม VAT) · ยังไม่ออกใบแจ้ง ${owed.noNotice.n} งาน ${ml(owed.noNotice.value)}`} />
      <Card label="งานในมือ" value={ml(pipe.value)}
        sub={[weekChange(raw?.value, raw?.previous), `ประมาณการ ${ml(pipe.weighted)}`].filter(Boolean).join(' · ')} />
      <Card label="เสนอราคาแล้วได้ออเดอร์" value={ratePct(rate)}
        sub={[`${c.ordered ?? 0} จาก ${c.quoted ?? 0} งาน`, isNum(c.medianDays) ? `กลาง ${Math.round(c.medianDays)} วัน` : null,
          isNum(c.quotesPerDeal) ? `${c.quotesPerDeal.toFixed(1)} ใบเสนอราคาต่องาน` : null].filter(Boolean).join(' · ')} />
    </div>
  );
}

const CHART_MONTHS = 6;
/** Orders per Bangkok month, the last six months; the month in progress is lighter and says so. */
export function ErpOrdersChart({ E }) {
  const thisMonth = bangkokMonth(E.asOf);
  const months = (E.ordersByMonth ?? []).slice(-CHART_MONTHS);
  const max = Math.max(0, ...months.map((m) => Number(m.value) || 0));
  return (
    <InsightPanel data-testid="erp-orders-panel" title="ออเดอร์รายเดือน" side={<Erp />}
      foot={`มูลค่างานที่ลูกค้ายืนยันสั่งซื้อในเดือนนั้น หน่วยล้านบาท · ${monthLabel(thisMonth, false)} นับถึงวันนี้`}>
      <Pad>
        {months.length ? (
          <div data-testid="erp-orders-chart" className="flex h-48 items-end gap-3 mobile:gap-1.5">
            {months.map((m) => {
              const current = m.month === thisMonth;
              const v = (Number(m.value) || 0) / 1e6;
              return (
                <div key={m.month} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1">
                  <span className="text-xs font-bold tabular-nums">{v.toFixed(2)}</span>
                  <div role="img" aria-label={`${monthLabel(m.month)} ${v.toFixed(2)} ล้านบาท ${m.n} งาน${current ? ' (ถึงวันนี้)' : ''}`}
                    className={cn('insight-grow-y w-full max-w-16 min-h-0.5 rounded-t', current ? 'bg-success/50' : 'bg-success')}
                    style={{ height: `${max ? Math.max(1, ((Number(m.value) || 0) / max) * 78) : 0}%` }} />
                  <span className="whitespace-nowrap text-2xs text-text-muted">{monthLabel(m.month, false)}</span>
                  <span className="whitespace-nowrap text-2xs text-text-muted">{`${m.n} งาน`}</span>
                </div>
              );
            })}
          </div>
        ) : <p className="m-0 text-sm text-text-muted">ยังไม่มีออเดอร์ในระบบ</p>}
      </Pad>
    </InsightPanel>
  );
}

const linkButton = 'min-h-11 cursor-pointer whitespace-nowrap border-0 bg-transparent p-0 text-sm font-bold text-link underline underline-offset-2 hover:text-info';

/** ควรดูวันนี้: computed here from the ERP figures; each item opens the tab holding its detail. */
export function ErpAlerts({ E, onTab }) {
  const items = buildErpAlerts(E);
  return (
    <InsightPanel data-testid="erp-alerts-panel" title="ควรดูวันนี้" side={<Erp />}>
      {items.length ? (
        <ol data-testid="erp-alerts" className="m-0 list-none px-5 py-1 mobile:px-3.5">
          {items.map((a) => (
            <li key={a.id} data-alert={a.id} className="flex flex-wrap items-center justify-between gap-x-3 border-b border-border-subtle py-1.5 last:border-b-0">
              <span className="min-w-0 flex-[1_1_240px]"><b>{a.head}</b> <span className="text-text-secondary">{a.text}</span></span>
              <button type="button" className={linkButton} onClick={() => onTab(a.tab)}>{a.link}</button>
            </li>
          ))}
        </ol>
      ) : <Pad><p className="m-0 text-sm text-text-muted">ไม่มีเรื่องที่ต้องดูวันนี้</p></Pad>}
    </InsightPanel>
  );
}

const count = (c) => (c && c.n > 0 ? `${ml2(c.value)} · ${c.n} งาน` : '—');
const TONE_TEXT = { success: 'text-success-dark', warning: 'text-warning-dark', danger: 'text-danger', muted: 'text-text-muted' };
const TONE_BAR = { success: 'bg-success', warning: 'bg-warning', danger: 'bg-danger', muted: 'bg-text-muted' };

function Kv({ label, children }) {
  return (
    <div data-testid="erp-kv" className="flex items-baseline justify-between gap-3 border-b border-border-subtle py-1.5 tabular-nums last:border-b-0">
      <span>{label}</span><span className="text-right">{children}</span>
    </div>
  );
}

/** ทีมขาย: one card per rep, biggest pipeline first; the two file lines join the file's rep by exact name. */
export function ErpRepCards({ E, K }) {
  const thisMonth = bangkokMonth(E.asOf);
  const reps = (E.reps ?? []).slice().sort((a, b) => (Number(b.pipeline?.value) || 0) - (Number(a.pipeline?.value) || 0));
  if (!reps.length) return <p className="m-0 rounded-md border border-border bg-surface p-5 text-sm text-text-muted">ยังไม่มีงานของเซลส์ในระบบ</p>;
  return (
    <>
      <div className="grid grid-cols-3 gap-4 nav-drawer:grid-cols-2 mobile:grid-cols-1">
        {reps.map((r) => {
          const rate = rateOf(r);
          const tone = rateTone(rate);
          const f = fileRep(K, r.repName);
          return (
            <article key={r.repId} data-testid="erp-rep-card" data-rep={r.repName}
              className="insight-rise grid min-w-0 content-start rounded-md border border-border bg-surface px-4 py-3.5">
              <div className="flex items-baseline justify-between gap-2">
                <b className="min-w-0 break-words text-lg-plus">{r.repName}</b>
                <span className={cn('whitespace-nowrap text-xs font-bold', TONE_TEXT[tone])}>{`ปิดการขาย ${ratePct(rate)}`}</span>
              </div>
              <div className="mb-2.5 mt-2"><ProgressBar part={rate ?? 0} whole={1} tone={TONE_BAR[tone]} label={`ปิดการขาย ${ratePct(rate)}`} /></div>
              <Kv label={`ออเดอร์ ${monthLabel(thisMonth, false)}`}><b>{count(r.ordersThisMonth)}</b></Kv>
              <Kv label={`ออเดอร์ ${monthLabel(previousMonth(thisMonth), false)}`}>{count(r.ordersLastMonth)}</Kv>
              <Kv label="งานในมือ">{r.pipeline?.n ? `${ml(r.pipeline.value)} · ${r.pipeline.n} งาน` : '—'}</Kv>
              <Kv label="เงินรอเก็บ"><span className="font-semibold">{count(r.toCollect)}</span></Kv>
              <Kv label="กิจกรรม 30 วัน">{r.activity30d ?? 0}</Kv>
              <div data-testid="erp-file-lines" className="mt-1.5 border-t-2 border-primary-bg pt-1">
                <div className="flex justify-end"><SourceChip source="file" /></div>
                <Kv label="รายรับ 12 เดือน">{f ? ml(f.rev) : '—'}</Kv>
                <Kv label="ค่าคอม 12 เดือน">{f && isNum(f.comm) ? formatMoney(f.comm) : '—'}</Kv>
              </div>
            </article>
          );
        })}
      </div>
      <p className="m-0 text-xs text-text-muted">
        ปิดการขาย = งานที่ได้ออเดอร์ ÷ งานที่ออกใบเสนอราคาแล้ว · กิจกรรม = โทร ประชุม ส่งตัวอย่าง ติดตามใบเสนอราคา ที่บันทึกในงาน 30 วันล่าสุด
        · ทุกบรรทัดมาจาก ERP ยกเว้นสองบรรทัดล่างที่มาจากไฟล์ค่าคอม (จับคู่ด้วยชื่อที่ตรงกันเท่านั้น)
      </p>
    </>
  );
}

/** label left, value right, a bar under it. */
function BarItem({ label, value, part, whole, tone = 'bg-success', ...rest }) {
  return (
    <li className="grid gap-1" {...rest}>
      <div className="flex items-baseline justify-between gap-3 tabular-nums"><span className="min-w-0">{label}</span><span className="text-right">{value}</span></div>
      <ProgressBar part={part} whole={whole} tone={tone} label={`${label}: ${typeof value === 'string' ? value : ''}`} />
    </li>
  );
}
const Bars = ({ children, testId }) => <ul data-testid={testId} className="m-0 grid list-none gap-2.5 px-5 py-4 mobile:px-3.5">{children}</ul>;
const Rows = ({ children, testId }) => <ul data-testid={testId} className="m-0 list-none px-5 py-1.5 mobile:px-3.5">{children}</ul>;
const Row = ({ children, ...rest }) => (
  <li className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-b border-border-subtle py-2 tabular-nums last:border-b-0" {...rest}>{children}</li>
);
const Muted = ({ children }) => <span className="text-xs text-text-muted">{children}</span>;
const Empty = ({ children }) => <Pad><p className="m-0 text-sm text-text-muted">{children}</p></Pad>;

export function ErpFunnel({ E }) {
  const c = E.conversion ?? {};
  const rows = [['ออกใบเสนอราคาแล้ว', c.quoted, 'bg-primary/40'], ['ได้ออเดอร์', c.ordered, 'bg-success'], ['เสียงานหรือยกเลิก', c.lostOrCancelled, 'bg-danger/50']];
  const foot = [isNum(c.medianDays) ? `ครึ่งหนึ่งของงานที่ได้ออเดอร์ ปิดภายใน ${Math.round(c.medianDays)} วันหลังใบเสนอราคาใบแรก` : null,
    isNum(c.quotesPerDeal) ? `เฉลี่ย ${c.quotesPerDeal.toFixed(1)} ใบเสนอราคาต่องาน` : null].filter(Boolean).join(' · ');
  return (
    <InsightPanel data-testid="erp-funnel-panel" title="จากใบเสนอราคาถึงออเดอร์" side={<Erp />} foot={foot || null}>
      <Bars testId="erp-funnel">
        {rows.map(([label, n, tone]) => <BarItem key={label} label={label} value={`${n ?? 0} งาน`} part={n} whole={c.quoted} tone={tone} />)}
      </Bars>
    </InsightPanel>
  );
}

export function ErpStageForecast({ E }) {
  const bands = stageBands(E.stages);
  const total = pipelineTotal(E);
  return (
    <InsightPanel data-testid="erp-stages-panel" title="ประมาณการ ถ่วงตามขั้นงาน" side={<Erp />}
      foot="หน่วยล้านบาท · โอกาสต่อขั้นงานเป็นค่าตั้งต้นที่เจ้าของอนุมัติ">
      {bands.length ? (
        <InsightTable testId="erp-stages" cols={[['ขั้นงาน'], ['งาน', true], ['มูลค่า', true], ['โอกาส', true], ['ประมาณการ', true]]}>
          {bands.map((b) => (
            <tr key={b.label}>
              <Td><b>{b.label}</b></Td><Td right>{String(b.n)}</Td><Td right>{millions(b.value)}</Td><Td right>{weightsText(b.weights)}</Td>
              <Td right><b>{millions(b.weighted)}</b></Td>
            </tr>
          ))}
          <tr>
            <Td><b>รวม</b></Td><Td right>{String(total.n)}</Td><Td right>{millions(total.value)}</Td><Td right>{''}</Td><Td right><b>{millions(total.weighted)}</b></Td>
          </tr>
        </InsightTable>
      ) : <Empty>ไม่มีงานเปิดอยู่</Empty>}
    </InsightPanel>
  );
}

export function ErpBrands({ E }) {
  const brands = E.brands ?? [];
  const top = Math.max(0, ...brands.map((b) => Number(b.value) || 0));
  return (
    <InsightPanel data-testid="erp-brands-panel" title="แบรนด์ที่เสนอราคา" side={<Erp />} foot="มูลค่าในใบเสนอราคาที่อนุมัติแล้ว (ไม่รวม VAT) · 8 แบรนด์แรก">
      {brands.length ? (
        <Bars testId="erp-brands">
          {brands.map((b) => (
            <BarItem key={b.brand} label={b.brand} part={b.value} whole={top}
              value={<><b>{ml(b.value)}</b> <Muted>{`· ${b.lines} รายการ`}</Muted></>} />
          ))}
        </Bars>
      ) : <Empty>ยังไม่มีใบเสนอราคาที่อนุมัติ</Empty>}
    </InsightPanel>
  );
}

export function ErpLost({ E }) {
  const lost = E.lost ?? [];
  const cancelled = E.cancelled ?? [];
  const top = Math.max(0, ...lost.map((l) => Number(l.n) || 0));
  const lostN = lost.reduce((s, l) => s + (Number(l.n) || 0), 0);
  const lostV = lost.reduce((s, l) => s + (Number(l.value) || 0), 0);
  const cancelN = cancelled.reduce((s, l) => s + (Number(l.n) || 0), 0);
  const why = cancelled.map((c) => `${CANCEL_REASON_LABEL[c.reason] ?? 'ไม่ระบุ'} ${c.n}`).join(' · ');
  return (
    <InsightPanel data-testid="erp-lost-panel" title="เหตุผลที่เสียงาน" side={<Erp />}
      foot={`เสียงาน ${lostN} งาน รวม ${ml(lostV)} · ยกเลิกอีก ${cancelN} งาน${why ? ` (${why})` : ''}`}>
      {lost.length ? (
        <Bars testId="erp-lost">
          {lost.map((l) => (
            <BarItem key={l.reason ?? 'none'} label={LOST_REASON_LABEL[l.reason] ?? 'ไม่ระบุ'} part={l.n} whole={top} tone="bg-danger"
              value={<><b>{`${l.n} งาน`}</b> <Muted>{`· ${ml(l.value)}`}</Muted></>} />
          ))}
        </Bars>
      ) : <Empty>ยังไม่มีงานที่เสีย</Empty>}
    </InsightPanel>
  );
}

export function ErpTopDeals({ E }) {
  const deals = E.topDeals ?? [];
  return (
    <InsightPanel data-testid="erp-top-deals-panel" title="งานใหญ่ที่สุด" side={<Erp />} foot="งานเปิด นับโครงการละครั้ง (งานที่มูลค่าสูงสุดของโครงการ)">
      {deals.length ? (
        <Rows testId="erp-top-deals">
          {deals.map((d) => (
            <Row key={d.ticketId} data-code={d.code}>
              <span className="min-w-0">
                <Link to={`/tickets/${d.ticketId}`} className="font-bold text-link">{d.title || d.code}</Link>
                {' '}<Muted>{`· ${d.repName ?? '—'} · ${dealStageLabel(d.stage).label}`}</Muted>
              </span>
              <b className="whitespace-nowrap">{ml(d.value)}</b>
            </Row>
          ))}
        </Rows>
      ) : <Empty>ไม่มีงานเปิดอยู่</Empty>}
    </InsightPanel>
  );
}

export function ErpDesigners({ E }) {
  const rows = E.designers ?? [];
  return (
    <InsightPanel data-testid="erp-designers-panel" title="บริษัทออกแบบ" side={<Erp />}
      foot={`หน่วยล้านบาท · ${E.openDealsWithDesigner ?? 0} จาก ${E.openDeals ?? 0} งานเปิดระบุบริษัทออกแบบ`}>
      {rows.length ? (
        <Rows testId="erp-designers">
          {rows.map((d) => (
            <Row key={d.name}>
              <span className="min-w-0"><b>{d.name}</b> <Muted>{`· ${d.deals} งาน`}</Muted></span>
              <span className="whitespace-nowrap">เปิด <b>{millions(d.openValue)}</b>{` · ได้ ${Number(d.orderedValue) > 0 ? millions(d.orderedValue) : '—'}`}</span>
            </Row>
          ))}
        </Rows>
      ) : <Empty>ยังไม่มีงานที่ระบุบริษัทออกแบบ</Empty>}
    </InsightPanel>
  );
}

const MONEY_DOT = { CUSTOMER_CONFIRMED: 'bg-warning', DEPOSIT_NOTICE_ISSUED: 'bg-warning', DEPOSIT_PAID: 'bg-info', AWAITING_FINAL_PAYMENT: 'bg-primary', FULLY_PAID: 'bg-success' };

export function ErpMoney({ E }) {
  return (
    <InsightPanel data-testid="erp-money-panel" title="เงินอยู่ขั้นไหน" side={<Erp />} foot="มูลค่างานของออเดอร์ที่ยังเปิดอยู่ (ไม่รวม VAT) · สองบรรทัดบนคือเงินที่ยังไม่เข้า">
      <Rows testId="erp-money">
        {(E.money ?? []).map((m) => (
          <Row key={m.paymentStatus}>
            <span className="flex items-center gap-2">
              <span aria-hidden="true" className={cn('inline-block size-2.5 rounded-sm', MONEY_DOT[m.paymentStatus] ?? 'bg-text-muted')} />
              {PAYMENT_STEP_LABEL[m.paymentStatus] ?? m.paymentStatus}
            </span>
            <span className="whitespace-nowrap"><b>{`${m.n} งาน`}</b>{` · ${ml2(m.value)}`}</span>
          </Row>
        ))}
      </Rows>
    </InsightPanel>
  );
}

export function ErpNotices({ E }) {
  const rows = E.unpaidNotices ?? [];
  const total = Number(E.unpaidNoticeTotal) || 0;
  return (
    <InsightPanel data-testid="erp-notices-panel" title="ใบแจ้งมัดจำที่ยังไม่ชำระ" side={<Erp />}
      foot={`${E.unpaidNoticeCount ?? 0} ใบ รวม ${(total / 1e6).toFixed(2)} ล้านบาท (รวม VAT) · เรียงตามยอด`}>
      {rows.length ? (
        <Rows testId="erp-notices">
          {rows.map((n) => (
            <Row key={n.depositNoticeId}>
              <span className="min-w-0">
                <b>{n.customerName || 'ไม่ระบุลูกค้า'}</b>{' '}
                <Muted>{`· ${n.docNumber ?? '—'} · ${isNum(n.days) ? `${n.days} วัน` : '—'}${n.repName ? ` · ${n.repName}` : ''}`}</Muted>
              </span>
              <b className="whitespace-nowrap">{formatMoney(n.totalPayable)}</b>
            </Row>
          ))}
        </Rows>
      ) : <Empty>ไม่มีใบแจ้งมัดจำค้างชำระ</Empty>}
    </InsightPanel>
  );
}

export function ErpOwed({ E }) {
  const reps = (E.reps ?? []).filter((r) => r.toCollect?.n > 0)
    .sort((a, b) => (Number(b.toCollect.value) || 0) - (Number(a.toCollect.value) || 0));
  const cell = (c) => (c?.n > 0 ? `${c.n} งาน · ${ml2(c.value)}` : '—');
  return (
    <InsightPanel data-testid="erp-owed-panel" title="เงินรอเก็บ แยกตามเซลส์" side={<Erp />}>
      {reps.length ? (
        <InsightTable testId="erp-owed" cols={[['เซลส์'], ['ยังไม่ออกใบแจ้ง', true], ['รอชำระมัดจำ', true]]}>
          {reps.map((r) => (
            <tr key={r.repId}><Td><b>{r.repName}</b></Td><Td right>{cell(r.awaitingNotice)}</Td><Td right>{cell(r.awaitingDeposit)}</Td></tr>
          ))}
        </InsightTable>
      ) : <Empty>ไม่มีเงินรอเก็บ</Empty>}
    </InsightPanel>
  );
}

const SLOW_DAYS = 45;
/** Import requests per step in the app's S12–S17 order; a step averaging more than 45 days is red. */
export function ErpImports({ E }) {
  const byStep = new Map((E.imports ?? []).map((s) => [s.step, s]));
  const rows = IMPORT_STEPS.map((s) => byStep.get(s.code) ?? { step: s.code, n: 0, avgDays: null });
  const top = Math.max(0, ...rows.map((r) => Number(r.n) || 0));
  const total = rows.reduce((s, r) => s + (Number(r.n) || 0), 0);
  return (
    <InsightPanel data-testid="erp-imports-panel" title="ใบขอนำเข้า อยู่ขั้นไหน" side={<Erp />}
      foot={`${total} ใบ · จำนวนวันคือค่าเฉลี่ยที่อยู่ในขั้นนั้น เกิน ${SLOW_DAYS} วันเป็นสีแดง`}>
      <Bars testId="erp-imports">
        {rows.map((r) => {
          const done = r.step === 'RECEIVED';
          const slow = !done && isNum(r.avgDays) && r.avgDays > SLOW_DAYS;
          return (
            <BarItem key={r.step} data-step={r.step} data-slow={String(slow)} label={importStepMeta(r.step)?.label ?? r.step}
              part={r.n} whole={top} tone={done ? 'bg-success' : slow ? 'bg-warning' : 'bg-info'}
              value={<><b>{`${r.n} ใบ`}</b>{' '}<span className={cn('text-xs', slow ? 'font-bold text-danger' : 'text-text-muted')}>
                {done ? '· ถึงโกดังแล้ว' : `· เฉลี่ย ${isNum(r.avgDays) ? Math.round(r.avgDays) : '—'} วัน`}</span></>} />
          );
        })}
      </Bars>
    </InsightPanel>
  );
}

export function ErpWaiting({ E }) {
  const rows = E.waitingBrands ?? [];
  return (
    <InsightPanel data-testid="erp-waiting-panel" title="แบรนด์ที่รอโรงงานนานสุด" side={<Erp />}
      foot={`ใบที่ยังอยู่ขั้น${importStepMeta('CONTACTED').label} หรือ${importStepMeta('ORDERED').label}`}>
      {rows.length ? (
        <Rows testId="erp-waiting">
          {rows.map((w) => (
            <Row key={w.brand ?? 'none'}>
              <span><b>{w.brand || 'ไม่ระบุแบรนด์'}</b> <Muted>{`· ${w.n} ใบ`}</Muted></span>
              <span className={cn('whitespace-nowrap font-semibold', w.oldestDays > 120 ? 'text-danger' : 'text-warning-dark')}>{`เก่าสุด ${w.oldestDays ?? '—'} วัน`}</span>
            </Row>
          ))}
        </Rows>
      ) : <Empty>ไม่มีใบขอนำเข้าที่รอโรงงาน</Empty>}
    </InsightPanel>
  );
}

