import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportOverview } from './ImportOverview.jsx';
import { api } from '../../api/index.js';
import { bangkokTodayIso } from '../../utils/format.js';

globalThis.React = React;

vi.mock('../../api/index.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    api: {
      tickets: { list: vi.fn() },
      pricingRequests: { queue: vi.fn(), pickup: vi.fn() },
      storedImportRequests: { listForTicket: vi.fn() },
      shipmentRounds: { list: vi.fn() },
      importTreasury: { summary: vi.fn(), fxRates: vi.fn(), supplierInvoices: vi.fn() },
    },
  };
});

// Spec 2026-11-15 §7.11 item 1 / plan task 5.1 (design a-import-work): import's landing is ONE worklist grouped by
// the next step — รอรับเรื่อง (claim inline), รอราคาโรงงาน, กำลังขนส่ง (step + ETA), ถึงโกดังแล้ว — built from the
// two calls the page already made (api.pricingRequests.queue, api.tickets.list) plus the per-deal stored ใบขอซื้อ
// rows /fulfilment reads. No new endpoint.

const me = { id: 7, role: 'import', employeeId: 2, name: 'วรรณา นำเข้า' };
const pcr = (id, status, o = {}) => ({
  id, status, ticketId: 1, customerName: `ลูกค้า ${id}`, requestCode: `PCR-${id}`, ticketCode: `PR-${id}`,
  recipientType: 'DESIGNER', assignedImportId: null, assignedImportName: null, requestedByName: 'คุณสมหมาย',
  itemCount: 3, submittedAt: `2026-11-1${id % 10}T03:00:00Z`, ...o,
});
let queue;
const QUEUE = () => [
  pcr(102, 'SUBMITTED', { submittedAt: '2026-11-12T03:00:00Z', itemCount: 5 }),
  pcr(101, 'SUBMITTED', { submittedAt: '2026-11-14T03:00:00Z', itemCount: 2 }),
  pcr(111, 'IMPORT_REVIEWING', { assignedImportId: 7, assignedImportName: 'วรรณา นำเข้า' }),
  pcr(112, 'AWAITING_FACTORY_RESPONSE', { assignedImportId: 7, assignedImportName: 'วรรณา นำเข้า' }),
  pcr(121, 'AWAITING_FACTORY_RESPONSE', { assignedImportId: 99, assignedImportName: 'สมศรี นำเข้า' }),
  // with the CEO, and done: not import's to work
  pcr(131, 'READY_FOR_CEO_REVIEW', { assignedImportId: 7 }),
  pcr(141, 'APPROVED_FOR_QUOTATION', { assignedImportId: 7 }),
];

const TICKETS = [
  { id: 3, code: 'PR-003', customerName: 'Siam Mall', fulfillmentStatus: 'IR_ISSUED' },
  { id: 4, code: 'PR-004', customerName: 'บ้านพักชะอำ', fulfillmentStatus: 'IR_ISSUED' },
  // pre-V184 chain, no stored rows: still in transit at deal level
  { id: 5, code: 'PR-005', customerName: 'Legacy Co', fulfillmentStatus: 'SHIPPING' },
  { id: 6, code: 'PR-006', customerName: 'Landmark', fulfillmentStatus: 'GOODS_RECEIVED' },
  // not candidates
  { id: 8, code: 'PR-008', customerName: 'Stock Only', fulfillmentStatus: 'FROM_STOCK' },
  { id: 9, code: 'PR-009', customerName: 'Delivered', fulfillmentStatus: 'FULLY_DELIVERED' },
];
const ir = (id, ticketId, importStep, o = {}) => ({
  id, ticketId, status: 'ISSUED', importStep, docNumber: `IR69${id}`, factoryName: `โรงงาน ${id}`,
  expectedArrivalFrom: null, expectedArrivalTo: null, importStepAt: '2026-11-08', ...o,
});
const ROWS = {
  3: [ir(31, 3, 'IN_TRANSIT', { factoryName: 'Mutina', expectedArrivalFrom: '2026-12-02', expectedArrivalTo: '2026-12-02' })],
  4: [ir(41, 4, 'AWAITING_CUSTOMS', { factoryName: 'Equipe' }), ir(42, 4, 'RECEIVED', { factoryName: 'Peronda' }),
    ir(43, 4, 'ORDERED', { status: 'SUPERSEDED' })],
  5: [],
  6: [ir(61, 6, 'RECEIVED', { factoryName: 'Fap', importStepAt: '2026-11-08' })],
};

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname}</div>;
}

