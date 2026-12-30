import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QuotationListPage, groupQuotationRows, quotationDateLine, quotationRowClassName } from './QuotationListPage.jsx';
import { api } from '../../api/index.js';

globalThis.React = React;

vi.mock('../../api/index.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    api: {
      dealQuotations: {
        list: vi.fn(),
        counts: vi.fn(),
        downloadPdf: vi.fn(),
      },
      depositNotices: { listAll: vi.fn(), counts: vi.fn() },
      storedRemainingInvoices: { listAll: vi.fn(), counts: vi.fn() },
      paymentSlips: { list: vi.fn(), fileUrl: (id) => `/api/payment-slips/${id}/file` },
      deliveryTrips: { home: vi.fn(async () => ({ toCheck: [], toInvoice: [], waiting: [], pickups: [] })) },
      pricingRequests: { downloadCustomerQuotationPdf: vi.fn() },
      salesDocuments: { taxInvoices: vi.fn(), money: vi.fn() },
      attachments: { fileUrl: (id) => `/api/attachments/${id}/file` },
      tickets: { saveReceiptAi: vi.fn(async () => ({ otherJobs: [] })) },
    },
  };
});

// The real dialog is covered by its own test; here only what the rows hand it matters.
vi.mock('../tickets/RemainingInvoiceDialog.jsx', () => ({
  RemainingInvoiceDialog: ({ ticketId, quotationId, initialQuotationId, canWrite, scopeQuotationId }) => (
    <div data-testid="invoice-dialog">{`ticket ${ticketId} quotation ${quotationId}/${initialQuotationId} write ${canWrite}${scopeQuotationId === undefined ? '' : ` scope ${scopeQuotationId}`}`}</div>
  ),
}));

const salesUser = { id: 6, name: 'คุณสมหมาย ขายดี', role: 'sales' };
const ceoUser = { id: 8, name: 'ราม', role: 'ceo' };
const salesManagerUser = { id: 9, name: 'ผึ้ง', role: 'sales_manager' };
const accountUser = { id: 11, name: 'บัญชี', role: 'account' };
const importUser = { id: 7, name: 'นำเข้า', role: 'import' };

function noticeRow(origin = {}, overrides = {}) {
  return {
    id: 501, status: 'ISSUED', docNumber: 'GLRD69041', version: 1, issueDate: '2026-11-10', depositPercent: 0.3,
    totalPayable: 107000, moneyReceived: true, viewerMayWrite: true,
    origin: {
      ticketId: 91, ticketCode: 'DL-2611-001', projectName: 'โครงการตัวอย่าง', customerName: 'บริษัท ตัวอย่าง ก จำกัด',
      ownerId: 6, ownerName: 'คุณสมหมาย ขายดี', quotationId: 11, quotationNumber: 'QT-2026-9001', ...origin,
    },
    ...overrides,
  };
}

// The list opens on this quarter (spec 0036), so the dated fixtures need a fixed today. Only Date is faked: timers stay real.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T05:00:00Z') }); });
afterEach(() => { vi.useRealTimers(); });

function row(overrides = {}) {
  return {
    id: 1,
    number: 'QD69-0001',
    customerName: 'บริษัท แฟชั่นไอส์แลนด์ จำกัด',
    projectName: null,
    salesRepId: 6,
    salesRepName: 'คุณสมหมาย ขายดี',
    grandTotal: 123456.78,
    docStatus: 'DRAFT',
    quotationDate: '2026-09-01',
    ...overrides,
  };
}

// This repo's Node ships a broken built-in `localStorage` (see quotationPrefs.test.js), so each test gets a
// fresh in-memory one.
function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
    clear: () => map.clear(),
  };
}
beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));

// Prints the current search string so a test can assert the tab actually travels in the URL (owner feedback
// F5: "driven by the URL (`?status=`)") rather than only in component state.
function LocationProbe() {
  const location = useLocation();
  return <p data-testid="location-search">{location.search}</p>;
}

