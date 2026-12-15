import { canAccessPath, canReadOutbound, canViewSalesFinance } from '../../app/permissions.js';
import { holdsAllSalesDocumentsGrant } from '../tickets/dealOwnership.js';

// การขนส่ง remembers which of its two addresses a person used last: 'rounds' (/fulfilment) or 'sales' (/my-orders).
// Per person, per browser, like the warehouse name mode.
const KEY = 'glr.shipping.view.v1';
const PATHS = { rounds: '/fulfilment', sales: '/my-orders' };

export function writeShippingView(userId, view) {
  try {
    globalThis.localStorage?.setItem(`${KEY}:${userId ?? 'anon'}`, view);
  } catch {
    // not saved: the page still works for this visit
  }
}

/** Where the การขนส่ง menu entry and phone tab open: the last view used, else ตามงานขาย for Sales Support, else ตามรอบนำเข้า. */
export function shippingHomePath(user) {
  const allowed = Object.keys(PATHS).filter((v) => canAccessPath(PATHS[v], user));
  if (allowed.length === 1) return PATHS[allowed[0]];
  let stored = null;
  try {
    stored = globalThis.localStorage?.getItem(`${KEY}:${user?.id ?? 'anon'}`);
  } catch {
    // blocked storage: the default
  }
  const fallback = holdsAllSalesDocumentsGrant(user) ? 'sales' : 'rounds';
  return PATHS[allowed.includes(stored) ? stored : fallback] ?? PATHS.rounds;
}

/** The ส่งของออก queue count: the tab badge, the งานจัดส่ง shortcut and the list's ต้องทำ chip show this one number
 * (DeliveryTripService#outbound's TODO group, the requests waiting for their invoice included); undefined until the home loads. */
export const outboundCount = (home) => (home ? home.toCheck.length + home.toInvoice.length + home.waiting.length + home.pickups.length : undefined);

/** เอกสารขาย's งานจัดส่ง shortcut: การขนส่ง › ส่งของออก, only for someone who reads both pages. */
export function deliveryShortcutPath(user) {
  return canViewSalesFinance(user) && canReadOutbound(user) ? `${shippingHomePath(user)}?leg=out` : null;
}
