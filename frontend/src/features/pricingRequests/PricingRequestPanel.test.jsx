import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PricingRequestPanel } from './PricingRequestPanel.jsx';
import { api } from '../../api/index.js';

globalThis.React = React;

const navigate = vi.fn();
vi.mock('react-router-dom', async (importOriginal) => ({ ...(await importOriginal()), useNavigate: () => navigate }));

vi.mock('../../api/index.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    api: {
      catalog: { prices: vi.fn().mockResolvedValue({ items: [] }) },
      customers: { contacts: vi.fn().mockResolvedValue({ items: [] }) },
      tickets: { orders: vi.fn() },
      pricingRequests: {
        listForTicket: vi.fn(),
        get: vi.fn(),
        create: vi.fn(),
        createInAddOn: vi.fn(),
        update: vi.fn(),
        submit: vi.fn(),
        cancel: vi.fn(),
        pickup: vi.fn(),
        // PricingRequestCreateModal (V69, review remediation COMMIT 4) fetches attachments whenever it has a persisted
        // id — including edit mode, which this file's "seed the modal from request detail" test exercises.
        listAttachments: vi.fn().mockResolvedValue({ items: [] }),
      },
      // GLA-125: the header-terms section fetches the same eligible-display-name list the direct-deal quotation
      // editor uses (not under test here).
      dealQuotations: {
        get: vi.fn(),
        listForTicket: vi.fn(),
        displayNameOptions: vi.fn().mockResolvedValue({ items: [] }),
      },
    },
  };
});

const salesOwner = { id: 1, name: 'พนักงานขาย', role: 'sales' };
const importUser = { id: 5, name: 'ฝ่ายนำเข้า', role: 'import' };
const deal = { createdById: 1, lifecycle: 'ACTIVE' };

function renderPanel(overrides = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <PricingRequestPanel
        ticketId={701}
        deal={deal}
        ticketItems={[]}
        user={salesOwner}
        {...overrides}
      />
    </QueryClientProvider>,
  );
}

function summary(overrides = {}) {
  return {
    id: 1,
    requestCode: 'PCR-2026-0001',
    ticketId: 701,
    ticketCreatedById: 1,
    recipientType: 'DESIGNER',
    recipientLabel: null,
    status: 'DRAFT',
    requestedById: 1,
    requestedByName: 'พนักงานขาย',
    assignedImportId: null,
    assignedImportName: null,
    requiredDate: null,
    itemCount: 1,
    ...overrides,
  };
}