function renderListPage(user, initialPath = '/quotations') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialPath]}>
        <Routes>
          <Route
            path="/quotations"
            element={<><QuotationListPage user={user} /><LocationProbe /></>}
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('QuotationListPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.dealQuotations.list.mockResolvedValue({ items: [row()] });
    // BARE, no `{ counts: ... }` envelope — DealQuotationController#counts returns the DealQuotationCountsDto
    // record itself (review finding MED-3). This fixture wrapped it while the page still read `r?.counts ??
    api.dealQuotations.counts.mockResolvedValue({ all: 7, pendingApproval: 2, needsRework: 3, cancelled: 1, approved: 4 });
    api.depositNotices.listAll.mockResolvedValue({ depositNotices: [noticeRow()] });
    api.depositNotices.counts.mockResolvedValue({ all: 1, draft: 0, issued: 1 });
    api.storedRemainingInvoices.listAll.mockResolvedValue({ remainingInvoices: [] });
    api.storedRemainingInvoices.counts.mockResolvedValue({ all: 0, draft: 0, issued: 0 });
  });

  it('sales lands on ทั้งหมด (no approval queue of its own)', async () => {
    renderListPage(salesUser);

    expect(await screen.findByText('QD69-0001')).not.toBeNull();
    await waitFor(() => expect(api.dealQuotations.list).toHaveBeenCalledWith({}));
  });

  it('sales_manager / ceo default to the รออนุมัติ queue', async () => {
    renderListPage(ceoUser);
    await screen.findByText('QD69-0001');
    await waitFor(() => expect(api.dealQuotations.list).toHaveBeenCalledWith({ status: 'PENDING_APPROVAL' }));

    vi.clearAllMocks();
    api.dealQuotations.list.mockResolvedValue({ items: [row()] });
    api.dealQuotations.counts.mockResolvedValue({});
    renderListPage(salesManagerUser);
    await screen.findByText('QD69-0001');
    await waitFor(() => expect(api.dealQuotations.list).toHaveBeenCalledWith({ status: 'PENDING_APPROVAL' }));
  });

  it('shows each tab its own count from GET /deal-quotations/counts', async () => {
    renderListPage(salesUser);
    await screen.findByText('QD69-0001');

    await waitFor(() => expect(api.dealQuotations.counts).toHaveBeenCalledTimes(1));
    const tabs = await within(await screen.findByRole('tablist', { name: 'สถานะใบเสนอราคา' })).findAllByRole('tab');
    // Label + count, in DEAL_QUOTATION_STATUS_TABS order. On the quarter default (spec 0036) the two queues of work
    // to do keep the server's number, the open tab counts its own documents, อนุมัติแล้ว shows none, and ยกเลิก is
    // the line under the list, not a chip.
    await waitFor(() => expect(tabs.map((t) => t.textContent)).toEqual([
      'ทั้งหมด1', 'รออนุมัติ2', 'ฉบับแก้3', 'อนุมัติแล้ว',
    ]));
  });

  it('drives the ฉบับแก้ tab off needsRework=true, not a docStatus, and writes it to the URL', async () => {
    renderListPage(salesUser);
    await screen.findByText('QD69-0001');

    fireEvent.click(screen.getByRole('tab', { name: /^ฉบับแก้/ }));

    await waitFor(() => expect(api.dealQuotations.list).toHaveBeenCalledWith({ needsRework: true }));
    await waitFor(() => expect(screen.getByTestId('location-search').textContent).toBe('?status=NEEDS_REWORK'));
  });

  // QA-37: ISSUED/SENT/ACCEPTED are approved-and-beyond; the tab used to ask for APPROVED only.
  it('drives the อนุมัติแล้ว tab off every approved-and-beyond status, keeping ?status=APPROVED in the URL', async () => {
    renderListPage(salesUser);
    await screen.findByText('QD69-0001');

    fireEvent.click(screen.getByRole('tab', { name: /^อนุมัติแล้ว/ }));

    await waitFor(() => expect(api.dealQuotations.list)
      .toHaveBeenCalledWith({ status: ['APPROVED', 'ISSUED', 'SENT', 'ACCEPTED'] }));
    await waitFor(() => expect(screen.getByTestId('location-search').textContent).toBe('?status=APPROVED'));
  });

  // Owner ruling 2026-09-24: only sales_manager/ceo (whose global list already contains every deal) get a rep
  // filter — everyone else's rows are already scoped to their own deals server-side, so a per-rep filter over
  // one rep's own rows is pointless chrome.
  it('sales_manager sees the rep dropdown and selecting a rep narrows the rows', async () => {
    api.dealQuotations.list.mockResolvedValue({
      items: [
        row({ id: 1, number: 'QD69-0001', salesRepId: 6, salesRepName: 'คุณสมหมาย ขายดี' }),
        row({ id: 2, number: 'QD69-0002', salesRepId: 9, salesRepName: 'ผึ้ง' }),
      ],
    });
    renderListPage(salesManagerUser);
    await screen.findByText('QD69-0001');
    expect(screen.getByText('QD69-0002')).not.toBeNull();

    const select = screen.getByRole('combobox', { name: 'กรองตามพนักงานขาย' });
    fireEvent.change(select, { target: { value: '6' } });

    expect(screen.getByText('QD69-0001')).not.toBeNull();
    expect(screen.queryByText('QD69-0002')).toBeNull();
    // The อีเมลลูกค้า filter sits beside the rep filter for see-all roles too (owner ask 2026-10-13).
    expect(screen.getByRole('combobox', { name: 'กรองตามอีเมลลูกค้า' })).not.toBeNull();
  });

  // Owner ask 2026-10-13: filter by whether the ลูกค้า has an email. Not a scope question, so
  // EVERY role gets it (a plain sales rep included), unlike the see-all-only rep filter. "มีอีเมล"
  // is contactEmail OR orderedByEmail non-blank — see quotationMeta.test.js for why those two.
  it('a plain sales user can filter by ไม่มีอีเมล / มีอีเมล, which narrows the rows', async () => {
    api.dealQuotations.list.mockResolvedValue({
      items: [
        row({ id: 1, number: 'QD69-0001', contactEmail: 'a@example.co.th', orderedByEmail: null }),
        row({ id: 2, number: 'QD69-0002', contactEmail: null, orderedByEmail: 'b@example.co.th' }),
        row({ id: 3, number: 'QD69-0003', contactEmail: null, orderedByEmail: null }),
      ],
    });
    renderListPage(salesUser);
    await screen.findByText('QD69-0001');

    const select = screen.getByRole('combobox', { name: 'กรองตามอีเมลลูกค้า' });
    expect([...select.options].map((o) => o.textContent)).toEqual(['ทั้งหมด', 'มีอีเมล', 'ไม่มีอีเมล']);

    fireEvent.change(select, { target: { value: 'none' } });
    expect(screen.queryByText('QD69-0001')).toBeNull();
    expect(screen.queryByText('QD69-0002')).toBeNull();
    expect(screen.getByText('QD69-0003')).not.toBeNull();

    fireEvent.change(select, { target: { value: 'has' } });
    expect(screen.getByText('QD69-0001')).not.toBeNull();
    expect(screen.getByText('QD69-0002')).not.toBeNull();
    expect(screen.queryByText('QD69-0003')).toBeNull();

    fireEvent.change(select, { target: { value: '' } });
    expect(screen.getByText('QD69-0003')).not.toBeNull();
  });
});

