import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DealFulfilmentPanel } from './DealFulfilmentPanel.jsx';
import { MemoryRouter } from 'react-router-dom';
import { api } from '../../api/index.js';

globalThis.React = React;

// Covers the "ใบขอซื้อรายโรงงาน" section (stored aggregate): role visibility, the country-required
// create flow, the CEO-only footer, mark-sent, and the lead-time edit. The rest of the panel
// (delivery/stock/legacy IR chain) is exercised via TicketDetailPage's own suite.
vi.mock('../../api/index.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    api: {
      myIncoming: { get: vi.fn().mockResolvedValue({ rows: [] }) },
      importRequests: { brands: vi.fn().mockResolvedValue({ brands: [] }), pages: vi.fn(), download: vi.fn() },
      storedImportRequests: {
        listForTicket: vi.fn(),
        coverage: vi.fn(),
        createDrafts: vi.fn(),
        update: vi.fn(),
        issue: vi.fn(),
        revise: vi.fn(),
        deleteDraft: vi.fn(),
        advanceStep: vi.fn(),
        setLeadTime: vi.fn(),
        updateEmailDraft: vi.fn(),
        markEmailSent: vi.fn(),
        download: vi.fn(),
        setRequiredByNote: vi.fn(),
        saveLineCodes: vi.fn(),
        askLineCodes: vi.fn(),
      },
      catalog: { codes: vi.fn().mockResolvedValue({ items: [{ code: 'TST-GR', collection: 'รุ่น A', color: 'เทา', size: '60x120', factory: 'โรงงาน' }] }) },
      factoryConfigs: {
        names: vi.fn().mockResolvedValue({ factories: [{ id: 7, factoryName: 'Rex Ceramics' }, { id: 8, factoryName: 'Cotto' }] }),
      },
      priceImport: {
        countries: vi.fn().mockResolvedValue([
          { countryCode: 'CN', nameEn: 'China', nameTh: 'จีน' },
          { countryCode: 'ZZ', nameEn: 'Other', nameTh: 'อื่นๆ' },
        ]),
      },
      tickets: {
        listDeliveries: vi.fn().mockResolvedValue({ items: [] }),
        issueImportRequest: vi.fn(),
        markIrSent: vi.fn(),
        markShipping: vi.fn(),
        markGoodsReceived: vi.fn(),
        reserveStock: vi.fn(),
        updateItemWeightMultipliers: vi.fn(),
        recordDelivery: vi.fn(),
        completeDelivery: vi.fn(),
      },
    },
  };
});

function draftRow(over = {}) {
  return {
    id: 10, ticketId: 1, factoryId: 1, factoryName: 'Cotto Industry', version: 1, status: 'DRAFT',
    docNumber: null, leadTimeMinDays: 30, leadTimeMaxDays: 45, requiredByNote: null,
    vesselEtaNote: null, checkedByName: null, checkedDate: null, approvedByName: null, approvedDate: null,
    importStep: null, importStepAt: null, emailSentAt: null,
    items: [{ id: '10-1', code: 'ABC', size: '60x60', qty: 10, unit: 'ตร.ม.', note: null }],
    ...over,
  };
}
function issuedRow(over = {}) {
  return {
    ...draftRow(),
    id: 11, status: 'ISSUED', docNumber: 'IR26001', importStep: 'ORDERED', importStepAt: '2026-09-10',
    emailTo: 'factory@example.com', emailSubject: 'Purchase order IR26001 - GL&R', emailBody: 'Dear...',
    emailSentAt: null, emailSentByName: null,
    ...over,
  };
}

const summary = { createdById: 42, status: 'quotation_issued', fulfillmentStatus: null, paymentStatus: 'DEPOSIT_PAID' };

