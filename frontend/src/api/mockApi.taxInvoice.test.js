import { describe, expect, it } from 'vitest';
import { addLiveDirectQuotationForTests, api, patchDealQuotationForTests, patchTicketForTests, receiptSourceForTests } from './mockApi.js';

// DeliveryRequestService#confirmInvoice's twin: the issuer is a per-person grant (qc here), a confirm records no money, a second confirm is a 409, and the warehouse never reads the invoice total.
const login = (email) => api.auth.login({ email, password: 'demo1234' });
const pdf = (name) => new File(['%PDF-'], name, { type: 'application/pdf' });

// Deal 18 starts as an old deal (stage before ORDER_RECEIVED), which a first request would mark pre-portal and ask a deposit
// of. These tests are about the invoice, so the deal is first made an already-confirmed one.
async function confirmedDeal18() {
  await login('sales@glr.co.th');
  const { ticket } = await api.tickets.get(18);
  if (ticket.events.some((e) => e.kind === 'DEAL_PROMOTED_FROM_QUOTATION')) return;
  patchTicketForTests(18, { salesStage: 'DELIVERY_SCHEDULING', events: [...ticket.events, { id: 99018, kind: 'DEAL_PROMOTED_FROM_QUOTATION', createdAt: '2026-11-01T03:00:00.000Z' }] });
}

const pickBuyer = (rid) => api.deliveryRequests.update(rid, { invoiceCustomerId: 5, invoiceCustomerSource: 'DEAL' });

// An editable round on deal 18 whatever ran before: an open draft, else a sent one forwarded and sent back by the
// issuer, else a new draft. So a test that needs one passes when run alone (PR #1473 review).
async function editableRound18() {
  await confirmedDeal18();
  await login('sales@glr.co.th');
  const listed = await api.deliveryRequests.list(18);
  const editable = listed.rounds.find((r) => ['DRAFT', 'RETURNED'].includes(r.status));
  if (editable) return editable;
  const sent = listed.rounds.find((r) => ['SENT', 'FORWARDED'].includes(r.status));
  if (!sent) return (await api.deliveryRequests.createDraft(18, { quotationId: listed.approvedQuotations[0].id })).round;
  if (sent.status === 'SENT') { await login('warehouse@glr.co.th'); await api.deliveryRequests.forward(sent.id); }
  await login('qc@glr.co.th');
  await api.deliveryRequests.sendBackForwarded(sent.id, { reason: 'แก้ชื่อ' });
  await login('sales@glr.co.th');
  return (await api.deliveryRequests.list(18)).rounds.find((r) => r.id === sent.id);
}

