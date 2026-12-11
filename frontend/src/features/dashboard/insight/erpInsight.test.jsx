import React, { useEffect } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SalesInsights } from '../SalesInsights.jsx';
import { api } from '../../../api/index.js';
import { SNAPSHOT } from '../../../test/fixtures/salesAnalyticsSnapshot.js';
import { ERP_EMPTY, ERP_INSIGHT } from '../../../test/fixtures/salesAnalyticsErp.js';

// Spec 0020: the ERP figures of วิเคราะห์ยอดขาย, computed live by GET /api/sales-analytics/erp. Every name is invented.
globalThis.React = React;

vi.mock('../../../api/index.js', () => ({
  api: { salesAnalytics: { snapshot: vi.fn(), metrics: vi.fn(), erp: vi.fn() } },
}));

const m = (key, dimension, label, value, previous = null) => ({ key, dimension, label, value, previous });
const METRICS = {
  weekStart: '2026-12-07', computedAt: '2026-12-12T23:00:00Z',
  metrics: [m('pipeline_value_raw', '', '', 82_100_000, 79_900_000), m('pipeline_value_dedup', '', '', 81_700_000, 79_500_000)],
  checks: [],
};

let location;
function LocationProbe() {
  const current = useLocation();
  useEffect(() => { location = current; });
  return null;
}

function renderAt(url = '/?view=insight') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[url]}>
        <SalesInsights user={{ role: 'ceo' }} />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const withSnapshot = (payload = SNAPSHOT) => api.salesAnalytics.snapshot.mockResolvedValue(
  payload ? { snapshot: { payload, asOf: '2026-03-31', uploadedAt: '2026-04-02T03:00:00Z' } } : { snapshot: null },
);
const tab = (name) => screen.getByRole('tab', { name });
const selectedTab = () => screen.getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true')?.textContent;
const chip = (panel) => within(panel).getAllByTestId('source-chip').map((c) => c.dataset.source);
const card = (label) => within(screen.getByTestId('erp-headline')).getByText(label).closest('[data-testid="erp-figure"]');

