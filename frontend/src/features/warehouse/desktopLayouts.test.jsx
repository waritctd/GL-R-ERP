/* Feedback #119 desktop boards IR5 (warehouse home) and IR8 (one trip): pinned at the desktop breakpoint, with the phone
 * layouts checked unchanged. */
import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api/index.js';
import { TripSheet } from './TripSheet.jsx';
import { WarehouseHome } from './WarehouseHome.jsx';

globalThis.React = React;

vi.mock('../../api/index.js', async (importOriginal) => ({
  ...(await importOriginal()),
  api: {
    deliveryTrips: { home: vi.fn(), delay: vi.fn(), deliver: vi.fn(), cancel: vi.fn(), create: vi.fn(), update: vi.fn() },
    deliveryRequests: { setPickup: vi.fn() },
  },
}));

const at = (query) => vi.stubGlobal('matchMedia', (q) => ({ matches: q === query, addEventListener: () => {}, removeEventListener: () => {} }));
const DESKTOP = '(min-width: 1041px)';
const PHONE = '(max-width: 720px)';
function memoryStorage() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, String(v)); }, removeItem: (k) => { map.delete(k); } };
}

const stop = (over = {}) => ({
  roundId: 1, ticketId: 11, roundNo: 3, displayCode: 'PR-2026-0011-1', customerName: 'บริษัท ริเวอร์ไซด์ โฮเทล จำกัด',
  projectName: 'Riverside Hotel Lobby', remaining: 240, customerPickup: false, state: 'PLANNED',
  deliveryAddress: '88 ซ.บางนา–ตราด 25 เขตบางนา กรุงเทพฯ 10260', deliveryMapUrl: null,
  deliveryContacts: [{ name: 'คุณอรุณ ตัวอย่าง', role: null, phone: '089-765-4321', contactId: null }], note: null, ...over,
});
const TRIP = {
  id: 9, deliveryDate: '2026-12-09', route: 'สายบางนา–สมุทรปราการ', timeSlot: 'รอบเช้า 08:00–12:00', vehicle: 'รถ 6 ล้อ · คุณสมชาย',
  note: 'โทรแจ้งลูกค้าก่อนถึง 30 นาที', status: 'OPEN',
  rounds: [stop({ laterQty: 40, requestedDate: '2026-12-10', ownerName: 'คุณสมหมาย' }), stop({ roundId: 2, roundNo: 1, displayCode: 'PR-2026-0029-1', customerName: 'คุณประเสริฐ ตัวอย่าง', projectName: null,
    deliveryAddress: '12/3 หมู่ 5 อ.เมือง สมุทรปราการ', deliveryContacts: [] })],
};

function wrap(ui) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}
const trip = (onClose = vi.fn()) => wrap(<TripSheet trip={TRIP} today="2026-12-08" onClose={onClose} onEdit={vi.fn()} onChanged={vi.fn()} onDelivered={vi.fn()} onOpenOrder={vi.fn()} />);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('localStorage', memoryStorage());
  api.deliveryTrips.home.mockResolvedValue({
    today: '2026-12-08', toCheck: [], toInvoice: [], waiting: [stop({ state: undefined })], pickups: [], trips: [TRIP], routes: [],
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('IR8: a trip on desktop is a page with a table of stops', () => {
  it('lists each stop as a row of #, name and project, address, contact and its actions, with copy-for-LINE in the header', async () => {
    at(DESKTOP);
    const onClose = vi.fn();
    trip(onClose);
    expect(screen.queryByRole('dialog')).toBeNull();
    const table = screen.getByRole('table', { name: 'จุดส่งในรอบนี้' });
    expect(within(table).getAllByRole('columnheader').map((th) => th.textContent))
      .toEqual(['#', 'ออกใบกำกับในนาม / โครงการ', 'ส่งของที่', 'ติดต่อ', 'การทำงาน']);
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    const first = within(rows[0]).getAllByRole('cell');
    expect(first[0].textContent).toBe('1');
    expect(first[1].textContent).toContain('บริษัท ริเวอร์ไซด์ โฮเทล จำกัด');
    expect(first[1].textContent).toContain('โครงการ Riverside Hotel Lobby');
    // what the phone's RoundText says too: the owner, a partial round, the asked-for date
    expect(first[1].textContent).toContain('ฝ่ายขาย คุณสมหมาย');
    expect(first[1].textContent).toContain('ส่งบางส่วน · เหลือรอบหลัง 40');
    expect(first[1].textContent).toContain('ต้องการให้ส่ง');
    expect(first[2].textContent).toContain('88 ซ.บางนา–ตราด 25');
    expect(first[3].textContent).toContain('คุณอรุณ ตัวอย่าง');
    expect(within(first[4]).getByRole('link', { name: 'แผนที่' })).toBeTruthy();
    expect(within(first[4]).getByRole('button', { name: 'เลื่อนส่ง' })).toBeTruthy();
    expect(within(rows[1]).getAllByRole('cell')[3].textContent).toBe('-');
    const header = screen.getByTestId('trip-desk-header');
    expect(within(header).getByRole('button', { name: 'คัดลอกทุกจุดส่งไปส่ง LINE คนขับ' })).toBeTruthy();
    expect(within(header).getByRole('button', { name: 'ส่งของแล้ว 2 ออเดอร์' })).toBeTruthy();
    expect(within(header).getByTestId('name-mode-segments')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(within(first[4]).getByRole('button', { name: 'เลื่อนส่ง' }));
    await waitFor(() => expect(api.deliveryTrips.delay).toHaveBeenCalledWith(9, 1, true));
  });

  it('stays a sheet below desktop and the phone page has no table', () => {
    trip(); // no media query matches: the tablet band
    expect(screen.getByTestId('trip-sheet')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    cleanup();
    at(PHONE);
    wrap(<TripSheet asPage trip={TRIP} today="2026-12-08" onClose={vi.fn()} onEdit={vi.fn()} onChanged={vi.fn()} onDelivered={vi.fn()} onOpenOrder={vi.fn()} />);
    expect(screen.getByTestId('trip-page')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('IR5: the warehouse home on desktop', () => {
  it('puts the แสดงชื่อ switch in the page header as a segmented control', async () => {
    at(DESKTOP);
    wrap(<WarehouseHome userId={7} />);
    const sw = await screen.findByTestId('name-mode-switch');
    expect(sw.closest('header')).toBeTruthy();
    expect(within(sw).getByTestId('name-mode-segments')).toBeTruthy();
    expect(within(sw).getAllByRole('radio').map((r) => r.textContent)).toEqual(['ชื่อออกใบกำกับ', 'ชื่อโครงการ']);
  });

  it('opening a trip on desktop shows the trip page in place of the home', async () => {
    at(DESKTOP);
    wrap(<WarehouseHome userId={7} />);
    fireEvent.click(await screen.findByRole('button', { name: /สายบางนา–สมุทรปราการ/ }));
    expect(await screen.findByRole('table', { name: 'จุดส่งในรอบนี้' })).toBeTruthy();
    expect(screen.queryByTestId('waiting')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'กลับไปงานคลัง' }));
    expect(await screen.findByTestId('waiting')).toBeTruthy();
  });

  it('keeps the phone switch as chips below the header', async () => {
    at(PHONE);
    wrap(<WarehouseHome userId={7} />);
    const sw = await screen.findByTestId('name-mode-switch');
    expect(sw.closest('header')).toBeNull();
    expect(within(sw).queryByTestId('name-mode-segments')).toBeNull();
  });
});
