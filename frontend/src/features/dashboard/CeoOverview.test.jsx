import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CeoOverview } from './CeoOverview.jsx';
import { api } from '../../api/index.js';
import { bangkokMonthStartIso } from '../../utils/format.js';
import { CASH_BY_REP, CASH_RECEIVED_THIS_MONTH, EXPECTED, SERVER_TOTALS } from '../../test/fixtures/dashboardMoney.js';
import { ERP_INSIGHT } from '../../test/fixtures/salesAnalyticsErp.js';
import { buildSignals, monthProgress, paceOf, waitOf, weekLabel } from './ceoFigures.js';

globalThis.React = React;

// This component reads endpoints the CEO already has full access to and never calls a mutation itself —
// every row's CTA is a route change, asserted below via a real MemoryRouter navigation, not a mocked
// useNavigate.
vi.mock('../../api/index.js', () => ({
  api: {
    tickets: { list: vi.fn() },
    pricingRequests: { queue: vi.fn() },
    commissions: { list: vi.fn(), pendingApproval: vi.fn() },
    overtime: { list: vi.fn() },
    leave: { list: vi.fn() },
    salesBoard: { teamOverview: vi.fn() },
    salesAnalytics: { snapshot: vi.fn(), erp: vi.fn() },
    dashboard: { ceo: vi.fn() },
    receiptImports: { managerView: vi.fn() },
  },
}));

const monthStart = bangkokMonthStartIso();
const ceoUser = { id: 1, employeeId: 999, name: 'ผู้บริหาร ทดสอบ', role: 'ceo' };
const ceoEmployee = { nameTh: 'สมศักดิ์ ผู้บริหาร', nickName: 'บอส' };

const dashboardSummary = {
  tickets: { closedThisMonth: 4 },
  headcount: { active: 42 },
  attendance: { lateToday: 3 },
  cashReceivedThisMonth: CASH_RECEIVED_THIS_MONTH,
  // This month's cash split per sales rep: the two add up to CASH_RECEIVED_THIS_MONTH (125,000.50).
  cashReceivedByRep: CASH_BY_REP,
  ...SERVER_TOTALS,
};

function leaveRequest(id) {
  return {
    id, employeeName: `พนักงานลา ${id}`, leaveTypeNameTh: 'ลากิจ',
    startDate: '2026-07-25', endDate: '2026-07-26', managerEmployeeId: 999,
  };
}

const bucket = (n, value) => ({ n, value });
/** GET /api/dashboard/ceo on 16 Dec 2026, in the month of the ERP fixture. */
const ceoFigures = {
  asOf: '2026-12-16T03:00:00Z',
  today: '2026-12-16',
  cash: { months: [{ month: '2026-11', received: 7600000 }, { month: '2026-12', received: 125000.5 }], lastMonthToDate: 100000 },
  ordersLastMonthToDate: bucket(6, 3000000),
  receivables: {
    notDue: bucket(21, SERVER_TOTALS.financeOutstanding - 1000000), days1to30: bucket(3, 500000), days31to60: bucket(1, 300000), over60: bucket(2, 200000),
    newlyOverdue: bucket(1, 310000), oldest: { ticketId: 9, customerName: 'ร้านตัวอย่าง', days: 74, value: 180000 },
  },
  expected: {
    weeks: ['2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04'].map((weekStart, i) => ({ weekStart, n: i, value: i * 1000 })),
    late: bucket(0, 0), noDate: bucket(4, 612000),
  },
  operations: {
    lateImports: 2, oldestImportDays: 58, lateImportDays: 45, deliveriesPlannedThisWeek: 6, deliveriesDoneThisWeek: 2,
    taxInvoicesWaiting: 3, oldestTaxInvoiceDays: 2, onLeaveToday: 3,
  },
};

