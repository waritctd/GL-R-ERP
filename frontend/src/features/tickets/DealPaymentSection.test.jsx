import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DealPaymentSection } from './DealPaymentSection.jsx';
import { api } from '../../api/index.js';
import { formatThaiDate } from '../../utils/format.js';
import {
  chainDepositBlockedReason, chainDepositState, chainRemainingBlockedReason, chainRemainingState,
} from '../../api/mockDocumentChainRules.js';

globalThis.React = React;

vi.mock('../../utils/download.js', () => ({ downloadBlob: vi.fn() }));
vi.mock('../../api/index.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    api: {
      depositNotices: {
        listByTicket: vi.fn(), issue: vi.fn(), preview: vi.fn(), downloadPdf: vi.fn(), downloadXlsx: vi.fn(),
      },
      storedRemainingInvoices: { listForTicket: vi.fn(), download: vi.fn() },
      tickets: { remainingInvoiceOptions: vi.fn() },
      documentChain: { get: vi.fn() },
      dealQuotations: { listForTicket: vi.fn() },
      deliveryRequests: { list: vi.fn() },
      paymentSlips: { list: vi.fn(), fileUrl: vi.fn(() => '/slip') },
      attachments: { fileUrl: (id) => `/api/attachments/${id}/file` },
    },
  };
});

// Document chain (2026-11-17): the step STATES now come from the server's summary (GET /tickets/{id}/document-chain).
// Each fixture's summary is the one the server would compute from the same deal facts — built here through the
// mock's mirror of DocumentChainRules, which documentChainCases.test.js pins to the Java rules' state table.
function chainFor({ summary, depositNotices = [], remainingInvoices = [], user }) {
  const f = {
    status: summary.status, lifecycle: summary.lifecycle ?? 'ACTIVE', depositPolicy: summary.depositPolicy ?? 'REQUIRED',
    paymentStatus: summary.paymentStatus ?? null, fulfillmentStatus: summary.fulfillmentStatus ?? null,
    noticeDraft: depositNotices.some((d) => d.status === 'DRAFT'), noticeIssued: depositNotices.some((d) => d.status === 'ISSUED'),
    invoiceDraft: remainingInvoices.some((r) => r.status === 'DRAFT'), invoiceIssued: remainingInvoices.some((r) => r.status === 'ISSUED'),
  };
  const mayWrite = user.role === 'sales' && Number(summary.createdById) === Number(user.id);
  const remainingState = chainRemainingState(f);
  const remainingReason = chainRemainingBlockedReason(f);
  return {
    ticketId: 19, dealStatus: f.status, lifecycle: f.lifecycle,
    order: { confirmed: f.paymentStatus != null, confirmable: false, confirmedFromQuotationId: null, confirmedAt: null },
    deposit: { policy: f.depositPolicy, state: chainDepositState(f), blockedReason: chainDepositBlockedReason(f) },
    remaining: { state: remainingState, blockedReason: remainingReason, canCreate: remainingState === 'TO_CREATE' && remainingReason == null },
    viewer: { mayConfirmOrder: false, mayWriteDepositNotice: mayWrite, mayWriteRemainingInvoice: mayWrite },
  };
}

const owner = { id: 1, role: 'sales' };
const otherSales = { id: 2, role: 'sales' };
const salesManager = { id: 3, role: 'sales_manager' };
const ceo = { id: 9, role: 'ceo' };
const ROLES = { owner, otherSales, salesManager, ceo };

const acceptedPr = { id: 501, status: 'QUOTATION_ACCEPTED', orderConfirmedAt: '2026-07-01T09:00:00Z', ticketCreatedById: 1 };
const draftNotice = { id: 31, status: 'DRAFT', docNumber: null, depositPercent: 0.3, depositAmount: 300, totalPayable: 321, updatedAt: 'u1', customerName: 'ลูกค้า' };
const issuedInvoice = { id: 900, status: 'ISSUED', docNumber: 'GLR6900014-1', docDate: '2026-11-05' };
const issuedNotice = { ...draftNotice, status: 'ISSUED', docNumber: 'GLRD6900012', docDate: '2026-10-31', version: 1 };

function summaryOf(overrides = {}) {
  return {
    createdById: 1, status: 'quotation_issued', depositPolicy: 'REQUIRED', paymentStatus: null, fulfillmentStatus: null,
    paymentStage: 'NOT_STARTED', amountPayable: 1000, amountPaid: 0, amountOutstanding: 1000, overdue: false,
    ...overrides,
  };
}

