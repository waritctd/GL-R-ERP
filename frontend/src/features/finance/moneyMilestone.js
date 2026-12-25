// Mirrors th.co.glr.hr.ticket.MoneyMilestone The five money milestones finance tracks a deal through, derived
// from `salesStage` and the server's `noDeposit`. This exists for the list rows (/finance and account's home,
// TicketSummaryDto), which carry those but no milestone.

import { PAYMENT_KIND_LABEL } from '../../utils/format.js';

export const MONEY_TRACK = Object.freeze([
  { key: 'ORDER_RECEIVED', index: 1, label: 'ได้รับคำสั่งซื้อ' },
  { key: 'DEPOSIT_RECEIVED', index: 2, label: 'ได้รับมัดจำ' },
  { key: 'PROCUREMENT', index: 3, label: 'รอสินค้า / นำเข้า' },
  { key: 'DELIVERY', index: 4, label: 'ส่งมอบ — รอชำระส่วนที่เหลือ' },
  { key: 'CLOSED_PAID', index: 5, label: 'ชำระครบ ปิดงาน' },
].map(Object.freeze));

const [ORDER_RECEIVED, DEPOSIT_RECEIVED, PROCUREMENT, DELIVERY, CLOSED_PAID] = MONEY_TRACK;

const BY_STAGE = {
  ORDER_RECEIVED,
  DEPOSIT_RECEIVED,
  PROCUREMENT,
  DELIVERY_SCHEDULING: DELIVERY,
  DELIVERED: DELIVERY,
  CLOSED_PAID,
};

// DepositPolicy.bypassesDepositNotice: the three policies that never issue a deposit notice.
const DEPOSIT_BYPASS_POLICIES = new Set(['NOT_REQUIRED', 'WAIVED', 'CREDIT_CUSTOMER']);

/**
 * The milestone a deal at `salesStage` is on; null below S10 or for an unknown/null code. `noDeposit` is the server's
 * answer (TicketSummaryDto#noDeposit): such a งาน at DEPOSIT_RECEIVED is already on PROCUREMENT.
 */
export function moneyMilestoneOf(salesStage, noDeposit) {
  if (salesStage == null) return null;
  if (noDeposit && salesStage === 'DEPOSIT_RECEIVED') return PROCUREMENT;
  return Object.hasOwn(BY_STAGE, salesStage) ? BY_STAGE[salesStage] : null;
}

export function bypassesDepositNotice(depositPolicy) {
  return DEPOSIT_BYPASS_POLICIES.has(depositPolicy);
}

// TicketRepository#PRE_PORTAL_POLICY_REASON.
export const PRE_PORTAL_POLICY_REASON = 'งานที่เดินมาก่อนใช้ระบบ: มัดจำรับแล้วนอกระบบ';

/**
 * The job page's reading of TicketRepository#depositTakenOutsidePortal (the finance view is served the answer): the
 * policy reason, else the delivery rounds' pre-portal mark. undefined while the rounds cannot say.
 */
export function depositOutsidePortalOf(summary, roundsData) {
  if (summary?.depositPolicy === 'NOT_REQUIRED'
    && String(summary.depositPolicyReason ?? '').startsWith(PRE_PORTAL_POLICY_REASON)) return true;
  const prePortal = roundsData?.order?.prePortal;
  return typeof prePortal === 'boolean' ? prePortal : undefined;
}

/**
 * No deposit on this งาน: the policy asks for none, none was taken outside the portal AND none was received in it. Its
 * BALANCE is just the goods money. Anything not known (still loading, or not readable by this viewer) → false, so the
 * usual words stay.
 */
export function hasNoDeposit(money) {
  return bypassesDepositNotice(money?.depositPolicy) && money.depositTakenOutsidePortal === false && Array.isArray(money.payments)
    && !money.payments.some((p) => p.kind === 'DEPOSIT');
}

/** A receipt's kind in words, on the sales job page and its history. */
export function paymentKindLabel(kind, noDeposit) {
  return kind === 'BALANCE' && noDeposit ? 'ค่าสินค้า' : PAYMENT_KIND_LABEL[kind];
}

/** A received payment's row title, desktop and phone. */
export function paymentRowTitle(payment, money) {
  if (payment.kind === 'BALANCE' && hasNoDeposit(money)) return 'รับชำระค่าสินค้า';
  return `รับ${PAYMENT_KIND_LABEL[payment.kind] ?? payment.kind ?? 'ชำระ'}`;
}

/** Only the deposit milestone can be skipped, and only when the policy bypasses the deposit notice. */
export function isMilestoneSkipped(step, depositPolicy) {
  return step != null && step.index === DEPOSIT_RECEIVED.index && bypassesDepositNotice(depositPolicy);
}

/** The final-payment gate (owner ruling 2026-11-07): open once the deal is past PROCUREMENT, i.e. milestone 4+. Unknown/null = closed. */
export function isPastProcurement(salesStage) {
  return (moneyMilestoneOf(salesStage)?.index ?? 0) >= 4;
}
