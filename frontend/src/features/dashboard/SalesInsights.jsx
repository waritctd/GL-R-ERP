import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Tabs } from '../../components/common/Tabs.jsx';
import { TABS, isUsable } from './insight/insightFormat.js';
import { PortalChecks, PortalWeekLine } from './insight/PortalMetrics.jsx';
import { InsightSources, useSalesErp } from './insight/erpPanels.jsx';
import { CustTab, DataNotes, OpsTab, OverviewTab, PipeTab, TeamTab } from './insight/insightTabs.jsx';

const TAB_IDS = TABS.map((t) => t.id);
const TAB_VIEW = { overview: OverviewTab, team: TeamTab, pipe: PipeTab, ops: OpsTab, cust: CustTab };

/** The tab lives in `?tab=team|pipe|ops|cust`; absent (or unknown) is ภาพรวม. Other params, `view` included, are kept. */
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
 * The "วิเคราะห์ยอดขาย" view of the CEO / sales-manager landing page, in five tabs (spec 0018, spec 0020). Three
 * sources: the live ERP figures (GET /api/sales-analytics/erp, computed on every load), the stored commission-file
 * snapshot, and the portal's figures computed every morning. The tabs always show; only the file's parts need a file.
 */
export function SalesInsights() {
  const query = useQuery({ queryKey: queryKeys.salesAnalyticsSnapshot(), queryFn: () => api.salesAnalytics.snapshot(),
    // An open tab should pick up a new upload: the app default is no focus refetch.
    refetchOnWindowFocus: true,
    staleTime: 10 * 60_000,
  });
  const erpQuery = useSalesErp();
  const [tab, setTab] = useInsightTab();
  const stored = query.data?.snapshot?.payload ?? null;
  const uploadedAt = query.data?.snapshot?.uploadedAt;
  // A stored document the page cannot draw (no months, malformed month entries) reads as "no file", never a crash.
  const K = isUsable(stored) ? stored : null;
  const file = { stored, isLoading: query.isLoading, isError: query.isError && !K };
  const erp = { E: erpQuery.data ?? null, isLoading: erpQuery.isLoading };
  const View = TAB_VIEW[tab];

  return (
    <div className="grid gap-[18px]" data-testid="sales-insights">
      <div className="grid gap-1">
        <InsightSources E={erp.E} K={K} uploadedAt={uploadedAt} />
        <PortalWeekLine />
      </div>
      {erpQuery.isError && !erp.E ? <p role="alert" className="m-0 text-sm text-danger">โหลดตัวเลขจาก ERP ไม่สำเร็จ</p> : null}
      <Tabs items={TABS} value={tab} onChange={setTab} ariaLabel="หัวข้อวิเคราะห์" idPrefix="insight-tab" />
      <PortalChecks />
      {/* Keyed on the snapshot: a newer one remounts every boundary below, so a snapshot that failed can recover. */}
      <div key={uploadedAt ?? 'none'} role="tabpanel" id={`insight-tab-panel-${tab}`} aria-labelledby={`insight-tab-tab-${tab}`}
        data-testid={`insight-tab-${tab}`} className="grid gap-[18px]">
        <View K={K} erp={erp} file={file} onTab={setTab} />
        <DataNotes />
      </div>
    </div>
  );
}