function mockAllData() {
  api.dashboard.ceo.mockResolvedValue(ceoFigures);
  api.salesAnalytics.erp.mockResolvedValue(ERP_INSIGHT);
  api.receiptImports.managerView.mockResolvedValue({ openUnmatched: 0, flagged: [] });
  api.salesBoard.teamOverview.mockResolvedValue({
    quietDays: 14,
    // Rep 1 is also ERP_INSIGHT's Rep A: the team table must show them once.
    reps: [{ employeeId: 1, name: 'สมชาย ขายดี', openDeals: 3, openValue: 450000, quietDeals: 1, lastUpdateAt: null, expected: 200000, received: 125000.5, visitsDone: 1, visitsPlanned: 2 }],
    stale: [],
    cash: { month: '2026-12', forecast: 500002, received: 125000.5 },
  });
  api.pricingRequests.queue.mockResolvedValue({
    items: [
      { id: 501, status: 'READY_FOR_CEO_REVIEW', customerName: 'บริษัท ทดสอบราคา', requestCode: 'PR-501', ticketCode: 'TK-501' },
      { id: 502, status: 'CEO_REVIEWING', customerName: 'บริษัท สองราคา', requestCode: 'PR-502', ticketCode: 'TK-502' },
      { id: 503, status: 'SUBMITTED', customerName: 'บริษัท ยังไม่ถึง CEO', requestCode: 'PR-503', ticketCode: 'TK-503' },
    ],
  });
  api.tickets.list.mockResolvedValue({
    tickets: [
      {
        id: 701, code: 'TK-701', customerName: 'บริษัท รอตรวจปิดงาน', title: 'โครงการ 701',
        status: 'quotation_issued', lifecycle: 'ACTIVE',
        closeConfirmedAt: '2026-07-20T00:00:00.000Z', closeConfirmedByName: 'บัญชี คนดี',
        amountPayable: 100000, amountPaid: 100000, amountOutstanding: 0, overdue: false,
        closedAt: null, createdByName: 'สมชาย ขายดี',
      },
      {
        id: 702, code: 'TK-702', customerName: 'บริษัท ปิดแล้วเดือนนี้', title: 'โครงการ 702',
        status: 'closed', lifecycle: 'COMPLETED',
        closeConfirmedAt: null, closeConfirmedByName: null,
        amountPayable: 50000, amountPaid: 50000, amountOutstanding: 0, overdue: false,
        closedAt: monthStart, createdByName: 'สมหญิง ขายเก่ง',
      },
      {
        id: 703, code: 'TK-703', customerName: 'บริษัท ค้างชำระเกินกำหนด', title: 'โครงการ 703',
        status: 'quotation_issued', lifecycle: 'ACTIVE',
        closeConfirmedAt: null, closeConfirmedByName: null,
        amountPayable: 20000, amountPaid: 5000, amountOutstanding: 15000, overdue: true,
        closedAt: null, createdByName: 'สมชาย ขายดี',
      },
    ],
  });
  // The CEO's queue is what the approval page shows: SALE records from pending-approval (any month)
  // plus this round's manual entries (inserted MANAGER_APPROVED) from the month's list.
  api.commissions.pendingApproval.mockResolvedValue({
    commissions: [{ commission: { id: 301, status: 'MANAGER_APPROVED', salesRepName: 'สมชาย ขายดี', kind: 'SALE' }, ticketCode: 'TK-301' }],
  });
  api.commissions.list.mockResolvedValue({
    commissions: [
      { id: 303, status: 'MANAGER_APPROVED', salesRepName: 'สมชาย ขายดี', kind: 'ADJUSTMENT' },
      { id: 304, status: 'MANAGER_APPROVED', salesRepName: 'สมหญิง ขายเก่ง', kind: 'STOCK_BONUS' },
      // Already in pending-approval: never counted twice.
      { id: 301, status: 'MANAGER_APPROVED', salesRepName: 'สมชาย ขายดี', kind: 'SALE' },
      { id: 302, status: 'SUBMITTED', salesRepName: 'ยังไม่ถึง CEO', kind: 'SALE' },
      // Manual entries already decided (or rejected) are not waiting on the CEO.
      { id: 305, status: 'APPROVED', salesRepName: 'อนุมัติแล้ว', kind: 'INCENTIVE' },
      { id: 306, status: 'REJECTED', salesRepName: 'ถูกปฏิเสธ', kind: 'ADJUSTMENT' },
    ],
  });
  api.overtime.list.mockImplementation((params = {}) => {
    if (params.status === 'MANAGER_APPROVED') {
      return Promise.resolve({
        requests: [
          { id: 201, employeeName: 'พนักงาน โอทีผ่านผู้จัดการ', workDate: '2026-07-20', managerEmployeeId: 55, hasManagerApprover: true },
        ],
      });
    }
    if (params.status === 'SUBMITTED') {
      return Promise.resolve({
        requests: [
          // No manager stage at all -> the CEO reviews it directly. Note reports_to (55) is NOT the CEO: under the old
          // reports_to-based rule this row was invisible to them, which is the regression the server-side routing change
          // would otherwise have left in place.
          { id: 202, employeeName: 'พนักงาน ไม่มีผู้จัดการ', workDate: '2026-07-21', managerEmployeeId: 55, hasManagerApprover: false },
          // Has a ผู้จัดการ, so it is the manager's to review first — must stay off the CEO's list even though
          // reports_to happens to point straight at the CEO.
          { id: 203, employeeName: 'พนักงาน มีผู้จัดการอื่น', workDate: '2026-07-21', managerEmployeeId: 999, hasManagerApprover: true },
        ],
      });
    }
    return Promise.resolve({ requests: [] });
  });
  api.leave.list.mockImplementation((params = {}) => {
    if (params.status === 'SUBMITTED') {
      return Promise.resolve({
        requests: [
          leaveRequest(401),
          // CEO leave-approval reach (2026-09-01): managerEmployeeId here is someone OTHER than the
          // CEO (55, not 999) -- kept in the fixture specifically to prove leaveRows no longer
          // filters by FK-manager match. REVIEW_ALL_ROLES gaining "ceo" means the CEO can review
          // EVERY ใบลา.
          { id: 402, employeeName: 'พนักงาน ลามีผู้จัดการอื่น', managerEmployeeId: 55 },
        ],
      });
    }
    return Promise.resolve({ requests: [] });
  });
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname}{location.search}</div>;
}

