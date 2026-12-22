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
        recordPayment: vi.fn(), editDepositAmount: vi.fn(), confirmCloseReady: vi.fn(), revokeCloseConfirmation: vi.fn(), updateStage: vi.fn(),
      },
      commissions: { createFromDeal: vi.fn() },
      paymentSlips: {
        // One waiting slip: account confirms money only from it (spec 0006).
        list: vi.fn(async () => ({ slips: [{ id: 7, ticketId: 501, amount: 42800, transferDate: '2026-11-01', status: 'PENDING', submittedById: 9, submittedByName: 'ฝ่ายขาย ทดสอบ' }] })),
        missing: vi.fn(async () => ({ receipts: [] })),
        openDeals: vi.fn(async () => ({ deals: [] })),
        fileUrl: (id) => `/api/payment-slips/${id}/file`,
      },
      receiptImports: { latest: vi.fn() },
    },
  };
});

// The dialogs stay shut until a waiting slip is picked.
async function pickSlip(dialog) {
  fireEvent.click(await within(dialog).findByRole('radio'));
}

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
    const first = await screen.findByRole('dialog');
    expect(within(first).getByRole('button', { name: 'ยืนยันรับมัดจำ' }).disabled).toBe(true);
    await pickSlip(first);
    fireEvent.click(within(first).getByRole('button', { name: 'ยืนยันรับมัดจำ' }));
    await waitFor(() => expect(api.finance.confirmDepositPaid).toHaveBeenCalledTimes(1));
    // the notice total the page loaded always travels, so a notice changed since is refused server-side
    expect(api.finance.confirmDepositPaid).toHaveBeenLastCalledWith(501, {}, { slipId: 7, amount: 42800 });

    const warn = await screen.findByRole('dialog', { name: 'อาจซ้ำกับรายการที่อัปโหลดแล้ว' });
    expect(within(warn).getByText(/อาจซ้ำกับ RE-6911-0188 ที่อัปโหลดแล้ว/)).toBeTruthy();
    fireEvent.click(within(warn).getByRole('button', { name: 'เป็นคนละรายการ บันทึกต่อ' }));

    await waitFor(() => expect(api.finance.confirmDepositPaid).toHaveBeenCalledTimes(2));
    expect(api.finance.confirmDepositPaid).toHaveBeenLastCalledWith(501, { confirmPossibleDuplicate: true }, { slipId: 7, amount: 42800 });
  });
});