function renderSection({
  user = owner, summary = summaryOf(), depositNotices = [], remainingInvoices = [], pricingRequests = [],
  availableActions = [], depositFails = false, remainingFails = false, noneTaken, ...props
} = {}) {
  if (depositFails) api.depositNotices.listByTicket.mockRejectedValue(new Error('boom'));
  else api.depositNotices.listByTicket.mockResolvedValue({ depositNotices });
  if (remainingFails) api.storedRemainingInvoices.listForTicket.mockRejectedValue(new Error('boom'));
  else api.storedRemainingInvoices.listForTicket.mockResolvedValue({ remainingInvoices });
  const chain = chainFor({ summary, depositNotices, remainingInvoices, user });
  if (noneTaken !== undefined) chain.deposit.noneTaken = noneTaken;
  api.documentChain.get.mockResolvedValue({ documentChain: chain });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const showToast = vi.fn();
  const utils = render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <DealPaymentSection
          ticketId={19} user={user} summary={summary} events={[]} paymentReceipts={[]}
          pricingRequests={pricingRequests} availableActions={availableActions}
          showToast={showToast} {...props}
        />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return { ...utils, showToast };
}

const deposit = () => within(screen.getByTestId('payment-step-deposit'));
const remaining = () => within(screen.getByTestId('payment-step-remaining'));
const settled = async () => {
  await waitFor(() => expect(api.depositNotices.listByTicket).toHaveBeenCalled());
  await waitFor(() => expect(api.storedRemainingInvoices.listForTicket).toHaveBeenCalled());
  await screen.findByTestId('payment-step-deposit');
  await waitFor(() => expect(screen.queryByText('กำลังโหลด…')).toBeNull());
};

beforeEach(() => { vi.clearAllMocks(); api.paymentSlips.list.mockResolvedValue({ slips: [] }); });

describe('DealPaymentSection — the three figures and progress bar (board RV3)', () => {
  const figure = (label) => within(screen.getByTestId('money-kpis')).getByText(label).nextSibling;

  it('keeps the three figures and fills the bar with amountPaid / amountPayable', async () => {
    renderSection({ summary: summaryOf({ amountPayable: 1000, amountPaid: 400, amountOutstanding: 600 }) });
    await settled();
    expect(figure('มูลค่ารวม VAT').textContent).toBe('฿1,000.00');
    expect(figure('รับแล้ว · 40%').textContent).toBe('฿400.00');
    expect(figure('ค้างรับ').textContent).toBe('฿600.00');
    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBe('40');
    expect(bar.getAttribute('aria-label')).toBe('ชำระแล้ว 40%');
  });
});