// deal-party-model.md, prototype screen 1: a project quoted to several contractors is ONE deal, its
// bids listed together under a group row.
describe('QuotationListPage — เอกสารขาย document tabs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.dealQuotations.list.mockResolvedValue({ items: [row()] });
    api.dealQuotations.counts.mockResolvedValue({ all: 5 });
    api.depositNotices.listAll.mockResolvedValue({ depositNotices: [noticeRow()] });
    api.depositNotices.counts.mockResolvedValue({ all: 3, draft: 1, issued: 2 });
    api.storedRemainingInvoices.listAll.mockResolvedValue({ remainingInvoices: [] });
    api.storedRemainingInvoices.counts.mockResolvedValue({ all: 1, draft: 0, issued: 1 });
  });

  const docTabs = () => within(screen.getByRole('tablist', { name: 'ประเภทเอกสาร' })).getAllByRole('tab');

  it('is titled เอกสารขาย, with three tabs that switch through ?doc=', async () => {
    renderListPage(salesUser);
    expect(screen.getByRole('heading', { name: 'เอกสารขาย' })).not.toBeNull();
    await waitFor(() => expect(docTabs().slice(0, 2).map((t) => t.textContent)).toEqual(['ใบเสนอราคา5', 'ใบแจ้งมัดจำ3']));
    expect(docTabs()).toHaveLength(3);
    expect(screen.getByRole('tab', { name: /^ใบแจ้งหนี้ส่วนที่เหลือ/ })).toBe(docTabs()[2]);

    fireEvent.click(docTabs()[1]);
    expect(await screen.findByText('GLRD69041')).not.toBeNull();
    expect(screen.getByTestId('location-search').textContent).toBe('?doc=deposit');
    expect(docTabs()[1].getAttribute('aria-selected')).toBe('true');

    fireEvent.click(docTabs()[2]);
    expect((await screen.findAllByText('ยังไม่มีใบแจ้งหนี้ส่วนที่เหลือ')).length).toBeGreaterThan(0);
  });

  it('hides a document tab whose count is zero', async () => {
    api.storedRemainingInvoices.counts.mockResolvedValue({ all: 0, draft: 0, issued: 0 });
    renderListPage(salesUser);
    await waitFor(() => expect(screen.queryByRole('tab', { name: /^ใบแจ้งหนี้ส่วนที่เหลือ/ })).toBeNull());
  });

  it('a notice row names its quotation and links it only when the quotation is known', async () => {
    renderListPage(salesUser, '/quotations?doc=deposit');
    const link = await screen.findByRole('link', { name: 'QT-2026-9001' });
    expect(link.getAttribute('href')).toBe('/quotations/11');
    expect(screen.getAllByText('รับเงินแล้ว').length).toBeGreaterThan(0); // the row badge (sales has no money chips)

    api.depositNotices.listAll.mockResolvedValue({ depositNotices: [noticeRow({ quotationId: null, quotationNumber: 'QT-2026-9003' })] });
    renderListPage(salesUser, '/quotations?doc=deposit');
    await waitFor(() => expect(screen.getAllByText('QT-2026-9003').length).toBeGreaterThan(0));
    expect(screen.queryByRole('link', { name: 'QT-2026-9003' })).toBeNull();
  });

  it('account gets no ฉบับร่าง chip; sales does', async () => {
    renderListPage(accountUser, '/quotations?doc=deposit');
    await screen.findByText('GLRD69041');
    expect(screen.queryByRole('button', { name: /ฉบับร่าง/ })).toBeNull();
    expect(screen.getByRole('button', { name: /ออกแล้ว/ })).not.toBeNull();
    expect(screen.getByRole('combobox', { name: 'กรองตามพนักงานขาย' })).not.toBeNull();
    expect(screen.queryByTestId('request-invoice-button')).toBeNull();
  });

  it('sales sees the draft chip', async () => {
    renderListPage(salesUser, '/quotations?doc=deposit');
    await screen.findByText('GLRD69041');
    expect(screen.getByRole('button', { name: /ฉบับร่าง/ })).not.toBeNull();
  });

  it('ขอออกใบกำกับ follows the step 11 write rule: sales and grant holders only', async () => {
    renderListPage({ ...salesManagerUser, canManageAllSalesDocuments: true });
    expect(await screen.findByTestId('request-invoice-button')).not.toBeNull();
    for (const u of [salesManagerUser, { ...accountUser, canCreateQuotation: true }]) {
      cleanup();
      renderListPage(u);
      await screen.findByText('QD69-0001');
      expect(screen.queryByTestId('request-invoice-button')).toBeNull();
    }
  });

  it('import sees only the quotation tab, and ?doc= is ignored', async () => {
    renderListPage(importUser, '/quotations?doc=deposit');
    expect(await screen.findByText('QD69-0001')).not.toBeNull();
    expect(screen.queryByRole('tablist', { name: 'ประเภทเอกสาร' })).toBeNull();
    expect(api.depositNotices.listAll).not.toHaveBeenCalled();
  });

  it('S8: the การเงิน toggle shows only to account, ceo and Sales Support; its three lists carry counts and the AI kind renders', async () => {
    api.paymentSlips.list.mockResolvedValue({ slips: [
      { id: 1, ticketId: 91, ticketCode: 'PR-2026-9001', customerName: 'บริษัท ตัวอย่าง จำกัด', amount: 10000, transferDate: '2026-12-08', status: 'PENDING', submittedAt: '2026-12-08T03:00:00Z' },
      { id: 2, ticketId: 91, ticketCode: 'PR-2026-9001', customerName: 'บริษัท ตัวอย่าง จำกัด', amount: 48150, status: 'RETURNED', returnReason: 'ยอดในสลิปไม่ตรง', submittedAt: '2026-12-05T03:00:00Z' },
    ] });
    api.salesDocuments.taxInvoices.mockResolvedValue({ rows: [
      { kind: 'AI', number: 'AI2699901', ticketId: 91, ticketCode: 'PR-2026-9001', customerName: 'บริษัท ตัวอย่าง จำกัด', roundNo: null, date: '2026-12-08', amount: null, moneyState: 'AI_WAITING' },
      { kind: 'IV', number: 'IV2699901', ticketId: 91, ticketCode: 'PR-2026-9001', customerName: 'บริษัท ตัวอย่าง จำกัด', roundNo: 1, date: '2026-12-06', amount: 48150, moneyState: 'SLIP_SENT', fileId: 501, ownerId: 7, ownerName: 'พนักงาน ตัวอย่าง' },
    ] });
    const line = (extra) => ({ rowType: 'RECEIPT', status: 'COMPLETE', docType: 'QT', docNumber: null, receiptKind: 'DEPOSIT', irNumber: null, irCount: 0, dueDate: null, overdue: false, moneyState: null,
      docCode: null, expressDoneAt: null, expressDoneByName: null, docDate: null, noticeKind: null, noticeId: null, aiNumber: null, aiDate: null, aiAttachmentId: null, fileId: null, quotationId: null, quotationLegacy: null, ...extra });
    const moneyRows = [
      line({ status: 'AWAITING_NUMBER', docNumber: 'QD69-0001', ticketId: 91, ticketCode: 'PR-2026-9001', customerName: 'บริษัท ตัวอย่าง จำกัด', docCode: 'GLRD69901', amount: 66250, date: '2026-12-02', receivedAt: '2026-12-02T03:00:00Z', receiptId: 1, noticeKind: 'deposit', noticeId: 501, quotationId: 7001, quotationLegacy: false }),
      line({ rowType: 'DOCUMENT', status: 'AWAITING_MONEY', docType: 'AI', docNumber: 'AI2699901', receiptKind: null, ticketId: 95, ticketCode: 'PR-2026-9005', customerName: 'ห้างตัวอย่าง', amount: 12500, date: '2026-12-08', moneyState: 'AI_WAITING', irNumber: 'IR26905', irCount: 1, noticeKind: 'deposit' }),
      line({ rowType: 'DOCUMENT', status: 'AWAITING_MONEY', docType: 'AI', docNumber: 'AI2699902', receiptKind: null, ticketId: 97, ticketCode: 'PR-2026-9007', customerName: 'คลังตัวอย่าง', amount: 20000, date: '2026-12-09', moneyState: 'AI_WAITING', noticeKind: 'remaining' }),
      line({ rowType: 'DOCUMENT', status: 'AWAITING_MONEY', docType: 'IV', docNumber: 'IV2699901', receiptKind: null, ticketId: 96, ticketCode: 'PR-2026-9006', customerName: 'โรงงานตัวอย่าง', amount: 48150, date: '2026-11-20', dueDate: '2026-12-01', overdue: true, moneyState: 'BILLING', fileId: 601 }),
      line({ docType: 'AI', docNumber: 'AI2699015', receiptKind: 'BALANCE', ticketId: 93, ticketCode: 'PR-2026-9003', customerName: 'ร้านตัวอย่าง', docCode: 'GLRD69903', amount: 24075, date: '2026-12-08', receivedAt: '2026-12-08T03:00:00Z', receiptId: 2, docDate: '2026-12-08', noticeKind: 'remaining', noticeId: 502, aiNumber: 'AI2699015', aiDate: '2026-12-08' }),
      line({ docNumber: 'QD69-0004', receiptKind: 'BALANCE', ticketId: 94, ticketCode: 'PR-2026-9004', customerName: 'คุณตัวอย่าง', amount: 4200, date: '2026-12-07', receivedAt: '2026-12-07T03:00:00Z', receiptId: 3, expressDoneAt: '2026-12-08T07:05:00Z', expressDoneByName: 'Sales Support' }),
    ];
    const counts = { all: 6, awaitingNumber: 1, awaitingMoney: 3, complete: 2, overdue: 1, notDue: 0, noDueDate: 2, todayCount: 0, todayTotal: 0 };
    api.salesDocuments.money.mockImplementation(async ({ status } = {}) => ({ rows: moneyRows.filter((r) => !status || r.status === status), counts }));

    renderListPage(salesUser);
    await screen.findByRole('tablist', { name: 'ประเภทเอกสาร' });
    expect(screen.queryByTestId('view-finance')).toBeNull();
    cleanup();
    renderListPage(importUser, '/quotations?view=finance');
    await screen.findByText('QD69-0001');
    expect(screen.queryByTestId('sales-finance')).toBeNull();
    cleanup();

    renderListPage({ ...salesUser, canManageAllSalesDocuments: true });
    fireEvent.click(await screen.findByTestId('view-finance'));
    expect(screen.getByTestId('location-search').textContent).toBe('?view=finance');
    await waitFor(() => expect(screen.getByTestId('fin-slips').textContent).toBe('สลิปรอยืนยัน2'));
    expect(screen.getByTestId('fin-delivery').getAttribute('href')).toMatch(/\?leg=out$/); // Sales Support also reads ส่งของออก
    expect(screen.getByText('เหตุผล: ยอดในสลิปไม่ตรง')).not.toBeNull();
    expect(screen.getAllByRole('button', { name: 'แนบสลิปใหม่' })).toHaveLength(1); // only the sent-back row
    expect(screen.queryByTestId('record-money')).toBeNull(); // Sales Support records money only with the invoice grant
    await waitFor(() => expect(screen.getByTestId('fin-invoices').textContent).toBe('ใบกำกับภาษี2'));
    fireEvent.click(screen.getByTestId('fin-invoices'));
    expect(await screen.findByText('AI2699901')).not.toBeNull();
    expect(screen.getByText('ออก AI แล้ว รอรับเงิน')).not.toBeNull();
    expect(screen.getByText('สลิปถูกส่งกลับ')).not.toBeNull();
    expect(screen.queryByRole('link', { name: 'ไปหน้าใบกำกับภาษี' })).toBeNull(); // not an issuer
    // chips and the rep picker narrow the list; the เงิน column goes on รับเงินแล้ว
    expect(screen.getByTestId('fin-invoice-chip-WAITING').textContent).toBe('รอรับเงิน2');
    fireEvent.change(screen.getByLabelText('กรองตามพนักงานขาย'), { target: { value: '7' } });
    expect(screen.queryByText('AI2699901')).toBeNull();
    expect(screen.getByText('IV2699901')).not.toBeNull();
    fireEvent.change(screen.getByLabelText('กรองตามพนักงานขาย'), { target: { value: '' } });
    fireEvent.click(screen.getByTestId('fin-invoice-chip-PAID'));
    expect((await screen.findAllByText('ไม่มีใบกำกับในเงื่อนไขนี้')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByTestId('fin-invoice-chip-all'));
    expect(screen.getByTestId('location-search').textContent).toBe('?view=finance&fin=invoices');
    // a focused row downloads its file on Enter; a row with nothing attached fetches nothing
    const fetched = vi.fn(async () => ({ ok: false, json: async () => ({}) }));
    vi.stubGlobal('fetch', fetched);
    fireEvent.click(screen.getByText('AI2699901').closest('tr'));
    expect(fetched).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByText('IV2699901').closest('tr'), { key: 'Enter' });
    await waitFor(() => expect(fetched).toHaveBeenCalledWith(expect.stringContaining('/api/attachments/501/file'), expect.anything()));
    vi.unstubAllGlobals();
    await waitFor(() => expect(screen.getByTestId('fin-received').textContent).toBe('การรับเงิน6'));
    fireEvent.click(screen.getByTestId('fin-received'));
    expect(await screen.findByText('PR-2026-9001')).not.toBeNull();
    expect(screen.getByTestId('money-chip-AWAITING_NUMBER').textContent).toBe('รอออก AI / IV1');
    expect(screen.getByTestId('money-chip-AWAITING_MONEY').textContent).toBe('AI / IV รอตามเงิน3');
    expect(screen.getByTestId('money-chip-COMPLETE').textContent).toBe('รับเงินและออกเอกสารครบแล้ว2');
    // a deposit AI is never overdue: no due date, no red; a real due date past today is overdue
    const depositAi = screen.getByText('AI2699901').closest('tr');
    expect(within(depositAi).getByText('ไม่มีวันครบกำหนด')).not.toBeNull();
    expect(within(depositAi).queryByText(/เกินกำหนด/)).toBeNull();
    expect(within(depositAi).getByText('ออก AI แล้ว · ยังไม่จ่าย')).not.toBeNull();
    expect(within(screen.getByText('IV2699901').closest('tr')).getByText(/เกินกำหนด/)).not.toBeNull();
    // an unpaid remaining invoice AI reads ส่วนที่เหลือ, a deposit AI reads มัดจำ (request #136)
    const remainingAi = screen.getByText('AI2699902').closest('tr');
    expect(within(remainingAi).getByText('ส่วนที่เหลือ')).not.toBeNull();
    expect(within(remainingAi).queryByText('มัดจำ')).toBeNull();
    expect(within(depositAi).getByText('มัดจำ')).not.toBeNull();
    // Q4: a number (or the old tick) marks a receipt done, and the main button records it
    expect(screen.getByText('รับเงินแล้ว · รอออก AI/IV')).not.toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'บันทึกเลข AI / IV' })).toHaveLength(1);
    const menuOf = (i) => { fireEvent.click(screen.getAllByTestId('received-menu')[i]); const items = screen.getAllByRole('menuitem').map((m) => m.textContent); fireEvent.keyDown(document, { key: 'Escape' }); return items; };
    expect(menuOf(0)).toEqual(['บันทึกเลข AI / IV', 'เอกสารสำหรับ Express', 'เปิดหน้างาน', 'ติ๊ก ทำใน Express แล้ว']);
    expect(screen.getAllByText('รับเงินแล้ว · ออกเอกสารแล้ว')).toHaveLength(2);
    expect(screen.getByText('AI2699015')).not.toBeNull();
    expect(menuOf(1)).toEqual(['แก้เลข AI / IV', 'เอกสารสำหรับ Express', 'เปิดหน้างาน']);
    // the old tick still marks a row done, and only such a row (no number) offers the untick
    expect(screen.getByText(/ติ๊ก ทำใน Express แล้ว · Sales Support/)).not.toBeNull();
    expect(menuOf(2)).toEqual(['เอกสารสำหรับ Express', 'เปิดหน้างาน', 'ยกเลิกติ๊ก ทำใน Express']);
    // the source number opens its document only when the row holds one (QT quotation, IV file); a bare number stays text
    expect(screen.getAllByTestId('money-doc-link').map((b) => b.getAttribute('aria-label'))).toEqual(['เปิดดู QD69-0001', 'เปิดดู IV2699901']);
    expect(within(screen.getByText('QD69-0004').closest('tr')).queryByTestId('money-doc-link')).toBeNull();
    const tab = { location: {}, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(tab);
    URL.createObjectURL = vi.fn(() => 'blob:x');
    api.dealQuotations.downloadPdf.mockResolvedValue(new Blob(['x'], { type: 'application/pdf' }));
    fireEvent.click(screen.getByRole('button', { name: 'เปิดดู QD69-0001' }));
    await waitFor(() => expect(api.dealQuotations.downloadPdf).toHaveBeenCalledWith(7001));
    await waitFor(() => expect(tab.location.href).toBe('blob:x'));
    // a quotation from the pricing request flow opens through its own endpoint
    api.pricingRequests.downloadCustomerQuotationPdf.mockResolvedValue(new Blob(['x'], { type: 'application/pdf' }));
    api.salesDocuments.money.mockResolvedValue({ rows: [line({ status: 'AWAITING_NUMBER', docNumber: 'QT69-0009', ticketId: 98, ticketCode: 'PR-2026-9008', customerName: 'บริษัท เก่าตัวอย่าง จำกัด', docCode: 'GLRD69902', amount: 5000, date: '2026-12-03', receivedAt: '2026-12-03T03:00:00Z', receiptId: 4, quotationId: 7002, quotationLegacy: true })], counts });
    fireEvent.click(screen.getByTestId('money-chip-COMPLETE'));
    fireEvent.click(await screen.findByRole('button', { name: 'เปิดดู QT69-0009' }));
    await waitFor(() => expect(api.pricingRequests.downloadCustomerQuotationPdf).toHaveBeenCalledWith(7002));
    // a chip asks the server for that status
    fireEvent.click(screen.getByTestId('money-chip-AWAITING_NUMBER'));
    await waitFor(() => expect(api.salesDocuments.money).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'AWAITING_NUMBER' })));
    expect(screen.queryByTestId('money-capped')).toBeNull(); // every row of the chip is shown
    api.salesDocuments.money.mockResolvedValue({ rows: moneyRows.slice(0, 2), counts: { ...counts, all: 700 } });
    fireEvent.click(screen.getByTestId('money-chip-all'));
    await waitFor(() => expect(screen.getByTestId('money-capped').textContent).toContain('700'));
    // spec 0037: a payment with no notice records the number on the payment itself
    api.salesDocuments.money.mockResolvedValue({ rows: [line({ status: 'AWAITING_NUMBER', docNumber: 'QD69-0010', ticketId: 99, ticketCode: 'PR-2026-9009', customerName: 'ร้านตัวอย่าง ข', amount: 10700, date: '2026-12-30', receivedAt: '2026-12-30T03:40:00Z', receiptId: 41, noticeKind: 'receipt' })], counts });
    fireEvent.click(screen.getByTestId('money-chip-AWAITING_MONEY'));
    expect(await screen.findByText('QD69-0010')).not.toBeNull();
    expect(screen.getByText('ไม่มีใบแจ้งยอด')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'บันทึกเลข AI / IV' }));
    fireEvent.change(screen.getByLabelText('เลขที่เอกสารจาก Express'), { target: { value: 'AI2699032' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึก' }));
    await waitFor(() => expect(api.tickets.saveReceiptAi).toHaveBeenCalledWith(41, expect.objectContaining({ aiNumber: 'AI2699032' })));
    cleanup();

    // A grant holder who may record money: a button on each waiting slip and one in the header, both to the finance page
    renderListPage({ ...salesUser, canManageAllSalesDocuments: true, canIssueTaxInvoice: true }, '/quotations?view=finance');
    expect((await screen.findByRole('link', { name: 'บันทึกการรับเงิน' })).getAttribute('href')).toBe('/finance/deals/91?slip=1');
    fireEvent.click(screen.getByTestId('record-money'));
    expect(await screen.findByRole('radio')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'ไปยืนยันรับเงิน' })).not.toBeNull();
  });

  it('a quotation row lists the documents made from it; an invoice opens the dialog on that quotation', async () => {
    api.dealQuotations.list.mockResolvedValue({ items: [row({
      ticketId: 91,
      documents: { depositNotice: { id: 501, status: 'ISSUED', docNumber: 'GLRD69041', forThisQuotation: true }, remainingInvoices: [{ id: 7, status: 'DRAFT', docNumber: null, version: 3 }], viewerMayWrite: true },
    })] });
    renderListPage(salesUser);
    expect((await screen.findByRole('link', { name: /GLRD69041/ })).getAttribute('href')).toBe('/tickets/91/deposit?from=docs');
    fireEvent.click(screen.getByRole('button', { name: /ฉบับร่าง -3/ }));
    expect(screen.getByTestId('invoice-dialog').textContent).toBe('ticket 91 quotation 1/1 write true');
  });

  it('requests #84/#89: รอรับเงิน / รับเงินแล้ว chips filter the deposit list for a manage-all rep, not a plain rep', async () => {
    api.depositNotices.listAll.mockResolvedValue({ depositNotices: [
      noticeRow({}, { id: 501, docNumber: 'GLRD69041', moneyReceived: true }),
      noticeRow({}, { id: 502, docNumber: 'GLRD69042', moneyReceived: false }),
      noticeRow({}, { id: 503, docNumber: 'GLRD69043', status: 'DRAFT', moneyReceived: false }),
    ] });
    // the money chips are for the people who follow the money; a plain rep (board QD2) has ทั้งหมด / ฉบับร่าง / ออกแล้ว only
    renderListPage(salesUser, '/quotations?doc=deposit');
    await screen.findByText('GLRD69041');
    expect(screen.queryByRole('button', { name: /รอรับเงิน/ })).toBeNull();
    cleanup();
    renderListPage({ ...salesUser, canManageAllSalesDocuments: true }, '/quotations?doc=deposit');
    await screen.findByText('GLRD69041');
    const waiting = screen.getByRole('button', { name: /รอรับเงิน/ });
    expect(waiting.textContent).toBe('รอรับเงิน1');
    expect(screen.getByRole('button', { name: /รับเงินแล้ว/ }).textContent).toBe('รับเงินแล้ว1');
    fireEvent.click(waiting);
    expect(screen.queryByText('GLRD69041')).toBeNull();
    expect(screen.getAllByText('GLRD69042').length).toBeGreaterThan(0);
    expect(screen.queryByText('GLRD69043')).toBeNull();
    cleanup();
    renderListPage(salesManagerUser, '/quotations?doc=deposit');
    expect(await screen.findByRole('button', { name: /รอรับเงิน/ })).toBeTruthy();
  });

  it('a writable issued notice offers แก้ไข into edit mode; a read-only one offers เปิดดู', async () => {
    api.depositNotices.listAll.mockResolvedValue({ depositNotices: [
      noticeRow(),
      noticeRow({}, { id: 502, docNumber: 'GLRD69042', viewerMayWrite: false, origin: { ticketId: 92, ownerName: 'คุณอื่น', quotationId: 12, quotationNumber: 'QT-2026-9002' } }),
    ] });
    renderListPage(salesUser, '/quotations?doc=deposit');
    await screen.findByText('GLRD69041');
    expect(screen.getAllByRole('link', { name: 'แก้ไข' })[0].getAttribute('href')).toBe('/tickets/91/deposit?from=docs&edit=1');
    expect(screen.getAllByRole('link', { name: 'เปิดดู' })[0].getAttribute('href')).toBe('/tickets/92/deposit?from=docs');
    expect(screen.getAllByRole('button', { name: /ดาวน์โหลด/ }).length).toBeGreaterThan(0);
  });

  it('a row on a closed deal says why it cannot be edited instead of naming the owner; a truncated list says so', async () => {
    api.depositNotices.listAll.mockResolvedValue({ total: 700, depositNotices: [
      noticeRow({ lifecycle: 'COMPLETED' }, { viewerMayWrite: false }),
    ] });
    renderListPage(salesUser, '/quotations?doc=deposit');
    await screen.findByText('GLRD69041');
    expect(screen.getAllByText('งานนี้ปิดงานแล้ว แก้ไขเอกสารไม่ได้').length).toBeGreaterThan(0);
    expect(screen.queryByText(/แก้ไขได้เฉพาะเจ้าของงาน/)).toBeNull();
    expect(screen.queryByRole('link', { name: 'แก้ไข' })).toBeNull();
    expect(screen.getByTestId('doc-list-truncated').textContent).toBe('แสดง 1 รายการล่าสุด จากทั้งหมด 700');
  });

  it('an invoice row opens the dialog scoped to its quotation, labelled by its pending revision', async () => {
    api.storedRemainingInvoices.listAll.mockResolvedValue({ remainingInvoices: [{
      id: 9301, status: 'ISSUED', docNumber: 'GLR6900058-2', version: 2, docDate: '2026-11-16', grandTotal: 214000, viewerMayWrite: true,
      pendingRevision: { id: 9302, nextVersion: 3 }, olderVersions: [],
      origin: { ticketId: 91, ticketCode: 'DL-2611-001', customerName: 'ก', ownerId: 6, ownerName: 'ส', quotationId: null, quotationNumber: 'QT-2026-9001' },
      customerQuotationId: 11,
    }] });
    renderListPage(salesUser, '/quotations?doc=remaining');
    fireEvent.click(await screen.findByRole('button', { name: 'แก้ไขร่าง -3' }));
    // the visible link is hidden (null) but the dialog is still scoped by the invoice's own quotation
    expect(screen.getByTestId('invoice-dialog').textContent).toBe('ticket 91 quotation null/null write true scope 11');
  });
});