describe('mockApi delivery rounds — tax invoice', () => {
  it('refuses a delivery with no invoice and no note (the server\'s NO_INVOICE_NOTE_REQUIRED)', async () => {
    await confirmedDeal18();
    const items = (await api.tickets.get(18)).ticket.items;
    await expect(api.tickets.recordDelivery(18, { source: 'WAREHOUSE', lines: [{ itemId: items[0].id, qty: 1 }], noInvoiceNote: '  ' }))
      .rejects.toThrow('กรุณาระบุหมายเหตุหรือเลขอ้างอิง');
  });

  // First, while deal 18 has no round yet: createDraft hands back an open round, and the next test sends it.
  it('a refused update writes nothing, the pick included (PR #1473 review)', async () => {
    await confirmedDeal18();
    await login('sales@glr.co.th');
    const first = await api.deliveryRequests.list(18);
    const { round } = await api.deliveryRequests.createDraft(18, { quotationId: first.approvedQuotations[0].id });
    expect(round.status).toBe('DRAFT');
    await expect(api.deliveryRequests.update(round.id, { invoiceCustomerId: 5, invoiceCustomerSource: 'DEAL', requestedDate: '2000-01-01' }))
      .rejects.toThrow('วันที่ต้องการให้ส่งต้องไม่เป็นวันย้อนหลัง');
    const after = (await api.deliveryRequests.list(18)).rounds.find((r) => r.id === round.id);
    expect(after.invoiceCustomerId).toBeNull();
  });

  it('confirms once, for the grant holder only, records no money and hands the proof to account', async () => {
    await confirmedDeal18();
    patchTicketForTests(18, { quotations: [{ id: 999, docStatus: 'ACCEPTED', totalAmount: 100, issuedAt: '2026-11-01' }] });
    await login('sales@glr.co.th');
    const first = await api.deliveryRequests.list(18);
    const { round } = await api.deliveryRequests.createDraft(18, { quotationId: first.approvedQuotations[0].id });
    await pickBuyer(round.id);
    await api.deliveryRequests.send(round.id, { systemDocs: [] });
    await login('warehouse@glr.co.th');
    await api.deliveryRequests.forward(round.id);
    expect((await api.deliveryRequests.list(18)).rounds[0].viewer.canIssue).toBe(true); // the warehouse manager may issue too (request #141)

    await login('sales@glr.co.th');
    await expect(api.deliveryRequests.attachTaxInvoice(round.id, pdf('IV2611-0042.pdf'))).rejects.toThrow('ไม่มีสิทธิ์');
    await login('qc@glr.co.th');
    const listed = await api.deliveryRequests.list(18);
    expect(listed.rounds[0].viewer.canIssue).toBe(true);
    expect(listed.approvedQuotations).toEqual([]);
    const up = await api.deliveryRequests.attachTaxInvoice(round.id, pdf('IV2611-0042.pdf'));
    expect(up.readOk).toBe(true);
    // The mock cannot read a PDF: a file named "other-buyer" stands for one that names someone else (spec 0014, AC-9).
    expect(up.buyerMismatch).toBeNull();
    const warned = await api.deliveryRequests.attachTaxInvoice(round.id, pdf('IV2611-0042-other-buyer.pdf'));
    expect(warned.buyerMismatch).toMatchObject({ pdfName: expect.any(String), pdfTaxId: expect.any(String), roundName: expect.any(String) });
    expect(up.read.invoiceNumber).toBe('IV2611-0042');
    expect((await api.deliveryRequests.attachTaxInvoice(round.id, pdf('scan.pdf'))).readOk).toBe(false);

    // The order's invoices together never exceed what it is worth; the refusal says what is left.
    await expect(api.deliveryRequests.confirmInvoice(round.id, { invoiceNumber: 'IV2611-0042', invoiceDate: '2026-11-19', total: 120 }))
      .rejects.toThrow('ออกใบกำกับได้อีกไม่เกิน ฿100.00');
    const body = { invoiceNumber: 'IV2611-0042', invoiceDate: '2026-11-19', total: 100 };
    // PAID with a proof becomes a waiting slip for account; the confirm itself records nothing.
    await api.deliveryRequests.attachPaymentProof(round.id, pdf('slip.pdf'), round.invoiceIssuance);
    // A refused replacement leaves the first proof in place.
    await expect(api.deliveryRequests.attachPaymentProof(round.id, new File(['x'], 'slip.exe'), round.invoiceIssuance)).rejects.toThrow('รองรับเฉพาะไฟล์');
    await expect(api.deliveryRequests.attachPaymentProof(round.id)).rejects.toThrow('กรุณาแนบไฟล์');
    await expect(api.deliveryRequests.confirmInvoice(round.id, { ...body, paymentState: 'NOPE' })).rejects.toThrow('สถานะการชำระเงินไม่ถูกต้อง');
    const done = (await api.deliveryRequests.confirmInvoice(round.id, { ...body, paymentState: 'PAID' })).round;
    expect(done.status).toBe('INVOICED');
    expect(done.invoice.recordedAmount).toBe(0);
    expect(done.invoice.slipSent).toBe(true);
    expect((await api.paymentSlips.list({ ticketId: 18 })).slips).toMatchObject([{ status: 'PENDING', amount: 100, transferDate: '2026-11-19' }]);
    expect(done.invoice.paymentState).toBe('PAID');
    expect(done.files.filter((f) => f.kind === 'PAYMENT_PROOF').map((f) => f.fileName)).toEqual(['slip.pdf']);
    const issued = (await api.deliveryRequests.issued()).items;
    expect(issued[0]).toMatchObject({ roundId: round.id, invoiceNumber: 'IV2611-0042', invoiceTotal: 100, paymentState: 'PAID', canVoid: true });
    expect(done.viewer.canVoid).toBe(true);
    const swapped = await api.deliveryRequests.replaceInvoiceFile(round.id, pdf('right.pdf'), issued[0].attachmentId, 'ไฟล์ผิดคน');
    expect(swapped.buyerMismatch).toBeNull();
    expect((await api.deliveryRequests.issued()).items[0].fileName).toBe('right.pdf');
    await expect(api.deliveryRequests.replaceInvoiceFile(round.id, pdf('again.pdf'), issued[0].attachmentId, 'ไฟล์ผิดคน')).rejects.toThrow('ถูกเปลี่ยนไปแล้ว');
    await expect(api.deliveryRequests.confirmInvoice(round.id, body)).rejects.toThrow('ถูกดำเนินการแล้ว');

    // Account (in scope) may read non-draft rounds and void; a rep may not void; import never sees money or files.
    await login('sales@glr.co.th');
    await expect(api.deliveryRequests.issued()).rejects.toThrow('ไม่มีสิทธิ์');
    await expect(api.deliveryRequests.voidInvoice(round.id, { reason: 'x' })).rejects.toThrow('ไม่มีสิทธิ์');
    await login('qc@glr.co.th');
    await expect(api.deliveryRequests.voidInvoice(round.id, { reason: ' ' })).rejects.toThrow('ระบุเหตุผล');
    const voided = (await api.deliveryRequests.voidInvoice(round.id, { reason: 'พิมพ์ยอดผิด' })).round;
    expect(voided.status).toBe('FORWARDED');
    expect(voided.invoice).toBeNull();
    // Spec 0030: the cancelled list keeps the invoice, and the queue row says it was cancelled before.
    expect((await api.deliveryRequests.cancelled({ q: 'iv2611-0042' })).items).toMatchObject([{ roundId: round.id, invoiceNumber: 'IV2611-0042', invoiceTotal: 100, reason: 'พิมพ์ยอดผิด', paymentState: 'SLIP_PENDING' }]);
    expect((await api.deliveryRequests.awaitingInvoice()).items.find((i) => i.roundId === round.id).facts.voidedBefore).toBe(true);
    expect(await api.deliveryRequests.invoiceCounts({ q: 'IV2611-0042' })).toMatchObject({ waiting: 0, issued: 0, cancelled: 1 });
    expect(voided.files.some((f) => f.kind === 'PAYMENT_PROOF')).toBe(false);
    expect((await api.paymentSlips.list({ ticketId: 18 })).slips).toMatchObject([{ status: 'WITHDRAWN' }]);
    // An upload begun before the void is refused.
    await expect(api.deliveryRequests.attachPaymentProof(round.id, pdf('late.pdf'), round.invoiceIssuance)).rejects.toThrow('มีการยกเลิกใบกำกับ');
    expect(voided.invoiceIssuance).toBe(round.invoiceIssuance + 1);
    await login('sales@glr.co.th');
    expect((await api.tickets.listPayments(18)).items).toHaveLength(0);
    await login('qc@glr.co.th');
    // The number is free again: confirm anew.
    await api.deliveryRequests.confirmInvoice(round.id, body);
    await login('warehouse@glr.co.th');
    expect((await api.deliveryRequests.list(18)).rounds[0].invoice.total).toBe(100); // the warehouse reads the invoice total (spec 0023), nothing else of money
    expect((await api.deliveryRequests.list(18)).rounds[0].invoice.paymentState).toBeNull();
  });

  it('refuses a delivery that over-covers its invoiced round (per-round cap)', async () => {
    await login('sales@glr.co.th');
    const round = (await api.deliveryRequests.list(18)).rounds.find((r) => r.status === 'INVOICED');
    const line = round.lines[0];
    await expect(api.tickets.recordDelivery(18, { source: 'WAREHOUSE', deliveryRequestId: round.id, lines: [{ itemId: line.itemId, qty: Number(line.coveredQty) + 1 }] }))
      .rejects.toThrow('จำนวนเกินที่คำขอนี้ครอบคลุม');
  });

  it('lets the LATEST invoiced round be voided beside another forwarded round (no jam), and import can never issue', async () => {
    // Ticket 18 already carries the test above (one invoiced round of 100): the order is now worth 1,000.
    patchTicketForTests(18, { quotations: [{ id: 998, docStatus: 'ACCEPTED', totalAmount: 1000, issuedAt: '2026-11-01' }] });
    const moreToCover = async () => {
      await login('sales@glr.co.th');
      const items = (await api.tickets.get(18)).ticket?.items ?? (await api.tickets.get(18)).items ?? [];
      patchTicketForTests(18, { items: items.map((i) => ({ ...i, qty: Number(i.qty) * 2 })) });
    };
    const forwarded = async () => {
      await moreToCover();
      const quotationId = (await api.deliveryRequests.list(18)).approvedQuotations[0].id;
      const { round } = await api.deliveryRequests.createDraft(18, { quotationId });
      await pickBuyer(round.id);
      await api.deliveryRequests.send(round.id, { systemDocs: [] });
      await login('warehouse@glr.co.th');
      await api.deliveryRequests.forward(round.id);
      return round;
    };
    const paymentCount = async () => { await login('sales@glr.co.th'); return ((await api.tickets.listPayments(18)).items).length; };
    const r1 = await forwarded();
    await login('qc@glr.co.th');
    await api.deliveryRequests.attachTaxInvoice(r1.id, pdf('IV2611-0101.pdf'));
    const typo = { invoiceNumber: 'IV2611-0101', invoiceDate: '2026-11-19', total: 800 }; // should have been 500
    await api.deliveryRequests.confirmInvoice(r1.id, typo);
    const withTypo = await paymentCount();
    const r2 = await forwarded();
    await login('qc@glr.co.th');
    await api.deliveryRequests.attachTaxInvoice(r2.id, pdf('IV2611-0102.pdf'));
    const second = { invoiceNumber: 'IV2611-0102', invoiceDate: '2026-11-19', total: 300 };
    await expect(api.deliveryRequests.confirmInvoice(r2.id, second)).rejects.toThrow('ออกใบกำกับได้อีกไม่เกิน');
    // r1 is the latest invoiced round and r2 only waits: the void works, then both confirm.
    await api.deliveryRequests.voidInvoice(r1.id, { reason: 'พิมพ์ยอดผิด' });
    expect(await paymentCount()).toBe(withTypo); // the invoice recorded nothing, so the void removes nothing
    await login('qc@glr.co.th');
    await api.deliveryRequests.confirmInvoice(r1.id, { ...typo, total: 500 });
    expect((await api.deliveryRequests.confirmInvoice(r2.id, second)).round.status).toBe('INVOICED');
    // Now r1 is not the latest any more: the reason is shown and the void refused.
    const shown = (await api.deliveryRequests.list(18)).rounds;
    expect(shown.find((r) => r.id === r1.id).viewer).toMatchObject({ canVoid: false, voidBlockedReason: expect.stringContaining(`คำขอส่งของ ครั้งที่ ${r2.roundNo}`) });
    await expect(api.deliveryRequests.voidInvoice(r1.id, { reason: 'ยอดผิด' })).rejects.toThrow('เฉพาะใบกำกับที่ยืนยันล่าสุด');
    // The latest invoice cannot be voided once money was recorded after it, nor once the deal is confirmed paid in full.
    await login('account@glr.co.th');
    await api.finance.recordPayment(18, { kind: 'BALANCE', amount: 1, allowOverpayment: true, note: 'ทดสอบ', confirmPossibleDuplicate: true });
    await login('qc@glr.co.th');
    await expect(api.deliveryRequests.voidInvoice(r2.id, { reason: 'ยอดผิด' })).rejects.toThrow('มีการบันทึกรับเงินหลังใบกำกับนี้แล้ว');
    patchTicketForTests(18, { paymentStatus: 'FULLY_PAID' });
    expect((await api.deliveryRequests.list(18)).rounds.find((r) => r.id === r2.id).viewer.voidBlockedReason).toContain('ชำระครบแล้ว');
    patchTicketForTests(18, { paymentStatus: 'DEPOSIT_PAID' });
    await login('import@glr.co.th');
    await expect(api.deliveryRequests.voidInvoice(r2.id, { reason: 'ยอดผิด' })).rejects.toThrow('บทบาทนำเข้าไม่สามารถออกใบกำกับได้');
  });

  it('asks the pre-portal deposit on an old deal and writes exactly one PRE_PORTAL receipt', async () => {
    await login('sales@glr.co.th');
    const { ticket } = await api.tickets.get(18);
    patchTicketForTests(18, { status: 'draft', salesStage: 'QUOTATION_ISSUED', prePortal: false, paymentStatus: null, events: ticket.events.filter((e) => e.kind !== 'DEAL_PROMOTED_FROM_QUOTATION') });
    const before = await api.deliveryRequests.list(18);
    expect(before.order.asksPreDeposit).toBe(true);
    const { round } = await api.deliveryRequests.createDraft(18, { quotationId: before.approvedQuotations[0].id });
    await expect(api.deliveryRequests.send(round.id, { systemDocs: [] })).rejects.toThrow('เลือกลูกค้าที่จะออกใบกำกับภาษีก่อนส่ง');
    await pickBuyer(round.id);
    await expect(api.deliveryRequests.send(round.id, { systemDocs: [] })).rejects.toThrow('ใส่มัดจำที่รับแล้วก่อนใช้ระบบ');
    // The date the deposit was received is required with an amount above 0, and is not in the future.
    await expect(api.deliveryRequests.send(round.id, { systemDocs: [], preDeposit: 5000 })).rejects.toThrow('ใส่วันที่ได้รับมัดจำ');
    await expect(api.deliveryRequests.send(round.id, { systemDocs: [], preDeposit: 5000, preDepositDate: '2999-01-01' })).rejects.toThrow('ในอนาคต');
    await api.deliveryRequests.send(round.id, { systemDocs: [], preDeposit: 5000, preDepositDate: '2026-11-01' });
    const pre = (await api.tickets.listPayments(18)).items.filter((p) => p.source === 'PRE_PORTAL');
    expect(pre).toHaveLength(1);
    expect(Number(pre[0].amount)).toBe(5000);
    expect((await api.deliveryRequests.list(18)).order.asksPreDeposit).toBe(false);
  });

  it('the finance name list finds a direct quotation that lives only in the deal quotations (PR #1473 review)', async () => {
    await confirmedDeal18();
    await login('sales@glr.co.th');
    const approved = (await api.deliveryRequests.list(18)).approvedQuotations[0];
    // the order was confirmed from it, which is what lets an APPROVED quotation count
    patchTicketForTests(18, { quotations: [], orderConfirmedQuotationId: approved.id });
    await api.auth.login({ role: 'account' });
    const { deal } = await api.finance.getDeal(18);
    expect(deal.documentNames.filter((n) => n.kind === 'QUOTATION').map((n) => n.label)).toEqual([approved.number]);
  });

  // FinanceDealRepository#findPayableQuotation: an ACCEPTED quotation wins over an older APPROVED one, whatever their ids.
  it('the finance name list names the quotation the customer accepted, not the lowest id (PR #1473 review)', async () => {
    await confirmedDeal18();
    patchTicketForTests(18, { quotations: [] });
    const accepted = addLiveDirectQuotationForTests(18);
    patchDealQuotationForTests(accepted, { docStatus: 'ACCEPTED', recipientType: 'BUYER', acceptedAt: '2026-11-30T03:00:00.000Z' });
    await api.auth.login({ role: 'account' });
    const { deal } = await api.finance.getDeal(18);
    expect(deal.documentNames.filter((n) => n.kind === 'QUOTATION').map((n) => n.label)).toEqual([`QT-TEST-${accepted}`]);
  });

  it('an update refused for its buyer leaves the quotation and the pick as they were (PR #1473 review)', async () => {
    const round = await editableRound18();
    if ((await api.deliveryRequests.list(18)).approvedQuotations.length < 2) addLiveDirectQuotationForTests(18);
    const listed = await api.deliveryRequests.list(18);
    const other = listed.approvedQuotations.find((q) => q.id !== round.quotationId);
    await expect(api.deliveryRequests.update(round.id, { quotationId: other.id, invoiceCustomerId: 5, invoiceCustomerSource: 'NOPE' }))
      .rejects.toThrow('ที่มาของลูกค้าไม่ถูกต้อง');
    const after = (await api.deliveryRequests.list(18)).rounds.find((r) => r.id === round.id);
    expect(after.quotationId).toBe(round.quotationId);
    expect(after.invoiceCustomerId).toBe(round.invoiceCustomerId);
  });

  // DeliveryRequestService#sendBackForwarded: goods already recorded against the round keep it with the issuer.
  it('the issuer cannot send back a forwarded round with goods recorded on it (PR #1473 review)', async () => {
    let round = await editableRound18();
    patchTicketForTests(18, { fulfillmentStatus: 'GOODS_RECEIVED' }); // the goods are in the warehouse
    await pickBuyer(round.id);
    await api.deliveryRequests.send(round.id, { systemDocs: [] });
    await login('warehouse@glr.co.th');
    round = (await api.deliveryRequests.forward(round.id)).round;
    await api.deliveryRequests.recordDelivery(round.id, { source: 'WAREHOUSE', lines: [{ itemId: round.lines[0].itemId, qty: 1 }], noInvoiceNote: 'ส่งก่อนออกใบกำกับ' });
    await login('qc@glr.co.th');
    await expect(api.deliveryRequests.sendBackForwarded(round.id, { reason: 'ชื่อผิด' })).rejects.toThrow('มีการบันทึกส่งของแล้ว');
    expect((await api.deliveryRequests.list(18)).rounds.find((r) => r.id === round.id).status).toBe('FORWARDED');
  });

  // Two quotations of the same status, the lower id the one findPayableQuotation must pick. `status` and `patch` set
  // both; `winner` then marks the lower one.
  async function payableBetweenTwo(status, winner) {
    await confirmedDeal18();
    await login('sales@glr.co.th');
    patchTicketForTests(18, { quotations: [], orderConfirmedQuotationId: null });
    const ids = (await api.deliveryRequests.list(18)).approvedQuotations.map((q) => q.id);
    ids.forEach((id) => patchDealQuotationForTests(id, { docStatus: status, recipientType: 'OWNER', acceptedAt: null }));
    const higher = addLiveDirectQuotationForTests(18);
    patchDealQuotationForTests(higher, { docStatus: status });
    const lower = Math.min(...ids);
    expect(higher).toBeGreaterThan(lower);
    winner(lower);
    const expected = (await api.deliveryRequests.list(18)).approvedQuotations.find((q) => q.id === lower).number;
    await api.auth.login({ role: 'account' });
    const { deal } = await api.finance.getDeal(18);
    return { named: deal.documentNames.filter((n) => n.kind === 'QUOTATION').map((n) => n.label), expected };
  }

  // ANSWERED_QUOTATION_SQL: an APPROVED quotation counts only when the order was confirmed from it (PR #1473 review).
  it('the finance name list names the APPROVED quotation the order was confirmed from', async () => {
    const { named, expected } = await payableBetweenTwo('APPROVED', (id) => patchTicketForTests(18, { orderConfirmedQuotationId: id }));
    expect(named).toEqual([expected]);
  });

  // findPayableQuotation ranks on fields the delivery projection leaves out: a BUYER beats an OWNER of the same status.
  it('the finance name list prefers the BUYER quotation when two are ISSUED (PR #1473 review)', async () => {
    const { named, expected } = await payableBetweenTwo('ISSUED', (id) => patchDealQuotationForTests(id, { recipientType: 'BUYER' }));
    expect(named).toEqual([expected]);
  });

  // findPayableQuotation filters on status alone, whatever the origin: an ISSUED pricing-request quotation counts.
  it('the finance name list names an ISSUED pricing-request quotation (PR #1473 review)', async () => {
    await confirmedDeal18();
    await login('sales@glr.co.th');
    patchTicketForTests(18, { quotations: [], orderConfirmedQuotationId: null });
    // every other quotation of the deal stops counting: APPROVED, and the order not confirmed from it
    (await api.deliveryRequests.list(18)).approvedQuotations
      .forEach((q) => patchDealQuotationForTests(q.id, { docStatus: 'APPROVED', origin: 'DEAL_DIRECT' }));
    const issued = addLiveDirectQuotationForTests(18);
    patchDealQuotationForTests(issued, { origin: 'PRICING_REQUEST', docStatus: 'ISSUED' });
    await api.auth.login({ role: 'account' });
    const { deal } = await api.finance.getDeal(18);
    expect(deal.documentNames.filter((n) => n.kind === 'QUOTATION').map((n) => n.label)).toEqual([`QT-TEST-${issued}`]);
  });

  it('labels the sources present when a tax invoice sits among others', () => {
    const r = (source, extra = {}) => ({ kind: 'BALANCE', amount: 1, source, ...extra });
    expect(receiptSourceForTests([r('TAX_INVOICE')])).toBe('TAX_INVOICE');
    expect(receiptSourceForTests([r('MANUAL'), r('TAX_INVOICE')])).toBe('MANUAL+TAX_INVOICE');
    expect(receiptSourceForTests([r('EXPRESS'), r('TAX_INVOICE')])).toBe('EXPRESS+TAX_INVOICE');
    expect(receiptSourceForTests([r('EXPRESS'), r('MANUAL')])).toBe('MIXED');
  });
});
