// Extra mock-mode seed so screens read like a normal week of use instead of empty states: import shipment rounds and
// orders, warehouse outbound rows, current-month commissions, self-service history for the role personas, the Express
// receipt import, holidays, the deduction-consent register and the leave-policy announcement.
//
// Made-up names and numbers only (the repo is public). Everything is dated relative to `today`, so the board never
// reads as months stale. Called once from mockApi.js, after the stores it fills are declared; it returns the sequence
// counters mockApi.js has to resume from.

const DAY = 86400000;

export function addDaysIso(iso, days) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

/** The latest weekday on or before `iso`. */
function weekdayOnOrBefore(iso) {
  let day = iso;
  while ([0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay())) day = addDaysIso(day, -1);
  return day;
}

/** The bank-holiday calendar the mock serves from `holidays.list` (hr.holiday, source BANK) for any year the app asks for. */
export function mockHolidayRows(holidayDates, from, to) {
  return [...holidayDates.entries()]
    .filter(([date]) => (!from || date >= from) && (!to || date <= to))
    .map(([holidayDate, nameTh]) => ({ holidayDate, nameTh, source: 'BANK' }));
}

// How many days before today each deal was last touched (default: a deterministic 3 to 11, so most open jobs are on time),
// and where its next follow-up lands relative to today (negative = overdue by that many days).
const LAST_TOUCH_DAYS_AGO = { 1: 2, 2: 3, 3: 1, 4: 0, 5: 0, 6: 3, 7: 1, 8: 16, 18: 1 };
const NEXT_FOLLOW_UP_FROM_TODAY = { 1: 5, 3: -2, 4: -4, 6: 4, 15: 2, 18: 6 };
const DUE_FROM_TODAY = { 6: 2, 22: 3, 23: -3 };

/** The deal seed was written around 2026-08-02. Re-times each deal's whole timeline (its own dates and events, activities,
 * receipts, deliveries, deposit notices) with ONE monotone map per deal, so the order inside a deal never changes: its
 * latest date lands a few days before today and the gaps before it shrink to a twelfth, which keeps every touch recent.
 * Then pins follow-up and due dates: most on time, three overdue by 1 to 5 days, and a single long-quiet deal. */
export function rebaseDealDates({ tickets, today, activities = [], receipts = [], deliveries = [], notices = [], pricing = [] }) {
  const day = (value) => (value ? Date.parse(String(value).slice(0, 10)) : Number.NaN);
  // Pricing-request chain rows (requests, factory quotes, costings, decisions, customer quotations) ride on their deal.
  const prTicket = new Map(pricing.filter((row) => row.requestCode).map((row) => [row.id, row.ticketId]));
  const chainOf = (ticketId) => pricing.filter((row) => (row.ticketId ?? prTicket.get(row.pricingRequestId)) === ticketId);
  const DATE_KEY = /(At|Date|On)$/;
  const KEEP = new Set(['catalogEffectiveDate', 'fxEffectiveDate']);
  const walk = (node, visit) => {
    if (Array.isArray(node)) node.forEach((item) => walk(item, visit));
    else if (node && typeof node === 'object') {
      Object.entries(node).forEach(([key, value]) => {
        if (typeof value === 'string' && DATE_KEY.test(key) && !KEEP.has(key) && /^\d{4}-\d{2}-\d{2}/.test(value)) visit(node, key, value);
        else walk(value, visit);
      });
    }
  };
  tickets.forEach((ticket) => {
    const mine = (rows) => rows.filter((row) => row.ticketId === ticket.id);
    const stamps = [
      ...['createdAt', 'updatedAt', 'closedAt', 'stageUpdatedAt'].map((key) => ticket[key]),
      ...(ticket.events ?? []).map((event) => event.createdAt),
      ...mine(activities).flatMap((row) => [row.createdAt, row.activityDate]),
      ...mine(receipts).map((row) => row.receivedAt),
      ...mine(deliveries).map((row) => row.deliveredAt),
    ];
    const chain = chainOf(ticket.id);
    walk(chain, (_node, _key, value) => stamps.push(value));
    const times = stamps.map(day).filter((v) => !Number.isNaN(v));
    if (!times.length) return;
    const latest = Math.max(...times);
    const ago = LAST_TOUCH_DAYS_AGO[ticket.id] ?? 2 + ((ticket.id * 5) % 7);
    const move = (value) => (value
      ? `${addDaysIso(today, -ago - Math.round(((latest - day(value)) / DAY) / 12))}${String(value).slice(10)}` : value);
    ['createdAt', 'updatedAt', 'closedAt', 'stageUpdatedAt', 'billingDate', 'lastFollowUpAt'].forEach((key) => { ticket[key] = move(ticket[key]); });
    (ticket.events ?? []).forEach((event) => { event.createdAt = move(event.createdAt); });
    mine(activities).forEach((row) => { row.createdAt = move(row.createdAt); row.activityDate = move(row.activityDate); });
    mine(receipts).forEach((row) => { row.receivedAt = move(row.receivedAt); row.createdAt = move(row.createdAt); });
    mine(deliveries).forEach((row) => { row.deliveredAt = move(row.deliveredAt); row.createdAt = move(row.createdAt); });
    mine(notices).forEach((row) => { row.issueDate = move(row.issueDate); row.createdAt = move(row.createdAt); });
    walk(chain, (node, key, value) => { node[key] = move(value); });
    if (ticket.nextFollowUpAt) ticket.nextFollowUpAt = addDaysIso(today, NEXT_FOLLOW_UP_FROM_TODAY[ticket.id] ?? 5);
    if (DUE_FROM_TODAY[ticket.id] != null) {
      ticket.dueDate = addDaysIso(today, DUE_FROM_TODAY[ticket.id]);
      if (ticket.paymentDueDate) ticket.paymentDueDate = ticket.dueDate;
    }
  });
}

