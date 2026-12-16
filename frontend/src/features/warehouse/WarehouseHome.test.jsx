import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api/index.js';
import { WarehouseHome } from './WarehouseHome.jsx';

globalThis.React = React;

vi.mock('../../api/index.js', async (importOriginal) => ({
  ...(await importOriginal()),
  api: {
    deliveryTrips: { outbound: vi.fn() },
    deliveryRequests: { shipStatuses: vi.fn().mockResolvedValue({ statuses: [] }), latestDelivery: vi.fn(), removeRequest: vi.fn() },
  },
}));

// A bell link opened while the screen is already showing: the address changes from outside.
function BellLink() {
  const navigate = useNavigate();
  return <button type="button" onClick={() => navigate('/fulfilment?leg=out&q=IV2612-0001')}>bell</button>;
}

afterEach(cleanup);

describe('WarehouseHome', () => {
  it('follows ?q= when the address changes from outside, and keeps the filter past the search debounce', async () => {
    api.deliveryTrips.outbound.mockResolvedValue({ items: [], total: 0, counts: { all: 0, queue: 0, delivered: 0 } });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/fulfilment?leg=out']}><WarehouseHome readOnly /><BellLink /></MemoryRouter>
      </QueryClientProvider>,
    );
    const box = await screen.findByRole('searchbox');
    expect(box.value).toBe('');
    fireEvent.click(screen.getByText('bell'));
    await waitFor(() => expect(screen.getByRole('searchbox').value).toBe('IV2612-0001'));
    await new Promise((r) => setTimeout(r, 450)); // past the 300 ms debounce: the old empty box must not wipe the filter
    expect(screen.getByRole('searchbox').value).toBe('IV2612-0001');
    expect(api.deliveryTrips.outbound).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'IV2612-0001' }));
  });

  // Desk walk of v2.59.0: where the row really goes decides the words, the reason shows, a recorded row is not "ยังไม่ระบุสถานะ".
  it('words the confirm by where a delivered row goes, shows the correction reason, and labels a recorded row delivered', async () => {
    const round = (id, extra) => ({ roundId: id, ticketId: 5, status: 'INVOICED', invoiceNumber: `IV${id}`, customerName: `ลูกค้า ${id}`, displayCode: `DL-${id}`, shipStatus: null, canOpen: true, ...extra });
    api.deliveryTrips.outbound.mockResolvedValue({
      today: '2026-12-16', total: 2, counts: { all: 2, queue: 0, delivered: 2 },
      items: [
        { round: round(1), group: 'DELIVERED', day: '2026-12-16', statusLabel: 'ส่งมอบสินค้าเรียบร้อย', statusGroup: 'DELIVERED', recordedSource: 'RECORDED', hasRecord: false },
        { round: round(2, { shipStatus: 'DOC_CORRECTED' }), group: 'DELIVERED', day: '2026-12-16', statusLabel: 'แก้ไขเอกสาร', statusGroup: 'QUEUE', recordedSource: 'RECORDED', hasRecord: true, correctionReason: 'ชื่อลูกค้าสะกดผิด' },
      ],
    });
    api.deliveryRequests.shipStatuses.mockResolvedValue({ statuses: [
      { code: 'PICKUP_WAREHOUSE', label: 'รับเองที่โกดัง', group: 'QUEUE', active: true, system: true },
      { code: 'DOC_CORRECTED', label: 'แก้ไขเอกสาร', group: 'QUEUE', active: true, system: true },
    ] });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/fulfilment?leg=out']}><WarehouseHome /></MemoryRouter>
      </QueryClientProvider>,
    );
    expect((await screen.findByTestId('desk-row-2')).textContent).toContain('แก้ไขเอกสาร: ชื่อลูกค้าสะกดผิด');
    // A queue status on a delivered row: the confirm names the status it goes to.
    fireEvent.click(screen.getByTestId('status-menu-1'));
    fireEvent.click(await screen.findByText('รับเองที่โกดัง'));
    expect((await screen.findByRole('dialog')).textContent).toContain('ย้ายกลับไปคิวรอส่งและเปลี่ยนสถานะเป็น รับเองที่โกดัง');
  });

  // DD3: every row prints all six cells (so the columns line up), and the undo dialog cannot confirm while the newest record failed to load.
  it('prints six cells per row, and keeps the undo confirm off while the latest record did not load', async () => {
    const round = (id, extra) => ({ roundId: id, ticketId: 5, status: 'INVOICED', invoiceNumber: `IV${id}`, customerName: `ลูกค้า ${id}`, displayCode: `DL-${id}`, shipStatus: null, canOpen: true, ...extra });
    api.deliveryTrips.outbound.mockResolvedValue({
      today: '2026-12-16', total: 2, counts: { all: 2, queue: 1, delivered: 1 },
      items: [
        { round: round(1, { invoiceNumber: null, status: 'SENT' }), group: 'QUEUE', day: '2026-12-17', statusLabel: 'ยังไม่ระบุสถานะ', statusGroup: 'QUEUE', hasRecord: false },
        { round: round(2), group: 'DELIVERED', day: '2026-12-16', statusLabel: 'ส่งมอบสินค้าเรียบร้อย', statusGroup: 'DELIVERED', recordedSource: 'RECORDED', hasRecord: true },
      ],
    });
    api.deliveryRequests.latestDelivery.mockRejectedValue(new Error('เซิร์ฟเวอร์ไม่ตอบสนอง'));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/fulfilment?leg=out']}><WarehouseHome /></MemoryRouter>
      </QueryClientProvider>,
    );
    expect((await screen.findByTestId('desk-row-1')).children).toHaveLength(6);
    expect(screen.getByTestId('desk-row-2').children).toHaveLength(6);
    expect(screen.getByTestId('row-status-1').textContent).toBe('รอออกเอกสาร - ใบกำกับภาษี');
    fireEvent.click(screen.getByTestId('status-menu-2'));
    fireEvent.click(await screen.findByText('ย้ายกลับไปคิวรอส่ง'));
    expect((await screen.findByText('เซิร์ฟเวอร์ไม่ตอบสนอง'))).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'ย้ายกลับไปคิวรอส่ง' }).every((b) => b.disabled)).toBe(true);
  });

  // Request #141: ลบรายการ is offered only where the server says removable, needs a reason, and says so afterwards.
  it('offers ลบรายการ on a removable row only, asks for a reason, and confirms the removal', async () => {
    const round = (id, extra) => ({ roundId: id, ticketId: 5, status: 'INVOICED', invoiceNumber: `IV${id}`, customerName: `ลูกค้า ${id}`, displayCode: `DL-${id}`, shipStatus: null, canOpen: true, ...extra });
    api.deliveryTrips.outbound.mockResolvedValue({
      today: '2026-12-16', total: 2, counts: { all: 2, queue: 2, delivered: 0 },
      items: [
        { round: round(1), group: 'QUEUE', day: '2026-12-17', statusLabel: 'ยังไม่ระบุสถานะ', statusGroup: 'QUEUE', hasRecord: false, removable: true },
        { round: round(2), group: 'QUEUE', day: '2026-12-17', statusLabel: 'ยังไม่ระบุสถานะ', statusGroup: 'QUEUE', hasRecord: false, removable: false },
      ],
    });
    api.deliveryRequests.removeRequest.mockResolvedValue({ roundId: 1, removed: true });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/fulfilment?leg=out']}><WarehouseHome /></MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByTestId('desk-row-2');
    fireEvent.click(screen.getByTestId('status-menu-2'));
    expect(screen.queryByText('ลบรายการ')).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    fireEvent.click(screen.getByTestId('status-menu-1'));
    fireEvent.click(await screen.findByText('ลบรายการ'));
    const body = await screen.findByTestId('remove-dialog-body');
    expect(body.textContent).toContain('ลูกค้า 1');
    expect(body.textContent).toContain('IV1');
    const confirm = screen.getAllByRole('button', { name: 'ลบรายการ' }).at(-1);
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox', { name: /เหตุผลที่ลบ/ }), { target: { value: 'นำเข้าผิดรายการ' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(api.deliveryRequests.removeRequest).toHaveBeenCalledWith(1, 'นำเข้าผิดรายการ'));
    expect(await screen.findByText('ลบรายการแล้ว')).toBeTruthy();
  });
});