function SearchProbe() {
  return <div data-testid="search-probe">{useLocation().search}</div>;
}

function renderOverview(summary = dashboardSummary, entry = '/') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route
            path="/"
            element={(
              <>
                <CeoOverview user={ceoUser} employee={ceoEmployee} dashboardSummary={summary} showToast={vi.fn()} />
                <SearchProbe />
              </>
            )}
          />
          <Route path="*" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const findGroup = (key) => screen.findByTestId(`worklist-group-${key}`);

describe('CeoOverview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAllData();
  });

  describe('headline figures', () => {
    it('shows the server totals, never a sum of the 500-row deal list, and cash against what the team expects', async () => {
      renderOverview();
      const cash = await screen.findByTestId('kpi-cash');
      await within(cash).findByText('25%');
      expect(cash.textContent).toContain(EXPECTED.cash);
      expect(cash.textContent).toContain('วันนี้ควรถึง 52%');
      expect(cash.textContent).toContain('ช้ากว่าแผน');

      const owed = screen.getByTestId('kpi-outstanding');
      expect(owed.textContent).toContain(EXPECTED.outstanding);
      expect(owed.textContent).toContain('เกินกำหนด ฿1,000,000.00 · 6 งาน');
      expect(owed.textContent).not.toContain('฿15,000.00');

      const orders = screen.getByTestId('kpi-orders');
      expect(orders.textContent).toContain('฿3,810,000.00');
      expect(orders.textContent).toContain('มากกว่าเดือนก่อนช่วงเดียวกัน 27%');
    });

    it('keeps the rest of the page when the new figures fail to load', async () => {
      api.dashboard.ceo.mockRejectedValue(new Error('down'));
      renderOverview();
      await findGroup('close');
      expect(screen.getByTestId('kpi-cash').textContent).toContain(EXPECTED.cash);
      const aging = screen.getByText('ค้างรับตามอายุ').closest('section');
      expect(await within(aging).findByText('โหลดไม่สำเร็จ')).not.toBeNull();
    });
  });

  describe('รอคุณตัดสินใจ worklist', () => {
    it('keeps only the rows the CEO can act on', async () => {
      renderOverview();
      await findGroup('close');

      expect(screen.getByTestId('worklist-row-price-501')).not.toBeNull();
      expect(screen.getByTestId('worklist-row-price-502')).not.toBeNull();
      expect(screen.queryByTestId('worklist-row-price-503')).toBeNull();

      expect(screen.getByTestId('worklist-row-close-701')).not.toBeNull();
      expect(screen.queryByTestId('worklist-row-close-702')).toBeNull();

      expect(screen.getByTestId('worklist-row-ot-201')).not.toBeNull();
      expect(screen.getByTestId('worklist-row-ot-202')).not.toBeNull();
      expect(screen.queryByTestId('worklist-row-ot-203')).toBeNull();

      expect(screen.getByTestId('worklist-row-leave-401')).not.toBeNull();
      expect(screen.getByTestId('worklist-row-leave-402')).not.toBeNull();
    });
  });

  it('joins a rep\'s orders and cash into one row of the team table', async () => {
    renderOverview();
    const row = await screen.findByTestId('team-row-1');
    expect(row.textContent).toContain('สมชาย ขายดี');
    expect(row.textContent).toContain('฿2,530,000.00');
    expect(row.textContent).toContain('฿125,000.50');
    expect(screen.queryByText('Rep A')).toBeNull();
  });
});