// `rows` may be an Error, to render the panel with a failed ใบขอซื้อ fetch.
function renderPanel(user, rows = [draftRow()], {
  summary: dealSummary = summary, availableActions = [], showToast = vi.fn(), items = [], ref = undefined,
  hasUncoveredFactories = undefined, // undefined = an older backend that does not send the flag
  uncoveredFactoryNames = undefined, // undefined = an older backend that sends no names
  procurementSource = undefined,
  events = undefined,
  lineCodes = undefined, // undefined = a backend before V293
  splitPreview = undefined, // undefined = a backend before slice 6c (no split preview on coverage)
} = {}) {
  if (rows instanceof Error) api.storedImportRequests.listForTicket.mockRejectedValue(rows);
  else {
    api.storedImportRequests.listForTicket.mockResolvedValue({ importRequests: rows });
  }
  // The flag has its own endpoint; undefined = an older backend (no such route -> the call fails).
  if (hasUncoveredFactories === undefined) api.storedImportRequests.coverage.mockRejectedValue(new Error('404'));
  else {
    api.storedImportRequests.coverage.mockResolvedValue({
      hasUncoveredFactories, ...(uncoveredFactoryNames === undefined ? {} : { uncoveredFactoryNames }),
      ...(splitPreview === undefined ? {} : { splitPreview }),
      ...(lineCodes === undefined ? {} : { lineCodes }),
    });
  }
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <DealFulfilmentPanel ref={ref} user={user} ticketId={1} summary={dealSummary} items={items} availableActions={availableActions} procurementSource={procurementSource} showToast={showToast} events={events} />
    </QueryClientProvider>,
  );
}

// renderPanel has no seam for the handler prop, so wrap it: re-render the same tree with it set.
function renderPanelWithChoose(user, onChooseProcurementSource, procurementSource, dealSummary = { ...summary, paymentStatus: 'DEPOSIT_PAID' }) {
  api.storedImportRequests.listForTicket.mockResolvedValue({ importRequests: [] });
  api.storedImportRequests.coverage.mockRejectedValue(new Error('404'));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <DealFulfilmentPanel user={user} ticketId={1} summary={dealSummary} items={[]} availableActions={[]}
        procurementSource={procurementSource} onChooseProcurementSource={onChooseProcurementSource} showToast={vi.fn()} />
    </QueryClientProvider>,
  );
}

const OWNER = { id: 42, name: 'สมหญิง', role: 'sales' };
const OTHER_REP = { id: 99, name: 'อีกคน', role: 'sales' };
const CEO = { id: 1, name: 'ราม', role: 'ceo' };
const IMPORT = { id: 2, name: 'ฝ่ายนำเข้า', role: 'import' };
const SALES_MANAGER = { id: 3, name: 'ผจก.ขาย', role: 'sales_manager' };

// ออกใบขอซื้อ (IR) mints one numbered IR per factory and cannot be undone, so the click only opens
// this confirm; createDrafts runs when it is confirmed.
const IR_CONFIRM_TITLE = 'สร้างใบขอซื้อ (IR)';
// Opening the confirm re-checks which factories are uncovered; the dialog is ready once that settles.
const IR_COVERAGE_LOADING = 'กำลังตรวจสอบโรงงาน';
async function openIrConfirm(button) {
  fireEvent.click(button ?? await screen.findByTestId('deal-fulfilment-create-ir-drafts'));
  return settledIrConfirm();
}
async function settledIrConfirm() {
  const dialog = await screen.findByRole('dialog', { name: IR_CONFIRM_TITLE });
  await waitFor(() => expect(dialog.textContent).not.toContain(IR_COVERAGE_LOADING));
  return dialog;
}
// Drawing m-ir: the confirm button reads ออกใบขอซื้อ (was ออกใบขอซื้อ (IR)).
const IR_CONFIRM_LABEL = 'ออกใบขอซื้อ';
// Fix round 1, F1: the create confirm's irreversibility warning.
const IR_IRREVERSIBLE = 'ออกเลข IR แล้วลบไม่ได้ · ขนาด จำนวน และสินค้าแก้ได้ด้วยการออกฉบับแก้ไขเท่านั้น';
async function createIrAndConfirm(button) {
  const dialog = await openIrConfirm(button);
  fireEvent.click(within(dialog).getByRole('button', { name: IR_CONFIRM_LABEL }));
}
// Drawing m-ir: the factories are a summary line ("N โรงงาน …") plus one table row each (was one sentence
// "จะออกใบขอซื้อ (IR) N ใบ: A, B"). Same facts: the count and the names, in order.
function irConfirmFactories(dialog) {
  return {
    summary: within(dialog).getByTestId('ir-confirm-summary').textContent,
    names: within(within(dialog).getByRole('table', { name: 'โรงงานที่จะออกใบขอซื้อ' })).getAllByRole('row').slice(1).map((tr) => tr.textContent),
  };
}

