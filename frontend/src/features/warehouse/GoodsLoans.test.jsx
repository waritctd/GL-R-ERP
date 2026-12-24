import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api/index.js';
import { bangkokTodayIso, addDaysIso } from '../../utils/format.js';
import { shortOnCancel } from '../fulfilment/GoodsReturnPage.jsx';
import { loanProblem } from './GoodsLoanForm.jsx';
import { dueState } from './GoodsLoans.jsx';
import { GoodsReturnForm, returnProblem } from './GoodsReturnForm.jsx';
import { customerDetails } from './paperParts.jsx';

globalThis.React = React;

vi.mock('../../api/index.js', async (importOriginal) => ({
  ...(await importOriginal()),
  api: { goodsLoans: { places: vi.fn(), get: vi.fn() }, goodsReturns: { issue: vi.fn() } },
}));

afterEach(cleanup);

const line = (over) => ({ stockModelId: 3, description: 'กระเบื้อง', qtyRequested: '10', qtyLent: '8', unitPrice: '', ...over });
const loanDraft = (over) => ({ borrower: { id: 1 }, holderKind: 'CUSTOMER', holderName: 'ลูกค้าตัวอย่าง', placeId: 1, loanedOn: '2026-12-24', dueOn: '2026-12-31', lines: [line()], ...over });

describe('ใบยืม and ใบรับคืน (spec 0032)', () => {
  it('stops a loan the server would refuse: no holder, more lent than asked, only some lines priced (AC-1, AC-17)', () => {
    expect(loanProblem(loanDraft())).toBeNull();
    expect(loanProblem(loanDraft({ holderKind: 'INTERNAL', holderName: '' }))).toBeNull();
    expect(loanProblem(loanDraft({ holderName: ' ' }))).toContain('ชื่อลูกค้า');
    expect(loanProblem(loanDraft({ lines: [line({ qtyLent: '11' })] }))).toContain('ต้องไม่เกินจำนวนขอยืม');
    expect(loanProblem(loanDraft({ lines: [line({ unitPrice: '100' }), line()] }))).toContain('ราคา/หน่วยให้ครบ');
  });

  it('stops a return of more than is out, and one where nothing came back (AC-6)', () => {
    const back = (over) => returnProblem({ source: 'LOAN', loan: { id: 1 }, placeId: 1, returnedOn: '2026-12-24', lines: [{ goodsLoanLineId: 5, stockModelId: 3, out: 8, good: '7', damaged: '1', reason: 'คืนของที่ยืม', ...over }] });
    expect(back()).toBeNull();
    expect(back({ good: '8' })).toContain('ไม่เกินยอดที่ค้างอยู่ 8');
    expect(back({ good: '0', damaged: '0' })).toContain('อย่างน้อย 1 รายการ');
  });

  it('warns before a cancel takes a model below zero, adding up its lines (AC-13)', () => {
    const l = (lineNo, qtyGood) => ({ lineNo, stockModelId: 3, qtyGood, qtyAtPlace: 5 });
    expect(shortOnCancel({ lines: [l(1, 3), l(2, 2)] })).toEqual([]);
    expect(shortOnCancel({ lines: [l(1, 3), l(2, 3)] })).toMatchObject([{ stockModelId: 3, qtyGood: 6 }]);
  });

  it('prints the customer details typed over those of the งาน, and an emptied one stays empty', () => {
    const job = { customerCode: 'C-1', address: 'ที่อยู่ตัวอย่าง', contactName: null };
    expect(customerDetails({ address: '', contactName: 'ผู้ติดต่อตัวอย่าง' }, job)).toMatchObject({ customerCode: 'C-1', address: '', contactName: 'ผู้ติดต่อตัวอย่าง' });
    expect(customerDetails({}, null)).toEqual({ customerCode: '', contactName: '', address: '', qtNumber: '', reference: '' });
  });

  it('says how long is left, and is late only from the day after the due date (AC-3)', () => {
    const today = bangkokTodayIso();
    expect(dueState({ state: 'OUT', daysLate: 0, dueOn: addDaysIso(today, 7) })[0]).toBe('อีก 7 วัน');
    expect(dueState({ state: 'OUT', daysLate: 0, dueOn: today })[0]).toBe('ครบวันนี้');
    expect(dueState({ state: 'OVERDUE', daysLate: 1, dueOn: addDaysIso(today, -1) })[0]).toBe('เกิน 1 วัน');
  });

  it('a return from a loan starts with everything back; a broken piece comes off the good ones and is sent once (AC-5, AC-6, AC-14)', async () => {
    api.goodsLoans.places.mockResolvedValue({ places: [{ id: 1, name: 'โกดังตัวอย่าง' }] });
    api.goodsLoans.get.mockResolvedValue({ goodsLoan: { id: 9, docNumber: 'GB-2612-0009', state: 'OUT', borrowerName: 'ผู้ยืมตัวอย่าง', holderName: 'ลูกค้าตัวอย่าง', holderKind: 'CUSTOMER',
      stockPlaceId: 1, placeName: 'โกดังตัวอย่าง', dueOn: '2026-12-31', daysLate: 0, qtyLent: 8, qtyOut: 8, lines: [{ id: 5, stockModelId: 3, itemCode: 'TL-1', description: 'กระเบื้อง', qtyLent: 8, qtyOut: 8 }] } });
    api.goodsReturns.issue.mockResolvedValue({ id: 1, warnings: [] });
    const onIssued = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><GoodsReturnForm loanId={9} onClose={() => {}} onIssued={onIssued} /></QueryClientProvider>);
    expect((await screen.findByTestId('return-good-0')).value).toBe('8');
    fireEvent.change(screen.getByTestId('return-damaged-0'), { target: { value: '1' } });
    expect(screen.getByTestId('return-good-0').value).toBe('7');
    // A phone that reconnects reads the loan again: what was typed stays.
    await act(() => client.refetchQueries({ queryKey: ['goods-loans', 'one', 9] }));
    expect(api.goodsLoans.get).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('return-good-0').value).toBe('7');
    fireEvent.click(screen.getByTestId('return-issue'));
    await waitFor(() => expect(onIssued).toHaveBeenCalled());
    expect(api.goodsReturns.issue).toHaveBeenCalledTimes(1);
    const sent = api.goodsReturns.issue.mock.calls[0][0];
    expect(sent).toMatchObject({ source: 'LOAN', loanId: 9, stockPlaceId: 1, lines: [{ goodsLoanLineId: 5, qtyGood: 7, qtyDamaged: 1 }] });
    expect(sent.clientKey).toBeTruthy();
  });
});
