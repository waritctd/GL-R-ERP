import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyFromQuotation } from './quotationCopy.js';
import { canCopyDealQuotation, rowPriceMode } from './quotationMeta.js';
import { adjustmentInputFromRow, itemInputFromRow, rowFromServerItem } from './QuotationItemRow.jsx';

vi.mock('../../api/index.js', () => ({ api: { catalog: { prices: vi.fn() } } }));

// "คัดลอกเป็นใบใหม่" (owner: "a duplicate button for the quotation (but its a new one) in case they
// want the exactly same details just change the customer"). Several contractors bid on one project;
// today the rep retypes the whole quotation to change the customer and the person to call.
//
// copyFromQuotation is the ONE place that decides what the new draft starts with. This file is that
// decision written as a table, three ways:
//   - COPIED: the rows and everything about how the document is priced and termed;
//   - LEFT FOR THE REP: the customer, and ผู้ติดต่อ with its Phone and Email;
//   - NEVER: anything that identifies the SOURCE — its id, its rows' ids, its number, its status,
//     its approval, its customer, its pictures.
//
// The save itself (a new deal, then a new quotation on it) is the editor's, and is pinned in
// QuotationEditorPage.copyFrom.test.jsx.

// Today, for every case in this file (Asia/Bangkok). SOURCE's ยืนราคา date, 2026-11-30, is still
// ahead of it; a case about a date that has passed moves the source's date, never the clock.
const TODAY = '2026-11-02';
beforeEach(() => { vi.setSystemTime(new Date(`${TODAY}T09:00:00+07:00`)); });
afterEach(() => { vi.useRealTimers(); });

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

// A COMPLETE stored tile row (the owner's 60×120), priced per ตร.ม. including VAT.
const TILE = {
  id: 5550001, seq: 1, lineType: 'TILE', locationLabel: 'ชั้น 5 โซน A', catalogPriceId: 321, productCode: 'PN-TRI-60120',
  brand: 'Panaria', model: 'Trilogy', color: 'Ivory', texture: 'Lappato', sizeText: '60x120', thicknessMm: 10,
  sqmPerPiece: 0.72, quantityMode: 'PIECES', areaSqm: null, piecesInput: 10, wastageMode: 'NONE',
  wastageValue: null, piecesPerBox: 2, unitPrice: 1210.25, discountPct: 20, originCountry: 'อิตาลี',
  leadTimeMinDays: 75, leadTimeMaxDays: 90, itemNotes: 'ตัดขอบ 4 ด้าน',
  piecesPerSqm: 1.39, piecesBeforeWastage: 10, piecesAfterWastage: 10, piecesFinal: 10, boxes: 5,
  netUnitPrice: 968.2, lineAmount: 9682, descriptionLine: 'Trilogy Ivory', sizeLine: '60x120', calculationLine: '(calc)',
  quantity: 10, unit: 'แผ่น', specialPriceSqm: null, adjustmentPct: null, adjustmentDeadline: null,
  specialPriceLine: null, adjustmentAmount: null, listPriceSqm: 1800, directNetPriceSqm: null, priceMode: 'NET',
  hasPicture: true, picturePlacement: 'BELOW', pictureUrl: '/api/deal-quotations/918273/items/5550001/picture',
  sqmPerBox: null, roundToFullBox: true,
};
const SPECIAL_TILE = {
  ...TILE, id: 5550002, seq: 2, model: 'Urbanature', discountPct: null, specialPriceSqm: 1350, itemNotes: null,
  netUnitPrice: 907.66, lineAmount: 9076.6, specialPriceLine: 'ราคาพิเศษ 1,350 บาท/ตร.ม.', priceMode: 'SPECIAL_SQM',
  hasPicture: false, picturePlacement: null, pictureUrl: null,
};
const FREIGHT = {
  id: 5550003, seq: 3, lineType: 'PLAIN', locationLabel: 'ชั้น 5 โซน B', descriptionLine: 'ค่าขนส่ง', quantity: 2,
  unit: 'งาน', unitPrice: 500, discountPct: 0, netUnitPrice: 500, lineAmount: 1000, piecesFinal: 0,
  leadTimeMinDays: null, leadTimeMaxDays: null, itemNotes: 'ส่งหน้างาน', priceMode: null,
  hasPicture: false, picturePlacement: null, pictureUrl: null,
};
const EARLY_ORDER_DISCOUNT = {
  id: 5550004, seq: 4, lineType: 'ADJUSTMENT', adjustmentPct: 3, adjustmentAmount: null, adjustmentDeadline: '2026-11-30',
  unitPrice: 592.76, netUnitPrice: 592.76, lineAmount: -592.76, quantity: -1, unit: null,
  descriptionLine: 'ส่วนลดพิเศษ 3% เมื่อสั่งซื้อภายใน 30 พ.ย. 2569', piecesFinal: 0, priceMode: null,
};