export function seedMockFill(ctx) {
  const { db, today, findTicketRaw, payableAmount } = ctx;
  const t = (offset) => addDaysIso(today, offset);
  const stamp = (date, time = '09:00:00') => `${date}T${time}+07:00`;
  const nowIso = new Date().toISOString();
  const importUser = db.users.find((u) => u.role === 'import');
  const importName = importUser?.name ?? 'คุณนำเข้า พานิช';
  const rep1 = db.users.find((u) => u.email === 'sales@glr.co.th');
  const rep2 = db.users.find((u) => u.email === 'sales2@glr.co.th');

  // ── Import orders (IR) and shipment rounds ────────────────────────────────────────────────────────────────────
  let irId = 1;
  let roundId = 1;
  let lotId = 1;
  let docId = 1;
  let noProjectSeq = 900;
  const factoryName = (id) => ctx.factories.find((f) => f.factoryId === id)?.name;

  function lineItems(id, lines) {
    return lines.map((l, i) => ({
      id: `${id}-${i + 1}`, importRequestId: id, ticketItemId: l.ticketItemId ?? null, seq: i + 1,
      code: l.code, size: l.size ?? null, qty: l.qty, unit: l.unit, note: null,
      color: l.color ?? null, texture: l.texture ?? null, brand: l.brand ?? null, model: l.model ?? null,
    }));
  }

  function makeIr({ ticketId = null, purpose = null, note = null, factoryId, requester = null, issued, step, stepAt, wantedBy = null, lead = [14, 28], lines }) {
    const id = irId++;
    const ticket = ticketId == null ? null : findTicketRaw(ticketId);
    const docNumber = ticket ? `IR26${String(30 + id).padStart(3, '0')}` : `IR26${noProjectSeq++}`;
    const who = ticket ? (ticket.createdByName ?? null) : requester.name;
    const row = {
      id, ticketId, ticketCode: ticket?.code ?? null, brand: factoryName(factoryId), factoryId, factoryName: factoryName(factoryId),
      version: 1, status: 'ISSUED', docNumber, issueDate: issued, firstIssuedDate: issued,
      customerName: ticket ? ticket.customerName ?? null : note, projectName: ticket ? ticket.projectName ?? null : MOCK_PURPOSE_LABELS[purpose],
      requestedByName: who, requiredByNote: ticket ? 'ตามกำหนดส่งมอบในใบเสนอราคา' : wantedBy,
      depositReceivedDate: ticket ? addDaysIso(issued, -3) : null, vesselEtaNote: null,
      checkedByName: null, checkedDate: null, approvedByName: null, approvedDate: null,
      importStep: step, importStepAt: stepAt, importStepById: importUser?.id ?? null, importStepByName: importName, importStepNote: null,
      leadTimeMinDays: lead[0], leadTimeMaxDays: lead[1], emailTo: null, emailSubject: `Purchase order ${docNumber} - GL&R`, emailBody: null,
      emailSentAt: null, emailSentById: null, emailSentByName: null,
      createdById: ticket ? ticket.createdById : requester.id, createdByName: who,
      issuedById: ticket ? ticket.createdById : requester.id, issuedByName: who, issuedByEmail: null,
      supersededById: null, createdAt: stamp(issued), updatedAt: stamp(issued), issuedAt: stamp(issued),
      items: lineItems(id, lines),
    };
    if (!ticket) {
      Object.assign(row, { orderPurpose: purpose, requesterId: requester.id, purposeNote: note, wantedBy });
    }
    ctx.importRequests.push(row);
    return row;
  }

  const MOCK_PURPOSE_LABELS = { SAMPLE: 'ตัวอย่าง', SHOWROOM: 'โชว์รูม', STOCK: 'สต็อก', PROJECT: 'โครงการ' };
  const ROUND_DATE_KEYS = ['contactedOn', 'orderedOn', 'pickedUpOn', 'inTransitOn', 'awaitingCustomsOn', 'receivedOn'];
  const STEPS = ['CONTACTED', 'ORDERED', 'PICKED_UP', 'IN_TRANSIT', 'AWAITING_CUSTOMS', 'RECEIVED'];

  function makeRound({ irs, step, dates, facts = {}, docs = [], receipts = {} }) {
    const factory = irs[0].factoryId;
    const round = {
      id: roundId++, factoryId: factory, factoryName: factoryName(factory), source: 'PORTAL', importStep: step,
      contactedOn: null, orderedOn: null, pickedUpOn: null, inTransitOn: null, awaitingCustomsOn: null, receivedOn: null,
      stepByName: importName, stepNote: null,
      facts: {
        label: null, transportMode: 'SEA', vessel: null, voyage: null, forwarder: null, containerNos: null, port: null, goodsReadyOn: null,
        etdPlannedOn: null, etdActualOn: null, etaOn: null, arrivedOn: null, customsReleasedOn: null, grNumber: null,
        completePerInvoice: null, completeNote: null, note: null, ...facts,
      },
      documents: docs.map(([kind, docNo, docDate]) => ({
        id: docId++, kind, docNo, docDate: docDate ?? null, note: null, fileName: null, fileSize: null, mimeType: null,
        createdAt: nowIso, createdByAdvance: false,
      })),
      undo: null, updatedAt: null,
      lots: irs.flatMap((ir) => ir.items.map((it) => ({
        lotId: lotId++, importRequestId: ir.id, itemId: it.id, qty: Number(it.qty),
        ...(receipts[it.id] != null ? { receivedQty: receipts[it.id] } : {}),
      }))),
    };
    ROUND_DATE_KEYS.slice(0, STEPS.indexOf(step) + 1).forEach((key, i) => { round[key] = dates[i] ?? dates[dates.length - 1]; });
    ctx.shipmentRounds.push(round);
    return round;
  }

  // Deals already in the seed: 12 (waiting for a round), 13 and 21 (goods received).
  const lineOf = (ticketId, qty) => {
    const item = findTicketRaw(ticketId).items[0];
    return { ticketItemId: item.id, code: [item.brand, item.model].filter(Boolean).join(' '), size: item.size, qty: qty ?? Number(item.qty), unit: 'แผ่น', color: item.color, texture: item.texture, brand: item.brand, model: item.model };
  };
  makeIr({ ticketId: 12, factoryId: 10, issued: t(-4), step: 'CONTACTED', stepAt: t(-4), lines: [lineOf(12)] });
  const irDeal13 = makeIr({ ticketId: 13, factoryId: 12, issued: t(-52), step: 'RECEIVED', stepAt: t(-20), lines: [lineOf(13)] });
  const irDeal21 = makeIr({ ticketId: 21, factoryId: 12, issued: t(-40), step: 'RECEIVED', stepAt: t(-9), lines: [lineOf(21)] });

  const rep = (u) => ({ id: u.id, name: u.name });
  const sample = (code, size, qty) => ({ code, size, qty, unit: 'ตร.ม.' });
  makeIr({ purpose: 'SAMPLE', note: 'ชุดตัวอย่างสำหรับโครงการคอนโดย่านพระราม 9', factoryId: 8, requester: rep(rep1), issued: t(-1), step: 'CONTACTED', stepAt: t(-1), wantedBy: t(25), lines: [sample('LEA-SLIM-3060-GR', '30x60 ซม.', 12)] });
  const irStock = makeIr({ purpose: 'STOCK', note: 'สต็อกคลังบางนา เติมกระเบื้องพื้น 60x60', factoryId: 1, requester: rep(rep2), issued: t(-3), step: 'CONTACTED', stepAt: t(-3), wantedBy: t(60), lines: [sample('PAN-ZERO-6060-WH', '60x60 ซม.', 320), sample('PAN-ZERO-6060-GY', '60x60 ซม.', 180)] });
  const irSample = makeIr({ purpose: 'SAMPLE', note: 'ตัวอย่างให้ผู้ออกแบบ สตูดิโอตัวอย่าง', factoryId: 2, requester: rep(rep1), issued: t(-14), step: 'ORDERED', stepAt: t(-9), wantedBy: t(40), lines: [sample('REF-STONE-3060-AN', '30x60 ซม.', 8)] });
  const irShowroomA = makeIr({ purpose: 'SHOWROOM', note: 'โชว์รูมสาขาบางนา เปลี่ยนมุมจัดแสดง', factoryId: 2, requester: rep(rep2), issued: t(-14), step: 'ORDERED', stepAt: t(-9), wantedBy: t(45), lines: [sample('REF-WOOD-2090-OK', '20x90 ซม.', 30)] });
  const irStockEq = makeIr({ purpose: 'STOCK', note: 'สต็อกกระเบื้องผนังห้องน้ำ', factoryId: 3, requester: rep(rep1), issued: t(-30), step: 'PICKED_UP', stepAt: t(-6), wantedBy: t(30), lines: [sample('EQU-WALL-1020-WH', '10x20 ซม.', 90), sample('EQU-WALL-1020-BL', '10x20 ซม.', 60)] });
  const irShowroomV = makeIr({ purpose: 'SHOWROOM', note: 'โชว์รูมสาขานนทบุรี', factoryId: 4, requester: rep(rep2), issued: t(-45), step: 'IN_TRANSIT', stepAt: t(-12), wantedBy: t(20), lines: [sample('VIV-CEMENT-6060-GY', '60x60 ซม.', 75)] });
  const irStockBode = makeIr({ purpose: 'STOCK', note: 'สต็อกกระเบื้องโมเสก', factoryId: 5, requester: rep(rep1), issued: t(-60), step: 'AWAITING_CUSTOMS', stepAt: t(-2), wantedBy: t(5), lines: [sample('BOD-MOSAIC-3030-MX', '30x30 ซม.', 48)] });

  makeRound({ irs: [irStock], step: 'CONTACTED', dates: [t(-3)], facts: { label: 'รอบ ธ.ค. สต็อกพื้น 60x60' } });
  makeRound({
    irs: [irSample, irShowroomA], step: 'ORDERED', dates: [t(-14), t(-9)],
    facts: { label: 'รอบ ธ.ค. ตัวอย่างและโชว์รูม' }, docs: [['PROFORMA', 'PI-REF-26118', t(-9)]],
  });
  makeRound({
    irs: [irStockEq], step: 'PICKED_UP', dates: [t(-30), t(-24), t(-6)],
    facts: { label: 'รอบ พ.ย. สต็อกผนัง', goodsReadyOn: t(-8), forwarder: 'ตัวแทนขนส่งตัวอย่าง จำกัด', etdPlannedOn: t(3) },
    docs: [['PROFORMA', 'PI-EQU-26077', t(-24)]],
  });
  makeRound({
    irs: [irShowroomV], step: 'IN_TRANSIT', dates: [t(-45), t(-38), t(-20), t(-12)],
    facts: {
      label: 'รอบ พ.ย. โชว์รูม', vessel: 'MV EXAMPLE STAR', voyage: '026E', forwarder: 'ตัวแทนขนส่งตัวอย่าง จำกัด', containerNos: 'EXMU1234567',
      port: 'แหลมฉบัง', goodsReadyOn: t(-20), etdPlannedOn: t(-13), etdActualOn: t(-12), etaOn: t(14),
    },
    docs: [['PROFORMA', 'PI-VIV-26064', t(-38)], ['INVOICE', 'INV-VIV-26211', t(-12)], ['BILL_OF_LADING', 'BL-EXM-00421', t(-12)]],
  });
  makeRound({
    irs: [irStockBode], step: 'AWAITING_CUSTOMS', dates: [t(-60), t(-52), t(-40), t(-34), t(-2)],
    facts: {
      label: 'รอบ ต.ค. สต็อกโมเสก', transportMode: 'AIR', vessel: 'TG-EX-901', voyage: 'AWB 217-55512340', forwarder: 'ตัวแทนขนส่งตัวอย่าง จำกัด',
      port: 'สุวรรณภูมิ', goodsReadyOn: t(-40), etdActualOn: t(-34), etaOn: t(-2), arrivedOn: t(-2),
    },
    docs: [['PROFORMA', 'PI-BOD-26031', t(-52)], ['INVOICE', 'INV-BOD-26140', t(-34)], ['BILL_OF_LADING', 'AWB-217-55512340', t(-34)], ['PACKING_LIST', 'PL-BOD-26140', t(-34)]],
  });
  makeRound({
    irs: [irDeal13], step: 'RECEIVED', dates: [t(-52), t(-48), t(-40), t(-30), t(-22), t(-20)],
    facts: {
      label: 'รอบ พ.ย. งาน PR-2026-0013', transportMode: 'LAND', vessel: 'ทะเบียน 70-0000', port: 'ด่านลาดกระบัง', goodsReadyOn: t(-32), etdActualOn: t(-30),
      etaOn: t(-22), arrivedOn: t(-22), customsReleasedOn: t(-20), grNumber: 'GR-69-0412', completePerInvoice: true,
    },
    docs: [['PROFORMA', 'PI-DUR-26052', t(-48)], ['INVOICE', 'INV-DUR-26098', t(-30)]],
  });
  makeRound({
    irs: [irDeal21], step: 'RECEIVED', dates: [t(-40), t(-36), t(-28), t(-18), t(-11), t(-9)],
    facts: {
      label: 'รอบ พ.ย. งาน PR-2026-0021', transportMode: 'LAND', vessel: 'ทะเบียน 71-0000', port: 'ด่านลาดกระบัง', goodsReadyOn: t(-20), etdActualOn: t(-18),
      etaOn: t(-11), arrivedOn: t(-11), customsReleasedOn: t(-9), grNumber: 'GR-69-0431', completePerInvoice: false,
      completeNote: 'แผ่นแตกเสียหายระหว่างขนส่ง 40 แผ่น เคลมกับโรงงานแล้ว',
    },
    docs: [['PROFORMA', 'PI-DUR-26060', t(-36)], ['INVOICE', 'INV-DUR-26131', t(-18)]],
    receipts: { [irDeal21.items[0].id]: 1960 },
  });

  // ── Warehouse outbound: delivery requests and trips ───────────────────────────────────────────────────────────
  const warehouseUser = db.users.find((u) => u.role === 'warehouse');
  const accountUser = db.users.find((u) => u.role === 'account');
  let requestId = 1;
  function makeDelivery({ ticketId, status, qty, requestedDate, pickup = false, price = null }) {
    const ticket = findTicketRaw(ticketId);
    const item = ticket.items[0];
    const roundNo = ctx.deliveryRequests.filter((r) => r.ticketId === ticketId).length + 1;
    const sentOn = t(-1);
    const total = price == null ? null : Math.round(qty * price * 1.07 * 100) / 100;
    const row = {
      id: requestId++, ticketId, roundNo, status, quotationId: null, note: null, untickedDocs: [],
      requestedByName: ticket.createdByName ?? null, sentAt: stamp(sentOn), requestedDate, customerPickup: pickup, collected: null,
      lines: [{ itemId: item.id, qty }],
    };
    if (['FORWARDED', 'INVOICED'].includes(status)) Object.assign(row, { forwardedByName: warehouseUser?.name ?? null, forwardedAt: stamp(t(-1), '14:00:00') });
    if (status === 'INVOICED') {
      row.invoice = {
        number: `IV69-${String(100 + row.id).padStart(4, '0')}`, date: t(-2), total, recordedAmount: 0, receiptId: null, attachmentId: null,
        invoicedByName: accountUser?.name ?? null, invoicedAt: stamp(t(-2), '11:00:00'), paymentState: null,
      };
    }
    ctx.deliveryRequests.push(row);
    return row;
  }
  makeDelivery({ ticketId: 21, status: 'SENT', qty: 1000, requestedDate: t(3) });
  makeDelivery({ ticketId: 14, status: 'FORWARDED', qty: 100, requestedDate: t(4) });
  makeDelivery({ ticketId: 13, status: 'INVOICED', qty: 300, requestedDate: t(5), price: 265 });
  makeDelivery({ ticketId: 6, status: 'INVOICED', qty: 200, requestedDate: t(2), pickup: true, price: 1200 });
  const planned = makeDelivery({ ticketId: 22, status: 'INVOICED', qty: 100, requestedDate: t(2), price: 250 });
  const done = makeDelivery({ ticketId: 23, status: 'INVOICED', qty: 50, requestedDate: t(-3), price: 300 });
  ctx.trips.push(
    {
      id: 1, deliveryDate: t(1), route: 'สายกรุงเทพตะวันออก', timeSlot: 'เช้า 09:00-12:00', vehicle: 'รถกระบะ 4 ล้อ (ตัวอย่าง)', note: null, status: 'OPEN',
      rows: [{ roundId: planned.id, state: 'PLANNED', at: Date.now() - 3600000 }],
    },
    {
      id: 2, deliveryDate: t(-3), route: 'สายนนทบุรี', timeSlot: 'บ่าย 13:00-16:00', vehicle: 'รถ 6 ล้อ (ตัวอย่าง)', note: null, status: 'DONE',
      rows: [{ roundId: done.id, state: 'DELIVERED', at: Date.now() - 3 * DAY }],
    },
  );

  // ── Commissions for the current payout month ──────────────────────────────────────────────────────────────────
  const month = `${today.slice(0, 7)}-01`;
  let commissionId = Math.max(0, ...db.commissions.map((c) => c.id)) + 1;
  let invoiceNo = 1;
  const user9 = db.users.find((u) => u.role === 'sales_manager');
  const user8 = db.users.find((u) => u.role === 'ceo');
  function commission({ ticketId = null, rep: owner, status, actual }) {
    const ticket = ticketId == null ? null : findTicketRaw(ticketId);
    const gross = ticket ? payableAmount(ticket) : actual;
    const id = commissionId++;
    const invoiceDate = t(-3 - invoiceNo);
    const approvedManager = ['MANAGER_APPROVED', 'APPROVED'].includes(status);
    const approvedCeo = status === 'APPROVED';
    const row = {
      id, sourceTicketId: ticketId, salesRepId: owner.id, salesRepName: owner.name, submittedById: accountUser?.id ?? null,
      kind: 'SALE', status, payrollMonth: month, actualReceived: gross, commissionableBase: Math.round((gross / 1.07) * 100) / 100,
      weightMultiplier: 1, approvedById: approvedCeo ? user8.id : null, approvedAt: approvedCeo ? nowIso : null,
      managerApprovedBy: approvedManager ? user9.id : null, managerApprovedByName: approvedManager ? user9.name : null, managerApprovedAt: approvedManager ? nowIso : null,
      ceoApprovedBy: approvedCeo ? user8.id : null, ceoApprovedByName: approvedCeo ? user8.name : null, ceoApprovedAt: approvedCeo ? nowIso : null,
      rejectedById: null, rejectedByName: null, rejectedAt: null, rejectionReason: null, cancellationOfId: null, cancellationReason: null,
      dealPayableAmountSnapshot: ticket ? gross : null, dealAmountMismatch: false, manualAmount: null, manualReason: null,
      createdAt: nowIso, updatedAt: nowIso,
      invoiceDetails: {
        id, invoiceNumber: `INV-${today.slice(0, 4)}-${today.slice(5, 7)}${String(invoiceNo++).padStart(3, '0')}`, invoiceDate, grossAmount: gross,
        bankFees: 0, suspenseVat: 0, transportFee: 0, cutFee: 0, shortfall: 0, withholdingTax: 0, overpayment: 0,
        invoiceAttachmentId: null, invoiceAttachmentFileName: null, createdAt: nowIso, updatedAt: nowIso,
      },
    };
    db.commissions.push(row);
  }
  commission({ ticketId: 24, rep: rep1, status: 'SUBMITTED' });
  commission({ rep: rep2, status: 'SUBMITTED', actual: 214000 });
  commission({ ticketId: 25, rep: rep2, status: 'MANAGER_APPROVED' });
  commission({ rep: rep1, status: 'MANAGER_APPROVED', actual: 168500 });
  commission({ rep: rep1, status: 'APPROVED', actual: 352000 });
  commission({ rep: rep2, status: 'APPROVED', actual: 126000 });

  // ── Self-service history for the personas linked to employee records ──────────────────────────────────────────
  const emp = (index) => db.employees[index];
  const hr = emp(20);
  const ceoEmp = emp(0);
  let leaveId = Math.max(0, ...db.leaveRequests.map((r) => r.id)) + 1;
  const leave = (o) => ({
    attachmentId: null, attachmentFileName: null, quotaRemainingBefore: null, quotaRemainingAfter: null, systemNote: null,
    reviewedById: null, reviewedByName: null, reviewedAt: null, reviewerNote: null, cancelledAt: null, startTime: null, endTime: null,
    paidDays: null, unpaidDays: null, purposeCode: null, emergencyFiling: false, createdAt: nowIso, updatedAt: nowIso, quotaYear: Number(today.slice(0, 4)), ...o,
  });
  const linked = [0, 30, 32, 31, 34, 35, 33];
  linked.forEach((index, n) => {
    const e = emp(index);
    const pastStart = weekdayOnOrBefore(t(-26 - n));
    const pastEnd = weekdayOnOrBefore(addDaysIso(pastStart, 1)) === pastStart ? pastStart : addDaysIso(pastStart, 1);
    const days = pastEnd === pastStart ? 1 : 2;
    db.leaveRequests.push(leave({
      id: leaveId++, employeeId: e.id, leaveTypeCode: 'VACATION', startDate: pastStart, endDate: pastEnd, totalDays: days,
      reason: 'พักผ่อนกับครอบครัว', status: 'APPROVED', quotaRemainingBefore: 6, quotaRemainingAfter: 6 - days,
      requestedById: e.id, requestedByName: e.nameTh, requestedAt: stamp(addDaysIso(pastStart, -14)),
      reviewedById: hr.id, reviewedByName: hr.nameTh, reviewedAt: stamp(addDaysIso(pastStart, -12)),
    }));
    if (index !== 0) {
      const upcoming = addDaysIso(weekdayOnOrBefore(t(10 + n)), 0);
      db.leaveRequests.push(leave({
        id: leaveId++, employeeId: e.id, leaveTypeCode: 'PERSONAL', startDate: upcoming, endDate: upcoming, totalDays: 1,
        reason: 'ติดต่อราชการ', status: 'SUBMITTED', quotaRemainingBefore: 7, quotaRemainingAfter: 6,
        requestedById: e.id, requestedByName: e.nameTh, requestedAt: stamp(t(-1)),
      }));
    }
    if (n % 2 === 1) {
      const sick = weekdayOnOrBefore(t(-12 - n));
      db.leaveRequests.push(leave({
        id: leaveId++, employeeId: e.id, leaveTypeCode: 'SICK', startDate: sick, endDate: sick, totalDays: 1,
        reason: 'ไข้หวัด พบแพทย์', status: 'APPROVED', quotaRemainingBefore: 30, quotaRemainingAfter: 29,
        requestedById: e.id, requestedByName: e.nameTh, requestedAt: stamp(sick),
        reviewedById: hr.id, reviewedByName: hr.nameTh, reviewedAt: stamp(addDaysIso(sick, 1)),
      }));
    }
  });

  let otId = Math.max(0, ...db.overtimeRequests.map((r) => r.id)) + 1;
  const overtime = (o) => ({
    plannedStartAt: null, plannedEndAt: null, actualMinutes: null, payableMinutes: null, calculationNote: null,
    managerApprovedBy: null, managerApprovedByName: null, managerApprovedAt: null, ceoApprovedBy: null, ceoApprovedByName: null, ceoApprovedAt: null,
    reviewedById: null, reviewedByName: null, reviewedAt: null, reviewerNote: null, cancelledAt: null, createdAt: nowIso, updatedAt: nowIso, ...o,
  });
  // OT history inside the page's default window (the last ~60 days), across every status. [employee index, manager index, rows]:
  // a row is [status, days ago, planned hours, reason]. The sales manager reports to nobody above, so no manager stage.
  const salesReasons = ['ออกพบลูกค้าที่ไซต์งานหลังเลิกงาน', 'จัดงานแสดงสินค้าที่โชว์รูมช่วงเย็น', 'ส่งมอบตัวอย่างให้ลูกค้าวันเสาร์', 'จัดทำใบเสนอราคาเร่งด่วนให้ลูกค้าโครงการ', 'ประชุมออนไลน์กับผู้ออกแบบนอกเวลา'];
  const otPlan = [
    [30, 0, [['SUBMITTED', 2, 2, salesReasons[3]], ['MANAGER_APPROVED', 9, 2, salesReasons[0]], ['APPROVED', 18, 3, salesReasons[1]], ['APPROVED', 33, 2, salesReasons[4]], ['REJECTED', 41, 4, salesReasons[2]]]],
    [32, 0, [['SUBMITTED', 3, 2, salesReasons[0]], ['MANAGER_APPROVED', 11, 3, salesReasons[2]], ['APPROVED', 20, 2, salesReasons[3]], ['APPROVED', 36, 3, salesReasons[1]], ['REJECTED', 47, 2, salesReasons[4]]]],
    [0, null, [['SUBMITTED', 4, 2, 'สรุปยอดขายและเตรียมเอกสารประชุมผู้บริหาร'], ['APPROVED', 15, 3, 'ประชุมทีมขายนอกเวลาปิดยอดประจำเดือน'], ['APPROVED', 30, 2, 'เจรจาลูกค้าโครงการหลังเลิกงาน'], ['REJECTED', 44, 2, 'งานเอกสารที่เลื่อนได้ในเวลาทำงาน']]],
    [34, 12, [['SUBMITTED', 3, 2, 'ติดตามตู้สินค้าที่ท่าเรือนอกเวลา'], ['APPROVED', 17, 3, 'ตรวจเอกสารนำเข้าก่อนกำหนดส่งตัวแทนขนส่ง'], ['MANAGER_APPROVED', 8, 2, 'ประสานงานโรงงานต่างประเทศต่างเวลา']]],
    [35, 15, [['SUBMITTED', 2, 2, 'ปิดบัญชีและกระทบยอดรับเงินประจำสัปดาห์'], ['APPROVED', 21, 3, 'จัดทำใบวางบิลลูกค้าก่อนรอบเก็บเงิน'], ['REJECTED', 38, 2, 'งานเอกสารที่ไม่เร่งด่วน']]],
    [31, 5, [['SUBMITTED', 3, 3, 'จัดเรียงสินค้าเข้าคลังหลังรถนำเข้ามาถึง'], ['APPROVED', 14, 3, 'ขนย้ายสินค้าขึ้นรถส่งลูกค้าช่วงเย็น'], ['MANAGER_APPROVED', 26, 2, 'ตรวจนับสต็อกก่อนปิดเดือน']]],
    [33, 5, [['SUBMITTED', 4, 2, 'ตรวจคุณภาพกระเบื้องล็อตใหม่หลังเลิกงาน'], ['APPROVED', 19, 2, 'ตรวจสินค้าเคลมก่อนส่งกลับโรงงาน'], ['APPROVED', 40, 3, 'ตรวจรับสินค้าจากโรงงานนอกเวลา']]],
  ];
  // Rows inside the CURRENT calendar month, whatever today is (the page opens on the 1st to the end of this month): the 1st,
  // the day before today, today and two planned days later this month (clamped to month end). Only dates already past can be decided.
  const monthStart = `${today.slice(0, 7)}-01`;
  const monthEnd = addDaysIso(`${addDaysIso(monthStart, 32).slice(0, 7)}-01`, -1);
  const clampMonth = (day) => (day > monthEnd ? monthEnd : day);
  const monthRows = (mgr) => [
    [monthStart < today ? 'APPROVED' : 'SUBMITTED', 0, 2, 'ประชุมทีมนอกเวลาเตรียมงานต้นเดือน', monthStart],
    [addDaysIso(today, -1) >= monthStart ? (mgr ? 'MANAGER_APPROVED' : 'REJECTED') : 'SUBMITTED', 0, 2, 'ติดตามงานลูกค้าหลังเลิกงาน', addDaysIso(today, -1) >= monthStart ? addDaysIso(today, -1) : today],
    ['SUBMITTED', 0, 2, 'เตรียมเอกสารส่งมอบงานวันนี้', today],
    ['SUBMITTED', 0, 3, 'เตรียมงานแสดงสินค้าและส่งมอบตัวอย่างล่วงหน้า', clampMonth(addDaysIso(today, 5))],
    ['SUBMITTED', 0, 2, 'นัดลูกค้าที่ไซต์งานนอกเวลา', clampMonth(addDaysIso(today, 10))],
  ];
  otPlan.forEach(([index, managerIndex, rows]) => {
    const e = emp(index);
    const mgr = managerIndex == null ? null : emp(managerIndex);
    rows.concat(monthRows(mgr)).forEach(([status, ago, hours, reason, date]) => {
      const day = date ?? weekdayOnOrBefore(t(-ago));
      const minutes = hours * 60;
      const done = ['APPROVED'].includes(status);
      const managed = ['MANAGER_APPROVED', 'APPROVED'].includes(status) && mgr;
      db.overtimeRequests.push(overtime({
        id: otId++, employeeId: e.id, workDate: day, plannedStartAt: stamp(day, '18:00:00'), plannedEndAt: stamp(day, `${String(18 + hours).padStart(2, '0')}:00:00`),
        plannedMinutes: minutes, actualMinutes: done ? minutes + 5 : null, payableMinutes: done ? Math.round((minutes + 5) * 1.5) : null, dayType: 'WORKDAY',
        reason, status, requestedById: e.id, requestedByName: e.nameTh, requestedAt: stamp(day < today ? day : today, '08:30:00'),
        ...(managed ? { managerApprovedBy: mgr.id, managerApprovedByName: mgr.nameTh, managerApprovedAt: stamp(addDaysIso(day, 1)) } : {}),
        ...(done ? { ceoApprovedBy: ceoEmp.id, ceoApprovedByName: ceoEmp.nameTh, ceoApprovedAt: stamp(addDaysIso(day, 2)) } : {}),
        ...(status === 'REJECTED' ? { reviewedById: ceoEmp.id, reviewedByName: ceoEmp.nameTh, reviewedAt: stamp(addDaysIso(day, 2)), reviewerNote: 'ไม่อนุมัติ งานนี้ทำในเวลาทำงานปกติได้' } : {}),
      }));
    });
  });

  // Welfare / special-money requests for the sales rep (both inside the page's default view).
  let welfareId = Math.max(0, ...db.specialMoneyRequests.map((r) => r.id)) + 1;
  const welfare = (o) => ({
    eventEndDate: null, receiptDate: null, approvedAmount: null, detail: {}, payrollMonth: null, capOverrideReason: null,
    managerApprovedBy: null, managerApprovedAt: null, ceoApprovedBy: null, ceoApprovedAt: null, reviewedById: null, reviewedAt: null,
    reviewerNote: null, cancelledAt: null, createdAt: nowIso, updatedAt: nowIso, policyVersion: 1, ...o,
  });
  const salesRep = emp(30);
  db.specialMoneyRequests.push(
    welfare({
      id: welfareId++, employeeId: salesRep.id, requestType: 'MEDICAL', eventDate: monthStart, receiptDate: monthStart, quantity: 1, requestedAmount: 1500,
      payrollBucket: 'NON_TAXABLE', reason: 'ค่ารักษาพยาบาลตรวจสุขภาพประจำปี', status: 'SUBMITTED', requestedById: salesRep.id, requestedAt: stamp(t(-10)),
    }),
    welfare({
      id: welfareId++, employeeId: salesRep.id, requestType: 'TRAVEL_PER_DIEM', eventDate: monthStart, eventEndDate: monthStart, quantity: 1, requestedAmount: 400,
      approvedAmount: 400, payrollBucket: 'PER_DIEM', reason: 'เดินทางพบลูกค้าโครงการต่างจังหวัด',
      detail: { destination: 'DOMESTIC', province: 'เชียงใหม่', role: 'sales' }, status: 'APPROVED', payrollMonth: `${addDaysIso(today, 31).slice(0, 7)}-01`,
      requestedById: salesRep.id, requestedAt: stamp(t(-26)), managerApprovedBy: ceoEmp.id, managerApprovedAt: stamp(t(-25)),
      ceoApprovedBy: ceoEmp.id, ceoApprovedAt: stamp(t(-24)), reviewedById: ceoEmp.id, reviewedAt: stamp(t(-24)),
    }),
  );

  let correctionId = Math.max(0, ...db.attendanceCorrectionRequests.map((r) => r.id)) + 1;
  const correctionDay = weekdayOnOrBefore(t(-4));
  db.attendanceCorrectionRequests.push({
    id: correctionId++, employeeId: emp(30).id, workDate: correctionDay, correctionType: 'CHECK_IN', requestedCheckIn: stamp(correctionDay, '08:25:00'),
    requestedCheckOut: null, reason: 'สแกนนิ้วตอนเข้างานไม่ติด แจ้งหัวหน้าไว้แล้ว', status: 'SUBMITTED', requestedById: emp(30).id,
    requestedAt: stamp(addDaysIso(correctionDay, 1), '09:00:00'), reviewedById: null, reviewedAt: null, reviewerNote: null, cancelledAt: null,
    createdAt: nowIso, updatedAt: nowIso,
  });

  // ── HR registers ─────────────────────────────────────────────────────────────────────────────────────────────
  [[3, 'WARNING_LETTER', 'หนังสือยินยอมหักค่าปรับตามหนังสือเตือน เลขที่ HR-CS-001'], [8, 'CUSTOMER_RETURN', 'หนังสือยินยอมหักค่าสินค้าคืน เลขที่ HR-CS-002'],
    [19, 'OTHER_PRETAX', 'หนังสือยินยอมหักเงินสะสมสวัสดิการ เลขที่ HR-CS-003']].forEach(([index, kind, reference]) => {
    const e = emp(index);
    db.deductionConsents.push({
      id: db.deductionConsentSeq++, employeeId: e.id, employeeCode: e.code, employeeName: e.nameTh, deductionKind: kind, recordedById: hr.id, recordedAt: nowIso,
      consentOnFile: true, consentDocumentReference: reference, consentDate: t(-40), notes: null, updatedById: hr.id, updatedAt: nowIso,
    });
  });

  db.leavePolicyDocuments.push({
    documentId: db.leavePolicyDocumentSeq++, fileName: 'ประกาศนโยบายการลา-ตัวอย่าง.pdf', mimeType: 'application/pdf', fileSize: 640,
    effectiveFrom: `${today.slice(0, 4)}-01-01`, uploadedAt: new Date(`${today.slice(0, 4)}-01-02T03:00:00Z`).toISOString(),
    content: new Blob(['%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF'], { type: 'application/pdf' }),
  });

  // ── Express receipt import (one past upload, matched and unmatched rows) ──────────────────────────────────────────
  ctx.receiptImports.push({
    importId: 1, fileName: 'express-receipts-ตัวอย่าง.csv', uploadedAt: stamp(t(-3), '16:20:00'), uploadedByName: accountUser?.name ?? null,
    totalRows: 9, matched: 5, matchedAmount: 468250, possibleManualDuplicates: 0, duplicates: 1, duplicateAmount: 15000,
    unmatched: 3, unmatchedAmount: 96300, nonCash: 0, invalid: 0, failed: 0,
  });
  [
    ['RE69-0881', 28500, 'หจก. ตัวอย่าง การช่าง', 'NO_CANDIDATE', null, -4],
    ['RE69-0884', 41800, 'บริษัท วัสดุตัวอย่าง จำกัด', 'NO_CANDIDATE', 'QT69-0000', -4],
    ['RE69-0886', 26000, 'ร้านตัวอย่าง วัสดุ', 'AMBIGUOUS', null, -3],
  ].forEach(([docNo, amount, customerName, reason, reference, offset], i) => {
    ctx.receiptImportRows.push({
      rowId: i + 1, importId: 1, line: i + 2, docNo, docType: 'RE', docDate: t(offset), customerName, amount, reference, reason,
      status: 'UNMATCHED', resolvedTicketId: null, managerFlaggedAt: null, suggestedReceiptId: null,
    });
  });

  // A second order (ออเดอร์เพิ่ม) under PR-…-0013, so the phone's order chips and the project card have something to show.
  const root = findTicketRaw(13);
  if (root && !db.tickets.some((x) => x.parentTicketId === root.id && x.childKind === 'ADD_ON')) {
    const stage = stamp(t(-1));
    db.tickets.unshift({
      ...structuredClone({ ...root, events: [], items: [], quotations: [], quotation: null }),
      id: Math.max(...db.tickets.map((x) => x.id)) + 1, code: `${root.code}-2`, parentTicketId: root.id, childKind: 'ADD_ON',
      status: 'draft', paymentStatus: null, fulfillmentStatus: null, lifecycle: 'ACTIVE', lostReason: null, lostAt: null,
      quotationOnly: true, orderConfirmedQuotationId: null, salesStage: 'ORDER_RECEIVED', stageUpdatedAt: stage,
      createdAt: t(-2), updatedAt: t(-1), closedAt: null, estimatedValue: null, importedValue: null, expectedQuarter: null,
      buyerName: null, pauseReturnOn: null, lastFollowUpAt: null,
      quotations: [{ id: 9901, docStatus: 'ACCEPTED', totalAmount: 37450, recipientType: 'BUYER', issuedAt: stage, acceptedAt: stage }],
      events: [],
    });
  }

  // งานเก่า (spec 0036): a few made up งาน that finished in earlier quarters, so the quarter stepper, the งานเก่า groups
  // and the search over every period have something to show. Bare rows: no documents ride on them.
  if (root && !db.tickets.some((x) => String(x.code).startsWith('PR-OLD-'))) {
    [
      ['คอนโด ตัวอย่าง ริเวอร์วิว', 'บริษัท ตัวอย่าง ริเวอร์วิว จำกัด', -100, 'COMPLETED', 412000],
      ['โรงแรม ตัวอย่าง ซีไซด์', 'บริษัท ตัวอย่าง ซีไซด์ จำกัด', -128, 'COMPLETED', 1280000],
      ['อาคารสำนักงาน ตัวอย่าง ทาวเวอร์', 'บริษัท ตัวอย่าง ทาวเวอร์ จำกัด', -155, 'CLOSED_LOST', 760000],
      ['บ้านเดี่ยว ตัวอย่าง การ์เด้น', 'คุณตัวอย่าง การ์เด้น', -205, 'COMPLETED', 96500],
      ['ร้านอาหาร ตัวอย่าง เทอเรซ', 'บริษัท ตัวอย่าง เทอเรซ จำกัด', -290, 'COMPLETED', 233000],
    ].forEach(([title, customerName, offset, lifecycle, value], i) => {
      const done = stamp(t(offset));
      const lost = lifecycle === 'CLOSED_LOST';
      db.tickets.push({
        ...structuredClone({ ...root, events: [], items: [], quotations: [], quotation: null }),
        id: Math.max(...db.tickets.map((x) => x.id)) + 1, code: `PR-OLD-${String(i + 1).padStart(4, '0')}`,
        title, customerName, projectId: null, parentTicketId: null, childKind: null,
        status: 'closed', lifecycle, salesStage: lost ? 'NEGOTIATION' : 'CLOSED_PAID',
        paymentStatus: lost ? null : 'FULLY_PAID', fulfillmentStatus: lost ? null : 'FULLY_DELIVERED',
        lostReason: lost ? 'PRICE' : null, lostAt: lost ? done : null,
        quotationOnly: false, orderConfirmedQuotationId: null, stageUpdatedAt: done,
        createdAt: t(offset - 60), updatedAt: t(offset), closedAt: lost ? null : done,
        estimatedValue: value, importedValue: null, expectedQuarter: null, buyerName: null, pauseReturnOn: null,
        lastFollowUpAt: null, nextFollowUpAt: null,
        quotations: lost ? [] : [{ id: 9910 + i, docStatus: 'ACCEPTED', totalAmount: value, recipientType: 'BUYER', issuedAt: done, acceptedAt: done }],
        events: [],
      });
    });
  }

  return {
    importRequestSeq: irId, shipmentRoundSeq: roundId, shipmentLotSeq: lotId, shipmentDocSeq: docId, noProjectDocSeq: noProjectSeq,
    deliveryRequestSeq: requestId, receiptImportSeq: 2, receiptRowSeq: 4,
  };
}

