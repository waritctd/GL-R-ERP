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

/** The ticket's ISSUED remaining invoice, else its DRAFT, else null. */
export function pickRemainingInvoice(rows = []) {
  return rows.find((r) => r.status === 'ISSUED') ?? rows.find((r) => r.status === 'DRAFT') ?? null;
}
