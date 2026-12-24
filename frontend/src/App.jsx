import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from './api/index.js';
import { AppShell } from './components/layout/AppShell.jsx';
import { Toast } from './components/common/Toast.jsx';
import { Button } from './components/common/Button.jsx';
import { StatePanel } from './components/common/StatePanel.jsx';
import { RouteFallback } from './components/common/RouteFallback.jsx';
import { LoginPage } from './features/auth/LoginPage.jsx';
import { ForgotPasswordPage } from './features/auth/ForgotPasswordPage.jsx';
import { ResetPasswordPage } from './features/auth/ResetPasswordPage.jsx';
import { useHrData } from './hooks/useHrData.js';
import { useToast } from './hooks/useToast.js';
import { useDocumentChain } from './features/documentChain/documentChain.js';
import { SALES_ENABLED } from './app/features.js';
import { hasPermission, isDivisionManager, isWarehouseStaff, landsOnSelfService } from './app/permissions.js';
import { RequireAccess } from './app/RequireAccess.jsx';
import { userFromAuthResponse } from './app/authUser.js';
import { clearLastPage, recordPage } from './features/whatsNew/lastPage.js';

// Route pages are code-split: each import() becomes its own chunk, loaded on navigation. This keeps the entry
// bundle lean (heavy deps like zod, react-hook-form, and @tanstack/react-table travel with the pages that use
// them, not the initial load).
const toDefault = (name) => (module) => ({ default: module[name] });
const ChangePasswordModal = lazy(() => import('./features/auth/ChangePasswordModal.jsx').then(toDefault('ChangePasswordModal')));
const PeopleInsightsPage = lazy(() => import('./features/insights/PeopleInsightsPage.jsx').then(toDefault('PeopleInsightsPage')));
const HrDashboard = lazy(() => import('./features/dashboard/HrDashboard.jsx').then(toDefault('HrDashboard')));
const HrOverview = lazy(() => import('./features/dashboard/HrOverview.jsx').then(toDefault('HrOverview')));
const NotificationsPage = lazy(() => import('./features/notifications/NotificationsPage.jsx').then(toDefault('NotificationsPage')));
const PhoneMenuPage = lazy(() => import('./components/layout/PhoneMenuPage.jsx').then(toDefault('PhoneMenuPage')));
const EmployeeDashboard = lazy(() => import('./features/dashboard/EmployeeDashboard.jsx').then(toDefault('EmployeeDashboard')));
const InvoiceQueueLink = lazy(() => import('./features/tickets/delivery/InvoiceQueue.jsx').then(toDefault('InvoiceQueueLink')));
const TaxInvoicesPage = lazy(() => import('./features/tickets/delivery/TaxInvoicesPage.jsx').then(toDefault('TaxInvoicesPage')));
const StockPage = lazy(() => import('./features/stock/StockPage.jsx').then(toDefault('StockPage')));
const IrDraftPage = lazy(() => import('./features/tickets/IrDraftPage.jsx').then(toDefault('IrDraftPage')));
const SalesOverview = lazy(() => import('./features/dashboard/SalesOverview.jsx').then(toDefault('SalesOverview')));
// CEO's exec-cockpit landing (docs/role-scoped-views.md).
const CeoOverview = lazy(() => import('./features/dashboard/CeoOverview.jsx').then(toDefault('CeoOverview')));
const ImportOverview = lazy(() => import('./features/dashboard/ImportOverview.jsx').then(toDefault('ImportOverview')));
const EmployeeSelfService = lazy(() => import('./features/dashboard/EmployeeSelfService.jsx').then(toDefault('EmployeeSelfService')));
const DivisionManagerOverview = lazy(() => import('./features/dashboard/DivisionManagerOverview.jsx').then(toDefault('DivisionManagerOverview')));
// Role-scoped views: Sales Manager's team-cockpit Overview (landing).
const ManagerOverview = lazy(() => import('./features/dashboard/ManagerOverview.jsx').then(toDefault('ManagerOverview')));
const WhatsNewPage = lazy(() => import('./features/whatsNew/WhatsNewPage.jsx').then(toDefault('WhatsNewPage')));
const RightsPage = lazy(() => import('./features/rights/RightsPage.jsx').then(toDefault('RightsPage')));
const ActivityLogPage = lazy(() => import('./features/activityLog/ActivityLogPage.jsx').then(toDefault('ActivityLogPage')));
const EmployeeListPage = lazy(() => import('./features/employees/EmployeeListPage.jsx').then(toDefault('EmployeeListPage')));
const EmployeeDetailPage = lazy(() => import('./features/employees/EmployeeDetailPage.jsx').then(toDefault('EmployeeDetailPage')));
const ProfileRequestsPage = lazy(() => import('./features/profileRequests/ProfileRequestsPage.jsx').then(toDefault('ProfileRequestsPage')));
const ProfilePage = lazy(() => import('./features/profile/ProfilePage.jsx').then(toDefault('ProfilePage')));
const AttendancePage = lazy(() => import('./features/attendance/AttendancePage.jsx').then(toDefault('AttendancePage')));
const RequestsPage = lazy(() => import('./features/requests/RequestsPage.jsx').then(toDefault('RequestsPage')));
// Tabbed leave shell -- see LeaveSurfacePage.jsx's doc comment.
const LeaveSurfacePage = lazy(() => import('./features/leave/LeaveSurfacePage.jsx').then(toDefault('LeaveSurfacePage')));
// The 3-step /leave/new route the "ยื่นคำขอลา" CTA navigates to -- see LeaveRequestPage.jsx's doc comment.
const LeaveRequestPage = lazy(() => import('./features/leave/LeaveRequestPage.jsx').then(toDefault('LeaveRequestPage')));
const LeavePolicyPage = lazy(() => import('./features/leave/LeavePolicyPage.jsx').then(toDefault('LeavePolicyPage')));
const AllDealsPage = lazy(() => import('./features/tickets/AllDealsPage.jsx').then(toDefault('AllDealsPage')));
const VisitsPage = lazy(() => import('./features/salesBoard/VisitsPage.jsx').then(toDefault('VisitsPage')));
import { AccountFinanceRedirect, TicketDetailRoute } from './features/tickets/TicketDetailRoute.jsx';
const CommissionPage = lazy(() => import('./features/commissions/CommissionPage.jsx').then(toDefault('CommissionPage')));
// Role-scoped views: Account's money Overview (landing) + งานการเงิน worklist.
const AccountOverview = lazy(() => import('./features/dashboard/AccountOverview.jsx').then(toDefault('AccountOverview')));
const AccountFinancePage = lazy(() => import('./features/finance/AccountFinancePage.jsx').then(toDefault('AccountFinancePage')));
const ReceiptsImportPage = lazy(() => import('./features/finance/ReceiptsImportPage.jsx').then(toDefault('ReceiptsImportPage')));
const PaymentSlipsPage = lazy(() => import('./features/paymentSlips/PaymentSlipsPage.jsx').then(toDefault('PaymentSlipsPage')));
const FinanceDealPage = lazy(() => import('./features/finance/FinanceDealPage.jsx').then(toDefault('FinanceDealPage')));
const PayrollPage = lazy(() => import('./features/payroll/PayrollPage.jsx').then(toDefault('PayrollPage')));
const DeductionShortfallsPage = lazy(() => import('./features/payroll/DeductionShortfallsPage.jsx').then(toDefault('DeductionShortfallsPage')));
const DeductionConsentsPage = lazy(() => import('./features/payroll/DeductionConsentsPage.jsx').then(toDefault('DeductionConsentsPage')));
// ล.ย.01 tax-allowance declaration: employee self-service form + HR review register.
const TaxAllowancePage = lazy(() => import('./features/taxAllowance/TaxAllowancePage.jsx').then(toDefault('TaxAllowancePage')));
const TaxAllowanceReviewPage = lazy(() => import('./features/taxAllowance/TaxAllowanceReviewPage.jsx').then(toDefault('TaxAllowanceReviewPage')));
const DepositNoticePage = lazy(() => import('./features/deposits/DepositNoticePage.jsx').then(toDefault('DepositNoticePage')));
const DepositNoticeSkeleton = lazy(() => import('./features/deposits/DepositNoticePage.jsx').then(toDefault('DepositNoticeSkeleton')));
const CeoSettingsPage = lazy(() => import('./features/ceoSettings/CeoSettingsPage.jsx').then(toDefault('CeoSettingsPage')));
const PriceImportPage = lazy(() => import('./features/catalog/PriceImportPage.jsx').then(toDefault('PriceImportPage')));
const CatalogSearchPage = lazy(() => import('./features/catalog/CatalogSearchPage.jsx').then(toDefault('CatalogSearchPage')));
const PricingRequestQueuePage = lazy(() => import('./features/pricingRequests/PricingRequestQueuePage.jsx').then(toDefault('PricingRequestQueuePage')));
const ImportDealPage = lazy(() => import('./features/importDeal/ImportDealPage.jsx').then(toDefault('ImportDealPage')));
const ShipmentRoundPage = lazy(() => import('./features/fulfilment/ShipmentRoundPage.jsx').then(toDefault('ShipmentRoundPage')));
const ShippingRoundPage = lazy(() => import('./features/fulfilment/ShippingRoundPage.jsx').then(toDefault('ShippingRoundPage')));
const GoodsLoanPage = lazy(() => import('./features/fulfilment/GoodsLoanPage.jsx').then(toDefault('GoodsLoanPage')));
const GoodsReturnPage = lazy(() => import('./features/fulfilment/GoodsReturnPage.jsx').then(toDefault('GoodsReturnPage')));
const ImportTreasuryPage = lazy(() => import('./features/importTreasury/ImportTreasuryPage.jsx').then(toDefault('ImportTreasuryPage')));
const ShippingPage = lazy(() => import('./features/fulfilment/ShippingPage.jsx').then(toDefault('ShippingPage')));
const NewPricingRequestPage = lazy(() => import('./features/pricingRequests/NewPricingRequestPage.jsx').then(toDefault('NewPricingRequestPage')));
const PricingRequestDetailPage = lazy(() => import('./features/pricingRequests/PricingRequestDetailPage.jsx').then(toDefault('PricingRequestDetailPage')));
// Quotation v2 — direct deal quotation. Sibling feature to the PricingRequest chain above, not a
// replacement.
const QuotationListPage = lazy(() => import('./features/quotations/QuotationListPage.jsx').then(toDefault('QuotationListPage')));
const QuotationEditorPage = lazy(() => import('./features/quotations/QuotationEditorPage.jsx').then(toDefault('QuotationEditorPage')));
// Attendance calendar admin (hr.holiday / hr.work_schedule_assignment write API) — HR/CEO only,
// gated via canManageAttendanceCalendar. Never gated on SALES_ENABLED: this is attendance/HR-core,
// not the sales/CRM stack.
const AttendanceCalendarPage = lazy(() => import('./features/attendanceCalendar/AttendanceCalendarPage.jsx').then(toDefault('AttendanceCalendarPage')));
const LeavePolicyDocumentPage = lazy(() => import('./features/leave/LeavePolicyDocumentPage.jsx').then(toDefault('LeavePolicyDocumentPage')));
// e2e-only fixture — see the component's doc comment for why it exists. Route registration below is
// gated on VITE_USE_MOCKS, so it is unreachable in a production build (no VITE_ vars are set there)
// even though the lazy chunk still ships, like every other route in this file.
const SafeFormSubmitterProbe = lazy(() => import('./dev/SafeFormSubmitterProbe.jsx').then(toDefault('SafeFormSubmitterProbe')));