function renderOverview(showToast = vi.fn()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<ImportOverview user={me} showToast={showToast} />} />
          <Route path="*" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { showToast };
}

const group = (key) => screen.getByTestId(`import-group-${key}`);
const settled = (key) => waitFor(() => {
  const el = group(key);
  expect(el.getAttribute('aria-busy')).toBeNull();
  return el;
});
const rowIds = (key) => within(group(key)).queryAllByTestId(/^import-row-/).map((el) => el.dataset.testid);
const probe = () => screen.getByTestId('location-probe').textContent;

describe('ImportOverview — the งานนำเข้า worklist', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queue = QUEUE();
    api.pricingRequests.queue.mockImplementation(() => Promise.resolve({ items: queue }));
    api.tickets.list.mockResolvedValue({ tickets: TICKETS });
    // 12 days at sea from a Chinese factory (limit 6) is overdue; 12 days from an Italian one (limit 40) is not
    const left = bangkokTodayIso(new Date(Date.now() - 12 * 86_400_000));
    const round = (id, factoryCountry) => ({ id, importStep: 'IN_TRANSIT', factoryName: `โรงงาน ${id}`, factoryCountry, facts: { vessel: 'MV Test', etdActualOn: left } });
    api.shipmentRounds.list.mockResolvedValue({ rounds: [round(7, 'CN'), round(8, 'IT')], waiting: [] });
    api.importTreasury.summary.mockResolvedValue({ factoryPayments: null, fxRates: { rates: [
      { bank: 'KBANK', currency: 'USD', sellingTt: 34.4, change: null, rateDate: '2026-12-10' },
      { bank: 'UOB', currency: 'USD', sellingTt: 34.25, change: -0.1, rateDate: '2026-12-10' },
      { bank: 'KBANK', currency: 'EUR', sellingTt: 37.8, change: 0.2, rateDate: '2026-12-10' },
    ] } });
    api.importTreasury.fxRates.mockResolvedValue({ today: [] });
    api.importTreasury.supplierInvoices.mockResolvedValue({ items: [{ factoryName: 'Panaria', dueDate: '2026-12-07', daysToDue: -3 }] });
    api.storedImportRequests.listForTicket.mockImplementation((id) => Promise.resolve({ importRequests: ROWS[id] ?? [] }));
  });
  afterEach(cleanup);

  describe('อัตราแลกเปลี่ยนวันนี้', () => {
    it('shows USD from UOB and EUR from KBank (UOB missing), and links to the rates tab', async () => {
      renderOverview();
      const card = await screen.findByTestId('card-fx-rates');
      expect(within(card).getByTestId('card-fx-USD').textContent).toContain('UOB');
      expect(within(card).getByTestId('card-fx-USD').textContent).toContain('34.2500');
      expect(within(card).getByTestId('card-fx-EUR').textContent).toContain('KBank');
      fireEvent.click(within(card).getByRole('link', { name: 'ดูอัตรา' }));
      await waitFor(() => expect(probe()).toBe('/import-treasury'));
    });
    it('is hidden when the summary has no fxRates', async () => {
      api.importTreasury.summary.mockResolvedValue({ factoryPayments: null, fxRates: null });
      renderOverview();
      await settled('pickup');
      expect(screen.queryByTestId('card-fx-rates')).toBeNull();
    });
  });

  describe('จ่ายโรงงาน 7 วัน', () => {
    it('totals the due amounts in baht at the UOB rate and names the overdue invoice', async () => {
      api.importTreasury.summary.mockResolvedValue({
        factoryPayments: { count: 2, overdueCount: 1, totals: [{ currency: 'USD', amount: 12500 }] },
        fxRates: { rates: [{ bank: 'UOB', currency: 'USD', sellingTt: 34.16, change: null }] },
      });
      renderOverview();
      const card = await screen.findByTestId('card-factory-payments');
      expect(card.textContent).toContain('2 ใบ · 427,000 บาท');
      await waitFor(() => expect(screen.getByTestId('card-factory-overdue').textContent).toContain('(Panaria 7 ธ.ค.)'));
    });
  });

  describe('รอรับเรื่อง', () => {
    it('รับเรื่อง claims inline with the existing pickup call, stays on the page, and the row moves out', async () => {
      const { showToast } = renderOverview();
      await settled('pickup');
      api.pricingRequests.pickup.mockImplementation((id) => {
        queue = queue.map((r) => (r.id === id ? { ...r, status: 'IMPORT_REVIEWING', assignedImportId: 7 } : r));
        return Promise.resolve({ pricingRequest: {} });
      });
      fireEvent.click(within(screen.getByTestId('import-row-pickup-102')).getByRole('button', { name: 'รับเรื่อง' }));
      await waitFor(() => expect(api.pricingRequests.pickup).toHaveBeenCalledWith(102));
      await waitFor(() => expect(rowIds('pickup')).toEqual(['import-row-pickup-101']));
      expect(rowIds('pricing')).toContain('import-row-pricing-102');
      expect(showToast).toHaveBeenCalledWith('success', expect.stringContaining('รับเรื่อง'));
      expect(screen.queryByTestId('location-probe')).toBeNull();
    });
  });

  describe('รอราคาโรงงาน', () => {
    it('shows MY requests in import’s hands by default; CEO and finished requests are not here', async () => {
      renderOverview();
      await settled('pricing');
      expect(rowIds('pricing').sort()).toEqual(['import-row-pricing-111', 'import-row-pricing-112']);
      fireEvent.click(within(screen.getByTestId('import-row-pricing-112')).getByRole('button', { name: 'เปิด' }));
      expect(probe()).toBe('/pricing-requests/112');
    });
  });

  describe('เรือออกนานเกินกำหนด', () => {
    it('alerts only the round past its country limit and opens that round', async () => {
      renderOverview();
      const row = await screen.findByTestId('import-row-sea-7');
      expect(row.textContent).toContain('เรือออกมาแล้ว 12 วัน (เกินกำหนด 6 วัน)');
      expect(screen.queryByTestId('import-row-sea-8')).toBeNull();
      fireEvent.click(within(row).getByRole('button', { name: 'เปิด' }));
      expect(probe()).toBe('/fulfilment/rounds/7');
    });
  });

  describe('กำลังขนส่ง and ถึงโกดังแล้ว', () => {
    it('lists every live factory shipment not yet at the warehouse with its step, n/6 and ETA; อัปเดต opens /fulfilment', async () => {
      renderOverview();
      await settled('transit');
      expect(rowIds('transit').sort()).toEqual(['import-row-transit-31', 'import-row-transit-41', 'import-row-transit-legacy-5']);
      const row = screen.getByTestId('import-row-transit-31');
      expect(row.textContent).toContain('IR6931');
      expect(row.textContent).toContain('Siam Mall');
      expect(row.textContent).toContain('Mutina');
      expect(row.textContent).toContain('กำลังเดินทาง');
      expect(row.textContent).toContain('4/6');
      expect(row.textContent).toContain('ETA');
      fireEvent.click(within(row).getByRole('button', { name: 'อัปเดต' }));
      expect(probe()).toBe('/fulfilment');
    });
  });
});