// Every identifying value below is distinctive ON PURPOSE, so none collides with a price or a quantity.
const SOURCE = deepFreeze({
  id: 918273, number: 'QT-2026-0777-1', ticketId: 827364, docStatus: 'APPROVED', revisionNo: 1,
  parentQuotationId: null, derivedFromQuotationId: null, derivedFromQuotationNumber: null,
  origin: 'DEAL_DIRECT', pricingRequestId: null,
  createdById: 31, createdByName: 'แอดมิน ผู้พิมพ์', salesRepId: 6, salesRepName: 'คุณสมหมาย ขายดี', salesRepPhone: '081-000-0000',
  submittedAt: '2026-09-21T03:00:00Z', approvedById: 9, approvedByName: 'ผู้จัดการ อนุมัติเอง',
  approvedAt: '2026-09-22T03:00:00Z', approvalNote: 'อนุมัติตามเสนอ', approverHasSignature: true,
  quotationDate: '2026-09-20',
  customerName: 'บริษัท ผู้รับเหมา เอ จำกัด', customerAddress: '1 ถนนเดิม เขตเดิม', customerTaxId: '0105550000001',
  customerPhone: '02-111-1111',
  contactId: 6660001, contactName: 'สมชาย ลูกค้าเดิม', contactPhone: '081-999-0000', contactEmail: 'old.contact@contractor-a.example',
  orderedByName: 'คุณวิชัย มั่นคง', orderedByPhone: '089-765-4321', orderedByEmail: 'wichai@contractor-a.example',
  projectName: 'คอนโด ริเวอร์ไซด์ ชั้น 5', hideProjectName: true,
  deptCode: 'P003', unitCode: 'A001', offerDate: '2026-09-18',
  depositPercent: 45, remainderMode: 'CREDIT', creditDays: 30, fullPaymentTerm: null,
  validityDays: 30, validityDate: '2026-10-20', validityMode: 'DATE', validityUntil: '2026-11-30',
  customerNotes: 'ส่งของภายใน 30 วันหลังยืนยัน',
  priceMode: 'MIXED', documentLanguage: 'TH', currency: 'THB',
  subtotalAmount: 19165.84, vatAmount: 1341.61, grandTotal: 20507.45,
  printedByDisplayId: 4, printedByDisplayName: 'พนักงาน ได้สิทธิ์', printedByDisplayNameEn: null,
  salesRepDisplayId: 9, salesRepDisplayName: 'ผู้จัดการ ฝ่ายขาย', salesRepDisplayNameEn: null, salesRepDisplayPhone: '081-222-3333',
  omitContactHonorific: true, // set, so the table below shows the copy does NOT carry it
  items: [TILE, SPECIAL_TILE, FREIGHT, EARLY_ORDER_DISCOUNT],
  createdAt: '2026-09-20T02:00:00Z', updatedAt: '2026-09-22T03:00:00Z',
});

const source = (overrides = {}) => deepFreeze({ ...SOURCE, ...overrides });

// What a brand-new quotation of this rep's starts with: the editor's own emptyTerms, seeded with
// the terms the rep last saved. Wherever a new quotation can differ from SOURCE it does, so each
// key of a copy shows which of the two it came from.
const NEW_QUOTATION_TERMS = deepFreeze({
  unitCode: '', offerDate: TODAY, depositPercent: 50, depositPercentCustom: false, noDeposit: false,
  fullPaymentTerm: '', remainderMode: 'ON_DELIVERY', creditDays: '',
  validityDays: 60, validityMode: 'DAYS', validityUntil: '',
  customerNotes: '', printedByDisplayId: '', salesRepDisplayId: '', projectName: '',
  orderedByPhone: '', orderedByEmail: '', hideProjectName: false, omitContactHonorific: false,
});

describe('copyFromQuotation — what the new draft starts with', () => {
  it('copies how the document is written: its language and its price mode (the currency follows the language)', () => {
    expect(copyFromQuotation(SOURCE, NEW_QUOTATION_TERMS).docSettings).toEqual({ priceMode: 'MIXED', documentLanguage: 'TH' });
    expect(copyFromQuotation(source({ priceMode: 'DIRECT_NET', documentLanguage: 'EN', currency: 'USD' }), NEW_QUOTATION_TERMS).docSettings)
      .toEqual({ priceMode: 'DIRECT_NET', documentLanguage: 'EN' });
  });
});

