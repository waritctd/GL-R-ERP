import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from './AppShell.jsx';
import { Launcher } from './Launcher.jsx';
import { UserMenu } from './UserMenu.jsx';
import { notificationsQueryOptions } from '../common/NotificationBell.jsx';
import { PhoneMenuPage } from './PhoneMenuPage.jsx';
import { api } from '../../api/index.js';
import { latestRelease } from '../../features/whatsNew/releases/index.js';

globalThis.React = React;

vi.mock('../../api/index.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    api: {
      notifications: {
        list: vi.fn().mockResolvedValue({ notifications: [] }),
        markRead: vi.fn(),
      },
      tickets: { list: vi.fn() },
    },
  };
});

// Content stand-in: a link out of the shell (for "a route change closes the launcher") and a pathname probe.
function PageStub() {
  const { pathname } = useLocation();
  return (
    <div>
      เนื้อหา
      <span data-testid="pathname">{pathname}</span>
      <Link to="/elsewhere">ไปหน้าอื่น</Link>
    </div>
  );
}

function shellTree(ShellComponent, user, initialEntries, pendingRequestCount = 0) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>
        <Routes>
          <Route path="/" element={<ShellComponent user={user} employee={null} onLogout={vi.fn()} pendingRequestCount={pendingRequestCount} />}>
            <Route index element={<PageStub />} />
            <Route path="*" element={<PageStub />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const launcherButton = () => screen.getByRole('button', { name: 'เมนู' });
const launcherNav = () => screen.getByRole('navigation', { name: 'Primary navigation' });

function openLauncher() {
  fireEvent.click(launcherButton());
  return launcherNav();
}

// Nav items live in the launcher, which starts closed: every render opens it unless `open: false`.
function renderShell(user, initialEntries = ['/'], { open = true, pendingRequestCount = 0 } = {}) {
  const result = render(shellTree(AppShell, user, initialEntries, pendingRequestCount));
  if (open) openLauncher();
  return result;
}

// Role-scoped views (Import build, docs/role-scoped-views.md): the sidebar's งานทั้งหมด item is gated on
// canViewDealPipeline, not canViewTickets — import loses it and leads with its pricing queue instead.
describe('AppShell navigation (role-scoped views)', () => {
  it('hides งานทั้งหมด for import and leads with คิวขอราคา', async () => {
    renderShell({ role: 'import', employeeId: 2, name: 'นำเข้า ทดสอบ', email: 'import@test.local' });

    await screen.findByText('เนื้อหา');
    expect(screen.queryByText('งานทั้งหมด')).toBeNull();
    expect(screen.getByText('คิวขอราคา')).toBeTruthy();
  });

  // การขนส่ง's actors are canActOnFulfilment {import, ceo}; sales_manager and a read-all holder open it read only (v2.3.0).
  // Wrong-way-round: the refusals are what matter, since a nav item pointing at a page the guard refuses is worse than no item.
  it('shows ONE การขนส่ง item: rounds for import/ceo/manager, the team list for a rep; none for account, hr, employee', async () => {
    const hrefOf = () => screen.getByText('การขนส่ง').closest('a')?.getAttribute('href');
    const rep = renderShell({ role: 'sales', employeeId: 4, name: 'ทดสอบ', email: 'sales@test.local' });
    await screen.findByText('เนื้อหา');
    expect(screen.getAllByText('การขนส่ง')).toHaveLength(1);
    expect(hrefOf()).toBe('/my-orders');
    rep.unmount();
    for (const role of ['account', 'hr', 'employee']) {
      const { unmount } = renderShell({ role, employeeId: 4, name: 'ทดสอบ', email: `${role}@test.local` });
      await screen.findByText('เนื้อหา');
      // account reads ส่งของออก (Ploy 2026-12-15), so its entry opens /fulfilment; hr and employee have none.
      if (role === 'account') expect(hrefOf()).toBe('/fulfilment');
      else expect(screen.queryByText('การขนส่ง'), `${role} must not see การขนส่ง`).toBeNull();
      unmount();
    }

    renderShell({ role: 'ceo', employeeId: 1, name: 'ซีอีโอ ทดสอบ', email: 'ceo@test.local' });
    await screen.findByText('เนื้อหา');
    expect(screen.getAllByText('การขนส่ง')).toHaveLength(1); // ceo reaches both screens: one item, the switch is inside the page
    expect(hrefOf()).toBe('/fulfilment');
  });

  // v2.3.0 read-all: the 7 oversight pages show for a sales manager and a flag holder on ANY role but import/account,
  // never the Express receipts or commissions; the same role without the flag keeps its menu.
  const READER_HREFS = ['/tickets', '/quotations', '/visits', '/catalog', '/pricing-requests', '/fulfilment', '/finance'];
  const OVERSIGHT_HREFS = [...READER_HREFS, '/finance/receipts-import', '/commissions'];
  it('shows the seven oversight pages to a flagged warehouse and qc, not receipts or commissions', async () => {
    for (const role of ['warehouse', 'qc']) {
      const { unmount } = renderShell({ role, employeeId: 4, name: 'ทดสอบ', email: `${role}@test.local`, readAllSales: true });
      await screen.findByText('เนื้อหา');
      const hrefs = hrefsIn(launcherNav());
      expect(hrefs.filter((h) => OVERSIGHT_HREFS.includes(h)).sort(), `${role} flagged`).toEqual([...READER_HREFS].sort());
      unmount();
    }
    const { unmount } = renderShell({ role: 'qc', employeeId: 4, name: 'ทดสอบ', email: 'qc@test.local' });
    await screen.findByText('เนื้อหา');
    expect(hrefsIn(launcherNav()).filter((h) => OVERSIGHT_HREFS.includes(h))).toEqual([]);
    unmount();
    renderShell({ role: 'import', employeeId: 4, name: 'ทดสอบ', email: 'import@test.local', readAllSales: true });
    await screen.findByText('เนื้อหา');
    expect(screen.queryByText('งานทั้งหมด')).toBeNull();
  });

  it('keeps งานทั้งหมด for sales', async () => {
    renderShell({ role: 'sales', employeeId: 9, name: 'ขาย ทดสอบ', email: 'sales@test.local' });

    await screen.findByText('เนื้อหา');
    expect(screen.getByText('งานทั้งหมด')).toBeTruthy();
  });

  // นัดเข้าพบ · Visits (design NAV: sales = mywork, board, quotes, VISITS, catalog, comm). Its audience is the visit
  // endpoints' — VisitService.VISIT_ROLES {sales, sales_manager, ceo}. Refusals first.
  it('shows นัดเข้าพบ to no role the visit endpoints refuse', async () => {
    for (const user of [
      { role: 'hr' }, { role: 'employee' }, { role: 'import' }, { role: 'account' }, { role: 'warehouse' },
      { role: 'qc' }, { role: 'employee', manager: true },
    ]) {
      const { unmount } = renderShell({ ...user, employeeId: 4, name: 'ทดสอบ', email: `${user.role}@test.local` });
      await screen.findByText('เนื้อหา');
      expect(screen.queryByRole('link', { name: /^นัดเข้าพบ/ }), `${user.role} must not see นัดเข้าพบ`).toBeNull();
      unmount();
    }
  });

  it('shows นัดเข้าพบ to sales, sales_manager and ceo, directly after เอกสารขาย', async () => {
    for (const role of ['sales', 'sales_manager', 'ceo']) {
      const { unmount } = renderShell({ role, employeeId: 4, name: 'ทดสอบ', email: `${role}@test.local` });
      await screen.findByText('เนื้อหา');
      const visits = screen.getByRole('link', { name: /^นัดเข้าพบ/ });
      expect(visits.getAttribute('href')).toBe('/visits');
      const names = within(visits.closest('nav')).getAllByRole('link').map((link) => link.getAttribute('href'));
      expect(names[names.indexOf('/visits') - 1], `${role}: the item before นัดเข้าพบ`).toBe('/quotations');
      unmount();
    }
  });
});

const HR_USER = { role: 'hr', employeeId: 10, name: 'บุคคล ทดสอบ', email: 'hr@glr.co.th' };

const hrefsIn = (nav) => within(nav).queryAllByRole('link').map((l) => l.getAttribute('href'));

describe('Launcher guard', () => {
  it('throws, naming the path and group, when an item has a group with no section', () => {
    const items = [{ path: '/mystery', label: 'ลึกลับ', helper: 'Mystery', icon: 'clipboard', group: 'nope', show: true }];
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<MemoryRouter><Launcher id="x" items={items} onNavigate={() => {}} /></MemoryRouter>))
      .toThrow(/\/mystery.*nope/);
    vi.restoreAllMocks();
  });
});

