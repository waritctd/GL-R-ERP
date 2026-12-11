import { useQuery } from '@tanstack/react-query';
import { api } from '../../../api/index.js';
import { queryKeys } from '../../../api/queryKeys.js';
import { Skeleton } from '../../../components/common/Skeleton.jsx';
import { formatMoney, formatThaiDate } from '../../../utils/format.js';
import { useIsMobile } from '../../../hooks/useIsMobile.js';
import { PHONE_PAD, PhoneCard, PhoneKv, PhoneRow, PhoneSection } from '../../../components/common/phone.jsx';
import { BarRow } from './insightPhone.jsx';
import { Figure, failed } from '../dashboardParts.jsx';
import { isNum, ml, num, pct, pctOf, portalIndex } from './insightFormat.js';
import { FigureBand, InsightPanel, InsightTable, Td } from './insightParts.jsx';

// The weekly figures computed inside the portal (analytics.metric_weekly). Every number is shown as served; the only
// derived one is the quiet share in baht (spec 0018), labelled "ราว".

const NOWRAP = '[&_td]:whitespace-nowrap [&_th]:whitespace-nowrap';
const sqm = (v) => (isNum(v) ? `${Math.round(v).toLocaleString('en-US')} ตร.ม.` : '—');
const baht = (v) => (isNum(v) ? formatMoney(v) : '—');

// The four checks of analytics.dq_check (V223). An unknown key is shown as it comes.
const CHECK_LABEL = {
  stage_mapped: 'งานที่ยังไม่ได้จับคู่ขั้นงาน',
  quote_line_brand_present: 'รายการสินค้าในใบเสนอราคาที่ไม่มีแบรนด์',
  won_deal_has_value: 'งานที่ได้รับคำสั่งซื้อแล้วแต่ไม่มีมูลค่า',
  test_flag_reviewed: 'งานที่ชื่อเหมือนงานทดสอบแต่ยังไม่ได้ตรวจสอบ',
};

/** "เทียบสัปดาห์ก่อน +2.0 ล้าน": only when this week and the week before are both numbers. */
export function weekChange(value, previous, fmt = ml, delta = (v, p) => v - p) {
  if (!isNum(value) || !isNum(previous)) return '';
  const d = delta(value, previous);
  return `เทียบสัปดาห์ก่อน ${d > 0 ? '+' : ''}${fmt(d)}`;
}
// Percentage points between the two rounded percentages, so the change agrees with the two figures shown.
export const STALE = [(d) => `${d} จุด`, (v, p) => Math.round(v * 100) - Math.round(p * 100)];

/** The one /metrics query; every block calls it, React Query fetches once. */
export function usePortalMetrics() {
  const query = useQuery({ queryKey: queryKeys.salesAnalyticsMetrics(), queryFn: () => api.salesAnalytics.metrics(),
    refetchOnWindowFocus: true, staleTime: 10 * 60_000 });
  return { query, P: portalIndex(query.data) };
}

/** "สัปดาห์เริ่ม … · คำนวณเมื่อ …" with the VAT note; nothing until the portal has a week. */
export function PortalWeekLine() {
  const { query } = usePortalMetrics();
  const d = query.data;
  if (failed(query)) return <p role="alert" className="m-0 text-sm text-danger">โหลดตัวเลขรายสัปดาห์ไม่สำเร็จ</p>;
  if (!d?.weekStart) return null;
  return (
    <span className="text-xs text-text-muted">
      <span data-testid="portal-week">{`สัปดาห์เริ่ม ${formatThaiDate(`${d.weekStart}T00:00:00`)} · คำนวณเมื่อ ${formatThaiDate(d.computedAt)}`}</span>
      {' · '}มูลค่าทั้งหมดไม่รวม VAT
    </span>
  );
}

