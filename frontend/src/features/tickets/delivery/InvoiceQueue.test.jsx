import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addDaysIso, bangkokTodayIso } from '../../../utils/format.js';
import { TaxInvoicesPage } from './TaxInvoicesPage.jsx';

globalThis.React = React;

const awaitingInvoice = vi.fn();
const none = { items: [], page: 0, size: 50, total: 0 };
const issued = vi.fn().mockResolvedValue(none);
const cancelled = vi.fn().mockResolvedValue(none);
const invoiceCounts = vi.fn().mockResolvedValue({ waiting: 3, issued: 60, cancelled: 1, reps: [{ id: 7, name: 'สมชาย ก.' }] });
const checkInvoiceFile = vi.fn();
const attachInvoiceFile = vi.fn();
const attachPaymentProof = vi.fn();
const editInvoiceTotal = vi.fn().mockResolvedValue({});
vi.mock('../../../api/index.js', async (importOriginal) => ({
  ...(await importOriginal()),
  api: {
    deliveryRequests: { awaitingInvoice: (...a) => awaitingInvoice(...a), issued: (...a) => issued(...a), cancelled: (...a) => cancelled(...a), invoiceCounts: (...a) => invoiceCounts(...a), checkInvoiceFile: (...a) => checkInvoiceFile(...a), attachInvoiceFile: (...a) => attachInvoiceFile(...a), attachPaymentProof: (...a) => attachPaymentProof(...a), editInvoiceTotal: (...a) => editInvoiceTotal(...a) },
    attachments: { fileUrl: (id) => `/f/${id}` },
    paymentSlips: { fileUrl: (id) => `/slip/${id}` },
  },
}));

const renderPage = (user) => render(
  <QueryClientProvider client={new QueryClient()}><MemoryRouter><TaxInvoicesPage user={user} /></MemoryRouter></QueryClientProvider>,
);

const facts = (over = {}) => ({ quotationNumber: null, irNumber: null, irCount: 0, itemName: null, itemQty: null, itemCount: 0, note: null, taxId: null, branch: null, repId: 7, repName: 'สมชาย ก.', shipDate: null, voidedBefore: false, ...over });
const money = (over = {}) => ({ state: 'UNPAID', slipId: null, amount: null, depositAmount: null, depositNumber: null, ...over });