describe('AppShell launcher — sections and placement', () => {
  it('shows บันทึกการใช้งาน only to an admin', async () => {
    const { unmount } = renderShell(HR_USER);
    expect(hrefsIn(launcherNav())).not.toContain('/activity-log');
    unmount();

    renderShell({ ...HR_USER, admin: true });
    expect(hrefsIn(launcherNav())).toContain('/activity-log');
  });
});

// Account role-scoped views (finalized design, owner-confirmed 2026-07-24): nav drops BOTH งานทั้งหมด (pipeline
// browser) and ค่าคอมมิชชัน (the invoice+commission step is folded into งานการเงิน as the last money-lifecycle
// stage), and gains งานการเงิน. sales is the control — unaffected by the split.
describe('AppShell nav — Account role-scoped views', () => {
  it('account nav has no งานทั้งหมด, no ค่าคอมมิชชัน, and has งานการเงิน', async () => {
    renderShell({ role: 'account', name: 'บัญชี ทดสอบ', email: 'account@glr.co.th', employeeId: 3 });
    expect(await screen.findByText('งานการเงิน')).not.toBeNull();
    expect(screen.queryByText('งานทั้งหมด')).toBeNull();
    expect(screen.queryByText('ค่าคอมมิชชัน')).toBeNull();
  });

  it('sales nav still has งานทั้งหมด and ค่าคอมมิชชัน, but no งานการเงิน', async () => {
    renderShell({ role: 'sales', name: 'ขาย ทดสอบ', email: 'sales@glr.co.th', employeeId: 4 });
    expect(await screen.findByText('งานทั้งหมด')).not.toBeNull();
    expect(screen.getByText('ค่าคอมมิชชัน')).not.toBeNull();
    expect(screen.queryByText('งานการเงิน')).toBeNull();
  });
});

