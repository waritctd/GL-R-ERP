import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { canAccessPath } from '../src/app/permissions.js';
import { REAL_ROLES } from './helpers/accounts.js';
import { loginAs, sessionUser, spaGoto } from './helpers/auth.js';

// WHOLE-APP ROUTE COVERAGE — every route in App.jsx, opened by every seeded role, in a real browser against
// the real backend. For every route a role may open, the page must actually LOAD — no error boundary, and no
// 5xx from any request it fires.

// Concrete ids for the dynamic segments.
const ROUTES = [
  '/',
  '/hr',
  '/employees',
  '/employees/4', // DEMO-HR01 (V21) — a real employee row
  '/requests',
  '/my-requests', // Navigate alias → /profile
  '/profile',
  '/tax-allowance',
  '/tax-allowance-review',
  '/employee-requests',
  '/overtime', // Navigate alias → /employee-requests?tab=ot
  '/leave',
  '/leave/new',
  '/leave/policy', // ประกาศวันลา summary (phone board M87), every self-service role (reads the leave policy document)
  '/payroll',
  '/payroll/deduction-shortfalls', // Garnishment shortfall ledger (read surface)
  '/payroll/deduction-consents', // Written-consent register (read + write surface)
  '/settings/leave-policy', // §5 announcement PDF upload
  '/settings/attendance-calendar',
  '/attendance',
  '/people-insights', // วิเคราะห์การลาและเวลาเข้างาน — ceo/hr (and team heads); with no teams configured it renders the whole-company view
  '/tickets',
  '/tickets/1', // DEMO-TKT-01 (V21) — a real deal
  '/tickets/1/deposit',
  '/tickets/1/import-requests/1',
  '/visits', // นัดเข้าพบ — sales: own week (GET /api/sales/visits); sales_manager / ceo: team grid; every other role refuses
  '/pricing-requests',
  '/pricing-requests/1',
  '/pricing-requests/new',
  // Direct deal quotation. '/quotations/1' is deliberately a
  // placeholder: the demo seed has no sales.quotation row with origin='DEAL_DIRECT', so this
  // asserts the detail page handles "no such record" with its error panel rather than an error
  // boundary — the case the header calls out as worth asserting in its own right.
  '/quotations',
  '/quotations/new',
  '/quotations/1',
  '/fulfilment', // การขนส่ง — Import's fulfilment workspace (import/ceo; every other role refuses)
  '/import-treasury', // การเงินนำเข้า — import edits, ceo and account read (GET /api/import-treasury/factories; every other role refuses)
  '/my-orders', // ของที่ฉันสั่ง — every incoming order of the caller (GET /api/my-incoming)
  '/import/deals/1', // Import's own per-deal page (GET /api/import/deals/{id}; import/ceo, import row-scoped)
  '/commissions',
  '/payment-slips', // แนบสลิป — sales / sales_manager send customer slips; every other role refuses
  '/finance',
  '/finance/deals/1', // Account's own per-deal finance page (GET /api/finance/deals/{id}; account/ceo, account row-scoped)
  '/finance/receipts-import', // Express receipts upload (GET /api/sales/receipt-imports/latest; account only — ceo refused by guard and service)
  '/tax-invoices', // ใบกำกับภาษี — account and warehouse (read only) and tax invoice grant holders; every other role refuses
  '/price-import',
  '/ceo-settings',
  '/catalog',
  '/stock', // สต็อก — read only stock on hand (GET /api/stock/models)
  '/notifications', // แจ้งเตือน — the phone tab bar's notifications page, every role (reads the bell's own list)
  '/menu', // เมนู — the phone tab bar's full menu page, every role (built from the user's own nav items)
  '/whats-new', // มีอะไรใหม่ — release notice, every role (static content; no API call to render)
  '/whats-new/v2.0.0', // the same page pinned to one release: where the bell row and the email link land
];

// Declared in App.jsx but deliberately outside this sweep, each with the reason.
const EXCLUDED_ROUTE_PATTERNS = [
  // The catch-all; it has no path of its own, it redirects whatever is left to '/'.
  '*',
  // A test-only probe component mounted for the mock suite's SafeForm guard spec — not a product route, and not
  // something a real user can reach meaningfully.
  '/__e2e/safe-form-submitter-probe',
  // One shipment round: no seeded round has a stable id, so cash-and-ops.spec.js opens a round it creates itself.
  '/fulfilment/rounds/:id',
  // One delivery round to the customer (S4): no seeded round has a stable id; the backend IT and the mock tests walk every role.
  '/shipping/rounds/:rid',
  // Old warehouse address: a bare redirect to '/fulfilment', which ROUTES already sweeps.
  '/warehouse',
  // Admin-only portal activity log. NO seeded persona holds the admin capability, so every
  // persona this suite can log in as gets the access-denied page — sweeping it would assert
  // nothing about the page itself.
  //
  // ⚠️ Seeding an admin persona to close this is NOT the fix, and would be actively harmful.
  // The personas live in db/migration-demo, and render.yaml pins
  // SPRING_FLYWAY_LOCATIONS=classpath:db/migration,classpath:db/migration-demo on the service
  // that serves REAL production, so the demo accounts exist in the prod database too. A demo
  // admin persona would therefore grant is_admin on production.
  //
  // The gate itself is covered where it belongs: ActivityLogAuthzIntegrationTest drives the real
  // service and repository against real Postgres, twelve cases, all wrong-way-round.
  '/activity-log',
  // Rights screen (S6): system admins only, same reason as '/activity-log' (no seeded persona is is_admin, and seeding one
  // would grant it on production). The gate is covered by GrantAdminIntegrationTest and the page by RightsPage.test.jsx.
  '/settings/rights',
  '/settings/rights/:employeeId',
];