/** The failed data checks, above every tab: the figures below may be off until they are fixed. */
export function PortalChecks() {
  const { query } = usePortalMetrics();
  const failedChecks = (query.data?.checks ?? []).filter((c) => !c.passed);
  if (!failedChecks.length) return null;
  return (
    <div role="status" data-testid="portal-checks" className="rounded-md border border-solid border-warning-border bg-warning-bg-soft p-3.5 text-sm">
      <b>ตรวจพบข้อมูลที่ต้องตรวจสอบก่อนใช้ตัวเลขนี้</b>
      <ul className="m-0 mt-1 list-disc pl-5">{failedChecks.map((c) => <li key={c.key}>{CHECK_LABEL[c.key] ?? c.key}: {c.detail}</li>)}</ul>
    </div>
  );
}

/** The three pipeline figures (งานในมือ tab). */
export function PortalPipeline() {
  const isMobile = useIsMobile();
  const { query, P } = usePortalMetrics();
  if (query.isLoading) return <Skeleton height={120} />;
  if (!P.has) {
    return query.data ? (
      <p data-testid="portal-metrics-empty" className="m-0 rounded-md border border-border bg-surface p-5 text-sm text-text-muted">
        ยังไม่มีตัวเลขรายสัปดาห์ — ระบบคำนวณทุกเช้าวันจันทร์
      </p>
    ) : null;
  }
  const rows = [
    ['pipeline_value_dedup', 'มูลค่า pipeline (นับโครงการละครั้ง)', ml],
    ['pipeline_value_raw', 'มูลค่า pipeline (รวมทุกงาน)', ml],
    ['pipeline_stale_share', 'สัดส่วน pipeline ที่เงียบเกิน 14 วัน', pct, STALE],
  ];
  if (isMobile) {
    return (
      <PhoneCard className={PHONE_PAD} data-testid="portal-metrics">
        <h2 className="m-0 text-phone-md">มูลค่า pipeline</h2>
        {rows.map(([key, label, fmt, diff]) => {
          const m = P.get(key);
          return (
            <div key={key}>
              <PhoneKv label={label}>{key === 'pipeline_stale_share' ? fmt(m?.value) : baht(m?.value)}</PhoneKv>
              <small className="text-sm text-text-muted">{weekChange(m?.value, m?.previous, ...(diff ?? [baht]))}</small>
            </div>
          );
        })}
      </PhoneCard>
    );
  }
  return (
    <InsightPanel data-testid="portal-metrics" title="มูลค่า pipeline">
      <FigureBand>
        {rows.map(([key, label, fmt, diff]) => {
          const m = P.get(key);
          return <Figure key={key} lead={key === 'pipeline_value_dedup'} label={label} value={fmt(m?.value)} caption={weekChange(m?.value, m?.previous, ...(diff ?? [ml]))} />;
        })}
      </FigureBand>
    </InsightPanel>
  );
}

/** Stage moves, activities, quiet share and data completeness per rep this week (ทีมขาย detail). */
export function PortalTeamActivity() {
  const isMobile = useIsMobile();
  const { P } = usePortalMetrics();
  if (!P.has) return null;
  const val = P.val;
  const active = (dim) => [val('rep_quiet_deal_share', dim), val('hygiene_score', dim)].some(isNum)
    || [val('rep_stage_moves_week', dim), val('rep_activities_week', dim)].some((v) => isNum(v) && v > 0);
  const reps = [...new Map(P.metrics.filter((m) => m.dimension.startsWith('rep=')).map((m) => [m.dimension, m.label])).entries()]
    .filter(([dim]) => active(dim)).sort((a, b) => a[1].localeCompare(b[1], 'th'));
  if (!reps.length) return null;
  if (isMobile) {
    return (
      <PhoneSection title="ทีมขายสัปดาห์นี้">
        <PhoneCard data-testid="portal-team">
          {reps.map(([dim, label]) => (
            <PhoneRow key={dim} title={label} lines={[
              `เลื่อนขั้นงาน ${num(val('rep_stage_moves_week', dim))} ครั้ง · กิจกรรม ${num(val('rep_activities_week', dim))}`,
              `เงียบเกิน 14 วัน ${pct(val('rep_quiet_deal_share', dim))} · ข้อมูลครบถ้วน ${pct(val('hygiene_score', dim))}`,
            ]} />
          ))}
        </PhoneCard>
      </PhoneSection>
    );
  }
  return (
    <InsightPanel className={NOWRAP} title="ทีมขายสัปดาห์นี้" side="จากงานในพอร์ทัล">
      <InsightTable testId="portal-team" cols={[['พนักงาน'], ['เลื่อนขั้นงาน (ครั้ง)', true], ['กิจกรรมที่บันทึก', true], ['งานที่เงียบเกิน 14 วัน', true], ['ข้อมูลงานครบถ้วน', true]]}>
        {reps.map(([dim, label]) => (
          <tr key={dim}>
            <Td><b>{label}</b></Td><Td right>{num(val('rep_stage_moves_week', dim))}</Td><Td right>{num(val('rep_activities_week', dim))}</Td>
            <Td right>{pct(val('rep_quiet_deal_share', dim))}</Td><Td right>{pct(val('hygiene_score', dim))}</Td>
          </tr>
        ))}
      </InsightTable>
    </InsightPanel>
  );
}