describe('ceoFigures', () => {
  it('compares cash with the day of the month, and says nothing without a forecast', () => {
    expect(monthProgress('2027-02-14')).toEqual({ day: 14, days: 28, pct: 50 });
    expect(paceOf(48, 100, '2026-12-16')).toEqual({ pct: 48, due: 52, gap: 4, left: 52 });
    expect(paceOf(48, 0, '2026-12-16')).toBeNull();
  });

  it('counts waiting days on the Bangkok calendar', () => {
    // 17:30Z on the 14th is already the 15th in Bangkok.
    expect(waitOf('2026-12-14T17:30:00Z', '2026-12-16')).toEqual({ text: 'รอ 1 วัน', late: false });
    expect(waitOf('2026-12-13T03:00:00Z', '2026-12-16')).toEqual({ text: 'รอ 3 วัน', late: true });
    expect(waitOf(null, '2026-12-16')).toBeNull();
  });

  it('names a week that crosses into the next month', () => {
    expect(weekLabel({ weekStart: '2026-12-21' }, 1)).toBe('21 ถึง 27 ธ.ค.');
    expect(weekLabel({ weekStart: '2026-12-28' }, 2)).toBe('28 ธ.ค. ถึง 3 ม.ค.');
  });

  it('raises only what is out of the ordinary', () => {
    expect(buildSignals({ E: null, team: null, ceo: null })).toEqual([]);
    const team = {
      reps: [{ employeeId: 3, name: 'Rep C', quietDeals: 3, lastUpdateAt: '2026-12-07T03:00:00Z' }, { employeeId: 1, name: 'Rep A', quietDeals: 0, lastUpdateAt: '2026-12-15T03:00:00Z' }],
      stale: [{ ticketId: 5, title: 'ก', value: 100, daysQuiet: 20 }, { ticketId: 6, title: 'ข', value: 900, currency: 'USD', daysQuiet: 90 }],
    };
    const signals = buildSignals({ E: ERP_INSIGHT, team, ceo: ceoFigures, today: '2026-12-16' });
    expect(signals.map((s) => s.id)).toEqual(['notice', 'quiet', 'no-notice', 'imports', 'rep']);
    expect(signals[1]).toMatchObject({ value: '฿100.00', detail: 'นานสุด 20 วัน' }); // USD is never added into baht
    expect(signals[4].title).toBe('Rep C ไม่มีบันทึก 9 วัน');
  });
});
