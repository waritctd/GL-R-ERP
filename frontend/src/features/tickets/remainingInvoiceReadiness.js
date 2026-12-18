// When ใบแจ้งหนี้ส่วนที่เหลือ (remaining invoice) becomes available — shared by TicketDetailPage's
// `can.downloadRemainingInvoice`, DealDocumentRegister's ready/รอขั้นตอน row and the sales next action.

/** `summary` needs `status`; `chain` is the loaded document chain. Ready = the server says it can be created
 * (DocumentChainRules#remainingBlockedReason: order confirmed, deposit not required or received; goods are not a gate),
 * or one already exists. No chain yet = not ready. Null-safe. */
export function isRemainingInvoiceReady(summary, chain) {
  const remaining = chain?.remaining;
  return summary?.status === 'quotation_issued'
    && (remaining?.canCreate === true || ['DRAFT', 'ISSUED', 'PAID'].includes(remaining?.state));
}

/** The ticket's ISSUED remaining invoice (a whole-balance one before any partial notice), else its DRAFT, else null. */
export function pickRemainingInvoice(rows = []) {
  const issued = rows.filter((r) => r.status === 'ISSUED');
  return issued.find((r) => !r.partial) ?? issued[0] ?? rows.find((r) => r.status === 'DRAFT') ?? null;
}

/** The deal's ISSUED partial notices (spec 0029), first issued first: each is 'ครั้งที่ n' by this order. */
export function issuedPartialNotices(rows = []) {
  return rows.filter((r) => r.status === 'ISSUED' && r.partial)
    .sort((a, b) => String(a.baseNumber ?? '').localeCompare(String(b.baseNumber ?? '')));
}

/** ค้างเรียกเก็บ: the computed remainder less every ISSUED partial and round notice, never below 0. */
export function unbilledRemainder(remainderTotal, rows = []) {
  const billed = rows.filter((r) => r.status === 'ISSUED' && (r.partial || r.deliveryRequestId != null))
    .reduce((s, r) => s + Number(r.grandTotal ?? 0), 0);
  return Math.max(0, Math.round((Number(remainderTotal ?? 0) - billed) * 100) / 100);
}