// Division Manager (non-sales) role-scoped views: a role==='employee' user with the manager flag gains the
// "ทีมของฉัน" nav group (isDivisionManager, see permissions.js) — a plain employee (no manager flag) never
// sees it.
describe('AppShell nav — Division Manager (non-sales) role-scoped views', () => {
  it('shows the ทีมของฉัน group for a division manager (role employee + manager flag)', async () => {
    renderShell({ role: 'employee', manager: true, name: 'ผู้จัดการ ทดสอบ', email: 'manager@glr.co.th', employeeId: 30 });
    expect(await screen.findByText('การอนุมัติ OT')).not.toBeNull();
    expect(screen.getByText('การอนุมัติวันลา')).not.toBeNull();
    expect(screen.getByText('ทีมในฝ่าย')).not.toBeNull();
  });

  it('hides the ทีมของฉัน group for a plain employee (no manager flag)', async () => {
    renderShell({ role: 'employee', manager: false, name: 'พนักงาน ทดสอบ', email: 'employee@glr.co.th', employeeId: 31 });
    await screen.findByText('เนื้อหา');
    expect(screen.queryByText('การอนุมัติ OT')).toBeNull();
    expect(screen.queryByText('การอนุมัติวันลา')).toBeNull();
    expect(screen.queryByText('ทีมในฝ่าย')).toBeNull();
  });
});