describe('DealFulfilmentPanel — ใบขอซื้อรายโรงงาน (V184 stored aggregate)', () => {
  beforeEach(() => vi.clearAllMocks());

  describe('product codes before the IR (V293, board KC2)', () => {
    const line = (id, over = {}) => ({ ticketItemId: id, name: `แบรนด์ รุ่น ${id}`, model: `รุ่น ${id}`, size: '60x120', qty: 5, unit: 'แผ่น', code: null, missing: true, askedAt: null, askedByName: null, savedAt: null, savedByName: null, ...over });
    const open = { hasUncoveredFactories: true, uncoveredFactoryNames: ['Cotto'] };

    it('asks only for the missing codes, saves them, then shows the usual confirm; nothing is issued before that', async () => {
      api.storedImportRequests.saveLineCodes.mockImplementation(() => {
        api.storedImportRequests.coverage.mockResolvedValue({ ...open, lineCodes: [line(1, { code: 'TST-GR', missing: false })] });
        return Promise.resolve({ lineCodes: [] });
      });
      renderPanel(OWNER, [], { ...open, lineCodes: [line(1), line(2, { code: 'HAS-2', missing: false })] });
      expect(await screen.findByText('1 รายการยังไม่มีรหัสสินค้า')).toBeTruthy();
      fireEvent.click(screen.getByTestId('deal-fulfilment-create-ir-drafts'));
      expect(screen.getByTestId('ir-code-step')).toBeTruthy();
      expect(screen.queryByTestId('ir-code-line-2')).toBeNull();
      expect(screen.getByTestId('ir-code-next').disabled).toBe(true);
      fireEvent.click(await screen.findByText('TST-GR'));
      fireEvent.click(screen.getByTestId('ir-code-next'));
      await settledIrConfirm();
      expect(api.storedImportRequests.saveLineCodes).toHaveBeenCalledWith(1, [{ ticketItemId: 1, code: 'TST-GR' }]);
      expect(api.storedImportRequests.createDrafts).not.toHaveBeenCalled();
    });

    it('ไม่รู้รหัส asks import and closes when nothing is left to type; the block then waits for import', async () => {
      const asked = line(1, { askedAt: '2026-12-21T02:15:00Z', askedByName: 'สมหญิง' });
      renderPanel(OWNER, [], { ...open, lineCodes: [line(1)] });
      fireEvent.click(await screen.findByTestId('deal-fulfilment-create-ir-drafts'));
      await screen.findByTestId('ir-code-step'); // clicked before the coverage read answered: the step still comes
      api.storedImportRequests.askLineCodes.mockResolvedValue({ lineCodes: [asked] });
      api.storedImportRequests.coverage.mockResolvedValue({ ...open, lineCodes: [asked] });
      fireEvent.click(screen.getByTestId('ir-code-ask-1'));
      expect(await screen.findByText('รอฝ่ายนำเข้าใส่รหัส 1 รายการ')).toBeTruthy();
      expect(api.storedImportRequests.askLineCodes).toHaveBeenCalledWith(1, [1]);
      expect(screen.queryByTestId('ir-code-step')).toBeNull();
      expect(screen.getByTestId('ir-code-hint').textContent).toContain('ถามเมื่อ 21 ธ.ค. 2569 09:15');
      fireEvent.click(screen.getByTestId('deal-fulfilment-type-codes'));
      expect(screen.getByTestId('ir-code-step')).toBeTruthy();
    });
  });

  describe('W3-11 confirm before issuing the ใบขอซื้อ (IR)', () => {
    beforeEach(() => api.storedImportRequests.createDrafts.mockReset());

    it('clicking opens a dialog (one IR per factory, cannot be undone) and calls no api; confirming calls createDrafts exactly once', async () => {
      api.storedImportRequests.createDrafts.mockResolvedValue({ importRequests: [issuedRow()] });
      renderPanel(OWNER, []);
      const dialog = await openIrConfirm();
      expect(dialog.textContent).toContain('หนึ่งใบต่อโรงงาน');
      // Fix round 1, F1: the irreversibility warning is IR_IRREVERSIBLE
      // (was "… ย้อนกลับไม่ได้"; an issued IR can be revised, so "cannot be undone" overstated it).
      expect(dialog.textContent).toContain(IR_IRREVERSIBLE);
      expect(api.storedImportRequests.createDrafts).not.toHaveBeenCalled();

      const confirm = within(dialog).getByRole('button', { name: IR_CONFIRM_LABEL });
      fireEvent.click(confirm);
      fireEvent.click(confirm);

      await waitFor(() => expect(api.storedImportRequests.createDrafts).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: IR_CONFIRM_TITLE })).toBeNull());
    });

    // The picked factory may already be one the server named (same factory on a catalogued line): once.
    it('a pick that equals a server-named factory is not counted twice', async () => {
      const directSummary = { ...summary, liveDirectQuotation: { id: 5, docStatus: 'APPROVED' } };
      const lines = [
        { id: 1, brand: 'SCG', model: 'Catalogue', factory: 'Rex Ceramics', catalogPriceId: 90, qty: 10 },
        { id: 3, brand: 'ค่าติดตั้ง', model: 'Free text', factory: null, catalogPriceId: null, qty: 10, qtyFromStock: 0 },
      ];
      renderPanel(OWNER, [], {
        summary: directSummary, items: lines, hasUncoveredFactories: true, uncoveredFactoryNames: ['Rex Ceramics'],
      });
      const button = await screen.findByTestId('deal-fulfilment-create-ir-drafts');
      const select = await screen.findByTestId('ir-line-factory-3');
      await waitFor(() => expect(within(select).getByRole('option', { name: 'Rex Ceramics' })).not.toBeNull());
      fireEvent.change(select, { target: { value: '7' } });
      await waitFor(() => expect(button.disabled).toBe(false));

      const dialog = await openIrConfirm(button);
      expect(irConfirmFactories(dialog)).toEqual({ summary: '1 โรงงาน · ส่งถึงฝ่ายนำเข้าทันที', names: ['Rex Ceramics'] });
    });
  });

  describe('IR status line', () => {
    it('is a link to นำของเข้า for this deal only when the viewer may open it and the list holds a row of this deal', async () => {
      api.storedImportRequests.listForTicket.mockResolvedValue({ importRequests: [issuedRow()] });
      api.storedImportRequests.coverage.mockRejectedValue(new Error('404'));
      const show = (user, rows) => {
        api.myIncoming.get.mockResolvedValue({ rows });
        return render(
          <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <MemoryRouter><DealFulfilmentPanel user={user} ticketId={1} summary={summary} items={[]} availableActions={[]} showToast={vi.fn()} /></MemoryRouter>
          </QueryClientProvider>,
        );
      };
      const first = show(OWNER, [{ ticketId: 1 }]);
      const link = await screen.findByTestId('ir-status-line-11');
      expect(link.textContent).toContain('S13 สั่งซื้อผู้ผลิต');
      await waitFor(() => expect(screen.getByTestId('ir-status-line-11').getAttribute('href')).toBe('/my-orders?leg=in&deal=1'));
      first.unmount();
      show(OWNER, [{ ticketId: 2 }]);
      await waitFor(() => expect(api.myIncoming.get).toHaveBeenCalledTimes(2));
      expect((await screen.findByTestId('ir-status-line-11')).getAttribute('href')).toBeNull();
    });
  });

  describe('role visibility', () => {
    it('the owning sales rep sees the create-draft button', async () => {
      renderPanel(OWNER);
      expect(await screen.findByTestId('deal-fulfilment-create-ir-drafts')).not.toBeNull();
    });

    it('import does not see the create-draft button (read + advance only)', async () => {
      renderPanel(IMPORT);
      await screen.findByTestId('deal-fulfilment-stored-ir');
      expect(screen.queryByTestId('deal-fulfilment-create-ir-drafts')).toBeNull();
    });

    it('sales_manager does not see the create-draft button (read-only)', async () => {
      renderPanel(SALES_MANAGER);
      await screen.findByTestId('deal-fulfilment-stored-ir');
      expect(screen.queryByTestId('deal-fulfilment-create-ir-drafts')).toBeNull();
    });

    it('a non-owning sales rep sees no stored-IR section at all (read scoped to the deal owner)', () => {
      renderPanel(OTHER_REP);
      expect(screen.queryByTestId('deal-fulfilment-stored-ir')).toBeNull();
    });

    it('the CEO gets a message control on the IR line that opens the lot sheet with the send button', async () => {
      api.tickets.incoming = vi.fn().mockResolvedValue({ irs: [{ importRequestId: 11, docNumber: 'IR26001', importStep: 'ORDERED', unit: 'แผ่น', ordered: 140, received: 0,
        notDelivered: 0, lots: [{ lotId: 1, product: 'X', qty: 140, receivedQty: null, lotNo: 1, lotCount: 1, step: 'ORDERED' }], waiting: [] }], unlinked: [] });
      renderPanel(CEO, [issuedRow()]);
      fireEvent.click(await screen.findByTestId('ir-message-11'));
      fireEvent.click(await screen.findByTestId('incoming-message-open'));
      expect(await screen.findByTestId('incoming-message-send')).not.toBeNull();
    });

    it('several lots: one message button per IR, the lot is picked inside the sheet', async () => {
      const lot = (n) => ({ lotId: n, product: 'X', qty: 70, receivedQty: null, lotNo: n, lotCount: 2, step: 'ORDERED' });
      api.tickets.incoming = vi.fn().mockResolvedValue({ irs: [{ importRequestId: 11, docNumber: 'IR26001', importStep: 'ORDERED', unit: 'แผ่น', ordered: 140, received: 0,
        notDelivered: 0, lots: [lot(1), lot(2)], waiting: [] }], unlinked: [] });
      renderPanel(CEO, [issuedRow()]);
      fireEvent.click(await screen.findByTestId('ir-message-11'));
      expect((await screen.findByTestId('incoming-lot-select')).querySelectorAll('option').length).toBe(2);
    });

    it('an IR with no lot yet still lets the CEO message import, headed by the IR number', async () => {
      api.tickets.incoming = vi.fn().mockResolvedValue({ irs: [], unlinked: [] });
      api.tickets.comment = vi.fn().mockResolvedValue({});
      renderPanel(CEO, [issuedRow()]);
      fireEvent.click(await screen.findByTestId('ir-message-11'));
      fireEvent.click(await screen.findByTestId('incoming-message-open'));
      fireEvent.change(await screen.findByLabelText('ข้อความถึงฝ่ายนำเข้า'), { target: { value: 'ขอเร่ง' } });
      fireEvent.click(screen.getByTestId('incoming-message-send'));
      await waitFor(() => expect(api.tickets.comment).toHaveBeenCalledWith(1, { message: 'ถึงฝ่ายนำเข้า · IR26001: ขอเร่ง', toImport: true }));
    });

    it('a reader without the stored IRs still sees one read-only status line per IR, with a short arrival, the not-received part and only the rest as shortfall', async () => {
      api.tickets.incoming = vi.fn().mockResolvedValue({ irs: [{ importRequestId: 11, docNumber: 'IR26001', importStep: 'RECEIVED', unit: 'แผ่น', ordered: 140, received: 125,
        notDelivered: 10, lots: [{ lotId: 1, qty: 140, receivedQty: 125 }], waiting: [] }], unlinked: [] });
      renderPanel(OTHER_REP);
      const box = await screen.findByTestId('deal-fulfilment-incoming-readonly');
      expect(box.textContent).toContain('IR26001');
      expect(box.textContent).toContain('ถึงแล้ว 125 / 140 แผ่น · ไม่ได้รับของ 10 · ขาด 5');
      expect(screen.queryByTestId('deal-fulfilment-stored-ir')).toBeNull();
      expect(screen.queryByTestId('ir-message-11')).toBeNull(); // not the owner, not the CEO
    });
  });

  // The deal-level chain (ส่งคำขอนำเข้าแล้ว → ออกเดินทาง → รับสินค้า) is refused by the server once ANY
  // live per-factory row exists, DRAFT included (TicketRepository#hasLiveImportRequests), so the
  // buttons are hidden on a draft too.
  describe('deal-level import chain vs per-factory drafts', () => {
    const legacyInFlight = { ...summary, fulfillmentStatus: 'IR_SENT' };
    const shipping = [{ action: 'SHIPPING' }];

    it('a deal whose only per-factory rows are DRAFT gets no deal-level step button (the server refuses it)', async () => {
      renderPanel(CEO, [draftRow()], { summary: legacyInFlight, availableActions: shipping });
      await screen.findByTestId('ir-factory-card-10');
      expect(screen.queryByTestId('deal-fulfilment-mark-shipping')).toBeNull();
    });

    it('the deal-level step is gone once a row is ISSUED — the server would refuse it', async () => {
      renderPanel(CEO, [issuedRow()], { summary: legacyInFlight, availableActions: shipping });
      await screen.findByTestId('ir-factory-card-11');
      expect(screen.queryByTestId('deal-fulfilment-mark-shipping')).toBeNull();
    });
  });

  describe('stage-10 source hint on the create button', () => {
    const paid = { ...summary, paymentStatus: 'DEPOSIT_PAID' };
    it('an old deal whose source is not decided: create stays enabled, a hint points at จัดซื้อสินค้า', async () => {
      renderPanel(OWNER, [], { summary: paid, procurementSource: { legacy: true, pending: true, decidedAt: null } });
      expect((await screen.findByTestId('deal-fulfilment-create-ir-drafts')).disabled).toBe(false);
      expect(screen.getByTestId('ir-source-hint').textContent).toContain('จัดซื้อสินค้า');
    });
    it.each([['CEO', CEO], ['owning rep', OWNER]])('%s: จัดซื้อสินค้า button when pending && editable and a handler is given; click calls it', async (_n, user) => {
      const onChoose = vi.fn();
      renderPanelWithChoose(user, onChoose, { legacy: true, pending: true, editable: true, decidedAt: null });
      fireEvent.click(await screen.findByTestId('deal-fulfilment-choose-source'));
      expect(onChoose).toHaveBeenCalledTimes(1);
    });
    it('Sales Support (a sales_manager holding the all-documents grant) gets จัดซื้อสินค้า on a deal she created', async () => {
      const onChoose = vi.fn();
      renderPanelWithChoose({ ...OWNER, role: 'sales_manager', canManageAllSalesDocuments: true }, onChoose, { legacy: false, pending: true, editable: false, decidedAt: null });
      fireEvent.click(await screen.findByTestId('deal-fulfilment-choose-source'));
      expect(onChoose).toHaveBeenCalledTimes(1);
    });
    // TicketService#canDeclareStockCoverage: Sales Support declares on every deal.
    it('a canManageAllSalesDocuments holder on another rep\'s deal gets the จัดซื้อสินค้า button too', async () => {
      const holder = { ...OTHER_REP, canManageAllSalesDocuments: true };
      renderPanelWithChoose(holder, vi.fn(), { legacy: true, pending: true, editable: true, decidedAt: null });
      expect(await screen.findByTestId('deal-fulfilment-choose-source')).toBeTruthy();
    });
  });

  describe('the create button does not wait for the deposit', () => {
    it.each([[null], ['CUSTOMER_CONFIRMED'], ['DEPOSIT_NOTICE_ISSUED'], ['DEPOSIT_PAID'], ['FULLY_PAID']])(
      'is enabled at paymentStatus %s', async (paymentStatus) => {
        renderPanel(OWNER, [], { summary: { ...summary, paymentStatus, depositPolicy: 'REQUIRED' } });
        expect((await screen.findByTestId('deal-fulfilment-create-ir-drafts')).disabled).toBe(false);
      });
  });

  describe('country-required create flow', () => {
    it('a missing-country 409 opens the picker, and submitting retries with newFactoryCountries', async () => {
      api.storedImportRequests.createDrafts
        .mockRejectedValueOnce(Object.assign(new Error('กรุณาระบุประเทศให้กับโรงงานใหม่: Rex Ceramics'), { status: 409 }))
        .mockResolvedValueOnce({ importRequests: [draftRow({ factoryName: 'Rex Ceramics' })] });
      renderPanel(OWNER, []);
      await createIrAndConfirm();

      const submit = await screen.findByTestId('new-factory-country-submit');
      expect(submit.disabled).toBe(true);

      const select = await screen.findByLabelText(/^ประเทศ/);
      fireEvent.change(select, { target: { value: 'CN' } });
      await waitFor(() => expect(submit.disabled).toBe(false));
      fireEvent.click(submit);

      await waitFor(() => expect(api.storedImportRequests.createDrafts).toHaveBeenCalledWith(1, {
        newFactoryCountries: [{ factoryName: 'Rex Ceramics', countryCode: 'CN', countryOther: null }],
      }));
    });
  });

  describe('CEO-only footer', () => {
    it('CEO sees the footer edit control on an issued row', async () => {
      renderPanel(CEO, [issuedRow()]);
      expect(await screen.findByTestId('ir-footer-open-11')).not.toBeNull();
    });

    it('the owning sales rep does not see the footer edit control', async () => {
      renderPanel(OWNER, [issuedRow()]);
      await screen.findByTestId(`ir-factory-card-11`);
      expect(screen.queryByTestId('ir-footer-open-11')).toBeNull();
    });
  });
});

