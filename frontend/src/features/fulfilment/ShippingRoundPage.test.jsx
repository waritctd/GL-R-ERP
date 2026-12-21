import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { roundTimeline, ShippingRoundPage } from './ShippingRoundPage.jsx';

globalThis.React = React;

const detail = vi.fn();
vi.mock('../../api/index.js', async (importOriginal) => ({
  ...(await importOriginal()),
  api: { deliveryRequests: { detail: (...a) => detail(...a), addFile: vi.fn() }, attachments: { fileUrl: (id) => `/f/${id}`, fileBlob: vi.fn() } },
}));

const round = (o) => ({
  id: 7, roundNo: 2, status: 'INVOICED', customerName: 'บริษัท ตัวอย่าง จำกัด', requestedByName: 'เซลล์ ตัวอย่าง', sentAt: '2026-12-02T02:10:00Z',
  requestedDate: '2026-12-14', forwardedAt: '2026-12-03T04:30:00Z', forwardedByName: 'ผู้จัดการคลัง', plannedShipDate: '2026-12-14',
  invoice: { number: 'IV2699907', invoicedAt: '2026-12-04T08:45:00Z', invoicedByName: 'ผู้ออกใบกำกับ', total: null },
  lines: [{ itemId: 1, description: 'กระเบื้องพื้น รุ่นตัวอย่าง A', unit: 'แผ่น', coveredQty: 200 }],
  files: [{ attachmentId: 5, fileName: 'IV2699907.pdf', kind: 'INVOICE' }], deliveryAddress: 'ไซต์งานตัวอย่าง', deliveryContacts: [],
  shipStatus: 'DOC_CORRECTED', correctionCount: 1, canSetShipStatus: true, canCancelShip: true, ...o,
});
const data = (r = round()) => ({
  round: r, order: { ticketId: 11, displayCode: 'GLRD1-1', projectName: 'ไซต์งานตัวอย่าง' }, paymentState: 'PAID', canAttachProof: false,
  events: [{ kind: 'DOC_CORRECTION', shipStatus: null, reason: 'ลูกค้าขอเปลี่ยนชื่อ', actorName: 'ผู้ออกใบกำกับ', at: '2026-12-06T03:20:00Z' }],
});
const open = () => render(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/shipping/rounds/7']}>
    <Routes><Route path="/shipping/rounds/:rid" element={<ShippingRoundPage user={{ role: 'warehouse', canPlanDeliveries: true }} />} /></Routes>
  </MemoryRouter></QueryClientProvider>,
);

describe('ShippingRoundPage', () => {
  afterEach(cleanup);

  it('merges the round steps and the S2 events into one history, oldest first', () => {
    expect(roundTimeline(data()).map((r) => r.title)).toEqual(['ฝ่ายขายขอส่งของ', 'ส่งต่อให้ออกใบกำกับ', 'ออกใบกำกับ IV2699907', 'แก้ไขเอกสาร']);
  });

  it('shows the three blocks for the warehouse, and its status and cancel actions', async () => {
    detail.mockResolvedValue(data());
    open();
    await screen.findByTestId('round-page');
    expect(detail).toHaveBeenCalledWith('7');
    expect(screen.getByText('จ่ายแล้ว')).toBeTruthy();
    expect(screen.getByText('แก้ไข 1 ครั้ง')).toBeTruthy();
    expect(within(screen.getByTestId('round-lines')).getByText('200 แผ่น')).toBeTruthy();
    expect(screen.getByTestId('round-history').children).toHaveLength(4);
    expect(screen.getByText('หลักฐานส่งมอบ')).toBeTruthy();
    expect(screen.queryByText('ยอดใบกำกับ')).toBeNull(); // this round has no total; the warehouse reads one when the server sends it
    expect(screen.getByTestId('round-cancel')).toBeTruthy();
  });

  it('shows the invoice total when the server sent it (the warehouse too), and hides cancel from a non-planner', async () => {
    detail.mockResolvedValue(data(round({ invoice: { ...round().invoice, total: 1234 }, canCancelShip: false })));
    open();
    expect(await screen.findByText('ยอดใบกำกับ')).toBeTruthy();
    expect(screen.queryByTestId('round-cancel')).toBeNull();
  });
});