describe('copyFromQuotation — the rows', () => {
  // The relation that matters, stated without re-listing forty fields: saving the copy untouched
  // sends, for every row, exactly what re-saving the SOURCE would send — minus the row's id. The
  // right-hand side is the editor's existing load→save round trip (rowFromServerItem →
  // itemInputFromRow), which has its own tests; a copy that mapped rows any other way would differ
  // from it here.
  it('saved untouched, each copied row is the source row\'s own save input without its id', () => {
    const { items, adjustments } = copyFromQuotation(SOURCE, NEW_QUOTATION_TERMS);
    const saved = (row) => itemInputFromRow(row, rowPriceMode('MIXED', row), 'TH', { mixed: true });
    const fromSource = (dto) => {
      const row = rowFromServerItem(dto, rowPriceMode('MIXED', dto));
      return { ...saved(row), id: null };
    };

    expect(items.map(saved)).toEqual([TILE, SPECIAL_TILE, FREIGHT].map(fromSource));
    expect(adjustments.map(adjustmentInputFromRow))
      .toEqual([{ ...adjustmentInputFromRow(rowFromServerItem(EARLY_ORDER_DISCOUNT)), id: null }]);
  });
});

describe('copyFromQuotation — nothing of the source survives (wrong way round)', () => {
  it('a copy keeps a จากสต็อก row (IN_THAILAND) and drops IN_TRANSIT, which a direct quotation cannot hold', () => {
    const withStock = (value) => ({ ...SOURCE, items: SOURCE.items.map((it, i) => (i === 0 ? { ...it, stockSource: value } : it)) });
    expect(copyFromQuotation(withStock('IN_THAILAND'), NEW_QUOTATION_TERMS).items[0].stockSource).toBe('IN_THAILAND');
    expect(copyFromQuotation(withStock('IN_TRANSIT'), NEW_QUOTATION_TERMS).items[0].stockSource).toBeNull();
  });
});

// Feedback #86: a quotation written from a คำขอราคา copies its items and terms, never its prices.
describe('copyFromQuotation — a pricing-request source carries no price, discount or approval', () => {
  const CEO_ROW = {
    ceoListUnitPrice: 1500, ceoDiscountPct: 25, ceoSpecialPriceSqm: 1300, ceoDirectNetPrice: 900, ceoNetUnitPrice: 905,
    priceChangedFromCeo: true, sourceQuotationItemId: 777001,
  };
  const fromPr = source({
    origin: 'PRICING_REQUEST', pricingRequestId: 12, priceMode: 'MIXED', approvalBasis: 'REUSED_APPROVED_PRICE',
    approvalSourceNumbers: 'QT-2026-0001-1',
    items: [{ ...TILE, ...CEO_ROW }, { ...SPECIAL_TILE, ...CEO_ROW }, FREIGHT, EARLY_ORDER_DISCOUNT],
  });

  it('keeps the items and terms, blanks every price, drops discounts and approval data', () => {
    const copy = copyFromQuotation(fromPr, NEW_QUOTATION_TERMS);
    expect(copy.pricesNotCopied).toBe(true);
    expect(copyFromQuotation(SOURCE, NEW_QUOTATION_TERMS).pricesNotCopied).toBe(false);
    // Items and terms stay; the price mode starts as a new quotation's.
    expect(copy.items.map((r) => r.model ?? r.descriptionLine)).toEqual(['Trilogy', 'Urbanature', 'ค่าขนส่ง']);
    expect(copy.items[0]).toMatchObject({ catalogPriceId: 321, quantity: 10, itemNotes: 'ตัดขอบ 4 ด้าน' });
    expect(copy.terms).toMatchObject({ depositPercent: 45, customerNotes: 'ส่งของภายใน 30 วันหลังยืนยัน' });
    expect(copy.docSettings).toEqual({ priceMode: 'NET', documentLanguage: 'TH' });
    expect(copy.adjustments).toEqual([]);
    // No price-ish field of the source survives on any row, nor reaches the save request.
    const blank = (v) => v == null || v === '';
    copy.items.forEach((row) => {
      ['unitPrice', 'listPriceSqm', 'directNetPrice', 'directNetPriceSqm', 'specialPriceSqm', 'netUnitPrice', 'lineAmount',
        'discountPct', 'priceMode', 'specialPriceLine', ...Object.keys(CEO_ROW)].forEach((field) => {
        expect(blank(row[field]) || row[field] === false, field).toBe(true);
      });
      const input = itemInputFromRow(row, 'NET', 'TH');
      expect(input.sourceQuotationItemId).toBeUndefined();
      expect([input.unitPrice, input.listPriceSqm, input.specialPriceSqm, input.directNetPrice].every(blank)).toBe(true);
      expect(input.discountPct ?? 0).toBe(0);
    });
    expect(JSON.stringify(copy)).not.toMatch(/REUSED_APPROVED_PRICE|QT-2026-0001-1|pricingRequestId/);
  });
});

