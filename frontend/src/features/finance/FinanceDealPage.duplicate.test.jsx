import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FinanceDealPage } from './FinanceDealPage.jsx';
import { makeFinanceDeal } from '../../test/fixtures/financeDeal.js';
import { api } from '../../api/index.js';
import { ApiError } from '../../api/client.js';

globalThis.React = React;

vi.mock('../../api/index.js', async (importOriginal) => {
  const actual = await importOriginal();
  const { DEAL_STAGE_CATALOG } = await import('../../data/dealStageCatalog.js');
  return {
    ...actual,
    api: {
      meta: { dealStages: vi.fn().mockResolvedValue(DEAL_STAGE_CATALOG) },
      finance: {
        getDeal: vi.fn(), addComment: vi.fn(), confirmDepositPaid: vi.fn(), confirmFinalPayment: vi.fn(),
        recordPayment: vi.fn(), confirmCloseReady: vi.fn(), revokeCloseConfirmation: vi.fn(), updateStage: vi.fn(),
      },
      commissions: { createFromDeal: vi.fn() },
      receiptImports: { latest: vi.fn() },
    },
  };
});

const action = (name, label) => ({ action: name, label, targetStage: null, requiredFields: [] });

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/finance/deals/501']}>
        <Routes>
          <Route path="/finance/deals/:id" element={<FinanceDealPage user={{ role: 'account', name: 'บัญชี' }} showToast={vi.fn()} />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

// Review H1, reverse order: the server refuses a hand-typed receipt that may be one already uploaded from Express
// (409 POSSIBLE_DUPLICATE); the page says which document and only re-sends with confirmPossibleDuplicate on a yes.
describe('FinanceDealPage — a manual receipt that may duplicate an Express one', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.finance.getDeal.mockResolvedValue({ deal: makeFinanceDeal({ availableActions: [action('DEPOSIT_PAID', 'รับมัดจำ')] }) });
  });

  it('ยืนยันรับมัดจำ: names the uploaded document and re-sends only after a second yes', async () => {
    api.finance.confirmDepositPaid
      .mockRejectedValueOnce(new ApiError('อาจซ้ำกับ RE-6911-0188 ที่อัปโหลดแล้ว', 409,
        { code: 'POSSIBLE_DUPLICATE', expressDocNo: 'RE-6911-0188' }))
      .mockResolvedValueOnce({ deal: makeFinanceDeal({ availableActions: [] }) });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'ยืนยันรับมัดจำ' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'ยืนยันรับมัดจำ' }));
    await waitFor(() => expect(api.finance.confirmDepositPaid).toHaveBeenCalledTimes(1));
    // the notice total the page loaded always travels, so a notice changed since is refused server-side
    expect(api.finance.confirmDepositPaid).toHaveBeenLastCalledWith(501, {}, { amount: 42800 });

    const warn = await screen.findByRole('dialog', { name: 'อาจซ้ำกับรายการที่อัปโหลดแล้ว' });
    expect(within(warn).getByText(/อาจซ้ำกับ RE-6911-0188 ที่อัปโหลดแล้ว/)).toBeTruthy();
    fireEvent.click(within(warn).getByRole('button', { name: 'เป็นคนละรายการ บันทึกต่อ' }));

    await waitFor(() => expect(api.finance.confirmDepositPaid).toHaveBeenCalledTimes(2));
    expect(api.finance.confirmDepositPaid).toHaveBeenLastCalledWith(501, { confirmPossibleDuplicate: true }, { amount: 42800 });
  });
});