describe('QuotationListPage — จัดกลุ่มตามโครงการ', () => {
  const bid = (overrides) => row({
    ticketId: 18, ticketCode: 'DL-2026-0280', dealBuyerCount: 3, projectName: 'S26 HOTEL', docStatus: 'APPROVED', recipientType: 'BUYER', ...overrides,
  });
  it('groupQuotationRows: headline first, 1-based groupIndex, groupSize, groupLast on the final member', () => {
    const rows = [
      bid({ id: 3, partyStatus: 'QUOTED' }),
      bid({ id: 1, partyHeadline: true }),
      bid({ id: 4 }),
    ];
    const members = groupQuotationRows(rows).filter((r) => r.inGroup);
    expect(members.map((m) => m.id)).toEqual([1, 3, 4]);
    expect(members.map((m) => m.groupIndex)).toEqual([1, 2, 3]);
    expect(members.every((m) => m.groupSize === 3)).toBe(true);
    expect(members.map((m) => !!m.groupLast)).toEqual([false, false, true]);
  });
});

// Every deal holding more than one quotation is grouped, a single contractor's revisions included, and
// the revisions of one document fold into the version in force (prototype: list-grouping, 2026-11-07).
describe('QuotationListPage — revisions of one document fold into the version in force', () => {
  const rev = (n, overrides = {}) => row({
    id: 100 + n, number: `QT-2026-0303-${n}`, customerName: 'บจก.สตูดิโอ ตัวอย่าง', projectName: 'Toscana House',
    ticketId: 307, ticketCode: 'DL-2026-0302', partyId: 7, dealBuyerCount: 1,
    docStatus: n === 5 ? 'APPROVED' : 'SUPERSEDED', revisionNo: n, ...overrides,
  });
  const chain = [rev(5), rev(4), rev(3), rev(2), rev(1)];

  it('groupQuotationRows: one contractor with five versions is ONE group, the approved newest in force, older versions open beneath it', () => {
    const out = groupQuotationRows(chain);
    expect(out.filter((r) => r.isGroup)).toHaveLength(1);
    const members = out.filter((r) => r.inGroup);
    expect(members.map((m) => m.number)).toEqual(['QT-2026-0303-5', 'QT-2026-0303-4', 'QT-2026-0303-3', 'QT-2026-0303-2', 'QT-2026-0303-1']);
    expect(members[0]).toMatchObject({ olderCount: 4, versionNo: 5, versionsOpen: true });
    expect(members.slice(1).every((m) => m.isOlderVersion)).toBe(true);
    expect(quotationRowClassName(members[1])).toContain('bg-surface-muted');
    expect(members[4].groupLast).toBe(true);
    expect(out.find((r) => r.isGroup)).toMatchObject({ partyCount: 1, versionCount: 5, documentCount: 1 });
  });

  it('the version in force is the newest APPROVED one, not just the newest', () => {
    const rows = [rev(3, { docStatus: 'DRAFT' }), rev(2, { docStatus: 'APPROVED' }), rev(1, { docStatus: 'SUPERSEDED' })];
    const [, inForce] = groupQuotationRows(rows);
    expect(inForce.number).toBe('QT-2026-0303-2');
    expect(inForce.olderCount).toBe(2);
  });
});

