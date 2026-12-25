// Ordering of the money actions the server offers on a finance deal (FinanceDealDto.availableActions). The
// server decides WHICH actions exist; this only decides which one leads the header. Reversing a close
// confirmation is never the headline action.
const PRIORITY = [
  'DEPOSIT_PAID',
  'FINAL_PAYMENT',
  'RECORD_PAYMENT',
  'CONFIRM_CLOSE',
  'RECORD_INVOICE',
  'SET_BILLING',
  'ADVANCE_STAGE',
  'UPDATE_STAGE',
  'EDIT_DEPOSIT_AMOUNT',
  'REVOKE_CLOSE_CONFIRM',
];

const NEVER_PRIMARY = new Set(['REVOKE_CLOSE_CONFIRM']);

function rank(action) {
  const i = PRIORITY.indexOf(action?.action);
  return i === -1 ? PRIORITY.length : i;
}

/** The actions in display priority. Unrecognised ones sort last rather than being dropped. */
export function orderActions(actions) {
  return [...(actions ?? [])].sort((a, b) => rank(a) - rank(b));
}

/** The one action that leads the header, or null (no fake/disabled button when there is none). */
export function pickPrimaryAction(actions) {
  return orderActions(actions).find((a) => !NEVER_PRIMARY.has(a.action)) ?? null;
}

const satang = (value) => Math.round(Number(value) * 100);

/**
 * RECORD_PAYMENT when it must lead instead of FINAL_PAYMENT, else null. FINAL_PAYMENT is refused (409) for a slip more
 * than 1 baht short of the outstanding amount (FinanceDealService#confirmFinalPayment), so when none of `slips` covers
 * it each one has to be recorded on its own. A deposit still to confirm keeps the lead.
 */
export function recordPaymentForShortSlips(actions, slips, outstanding) {
  const offered = (name) => (actions ?? []).find((a) => a.action === name);
  const record = offered('RECORD_PAYMENT');
  if (!record || !offered('FINAL_PAYMENT') || offered('DEPOSIT_PAID') || !slips?.length) return null;
  return slips.some((s) => satang(s.amount) + 100 >= satang(outstanding)) ? null : record;
}