describe('PricingRequestPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // #1 (owner ask 2026-09-24): a SUBMITTED request waiting for import had no รับเรื่อง affordance on the deal
  // itself — only in the คิวขอราคา queue. Same gate/endpoint the queue uses.
  it('lets an import user รับเรื่อง a SUBMITTED request straight from the deal', async () => {
    api.pricingRequests.listForTicket.mockResolvedValue({ items: [summary({ status: 'SUBMITTED' })] });
    api.pricingRequests.pickup.mockResolvedValue({
      pricingRequest: { summary: summary({ status: 'PICKED_UP' }), items: [], events: [] },
    });
    renderPanel({ user: importUser });

    fireEvent.click(await screen.findByTestId('pcr-pickup-1'));
    await waitFor(() => expect(api.pricingRequests.pickup).toHaveBeenCalledWith(1));
  });

  it('shows no รับเรื่อง button to the sales owner (pickup is import-only)', async () => {
    api.pricingRequests.listForTicket.mockResolvedValue({ items: [summary({ status: 'SUBMITTED' })] });
    renderPanel({ user: salesOwner });
    await screen.findByText('PCR-2026-0001');
    expect(screen.queryByTestId('pcr-pickup-1')).toBeNull();
  });

  describe('imperative handle (sticky header CTA trigger)', () => {
    it('openCreate() is a no-op for a non-owner', async () => {
      api.pricingRequests.listForTicket.mockResolvedValue({ items: [] });
      const ref = React.createRef();
      render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <PricingRequestPanel
            ref={ref}
            ticketId={701}
            deal={deal}
            ticketItems={[]}
            user={{ id: 2, name: 'อื่น', role: 'sales' }}
          />
        </QueryClientProvider>,
      );
      await screen.findByText('ยังไม่มีคำขอราคา');

      act(() => ref.current.openCreate());

      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('openCreate() opens the create modal for the owning sales rep', async () => {
      api.pricingRequests.listForTicket.mockResolvedValue({ items: [] });
      const ref = React.createRef();
      render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <PricingRequestPanel ref={ref} ticketId={701} deal={deal} ticketItems={[]} user={salesOwner} />
        </QueryClientProvider>,
      );
      await screen.findByText(/ยังไม่มีคำขอราคา/);

      act(() => ref.current.openCreate());

      expect(await screen.findByRole('dialog')).not.toBeNull();
    });
  });

  // Request #129: a job with a live quotation may ask for a price; on a bidding job it is asked for one contractor.
  it('asks which contractor first, then seeds the form from that contractor\'s quotation and sends their party', async () => {
    api.pricingRequests.listForTicket.mockResolvedValue({ items: [] });
    api.pricingRequests.create.mockResolvedValue({ pricingRequest: { summary: summary(), items: [], events: [] } });
    const tile = {
      id: 5, lineType: 'TILE', catalogPriceId: 31, brand: 'โรงงานตัวอย่าง', model: 'รุ่น A', color: 'ขาว', texture: 'ด้าน', sizeText: '60x60',
      thicknessMm: 10, sqmPerPiece: 0.36, quantityMode: 'PIECES', piecesInput: 800, wastageMode: 'NONE', wastageValue: 0,
      piecesPerBox: 4, originCountry: 'อิตาลี',
    };
    api.catalog.prices.mockResolvedValue({ items: [{ priceId: 31, factoryName: 'โรงงานตัวอย่าง', currency: 'EUR', priceUnit: 'per_sqm' }] });
    api.dealQuotations.get.mockResolvedValue({ quotation: { id: 92, number: 'QT-2026-9002-1', items: [tile, { ...tile, id: 6, lineType: 'PLAIN' }] } });
    const party = (id, number) => ({ id, role: 'BUYER', status: 'QUOTED', customerId: id * 10, customerName: `ผู้รับเหมา ${id}`, latestQuotationId: id + 90, latestQuotationNumber: number });
    renderPanel({
      deal: { ...deal, liveDirectQuotation: { id: 92, number: 'QT-2026-9002-1', docStatus: 'APPROVED', recipientType: 'BUYER' } },
      parties: [party(1, 'QT-2026-9001-1'), party(2, 'QT-2026-9002-1'), { ...party(3, null), status: 'WITHDRAWN' }],
    });

    expect((await screen.findByText(/ยังใช้ได้ระหว่างรอ/)).textContent).toContain('QT-2026-9002-1');
    fireEvent.click(screen.getByTestId('pcr-panel-create'));
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    fireEvent.click(screen.getByRole('radio', { name: /ผู้รับเหมา 2/ }));
    fireEvent.click(screen.getByRole('button', { name: 'ถัดไป' }));

    expect((await screen.findByText(/เติมรายการจาก/)).textContent).toContain('QT-2026-9002-1');
    expect(api.dealQuotations.get).toHaveBeenCalledWith(92);
    await waitFor(() => expect(screen.getByLabelText(/สกุลเงิน \(ราคาโรงงาน\)/).value).toBe('EUR'));
    fireEvent.click(screen.getByRole('button', { name: 'บันทึกร่าง' }));
    await waitFor(() => expect(api.pricingRequests.create).toHaveBeenCalled());
    const payload = api.pricingRequests.create.mock.calls[0][1];
    expect(payload).toMatchObject({ partyId: 2, recipientType: 'BUYER', recipientLabel: 'ผู้รับเหมา 2' });
    expect(payload.items).toHaveLength(1);
    expect(payload.items[0]).toMatchObject({ productId: 31, model: 'รุ่น A', size: '60x60', piecesInput: 800, requestedCurrency: 'EUR', sourceTicketItemId: null });
  });

  it('puts a request asked after the order is confirmed into a new add-on order, seeded from the confirmed quotation', async () => {
    api.pricingRequests.listForTicket.mockResolvedValue({ items: [] });
    api.tickets.orders.mockResolvedValue({ orders: [{ ticketId: 701, code: 'DL-2026-9004', childKind: null, lifecycle: 'ACTIVE', salesStage: 'ORDER_RECEIVED' }] });
    api.dealQuotations.listForTicket.mockResolvedValue({ items: [], orderConfirmedQuotationId: 92 });
    const tile = {
      id: 5, lineType: 'TILE', catalogPriceId: 31, brand: 'โรงงานตัวอย่าง', model: 'รุ่น A', color: 'ขาว', texture: 'ด้าน', sizeText: '60x60',
      thicknessMm: 10, sqmPerPiece: 0.36, quantityMode: 'PIECES', piecesInput: 800, wastageMode: 'NONE', wastageValue: 0,
      piecesPerBox: 4, originCountry: 'อิตาลี',
    };
    api.catalog.prices.mockResolvedValue({ items: [{ priceId: 31, factoryName: 'โรงงานตัวอย่าง', currency: 'EUR', priceUnit: 'per_sqm' }] });
    api.dealQuotations.get.mockResolvedValue({ quotation: { id: 92, number: 'QT-2026-9004-1', recipientType: 'BUYER', items: [tile] } });
    api.pricingRequests.createInAddOn.mockResolvedValue({ pricingRequest: { summary: summary({ ticketId: 802 }), items: [], events: [] } });
    renderPanel({
      deal: { ...deal, id: 701, code: 'DL-2026-9004', customerName: 'บริษัท ตัวอย่าง ฉ จำกัด', paymentStatus: 'CUSTOMER_CONFIRMED' },
      ticketItems: [{ id: 9, model: 'ของงานเดิม' }],
    });

    expect((await screen.findByText(/คำขอใหม่จะอยู่ในออเดอร์เพิ่ม/)).textContent).toContain('ออเดอร์เดิมไม่เปลี่ยน');
    fireEvent.click(screen.getByTestId('pcr-panel-create'));
    expect((await screen.findByText('ขอราคาในออเดอร์เพิ่ม')).closest('[role="dialog"]').textContent).toContain('DL-2026-9004-2');
    fireEvent.click(screen.getByTestId('pcr-addon-continue'));

    expect((await screen.findByText(/คำขอนี้จะอยู่ในออเดอร์เพิ่ม DL-2026-9004-2/))).toBeTruthy();
    await waitFor(() => expect(screen.getByLabelText(/สกุลเงิน \(ราคาโรงงาน\)/).value).toBe('EUR'));
    fireEvent.click(screen.getByRole('button', { name: 'บันทึกร่าง' }));
    await waitFor(() => expect(api.pricingRequests.createInAddOn).toHaveBeenCalled());
    const [ticketId, payload] = api.pricingRequests.createInAddOn.mock.calls[0];
    expect(ticketId).toBe(701);
    expect(payload).toMatchObject({ partyId: null, recipientType: 'BUYER' });
    expect(payload.items).toHaveLength(1);
    expect(payload.items[0]).toMatchObject({ productId: 31, sourceTicketItemId: null });
    expect(api.pricingRequests.create).not.toHaveBeenCalled();
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/tickets/802?tab=quote'));
  });

  it('lets the owner submit an existing DRAFT request to Import', async () => {
    api.pricingRequests.listForTicket.mockResolvedValue({ items: [summary({ status: 'DRAFT' })] });
    api.pricingRequests.submit.mockResolvedValue({
      pricingRequest: { summary: summary({ status: 'SUBMITTED' }), items: [], events: [] },
    });
    renderPanel();

    const submitButton = await screen.findByRole('button', { name: 'ส่งให้ฝ่ายนำเข้า' });
    fireEvent.click(submitButton);

    await waitFor(() => expect(api.pricingRequests.submit).toHaveBeenCalledWith(1));
  });

  it('offers no "ส่งให้ฝ่ายนำเข้า" on a DRAFT once the deal order is confirmed', async () => {
    api.pricingRequests.listForTicket.mockResolvedValue({
      items: [summary({ status: 'DRAFT', ticketPaymentStatus: 'CUSTOMER_CONFIRMED' })],
    });
    renderPanel();

    await screen.findByText('PCR-2026-0001');
    expect(screen.queryByRole('button', { name: 'ส่งให้ฝ่ายนำเข้า' })).toBeNull();
  });
});
