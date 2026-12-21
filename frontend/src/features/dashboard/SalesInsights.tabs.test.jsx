import React, { useEffect } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SalesInsights } from './SalesInsights.jsx';
import { api } from '../../api/index.js';
import { SNAPSHOT } from '../../test/fixtures/salesAnalyticsSnapshot.js';
import { ERP_INSIGHT } from '../../test/fixtures/salesAnalyticsErp.js';

// Spec 0018 (tabs), updated by spec 0020 (five tabs, ERP figures). Every name and number is invented, as in the shared
// fixtures. The ERP panels themselves are pinned in insight/erpInsight.test.jsx.
globalThis.React = React;

vi.mock('../../api/index.js', () => ({
  api: { salesAnalytics: { snapshot: vi.fn(), metrics: vi.fn(), erp: vi.fn() } },
}));

const NO_METRICS = { weekStart: null, computedAt: null, metrics: [], checks: [] };
const m = (key, dimension, label, value, previous = null) => ({ key, dimension, label, value, previous });
// Portal reps carry an employee id dimension and a name label; Rep A / Rep B match the snapshot's names exactly.
const METRICS = {
  weekStart: '2026-11-09', computedAt: '2026-11-10T01:00:00Z',
  metrics: [
    m('pipeline_value_dedup', '', '', 12_000_000, 10_000_000),
    m('pipeline_value_raw', '', '', 15_000_000, null),
    m('pipeline_stale_share', '', '', 0.25, 0.2),
    m('rep_quiet_deal_share', 'rep=1', 'Rep A', 0.25), m('hygiene_score', 'rep=1', 'Rep A', 0.8),
    m('rep_quiet_deal_share', 'rep=2', ' Rep B ', 0.1), m('hygiene_score', 'rep=2', ' Rep B ', 0),
    m('rep_quiet_deal_share', 'rep=9', 'Rep A.', 0.99),                         // near miss: never joined
    m('quoted_value', 'brand=Brand X', 'Brand X', 8_000_000), m('ordered_value', 'brand=Brand X', 'Brand X', 3_000_000),
  ],
  checks: [{ key: 'stage_mapped', passed: true, detail: 'unmapped tickets=0' }],
};
const FAILED = { key: 'quote_line_brand_present', passed: false, detail: 'lines with no brand=4' };

let location;
function LocationProbe() {
  const current = useLocation();
  useEffect(() => { location = current; });
  return null;
}

function renderAt(url = '/?view=insight', role = 'ceo') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[url]}>
        <SalesInsights user={{ role }} />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const withSnapshot = (payload = SNAPSHOT) => api.salesAnalytics.snapshot.mockResolvedValue({
  snapshot: { payload, asOf: '2026-03-31', uploadedAt: '2026-04-02T03:00:00Z' },
});
const withMetrics = (data = METRICS) => api.salesAnalytics.metrics.mockResolvedValue(data);
const tab = (name) => screen.getByRole('tab', { name });
const selectedTab = () => screen.getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true')?.textContent;

