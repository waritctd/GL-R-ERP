import { beforeEach, describe, expect, it, vi } from 'vitest';
import { shippingHomePath, writeShippingView } from './shippingView.js';

const ceo = { id: 1, role: 'ceo' };
const support = { id: 2, role: 'sales', canManageAllSalesDocuments: true };

describe('shippingHomePath', () => {
  beforeEach(() => { // Node's own global localStorage is broken here: stub it.
    const map = new Map();
    vi.stubGlobal('localStorage', { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, String(v)); } });
  });

  it('defaults by grant, then follows the last view used', () => {
    expect(shippingHomePath(support)).toBe('/my-orders');
    expect(shippingHomePath(ceo)).toBe('/fulfilment');
    writeShippingView(2, 'rounds');
    expect(shippingHomePath(support)).toBe('/fulfilment');
  });

  it('a person with one address always gets it', () => {
    writeShippingView(3, 'rounds');
    expect(shippingHomePath({ id: 3, role: 'sales' })).toBe('/my-orders');
    expect(shippingHomePath({ id: 4, role: 'import' })).toBe('/fulfilment');
  });
});