// ยืนราคา. A deadline that is still ahead is the job's, like every other term: a promotion ends on
// the same day for every bidder. One that has gone by is refused by the server on the copy's
// FIRST save ("วันที่ยืนราคาต้องไม่ก่อนวันที่ใบเสนอราคา": DealQuotationService
// #requireValidityUntilForMode refuses a date before the document's own, which on a create is
// today), and by then the new deal has already been created, so it is left behind with nothing on
// it. Such a copy starts its validity where any new quotation starts it, and says that it did.
describe('copyFromQuotation — a ยืนราคา date that has passed', () => {
  const YESTERDAY = '2026-11-01';
  const copyOf = (overrides) => copyFromQuotation(source(overrides), NEW_QUOTATION_TERMS);

  it('starts all three validity terms as a new quotation starts them, and takes nothing else from one', () => {
    expect(copyOf({ validityUntil: YESTERDAY }).terms).toEqual({
      // ── as on any new quotation: SOURCE's own were ระบุวันที่, 30 วัน, and the date that passed ──
      validityMode: 'DAYS',
      validityDays: 60,
      validityUntil: '',
      // ── every other term, copied as it was ──
      unitCode: 'A001',
      depositPercent: 45,
      depositPercentCustom: true,
      noDeposit: false,
      fullPaymentTerm: '', depositKind: 'ORDER',
      remainderMode: 'CREDIT',
      creditDays: 30,
      customerNotes: 'ส่งของภายใน 30 วันหลังยืนยัน',
      printedByDisplayId: 4,
      salesRepDisplayId: 9,
      hideProjectName: true,
      offerDate: TODAY,
      projectName: '',
      orderedByPhone: '',
      orderedByEmail: '',
      omitContactHonorific: true,
    });
  });
});

// Who may copy, and what. The button and /quotations/new?copyFrom= both ask this one question.
describe('canCopyDealQuotation', () => {
  const direct = { id: 918273, origin: 'DEAL_DIRECT', docStatus: 'APPROVED', salesRepId: 6 };
  const fromPricingRequest = { ...direct, origin: 'PRICING_REQUEST', pricingRequestId: 12 };

  it('is the create-a-quotation gate, on a direct-deal or pricing-request quotation only — in every status', () => {
    const cases = [
      ['the owning rep', { id: 6, role: 'sales' }, direct, true],
      ['a sales manager', { id: 9, role: 'sales_manager' }, direct, true],
      ['a quotation-grant holder of another role', { id: 44, role: 'qc', canCreateQuotation: true }, direct, true],
      ['on a draft', { id: 6, role: 'sales' }, { ...direct, docStatus: 'DRAFT' }, true],
      ['on a superseded one', { id: 6, role: 'sales' }, { ...direct, docStatus: 'SUPERSEDED' }, true],
      ['on a cancelled one', { id: 6, role: 'sales' }, { ...direct, docStatus: 'CANCELLED' }, true],
      // Feedback #86: items and terms only, no prices (quotationCopy).
      ['a rep, from a pricing request', { id: 6, role: 'sales' }, fromPricingRequest, true],
      ['a grant holder, from a pricing request', { id: 44, role: 'qc', canCreateQuotation: true }, fromPricingRequest, true],
      ['the CEO, from a pricing request', { id: 8, role: 'ceo' }, fromPricingRequest, false],
      // ── never ──
      // May view, may not create.
      ['the CEO', { id: 8, role: 'ceo' }, direct, false],
      ['import', { id: 7, role: 'import' }, direct, false],
      ['account', { id: 5, role: 'account' }, direct, false],
      ['a role with no grant', { id: 44, role: 'qc' }, direct, false],
      // Fails closed on anything it cannot classify.
      ['an origin it does not know', { id: 6, role: 'sales' }, { ...direct, origin: 'SOMETHING_NEW' }, false],
      ['a quotation with no origin', { id: 6, role: 'sales' }, { ...direct, origin: undefined }, false],
      ['no quotation', { id: 6, role: 'sales' }, null, false],
      ['no user', null, direct, false],
    ];
    const verdicts = (pick) => Object.fromEntries(cases.map((row) => [row[0], pick(row)]));

    expect(verdicts(([, user, quotation]) => canCopyDealQuotation(user, quotation)))
      .toEqual(verdicts(([, , , expected]) => expected));
  });
});