describe('DealPaymentSection — step 1 ใบแจ้งยอดเงินรับมัดจำ, per state and role', () => {
  const STATES = {
    notyet: { props: {}, badge: 'ยังไม่ถึงขั้นตอน' },
    skipped: { props: { summary: summaryOf({ depositPolicy: 'NOT_REQUIRED' }) }, badge: 'ไม่เก็บมัดจำ' },
    create: {
      props: { summary: summaryOf({ paymentStatus: 'CUSTOMER_CONFIRMED' }), pricingRequests: [acceptedPr] }, badge: 'ยังไม่สร้าง',
    },
    draft: { props: { summary: summaryOf({ paymentStatus: 'CUSTOMER_CONFIRMED' }), depositNotices: [draftNotice] }, badge: 'ร่าง' },
    issued: { props: { summary: summaryOf({ paymentStatus: 'DEPOSIT_NOTICE_ISSUED' }), depositNotices: [issuedNotice] }, badge: 'รอชำระ' },
    paid: { props: { summary: summaryOf({ paymentStatus: 'DEPOSIT_PAID' }), depositNotices: [issuedNotice] }, badge: 'ชำระแล้ว' },
  };
  const BUTTONS = ['สร้างใบแจ้งยอดเงินรับมัดจำ', 'ตัวอย่าง', 'แก้ไขรายการ', 'ออกเอกสาร', 'PDF', 'Excel'];
  const EXPECTED = {
    notyet: { owner: [], otherSales: [], salesManager: [], ceo: [] },
    skipped: { owner: [], otherSales: [], salesManager: [], ceo: [] },
    create: {
      owner: ['สร้างใบแจ้งยอดเงินรับมัดจำ'], otherSales: [], salesManager: [], ceo: [],
    },
    draft: {
      owner: ['ตัวอย่าง', 'แก้ไขรายการ', 'ออกเอกสาร'], otherSales: ['ตัวอย่าง'], salesManager: ['ตัวอย่าง'], ceo: ['ตัวอย่าง'],
    },
    issued: {
      owner: ['PDF', 'Excel'], otherSales: ['PDF', 'Excel'], salesManager: ['PDF', 'Excel'], ceo: ['PDF', 'Excel'],
    },
    paid: {
      owner: ['PDF', 'Excel'], otherSales: ['PDF', 'Excel'], salesManager: ['PDF', 'Excel'], ceo: ['PDF', 'Excel'],
    },
  };
  const cases = Object.keys(STATES).flatMap((state) => Object.keys(ROLES).map((role) => [state, role]));

  it.each(cases)('%s as %s: right badge, right buttons', async (state, role) => {
    renderSection({ ...STATES[state].props, user: ROLES[role] });
    await settled();
    expect(deposit().getByText(STATES[state].badge)).toBeTruthy();
    const shown = BUTTONS.filter((name) => deposit().queryByRole('button', { name }) || deposit().queryByRole('link', { name }));
    expect(shown.sort()).toEqual([...EXPECTED[state][role]].sort());
  });

  // "Manage all sales documents" grant (Ploy 2026-11-18): the holder acts as the owner of every deal's documents, so the
  // draft's edit/issue controls show on a deal they neither own nor keyed. `canManageAllSalesDocuments` is the
  // AuthResponse hint carried onto the user (like canCreateQuotation); the backend re-reads the grant live.
  it.each([['sales', otherSales], ['sales_manager', salesManager]])(
    'draft: a canManageAllSalesDocuments holder (%s) gets ตัวอย่าง, แก้ไขรายการ and ออกเอกสาร on a deal they do not own',
    async (_role, base) => {
      renderSection({ ...STATES.draft.props, user: { ...base, canManageAllSalesDocuments: true } });
      await settled();
      const shown = BUTTONS.filter((name) => deposit().queryByRole('button', { name }) || deposit().queryByRole('link', { name }));
      expect(shown.sort()).toEqual(['ตัวอย่าง', 'แก้ไขรายการ', 'ออกเอกสาร'].sort());
    },
  );

  it('ready to create: a non-owner is told sales creates it', async () => {
    renderSection({ ...STATES.create.props, user: salesManager });
    await settled();
    expect(deposit().getByText(/รอฝ่ายขายสร้าง/)).toBeTruthy();
  });

  it('create goes through the page handler (the main-button path)', async () => {
    const onCreateDepositNotice = vi.fn();
    renderSection({ ...STATES.create.props, onCreateDepositNotice });
    await settled();
    fireEvent.click(deposit().getByRole('button', { name: 'สร้างใบแจ้งยอดเงินรับมัดจำ' }));
    expect(onCreateDepositNotice).toHaveBeenCalledTimes(1);
  });

  // Spec 0024 R4: a notice is optional, not locked, on a no-deposit or already-paid deal (the hint stays).
  it('no-deposit deal (NOT_REQUIRED) with the ISSUE_DEPOSIT_NOTICE action: one optional create button, through the page handler', async () => {
    const onCreateDepositNotice = vi.fn();
    renderSection({
      summary: summaryOf({ depositPolicy: 'NOT_REQUIRED', paymentStatus: 'CUSTOMER_CONFIRMED' }), pricingRequests: [acceptedPr],
      availableActions: [{ action: 'ISSUE_DEPOSIT_NOTICE' }], onCreateDepositNotice,
    });
    await settled();
    expect(deposit().getByText(/ข้ามขั้นตอนนี้/)).toBeTruthy();
    fireEvent.click(deposit().getByRole('button', { name: 'สร้างใบแจ้งยอดเงินรับมัดจำ' }));
    expect(onCreateDepositNotice).toHaveBeenCalledTimes(1);
  });

  it('no-deposit deal with a draft notice: the draft row (preview, edit, issue) shows, no paid claim, no second create', async () => {
    renderSection({
      summary: summaryOf({ depositPolicy: 'NOT_REQUIRED', paymentStatus: 'CUSTOMER_CONFIRMED' }), depositNotices: [draftNotice],
      availableActions: [{ action: 'ISSUE_DEPOSIT_NOTICE' }],
    });
    await settled();
    ['ตัวอย่าง', 'แก้ไขรายการ', 'ออกเอกสาร'].forEach((name) => {
      expect(deposit().queryByRole('button', { name }) || deposit().queryByRole('link', { name })).toBeTruthy();
    });
    expect(deposit().queryByRole('button', { name: 'สร้างใบแจ้งยอดเงินรับมัดจำ' })).toBeNull();
    expect(deposit().queryByText('ชำระแล้ว')).toBeNull();
  });

  it('draft: ออกเอกสาร asks first, shows the amounts, and only the dialog confirm issues it', async () => {
    api.depositNotices.issue.mockResolvedValue({ depositNotice: { docNumber: 'GLRD6900012' } });
    const { showToast } = renderSection({ ...STATES.draft.props });
    await settled();
    fireEvent.click(deposit().getByRole('button', { name: 'ออกเอกสาร' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'ยืนยันการออกเอกสาร' }));
    expect(dialog.getByText(/ยังแก้ไขได้โดยเลขที่คงเดิม/)).toBeTruthy();
    expect(api.depositNotices.issue).not.toHaveBeenCalled();

    fireEvent.click(dialog.getByRole('button', { name: 'ยกเลิก' }));
    expect(api.depositNotices.issue).not.toHaveBeenCalled();

    fireEvent.click(deposit().getByRole('button', { name: 'ออกเอกสาร' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'ออกเอกสาร' }));
    await waitFor(() => expect(api.depositNotices.issue).toHaveBeenCalledWith(31, { expectedUpdatedAt: 'u1' }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('success', 'ออกเอกสาร GLRD6900012 แล้ว'));
  });
});

describe('DealPaymentSection — a failed document list is an error with a retry, never a create button', () => {
  it('remaining-invoice list fails: inline error + retry in step 2, no สร้าง/จัดการ/PDF even when the deal is ready and the viewer may manage; retry refetches', async () => {
    renderSection({
      remainingFails: true, canManageRemainingInvoice: true, depositNotices: [issuedNotice],
      summary: summaryOf({ paymentStatus: 'DEPOSIT_PAID', fulfillmentStatus: 'GOODS_RECEIVED' }),
    });
    expect(await remaining().findByText('โหลดเอกสารไม่สำเร็จ')).toBeTruthy();
    expect(remaining().queryByRole('button', { name: /สร้างใบแจ้งหนี้ส่วนที่เหลือ|จัดการเอกสาร|PDF/ })).toBeNull();
    const before = api.storedRemainingInvoices.listForTicket.mock.calls.length;
    fireEvent.click(remaining().getByRole('button', { name: 'ลองใหม่' }));
    await waitFor(() => expect(api.storedRemainingInvoices.listForTicket.mock.calls.length).toBeGreaterThan(before));
  });
});

describe('DealPaymentSection — step 2 ใบแจ้งหนี้ส่วนที่เหลือ', () => {
  const afterDeposit = summaryOf({ paymentStatus: 'DEPOSIT_PAID', status: 'quotation_issued', fulfillmentStatus: 'GOODS_RECEIVED' });

  it('waits for the deposit while it is still outstanding, with no buttons even for the owner', async () => {
    renderSection({ canManageRemainingInvoice: true });
    await settled();
    expect(remaining().getByText('รอรับมัดจำก่อน')).toBeTruthy();
    expect(remaining().queryByRole('button')).toBeNull();
  });

  it('ready (none yet): the manager gets สร้างใบแจ้งหนี้ส่วนที่เหลือ, which opens the dialog through the page', async () => {
    const onManageRemainingInvoice = vi.fn();
    renderSection({ summary: afterDeposit, depositNotices: [issuedNotice], canManageRemainingInvoice: true, onManageRemainingInvoice });
    await settled();
    expect(remaining().getByText('ยังไม่ออก')).toBeTruthy();
    fireEvent.click(remaining().getByRole('button', { name: 'สร้างใบแจ้งหนี้ส่วนที่เหลือ' }));
    expect(onManageRemainingInvoice).toHaveBeenCalledTimes(1);
  });

  it('ready (none yet) for a viewer who cannot manage it (ceo here): no button, a waiting-for-sales hint', async () => {
    renderSection({ user: ceo, summary: afterDeposit, depositNotices: [issuedNotice], canManageRemainingInvoice: false });
    await settled();
    expect(remaining().queryByRole('button')).toBeNull();
    expect(remaining().getByText(/รอฝ่ายขาย/)).toBeTruthy();
  });

  it('ISSUED: รอชำระ with doc number; จัดการเอกสาร only for the manager', async () => {
    const first = renderSection({
      user: salesManager, summary: afterDeposit, remainingInvoices: [issuedInvoice], canManageRemainingInvoice: false,
    });
    await settled();
    expect(remaining().getByText('รอชำระ')).toBeTruthy();
    expect(remaining().getByText(/GLR6900014-1/)).toBeTruthy();
    expect(remaining().queryByRole('button', { name: 'จัดการเอกสาร' })).toBeNull();
    first.unmount();
    renderSection({ summary: afterDeposit, remainingInvoices: [issuedInvoice], canManageRemainingInvoice: true });
    await settled();
    expect(remaining().getByRole('button', { name: 'จัดการเอกสาร' })).toBeTruthy();
  });

  it('several partial notices: each listed with its paid state, then ค้างเรียกเก็บ and the next-notice button', async () => {
    api.tickets.remainingInvoiceOptions.mockResolvedValue({ options: { totalPayable: 1000, blockingReason: null } });
    const partial = (id, base, total, paid) => ({
      id, status: 'ISSUED', partial: true, baseNumber: base, docNumber: `${base}-1`, docDate: '2026-11-05', grandTotal: total,
      paidAmount: paid, outstanding: total - paid, items: [{}, {}],
    });
    const onManage = vi.fn();
    renderSection({
      summary: afterDeposit, canManageRemainingInvoice: true, onManageRemainingInvoice: onManage,
      remainingInvoices: [partial(1, 'GLR6900021', 300, 300), partial(2, 'GLR6900022', 400, 100)],
    });
    await settled();
    const rows = await screen.findAllByTestId('partial-notice');
    expect(within(rows[0]).getByText(/ครั้งที่ 1/)).toBeTruthy();
    expect(within(rows[0]).getByText('ชำระแล้ว')).toBeTruthy();
    expect(within(rows[1]).getByText(/ครั้งที่ 2/)).toBeTruthy();
    expect(within(rows[1]).getByText(/ชำระแล้ว ฿100.00/)).toBeTruthy();
    expect(within(rows[1]).getByText('ค้างชำระ ฿300.00')).toBeTruthy();
    const unbilled = await screen.findByTestId('partial-unbilled');
    expect(within(unbilled).getByText('ค้างเรียกเก็บ ฿300.00')).toBeTruthy();
    fireEvent.click(within(unbilled).getByRole('button', { name: 'ออกใบแจ้งหนี้บางส่วนถัดไป' }));
    expect(onManage).toHaveBeenCalled();
  });

  it('paid in full by the deposit (no remaining invoice): a done, neutral "not needed" state with no create button and no chip', async () => {
    renderSection({
      summary: summaryOf({
        paymentStatus: 'FULLY_PAID', paymentStage: 'FULLY_PAID', amountPaid: 1000, amountOutstanding: 0, fulfillmentStatus: 'GOODS_RECEIVED',
      }),
      depositNotices: [issuedNotice], canManageRemainingInvoice: true,
    });
    await settled();
    expect(remaining().getByText('ไม่ต้องออก — ชำระครบจากมัดจำ')).toBeTruthy();
    expect(remaining().queryByText('ยังไม่ออก')).toBeNull();
    expect(remaining().queryByRole('button')).toBeNull();
  });

  it('fully paid on a งาน that truly had no deposit: the "not needed" words drop the deposit', async () => {
    renderSection({
      summary: summaryOf({
        depositPolicy: 'NOT_REQUIRED', paymentStatus: 'FULLY_PAID', paymentStage: 'FULLY_PAID', amountPaid: 1000, amountOutstanding: 0,
        fulfillmentStatus: 'GOODS_RECEIVED',
      }),
      noneTaken: true,
    });
    await settled();
    expect(remaining().getByText('ไม่ต้องออก — ชำระครบแล้ว')).toBeTruthy();
  });

  it('a deal that skips the deposit is ready for its invoice straight away', async () => {
    renderSection({ summary: summaryOf({ depositPolicy: 'NOT_REQUIRED', paymentStatus: 'CUSTOMER_CONFIRMED', fulfillmentStatus: 'GOODS_RECEIVED' }), canManageRemainingInvoice: true });
    await settled();
    expect(remaining().queryByText('รอรับมัดจำก่อน')).toBeNull();
    expect(remaining().getByRole('button', { name: 'สร้างใบแจ้งหนี้ส่วนที่เหลือ' })).toBeTruthy();
  });
});

describe('DealPaymentSection — fix round 1: never a button the server refuses', () => {
  // Surviving mutation F17: the create button follows the server's canCreate, not merely the TO_CREATE state.
  it('import job: deposit received, goods not in yet: สร้างใบแจ้งหนี้ส่วนที่เหลือ is offered (12-02)', async () => {
    renderSection({
      summary: summaryOf({ paymentStatus: 'DEPOSIT_PAID', status: 'quotation_issued', fulfillmentStatus: null }),
      depositNotices: [issuedNotice], canManageRemainingInvoice: true,
    });
    await settled();
    expect(remaining().getByRole('button', { name: 'สร้างใบแจ้งหนี้ส่วนที่เหลือ' })).toBeTruthy();
  });
});

describe('DealPaymentSection — deposit receipt date', () => {
  it('shows the LATEST deposit receipt date, whatever order the receipts arrive in', async () => {
    renderSection({
      summary: summaryOf({ paymentStatus: 'DEPOSIT_PAID' }), depositNotices: [issuedNotice],
      paymentReceipts: [
        { receiptId: 1, kind: 'DEPOSIT', amount: 100, receivedAt: '2026-08-01T09:00:00.000Z' },
        { receiptId: 2, kind: 'DEPOSIT', amount: 200, receivedAt: '2026-09-15T09:00:00.000Z' },
        { receiptId: 3, kind: 'DEPOSIT', amount: 50, receivedAt: '2026-08-20T09:00:00.000Z' },
      ],
    });
    await settled();
    expect(deposit().getByText(new RegExp(`รับเงิน ${formatThaiDate('2026-09-15T09:00:00.000Z')}`))).toBeTruthy();
    expect(deposit().queryByText(new RegExp(`รับเงิน ${formatThaiDate('2026-08-01T09:00:00.000Z')}`))).toBeNull();
  });
});

// Drawing m-deposit-issue (2026-11-16): the issue confirm is rebuilt; what it SENDS must not change. Every figure in
// this fixture differs from every other, so reading one field where another belongs fails.
describe('DealPaymentSection — ใบแจ้งมัดจำ issue confirm (drawing m-deposit-issue)', () => {
  const notice = {
    ...draftNotice, depositPercent: 0.3, subtotal: 1240000.11, depositAmount: 372000.03, vatPercent: 0.07,
    vatAmount: 26040.02, totalPayable: 398040.05, customerName: 'บริษัท ลุมพินี เรสซิเดนซ์ จำกัด', reference: 'QT-2026-0201',
    updatedAt: 'stamp-7',
  };
  const props = { summary: summaryOf({ paymentStatus: 'CUSTOMER_CONFIRMED' }), depositNotices: [notice] };
  const openConfirm = async () => {
    fireEvent.click(deposit().getByRole('button', { name: 'ออกเอกสาร' }));
    return screen.findByRole('dialog', { name: 'ยืนยันการออกเอกสาร' });
  };

  // Payload identity — captured against the pre-rebuild dialog and kept green through it.
  it('confirm sends exactly one issue(id, { expectedUpdatedAt }) with the listed draft\'s stamp, nothing else', async () => {
    api.depositNotices.issue.mockResolvedValue({ depositNotice: { docNumber: 'GLRD6900099' } });
    renderSection(props);
    await settled();
    const dialog = await openConfirm();
    fireEvent.click(within(dialog).getByRole('button', { name: 'ออกเอกสาร' }));
    await waitFor(() => expect(api.depositNotices.issue).toHaveBeenCalledTimes(1));
    expect(api.depositNotices.issue.mock.calls).toEqual([[31, { expectedUpdatedAt: 'stamp-7' }]]);
    expect(api.depositNotices.preview).not.toHaveBeenCalled();
  });

  // The notice's lines may have been edited after it was drafted: the confirm says when its subtotal is not the
  // quotation's (the order's confirmed quotation, else the one named by the notice's reference). Never blocks.
  it('says when the notice subtotal differs from its quotation, and still lets ออกเอกสาร through', async () => {
    api.dealQuotations.listForTicket.mockResolvedValue({
      items: [{ id: 3, number: 'QT-2026-0201', subtotalAmount: 1300000 }, { id: 4, number: 'QT-2026-0300', subtotalAmount: 5 }],
      orderConfirmedQuotationId: 3,
    });
    renderSection(props);
    await settled();
    const dialog = await openConfirm();
    expect((await within(dialog).findByTestId('deposit-issue-differs')).textContent)
      .toBe('ใบเสนอราคา QT-2026-0201 มูลค่า 1,300,000.00 — ใบแจ้งนี้ 1,240,000.11');
    expect(within(dialog).getByRole('button', { name: 'ออกเอกสาร' }).disabled).toBe(false);
  });

  it('a confirmed tax invoice reads as a receipt with both figures, and a round still waiting for its invoice is announced', async () => {
    api.deliveryRequests.list.mockResolvedValueOnce({
      rounds: [
        { id: 7, roundNo: 2, status: 'FORWARDED', invoice: null },
        { id: 6, roundNo: 1, status: 'INVOICED', invoice: { number: 'IV2611-0042', total: 85065, recordedAmount: 14177.5, receiptId: 77 } },
      ],
    });
    renderSection({
      summary: summaryOf(),
      paymentReceipts: [{ receiptId: 77, kind: 'BALANCE', amount: 14177.5, source: 'TAX_INVOICE', receiptRef: 'IV2611-0042', receivedAt: '2026-11-19T05:00:00.000Z', recordedByName: 'คุณออกบิล' }],
    });
    await settled();
    const line = await screen.findByTestId('round-invoiced-no-receipt');
    expect(line.textContent).toContain('คำขอส่งของ ครั้งที่ 1 · ฿85,065.00');
    expect(line.textContent).toContain('IV2611-0042');
    expect(line.textContent).toContain('ใบกำกับ ฿85,065.00 · รับไว้ก่อนแล้ว ฿70,887.50 · บันทึกรับเพิ่ม ฿14,177.50');
    expect(line.textContent).toContain('ยืนยันรับเงินแล้ว');
    expect((await screen.findByTestId('round-waiting-invoice')).textContent).toContain('คำขอส่งของ ครั้งที่ 2');
  });

  it('a confirmed invoice that recorded nothing new still shows in the tab, with both figures', async () => {
    api.deliveryRequests.list.mockResolvedValueOnce({
      rounds: [{ id: 6, roundNo: 3, status: 'INVOICED', invoice: { number: 'IV2611-0099', total: 5000, recordedAmount: 0, receiptId: null } }],
    });
    renderSection({ summary: summaryOf() });
    await settled();
    const row = await screen.findByTestId('round-invoiced-no-receipt');
    expect(row.textContent).toContain('คำขอส่งของ ครั้งที่ 3 · ฿5,000.00');
    expect(row.textContent).toContain('IV2611-0099');
    expect(row.textContent).not.toContain('บันทึกรับ');
    expect(row.textContent).toContain('ยังไม่แนบสลิป');
  });

  it('a slip re-attached to an invoice sits on that invoice row by its invoice number, whatever its note says', async () => {
    api.deliveryRequests.list.mockResolvedValueOnce({
      rounds: [{ id: 6, roundNo: 1, status: 'INVOICED', invoice: { number: 'IV2611-0042', total: 5000, recordedAmount: 0, receiptId: null } }],
    });
    api.paymentSlips.list.mockResolvedValue({ slips: [{
      id: 5, ticketId: 19, status: 'PENDING', amount: 5000, transferDate: '2026-11-19', note: 'โอนเพิ่ม', submittedByName: 'คุณขาย', sourceInvoiceNumber: 'IV2611-0042',
    }] });
    renderSection({ summary: summaryOf() });
    await settled();
    const row = await screen.findByTestId('round-invoiced-no-receipt');
    await waitFor(() => expect(row.textContent).toContain('ส่งโดย คุณขาย'));
    expect(screen.queryByText('โอนเพิ่ม')).toBeNull();
  });

  it('a confirmed slip attached to an invoice shows its money once, on the invoice row', async () => {
    api.deliveryRequests.list.mockResolvedValueOnce({
      rounds: [{ id: 6, roundNo: 1, status: 'INVOICED', invoice: { number: 'IV2611-0042', total: 5000, recordedAmount: 0, receiptId: null } }],
    });
    api.paymentSlips.list.mockResolvedValue({ slips: [{
      id: 5, ticketId: 19, status: 'CONFIRMED', amount: 5000, transferDate: '2026-11-19', submittedByName: 'คุณขาย', sourceInvoiceNumber: 'IV2611-0042', receiptId: 77,
    }] });
    renderSection({
      summary: summaryOf(),
      paymentReceipts: [{ receiptId: 77, kind: 'BALANCE', amount: 5000, source: 'TAX_INVOICE', receiptRef: 'IV2611-0042', receivedAt: '2026-11-19T05:00:00.000Z', recordedByName: 'คุณออกบิล' }],
    });
    await settled();
    const row = await screen.findByTestId('round-invoiced-no-receipt');
    await waitFor(() => expect(row.textContent).toContain('ส่งโดย คุณขาย'));
    expect(row.textContent).toContain('โอน ฿5,000.00');
    expect(row.textContent).toContain('ยืนยันรับเงินแล้ว');
    expect(screen.queryAllByTestId('money-receipt')).toHaveLength(0);
  });
});

// Board WP2: with no deposit a BALANCE receipt is the goods money, not "the remainder".
describe('DealPaymentSection — BALANCE receipt wording', () => {
  const receipt = (receiptId, kind, amount) => ({ receiptId, kind, amount, receivedAt: '2026-11-19T05:00:00.000Z' });
  it.each([
    ['CREDIT_CUSTOMER', [], 'ค่าสินค้า'],
    ['NOT_REQUIRED', [], 'ส่วนที่เหลือ', true],
    ['CREDIT_CUSTOMER', [], 'ส่วนที่เหลือ', undefined],
    ['REQUIRED', [], 'ส่วนที่เหลือ'],
    ['WAIVED', [receipt(1, 'DEPOSIT', 100)], 'ส่วนที่เหลือ'],
  ])('a %s งาน with other receipts %j titles it %s', async (...row) => {
    const [depositPolicy, others, word] = row;
    // The rounds' pre-portal mark: false unless the row says otherwise (undefined: the rounds cannot say).
    const prePortal = row.length > 3 ? row[3] : false;
    api.deliveryRequests.list.mockResolvedValue({ order: { prePortal }, rounds: [] });
    renderSection({ summary: summaryOf({ depositPolicy }), paymentReceipts: [...others, receipt(2, 'BALANCE', 5000)] });
    await settled();
    await waitFor(() => expect(screen.getByText(`${word} · ฿5,000.00`)).toBeTruthy());
  });
});

describe('DealPaymentSection — a payment with no notice holds its own AI number (spec 0037)', () => {
  const receipt = (extra) => ({ receiptId: 77, kind: 'DEPOSIT', amount: 500, receivedAt: '2026-12-30T03:00:00Z', recordedByName: 'บัญชี ตัวอย่าง', aiNumber: null, aiOpen: true, aiSuperseded: false, ...extra });
  const account = { id: 9, role: 'account' };

  it('offers ใส่เลข AI, then shows the number with แก้ AI; hidden once a tax invoice or numbered notice covers it', async () => {
    renderSection({ user: account, paymentReceipts: [receipt()] });
    expect(within(await screen.findByTestId('notice-ai-receipt')).getByRole('button', { name: 'ใส่เลข AI' })).toBeTruthy();
    cleanup();
    renderSection({ user: account, paymentReceipts: [receipt({ aiNumber: 'AI2699032', aiDate: '2026-12-30', aiAttachmentId: 5, aiOpen: false })] });
    const line = within(await screen.findByTestId('notice-ai-receipt'));
    expect(line.getByText(/AI: AI2699032/)).toBeTruthy();
    expect(line.getByRole('link', { name: 'ดูไฟล์ AI' })).toBeTruthy();
    expect(line.getByRole('button', { name: 'แก้ AI' })).toBeTruthy();
    cleanup();
    renderSection({ user: account, paymentReceipts: [receipt({ aiNumber: 'AI2699032', aiSuperseded: true, aiOpen: false })] });
    expect(await screen.findByTestId('express-done')).toBeTruthy();
    expect(screen.queryByTestId('notice-ai-receipt')).toBeNull();
  });
});
