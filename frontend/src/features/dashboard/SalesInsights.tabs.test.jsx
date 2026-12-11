import React, { useEffect } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SalesInsights } from './SalesInsights.jsx';
import { api } from '../../api/index.js';
import { SNAPSHOT, SNAPSHOT_WITH_NOW } from '../../test/fixtures/salesAnalyticsSnapshot.js';

// Spec 0018 (four tabs). Every name and number is invented, as in the shared fixture.
globalThis.React = React;

vi.mock('../../api/index.js', () => ({
  api: { salesAnalytics: { snapshot: vi.fn(), metrics: vi.fn() } },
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
const cells = (row) => [...row.querySelectorAll('th, td')].map((c) => c.textContent);
const figure = (label) => within(screen.getByTestId('insight-headline')).getByText(label).closest('[data-testid="insight-figure"]');

describe('SalesInsights in four tabs (spec 0018)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    withSnapshot();
    withMetrics(NO_METRICS);
  });

  describe('AC-1 tabs and the URL', () => {
    it('shows the four tabs with ภาพรวม selected when the URL has no tab, for the CEO and the sales manager alike', async () => {
      for (const role of ['ceo', 'sales_manager']) {
        const { unmount } = renderAt('/?view=insight', role);
        await screen.findByTestId('insight-headline');
        expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['ภาพรวม', 'ทีมขาย', 'งานในมือ', 'ลูกค้าและค่าคอมมิชชัน']);
        expect(selectedTab()).toBe('ภาพรวม');
        unmount();
      }
    });

    it('opens the tab the URL names, and a click writes the tab into the URL (ภาพรวม removes it), keeping view', async () => {
      renderAt('/?view=insight&tab=team');
      await screen.findByTestId('insight-team');
      expect(selectedTab()).toBe('ทีมขาย');
      expect(screen.queryByTestId('insight-headline')).toBeNull();

      fireEvent.click(tab('ลูกค้าและค่าคอมมิชชัน'));
      expect(new URLSearchParams(location.search).get('tab')).toBe('cust');
      expect(new URLSearchParams(location.search).get('view')).toBe('insight');
      expect(screen.getByTestId('insight-tab-cust')).toBeTruthy();
      expect(screen.queryByTestId('insight-team')).toBeNull();

      fireEvent.click(tab('ภาพรวม'));
      expect(new URLSearchParams(location.search).has('tab')).toBe(false);
      expect(await screen.findByTestId('insight-headline')).toBeTruthy();
    });

    it('an unknown tab in the URL falls back to ภาพรวม', async () => {
      renderAt('/?view=insight&tab=nope');
      await screen.findByTestId('insight-headline');
      expect(selectedTab()).toBe('ภาพรวม');
    });
  });

  describe('AC-2 headline figures', () => {
    it('month in progress: received over forecast, only over reps who reported', async () => {
      withSnapshot(SNAPSHOT_WITH_NOW);
      renderAt();
      await screen.findByTestId('insight-headline');
      const f = figure('รับเงินแล้ว เม.ย. 69 (รวม VAT)').textContent;
      expect(f).toContain('0.4 ล้าน');
      expect(f).toContain('40% ของประมาณการ 1.0 ล้าน');
      expect(f).toContain('1 คนที่รายงาน');
    });

    it('with no month in progress, the latest closed month and its change on the month before', async () => {
      withSnapshot({ ...SNAPSHOT, monthly: SNAPSHOT.monthly.map((d, i) => (i === 2 ? { ...d, mom: -25 } : d)) });
      renderAt();
      await screen.findByTestId('insight-headline');
      const f = figure('รายรับ มี.ค. 69').textContent;
      expect(f).toContain('1.5 ล้าน');
      expect(f).toContain('เทียบเดือนก่อน -25%');
    });

    it('12 months with the quarter change; pipeline with its weekly change; quiet share with its approximate baht value', async () => {
      withMetrics();
      renderAt();
      await screen.findByText('ราว 3.0 ล้าน');
      expect(figure('รายรับ 12 เดือน').textContent).toContain('4.5 ล้าน');
      expect(figure('รายรับ 12 เดือน').textContent).toContain('ไตรมาส 1/70 เทียบไตรมาส 1/69 -9.1%');
      expect(figure('งานในมือ (นับโครงการละครั้ง)').textContent).toContain('12.0 ล้าน');
      expect(figure('งานในมือ (นับโครงการละครั้ง)').textContent).toContain('เทียบสัปดาห์ก่อน +2.0 ล้าน');
      expect(figure('งานในมือที่เงียบเกิน 14 วัน').textContent).toContain('25%');
      expect(figure('งานในมือที่เงียบเกิน 14 วัน').textContent).toContain('เทียบสัปดาห์ก่อน +5 จุด');
    });

    it('a missing portal week prints "—" for both portal figures, never NaN or a made up baht value', async () => {
      renderAt();
      await screen.findByTestId('insight-headline');
      const text = screen.getByTestId('insight-headline').textContent;
      expect(figure('งานในมือ (นับโครงการละครั้ง)').textContent).toContain('—');
      expect(figure('งานในมือที่เงียบเกิน 14 วัน').textContent).toContain('—');
      expect(text).not.toMatch(/NaN|Infinity|undefined|ราว/);
    });
  });

  describe('AC-3 ควรดูสัปดาห์นี้', () => {
    const items = () => [...screen.getByTestId('insight-watch').querySelectorAll('li')];

    it('lists red items before amber before grey, the portal quiet share included', async () => {
      withMetrics();
      renderAt();
      await screen.findByText(/งานในมือ 25% ไม่มีความเคลื่อนไหวเกิน 14 วัน/);
      const tones = items().map((li) => li.dataset.tone);
      const rank = { bad: 0, warn: 1, info: 2 };
      expect(tones).toEqual([...tones].sort((a, b) => rank[a] - rank[b]));
      expect(tones[0]).toBe('bad');
      expect(tones).toContain('info');
    });

    it('each item opens the tab that holds its detail', async () => {
      renderAt();
      await screen.findByTestId('insight-watch');
      const pipe = items().find((li) => li.textContent.includes('อยู่ใน 10 งาน'));
      fireEvent.click(within(pipe).getByRole('button'));
      expect(selectedTab()).toBe('งานในมือ');
      expect(new URLSearchParams(location.search).get('tab')).toBe('pipe');
    });

    it('the pipe concentration item stays red with "แต่" only when the top 10 hold at least half', async () => {
      const { unmount } = renderAt();
      await screen.findByTestId('insight-watch');
      let li = items().find((x) => x.textContent.includes('อยู่ใน 10 งาน'));
      expect(li.dataset.tone).toBe('bad');
      expect(li.textContent).toContain('แต่');
      unmount();

      withSnapshot({ ...SNAPSHOT, pipe: { ...SNAPSHOT.pipe, top10: 30 } });
      renderAt();
      await screen.findByTestId('insight-watch');
      li = items().find((x) => x.textContent.includes('อยู่ใน 10 งาน'));
      expect(li.dataset.tone).toBe('info');
      expect(li.textContent).not.toContain('แต่');
    });
  });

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

  describe('AC-5 ทีมขาย: one row per rep, portal joined by exact name', () => {
    it('merges the per rep figures of both sources into one row, sorted by 12 month revenue', async () => {
      withSnapshot(SNAPSHOT_WITH_NOW);
      withMetrics();
      renderAt('/?view=insight&tab=team');
      const table = await screen.findByTestId('insight-team');
      await within(table).findByText('25%');
      expect([...table.querySelectorAll('thead th')].map((c) => c.textContent)).toEqual([
        'พนักงานขาย', 'รายรับ 12 เดือน', 'ไตรมาส 1/70 เทียบไตรมาส 1/69', 'เม.ย. 69 รับแล้ว / ประมาณการ', 'งานในมือ',
        'รับจริงต่อประมาณการ', 'งานเงียบเกิน 14 วัน', 'ข้อมูลงานครบ', 'รายงานสัปดาห์',
      ]);
      expect([...table.querySelectorAll('tbody tr')].map(cells)).toEqual([
        ['Rep A', '2.7 ล้าน', '-10%', '0.4 / 1.0 ล้าน', '5.0 ล้าน', '80%', '25%', '80%', 'ส่งครบ 10/12'],
        ['Rep B', '1.8 ล้าน', '-10%', 'ยังไม่รายงาน / 0.5 ล้าน', '—', '110%', '10%', '0%', '—'],
      ]);
    });

    it('a rep with no exact name match in the portal shows "—", never a near miss', async () => {
      withMetrics({ ...METRICS, metrics: METRICS.metrics.filter((x) => x.label !== 'Rep A') });
      renderAt('/?view=insight&tab=team');
      const table = await screen.findByTestId('insight-team');
      await within(table).findByText('10%');
      const repA = [...table.querySelectorAll('tbody tr')].find((r) => r.textContent.startsWith('Rep A'));
      expect(cells(repA).slice(6, 8)).toEqual(['—', '—']);
      expect(table.textContent).not.toContain('99%');
    });

    it('keeps the existing detail tables reachable under ตารางรายละเอียด', async () => {
      withMetrics();
      renderAt('/?view=insight&tab=team');
      await screen.findByTestId('insight-team');
      const more = screen.getByTestId('insight-team-detail');
      expect(more.tagName).toBe('DETAILS');
      expect(within(more).getByTestId('insight-section-sales')).toBeTruthy();
      expect(await within(more).findByTestId('portal-team')).toBeTruthy();
    });
  });

  describe('overview team summary flags', () => {
    it('names what to talk about per rep from the recorded thresholds, "ไม่มี" when nothing applies', async () => {
      withMetrics();
      withSnapshot({ ...SNAPSHOT, reps: [SNAPSHOT.reps[0], { ...SNAPSHOT.reps[1], qchg: 4 }], fc: { ...SNAPSHOT.fc, by_rep: { 'Rep A': 0.8, 'Rep B': 1 } },
        coverage: { 'Rep A': { weeks: 2, of: 12, stale_wk: 5 } } });
      renderAt();
      const table = await screen.findByTestId('insight-team-summary');
      await within(table).findByText(/ข้อมูลงานครบ 0%/);
      const row = (name) => [...table.querySelectorAll('tbody tr')].find((r) => r.textContent.startsWith(name)).lastElementChild.textContent;
      expect(row('Rep A')).toContain('ไตรมาสลดลง 10%');
      expect(row('Rep A')).toContain('รับจริง 80% ของประมาณการ');
      expect(row('Rep A')).toContain('ขาดรายงาน 5 สัปดาห์');
      expect(row('Rep A')).not.toContain('งานเงียบ');
      expect(row('Rep B')).toBe('ข้อมูลงานครบ 0%');

      withMetrics(NO_METRICS);
    });
  });

  describe('AC-6 งานในมือ and ลูกค้าและค่าคอมมิชชัน', () => {
    it('งานในมือ holds the pipeline figures, brands and data completeness; ลูกค้า holds customers and commission', async () => {
      withMetrics();
      renderAt('/?view=insight&tab=pipe');
      const pipe = await screen.findByTestId('insight-tab-pipe');
      expect(await within(pipe).findByTestId('portal-brands-panel')).toBeTruthy();
      expect(pipe.querySelector('#fill')).toBeTruthy();
      expect(within(pipe).getByText('มูลค่า pipeline (รวมทุกงาน)')).toBeTruthy();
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
      await screen.findByTestId('insight-headline');
      for (const name of ['ภาพรวม', 'ทีมขาย', 'งานในมือ', 'ลูกค้าและค่าคอมมิชชัน']) {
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
