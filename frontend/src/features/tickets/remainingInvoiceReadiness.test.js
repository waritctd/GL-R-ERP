import { describe, expect, it } from 'vitest';
import { isRemainingInvoiceReady, REMAINING_INVOICE_READY_FULFILMENT_STATUSES } from './remainingInvoiceReadiness.js';

describe('isRemainingInvoiceReady', () => {
  it('is NOT ready off quotation_issued even when the goods are delivered', () => {
    for (const status of ['approved', 'price_proposed', 'document_issued', 'closed', 'cancelled', undefined]) {
      expect(isRemainingInvoiceReady({ status, fulfillmentStatus: 'FULLY_DELIVERED' })).toBe(false);
      expect(isRemainingInvoiceReady({ status, fulfillmentStatus: 'FROM_STOCK' })).toBe(false);
    }
    expect(isRemainingInvoiceReady(null)).toBe(false);
    expect(isRemainingInvoiceReady(undefined)).toBe(false);
  });

  it('request 79: an in-stock chain opens it with nothing reserved; no chain or an imported deal stays shut', () => {
    const deal = { status: 'quotation_issued', fulfillmentStatus: null };
    expect(isRemainingInvoiceReady(deal, { order: { confirmed: true }, remaining: { soldFromStock: true } })).toBe(true);
    expect(isRemainingInvoiceReady(deal, { order: { confirmed: false }, remaining: { soldFromStock: true } })).toBe(false);
    expect(isRemainingInvoiceReady(deal, { remaining: { soldFromStock: false } })).toBe(false);
    expect(isRemainingInvoiceReady(deal)).toBe(false);
    expect(isRemainingInvoiceReady({ status: 'draft' }, { remaining: { soldFromStock: true } })).toBe(false);
  });

  it('covers every non-import-transit value FulfilmentStatus.java publishes', () => {
    // FulfilmentStatus.java's seven codes; the three import-transit ones must stay out.
    const all = ['IR_ISSUED', 'IR_SENT', 'SHIPPING', 'GOODS_RECEIVED', 'FROM_STOCK', 'PARTIALLY_DELIVERED', 'FULLY_DELIVERED'];
    const transit = ['IR_ISSUED', 'IR_SENT', 'SHIPPING'];
    expect([...REMAINING_INVOICE_READY_FULFILMENT_STATUSES].sort()).toEqual(all.filter((s) => !transit.includes(s)).sort());
  });
});