/** Quoted value, area and ordered value per brand (งานในมือ tab). */
export function PortalBrands() {
  const isMobile = useIsMobile();
  const { P } = usePortalMetrics();
  if (!P.has) return null;
  const quoted = (dim) => P.val('quoted_value', dim);
  const brands = [...new Map(P.metrics.filter((m) => m.dimension.startsWith('brand=')).map((m) => [m.dimension, m.label])).entries()]
    .sort((a, b) => (isNum(quoted(b[0])) ? quoted(b[0]) : -1) - (isNum(quoted(a[0])) ? quoted(a[0]) : -1));
  if (!brands.length) return null;
  const quotedTotal = brands.reduce((sum, [dim]) => sum + (isNum(quoted(dim)) ? quoted(dim) : 0), 0);
  const foot = 'ได้รับคำสั่งซื้อ = งานที่อยู่ขั้นรับคำสั่งซื้อหรือหลังจากนั้น · นับโครงการละครั้ง';
  if (isMobile) {
    const brandTop = Math.max(0, ...brands.map(([dim]) => (isNum(quoted(dim)) ? quoted(dim) : 0)));
    return (
      <div data-testid="portal-brands-panel"><PhoneSection title="เสนอราคาตามแบรนด์" meta="มูลค่าที่เสนอราคา">
        <PhoneCard data-testid="portal-brands">
          {brands.map(([dim, label]) => (
            <BarRow key={dim} label={label} value={`${baht(quoted(dim))} · ${pctOf(quoted(dim), quotedTotal)}`} part={isNum(quoted(dim)) ? quoted(dim) : 0} whole={brandTop}
              line={`${sqm(P.val('quoted_sqm', dim))} · ได้รับคำสั่งซื้อ ${baht(P.val('ordered_value', dim))}`} />
          ))}
        </PhoneCard>
        <p className="m-0 px-1 text-sm text-text-muted">{foot}</p>
      </PhoneSection></div>
    );
  }
  return (
    <InsightPanel className={NOWRAP} data-testid="portal-brands-panel" title="เสนอราคาตามแบรนด์" foot={foot}>
      <InsightTable testId="portal-brands" cols={[['แบรนด์'], ['มูลค่าที่เสนอราคา', true], ['สัดส่วนของยอดที่เสนอ', true], ['พื้นที่ที่เสนอราคา', true], ['มูลค่าที่ได้รับคำสั่งซื้อ', true]]}>
        {brands.map(([dim, label]) => (
          <tr key={dim}>
            <Td><b>{label}</b></Td><Td right>{ml(quoted(dim))}</Td><Td right>{pctOf(quoted(dim), quotedTotal)}</Td>
            <Td right>{sqm(P.val('quoted_sqm', dim))}</Td><Td right>{ml(P.val('ordered_value', dim))}</Td>
          </tr>
        ))}
      </InsightTable>
    </InsightPanel>
  );
}