/** Canned CEO activity log (audit / system events) for the chosen range: the same few rows on the
 * range's last day, so any date the page picks reads like a normal day. Row shapes follow the two /api/activity-log
 * endpoints (hr.audit_log, background-job and error events). */
export function mockActivityLog(employees, { from, to } = {}) {
  const day = to || from || new Date().toISOString().slice(0, 10);
  const at = (time) => `${day}T${time}+07:00`;
  const people = [1, 2, 7, 13, 16, 20].map((i) => employees[i]).filter(Boolean);
  const who = (e) => ({ employeeId: e.id, name: e.nameTh, employeeCode: e.code });
  const actions = [
    ['LOGIN', null], ['SUBMIT_LEAVE_REQUEST', 'ใบลาพักร้อน'], ['APPROVE_LEAVE_REQUEST', 'ใบลาพักร้อน'], ['SUBMIT_OVERTIME_REQUEST', 'โอที 2 ชั่วโมง'],
    ['MANAGER_APPROVE_OVERTIME_REQUEST', 'โอที 2 ชั่วโมง'], ['SUBMIT_COMMISSION', 'ค่าคอมมิชชั่นเดือนนี้'], ['MANAGER_APPROVE_COMMISSION', 'ค่าคอมมิชชั่นเดือนนี้'],
    ['REJECT_ATTENDANCE_CORRECTION_REQUEST', 'แก้ไขเวลาทำงาน'],
  ];
  const clock = (i, step, minute) => `${String(9 + Math.floor(i / 2)).padStart(2, '0')}:${String(minute + i * step).padStart(2, '0')}:00`;
  const audit = actions.map(([action, subjectName], i) => ({
    id: i + 1, at: at(clock(i, 6, 5)), ...who(people[i % people.length]), action, subjectName, entity: 'request', entityId: 100 + i,
  }));
  const events = [
    { id: 1, at: at('02:00:03'), kind: 'JOB', level: 'INFO', logger: 'th.co.glr.hr.attendance.AttendanceRollupJob', message: 'สรุปเวลาทำงานประจำวันเสร็จสิ้น 28 คน', durationMs: 1840 },
    { id: 2, at: at('06:30:00'), kind: 'JOB', level: 'INFO', logger: 'th.co.glr.hr.mail.WeeklyDigestJob', message: 'ส่งอีเมลสรุปประจำสัปดาห์ 12 ฉบับ', durationMs: 5210 },
    { id: 3, at: at('11:42:17'), kind: 'LOG', level: 'WARN', logger: 'th.co.glr.hr.attendance.DeviceSyncService', message: 'เครื่องสแกนคลังสินค้าตอบสนองช้า ลองใหม่อีกครั้งสำเร็จ', durationMs: null },
    {
      id: 4, at: at('14:05:44'), kind: 'LOG', level: 'ERROR', logger: 'th.co.glr.hr.mail.MailSender', message: 'ส่งอีเมลแจ้งเตือนไม่สำเร็จ จะลองใหม่ในรอบถัดไป',
      exceptionType: 'MailSendException', exceptionMessage: 'เชื่อมต่อเซิร์ฟเวอร์อีเมลไม่ได้ (ตัวอย่าง)', firstFrame: 'at MailSender.send(MailSender.java:88)', durationMs: null,
    },
    {
      id: 5, at: at('14:32:08'), kind: 'UI', level: 'ERROR', logger: '/tickets/:id', message: "Cannot read properties of undefined (reading 'paidAmount')",
      exceptionType: 'TypeError', firstFrame: 'DealPaymentsTab-C4x9.js:1:18234', durationMs: null, pagePath: '/tickets/13', appVersion: '2.79.0',
      userAgent: 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/143.0 Mobile Safari/537.36', viewport: '390x844',
      employeeCode: people[1]?.code, employeeName: people[1]?.nameTh, feedbackId: null,
    },
  ];
  return { audit, events };
}
