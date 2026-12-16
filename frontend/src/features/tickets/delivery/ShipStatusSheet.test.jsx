import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../../api/index.js';
import { ShipStatusRow } from './ShipStatusSheet.jsx';

globalThis.React = React;

vi.mock('../../../api/index.js', async (importOriginal) => ({
  ...(await importOriginal()),
  api: { deliveryRequests: { setShipStatus: vi.fn().mockResolvedValue({ round: {} }) } },
}));

const round = (extra = {}) => ({ id: 5, roundNo: 2, status: 'INVOICED', shipStatus: null, shipRemark: null, canSetShipStatus: true, canCancelShip: false, invoice: { number: 'IV2699907' }, ...extra });
function Where() { const l = useLocation(); return <output data-testid="where">{l.pathname + l.search}</output>; }
const mount = (r) => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/tickets/9']}><ShipStatusRow round={r} ticketId={9} /><Where /></MemoryRouter></QueryClientProvider>);

describe('ShipStatusRow', () => {
  afterEach(cleanup);

  it('shows the unset label and hides the button without the right', () => {
    mount(round({ canSetShipStatus: false }));
    expect(screen.getByTestId('ship-status-chip').textContent).toBe('ยังไม่ระบุสถานะ');
    expect(screen.queryByTestId('ship-status-edit')).toBeNull();
    cleanup();
    mount(round());
    fireEvent.click(screen.getByTestId('ship-status-edit'));
    expect(screen.getByTestId('ship-status-option-CANCELLED').querySelector('input').disabled).toBe(false); // only the manager sees the button at all
  });

  it('saves สินค้าชำรุด with its remark and no reason', async () => {
    mount(round({ shipRemark: 'โทรก่อนถึง' }));
    fireEvent.click(screen.getByTestId('ship-status-edit'));
    fireEvent.click(screen.getByTestId('ship-status-option-DAMAGED').querySelector('input'));
    expect(screen.getByTestId('ship-status-remark').value).toBe('');
    fireEvent.change(screen.getByTestId('ship-status-remark'), { target: { value: 'แตก 2 แผ่น' } });
    fireEvent.click(screen.getByTestId('ship-status-save'));
    await waitFor(() => expect(api.deliveryRequests.setShipStatus).toHaveBeenCalledWith(5, { shipStatus: 'DAMAGED', remark: 'แตก 2 แผ่น' }));
  });

  it('for the planner, ตามรอบรถ on an invoiced request goes on to the delivery form instead of saving', async () => {
    api.deliveryRequests.setShipStatus.mockClear();
    mount(round({ canCancelShip: true, customerName: 'ลูกค้า ทดสอบ', deliveryContacts: [{ name: 'คุณเอ', phone: '0800000000' }], deliveryAddress: 'ที่อยู่ทดสอบ', note: 'โทรก่อน' }));
    fireEvent.click(screen.getByTestId('ship-status-edit'));
    fireEvent.click(screen.getByTestId('ship-status-option-BY_ROUND').querySelector('input'));
    expect(screen.getByTestId('ship-status-save').textContent).toContain('ข้อมูลการจัดส่ง');
    fireEvent.click(screen.getByTestId('ship-status-save'));
    const form = await screen.findByTestId('delivery-form');
    expect(form).toBeTruthy();
    // The sales entry is a field the warehouse may correct; the sales note stays read only.
    expect(screen.getByTestId('delivery-contact-name').value).toBe('คุณเอ');
    expect(screen.getByTestId('delivery-address').value).toBe('ที่อยู่ทดสอบ');
    expect(screen.getByTestId('delivery-form-given').textContent).toContain('โทรก่อน');
    expect(api.deliveryRequests.setShipStatus).not.toHaveBeenCalled();
  });

  it('asks for a reason only for แก้ไขเอกสาร and saves it with the remark', async () => {
    mount(round());
    fireEvent.click(screen.getByTestId('ship-status-edit'));
    fireEvent.click(screen.getByTestId('ship-status-option-PICKUP_SHOWROOM').querySelector('input'));
    expect(screen.queryByTestId('ship-status-reason')).toBeNull();
    fireEvent.click(screen.getByTestId('ship-status-option-DOC_CORRECTED').querySelector('input'));
    expect(screen.getByTestId('ship-status-save').disabled).toBe(true);
    fireEvent.change(screen.getByTestId('ship-status-reason'), { target: { value: 'แก้ชื่อผู้ซื้อ' } });
    fireEvent.change(screen.getByTestId('ship-status-remark'), { target: { value: 'โทรก่อนถึง' } });
    fireEvent.click(screen.getByTestId('ship-status-save'));
    await waitFor(() => expect(api.deliveryRequests.setShipStatus).toHaveBeenCalledWith(5, { shipStatus: 'DOC_CORRECTED', reason: 'แก้ชื่อผู้ซื้อ', remark: 'โทรก่อนถึง' }));
  });

  it('with goods still to deliver, ส่งมอบสินค้าเรียบร้อย sends the manager to the ส่งของออก desk instead of a 409', () => {
    api.deliveryRequests.setShipStatus.mockClear();
    mount(round({ canCancelShip: true, viewer: { canRecordDelivery: true }, lines: [{ itemId: 1, coveredQty: 10, deliveredQty: 4 }] }));
    fireEvent.click(screen.getByTestId('ship-status-edit'));
    fireEvent.click(screen.getByTestId('ship-status-option-DELIVERED').querySelector('input'));
    expect(screen.getByTestId('ship-status-to-desk')).toBeTruthy();
    expect(screen.getByTestId('ship-status-save').textContent).toBe('ไปบันทึกที่ส่งของออก');
    fireEvent.click(screen.getByTestId('ship-status-save'));
    expect(screen.getByTestId('where').textContent).toBe('/fulfilment?leg=out&q=IV2699907');
    expect(api.deliveryRequests.setShipStatus).not.toHaveBeenCalled();
  });
});
