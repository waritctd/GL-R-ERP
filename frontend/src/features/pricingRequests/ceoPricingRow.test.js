import { describe, expect, it } from 'vitest';
import { ceoRowFigures, netPerPieceFromSpecialSqm, specialPriceSqmFromFormula } from './ceoPricingRow.js';

const item = (o = {}) => ({
  stockSource: null, manualSellingPricePerRequestedUnit: null, listUnitPrice: 100, discountPct: null,
  specialPriceSqm: null, directNetPrice: null, netUnitPrice: 100, proposedMarginPct: 0.2,
  proposedSellingPricePerRequestedUnit: 72, requestedQuantity: 20, sqmPerPiece: 0.36, ...o,
});
const thb = { priceMode: 'NET', currency: 'THB', fxRateUsed: 1 };
const figures = (o) => ceoRowFigures({ decision: thb, item: item(), rawDraft: {}, cost: 60, editable: true, sellingBuffer: 1.1, ...o });

describe('ceoRowFigures', () => {
  it('margin 35 -> list = cost x 1.35 x buffer (60 x 1.35 x 1.1 = 89.10), net follows, row is dirty', () => {
    const f = figures({ rawDraft: { marginPct: '35' } });
    expect(f.formulaFromMargin).toBe(89.1);
    expect(f.net).toBe(89.1);
    expect(f.total).toBe(1782);
    expect(f.dirty).toBe(true);
  });

  it('a non-THB decision divides the THB list by the fx rate (89.10 / 35 = 2.55)', () => {
    const f = figures({ decision: { ...thb, currency: 'USD', fxRateUsed: 35 }, rawDraft: { marginPct: '35' } });
    expect(f.formulaFromMargin).toBe(2.55);
  });

  it('an invalid margin (-150 %) gives no preview and marks the row invalid', () => {
    const f = figures({ rawDraft: { marginPct: '-150' } });
    expect(f.formulaFromMargin).toBeNull();
    expect(f.marginInvalid).toBe(true);
    expect(f.invalid).toBe(true);
  });

  it('profit on a non-THB decision converts the net with the fx rate (cost 60, net 2 USD at 35 -> 10 per unit, 16.7 %)', () => {
    const f = figures({ decision: { ...thb, currency: 'USD', fxRateUsed: 35 }, item: item({ netUnitPrice: 2 }) });
    expect(f.profit.profitPerUnit).toBeCloseTo(10);
    expect(f.profit.pct).toBeCloseTo(16.67, 1);
  });
});

describe('SPECIAL_SQM — กำไร % drives ราคาพิเศษ (owner rule: ทุน/ตร.ม. × (1 + กำไร) × 1.07)', () => {
  const special = { priceMode: 'SPECIAL_SQM', currency: 'THB', fxRateUsed: 1 };
  // The owner's worked example: ทุน 953.72 บาท/ตร.ม., 0.36 ตร.ม./แผ่น -> cost 343.3416 / แผ่น (unrounded ทุน 953.7266).
  const ownerItem = item({ sqmPerPiece: 0.36, netUnitPrice: null, proposedMarginPct: 0.3, proposedSellingPricePerRequestedUnit: null });
  // The selling buffer is 1.00 since 2026-11-06; VAT 1.07 is applied on its own.
  const ownerFigures = (o) => figures({ decision: special, item: ownerItem, cost: 343.3416, sellingBuffer: 1, ...o });

  it('prefills ราคาพิเศษ = 953.72 × 1.3 × 1.07 = 1,326.63 (VAT applied once, not twice)', () => {
    expect(ownerFigures().draft.specialPriceSqm).toBe(1326.63);
  });

  it('a typed กำไร % re-derives ราคาพิเศษ and previews net + profit before save', () => {
    const f = ownerFigures({ item: { ...ownerItem, specialPriceSqm: 1000, netUnitPrice: 300 }, rawDraft: { marginPct: '40' } });
    expect(f.draft.specialPriceSqm).toBe(round2Js((343.3416 / 0.36) * 1.4 * 1.07));
    expect(f.netPending).toBe(false);
    expect(f.net).toBeGreaterThan(0);
    expect(f.profit.pct).toBeCloseTo(40, 0);
    expect(f.dirty).toBe(true);
  });

  it('a USD decision works the same: typed กำไร % prefills the THB ราคาพิเศษ, net is THB, profit is net - cost (no fx)', () => {
    const usd = { ...special, currency: 'USD', fxRateUsed: 35 };
    const args = { item: { ...ownerItem, specialPriceSqm: 1000, netUnitPrice: 300 }, rawDraft: { marginPct: '40' } };
    const f = ownerFigures({ decision: usd, ...args });
    expect(f.draft.specialPriceSqm).toBe(ownerFigures(args).draft.specialPriceSqm);
    expect(f.netCurrency).toBe('THB');
    expect(f.profit.profitPerUnit).toBeCloseTo(f.net - 343.3416);
  });

  it('a USD decision with no saved ราคาพิเศษ prefills from the cost formula', () => {
    expect(ownerFigures({ decision: { ...special, currency: 'USD', fxRateUsed: 35 } }).draft.specialPriceSqm).toBe(1326.63);
  });
});