// Release lockdown (SELF_SERVICE_ONLY — app/features.js): the sidebar keeps only the ungrouped แดชบอร์ด plus
// the 'self' group for every role except HR and CEO.
describe('AppShell navigation under the release lockdown', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function renderLockedShell(user, flag = 'true') {
    vi.stubEnv('VITE_SELF_SERVICE_ONLY', flag);
    vi.resetModules();
    const { AppShell: FreshAppShell } = await import('./AppShell.jsx');
    const result = render(shellTree(FreshAppShell, user, ['/']));
    openLauncher();
    return result;
  }

  async function userMenuItem(name) {
    fireEvent.click(screen.getByRole('button', { name: 'เมนูผู้ใช้' }));
    await screen.findByRole('menu', { name: 'เมนูผู้ใช้' });
    return screen.queryByRole('menuitem', { name });
  }

  // Asserted wrong-way-round: the items and the group headers must be GONE.
  // A test that only checked the self-service items are present would pass
  // just as happily with the whole sales menu still sitting beside them.
  // Sales release (owner ruling, Ploy 2026-10-22): sales gets its whole group back; what it never
  // had (การเงิน, งานนำเข้า) must still be absent.
  it('gives a sales rep the sales group back, and nothing from finance or import', async () => {
    await renderLockedShell({ role: 'sales', employeeId: 41, name: 'ขาย ทดสอบ', email: 'sales@test.local' });
    await screen.findByText('เนื้อหา');

    expect(screen.getByText('เอกสารขาย')).toBeTruthy();
    expect(screen.getByText('งานทั้งหมด')).toBeTruthy();
    expect(screen.getByText('นัดเข้าพบ')).toBeTruthy();
    expect(screen.getByText('แคตตาล็อกสินค้า')).toBeTruthy();
    expect(screen.queryByText('งานการเงิน')).toBeNull();
    expect(screen.getAllByText('การขนส่ง')).toHaveLength(1); // the rep's own view of shipments

    expect(screen.getByText('บุคคลของฉัน')).toBeTruthy();
    expect(screen.getByText('แดชบอร์ด')).toBeTruthy();
    expect(screen.getByText('เวลาทำงาน')).toBeTruthy();
    expect(screen.getByText('วันลา')).toBeTruthy();
    expect(screen.getByText('คำขอเงินพิเศษ')).toBeTruthy();
    // ค่าลดหย่อนภาษี left the launcher for the user menu; the lock must not take it away.
    expect(within(launcherNav()).queryByText('ค่าลดหย่อนภาษี')).toBeNull();
    expect(await userMenuItem(/ค่าลดหย่อนภาษี/)).toBeTruthy();
  });

  // Owner ruling 2026-10-22: import sees ONLY งานนำเข้า and คิวขอราคา; account ONLY งานการเงิน.
  // Asserted wrong-way-round: every other sales-group item must be gone.
  it('leaves import การขนส่ง + คิวขอราคา and account งานการเงิน, nothing else from the sales group', async () => {
    await renderLockedShell({ role: 'import', employeeId: 42, name: 'นำเข้า ทดสอบ', email: 'import@test.local' });
    await screen.findByText('เนื้อหา');
    expect(screen.getByText('คิวขอราคา')).toBeTruthy();
    expect(screen.getByText('การขนส่ง')).toBeTruthy();
    expect(screen.queryByText('เอกสารขาย')).toBeNull();
    expect(screen.queryByText('งานทั้งหมด')).toBeNull();
    expect(screen.queryByText('นัดเข้าพบ')).toBeNull();
    expect(screen.queryByText('แคตตาล็อกสินค้า')).toBeNull();
    // import holds canManagePriceImport, so นำเข้าราคา is removed by the lock filter alone — and
    // '/price-import' must not ride on the '/pricing-requests' prefix.
    expect(screen.queryByText('นำเข้าราคา')).toBeNull();
    expect(screen.queryByText('งานการเงิน')).toBeNull();
    expect(screen.getByText('วันลา')).toBeTruthy();
  });

  it('exempts hr — the HR and payroll groups survive', async () => {
    await renderLockedShell({ role: 'hr', employeeId: 45, name: 'บุคคล ทดสอบ', email: 'hr@test.local' });
    await screen.findByText('เนื้อหา');

    expect(screen.getByText('พนักงานทั้งหมด')).toBeTruthy();
    expect(screen.getByText('เงินเดือน')).toBeTruthy();
    expect(screen.getByText('ตรวจสอบค่าลดหย่อนภาษี')).toBeTruthy();
    // The settings section survives for hr (exempt from the lock).
    expect(within(launcherNav()).getByText('ตั้งค่า')).toBeTruthy();
    expect(hrefsIn(launcherNav())).toEqual(expect.arrayContaining(['/settings/attendance-calendar', '/settings/leave-policy']));
  });

  // The lock filter and canAccessPath share isReaderPath: a locked qc/warehouse WITH the flag keeps exactly the seven
  // pages, one WITHOUT it stays confined (no nav link to a refused page, no reachable page without a link).
  it('keeps the seven oversight pages for a flagged qc under the lock, and none without the flag', async () => {
    const { unmount } = await renderLockedShell({ role: 'qc', employeeId: 7, name: 'คิวซี ทดสอบ', email: 'qc@test.local', readAllSales: true });
    await screen.findByText('เนื้อหา');
    const hrefs = hrefsIn(launcherNav());
    expect(hrefs).toEqual(expect.arrayContaining(['/tickets', '/quotations', '/visits', '/catalog', '/pricing-requests', '/fulfilment', '/finance']));
    expect(hrefs).not.toContain('/finance/receipts-import');
    expect(hrefs).not.toContain('/commissions');
    unmount();
    await renderLockedShell({ role: 'warehouse', employeeId: 8, name: 'คลัง ทดสอบ', email: 'wh@test.local' });
    await screen.findByText('เนื้อหา');
    expect(screen.queryByText('งานทั้งหมด')).toBeNull();
    expect(screen.queryByText('งานการเงิน')).toBeNull();
  });

  it('changes nothing when the flag is off', async () => {
    await renderLockedShell({ role: 'sales', employeeId: 41, name: 'ขาย ทดสอบ', email: 'sales@test.local' }, 'false');
    await screen.findByText('เนื้อหา');

    expect(screen.getByText('งานทั้งหมด')).toBeTruthy();
    expect(screen.getByText('งานขาย')).toBeTruthy();
  });
});