// Drawing m-ir (2026-11-16): the confirm body is rebuilt; createDrafts is sent exactly as before.
describe('DealFulfilmentPanel — ยืนยันการออกใบขอซื้อ (IR) (drawing m-ir)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.storedImportRequests.createDrafts.mockReset();
    api.storedImportRequests.createDrafts.mockResolvedValue({ importRequests: [] });
  });
  const confirmButton = (dialog) => within(dialog).getByRole('button', { name: /^ออกใบขอซื้อ/ });

  // Payload identity — captured against the pre-rebuild dialog and kept green through it.
  it('an ordinary deal: confirm sends createDrafts(ticketId, undefined) once', async () => {
    renderPanel(OWNER, [], { hasUncoveredFactories: true, uncoveredFactoryNames: ['Cotto Industry', 'Rex Ceramics'] });
    const dialog = await openIrConfirm();
    fireEvent.click(confirmButton(dialog));
    await waitFor(() => expect(api.storedImportRequests.createDrafts).toHaveBeenCalledTimes(1));
    expect(api.storedImportRequests.createDrafts.mock.calls).toEqual([[1, undefined]]);
  });

  it('wrong way round: import and sales_manager have no opener at all', async () => {
    for (const viewer of [IMPORT, SALES_MANAGER]) {
      const view = renderPanel(viewer, [], { hasUncoveredFactories: true, uncoveredFactoryNames: ['Cotto Industry'] });
      await screen.findByTestId('deal-fulfilment-stored-ir');
      expect(screen.queryByTestId('deal-fulfilment-create-ir-drafts')).toBeNull();
      view.unmount();
    }
  });
});

