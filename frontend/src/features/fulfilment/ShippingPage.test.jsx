import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ShippingPage } from './ShippingPage.jsx';
import { api } from '../../api/index.js';

globalThis.React = React;

vi.mock('../../api/index.js', async (importOriginal) => ({
  ...(await importOriginal()),
  api: { tickets: { list: vi.fn() }, shipmentRounds: { list: vi.fn() }, deliveryTrips: { home: vi.fn(), outbound: vi.fn() }, myIncoming: { get: vi.fn() } },
}));

const waitingRound = { roundId: 5, ticketId: 9, roundNo: 1, status: 'INVOICED', displayCode: 'PR-TEST-0009', customerName: 'ลูกค้า ทดสอบ', remaining: 10, state: null };
const tripRound = { roundId: 6, ticketId: 10, roundNo: 1, status: 'INVOICED', displayCode: 'PR-TEST-0010', customerName: 'ลูกค้า บนรถ', remaining: 4, state: null };
const doneRound = { roundId: 7, ticketId: 11, roundNo: 1, status: 'INVOICED', displayCode: 'PR-TEST-0011', customerName: 'ลูกค้า ส่งแล้ว', invoiceNumber: 'IV0000001', remaining: 0, state: null };
const outbound = (view) => ({
  today: '2026-11-27', counts: { all: 3, queue: 2, delivered: 1 }, page: 0, size: 50, total: view === 'ALL' ? 3 : view === 'QUEUE' ? 2 : 1,
  items: [
    ...(['QUEUE', 'ALL'].includes(view) ? [
      { round: waitingRound, group: 'QUEUE', day: '2026-11-27', tripId: null, statusLabel: 'ยังไม่ระบุสถานะ', statusGroup: 'QUEUE' },
      { round: tripRound, group: 'QUEUE', day: '2026-11-28', tripId: 3, tripDate: '2026-11-28', tripSlot: 'เช้า', tripVehicleType: 'รถกระบะ (บริษัท)', statusLabel: 'ตามรอบรถ', statusGroup: 'QUEUE' }] : []),
    ...(['DELIVERED', 'ALL'].includes(view) ? [{ round: doneRound, group: 'DELIVERED', day: '2026-11-25', tripId: null, statusLabel: 'ส่งมอบสินค้าเรียบร้อย', statusGroup: 'DELIVERED', recordedSource: 'RECORDED', recordedByName: 'ผู้จัดการ ทดสอบ' }] : []),
  ],
});
const home = { today: '2026-11-27', toCheck: [], toInvoice: [], waiting: [waitingRound], pickups: [], trips: [], routes: [] };

function show(user, sales = false, url = '/') {
  vi.clearAllMocks();
  vi.mocked(api.shipmentRounds.list).mockResolvedValue({ rounds: [], waiting: [] });
  vi.mocked(api.tickets.list).mockResolvedValue({ tickets: [] });
  vi.mocked(api.deliveryTrips.home).mockResolvedValue(home);
  vi.mocked(api.deliveryTrips.outbound).mockImplementation(async ({ view }) => outbound(view));
  vi.mocked(api.myIncoming.get).mockResolvedValue({ rows: [] });
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[url]}><ShippingPage user={user} showToast={() => {}} sales={sales} /></MemoryRouter></QueryClientProvider>);
}