function declaredRoutes() {
  // Parsed from the source rather than imported, because App.jsx's routes are JSX inside a component — there is
  // no exported table to read. This is the coverage oracle: it is what makes "the whole app" a claim the suite
  // re-checks rather than a claim made once.
  const appJsx = readFileSync(
    fileURLToPath(new URL('../src/App.jsx', import.meta.url)),
    'utf8'
  );
  return [...appJsx.matchAll(/path="([^"]+)"/g)].map((match) => match[1]);
}

/** '/employees/4' → '/employees/:id', so a concrete route can be matched to its declaration. */
function toPattern(route, declared) {
  if (declared.includes(route)) return route;
  const segments = route.split('/');
  return (
    declared.find((candidate) => {
      const candidateSegments = candidate.split('/');
      if (candidateSegments.length !== segments.length) return false;
      return candidateSegments.every(
        (segment, i) => segment.startsWith(':') || segment === segments[i]
      );
    }) ?? null
  );
}

test.describe('route coverage is complete', () => {
  test('every route declared in App.jsx is swept or explicitly excluded', () => {
    const declared = declaredRoutes();
    expect(declared.length, 'parsed no routes out of App.jsx — the regex has gone stale').
      toBeGreaterThan(20);

    const coveredPatterns = new Set(
      ROUTES.map((route) => toPattern(route, declared)).filter(Boolean)
    );
    const uncovered = declared.filter(
      (route) => !EXCLUDED_ROUTE_PATTERNS.includes(route) && !coveredPatterns.has(route)
    );

    expect(
      uncovered,
      'routes exist in App.jsx that this suite never opens — add them to ROUTES (with a ' +
        'concrete id if they are dynamic), or to EXCLUDED_ROUTE_PATTERNS with a reason'
    ).toEqual([]);
  });

  test('every route in ROUTES still exists in App.jsx', () => {
    const declared = declaredRoutes();
    const orphaned = ROUTES.filter((route) => toPattern(route, declared) === null);
    // The other direction: a route deleted from the app should not linger here quietly passing as "denied to
    // everyone" — which is exactly what a removed route looks like.
    expect(orphaned, 'ROUTES entries with no matching <Route> in App.jsx').toEqual([]);
  });
});

test.describe('every role can open every route it is allowed to open', () => {
  for (const role of REAL_ROLES) {
    test(`${role} — all ${ROUTES.length} routes load or refuse cleanly`, async ({ page }) => {
      test.setTimeout(180_000);

      await loginAs(page, role);
      // The real principal, straight from the session — see this file's header.
      const user = await sessionUser(page);
      expect(user.role).toBe(role);

      // Attributed to whichever route was open when the response landed — a bare list of failing endpoints would say
      // a page somewhere is broken without saying which one.
      let currentRoute = '(during login)';
      const serverErrors = [];
      page.on('response', (response) => {
        if (response.status() >= 500 && response.url().includes('/api/')) {
          serverErrors.push(
            `${currentRoute} → ${response.status()} ${new URL(response.url()).pathname}`
          );
        }
      });

      // Uncaught JS exceptions, attributed the same way. Those leave the page looking fine and silently broken,
      // which is precisely the failure this sweep could not see before. Asserted with no allowlist, because an
      // uncaught exception has no benign form.
      const pageErrors = [];
      page.on('pageerror', (error) => {
        pageErrors.push(`${currentRoute} → ${error.name}: ${error.message}`);
      });

      const crashed = [];
      const misrendered = [];

      for (const route of ROUTES) {
        currentRoute = route;
        await spaGoto(page, route);
        // Settle before waiting on idle. React Query fires this route's requests during the render that follows
        // popstate, so networkidle asked for immediately would resolve against the PREVIOUS route's quiet network and
        // wave this one through unloaded.
        await page.waitForTimeout(250);
        await page
          .waitForLoadState('networkidle', { timeout: 15_000 })
          .catch(() => {/* a page that keeps polling never idles; the checks below still hold */});

        const allowed = canAccessPath(route, user);
        // A denied route may refuse by REDIRECTING to a page the role can use, rather than by showing the AccessDenied
        // heading — e.g. import hitting a deal page (`/tickets/:id`) is sent to its own `/import/deals/:id`
        // (RequireAccess; pinned in RequireAccess.test.jsx).
        const landedPath = new URL(page.url()).pathname;
        const redirectedAway = landedPath !== route.split('?')[0];
        const deniedShown = await page
          .getByRole('heading', { name: 'ไม่มีสิทธิ์เข้าถึงหน้านี้' })
          .isVisible()
          .catch(() => false);
        // ErrorBoundary's DefaultErrorFallback — a component threw while rendering this route.
        const boundaryShown = await page
          .getByText('โหลดหน้านี้ไม่สำเร็จ')
          .first()
          .isVisible()
          .catch(() => false);

        if (boundaryShown) crashed.push(route);
        if (allowed && deniedShown) misrendered.push(`${route} — allowed but refused`);
        if (!allowed && !deniedShown && !redirectedAway) misrendered.push(`${route} — denied but rendered`);
      }

      expect(crashed, `${role}: routes that hit the React error boundary`).toEqual([]);
      expect(misrendered, `${role}: guard disagreed with canAccessPath`).toEqual([]);
      expect(serverErrors, `${role}: 5xx responses while walking the app`).toEqual([]);
      expect(pageErrors, `${role}: uncaught JS exceptions while walking the app`).toEqual([]);
    });
  }
});
