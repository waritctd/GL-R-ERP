import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShippingReport } from './ShippingReport.jsx';

globalThis.React = React;

const report = vi.fn();
vi.mock('../../api/index.js', async (importOriginal) => ({
  ...(await importOriginal()),
  api: { deliveryRequests: { report: (...a) => report(...a) } },
}));

const row = (o) => ({ deliveryRequestId: 1, ticketId: 11, roundNo: 1, displayCode: 'GLRD1-1', invoiceNumber: 'IV2699901', customerName: 'บริษัท ตัวอย่าง จำกัด',
  sentOn: '2026-12-02', shipStatus: null, shipDate: '2026-12-12', shipRemark: null, correctionCount: 0, cancelled: false, ...o });

describe('ShippingReport', () => {
  afterEach(cleanup);

  it('lists rounds with a status chip, links the invoice number to the round page, and sends the filters', async () => {
    report.mockResolvedValue({ items: [row(), row({ deliveryRequestId: 2, invoiceNumber: 'IV2699907', shipStatus: 'BY_ROUND', shipRemark: 'โทรก่อนถึง 30 นาที', correctionCount: 2 })], page: 0, size: 50, total: 2 });
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><ShippingReport /></MemoryRouter></QueryClientProvider>);
    await screen.findByTestId('report-table');
    expect(screen.getByRole('link', { name: 'IV2699901' }).getAttribute('href')).toBe('/shipping/rounds/1');
    expect(screen.getByText('ยังไม่ระบุสถานะ')).toBeTruthy();
    expect(screen.getByText('ตามรอบส่ง')).toBeTruthy();
    expect(screen.getByText('แก้ไข 2 ครั้ง')).toBeTruthy();
    expect(screen.getAllByText('—').length).toBeGreaterThan(0); // no remark, shown as a dash
    fireEvent.change(screen.getByLabelText('สถานะ'), { target: { value: 'BY_ROUND' } });
    await vi.waitFor(() => expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'BY_ROUND', page: 0 })));
  });
});