// Task 9: recording a delivery moved to the round card (DeliveryRoundsPanel, tested there): this panel keeps the delivery
// table and history, and no longer holds a record or complete button, whatever the server advertises.
describe('DealFulfilmentPanel — การบันทึกส่งสินค้าย้ายไปที่คำขอส่งของ', () => {
  const lines = [{ id: 21, brand: 'Equipe', model: 'Raku 20x20', qty: 120, qtyDelivered: 56, qtyFromStock: 0 }];

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('no record or complete button for the owner or the CEO even when the legacy actions are advertised; a hint points to the round', async () => {
    for (const viewer of [OWNER, CEO]) {
      const view = renderPanel(viewer, [], {
        items: lines, availableActions: [{ action: 'RECORD_PARTIAL_DELIVERY' }, { action: 'COMPLETE_DELIVERY' }],
      });
      expect(await screen.findByTestId('delivery-total-line')).not.toBeNull();
      expect(screen.queryByTestId('deal-fulfilment-record-delivery')).toBeNull();
      expect(screen.queryByTestId('deal-fulfilment-complete')).toBeNull();
      expect(screen.queryByRole('table', { name: 'การส่งสินค้าให้ลูกค้า' })).toBeNull(); // the table lives in the sheet
      fireEvent.click(screen.getByTestId('delivery-items-open'));
      expect(screen.getByTestId('delivery-record-hint').textContent).toContain('หมายเหตุ'); // the hint rides in the sheet
      expect(screen.getByRole('table', { name: 'การส่งสินค้าให้ลูกค้า' })).not.toBeNull();
      view.unmount();
    }
    expect(api.tickets.recordDelivery).not.toHaveBeenCalled();
    expect(api.tickets.completeDelivery).not.toHaveBeenCalled();
  });
});