describe('TaxInvoicesPage', () => {
  afterEach(cleanup);

  it('waiting: soonest first, each row with its codes, money, deposit, slip and the flags that need attention', async () => {
    const today = bangkokTodayIso();
    awaitingInvoice.mockResolvedValue({ items: [
      { roundId: 1, ticketId: 11, roundNo: 1, displayCode: 'DL-T-1', buyerName: 'บริษัท ก', requestedDate: null, invoiceFileUnconfirmed: true, facts: facts(), money: money() },
      { roundId: 2, ticketId: 12, roundNo: 1, displayCode: 'DL-T-2', buyerName: 'บริษัท ข', requestedDate: addDaysIso(today, -9),
        facts: facts({ shipDate: addDaysIso(today, -3), quotationNumber: 'QT-T-2', irNumber: 'IR-T-2', irCount: 3, itemName: 'กระเบื้อง', itemQty: 120, itemCount: 3, note: 'ส่งเช้า', taxId: '0000000000000', branch: 'สำนักงานใหญ่', voidedBefore: true }),
        money: money({ state: 'SLIP_PENDING', slipId: 5, amount: 32500, depositAmount: 15000, depositNumber: 'AI-T-2' }) },
    ] });
    renderPage({ role: 'sales', canIssueTaxInvoice: true });
    const [first, last] = await screen.findAllByTestId('invoice-row');
    for (const text of ['เลยวันส่ง', 'ยกเลิกแล้ว รอออกใหม่', 'เลขผู้เสียภาษี: 0000000000000 • สำนักงานใหญ่', 'QT-T-2 | DL-T-2 (IR-T-2 +2)', '• กระเบื้อง (120 แผ่น)', '+2 รายการ', 'หมายเหตุ: ส่งเช้า', 'สลิปรอยืนยัน', '32,500.00 บาท', 'หักมัดจำ AI-T-2: 15,000.00', 'ลูกค้าต้องการ', 'สมชาย ก.']) {
      expect(first.textContent).toContain(text);
    }
    expect(screen.getByRole('link', { name: '(กดดูสลิปได้)' }).getAttribute('href')).toBe('/slip/5');
    expect(last.textContent).toContain('แนบไฟล์แล้ว ยังไม่ยืนยัน');
    expect(last.textContent).toContain('—'); // no reliable price: no made up amount
    expect(screen.getAllByRole('link', { name: /^ออกใบกำกับ/ })[0].getAttribute('href')).toBe('/tickets/12?view=issue');
    expect(screen.getByTestId('invoice-card-waiting').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('invoice-card-issued').textContent).toContain('60');
  });

  it('search and rep go to the server with the counts; the cancelled card shows the number beside the reason', async () => {
    awaitingInvoice.mockResolvedValue({ items: [] });
    cancelled.mockResolvedValue({ ...none, total: 60, items: [
      { voidId: 4, roundId: 1, ticketId: 11, roundNo: 1, displayCode: 'DL-T-1', buyerName: 'บริษัท ก', invoiceNumber: 'IV-T-1', invoiceTotal: 100, paymentState: 'AFTER_DELIVERY', reason: 'ชื่อผิด', voidedByName: 'ผู้ออก ก.', voidedAt: '2026-12-20T03:00:00Z', facts: facts() },
      { voidId: 3, roundId: null, ticketId: 12, roundNo: null, displayCode: 'DL-T-2', buyerName: 'บริษัท ข', invoiceNumber: 'IV-T-0', invoiceTotal: null, paymentState: null, reason: '', voidedByName: null, voidedAt: '2026-12-01T03:00:00Z', facts: facts() },
    ] });
    renderPage({ role: 'account' });
    expect((await screen.findByTestId('invoices-empty')).textContent).toContain('ไม่มีรายการในหมวดนี้');
    fireEvent.click(screen.getByTestId('invoice-card-cancelled'));
    const [row, old] = await screen.findAllByTestId('invoice-row');
    for (const text of ['IV-T-1', 'ชื่อผิด', 'ผู้ออก ก. • 20 ธ.ค. 2569', 'รอรับเงินหลังส่งมอบ', '100.00 บาท']) expect(row.textContent).toContain(text);
    expect(old.textContent).toContain('ไม่มีเหตุผลเดิม');
    fireEvent.click(screen.getByRole('button', { name: 'ถัดไป' }));
    await waitFor(() => expect(cancelled).toHaveBeenLastCalledWith({ page: 1 }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' IV-T ' } });
    await waitFor(() => expect(cancelled).toHaveBeenLastCalledWith({ q: 'IV-T', page: 0 }));
    fireEvent.change(await screen.findByRole('combobox'), { target: { value: '7' } });
    await waitFor(() => expect(cancelled).toHaveBeenLastCalledWith({ q: 'IV-T', repId: '7', page: 0 }));
    expect(invoiceCounts).toHaveBeenLastCalledWith({ q: 'IV-T', repId: '7' });
  });

  it('account and the warehouse only open the งาน, each on its own page', async () => {
    const item = { roundId: 3, ticketId: 13, roundNo: 1, displayCode: 'DL-T-3', buyerName: 'บริษัท ค', facts: facts(), money: money() };
    awaitingInvoice.mockResolvedValue({ items: [item] });
    issued.mockResolvedValue({ ...none, total: 1, items: [{ ...item, invoiceNumber: 'IV-T-3', invoiceTotal: 100, attachmentId: null, hasPaymentProof: false, canVoid: false }] });
    for (const [role, href] of [['account', '/finance/deals/13'], ['warehouse', '/tickets/13']]) {
      renderPage({ role });
      expect((await screen.findByRole('link', { name: /^เปิดงาน/ })).getAttribute('href')).toBe(href);
      fireEvent.click(screen.getByTestId('invoice-card-issued'));
      await screen.findByText('IV-T-3');
      expect(screen.queryByRole('button', { name: /แนบ|การดำเนินการ/ })).toBeNull();
      cleanup();
    }
  });

  it('issued: an invoice with no file takes the matching PDF, and one of another invoice cannot be attached', async () => {
    awaitingInvoice.mockResolvedValue({ items: [] });
    issued.mockResolvedValue({ ...none, total: 1, items: [{ facts: facts(), money: money({ state: 'PAID', amount: 100 }), roundId: 9, ticketId: 19, roundNo: 1, displayCode: 'GLRD9', buyerName: 'ร้านตัวอย่าง', invoiceNumber: 'IV6900042', invoiceDate: '2026-12-04', attachmentId: null, invoiceTotal: 100, canVoid: false, hasPaymentProof: false, invoiceIssuance: 2 }] });
    const compare = { dateMismatch: false, totalMismatch: false, buyerName: null, buyerMismatch: null };
    checkInvoiceFile
      .mockResolvedValueOnce({ ...compare, read: { invoiceNumber: 'IV6900043', invoiceDate: null, total: null }, numberMismatch: true })
      .mockResolvedValue({ ...compare, read: { invoiceNumber: 'IV6900042', invoiceDate: '2026-12-04', total: 100 }, numberMismatch: false });
    attachInvoiceFile.mockResolvedValue({ round: {} });
    renderPage({ role: 'sales', canIssueTaxInvoice: true });
    fireEvent.click(screen.getByTestId('invoice-card-issued'));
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

  it('issued: a mistyped total is corrected from the row menu, 0 included, with a reason', async () => {
    awaitingInvoice.mockResolvedValue({ items: [] });
    issued.mockResolvedValue({ ...none, total: 1, items: [{ facts: facts(), money: money({ state: 'PAID', amount: 100 }), roundId: 9, ticketId: 19, roundNo: 1, displayCode: 'GLRD9', buyerName: 'ร้านตัวอย่าง', invoiceNumber: 'IV6900042', invoiceDate: '2026-12-04', attachmentId: null, invoiceTotal: 100, canVoid: false, canEditTotal: true, slipPending: true, expected: { amount: 0, goodsValue: 500, depositShare: 500 }, hasPaymentProof: true, invoiceIssuance: 0 }] });
    renderPage({ role: 'sales', canIssueTaxInvoice: true });
    fireEvent.click(await screen.findByTestId('invoice-card-issued'));
    fireEvent.click(await screen.findByRole('button', { name: /การดำเนินการเพิ่มเติม IV6900042/ }));
    fireEvent.click(await screen.findByTestId('issued-edit-total'));
    expect(screen.getByTestId('edit-total-go').disabled).toBe(true);
    fireEvent.change(screen.getByTestId('edit-total-input'), { target: { value: '0' } });
    expect(screen.getByTestId('edit-total-slip').textContent).toContain('ถอนออก');
    fireEvent.change(screen.getByTestId('edit-total-reason'), { target: { value: ' พิมพ์ผิด ' } });
    fireEvent.click(screen.getByTestId('edit-total-go'));
    await waitFor(() => expect(editInvoiceTotal).toHaveBeenCalledWith(9, { total: 0, reason: 'พิมพ์ผิด' }));

    // Account without the grant: the correction is its only action on the row.
    cleanup();
    renderPage({ role: 'account' });
    fireEvent.click(await screen.findByTestId('invoice-card-issued'));
    fireEvent.click(await screen.findByRole('button', { name: /การดำเนินการเพิ่มเติม IV6900042/ }));
    expect((await screen.findAllByRole('menuitem')).map((m) => m.textContent)).toEqual(['แก้ยอดใบกำกับ']);
  });
});