// #H4: the canCreateQuotation capability grant (owner ruling 2026-09-09) OR'd into the "เอกสารขาย" nav item's
// visibility -- same OR the '/quotations' PATH_GUARDS entry applies, so the two never disagree about who sees
// the route at all.
describe('AppShell navigation — canCreateQuotation grant (#H4)', () => {
  it('hides เอกสารขาย from a qc user with no grant', async () => {
    renderShell({ role: 'qc', employeeId: 20, name: 'ภิญญดา ทดสอบ' });
    await screen.findByText('เนื้อหา');

    expect(screen.queryByText('เอกสารขาย')).toBeNull();
  });

  it('shows เอกสารขาย to a qc user WITH the grant, though qc is not in canViewDealQuotations', async () => {
    renderShell({ role: 'qc', employeeId: 20, name: 'ภิญญดา ทดสอบ', canCreateQuotation: true });
    await screen.findByText('เนื้อหา');

    expect(screen.getByText('เอกสารขาย')).toBeTruthy();
  });
});

describe('AppShell navigation: วิเคราะห์การลาและเวลาเข้างาน', () => {
  const base = { employeeId: 2, name: 'ทดสอบ', email: 'x@test.local' };

  it('shows the item only when the user carries canViewPeopleInsights', async () => {
    const { unmount } = renderShell({ ...base, role: 'employee', canViewPeopleInsights: true });
    await screen.findByText('เนื้อหา');
    expect(screen.getAllByText('วิเคราะห์การลาและเวลาเข้างาน').length).toBeGreaterThan(0);
    unmount();

    renderShell({ ...base, role: 'hr', canViewPeopleInsights: false });
    await screen.findByText('เนื้อหา');
    expect(screen.queryByText('วิเคราะห์การลาและเวลาเข้างาน')).toBeNull();
  });
});