describe('SalesInsights in five tabs (spec 0018, spec 0020)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    withSnapshot();
    withMetrics(NO_METRICS);
    api.salesAnalytics.erp.mockResolvedValue(ERP_INSIGHT);
  });

  describe('AC-1 tabs and the URL', () => {
    it('shows the five tabs with ภาพรวม selected when the URL has no tab, for the CEO and the sales manager alike', async () => {
      for (const role of ['ceo', 'sales_manager']) {
        const { unmount } = renderAt('/?view=insight', role);
        await screen.findByTestId('erp-headline');
        expect(screen.getAllByRole('tab').map((t) => t.textContent))
          .toEqual(['ภาพรวม', 'ทีมขาย', 'งานในมือ', 'เก็บเงินและนำเข้า', 'ลูกค้าและค่าคอมมิชชัน']);
        expect(selectedTab()).toBe('ภาพรวม');
        unmount();
      }
    });

    it('opens the tab the URL names, and a click writes the tab into the URL (ภาพรวม removes it), keeping view', async () => {
      renderAt('/?view=insight&tab=team');
      await screen.findAllByTestId('erp-rep-card');
      expect(selectedTab()).toBe('ทีมขาย');
      expect(screen.queryByTestId('erp-headline')).toBeNull();

      fireEvent.click(tab('ลูกค้าและค่าคอมมิชชัน'));
      expect(new URLSearchParams(location.search).get('tab')).toBe('cust');
      expect(new URLSearchParams(location.search).get('view')).toBe('insight');
      expect(screen.getByTestId('insight-tab-cust')).toBeTruthy();
      expect(screen.queryByTestId('erp-rep-card')).toBeNull();

      fireEvent.click(tab('ภาพรวม'));
      expect(new URLSearchParams(location.search).has('tab')).toBe(false);
      expect(await screen.findByTestId('erp-headline')).toBeTruthy();
    });

    it('an unknown tab in the URL falls back to ภาพรวม', async () => {
      renderAt('/?view=insight&tab=nope');
      await screen.findByTestId('erp-headline');
      expect(selectedTab()).toBe('ภาพรวม');
    });
  });

  // AC-2 (file headline figures) and AC-3 (ควรดูสัปดาห์นี้ from the weekly reports) were removed by spec 0020: the
  // overview now opens on four ERP cards and ควรดูวันนี้, both pinned in insight/erpInsight.test.jsx.

  describe('AC-4 monthly chart and month detail', () => {
    it('the month detail stays closed until asked for, then follows the selected month', async () => {
      renderAt();
      await screen.findByTestId('insight-month-2');
      expect(screen.queryByTestId('insight-month-detail')).toBeNull();
      expect(screen.getByTestId('insight-month-summary').textContent).toContain('มี.ค. 69');

      const toggle = screen.getByRole('button', { name: 'ดูรายละเอียดเดือนนี้' });
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      fireEvent.click(toggle);
      expect(within(screen.getByTestId('insight-month-detail')).getByText('ลูกค้า ค')).toBeTruthy();

      fireEvent.click(screen.getByTestId('insight-month-0'));
      expect(screen.getByTestId('insight-month-summary').textContent).toContain('ม.ค. 69');
      expect(within(screen.getByTestId('insight-month-detail')).getByText('ลูกค้า ก')).toBeTruthy();
    });

    it('draws the same month a year earlier on a column only when the snapshot has it', async () => {
      const months = Array.from({ length: 13 }, (_, i) => `M${i} 69`);
      const totals = months.map((_, i) => (i + 1) * 100_000);
      withSnapshot({ ...SNAPSHOT, months, monthly_total: totals, monthly: months.map((_, i) => ({ ...SNAPSHOT.monthly[0], total: totals[i] })) });
      renderAt();
      await screen.findByTestId('insight-month-12');
      expect(screen.getByTestId('insight-month-prev-12')).toBeTruthy();
      expect(screen.queryByTestId('insight-month-prev-11')).toBeNull();
      expect(screen.getByTestId('insight-month-12').getAttribute('aria-label')).toContain('ปีก่อน 0.1 ล้าน');
    });
  });

  // AC-5's per-rep table and the overview's team summary flags were built on the weekly reports (coverage, forecast
  // accuracy, quiet share per rep) and were removed by spec 0020; the ERP rep cards replace them.
  describe('AC-5 ทีมขาย keeps the file and portal detail tables', () => {
    it('keeps the file sales tables and the portal team activity reachable under ตารางรายละเอียด', async () => {
      withMetrics();
      renderAt('/?view=insight&tab=team');
      await screen.findAllByTestId('erp-rep-card');
      const more = screen.getByTestId('insight-team-detail');
      expect(more.tagName).toBe('DETAILS');
      expect(within(more).getByTestId('insight-section-sales')).toBeTruthy();
      expect(await within(more).findByTestId('portal-team')).toBeTruthy();
    });
  });

  describe('AC-6 งานในมือ and ลูกค้าและค่าคอมมิชชัน', () => {
    it('งานในมือ holds the portal pipeline figures and the ERP brands; ลูกค้า holds customers and commission', async () => {
      withMetrics();
      renderAt('/?view=insight&tab=pipe');
      // The panel remounts once when the snapshot arrives (keyed on uploadedAt), so look it up after the data is in.
      await screen.findByTestId('erp-brands');
      const pipe = screen.getByTestId('insight-tab-pipe');
      expect(within(pipe).getByTestId('erp-brands')).toBeTruthy();
      // The file's data-completeness panel came from the weekly reports and is gone (spec 0020).
      expect(pipe.querySelector('#fill')).toBeNull();
      expect(await within(pipe).findByText('มูลค่า pipeline (รวมทุกงาน)')).toBeTruthy();
      expect(pipe.querySelector('#comm-panel')).toBeNull();

      fireEvent.click(tab('ลูกค้าและค่าคอมมิชชัน'));
      const cust = screen.getByTestId('insight-tab-cust');
      expect(cust.querySelector('#comm-panel')).toBeTruthy();
      expect(cust.querySelector('#cust-panel')).toBeTruthy();
      expect(cust.querySelector('#fill')).toBeNull();
    });
  });

  describe('AC-7 failed data checks', () => {
    it('shows the banner above the tab content on every tab', async () => {
      withMetrics({ ...METRICS, checks: [...METRICS.checks, FAILED] });
      renderAt();
      await screen.findByTestId('erp-headline');
      for (const name of ['ภาพรวม', 'ทีมขาย', 'งานในมือ', 'เก็บเงินและนำเข้า', 'ลูกค้าและค่าคอมมิชชัน']) {
        fireEvent.click(tab(name));
        const banner = await screen.findByTestId('portal-checks');
        expect(banner.textContent).toContain('lines with no brand=4');
      }
    });
  });

  describe('spec 0019: portal figures refresh every morning', () => {
    it('says the figures are computed every morning, not on Mondays', async () => {
      withMetrics({ weekStart: null, computedAt: null, metrics: [], checks: [] });
      renderAt('/?view=insight&tab=pipe');
      const empty = await screen.findByTestId('portal-metrics-empty');
      expect(empty.textContent).toContain('ระบบคำนวณทุกเช้า');
      expect(empty.textContent).not.toContain('วันจันทร์');
      fireEvent.click(screen.getByText('หมายเหตุข้อมูล'));
      expect(document.body.textContent).not.toContain('วันจันทร์');
    });
  });
});
