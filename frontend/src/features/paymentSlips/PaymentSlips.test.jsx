import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SlipFields, SlipRow, amountMismatch, canEditSlipAmount, unreplacedReturns, unresolvedReturns } from './PaymentSlips.jsx';

globalThis.React = React;

const paymentSlips = vi.hoisted(() => ({
  fileUrl: (id) => `/api/payment-slips/${id}/file`, editAmount: vi.fn(), submit: vi.fn(async () => ({ slip: {} })),
  aiCustomers: vi.fn(async () => ({ choices: [{ customerId: 3, source: 'DEAL', name: 'บริษัท ตัวอย่าง จำกัด', taxId: null, branch: null, address: null }], returned: null, canSearch: false })),
}));

vi.mock('../../api/index.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, api: { paymentSlips } };
});

const wrap = (node) => render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);
const slip = (over = {}) => ({
  id: 5, ticketId: 1, ticketCode: 'PR-TEST-1', amount: 60000, transferDate: '2026-12-01', status: 'CONFIRMED',
  submittedById: 9, submittedByName: 'คุณตัวอย่าง', submittedAmount: 100000, receiptAmount: 50000, edits: [], ...over,
});

afterEach(cleanup);

describe('slip type and AI name (spec 0038)', () => {
  const attach = () => fireEvent.click(screen.getByRole('button', { name: 'แนบสลิป' }));

  it('sends nothing without a type, and for a deposit nothing without a customer and an address', async () => {
    wrap(<SlipFields ticketId={1} amountDue={100} />);
    attach();
    expect(screen.getByRole('alert').textContent).toBe('เลือกประเภทการรับเงินก่อน');
    fireEvent.click(screen.getByRole('button', { name: 'AI เงินมัดจำ' }));
    attach();
    expect(screen.getByRole('alert').textContent).toBe('เลือกลูกค้าที่จะออก AI');
    fireEvent.click(await screen.findByRole('button', { name: /บริษัท ตัวอย่าง จำกัด/ }));
    attach();
    expect(screen.getByRole('alert').textContent).toBe('พิมพ์ที่อยู่สำหรับออก AI');
    fireEvent.change(screen.getByLabelText('ที่อยู่สำหรับออก AI'), { target: { value: '9 ถนนตัวอย่าง' } });
    // switching to IV and back keeps what was filled in
    fireEvent.click(screen.getByRole('button', { name: 'IV ค่าสินค้า' }));
    fireEvent.click(screen.getByRole('button', { name: 'AI เงินมัดจำ' }));
    expect(screen.getByLabelText('ที่อยู่สำหรับออก AI').value).toBe('9 ถนนตัวอย่าง');
    attach();
    expect(screen.getByRole('alert').textContent).toBe('เลือกรูปหรือไฟล์สลิปก่อน');
    expect(paymentSlips.submit).not.toHaveBeenCalled();
  });

  it('is IV without being asked from a tax invoice, and shows an AI slip its name and address', () => {
    wrap(<SlipFields ticketId={1} amountDue={100} invoiceNumber="IV-TEST-1" />);
    expect(screen.getByRole('button', { name: 'IV ค่าสินค้า' }).getAttribute('aria-pressed')).toBe('true');
    cleanup();
    const ai = { customerId: 3, source: 'DEAL', name: 'บริษัท ตัวอย่าง จำกัด', taxId: '0000000000000', branch: 'สำนักงานใหญ่', address: '9 ถนนตัวอย่าง', addressAttachmentId: null };
    wrap(<ul><SlipRow slip={slip({ moneyKind: 'DEPOSIT', ai })} user={{ id: 2, role: 'account' }} /><SlipRow slip={slip({ id: 6 })} user={{ id: 3, role: 'sales' }} /></ul>);
    expect(screen.getByTestId('slip-ai').textContent).toContain('9 ถนนตัวอย่าง');
    expect(screen.getByText('ไม่ระบุประเภท')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'แก้ประเภท / ชื่อที่ออก AI' })).toHaveLength(1);
  });
});

describe('slip amount guard', () => {
  it('warns, never blocks, when the typed amount is a baht or more from what is due', () => {
    expect(amountMismatch('100000', 50000)).toBe(true);
    expect(amountMismatch('50000.50', 50000)).toBe(false);
    expect(amountMismatch('', 50000)).toBe(false);
    wrap(<SlipFields ticketId={1} amountDue={50000} />);
    expect(screen.queryByTestId('slip-amount-hint')).toBeNull();
    fireEvent.change(screen.getByLabelText('ยอดในสลิป (บาท)'), { target: { value: '100000' } });
    expect(screen.getByTestId('slip-amount-hint').textContent).toContain('ตรวจตัวเลขในสลิปอีกครั้ง');
  });

  it('shows what sales typed, the mismatch with the receipt and the history on a confirmed slip', () => {
    const edits = [{ editedById: 9, editedByName: 'คุณตัวอย่าง', editedAt: '2026-12-02T03:00:00Z', oldAmount: 50000, newAmount: 60000, source: 'SENDER' }];
    wrap(<ul><SlipRow slip={slip({ edits })} user={{ id: 9, role: 'sales' }} /></ul>);
    expect(screen.getByText(/ยอดที่เซลแจ้ง/)).toBeTruthy();
    expect(screen.getByTestId('slip-receipt-mismatch').textContent).toContain('ยอดที่รับจริง');
    expect(screen.getByTestId('slip-edit-history')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'แก้ยอดในสลิป' })).toBeTruthy();
  });

  it('drops a returned slip from the waiting list once its job is closed', () => {
    const back = (id, dealOpen) => slip({ id, ticketId: id, status: 'RETURNED', dealOpen });
    expect(unresolvedReturns([back(1, true), back(2, false)]).map((s) => s.id)).toEqual([1]);
    expect(unreplacedReturns([back(1, true), back(2, false)])).toHaveLength(2);
  });

  it('lets the sender edit while it waits and after, and a money recorder only once confirmed', () => {
    const sender = { id: 9, role: 'sales' };
    const account = { id: 2, role: 'account' };
    const other = { id: 3, role: 'sales' };
    expect(canEditSlipAmount(slip({ status: 'PENDING' }), sender)).toBe(true);
    expect(canEditSlipAmount(slip({ status: 'WITHDRAWN' }), sender)).toBe(false);
    expect(canEditSlipAmount(slip({ status: 'PENDING' }), account)).toBe(false);
    expect(canEditSlipAmount(slip(), account)).toBe(true);
    expect(canEditSlipAmount(slip(), other)).toBe(false);
  });
});