describe('วิเคราะห์ยอดขาย: ERP figures (spec 0020)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    withSnapshot();
    api.salesAnalytics.metrics.mockResolvedValue(METRICS);
    api.salesAnalytics.erp.mockResolvedValue(ERP_INSIGHT);
  });

  describe('tabs and sources', () => {
    it('has five tabs, the new เก็บเงินและนำเข้า opens from ?tab=ops, and a click writes it back', async () => {
      renderAt('/?view=insight&tab=ops');
      await screen.findByTestId('erp-money');
      expect(screen.getAllByRole('tab').map((t) => t.textContent))
        .toEqual(['ภาพรวม', 'ทีมขาย', 'งานในมือ', 'เก็บเงินและนำเข้า', 'ลูกค้าและค่าคอมมิชชัน']);
      expect(selectedTab()).toBe('เก็บเงินและนำเข้า');
      fireEvent.click(tab('ทีมขาย'));
      fireEvent.click(tab('เก็บเงินและนำเข้า'));
      expect(new URLSearchParams(location.search).get('tab')).toBe('ops');
      expect(new URLSearchParams(location.search).get('view')).toBe('insight');
    });

    it('the header explains both sources: ERP live as of the page load, the file up to its last month', async () => {
      renderAt();
      const sources = await screen.findByTestId('insight-sources');
      await within(sources).findByText(/คำนวณสดเมื่อเปิดหน้านี้/);
      expect(chip(sources)).toEqual(['erp', 'file']);
      expect(sources.textContent).toContain('ถึง มี.ค. 69');
      expect(sources.textContent).toContain('12 ธ.ค. 2569');
    });

    it('every overview panel carries its source chip: ERP figures, ERP orders, the file revenue chart, ควรดูวันนี้', async () => {
      renderAt();
      await screen.findByTestId('erp-alerts');
      for (const label of ['ออเดอร์ ธ.ค. 69 (ถึงวันนี้)', 'เงินรอเก็บ', 'งานในมือ', 'เสนอราคาแล้วได้ออเดอร์']) {
        expect(chip(card(label))).toEqual(['erp']);
      }
      expect(chip(screen.getByTestId('erp-orders-panel'))).toEqual(['erp']);
      expect(chip(screen.getByTestId('file-months-panel'))).toEqual(['file']);
      expect(chip(screen.getByTestId('erp-alerts-panel'))).toEqual(['erp']);
    });
  });

  describe('no snapshot stored', () => {
    it('still shows the tabs and every ERP tab; only the file parts show their empty state', async () => {
      withSnapshot(null);
      renderAt();
      expect(await screen.findByTestId('erp-headline')).toBeTruthy();
      expect(screen.getAllByRole('tab')).toHaveLength(5);
      expect(screen.getByTestId('erp-orders-chart')).toBeTruthy();
      expect(screen.getByTestId('insight-empty').textContent).toContain('ยังไม่มีข้อมูลจากไฟล์ค่าคอม');

      fireEvent.click(tab('ทีมขาย'));
      const cards = await screen.findAllByTestId('erp-rep-card');
      expect(cards).toHaveLength(4);
      expect(cards[0].textContent).not.toMatch(/NaN|undefined/);

      fireEvent.click(tab('งานในมือ'));
      expect(await screen.findByTestId('erp-funnel')).toBeTruthy();
      fireEvent.click(tab('เก็บเงินและนำเข้า'));
      expect(await screen.findByTestId('erp-imports')).toBeTruthy();
      fireEvent.click(tab('ลูกค้าและค่าคอมมิชชัน'));
      expect(screen.getByTestId('insight-empty')).toBeTruthy();
    });

    it('an ERP with nothing in it prints dashes and empty notes, never NaN', async () => {
      withSnapshot(null);
      api.salesAnalytics.erp.mockResolvedValue(ERP_EMPTY);
      renderAt();
      await screen.findByTestId('erp-headline');
      for (const id of ['ภาพรวม', 'ทีมขาย', 'งานในมือ', 'เก็บเงินและนำเข้า']) {
        fireEvent.click(tab(id));
        expect(document.body.textContent).not.toMatch(/NaN|Infinity|undefined/);
      }
    });

    it('a failed ERP load says so and keeps the file figures', async () => {
      api.salesAnalytics.erp.mockRejectedValue(new Error('boom'));
      renderAt();
      expect(await screen.findByText('โหลดตัวเลขจาก ERP ไม่สำเร็จ')).toBeTruthy();
      expect(screen.getByTestId('file-months-panel')).toBeTruthy();
    });
  });

  describe('ภาพรวม', () => {
    it('four ERP cards: orders this month with last month, money to collect, pipeline with forecast, quote-to-order rate', async () => {
      renderAt();
      await screen.findByTestId('erp-headline');
      expect(card('ออเดอร์ ธ.ค. 69 (ถึงวันนี้)').textContent).toContain('3.81 ล้าน');
      expect(card('ออเดอร์ ธ.ค. 69 (ถึงวันนี้)').textContent).toContain('48 งาน · พ.ย. ทั้งเดือน 10.05 ล้าน 77 งาน');
      // CUSTOMER_CONFIRMED 5.52 + DEPOSIT_NOTICE_ISSUED 7.42
      expect(card('เงินรอเก็บ').textContent).toContain('12.9 ล้าน');
      expect(card('เงินรอเก็บ').textContent).toContain('ใบแจ้งมัดจำค้าง 15 ใบ 3.8 ล้าน (รวม VAT)');
      expect(card('เงินรอเก็บ').textContent).toContain('ยังไม่ออกใบแจ้ง 82 งาน 5.5 ล้าน');
      await within(card('งานในมือ')).findByText(/เทียบสัปดาห์ก่อน/);
      expect(card('งานในมือ').textContent).toContain('82.1 ล้าน');
      expect(card('งานในมือ').textContent).toContain('เทียบสัปดาห์ก่อน +2.2 ล้าน');
      expect(card('งานในมือ').textContent).toContain('ประมาณการ 37.9 ล้าน');
      expect(card('เสนอราคาแล้วได้ออเดอร์').textContent).toContain('34%');
      expect(card('เสนอราคาแล้วได้ออเดอร์').textContent).toContain('120 จาก 350 งาน · กลาง 13 วัน · 2.0 ใบเสนอราคาต่องาน');
    });

    it('the ERP orders chart has one bar per month, the month in progress marked', async () => {
      renderAt();
      const chart = await screen.findByTestId('erp-orders-chart');
      const bars = within(chart).getAllByRole('img');
      expect(bars.map((b) => b.getAttribute('aria-label'))).toEqual([
        'ก.ย. 69 0.38 ล้านบาท 5 งาน', 'ต.ค. 69 0.81 ล้านบาท 8 งาน', 'พ.ย. 69 10.05 ล้านบาท 77 งาน', 'ธ.ค. 69 3.81 ล้านบาท 48 งาน (ถึงวันนี้)',
      ]);
    });

    it('ควรดูวันนี้: largest unpaid notice, orders with no notice, imports at the factory, lowest rate among reps with 10+ quotes', async () => {
      renderAt();
      const list = await screen.findByTestId('erp-alerts');
      const items = [...list.querySelectorAll('li')];
      expect(items.map((li) => li.dataset.alert)).toEqual(['notice', 'no-notice', 'imports', 'rep']);
      expect(items[0].textContent).toContain('ใบแจ้งมัดจำ 2.68 ล้าน ค้าง 11 วัน');
      expect(items[0].textContent).toContain('บริษัท ตัวอย่าง ก (Rep A) คิดเป็น 71% ของมัดจำที่ค้างทั้งหมด');
      expect(items[1].textContent).toContain('82 ออเดอร์ยังไม่ออกใบแจ้งมัดจำ');
      expect(items[1].textContent).toContain('มูลค่า 5.5 ล้าน');
      expect(items[2].textContent).toContain('39 ใบขอนำเข้ารอโรงงาน เฉลี่ย 133 วัน');
      expect(items[2].textContent).toContain('Brand P เก่าสุด 597 วัน · Brand R 147 วัน · Brand E 129 วัน');
      expect(items[3].textContent).toContain('Rep C ปิดการขายได้ 20%');
      expect(list.textContent).not.toContain('Rep D');

      fireEvent.click(within(items[3]).getByRole('button'));
      expect(selectedTab()).toBe('ทีมขาย');
      fireEvent.click(tab('ภาพรวม'));
      fireEvent.click(within(await screen.findByTestId('erp-alerts')).getAllByRole('button')[0]);
      expect(new URLSearchParams(location.search).get('tab')).toBe('ops');
    });
  });

  describe('ทีมขาย', () => {
    it('one card per rep: rate with bar, orders this and last month, pipeline, money to collect, activity, then the two file lines', async () => {
      renderAt('/?view=insight&tab=team');
      const cards = await screen.findAllByTestId('erp-rep-card');
      const a = cards.find((c) => c.dataset.rep === 'Rep A');
      const line = (c, label) => within(c).getByText(label).closest('[data-testid="erp-kv"]').textContent;
      expect(a.textContent).toContain('ปิดการขาย 41%');
      expect(within(a).getByRole('img').getAttribute('aria-label')).toBe('ปิดการขาย 41%');
      expect(line(a, 'ออเดอร์ ธ.ค.')).toContain('2.53 ล้าน · 9 งาน');
      expect(line(a, 'ออเดอร์ พ.ย.')).toContain('7.22 ล้าน · 28 งาน');
      expect(line(a, 'งานในมือ')).toContain('36.3 ล้าน · 87 งาน');
      expect(line(a, 'เงินรอเก็บ')).toContain('9.26 ล้าน · 32 งาน');
      expect(line(a, 'กิจกรรม 30 วัน')).toContain('58');
      // File lines match the file rep by exact (trimmed) name; Rep C has no file row.
      expect(line(a, 'รายรับ 12 เดือน')).toContain('2.7 ล้าน');
      expect(chip(a.querySelector('[data-testid="erp-file-lines"]'))).toEqual(['file']);
      expect(line(a, 'ค่าคอม 12 เดือน')).toContain('1,000');
      const c = cards.find((x) => x.dataset.rep === 'Rep C');
      expect(line(c, 'รายรับ 12 เดือน')).toContain('—');
      expect(line(c, 'ค่าคอม 12 เดือน')).toContain('—');
    });

    it('a file rep name that only nearly matches is not joined', async () => {
      withSnapshot({ ...SNAPSHOT, reps: [{ ...SNAPSHOT.reps[0], rep: 'Rep A.' }, SNAPSHOT.reps[1]] });
      renderAt('/?view=insight&tab=team');
      const cards = await screen.findAllByTestId('erp-rep-card');
      const a = cards.find((c) => c.dataset.rep === 'Rep A');
      expect(within(a).getByText('รายรับ 12 เดือน').closest('[data-testid="erp-kv"]').textContent).toContain('—');
    });

    it('drops the weekly-report sections', async () => {
      renderAt('/?view=insight&tab=team');
      await screen.findAllByTestId('erp-rep-card');
      const panel = screen.getByTestId('insight-tab-team');
      expect(panel.textContent).not.toContain('รายงานสัปดาห์');
      for (const id of ['#fcs', '#pq', '#time', '#pipe']) expect(panel.querySelector(id)).toBeNull();
      expect(screen.queryByTestId('insight-team')).toBeNull();
    });
  });

  describe('งานในมือ', () => {
    it('funnel, stage-weighted forecast in the approved bands, ERP brands, lost reasons, top deals and designers', async () => {
      renderAt('/?view=insight&tab=pipe');
      const funnel = await screen.findByTestId('erp-funnel');
      expect(funnel.textContent).toContain('350 งาน');
      expect(funnel.textContent).toContain('120 งาน');
      expect(funnel.textContent).toContain('71 งาน');
      expect(chip(screen.getByTestId('erp-funnel-panel'))).toEqual(['erp']);

      const rows = [...screen.getByTestId('erp-stages').querySelectorAll('tbody tr')].map((r) => [...r.children].map((c) => c.textContent));
      expect(rows).toEqual([
        ['หาโอกาส · สเปกผ่าน', '12', '0.2', '5–10%', '0.0'],
        ['เสนอราคาฝั่งออกแบบ', '22', '8.4', '20%', '1.7'],
        ['เสนอราคาเจ้าของงาน', '12', '4.1', '30%', '1.2'],
        ['เสนอราคาผู้ซื้อ', '106', '54.9', '40%', '22.0'],
        ['ได้ออเดอร์ ถึง ส่งของแล้ว', '136', '14.5', '90%', '13.1'],
        ['รวม', '288', '82.1', '', '37.9'],
      ]);

      const brands = screen.getByTestId('erp-brands');
      expect(brands.textContent).toContain('Brand O');
      expect(brands.textContent).toContain('402 รายการ');
      expect(screen.queryByTestId('portal-brands-panel')).toBeNull();

      const lost = screen.getByTestId('erp-lost-panel');
      expect(lost.textContent).toContain('ไม่มีสินค้าที่ลูกค้าต้องการ');
      expect(lost.textContent).toContain('6 งาน');
      expect(lost.textContent).toContain('เสียงาน 16 งาน รวม 1.8 ล้าน · ยกเลิกอีก 55 งาน (อื่น ๆ 42 · เปิดซ้ำกับงานอื่น 9 · ไม่มีโครงการจริง 4)');

      const top = screen.getByTestId('erp-top-deals');
      expect([...top.querySelectorAll('li')].map((li) => li.dataset.code)).toEqual(['DL-0101', 'DL-0102', 'DL-0103', 'DL-0104', 'DL-0105']);
      expect(top.textContent).toContain('18.3 ล้าน');
      expect(screen.getByTestId('erp-designers-panel').textContent).toContain('194 จาก 288 งานเปิดระบุบริษัทออกแบบ');

      // The portal pipeline stays; the file-based deal sections are gone.
      expect(await screen.findByTestId('portal-metrics')).toBeTruthy();
      const panel = screen.getByTestId('insight-tab-pipe');
      for (const id of ['#fill', '#deals', '#des', '#size']) expect(panel.querySelector(id)).toBeNull();
    });
  });

  describe('เก็บเงินและนำเข้า', () => {
    it('money by payment step, unpaid notices (VAT-inclusive), money per rep, imports by step with slow steps red, waiting brands', async () => {
      renderAt('/?view=insight&tab=ops');
      const money = await screen.findByTestId('erp-money');
      expect([...money.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
        'ยืนยันสั่งซื้อ ยังไม่ออกใบแจ้งมัดจำ82 งาน · 5.52 ล้าน',
        'ออกใบแจ้งแล้ว รอชำระมัดจำ13 งาน · 7.42 ล้าน',
        'ชำระมัดจำแล้ว14 งาน · 1.64 ล้าน',
        'รอชำระงวดสุดท้าย4 งาน · 0.04 ล้าน',
        'ชำระครบแล้ว22 งาน · 0.39 ล้าน',
      ]);

      const notices = screen.getByTestId('erp-notices');
      expect(notices.querySelectorAll('li')).toHaveLength(5);
      expect(notices.querySelector('li').textContent).toContain('บริษัท ตัวอย่าง ก');
      expect(notices.querySelector('li').textContent).toContain('DN-0024 · 11 วัน');
      expect(notices.querySelector('li').textContent).toContain('2,683,542');
      expect(screen.getByTestId('erp-notices-panel').textContent).toContain('15 ใบ รวม 3.80 ล้านบาท (รวม VAT)');

      const owed = [...screen.getByTestId('erp-owed').querySelectorAll('tbody tr')].map((r) => [...r.children].map((c) => c.textContent));
      expect(owed[0]).toEqual(['Rep A', '26 งาน · 2.34 ล้าน', '6 งาน · 6.92 ล้าน']);
      expect(owed.find((r) => r[0] === 'Rep C')).toEqual(['Rep C', '5 งาน · 0.15 ล้าน', '—']);

      const imports = [...screen.getByTestId('erp-imports').querySelectorAll('li')];
      expect(imports.map((li) => li.dataset.step)).toEqual(['CONTACTED', 'ORDERED', 'PICKED_UP', 'IN_TRANSIT', 'AWAITING_CUSTOMS', 'RECEIVED']);
      const ordered = imports.find((li) => li.dataset.step === 'ORDERED');
      expect(ordered.textContent).toContain('39 ใบ');
      expect(ordered.textContent).toContain('เฉลี่ย 133 วัน');
      expect(ordered.dataset.slow).toBe('true');
      expect(imports.find((li) => li.dataset.step === 'IN_TRANSIT').dataset.slow).toBe('false');
      expect(imports.find((li) => li.dataset.step === 'RECEIVED').textContent).toContain('ถึงโกดังแล้ว');

      const waiting = [...screen.getByTestId('erp-waiting').querySelectorAll('li')];
      expect(waiting[0].textContent).toContain('Brand P');
      expect(waiting[0].textContent).toContain('เก่าสุด 597 วัน');
      for (const id of ['erp-money-panel', 'erp-notices-panel', 'erp-owed-panel', 'erp-imports-panel', 'erp-waiting-panel']) {
        expect(chip(screen.getByTestId(id))).toEqual(['erp']);
      }
    });
  });
});
