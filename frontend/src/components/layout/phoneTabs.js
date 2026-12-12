import { isSalesSupport } from '../../app/permissions.js';
import { shippingHomePath } from '../../features/fulfilment/shippingView.js';
import { isItemActive } from './Launcher.jsx';

// Phone (≤720px) placement only. Which pages a user may open is still decided by AppShell's navItems (each
// item's `show` and the release lockdown); a tab is kept only when that list already offers its path.
const HOME = { id: 'home', path: '/', label: 'หน้าหลัก', icon: 'home' };
const OVERVIEW = { id: 'home', path: '/', label: 'ภาพรวม', icon: 'dashboard' };
const LEAVE = { id: 'leave', path: '/leave', label: 'ลา', icon: 'calendarPlain' };
const NOTIFICATIONS = { id: 'notifications', path: '/notifications', label: 'แจ้งเตือน', icon: 'bell' };
const MENU = { id: 'menu', path: '/menu', label: 'เมนู', icon: 'menu' };
const DEALS = { id: 'deals', path: '/tickets', label: 'งาน', icon: 'briefcase' };

// One set per home board: M01/M20 sales, M84/M92 employee, H01 hr, H40/H41 ceo and sales manager, H53 account,
// H54 import, WH2 warehouse, IV1 qc (the invoice issuer).
const TAB_SETS = {
  sales: [{ ...DEALS, match: ['/'] }, { id: 'quotations', path: '/quotations', label: 'เอกสารขาย', icon: 'fileText' }, NOTIFICATIONS, MENU],
  // Sales Support (RV7): the same four slots as the desktop bar's work links; the bell stays in the header.
  support: [DEALS, { id: 'quotations', path: '/quotations', label: 'เอกสารขาย', icon: 'fileText' }, { id: 'shipping', path: '/my-orders', match: ['/fulfilment', '/my-orders'], label: 'การขนส่ง', icon: 'truck' }, MENU],
  employee: [HOME, LEAVE, NOTIFICATIONS, MENU],
  hr: [HOME, { id: 'approve', path: '/employee-requests', match: ['/overtime'], label: 'อนุมัติ', icon: 'badgeCheck' }, { id: 'employees', path: '/employees', label: 'พนักงาน', icon: 'users' }, MENU],
  exec: [OVERVIEW, { id: 'approve', path: '/commissions', label: 'อนุมัติ', icon: 'fileText' }, DEALS, MENU],
  account: [OVERVIEW, { id: 'finance', path: '/finance', label: 'การเงิน', icon: 'fileText' }, NOTIFICATIONS, MENU],
  import: [OVERVIEW, { id: 'pricing', path: '/pricing-requests', label: 'ขอราคา', icon: 'fileText' }, NOTIFICATIONS, MENU],
  warehouse: [{ id: 'shipping', path: '/fulfilment', match: ['/fulfilment', '/my-orders'], label: 'การขนส่ง', icon: 'truck' }, NOTIFICATIONS, MENU],
  qc: [HOME, DEALS, NOTIFICATIONS, MENU],
};

const ROLE_SET = { sales: 'sales', hr: 'hr', ceo: 'exec', sales_manager: 'exec', account: 'account', import: 'import', warehouse: 'warehouse', qc: 'qc' };
const ALWAYS = new Set(['/', '/notifications', '/menu']);

export function phoneTabs(user, navItems) {
  const offered = (tab) => ALWAYS.has(tab.path) || navItems.some((item) => item.path === tab.path);
  // The การขนส่ง tab opens the last view used (shippingHomePath), the same path the menu entry carries.
  const set = (TAB_SETS[isSalesSupport(user) ? 'support' : ROLE_SET[user.role]] ?? TAB_SETS.employee)
    .map((tab) => (tab.id === 'shipping' ? { ...tab, path: shippingHomePath(user) } : tab));
  // A role whose drawn tab is locked away (release lockdown, no grant) gets the employee set instead.
  return set.every(offered) ? set : TAB_SETS.employee.filter(offered);
}

const exact = (item, pathname) => pathname === item.path || (item.match?.includes(pathname) ?? false);

/** The tab to light up: the one owning the path, else เมนู for any page the menu lists. */
export function activeTabId(pathname, tabs) {
  const own = tabs.find((tab) => tab.id !== 'menu' && isItemActive(tab, pathname));
  return own?.id ?? 'menu';
}

/** The bar a page gets when it draws none of its own: a tab's root shows its name, a page opened from เมนู goes
 * back to เมนู (M88), a page under a tab or menu item goes back to it (M05, M21), anything else goes back. */
export function defaultPhoneBar(pathname, tabs, menuItems) {
  if (pathname === '/menu') return null;
  const tab = tabs.find((t) => t.id !== 'menu' && exact(t, pathname));
  if (tab) return { title: tab.label };
  const item = menuItems.find((i) => exact(i, pathname));
  if (item) return { title: item.label, back: { to: '/menu', label: 'เมนู' } };
  const parent = [...tabs, ...menuItems].find((i) => i.path !== '/' && i.id !== 'menu' && isItemActive(i, pathname));
  return { back: parent ? { to: parent.path, label: parent.label } : { label: 'กลับ' } };
}
