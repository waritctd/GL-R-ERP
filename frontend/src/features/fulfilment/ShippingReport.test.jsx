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
  sentOn: '2026-12-02', shipStatus: null, shipDate: '2026-12-12', shipRemark: null, correctionCount: 0, cancelled: false,
  sheet: { invoiceDate: '2026-12-02', customerCode: 'C0001', customerName: 'บริษัท ตัวอย่าง จำกัด', taxId: '0105500000000', branch: 'สำนักงานใหญ่', jobCode: 'GLRD1-1', ownerName: 'เซลล์ ตัวอย่าง', shipDate: '2026-12-12', invoiceNumber: 'IV2699901', projectName: 'โครงการตัวอย่าง', amount: 1234.5, placeAndContact: 'ไซต์งานตัวอย่าง' }, ...o });

describe('ShippingReport', () => {
  afterEach(cleanup);

  it('lists rounds with a status chip, links the invoice number to the round page, and sends the filters', async () => {
    report.mockResolvedValue({ items: [row(), row({ deliveryRequestId: 2, invoiceNumber: 'IV2699907', sheet: { ...row().sheet, amount: null }, shipStatus: 'BY_ROUND', shipRemark: 'โทรก่อนถึง 30 นาที', correctionCount: 2 })], page: 0, size: 50, total: 2 });
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><ShippingReport /></MemoryRouter></QueryClientProvider>);
    await screen.findByTestId('report-table');
    // The sheet's twelve columns, in the export's order, then the status; the amount is a right-aligned money cell, a dash when there is none.
    expect(Array.from(screen.getByTestId('report-table').querySelectorAll('th')).map((th) => th.textContent)).toEqual(['วันที่ออกเอกสาร', 'รหัสลูกค้า', 'ชื่อบริษัทฯ', 'เลขที่ผู้เสียภาษี', 'สาขา', 'ใบจอง', 'ผู้ขาย', 'วดป.ส่ง', 'ใบก/ก GL&R', 'หน่วยงาน', 'จำนวนเงินรวม vat', 'สถานที่ส่งและผู้ติดต่อ', 'สถานะ']);
    expect(screen.getByText('฿1,234.50')).toBeTruthy();
    expect(screen.getByTestId('report-row-2').children[10].textContent).toBe('—');
    expect(screen.getByRole('link', { name: 'IV2699901' }).getAttribute('href')).toBe('/shipping/rounds/1');
    expect(screen.getByText('ยังไม่ระบุสถานะ')).toBeTruthy();
    expect(screen.getByText('ตามรอบรถ')).toBeTruthy();
    expect(screen.getByText('แก้ไข 2 ครั้ง')).toBeTruthy();
    expect(screen.getAllByText('—').length).toBeGreaterThan(0); // no remark, shown as a dash
    fireEvent.change(screen.getByLabelText('สถานะ'), { target: { value: 'BY_ROUND' } });
    await vi.waitFor(() => expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'BY_ROUND', page: 0 })));
  });
});
