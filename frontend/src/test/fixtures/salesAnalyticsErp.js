// Synthetic GET /api/sales-analytics/erp response (SalesErpRepository.ErpInsightDto). The figures follow the approved
// prototype; every name is invented (the repo is public). Rep A and Rep B match SNAPSHOT's file reps by name; Rep C and
// Rep D have no file row. Rep C has the lowest quote-to-order rate among reps with 10+ quoted deals; Rep D's 0% is from
// only 5 quoted deals, so it must never be called out.
const count = (n, value) => ({ n, value });
const rep = (repId, repName, m0, m1, pipeline, awaitingNotice, awaitingDeposit, activity30d, quoted, ordered) => ({
  repId, repName, ordersThisMonth: count(...m0), ordersLastMonth: count(...m1), pipeline: count(...pipeline),
  awaitingNotice: count(...awaitingNotice), awaitingDeposit: count(...awaitingDeposit),
  toCollect: count(awaitingNotice[0] + awaitingDeposit[0], awaitingNotice[1] + awaitingDeposit[1]),
  activity30d, quoted, ordered,
});

export const ERP_INSIGHT = {
  asOf: '2026-12-12T03:00:00Z',
  ordersByMonth: [
    { month: '2026-09', n: 5, value: 380000 },
    { month: '2026-10', n: 8, value: 810000 },
    { month: '2026-11', n: 77, value: 10050000 },
    { month: '2026-12', n: 48, value: 3810000 },
  ],
  conversion: { quoted: 350, ordered: 120, medianDays: 13.2, quotesPerDeal: 2.04, lostOrCancelled: 71 },
  reps: [
    rep(1, 'Rep A', [9, 2530000], [28, 7220000], [87, 36300000], [26, 2340000], [6, 6920000], 58, 120, 49),
    rep(2, 'Rep B', [11, 640000], [13, 710000], [88, 16800000], [21, 730000], [4, 490000], 59, 100, 28),
    rep(3, 'Rep C', [3, 40000], [4, 330000], [40, 23000000], [5, 150000], [0, 0], 42, 40, 8),
    rep(4, 'Rep D', [8, 130000], [6, 170000], [23, 800000], [5, 330000], [1, 10000], 13, 5, 0),
  ],
  stages: [
    { stage: 'LEAD_APPROACH', stageNo: 1, n: 8, value: 120000, weight: 0.05, weighted: 6000 },
    { stage: 'SPEC_APPROVED', stageNo: 3, n: 4, value: 80000, weight: 0.1, weighted: 8000 },
    { stage: 'QUOTE_DESIGN_SIDE', stageNo: 4, n: 22, value: 8400000, weight: 0.2, weighted: 1680000 },
    { stage: 'QUOTE_OWNER', stageNo: 5, n: 12, value: 4100000, weight: 0.3, weighted: 1230000 },
    { stage: 'QUOTE_BUYER', stageNo: 8, n: 106, value: 54900000, weight: 0.4, weighted: 21960000 },
    { stage: 'ORDER_RECEIVED', stageNo: 10, n: 90, value: 10000000, weight: 0.9, weighted: 9000000 },
    { stage: 'DELIVERED', stageNo: 14, n: 46, value: 4500000, weight: 0.9, weighted: 4050000 },
  ],
  brands: [
    { brand: 'Brand O', lines: 51, value: 25200000 },
    { brand: 'Brand E', lines: 402, value: 20400000 },
    { brand: 'Brand D', lines: 85, value: 19900000 },
    { brand: 'Brand B', lines: 79, value: 13100000 },
    { brand: 'Brand H', lines: 28, value: 7600000 },
    { brand: 'Brand R', lines: 88, value: 7500000 },
  ],
  lost: [
    { reason: 'PRODUCT_FIT', n: 6, value: 880000 },
    { reason: 'ALREADY_PURCHASED', n: 4, value: 270000 },
    { reason: 'PRICE', n: 3, value: 410000 },
    { reason: 'LEAD_TIME', n: 3, value: 270000 },
  ],
  cancelled: [
    { reason: 'OTHER', n: 42, value: 0 },
    { reason: 'DUPLICATE_DEAL', n: 9, value: 0 },
    { reason: 'NO_REAL_PROJECT', n: 4, value: 0 },
  ],
  topDeals: [
    { ticketId: 101, code: 'DL-0101', title: 'โครงการ ก', repName: 'Rep C', value: 18300000, stage: 'QUOTE_BUYER' },
    { ticketId: 102, code: 'DL-0102', title: 'โครงการ ข', repName: 'Rep A', value: 8400000, stage: 'QUOTE_BUYER' },
    { ticketId: 103, code: 'DL-0103', title: 'โครงการ ค', repName: 'Rep A', value: 5000000, stage: 'ORDER_RECEIVED' },
    { ticketId: 104, code: 'DL-0104', title: 'โครงการ ง', repName: 'Rep A', value: 4500000, stage: 'QUOTE_OWNER' },
    { ticketId: 105, code: 'DL-0105', title: 'โครงการ จ', repName: 'Rep B', value: 4300000, stage: 'QUOTE_DESIGN_SIDE' },
  ],
  designers: [
    { name: 'สตูดิโอ ก', deals: 1, openValue: 18300000, orderedValue: 0 },
    { name: 'สตูดิโอ ข', deals: 5, openValue: 11400000, orderedValue: 0 },
    { name: 'สตูดิโอ ค', deals: 2, openValue: 5100000, orderedValue: 5070000 },
  ],
  openDeals: 288,
  openDealsWithDesigner: 194,
  money: [
    { paymentStatus: 'CUSTOMER_CONFIRMED', n: 82, value: 5520000 },
    { paymentStatus: 'DEPOSIT_NOTICE_ISSUED', n: 13, value: 7420000 },
    { paymentStatus: 'DEPOSIT_PAID', n: 14, value: 1640000 },
    { paymentStatus: 'AWAITING_FINAL_PAYMENT', n: 4, value: 40000 },
    { paymentStatus: 'FULLY_PAID', n: 22, value: 390000 },
  ],
  unpaidNotices: [
    { depositNoticeId: 1, ticketId: 103, docNumber: 'DN-0024', customerName: 'บริษัท ตัวอย่าง ก', repName: 'Rep A', totalPayable: 2683542, days: 11 },
    { depositNoticeId: 2, ticketId: 106, docNumber: 'DN-0047', customerName: 'บริษัท ตัวอย่าง ข', repName: 'Rep B', totalPayable: 443960, days: 1 },
    { depositNoticeId: 3, ticketId: 107, docNumber: 'DN-0014', customerName: 'ลูกค้า ค', repName: 'Rep B', totalPayable: 190327, days: 17 },
    { depositNoticeId: 4, ticketId: 108, docNumber: 'DN-0013', customerName: 'ลูกค้า ค', repName: 'Rep B', totalPayable: 108023, days: 17 },
    { depositNoticeId: 5, ticketId: 109, docNumber: 'DN-0043', customerName: 'บริษัท ตัวอย่าง ง', repName: 'Rep D', totalPayable: 102561, days: 7 },
  ],
  unpaidNoticeCount: 15,
  unpaidNoticeTotal: 3800000,
  imports: [
    { step: 'CONTACTED', n: 12, avgDays: 55 },
    { step: 'ORDERED', n: 39, avgDays: 133 },
    { step: 'IN_TRANSIT', n: 14, avgDays: 10 },
    { step: 'AWAITING_CUSTOMS', n: 21, avgDays: 6 },
    { step: 'PICKED_UP', n: 0, avgDays: null },
    { step: 'RECEIVED', n: 40, avgDays: null },
  ],
  waitingBrands: [
    { brand: 'Brand P', n: 5, oldestDays: 597 },
    { brand: 'Brand R', n: 9, oldestDays: 147 },
    { brand: 'Brand E', n: 12, oldestDays: 129 },
    { brand: 'Brand B', n: 6, oldestDays: 99 },
    { brand: 'Brand D', n: 6, oldestDays: 95 },
  ],
};

/** Nothing in the ERP yet: every list empty, every count 0. */
export const ERP_EMPTY = {
  asOf: '2026-12-12T03:00:00Z', ordersByMonth: [], conversion: { quoted: 0, ordered: 0, medianDays: null, quotesPerDeal: null, lostOrCancelled: 0 },
  reps: [], stages: [], brands: [], lost: [], cancelled: [], topDeals: [], designers: [], openDeals: 0, openDealsWithDesigner: 0,
  money: ['CUSTOMER_CONFIRMED', 'DEPOSIT_NOTICE_ISSUED', 'DEPOSIT_PAID', 'AWAITING_FINAL_PAYMENT', 'FULLY_PAID'].map((paymentStatus) => ({ paymentStatus, n: 0, value: 0 })),
  unpaidNotices: [], unpaidNoticeCount: 0, unpaidNoticeTotal: 0,
  imports: ['CONTACTED', 'ORDERED', 'IN_TRANSIT', 'AWAITING_CUSTOMS', 'PICKED_UP', 'RECEIVED'].map((step) => ({ step, n: 0, avgDays: null })),
  waitingBrands: [],
};