describe('SPECIAL_SQM — a typed ราคาพิเศษ implies กำไร % (exact inverse of specialPriceSqmFromFormula)', () => {
  const special = { priceMode: 'SPECIAL_SQM', currency: 'THB', fxRateUsed: 1 };
  const spItem = item({ sqmPerPiece: 0.014706, netUnitPrice: null, proposedMarginPct: 0.3, proposedSellingPricePerRequestedUnit: null });
  const sp = (rawDraft, o = {}) => figures({ decision: special, item: spItem, cost: 14.1544, sellingBuffer: 1, rawDraft, ...o });

  it('cost 14.1544/แผ่น at 0.014706 ตร.ม., special 1400 -> about 35.94 % (a fraction, full precision)', () => {
    const f = sp({ specialPriceSqm: '1400' });
    expect(f.impliedMarginFraction).toBeCloseTo(0.3594, 3);
    expect(f.impliedMarginPct).toBe('35.94');
    expect(f.marginInvalid).toBe(false);
  });

  it('round-trips: feeding the implied fraction back into the formula gives the same ราคาพิเศษ', () => {
    const f = sp({ specialPriceSqm: '1400' });
    expect(specialPriceSqmFromFormula({
      cost: 14.1544, marginFraction: f.impliedMarginFraction, sellingBuffer: 1, sqmPerPiece: 0.014706,
    })).toBe(1400);
  });

  it('a USD decision implies the same margin as THB', () => {
    expect(sp({ specialPriceSqm: '1400' }, { decision: { ...special, currency: 'USD', fxRateUsed: 35 } }).impliedMarginPct).toBe('35.94');
  });

  it('a special below cost is a loss: implied margin < 0 yet still valid (saving allowed)', () => {
    const f = sp({ specialPriceSqm: '900' });
    expect(f.impliedMarginFraction).toBeLessThan(0);
    expect(f.marginInvalid).toBe(false);
    expect(f.invalid).toBe(false);
  });

  it('an implied margin past the server bound marks the row invalid', () => {
    const f = sp({ specialPriceSqm: '5000000' });
    expect(f.marginInvalid).toBe(true);
    expect(f.invalid).toBe(true);
  });
});

describe('netPerPieceFromSpecialSqm mirrors WastageCalculator to the satang', () => {
  it.each([[1350, 0.36, 453.84], [1400, 0.36, 470.65], [1800, 0.72, 1210.25], [790, 0.72, 531.16]])(
    '%s/ตร.ม. at %s ตร.ม./แผ่น -> %s', (sp, sqm, want) => expect(netPerPieceFromSpecialSqm(sp, sqm)).toBe(want),
  );
});

function round2Js(n) { return Math.round((n + Number.EPSILON) * 100) / 100; }