// Thin wrappers that source the ticket id from the URL for the frozen sales pages (they already
// fetch by id internally).
export function DepositNoticeRoute({ user, showToast }) {
  const { ticketId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  // "สร้าง" from the delivery request sheet (?returnTo=ship-request): back and after-issue land on that order's sheet again.
  const toRequest = searchParams.get('returnTo') === 'ship-request';
  const requestPath = `/tickets/${ticketId}?tab=ship&request=open`;
  const backToRequest = () => navigate(requestPath);
  // Opened from เอกสารขาย (?from=docs): back returns to its notice tab; ?edit=1 opens an issued notice in edit mode.
  const fromDocs = searchParams.get('from') === 'docs';
  // Opened from a quotation's chain card (?from=quotation&quotation=<id>): back returns to that quotation.
  const quotationParam = searchParams.get('quotation') ?? '';
  const fromQuotation = searchParams.get('from') === 'quotation' && /^[1-9]\d*$/.test(quotationParam) ? quotationParam : null;
  // The chain's flag says whether this viewer may write the deal's documents (the server refuses everyone else): it
  // gates ?edit=1 and the page's edit controls. Until it answers the page waits so its first render already knows;
  // a failed read shows an error with a retry (never a silently read-only page that hides the owner's buttons).
  const wantsEdit = searchParams.get('edit') === '1';
  const chain = useDocumentChain(ticketId);
  if (chain.isPending) return <DepositNoticeSkeleton />;
  if (chain.isError && chain.data == null) {
    return (
      <StatePanel
        state="error"
        title="โหลดสิทธิ์การแก้ไขไม่สำเร็จ"
        description="เปิดใบแจ้งมัดจำไม่ได้ในตอนนี้ กรุณาลองใหม่อีกครั้ง"
        action={<Button type="button" variant="secondary" onClick={() => chain.refetch()}>ลองใหม่</Button>}
      />
    );
  }
  const canWrite = chain.data?.viewer?.mayWriteDepositNotice === true;
  const backTo = toRequest ? requestPath : fromQuotation ? `/quotations/${fromQuotation}` : fromDocs ? '/quotations?doc=deposit' : `/tickets/${ticketId}`;
  return (
    <DepositNoticePage
      user={user}
      ticketId={ticketId}
      onBack={() => navigate(backTo)}
      backTo={backTo}
      backLabel={toRequest ? 'กลับไปที่คำขอ' : fromQuotation ? 'กลับไปใบเสนอราคา' : fromDocs ? 'กลับไปเอกสารขาย' : undefined}
      canWrite={canWrite}
      startEditing={wantsEdit && canWrite}
      quotationId={toRequest ? searchParams.get('quotation') : null}
      onIssued={toRequest ? backToRequest : undefined}
      showToast={showToast}
    />
  );
}

export function App() {
  const [user, setUser] = useState(null);
  const [restoringSession, setRestoringSession] = useState(true);
  const [loading, setLoading] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { toast, showToast, dismissToast } = useToast();
  // Remembered for the แจ้งปัญหา form (area pre-select); /whats-new itself is ignored by recordPage.
  // Signed out (or a different user) = nothing remembered, so the next user never inherits the previous page.
  useEffect(() => {
    if (!user) { clearLastPage(); return; }
    recordPage(`${location.pathname}${location.search}`);
  }, [user, location.pathname, location.search]);
  // A session that still owes a password change is confined by the backend to /api/auth/{me,
  // logout,change-password} (MustChangePasswordFilter) — every other endpoint 403s. They start the moment
  // handleChangePassword clears the flag.
  const dataUser = user?.mustChangePassword ? null : user;
  const {
    currentEmployee,
    employees,
    profileRequests,
    dashboardSummary,
    taxAllowanceSummary,
    resetData,
    createEmployee,
    updateEmployee,
    createProfileRequest,
    reviewProfileRequest,
  } = useHrData({ user: dataUser, showToast });

  const ownRequests = useMemo(
    () => profileRequests.filter((request) => request.employeeId === currentEmployee?.id),
    [profileRequests, currentEmployee],
  );
  const isEmployeeExperience = hasPermission(user?.role, 'canUseEmployeeExperience');
  const pendingCount = (isEmployeeExperience ? ownRequests : profileRequests).filter((request) => request.status === 'pending').length;
  const dashboardRequests = isEmployeeExperience && !user?.manager ? ownRequests : profileRequests;
  // A plain, non-managing employee (role==='employee', not a division manager) lands on the
  // self-service view instead of the shared EmployeeDashboard. 'warehouse'/'qc' keep
  // EmployeeDashboard. `!isDivisionManager(user)` reuses the single source of truth (permissions.js);
  // a manager-flagged employee lands on DivisionManagerOverview above, never here.
  const isPlainEmployee = user?.role === 'employee' && !isDivisionManager(user);
  // Release lockdown (SELF_SERVICE_ONLY — see app/features.js). A locked role short-circuits the
  // role -> Overview chain below to the self-service landing, except the roles that keep their own
  // dashboard (permissions.js#landsOnSelfService). Path access is RequireAccess's job, not this.
  const selfServiceLocked = landsOnSelfService(user);

  useEffect(() => {
    let alive = true;
    async function restoreSession() {
      try {
        const response = await api.auth.me();
        if (!alive) return;
        setUser(userFromAuthResponse(response));
      } catch {
        if (alive) setUser(null);
      } finally {
        if (alive) setRestoringSession(false);
      }
    }
    restoreSession();
    return () => { alive = false; };
  }, []);

  async function handleLogin(payload) {
    setLoading(true);
    setLoginError('');
    try {
      const response = await api.auth.login(payload);
      setUser(userFromAuthResponse(response));
      showToast('success', 'เข้าสู่ระบบสำเร็จ');
    } catch (error) {
      // Never surface the raw server message on the login screen (it's English — see AuthService.INVALID_CREDENTIALS
      // / mockApi's matching 401). Map by HTTP status (client.js's ApiError carries one) to Thai copy instead.
      setLoginError(
        error.status === 401
          ? 'อีเมลหรือรหัสผ่านไม่ถูกต้อง'
          : 'เข้าสู่ระบบไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleChangePassword(payload) {
    setChangingPassword(true);
    try {
      const response = await api.auth.changePassword(payload);
      setUser(userFromAuthResponse(response));
      showToast('success', 'เปลี่ยนรหัสผ่านเรียบร้อย');
    } finally {
      setChangingPassword(false);
    }
  }

  async function handleLogout() {
    await api.auth.logout();
    setUser(null);
    resetData();
    navigate('/');
  }

  if (restoringSession) {
    return <RouteFallback />;
  }

  if (!user) {
    // Self-service forgot-password: /forgot-password and /reset-password are handled as alternate views WITHIN
    // this logged-out branch, switched on the raw pathname, rather than as entries in the authenticated <Routes>
    // tree below.
    let loggedOutView;
    if (location.pathname === '/forgot-password') {
      loggedOutView = <ForgotPasswordPage onNavigateToLogin={() => navigate('/login')} />;
    } else if (location.pathname === '/reset-password') {
      loggedOutView = (
        <ResetPasswordPage
          onNavigateToLogin={() => navigate('/login')}
          onNavigateToForgotPassword={() => navigate('/forgot-password')}
        />
      );
    } else {
      loggedOutView = <LoginPage onLogin={handleLogin} loading={loading} error={loginError} />;
    }
    return (
      <>
        {loggedOutView}
        <Toast toast={toast} onDismiss={dismissToast} />
      </>
    );
  }

  if (user.mustChangePassword) {
    return (
      <>
        <Suspense fallback={<RouteFallback />}>
          <ChangePasswordModal
            forced
            loading={changingPassword}
            onSubmit={handleChangePassword}
            onLogout={handleLogout}
          />
        </Suspense>
        <Toast toast={toast} onDismiss={dismissToast} />
      </>
    );
  }

  return (
    <>
      <Routes>
        <Route
          element={(
            <AppShell
              user={user}
              employee={currentEmployee}
              onLogout={handleLogout}
              pendingRequestCount={pendingCount}
              showToast={showToast}
            />
          )}
        >
          <Route
            path="/"
            element={(
              // Role-scoped views: each role's landing branches off `/` to its own Overview instead of the generic
              // EmployeeDashboard — this generalizes into a role -> Overview map as more roles ship their own (see
              // docs/role-scoped-views.md).
              <>
              {/* The invoice issuer's one line to their queue at /tax-invoices. */}
              {user.canIssueTaxInvoice && user.role !== 'import' && SALES_ENABLED ? (
                <div className="mb-[18px] mobile:mb-4"><InvoiceQueueLink /></div>
              ) : null}
              {(user.canPlanDeliveries || isWarehouseStaff(user)) && SALES_ENABLED ? (
                // The warehouse's one page is การขนส่ง, opened on ส่งของออก (spec 0023: every warehouse person, not only the manager).
                <Navigate to="/fulfilment" replace />
              ) : selfServiceLocked ? (
                user.employeeId ? (
                  <EmployeeSelfService
                    user={user}
                    employee={currentEmployee}
                    profileRequests={dashboardRequests}
                    dashboardSummary={dashboardSummary}
                    taxAllowanceSummary={taxAllowanceSummary}
                    showToast={showToast}
                  />
                ) : (
                  <EmployeeDashboard
                    user={user}
                    employee={currentEmployee}
                    profileRequests={dashboardRequests}
                    dashboardSummary={dashboardSummary}
                    taxAllowanceSummary={taxAllowanceSummary}
                    showToast={showToast}
                  />
                )
              ) : user.role === 'hr' ? (
                <HrOverview
                  employees={employees}
                  dashboardSummary={dashboardSummary}
                  profileRequests={profileRequests}
                />
              ) : user.role === 'sales_manager' && SALES_ENABLED ? (
                <ManagerOverview user={user} employee={currentEmployee} dashboardSummary={dashboardSummary} showToast={showToast} />
              ) : user.role === 'sales' && SALES_ENABLED ? (
                <SalesOverview user={user} employee={currentEmployee} showToast={showToast} />
              ) : user?.role === 'ceo' && SALES_ENABLED ? (
                <CeoOverview
                  user={user}
                  employee={currentEmployee}
                  dashboardSummary={dashboardSummary}
                />
              ) : user.role === 'import' && SALES_ENABLED ? (
                <ImportOverview user={user} employee={currentEmployee} showToast={showToast} />
              ) : user.role === 'account' && SALES_ENABLED ? (
                <AccountOverview user={user} employee={currentEmployee} dashboardSummary={dashboardSummary} showToast={showToast} />
              ) : isDivisionManager(user) ? (
                <DivisionManagerOverview
                  user={user}
                  employee={currentEmployee}
                  dashboardSummary={dashboardSummary}
                  showToast={showToast}
                />
              ) : isPlainEmployee ? (
                <EmployeeSelfService
                  user={user}
                  employee={currentEmployee}
                  profileRequests={dashboardRequests}
                  dashboardSummary={dashboardSummary}
                  taxAllowanceSummary={taxAllowanceSummary}
                  showToast={showToast}
                />
              ) : (
                <EmployeeDashboard
                  user={user}
                  employee={currentEmployee}
                  profileRequests={dashboardRequests}
                  dashboardSummary={dashboardSummary}
                  taxAllowanceSummary={taxAllowanceSummary}
                  showToast={showToast}
                />
              )}
              </>
            )}
          />
          {/* The phone tab bar's แจ้งเตือน and เมนู (components/layout/PhoneShell.jsx): open to everyone, like `/`. */}
          <Route path="/notifications" element={<NotificationsPage user={user} employee={currentEmployee} />} />
          <Route path="/menu" element={<PhoneMenuPage />} />

          <Route element={<RequireAccess user={user} />}>
            <Route
              path="/hr"
              element={(
                <HrDashboard
                  employee={currentEmployee}
                  employees={employees}
                  profileRequests={profileRequests}
                  dashboardSummary={dashboardSummary}
                />
              )}
            />
            <Route
              path="/employees"
              element={(
                <EmployeeListPage
                  user={user}
                  employees={employees}
                  onCreateEmployee={createEmployee}
                />
              )}
            />
            <Route
              path="/employees/:id"
              element={<EmployeeDetailPage user={user} onUpdateEmployee={updateEmployee} showToast={showToast} />}
            />
            <Route
              path="/requests"
              element={<ProfileRequestsPage profileRequests={profileRequests} onReview={reviewProfileRequest} showToast={showToast} />}
            />
            {/* The request table now lives on /profile. This route stays registered as an alias so existing notification
             * deep-links resolve instead of falling through to the 404 route. */}
            {/* Admin-only. permissions.js guards it on user.admin and exempts it narrowly from the self-service lockdown;
             * the server re-checks hr.employee.is_admin per call. */}
            <Route path="/activity-log" element={<ActivityLogPage />} />
            <Route path="/settings/rights" element={<RightsPage />} />
            <Route path="/settings/rights/:employeeId" element={<RightsPage />} />
            <Route path="/tax-invoices" element={<TaxInvoicesPage user={user} />} />
            <Route path="/stock" element={<StockPage />} />
            {/* มีอะไรใหม่: every employee (SELF_SERVICE_PATHS). The bell row and the release email link to /whats-new/:id. */}
            <Route path="/whats-new" element={<WhatsNewPage user={user} showToast={showToast} />} />
            <Route path="/whats-new/:releaseId" element={<WhatsNewPage user={user} showToast={showToast} />} />
            <Route path="/my-requests" element={<Navigate to="/profile" replace />} />
            <Route
              path="/profile"
              element={(
                <ProfilePage
                  user={user}
                  employee={currentEmployee}
                  profileRequests={ownRequests}
                  onCreateRequest={createProfileRequest}
                  taxAllowanceSummary={taxAllowanceSummary}
                  onChangePassword={handleChangePassword}
                  changingPassword={changingPassword}
                />
              )}
            />
            {/* ล.ย.01 tax-allowance declaration. Guarded in permissions.js's
                PATH_GUARDS — `/tax-allowance` needs an employeeId (same shape as /profile),
                `/tax-allowance-review` needs canViewTaxAllowanceRegister (hr/ceo). */}
            <Route
              path="/tax-allowance"
              element={<TaxAllowancePage user={user} showToast={showToast} />}
            />
            <Route
              path="/tax-allowance-review"
              element={<TaxAllowanceReviewPage user={user} showToast={showToast} />}
            />
            <Route
              path="/employee-requests"
              element={<RequestsPage user={user} currentEmployee={currentEmployee} showToast={showToast} />}
            />
            {/* /overtime moves into the combined /employee-requests tab bar (OT + welfare). This alias keeps existing
             * notification deep-links (OvertimeService hardcodes "/overtime") resolving to the OT tab instead of falling
             * through to the 404 route. */}
            <Route path="/overtime" element={<Navigate to="/employee-requests?tab=ot" replace />} />
            <Route
              path="/leave"
              element={<LeaveSurfacePage user={user} currentEmployee={currentEmployee} showToast={showToast} />}
            />
            {/* Leave-request composer: deep-linkable so the empty state, a
                rejected row's "ยื่นคำขอใหม่", and the auto-rejection notification can all link
                straight into a prefilled step (?type=&start=&end=). */}
            <Route
              path="/leave/new"
              element={<LeaveRequestPage user={user} currentEmployee={currentEmployee} showToast={showToast} />}
            />
            <Route path="/leave/policy" element={<LeavePolicyPage />} />
            <Route path="/people-insights" element={<PeopleInsightsPage />} />
            <Route
              path="/payroll"
              element={<PayrollPage user={user} showToast={showToast} />}
            />
            {/* Garnishment shortfall ledger. Its own
                route rather than a PayrollPage section: the endpoint takes no month parameter and
                orders across every period, where PayrollPage is scoped to one selected month. */}
            <Route
              path="/payroll/deduction-shortfalls"
              element={<DeductionShortfallsPage />}
            />
            {/* Written-consent register. Its
                own route for the same reason as the ledger above: the endpoint is cross-month and
                takes no period, where PayrollPage is scoped to one selected month. Read is hr+ceo;
                the hr-only write is gated inside the page. */}
            <Route
              path="/payroll/deduction-consents"
              element={<DeductionConsentsPage user={user} showToast={showToast} />}
            />
            {/* Attendance calendar admin — HR/CEO only. */}
            <Route
              path="/settings/attendance-calendar"
              element={<AttendanceCalendarPage user={user} showToast={showToast} />}
            />
            {/* §5 announcement PDF upload — HR/CEO
                only. A settings route rather than a control on /leave: that page is guarded for
                every employee, and this is an administrative write on the document governing them. */}
            <Route
              path="/settings/leave-policy"
              element={<LeavePolicyDocumentPage showToast={showToast} />}
            />
            {/* Frozen sales stack — param-wired to keep working / URL-addressable. */}
            {SALES_ENABLED && (
              <>
                <Route
                  path="/tickets"
                  element={<AllDealsPage user={user} showToast={showToast} />}
                />
                <Route
                  path="/tickets/:id"
                  element={<TicketDetailRoute user={user} showToast={showToast} />}
                />
                <Route
                  path="/tickets/:ticketId/import-requests/:irId"
                  element={<AccountFinanceRedirect user={user}><IrDraftPage user={user} showToast={showToast} /></AccountFinanceRedirect>}
                />
                <Route
                  path="/tickets/:ticketId/deposit"
                  element={<AccountFinanceRedirect user={user}><DepositNoticeRoute user={user} showToast={showToast} /></AccountFinanceRedirect>}
                />
                {/* นัดเข้าพบ — a rep's own week; sales_manager / ceo the team grid. Guarded by canViewVisits in PATH_GUARDS. */}
                <Route
                  path="/visits"
                  element={<VisitsPage user={user} showToast={showToast} />}
                />
                <Route
                  path="/pricing-requests"
                  element={<PricingRequestQueuePage user={user} showToast={showToast} />}
                />
                <Route
                  path="/pricing-requests/new"
                  element={<NewPricingRequestPage user={user} showToast={showToast} />}
                />
                <Route
                  path="/pricing-requests/:id"
                  element={<PricingRequestDetailPage user={user} showToast={showToast} />}
                />
                {/* Quotation v2 — direct deal quotation. Guarded by
                    canViewDealQuotations in PATH_GUARDS. /quotations/new reads ?ticket= (the
                    editor page reads it via useSearchParams itself); /quotations/:id renders
                    the editor when DRAFT + the viewer may edit, otherwise a read-only summary. */}
                <Route
                  path="/quotations"
                  element={<QuotationListPage user={user} showToast={showToast} />}
                />
                <Route
                  path="/quotations/new"
                  element={<QuotationEditorPage user={user} showToast={showToast} />}
                />
                <Route
                  path="/quotations/:id"
                  element={<QuotationEditorPage user={user} showToast={showToast} />}
                />
                {/* Import's cross-deal fulfilment workspace (งานนำเข้า) — the four stage-12 transitions performed in place.
                 * Guarded by canActOnFulfilment in PATH_GUARDS; see .design/import-fulfilment/INFORMATION_ARCHITECTURE.md. */}
                <Route
                  path="/fulfilment"
                  element={<ShippingPage user={user} showToast={showToast} />}
                />
                {/* การเงินนำเข้า (spec 0016): import edits, ceo and account read. Guarded by canViewImportTreasury in PATH_GUARDS. */}
                <Route path="/import-treasury" element={<ImportTreasuryPage user={user} showToast={showToast} />} />
                {/* The old งานคลัง address: the warehouse works from การขนส่ง now. */}
                <Route path="/warehouse" element={<Navigate to="/fulfilment" replace />} />
                {/* การขนส่ง for the sales team: นำของเข้า = their incoming goods (MyOrdersPage), ส่งของออก = the warehouse queue, read only. Guarded by canViewMyOrders. */}
                <Route path="/my-orders" element={<ShippingPage user={user} showToast={showToast} sales />} />
                {/* One shipment round (N02/ND2): steps with real dates, shipment facts, the IRs on it. */}
                <Route
                  path="/fulfilment/rounds/:id"
                  element={<ShipmentRoundPage user={user} showToast={showToast} />}
                />
                {/* One delivery round to the customer (spec 0015 S4, RV6): request, history, files. Import's inbound round above is untouched. */}
                <Route path="/shipping/rounds/:rid" element={<ShippingRoundPage user={user} showToast={showToast} />} />
                {/* One ใบยืมสินค้า or ใบรับคืนสินค้า (spec 0032), opened from ส่งของออก, the งาน or a loan's history. */}
                <Route path="/shipping/loans/:id" element={<GoodsLoanPage user={user} />} />
                <Route path="/shipping/returns/:id" element={<GoodsReturnPage user={user} />} />
                {/* Import's OWN per-deal page (GET /api/import/deals/{id}). Import is refused the whole-deal /tickets/:id, so
                 * this is where its deal links land. Guarded by canViewImportDeal (import/ceo) in PATH_GUARDS. */}
                <Route
                  path="/import/deals/:ticketId"
                  element={<ImportDealPage user={user} showToast={showToast} />}
                />
                <Route
                  path="/commissions"
                  element={<CommissionPage user={user} showToast={showToast} />}
                />
                {/* Account's money-lifecycle worklist (Account role-scoped views). */}
                <Route path="/payment-slips" element={<PaymentSlipsPage user={user} />} />
                <Route
                  path="/finance"
                  element={<AccountFinancePage user={user} showToast={showToast} />}
                />
                {/* One deal's money view (H1): the finance-only read model + money actions. Guarded like /finance by the
                 * `/finance` prefix rule in PATH_GUARDS. */}
                <Route
                  path="/finance/deals/:id"
                  element={<FinanceDealPage user={user} showToast={showToast} />}
                />
                {/* The Express receipts upload (spec 2026-11-15 §7.8): account only (the backend refuses the CEO), guarded by its own
                 * exact-path rule in PATH_GUARDS ahead of the `/finance` prefix rule. */}
                <Route
                  path="/finance/receipts-import"
                  element={<ReceiptsImportPage showToast={showToast} />}
                />
                <Route
                  path="/price-import"
                  element={<PriceImportPage showToast={showToast} />}
                />
                <Route
                  path="/ceo-settings"
                  element={<CeoSettingsPage showToast={showToast} />}
                />
                {/* Catalog browsing — the `canViewCatalog` guard in PATH_GUARDS (sales/import/ceo/account/sales_manager) is
                 * only enforced if the route is INSIDE RequireAccess. It previously sat outside (dead guard — any logged-in
                 * user could reach /catalog); moved in here (fix/catalog-route-guard). */}
                <Route
                  path="/catalog"
                  element={<CatalogSearchPage user={user} showToast={showToast} />}
                />
              </>
            )}
          </Route>

          <Route
            path="/attendance"
            element={<AttendancePage user={user} employees={employees} showToast={showToast} />}
          />

          {/* e2e-only — see SafeFormSubmitterProbe.jsx's
              own doc comment. VITE_USE_MOCKS is never 'true' in production (no VITE_ vars are set
              there at all), so this route does not exist outside a local/mock/e2e context. */}
          {import.meta.env.VITE_USE_MOCKS === 'true' && (
            <Route path="/__e2e/safe-form-submitter-probe" element={<SafeFormSubmitterProbe />} />
          )}

          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      <Toast toast={toast} onDismiss={dismissToast} />
      {loading ? (
        <div
          className="fixed inset-0 z-[90] grid place-items-center bg-[var(--color-veil)] font-extrabold text-text"
          role="status"
          aria-live="polite"
          aria-busy="true"
        >
          กำลังเข้าสู่ระบบ...
        </div>
      ) : null}
    </>
  );
}