// From 1041px the shell is a top bar (design board NV5). jsdom has no matchMedia, so everything above runs the
// phone shell; these stub it.
describe('AppShell desktop top bar', () => {
  const stubDesktop = () => vi.stubGlobal('matchMedia', (query) => ({
    matches: query === '(min-width: 1041px)', addEventListener: () => {}, removeEventListener: () => {},
  }));
  afterEach(() => vi.unstubAllGlobals());

  const topNav = () => screen.getByRole('navigation', { name: 'เมนูหลัก' });
  const barLabels = () => within(topNav()).queryAllByRole('link').map((l) => l.textContent);
  const person = (user) => ({ employeeId: 4, name: 'ทดสอบ', email: 'x@test.local', ...user });

  function desktopHrefs() {
    const found = hrefsIn(topNav());
    const more = screen.queryByRole('button', { name: 'เพิ่มเติม' });
    if (more) {
      fireEvent.click(more);
      found.push(...hrefsIn(topNav()));
    }
    fireEvent.click(screen.getByRole('button', { name: 'เมนูผู้ใช้' }));
    const menu = screen.getByRole('menu', { name: 'เมนูผู้ใช้' });
    found.push(...within(menu).queryAllByRole('menuitem').map((item) => item.getAttribute('href')).filter(Boolean));
    return found;
  }

  it.each([
    [{ role: 'sales' }, ['หน้าแรก', 'งานทั้งหมด', 'เอกสารขาย', 'แคตตาล็อกสินค้า', 'นัดเข้าพบ']],
    [{ role: 'sales', canIssueTaxInvoice: true }, ['หน้าแรก', 'ใบกำกับภาษี', 'งานทั้งหมด', 'เอกสารขาย', 'แคตตาล็อกสินค้า', 'นัดเข้าพบ']],
    // Sales Support (RV7): six items at most; no ค่าคอมมิชชัน anywhere. The manager gets it under เพิ่มเติม.
    [{ role: 'sales', canManageAllSalesDocuments: true, canIssueTaxInvoice: true }, ['งานวันนี้', 'งานทั้งหมด', 'เอกสารขาย', 'การขนส่ง', 'ใบกำกับภาษี']],
    [{ role: 'sales_manager' }, ['งานวันนี้', 'งานทั้งหมด', 'เอกสารขาย', 'การขนส่ง']],
    [{ role: 'ceo', admin: true }, ['หน้าแรก', 'งานทั้งหมด', 'เอกสารขาย', 'ค่าคอมมิชชัน', 'คิวขอราคา']],
    [{ role: 'import' }, ['งานนำเข้า', 'คิวขอราคา', 'นำเข้าราคา', 'การขนส่ง']],
    [{ role: 'account' }, ['ภาพรวมการเงิน', 'งานการเงิน', 'ใบกำกับภาษี', 'เอกสารขาย']],
    [{ role: 'hr' }, ['ภาพรวม HR', 'พนักงานทั้งหมด', 'เงินเดือน', 'คำขอแก้ไขข้อมูล', 'การลา']],
    [{ role: 'warehouse', canPlanDeliveries: true }, ['การขนส่ง', 'วันลา', 'เวลาทำงาน', 'คำขอเงินพิเศษ']],
    [{ role: 'qc', canCreateQuotation: true }, ['หน้าแรก', 'วันลา', 'เวลาทำงาน', 'คำขอเงินพิเศษ']],
    [{ role: 'employee', manager: true, canViewPeopleInsights: true }, ['หน้าแรก', 'วันลา', 'เวลาทำงาน', 'คำขอเงินพิเศษ']],
  ])('places %o as drawn and keeps every launcher destination reachable', (role, bar) => {
    const user = person(role);
    const phone = renderShell(user);
    const launcher = hrefsIn(launcherNav());
    phone.unmount();

    stubDesktop();
    renderShell(user, ['/'], { open: false });
    expect(screen.queryByRole('button', { name: 'เมนู' })).toBeNull();
    expect(barLabels()).toEqual(bar);
    expect(desktopHrefs()).toEqual(expect.arrayContaining([...launcher, '/profile', '/tax-allowance']));
  });

  // AC-18: ค่าคอมมิชชัน is hidden from Sales Support (a sales person holding the sales-operations grant) and sits under
  // เพิ่มเติม for the sales manager; นัดเข้าพบ sits under เพิ่มเติม for both (and คิวขอราคา, ruling 2026-12-09).
  it.each([
    [{ role: 'sales', canManageAllSalesDocuments: true }, false],
    [{ role: 'sales' }, true],
    [{ role: 'sales_manager', canManageAllSalesDocuments: true }, true],
  ])('%o: ค่าคอมมิชชัน reachable = %s', (role, reachable) => {
    stubDesktop();
    renderShell(person(role), ['/'], { open: false });
    expect(barLabels()).not.toContain('ค่าคอมมิชชัน');
    expect(desktopHrefs().includes('/commissions')).toBe(reachable);
    if (role.canManageAllSalesDocuments || role.role === 'sales_manager') {
      fireEvent.click(screen.getByRole('button', { name: 'เพิ่มเติม' }));
      const labels = within(topNav()).getAllByRole('link').map((l) => l.textContent);
      expect(labels).toContain('นัดเข้าพบ');
      // Owner ruling 2026-12-09: Sales Support and the sales manager both get the queue.
      expect(labels).toContain('คิวขอราคา');
    }
  });

  it('marks the active link and closes เพิ่มเติม on Escape and on an outside click', () => {
    stubDesktop();
    renderShell(person({ role: 'sales' }), ['/tickets'], { open: false });
    expect(within(topNav()).getByRole('link', { name: 'งานทั้งหมด' }).getAttribute('aria-current')).toBe('page');
    const more = screen.getByRole('button', { name: 'เพิ่มเติม' });
    fireEvent.click(more);
    expect(document.activeElement.getAttribute('href')).toBe('/pricing-requests');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(more);
    fireEvent.click(more);
    fireEvent.mouseDown(document.body);
    expect(more.getAttribute('aria-expanded')).toBe('false');
  });

  it('finds a page by name with Ctrl K and opens it on Enter', async () => {
    stubDesktop();
    renderShell(person({ role: 'sales' }), ['/'], { open: false });
    fireEvent.keyDown(document, { code: 'KeyK', ctrlKey: true });
    const search = screen.getByRole('combobox', { name: 'ค้นหาเมนู งาน หรือเลขที่เอกสาร' });
    api.tickets.list.mockResolvedValue({ tickets: [{ id: 7, code: 'D69001', title: 'งานทดสอบ', customerName: 'ลูกค้าทดสอบ' }] });
    fireEvent.change(search, { target: { value: 'QT69001' } });
    expect(await screen.findByText('D69001 · งานทดสอบ')).toBeTruthy();
    expect(api.tickets.list).toHaveBeenCalledWith({ q: 'QT69001', size: 6 });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect((await screen.findByTestId('pathname')).textContent).toBe('/tickets/7');
    fireEvent.keyDown(document, { code: 'KeyK', ctrlKey: true });
    api.tickets.list.mockResolvedValue({ tickets: [] });
    fireEvent.change(search, { target: { value: 'ไม่มีจริง' } });
    expect(await screen.findByText('ไม่พบเมนูหรืองานที่ตรงกับคำค้น')).toBeTruthy();
    fireEvent.change(search, { target: { value: 'คอมมิช' } });
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['ค่าคอมมิชชัน']);
    fireEvent.keyDown(search, { key: 'Enter' });
    expect((await screen.findByTestId('pathname')).textContent).toBe('/commissions');
  });

  // Production builds are locked: a role keeps its own bar, minus what the lock hides, and falls back to the
  // staff bar when no work link is left. The lock itself must hide exactly what the phone launcher hides.
  it.each([
    [{ role: 'import' }, ['งานนำเข้า', 'คิวขอราคา', 'การขนส่ง']],
    [{ role: 'account' }, ['ภาพรวมการเงิน', 'งานการเงิน', 'ใบกำกับภาษี', 'เอกสารขาย']],
    // The planner's one work page, การขนส่ง, survives the lock: `/` sends them there.
    [{ role: 'warehouse', canPlanDeliveries: true }, ['การขนส่ง', 'วันลา', 'เวลาทำงาน', 'คำขอเงินพิเศษ']],
    // Spec 0023: every warehouse person works from การขนส่ง, not only the manager.
    [{ role: 'warehouse' }, ['การขนส่ง', 'วันลา', 'เวลาทำงาน', 'คำขอเงินพิเศษ']],
    [{ role: 'qc' }, ['หน้าแรก', 'วันลา', 'เวลาทำงาน', 'คำขอเงินพิเศษ']],
  ])('under the lock, places %o and shows nothing the launcher hides', async (role, bar) => {
    vi.stubEnv('VITE_SELF_SERVICE_ONLY', 'true');
    vi.resetModules();
    const { AppShell: LockedShell } = await import('./AppShell.jsx');
    const user = person(role);
    const phone = render(shellTree(LockedShell, user, ['/']));
    openLauncher();
    const allowed = [...hrefsIn(launcherNav()), '/profile', '/tax-allowance'];
    phone.unmount();

    stubDesktop();
    render(shellTree(LockedShell, user, ['/']));
    expect(barLabels()).toEqual(bar);
    expect(new Set(desktopHrefs())).toEqual(new Set(allowed));
    vi.unstubAllEnvs();
    vi.resetModules();
  });
});

