import { describe, expect, it } from 'vitest';
import { isRemainingInvoiceReady } from './remainingInvoiceReadiness.js';

describe('isRemainingInvoiceReady', () => {
  const deal = { status: 'quotation_issued' };

  it('follows the server chain: creatable or already made is ready, goods play no part', () => {
    expect(isRemainingInvoiceReady(deal, { remaining: { state: 'TO_CREATE', canCreate: true } })).toBe(true);
    for (const state of ['DRAFT', 'ISSUED', 'PAID']) {
      expect(isRemainingInvoiceReady(deal, { remaining: { state, canCreate: false } })).toBe(true);
    }
    expect(isRemainingInvoiceReady(deal, { remaining: { state: 'WAITING', canCreate: false } })).toBe(false);
    expect(isRemainingInvoiceReady(deal, { remaining: { state: 'TO_CREATE', canCreate: false } })).toBe(false);
    expect(isRemainingInvoiceReady(deal)).toBe(false);
  });

  it('is NOT ready off quotation_issued', () => {
    for (const status of ['approved', 'price_proposed', 'document_issued', 'closed', 'cancelled', undefined]) {
      expect(isRemainingInvoiceReady({ status }, { remaining: { state: 'ISSUED', canCreate: true } })).toBe(false);
    }
    expect(isRemainingInvoiceReady(null)).toBe(false);
  });
});
