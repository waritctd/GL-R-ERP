// Who the SERVER lets perform each finance step nextAccountAction() names. The worklist uses it only to decide
// whether a row's button may carry the action's name (a verb the viewer can act on) or must read "เปิด" — never to
// grant anything: the deal finance page shows only the actions FinanceDealDto.availableActions lists.
//
// Read from the Java (backend/src/main/java/th/co/glr/hr/...): the money steps (DEPOSIT_PAID, FINAL_PAYMENT) are offered by
// ticket/TicketService to auth/MoneyRecorder (account, or a Sales Support grant holder); CONFIRM_CLOSE (CLOSE_CONFIRM_ROLES) and
// RECORD_INVOICE (finance/FinanceDealService, role account) stay account only. This table is for the /finance WORKLIST, which only
// account and the CEO open, so the grant holder (who works from เอกสารขาย › การเงิน) is not listed.
//   chaseOverdue -> no server action (following up a late payment writes nothing), so nobody "performs" it
// The CEO reaches /finance (canConfirmPayments) but is on none of these lists. Keep this table in step with those rules.
const PERFORMERS = Object.freeze({
  confirmDeposit: Object.freeze(['account']),
  confirmFinalPayment: Object.freeze(['account']),
  confirmCloseReady: Object.freeze(['account']),
  recordInvoiceCommission: Object.freeze(['account']),
  chaseOverdue: Object.freeze([]),
});

/** True when the server offers the step `actionKey` to a viewer with `role`. Unknown steps: nobody. */
export function canPerformFinanceStep(actionKey, role) {
  return Object.hasOwn(PERFORMERS, actionKey ?? '') && PERFORMERS[actionKey].includes(role);
}
