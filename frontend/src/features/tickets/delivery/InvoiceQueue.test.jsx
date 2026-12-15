import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addDaysIso, bangkokTodayIso } from '../../../utils/format.js';
import { TaxInvoicesPage } from './TaxInvoicesPage.jsx';

globalThis.React = React;

const awaitingInvoice = vi.fn();
const issued = vi.fn().mockResolvedValue({ items: [] });
const checkInvoiceFile = vi.fn();
const attachInvoiceFile = vi.fn();
const attachPaymentProof = vi.fn();
vi.mock('../../../api/index.js', async (importOriginal) => ({
  ...(await importOriginal()),
  api: {
    deliveryRequests: { awaitingInvoice: (...a) => awaitingInvoice(...a), issued: (...a) => issued(...a), checkInvoiceFile: (...a) => checkInvoiceFile(...a), attachInvoiceFile: (...a) => attachInvoiceFile(...a), attachPaymentProof: (...a) => attachPaymentProof(...a) },
    attachments: { fileUrl: (id) => `/f/${id}` },
  },
}));

const renderPage = (user) => render(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter><TaxInvoicesPage user={user} /></MemoryRouter></QueryClientProvider>,
);

describe('TaxInvoicesPage', () => {
  afterEach(cleanup);

  it('issuer: groups by wanted delivery date, overdue first, and opens the round to issue', async () => {
    const past = addDaysIso(bangkokTodayIso(), -3);
    awaitingInvoice.mockResolvedValue({ items: [
      { roundId: 1, ticketId: 11, roundNo: 1, displayCode: 'GLRD1', buyerName: 'บริษัท ก', requestedDate: null, invoiceFileUnconfirmed: true },
      { roundId: 2, ticketId: 12, roundNo: 1, displayCode: 'GLRD2', buyerName: 'บริษัท ข', requestedDate: past },
      // Feedback #120: the warehouse's planned ship date shows as คิวส่ง and puts the round in that day's group.
      { roundId: 4, ticketId: 14, roundNo: 1, displayCode: 'GLRD4', buyerName: 'บริษัท ง', plannedShipDate: addDaysIso(bangkokTodayIso(), 5), requestedDate: past },
    ] });
    renderPage({ role: 'sales', canIssueTaxInvoice: true });
    await screen.findByTestId('invoice-queue');
    const groups = screen.getAllByRole('columnheader', { name: /รายการ$/ }).map((h) => h.textContent);
    expect(groups[0]).toMatch(/^เลยวันส่ง/);
    expect(groups[1]).toMatch(/^วันถัดไป/);
    expect(groups[2]).toMatch(/^ไม่ระบุวันส่ง/);
    expect(screen.getAllByTestId('queue-unconfirmed')).toHaveLength(1); // only the round with a saved, unconfirmed file
    expect(screen.getByTestId('queue-ship-date').textContent).toMatch(/^คิวส่ง /);
    expect(screen.getByTestId('queue-wanted-date').textContent).toMatch(/^ลูกค้าต้องการ /); // the asked-for date stays beside the planned one
    expect(screen.getAllByRole('link', { name: /^ออกใบกำกับ/ })[0].getAttribute('href')).toBe('/tickets/12?view=issue');
  });

  it('account without the grant: no tabs, empty state, rows open the finance deal', async () => {
    awaitingInvoice.mockResolvedValue({ items: [] });
    renderPage({ role: 'account' });
    expect((await screen.findByTestId('invoice-queue-empty')).textContent).toContain('ไม่มีรายการรอออกใบกำกับ');
    expect(screen.queryByRole('tab')).toBeNull();
    cleanup();
    awaitingInvoice.mockResolvedValue({ items: [{ roundId: 3, ticketId: 13, roundNo: 1, displayCode: 'GLRD3', buyerName: 'บริษัท ค' }] });
    renderPage({ role: 'account' });
    expect((await screen.findByRole('link', { name: /^เปิดงาน/ })).getAttribute('href')).toBe('/finance/deals/13');
  });

  it('issued: an invoice with no file takes the matching PDF, and one of another invoice cannot be attached', async () => {
    awaitingInvoice.mockResolvedValue({ items: [] });
    issued.mockResolvedValue({ items: [{ roundId: 9, ticketId: 19, roundNo: 1, displayCode: 'GLRD9', buyerName: 'ร้านตัวอย่าง', invoiceNumber: 'IV6900042', invoiceDate: '2026-12-04', attachmentId: null, invoiceTotal: 100, canVoid: false, hasPaymentProof: false, invoiceIssuance: 2 }] });
    const compare = { dateMismatch: false, totalMismatch: false, buyerName: null, buyerMismatch: null };
    checkInvoiceFile
      .mockResolvedValueOnce({ ...compare, read: { invoiceNumber: 'IV6900043', invoiceDate: null, total: null }, numberMismatch: true })
      .mockResolvedValue({ ...compare, read: { invoiceNumber: 'IV6900042', invoiceDate: '2026-12-04', total: 100 }, numberMismatch: false });
    attachInvoiceFile.mockResolvedValue({ round: {} });
    renderPage({ role: 'sales', canIssueTaxInvoice: true });
    fireEvent.click(await screen.findByRole('tab', { name: /ออกแล้ว/ }));
    const input = await screen.findByTestId('attach-invoice-input-9');
    expect(screen.getByText('ยังไม่มีไฟล์')).toBeTruthy();
    const pick = (name) => fireEvent.change(input, { target: { files: [new File(['%PDF-'], name, { type: 'application/pdf' })] } });
    pick('wrong.pdf');
    expect((await screen.findByTestId('attach-invoice-wrong')).textContent).toContain('IV6900043');
    expect(screen.queryByTestId('attach-invoice-go')).toBeNull();
    pick('right.pdf');
    await waitFor(() => expect(screen.getByTestId('attach-invoice-go').disabled).toBe(false));
    // someone else was first: the refusal stays on screen, and the list is not refetched under it
    attachInvoiceFile.mockRejectedValueOnce(new Error('ใบกำกับนี้มีไฟล์แล้ว'));
    const loads = issued.mock.calls.length;
    fireEvent.click(screen.getByTestId('attach-invoice-go'));
    expect(await screen.findByText('ใบกำกับนี้มีไฟล์แล้ว')).toBeTruthy();
    expect(issued.mock.calls.length).toBe(loads);
    pick('right.pdf');
    await waitFor(() => expect(screen.getByTestId('attach-invoice-go').disabled).toBe(false));
    fireEvent.click(screen.getByTestId('attach-invoice-go'));
    await waitFor(() => expect(screen.queryByTestId('attach-invoice-sheet')).toBeNull());
    expect(attachInvoiceFile.mock.calls[0][0]).toBe(9);
    expect(attachInvoiceFile.mock.calls[0][1].name).toBe('right.pdf');
    // an invoice confirmed without a slip takes one later, and account is told it has one
    attachPaymentProof.mockResolvedValue({ round: {}, slip: 'SENT' });
    fireEvent.change(screen.getByTestId('attach-slip-input'), { target: { files: [new File(['x'], 'slip.pdf', { type: 'application/pdf' })] } });
    expect(await screen.findByText('ส่งสลิปให้ฝ่ายบัญชีแล้ว')).toBeTruthy();
    expect(attachPaymentProof.mock.calls[0][0]).toBe(9);
    expect(attachPaymentProof.mock.calls[0][2]).toBe(2);
  });
});