// Sales request 2026-11-16 (annotated screenshot from the sales manager): no deal grouping by default, newest
// number on top; search by the quotation total; the date column is the approval date.
describe('QuotationListPage — flat list by number (sales request 2026-11-16)', () => {
  const items = [
    row({ id: 11, number: 'QT-2026-0119-1', customerName: 'บริษัท สมมติ วูด จำกัด', projectName: 'บ้านคุณปองพล', ticketId: 114, ticketCode: 'PR-2026-0114', docStatus: 'SUPERSEDED', grandTotal: 40449.21, quotationDate: '2026-07-24' }),
    row({ id: 31, number: 'QT-2026-0141-2', customerName: 'คุณรมิตา เกรียงไกรรัตน์', projectName: 'บ้านคุณรมิตา', ticketId: 136, ticketCode: 'PR-2026-0136', docStatus: 'APPROVED', grandTotal: 7198.45, quotationDate: '2026-07-29', approvedAt: '2026-07-29T03:00:00Z' }),
    row({ id: 12, number: 'QT-2026-0119-2', customerName: 'บริษัท สมมติ วูด จำกัด', projectName: 'บ้านคุณปองพล', ticketId: 114, ticketCode: 'PR-2026-0114', docStatus: 'APPROVED', grandTotal: 5444.8, quotationDate: '2026-07-24',
      // 18:30 UTC on the 15th is already the 16th in Bangkok: the cell must show the Bangkok day.
      approvedAt: '2026-11-15T18:30:00Z' }),
    row({ id: 32, number: 'QT-2026-0141-3', customerName: 'คุณรมิตา เกรียงไกรรัตน์', projectName: 'บ้านคุณรมิตา', ticketId: 136, ticketCode: 'PR-2026-0136', docStatus: 'DRAFT', grandTotal: 6406.61, quotationDate: '2026-11-13', approvedAt: null }),
    row({ id: 13, number: 'QT-2026-0120-1', customerName: 'บริษัท สมมติ วูด จำกัด', projectName: 'บ้านคุณปองพล', ticketId: 114, ticketCode: 'PR-2026-0114', docStatus: 'SUPERSEDED', grandTotal: 9188.14, quotationDate: '2026-07-24' }),
  ];
  beforeEach(() => {
    vi.clearAllMocks();
    api.dealQuotations.counts.mockResolvedValue({});
    api.dealQuotations.list.mockResolvedValue({ items });
  });
  const bodyRows = (container) => [...container.querySelectorAll('tbody tr')];

  it.each([
    ['as printed, with the comma', '5,444.80'],
    ['digits only', '5444.8'],
    ['a leading fragment', '5,444'],
  ])('search finds a quotation by its total (%s)', async (_label, typed) => {
    const { container } = renderListPage(salesManagerUser);
    await screen.findByText('QT-2026-0141-3');
    fireEvent.change(screen.getByPlaceholderText('ค้นหาลูกค้า / โครงการ / เลขที่เอกสาร'), { target: { value: typed } });
    await waitFor(() => expect(bodyRows(container)).toHaveLength(1));
    expect(bodyRows(container)[0].textContent).toContain('QT-2026-0119-2');
  });

  it('spec 0036: one row per document on this quarter, older versions folded, and a search reads every period', async () => {
    const { container } = renderListPage(salesManagerUser);
    await screen.findByText('QT-2026-0141-3');
    // 0141 (a draft revision) and 0119 (approved in November) each fold one older version; 0120 ended in July
    expect(bodyRows(container).map((tr) => tr.querySelector('code').textContent)).toEqual(['QT-2026-0141-3', 'QT-2026-0119-2']);
    const toggles = screen.getAllByTestId('quotation-versions-toggle');
    expect(toggles.map((b) => b.textContent)).toEqual(['เวอร์ชันก่อนหน้า 1', 'เวอร์ชันก่อนหน้า 1']);
    fireEvent.click(toggles[1]);
    expect(await screen.findByText('QT-2026-0119-1')).toBeTruthy();
    expect(screen.getByTestId('quotation-earlier-line').textContent).toContain('จบก่อนไตรมาสนี้ 1 ใบ');

    fireEvent.change(screen.getByPlaceholderText('ค้นหาลูกค้า / โครงการ / เลขที่เอกสาร'), { target: { value: '0120' } });
    expect(await screen.findByText('QT-2026-0120-1')).toBeTruthy();
  });

  it('the date column is the approval date in Bangkok time; an unapproved row shows a dash, not its document date', async () => {
    renderListPage(salesManagerUser);
    const approved = (await screen.findByText('QT-2026-0119-2')).closest('tr');
    expect(within(approved).getByTestId('quotation-approved-date').textContent).toBe('16 พ.ย. 2569');
    const draft = screen.getByText('QT-2026-0141-3').closest('tr');
    expect(within(draft).getByTestId('quotation-approved-date').textContent).toBe('—');
    expect(draft.textContent).not.toContain('13 พ.ย. 2569');
  });

  it('the phone card dates a quotation by its approval in Bangkok time, else when it was sent or last edited', () => {
    // 18:30 UTC on the 15th is already the 16th in Bangkok
    expect(quotationDateLine({ docStatus: 'APPROVED', approvedAt: '2026-11-15T18:30:00Z' })).toBe('อนุมัติ 16 พ.ย. 2569');
    expect(quotationDateLine({ docStatus: 'PENDING_APPROVAL', submittedAt: '2026-11-19T03:00:00Z' })).toBe('ส่งขออนุมัติ 19 พ.ย. 2569');
    expect(quotationDateLine({ docStatus: 'DRAFT', updatedAt: '2026-11-20T03:00:00Z' })).toBe('แก้ไขล่าสุด 20 พ.ย. 2569');
    expect(quotationDateLine({ docStatus: 'DRAFT' })).toBeNull();
  });
});