describe('ShippingPage', () => {
  it('import gets its rounds page with no ส่งของออก leg', async () => {
    show({ id: 1, role: 'import' });
    expect((await screen.findAllByText('ทั้งหมด')).length).toBeGreaterThan(0);
    expect(screen.queryByRole('tab', { name: /ส่งของออก/ })).toBeNull();
    expect(api.deliveryTrips.home).not.toHaveBeenCalled();
  });

  it('the warehouse planner lands on ส่งของออก with one ต้องทำก่อน list and its count on the tab, and sees นำของเข้า read-only', async () => {
    show({ id: 2, role: 'warehouse', canPlanDeliveries: true });
    // Spec 0023 p2-p3: the row's name opens the request's page and its ⋯ is the status picker; no จัดรอบรถ button, no side panels.
    expect(await screen.findByTestId('status-menu-5')).toBeTruthy();
    expect(screen.getByTestId('round-link-5').getAttribute('href')).toBe('/shipping/rounds/5');
    expect(screen.queryByTestId('plan-5')).toBeNull();
    expect(screen.queryByTestId('trips')).toBeNull();
    expect(screen.getByRole('tab', { name: /ส่งของออก/ }).textContent).toContain('1');
    expect(screen.getByRole('tab', { name: /รอบการจัดส่ง/ })).toBeTruthy();
    expect(screen.queryByTestId('leg-readonly-note')).toBeNull();
    // Request #141: the chips carry the counts, a no-invoice row says so, a delivered row says who recorded it.
    // spec 0035: the desk opens on the queue, in its groups, and the delivered rows are one line opened by quarter.
    expect(screen.getByRole('button', { name: 'รอออกใบกำกับภาษี / อยู่ในคิวรอส่ง 2' })).toBeTruthy();
    expect(screen.getByTestId('row-status-5').textContent).toBe('รอออกเอกสาร - ใบกำกับภาษี');
    expect(screen.getByTestId('out-card-QUEUE').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('queue-group-NO_INVOICE').textContent).toBe('รอใบกำกับ2');
    expect(screen.queryByTestId('desk-row-7')).toBeNull();
    fireEvent.click(screen.getByTestId('out-delivered-line'));
    await screen.findByTestId('desk-row-7');
    expect(screen.getByTestId('row-how-7').textContent).toContain('ผู้จัดการ ทดสอบ');
    expect(screen.queryByTestId('desk-row-5')).toBeNull();
    expect(screen.getByTestId('out-delivered-quarter')).toBeTruthy();
    expect(vi.mocked(api.deliveryTrips.outbound).mock.calls.at(-1)[0]).toMatchObject({ view: 'DELIVERED', from: expect.stringMatching(/-01$/) });
    fireEvent.click(screen.getByTestId('out-card-QUEUE'));
    expect(await screen.findByTestId('view-trip-6')).toBeTruthy();
    expect(screen.getByText('รอบ 28 พ.ย. เช้า')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /นำของเข้า/ }));
    expect((await screen.findByTestId('leg-readonly-note')).textContent).toContain('นำของเข้าดูได้อย่างเดียว');
    expect(screen.queryByTestId('plan-round')).toBeNull();
    expect(api.tickets.list).not.toHaveBeenCalled();
  });

  it('the desk is paged and says how many it shows of the whole', async () => {
    show({ id: 2, role: 'warehouse', canPlanDeliveries: true });
    vi.mocked(api.deliveryTrips.outbound).mockImplementation(async ({ view }) => ({ ...outbound(view), total: 120 }));
    await screen.findByTestId('status-menu-5');
    fireEvent.click(screen.getByTestId('out-card-ALL')); // a new view fetches again
    await vi.waitFor(() => expect(screen.getByTestId('out-total').textContent).toContain('120'));
    expect(screen.getByTestId('out-next')).toBeTruthy();
  });

  it('other warehouse staff land on ส่งของออก read-only, with no นำของเข้า (the server lets only the manager read it)', async () => {
    show({ id: 4, role: 'warehouse' });
    expect((await screen.findByTestId('leg-readonly-note')).textContent).toContain('เลื่อนส่งได้ที่แท็บ รอบการจัดส่ง');
    expect(await screen.findByTestId('round-link-5')).toBeTruthy();
    expect(screen.queryByTestId('status-menu-5')).toBeNull();
    expect(screen.queryByRole('tab', { name: /นำของเข้า/ })).toBeNull();
    expect(api.shipmentRounds.list).not.toHaveBeenCalled();
    expect(screen.queryByTestId('sales-docs-row')).toBeNull();
  });

  it('account reads ส่งของออก only: no นำของเข้า, the queue to read, a way back to เอกสารขาย', async () => {
    show({ id: 7, role: 'account' }, false, '/fulfilment');
    expect(await screen.findByTestId('round-link-5')).toBeTruthy();
    expect(screen.queryByRole('tab', { name: /นำของเข้า/ })).toBeNull();
    expect(screen.getByTestId('sales-docs-row')).toBeTruthy();
    expect(api.shipmentRounds.list).not.toHaveBeenCalled();
  });

  it('Sales Support reading ส่งของออก gets a row back to เอกสารขาย and its finance lists', async () => {
    show({ id: 6, role: 'sales', canManageAllSalesDocuments: true }, true, '/my-orders?leg=out');
    const row = await screen.findByTestId('sales-docs-row');
    expect([...row.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toContain('/quotations?view=finance&fin=slips');
    expect(row.querySelector('[aria-current="page"]').textContent).toContain('งานจัดส่ง');
  });

  it('a sales rep lands on their own นำของเข้า list and reads ส่งของออก without any action', async () => {
    show({ id: 3, role: 'sales' }, true);
    expect(await screen.findByText('ยังไม่มีของที่สั่ง')).toBeTruthy();
    expect(api.shipmentRounds.list).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: /ส่งของออก/ }));
    expect((await screen.findByTestId('leg-readonly-note')).textContent).toContain('แท็บ ส่งของ');
    expect(await screen.findByText('ลูกค้า ทดสอบ')).toBeTruthy();
    expect(screen.queryByTestId('status-menu-5')).toBeNull();
  });
});