// Desktop has no มีอะไรใหม่ pill: the avatar carries the unread-release dot and opens that release (marking it read).
// ≤720px: the bottom tab bar per home board, and เมนู listing everything the launcher offers.
describe('AppShell phone shell', () => {
  afterEach(() => vi.unstubAllGlobals());
  const stubPhone = () => vi.stubGlobal('matchMedia', (query) => ({
    matches: query === '(max-width: 720px)', addEventListener: () => {}, removeEventListener: () => {},
  }));
  const phoneTree = (user, path) => (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/" element={<AppShell user={user} employee={null} onLogout={vi.fn()} pendingRequestCount={0} />}>
            <Route path="menu" element={<PhoneMenuPage />} />
            <Route path="*" element={<PageStub />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const tabLabels = () => within(screen.getByRole('navigation', { name: 'เมนูหลัก' })).getAllByRole('link').map((l) => l.textContent);

  it.each([
    [{ role: 'sales' }, ['งาน', 'เอกสารขาย', 'แจ้งเตือน', 'เมนู']],
    [{ role: 'employee' }, ['หน้าหลัก', 'ลา', 'แจ้งเตือน', 'เมนู']],
    [{ role: 'hr' }, ['หน้าหลัก', 'อนุมัติ', 'พนักงาน', 'เมนู']],
    [{ role: 'ceo' }, ['ภาพรวม', 'อนุมัติ', 'งาน', 'เมนู']],
    [{ role: 'account' }, ['ภาพรวม', 'การเงิน', 'แจ้งเตือน', 'เมนู']],
    [{ role: 'import' }, ['ภาพรวม', 'ขอราคา', 'แจ้งเตือน', 'เมนู']],
    [{ role: 'warehouse', canPlanDeliveries: true }, ['การขนส่ง', 'แจ้งเตือน', 'เมนู']],
    [{ role: 'qc' }, ['หน้าหลัก', 'ลา', 'แจ้งเตือน', 'เมนู']],
  ])('gives %o its drawn tabs and keeps every launcher destination on เมนู', async (role, tabs) => {
    const user = { employeeId: 4, name: 'ทดสอบ', email: 'x@test.local', ...role };
    const tablet = renderShell(user);
    const launcher = hrefsIn(launcherNav());
    tablet.unmount();

    stubPhone();
    render(phoneTree(user, '/menu'));
    expect(tabLabels()).toEqual(tabs);
    expect(screen.queryByRole('button', { name: 'เมนู' })).toBeNull();
    const menuHrefs = screen.getAllByRole('link').map((l) => l.getAttribute('href'));
    expect(menuHrefs).toEqual(expect.arrayContaining([...launcher, '/profile', '/tax-allowance']));
    expect(screen.getByRole('button', { name: 'ออกจากระบบ' })).toBeTruthy();
  });

  it('counts unread notifications on แจ้งเตือน and gives a menu page a back link to เมนู', async () => {
    api.notifications.list.mockResolvedValueOnce({ notifications: [{ id: 1, type: 'SUBMITTED', read: false }, { id: 2, type: 'PAYMENT_OVERDUE', read: false }, { id: 3, type: 'SUBMITTED', read: true }, { id: 4, type: 'PAYMENT_RECEIVED', read: false }] });
    stubPhone();
    render(phoneTree({ role: 'employee', employeeId: 4, name: 'ทดสอบ', email: 'x@test.local' }, '/attendance'));
    expect(await screen.findByRole('link', { name: 'แจ้งเตือน 2 รายการใหม่' })).toBeTruthy();
    expect(within(screen.getByRole('navigation', { name: 'เมนูหลัก' })).getByRole('link', { name: 'เมนู' }).getAttribute('aria-current')).toBe('page');
    expect(within(screen.getByTestId('phone-bar')).getByRole('link', { name: 'เมนู' }).getAttribute('href')).toBe('/menu');
    expect(within(screen.getByTestId('phone-bar')).getByRole('heading').textContent).toBe('เวลาทำงาน');
  });
  it('puts the unread count on เมนู for a role without a แจ้งเตือน tab', async () => {
    api.notifications.list.mockResolvedValueOnce({ notifications: [{ id: 1, type: 'PROFILE_REQUEST_SUBMITTED', read: false }] });
    stubPhone();
    render(phoneTree({ role: 'hr', employeeId: 4, name: 'ทดสอบ', email: 'x@test.local' }, '/employees'));
    expect(await screen.findByRole('link', { name: 'เมนู 1 รายการใหม่' })).toBeTruthy();
  });
});

describe('desktop UserMenu release notice', () => {
  it('shows the unread dot and opens the unread release, else the plain page', () => {
    const id = latestRelease().id;
    const renderMenu = (notifications) => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
      client.setQueryData(notificationsQueryOptions.queryKey, notifications);
      const onNavigate = vi.fn();
      const view = render(
        <QueryClientProvider client={client}><MemoryRouter>
          <UserMenu desktop user={{ name: 'ทดสอบ', email: 't@example.invalid' }} onNavigate={onNavigate} onLogout={() => {}} />
        </MemoryRouter></QueryClientProvider>,
      );
      fireEvent.click(screen.getByRole('button', { name: /เมนูผู้ใช้/ }));
      fireEvent.click(screen.getByRole('menuitem', { name: /มีอะไรใหม่/ }));
      return { onNavigate, view };
    };

    const unread = renderMenu([{ id: 1, type: 'RELEASE_NOTE', read: false, link: `/whats-new/${id}` }]);
    expect(screen.getByTestId('whats-new-unread-dot')).toBeTruthy();
    expect(unread.onNavigate).toHaveBeenCalledWith(`/whats-new/${id}`);
    unread.view.unmount();

    const read = renderMenu([{ id: 1, type: 'RELEASE_NOTE', read: true, link: `/whats-new/${id}` }]);
    expect(screen.queryByTestId('whats-new-unread-dot')).toBeNull();
    expect(read.onNavigate).toHaveBeenCalledWith('/whats-new');
  });
});
