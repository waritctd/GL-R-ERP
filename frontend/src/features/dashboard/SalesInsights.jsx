import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { Tabs } from '../../components/common/Tabs.jsx';
import { formatThaiDate } from '../../utils/format.js';
import { TABS, isUsable } from './insight/insightFormat.js';
import { PortalBrands, PortalChecks, PortalPipeline, PortalWeekLine } from './insight/PortalMetrics.jsx';
import { CustTab, DataNotes, OverviewTab, PipeTab, TeamTab } from './insight/insightTabs.jsx';

const TAB_IDS = TABS.map((t) => t.id);
const TAB_VIEW = { overview: OverviewTab, team: TeamTab, pipe: PipeTab, cust: CustTab };

/** The tab lives in `?tab=team|pipe|cust`; absent (or unknown) is ภาพรวม. Other params, `view` included, are kept. */
function useInsightTab() {
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab');
  const tab = TAB_IDS.includes(asked) ? asked : 'overview';
  const setTab = (next) => setParams((prev) => {
    const copy = new URLSearchParams(prev);
    if (next === 'overview') copy.delete('tab'); else copy.set('tab', next);
    return copy;
  });
  return [tab, setTab];
}

/**
 * The "วิเคราะห์ยอดขาย" view of the CEO / sales-manager landing page, in four tabs (spec 0018). Two sources: the stored
 * snapshot (weekly report e-mails and commission files) and the portal's own weekly figures.
 */
export function SalesInsights() {
  const query = useQuery({ queryKey: queryKeys.salesAnalyticsSnapshot(), queryFn: () => api.salesAnalytics.snapshot(),
    // An open tab should pick up the weekly refresh: the app default is no focus refetch.
    refetchOnWindowFocus: true,
    staleTime: 10 * 60_000,
  });
  const [tab, setTab] = useInsightTab();
  const stored = query.data?.snapshot?.payload ?? null;
  const asOf = query.data?.snapshot?.asOf;
  const uploadedAt = query.data?.snapshot?.uploadedAt;
  // A stored document the page cannot draw (no months, malformed month entries) reads as "no data", never a crash.
  const K = isUsable(stored) ? stored : null;
  const View = TAB_VIEW[tab];

  return (
    <div className="grid gap-[18px]" data-testid="sales-insights">
      <div className="grid gap-0.5">
        {asOf || uploadedAt ? (
          <small className="text-xs text-text-muted" data-testid="insight-updated">
            {[asOf ? `ข้อมูลจากไฟล์ ณ ${asOf}` : null, uploadedAt ? `อัปเดตล่าสุด ${formatThaiDate(uploadedAt)}` : null].filter(Boolean).join(' · ')}
          </small>
        ) : null}
        <PortalWeekLine />
      </div>
      {query.isLoading ? <Skeleton height={160} /> : null}
      {query.isError && !K ? <p role="alert" className="m-0 text-sm text-danger">โหลดข้อมูลวิเคราะห์ไม่สำเร็จ</p> : null}
      {!query.isLoading && !query.isError && !K ? (
        <>
          <PortalChecks />
          <section data-testid="insight-empty" className="rounded-md border border-border bg-surface p-5 text-sm text-text-muted">
            {stored ? 'ข้อมูลวิเคราะห์ที่มีอยู่อ่านไม่ได้' : 'ยังไม่มีข้อมูลวิเคราะห์'} — ข้อมูลอัปเดตทุกสัปดาห์
          </section>
          {/* The portal's own figures do not need the snapshot. */}
          <PortalPipeline />
          <PortalBrands />
        </>
      ) : null}
      {K ? (
        <>
          <Tabs items={TABS} value={tab} onChange={setTab} ariaLabel="หัวข้อวิเคราะห์" idPrefix="insight-tab" />
          <PortalChecks />
          {/* Keyed on the snapshot: a newer one remounts every boundary below, so a snapshot that failed can recover. */}
          <div key={uploadedAt} role="tabpanel" id={`insight-tab-panel-${tab}`} aria-labelledby={`insight-tab-tab-${tab}`}
            data-testid={`insight-tab-${tab}`} className="grid gap-[18px]">
            <View K={K} onTab={setTab} />
            <DataNotes />
          </div>
        </>
      ) : null}
    </div>
  );
}