// Ploy 12-01: the amount field starts at the notice total, takes any amount above 0, and the amount is sent as
// { amount } on the first try and on the duplicate retry.
describe('FinanceDealPage — ยืนยันรับมัดจำ with the amount actually received', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.finance.getDeal.mockResolvedValue({ deal: makeFinanceDeal({ availableActions: [action('DEPOSIT_PAID', 'รับมัดจำ')] }) });
  });

  it('prefills the notice total, blocks only an empty or zero amount, sends any other amount', async () => {
    api.finance.confirmDepositPaid
      .mockRejectedValueOnce(new ApiError('อาจซ้ำ', 409, { code: 'POSSIBLE_DUPLICATE', expressDocNo: 'RE-1' }))
      .mockResolvedValueOnce({ deal: makeFinanceDeal({ availableActions: [] }) });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'ยืนยันรับมัดจำ' }));
    const dialog = within(await screen.findByRole('dialog'));
    await pickSlip(await screen.findByRole('dialog'));
    const field = dialog.getByLabelText('ยอดที่รับจริง (บาท) รวม VAT แล้ว');
    expect(field.value).toBe('42800.00');
    const confirmBtn = dialog.getByRole('button', { name: 'ยืนยันรับมัดจำ' });
    fireEvent.change(field, { target: { value: '0' } });
    expect(confirmBtn.disabled).toBe(true);
    fireEvent.change(field, { target: { value: '42799.99' } });
    expect(confirmBtn.disabled).toBe(false);
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(api.finance.confirmDepositPaid).toHaveBeenCalledTimes(1));
    expect(api.finance.confirmDepositPaid).toHaveBeenLastCalledWith(501, {}, { slipId: 7, amount: 42799.99 });
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'อาจซ้ำกับรายการที่อัปโหลดแล้ว' }))
      .getByRole('button', { name: 'เป็นคนละรายการ บันทึกต่อ' }));
    await waitFor(() => expect(api.finance.confirmDepositPaid).toHaveBeenCalledTimes(2));
    expect(api.finance.confirmDepositPaid).toHaveBeenLastCalledWith(501, { confirmPossibleDuplicate: true }, { slipId: 7, amount: 42799.99 });
  });

  it('a notice for the whole price says full payment, not deposit', async () => {
    const base = makeFinanceDeal();
    api.finance.getDeal.mockResolvedValue({ deal: makeFinanceDeal({
      availableActions: [action('DEPOSIT_PAID', 'รับมัดจำ')], money: { ...base.money, amountPayable: 42800 },
    }) });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'ยืนยันรับเงินเต็มจำนวน' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'ยืนยันรับเงินเต็มจำนวน' }));
    expect(dialog.getByRole('button', { name: 'ยืนยันรับเงินเต็มจำนวน' })).toBeTruthy();
  });

  it('ปรับยอดรับเงิน prefills the confirmed amount and sends the corrected one', async () => {
    const base = makeFinanceDeal();
    api.finance.getDeal.mockResolvedValue({ deal: makeFinanceDeal({
      availableActions: [action('EDIT_DEPOSIT_AMOUNT', 'ปรับยอดรับเงิน')],
      money: { ...base.money, payments: [{ ...base.money.payments[0], amount: 42000, source: 'MANUAL', note: 'ยืนยันรับมัดจำ (รับจริง 42,000.00 จากยอดแจ้ง 42,800.00 บาท)' }] },
    }) });
    api.finance.editDepositAmount.mockResolvedValueOnce({ deal: makeFinanceDeal({ availableActions: [] }) });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'ปรับยอดรับเงิน' }));
    const dialog = within(await screen.findByRole('dialog'));
    const field = dialog.getByLabelText('ยอดมัดจำที่รับจริง (บาท) รวม VAT แล้ว');
    expect(field.value).toBe('42000.00');
    fireEvent.change(field, { target: { value: '42800' } });
    fireEvent.click(dialog.getByRole('button', { name: 'บันทึกยอดใหม่' }));
    await waitFor(() => expect(api.finance.editDepositAmount).toHaveBeenCalledWith(501, { amount: 42800 }));
  });

  it('ปรับยอดรับเงิน on a fully paid job: a lower amount splits, and only with a reason', async () => {
    const base = makeFinanceDeal();
    api.finance.getDeal.mockResolvedValue({ deal: makeFinanceDeal({
      availableActions: [action('EDIT_DEPOSIT_AMOUNT', 'ปรับยอดรับเงิน')],
      issuedInvoices: [{ deliveryRequestId: 3, number: 'IV-TEST-1', total: 2140.01 }],
      money: { ...base.money, paymentStatus: 'FULLY_PAID', amountPayable: 53500, amountPaid: 53500,
        payments: [{ ...base.money.payments[0], amount: 53500, source: 'MANUAL', note: 'ยืนยันรับมัดจำ', depositNoticeId: null }] },
    }) });
    api.finance.editDepositAmount.mockResolvedValueOnce({ deal: makeFinanceDeal({ availableActions: [] }) });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'ปรับยอดรับเงิน' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('ยอดมัดจำที่รับจริง (บาท) รวม VAT แล้ว'), { target: { value: '51360' } });
    expect(dialog.getByText('แบ่งเป็นมัดจำและค่าสินค้า')).toBeTruthy();
    const save = dialog.getByRole('button', { name: 'บันทึกการแบ่งยอด' });
    expect(save.disabled).toBe(true);
    fireEvent.change(dialog.getByLabelText(/ค่าสินค้าตามใบกำกับ/), { target: { value: '3' } });
    fireEvent.change(dialog.getByLabelText(/^เหตุผล/), { target: { value: ' โอนครั้งเดียว ' } });
    fireEvent.click(save);
    await waitFor(() => expect(api.finance.editDepositAmount).toHaveBeenCalledWith(501,
      { amount: 51360, splitRemainder: true, invoiceDeliveryRequestId: 3, reason: 'โอนครั้งเดียว' }));
  });

  it('ปรับยอดรับเงิน on a split job: raising back to the whole transfer undoes the split', async () => {
    const base = makeFinanceDeal();
    const deposit = { ...base.money.payments[0], amount: 51360, source: 'MANUAL', note: 'ยืนยันรับมัดจำ' };
    api.finance.getDeal.mockResolvedValue({ deal: makeFinanceDeal({
      availableActions: [action('EDIT_DEPOSIT_AMOUNT', 'ปรับยอดรับเงิน')],
      money: { ...base.money, paymentStatus: 'FULLY_PAID', amountPayable: 53500, amountPaid: 53500,
        payments: [deposit, { ...deposit, id: deposit.id + 1, kind: 'BALANCE', amount: 2140, splitFromReceiptId: deposit.id }] },
    }) });
    api.finance.editDepositAmount.mockResolvedValueOnce({ deal: makeFinanceDeal({ availableActions: [] }) });
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'ปรับยอดรับเงิน' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('ยอดมัดจำที่รับจริง (บาท) รวม VAT แล้ว'), { target: { value: '53500' } });
    expect(dialog.getByText(/จะรวมกลับเป็นมัดจำ/)).toBeTruthy();
    fireEvent.change(dialog.getByLabelText(/^เหตุผล/), { target: { value: 'คืน' } });
    fireEvent.click(dialog.getByRole('button', { name: 'ยกเลิกการแบ่งยอด' }));
    await waitFor(() => expect(api.finance.editDepositAmount).toHaveBeenCalledWith(501,
      { amount: 53500, splitRemainder: true, invoiceDeliveryRequestId: null, reason: 'คืน' }));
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
    await pickSlip(dialog);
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