// LINE 30 Nov: a customer paid a satang under the notice. The amount field starts at the notice total (sent as before),
// refuses 1 baht or more off, and a satang-off amount is sent as { amount } on the first try and on the duplicate retry.
describe('FinanceDealPage — ยืนยันรับมัดจำ with the amount actually received', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.finance.getDeal.mockResolvedValue({ deal: makeFinanceDeal({ availableActions: [action('DEPOSIT_PAID', 'รับมัดจำ')] }) });
  });

  it('prefills the notice total, blocks a 1-baht gap, sends a satang-off amount', async () => {
    api.finance.confirmDepositPaid
      .mockRejectedValueOnce(new ApiError('อาจซ้ำ', 409, { code: 'POSSIBLE_DUPLICATE', expressDocNo: 'RE-1' }))
      .mockResolvedValueOnce({ deal: makeFinanceDeal({ availableActions: [] }) });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'ยืนยันรับมัดจำ' }));
    const dialog = within(await screen.findByRole('dialog'));
    const field = dialog.getByLabelText('ยอดที่รับจริง (บาท)');
    expect(field.value).toBe('42800.00');
    const confirmBtn = dialog.getByRole('button', { name: 'ยืนยันรับมัดจำ' });
    fireEvent.change(field, { target: { value: '42799' } });
    expect(confirmBtn.disabled).toBe(true);
    fireEvent.change(field, { target: { value: '42799.99' } });
    expect(confirmBtn.disabled).toBe(false);
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(api.finance.confirmDepositPaid).toHaveBeenCalledTimes(1));
    expect(api.finance.confirmDepositPaid).toHaveBeenLastCalledWith(501, {}, { amount: 42799.99 });
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'อาจซ้ำกับรายการที่อัปโหลดแล้ว' }))
      .getByRole('button', { name: 'เป็นคนละรายการ บันทึกต่อ' }));
    await waitFor(() => expect(api.finance.confirmDepositPaid).toHaveBeenCalledTimes(2));
    expect(api.finance.confirmDepositPaid).toHaveBeenLastCalledWith(501, { confirmPossibleDuplicate: true }, { amount: 42799.99 });
  });
});

// Slice 5 prefills the บันทึกรับชำระ modal; sales-cash's 409 retry must survive that: the hand-typed receipt is
// re-sent with the SAME body plus confirmPossibleDuplicate, and the Express-fallback header follows the upload flag.
describe('FinanceDealPage — บันทึกรับชำระ (prefilled modal) still honours the possible-duplicate retry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.receiptImports.latest.mockResolvedValue({ uploadEnabled: true, latest: null, openUnmatched: 0 });
    api.finance.getDeal.mockResolvedValue({ deal: makeFinanceDeal({ availableActions: [action('RECORD_PAYMENT', 'บันทึกรับชำระ')] }) });
  });

  async function openModal() {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'บันทึกรับชำระ' }));
    return screen.findByRole('dialog', { name: 'บันทึกรับชำระ' });
  }

  it('409 POSSIBLE_DUPLICATE -> บันทึกต่อ re-sends the typed body with confirmPossibleDuplicate', async () => {
    api.finance.recordPayment
      .mockRejectedValueOnce(new ApiError('อาจซ้ำ', 409, { code: 'POSSIBLE_DUPLICATE', expressDocNo: 'RE-6911-0188' }))
      .mockResolvedValueOnce({ deal: makeFinanceDeal({ availableActions: [] }) });
    const dialog = await openModal();
    fireEvent.change(within(dialog).getByLabelText('จำนวนเงิน'), { target: { value: '5000' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'บันทึกรับชำระ' }));
    await waitFor(() => expect(api.finance.recordPayment).toHaveBeenCalledTimes(1));
    const firstBody = api.finance.recordPayment.mock.calls[0][1];
    expect(firstBody.amount).toBe(5000);
    expect(firstBody.confirmPossibleDuplicate).toBeUndefined();

    const warn = await screen.findByRole('dialog', { name: 'อาจซ้ำกับรายการที่อัปโหลดแล้ว' });
    fireEvent.click(within(warn).getByRole('button', { name: 'เป็นคนละรายการ บันทึกต่อ' }));
    await waitFor(() => expect(api.finance.recordPayment).toHaveBeenCalledTimes(2));
    expect(api.finance.recordPayment).toHaveBeenLastCalledWith(501, { ...firstBody, confirmPossibleDuplicate: true });
  });
});
