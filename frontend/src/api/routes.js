export const API_ROUTES = {
  auth: {
    login: '/api/auth/login',
    logout: '/api/auth/logout',
    me: '/api/auth/me',
    changePassword: '/api/auth/change-password',
    // Self-service "forgot password" (ลืมรหัสผ่าน). Both anonymous - no session exists yet when either is called.
    // Mirrors AuthController#forgotPassword / #resetPassword.
    forgotPassword: '/api/auth/forgot-password',
    resetPassword: '/api/auth/reset-password',
  },
  // Read-only "view as employee" (owner only). Mirrors ViewAsController.
  viewAs: {
    candidates: '/api/view-as/candidates',
    root: '/api/view-as',
  },
  // Test-site-only role switcher. Mirrors TestSiteRoleSwitcherController (404 unless enabled).
  testSite: {
    accounts: '/api/test-site/accounts',
    switch: '/api/test-site/switch',
  },
  // Admin-only. Mirrors ActivityLogController.
  activityLog: {
    audit: '/api/activity-log/audit',
    events: '/api/activity-log/events',
  },
  // System admins only (is_admin). Mirrors GrantAdminController.
  adminGrants: {
    root: '/api/admin/grants',
  },
  // Admin-only. Mirrors WeeklyDigestController.
  weeklyDigest: {
    test: '/api/admin/weekly-digest/test',
  },
  employees: {
    list: '/api/employees',
    create: '/api/employees',
    detail: (id) => `/api/employees/${id}`,
    // HR-only temporary-password issue. Mirrors EmployeeController#resetPassword.
    resetPassword: (id) => `/api/employees/${id}/reset-password`,
    // Quotation v2's approver signature image (hr.employee_signature, V166) — self/ceo/admin write, everyone who
    // may view the employee reads. Mirrors EmployeeSignatureController.
    signature: (id) => `/api/employees/${id}/signature`,
  },
  profileRequests: {
    list: '/api/profile-requests',
    create: '/api/profile-requests',
    detail: (id) => `/api/profile-requests/${id}`,
  },
  attendance: {
    daily: '/api/attendance/daily',
    // Still served, but no longer a top-level view: it backs the per-day drill-down.
    punches: '/api/attendance/punches',
    unmapped: '/api/attendance/unmapped',
    employees: '/api/attendance/employees',
    recalculate: '/api/attendance/daily/recalculate',
    markPresent: '/api/attendance/daily/mark-present',
    cardsBackfill: '/api/attendance/cards/backfill',
    importDat: '/api/attendance/imports/dat',
    devices: '/api/attendance/devices',
    // HR monthly attendance summary export (xlsx) -- mirrors AttendanceController's GET /monthly-summary.xlsx
    // exactly. No top-level role gate: AttendanceService.resolveScope (the same scope `daily` above already
    // honours) decides what lands in the file.
    monthlySummary: '/api/attendance/monthly-summary.xlsx',
  },
  holidays: {
    list: '/api/holidays',
    create: '/api/holidays',
    fetch: '/api/holidays/fetch',
    detail: (date) => `/api/holidays/${date}`,
  },
  workSchedules: {
    list: '/api/work-schedules',
  },
  workScheduleAssignments: {
    list: '/api/work-schedule-assignments',
    create: '/api/work-schedule-assignments',
    end: (assignmentId) => `/api/work-schedule-assignments/${assignmentId}/end`,
  },
  overtime: {
    list: '/api/overtime',
    create: '/api/overtime',
    employees: '/api/overtime/employees',
    approve: (id) => `/api/overtime/${id}/approve`,
    reject: (id) => `/api/overtime/${id}/reject`,
    cancel: (id) => `/api/overtime/${id}/cancel`,
  },
  attendanceCorrection: {
    list: '/api/attendance/corrections',
    create: '/api/attendance/corrections',
    approve: (id) => `/api/attendance/corrections/${id}/approve`,
    reject: (id) => `/api/attendance/corrections/${id}/reject`,
    cancel: (id) => `/api/attendance/corrections/${id}/cancel`,
  },
  specialMoney: {
    list: '/api/special-money',
    create: '/api/special-money',
    employees: '/api/special-money/employees',
    usage: '/api/special-money/usage',
    types: '/api/special-money/types',
    approve: (id) => `/api/special-money/${id}/approve`,
    approvalPreview: (id) => `/api/special-money/${id}/approval-preview`,
    reject: (id) => `/api/special-money/${id}/reject`,
    cancel: (id) => `/api/special-money/${id}/cancel`,
    attachments: (id) => `/api/special-money/${id}/attachments`,
    attachmentDownload: (attachmentId) => `/api/special-money/attachments/${attachmentId}`,
  },
  leave: {
    list: '/api/leave',
    create: '/api/leave',
    employees: '/api/leave/employees',
    types: '/api/leave/types',
    balances: '/api/leave/balances',
    // Manager team-quota summary (TeamLeaveTab.jsx): per-direct-report remaining balances. See
    // LeaveService#teamBalances for why this reuses findEmployeeOptions's scope.
    teamBalances: '/api/leave/balances/team',
    contactDefaults: '/api/leave/contact-defaults',
    approve: (id) => `/api/leave/${id}/approve`,
    reject: (id) => `/api/leave/${id}/reject`,
    cancel: (id) => `/api/leave/${id}/cancel`,
    // Per-manager summary of requests awaiting THIS user's decision ("รอพิจารณา" tab). No UI calls it
    // yet; it is wired through routes/hrApi/mockApi/queryKeys so contract.test.js's method-surface
    // parity check stays green. See mockApi.js's comment on this route.
    reviewSummary: '/api/leave/review-summary',
    // Leave-request composer: dry-run gate-chain preview, writes nothing. See LeaveService#preview
    // for the FULL vs QUICK depth and nullable-dates contract.
    preview: '/api/leave/preview',
    // Leave-surface IA rebuild, Phase A3: the §5 announcement PDF the "กฎการลา" tab links to. Same path serves
    // both GET (download) and HEAD (LeavePolicyBar.jsx's availability probe) -- see
    // LeaveController#policyDocument's Javadoc.
    policyDocument: '/api/leave/policy-document',
    // Phase A4: the medical-certificate/leave-attachment download an approver (or the owning employee) opens from
    // ReviewQueueTab.jsx / MyLeaveTab.jsx's expanded row.
    attachmentDownload: (attachmentId) => `/api/leave/attachments/${attachmentId}`,
    // Leave-request composer, Phase C (#leave-calendar-context): the caller's OWN holiday + resolved work-schedule
    // context for a date range, so step 2 can show which days in the selected range are non-working.
    calendarContext: '/api/leave/calendar-context',
    // Printable leave-records report (รายงานสรุปใบลางาน): an employee's own history for a year/optional
    // month, or a manager's ONE grouped PDF for every direct report. Neither takes an employeeId:
    // the scope is entirely server-derived (LeaveService#ownLeaveReport / #teamLeaveReport).
    // `year`/`month` go in the query string via hrApi.js's withQuery, like balances/teamBalances.
    reportMe: '/api/leave/reports/me.pdf',
    reportTeam: '/api/leave/reports/team.pdf',
  },
  // Read-only enumerations served by the backend so no client re-declares them.
  meta: {
    dealStages: '/api/meta/deal-stages',
    unitBases: '/api/meta/unit-bases',
  },
  // SalesBoardController (salesboard/): the rep's งานของฉัน and the manager/CEO ภาพรวมทีมขาย read models.
  salesBoard: {
    myWork: '/api/sales/my-work',
    teamOverview: '/api/sales/team-overview',
    teamBoard: '/api/sales/team-board',
    weeklyReport: '/api/sales/weekly-report',
    // PipelineImportController (salesboard/pipelineimport/): the one-time pipeline import, sales_manager / ceo.
    pipelineImports: '/api/sales/pipeline-imports',
    pipelineImportTemplate: '/api/sales/pipeline-imports/template',
  },
  // SalesAnalyticsController (salesanalytics/): the weekly analytics snapshot, ceo + sales_manager read; the PUT comes from an outside refresh job.
  salesAnalytics: {
    snapshot: '/api/sales-analytics/snapshot',
    metrics: '/api/sales-analytics/metrics',
    erp: '/api/sales-analytics/erp',
  },
  // PeopleInsightsController (peopleinsights/): leave + check-in analytics, ceo/hr (any scope) and team heads (their team).
  peopleInsights: {
    get: '/api/people-insights',
  },
  // ExpectedPaymentController (salesboard/): a deal's rep-entered expected cash (V212).
  expectedPayments: {
    list: (ticketId) => `/api/tickets/${ticketId}/expected-payments`,
    detail: (ticketId, id) => `/api/tickets/${ticketId}/expected-payments/${id}`,
  },
  // ReceiptImportController (salesboard/receipts/): the Express receipts upload and its unmatched queue (V213).
  receiptImports: {
    upload: '/api/sales/receipt-imports',
    latest: '/api/sales/receipt-imports/latest',
    template: '/api/sales/receipt-imports/template',
    unmatched: '/api/sales/receipt-imports/unmatched',
    ignored: '/api/sales/receipt-imports/ignored',
    managerView: '/api/sales/receipt-imports/manager-view',
    deals: '/api/sales/receipt-imports/deals',
    resolve: (rowId) => `/api/sales/receipt-imports/unmatched/${rowId}/resolve`,
    ignore: (rowId) => `/api/sales/receipt-imports/unmatched/${rowId}/ignore`,
    unignore: (rowId) => `/api/sales/receipt-imports/unmatched/${rowId}/unignore`,
    flagManager: (rowId) => `/api/sales/receipt-imports/unmatched/${rowId}/flag-manager`,
    sameAsManual: (rowId) => `/api/sales/receipt-imports/unmatched/${rowId}/same-as-manual`,
  },
  salesVisits: {
    list: '/api/sales/visits',
    team: '/api/sales/visits/team',
    create: '/api/sales/visits',
    done: (id) => `/api/sales/visits/${id}/done`,
    cancel: (id) => `/api/sales/visits/${id}/cancel`,
    plannedOnDeal: (ticketId) => `/api/sales/visits/deal/${ticketId}/planned`,
  },
  tickets: {
    list: '/api/tickets',
    create: '/api/tickets',
    detail: (id) => `/api/tickets/${id}`,
    payments: (id) => `/api/tickets/${id}/payments`,
    receiptExpressDone: (receiptId) => `/api/payment-receipts/${receiptId}/express-done`,
    billing: (id) => `/api/tickets/${id}/billing`,
    deliveries: (id) => `/api/tickets/${id}/deliveries`,
    path: (id) => `/api/tickets/${id}/path`,
    deliveryAllowance: (id) => `/api/tickets/${id}/delivery-allowance`,
    notDelivered: (id, itemId) => `/api/tickets/${id}/items/${itemId}/not-delivered`,
    // The sales view of a deal's incoming goods: lots per IR with their round's status (no price, no factory document).
    incoming: (id) => `/api/tickets/${id}/incoming`,
    reserveStock: (id) => `/api/tickets/${id}/reserve-stock`,
    procurementSource: (id) => `/api/tickets/${id}/procurement-source`,
    // V148 (per-item stock-commission weighting): the sales_manager/CEO-approved counterpart to reserveStock
    // above.
    itemWeightMultipliers: (id) => `/api/tickets/${id}/item-weight-multipliers`,
    completeDelivery: (id) => `/api/tickets/${id}/deliveries/complete`,
    action: (id, action) => `/api/tickets/${id}/${action}`,
    editItems: (id) => `/api/tickets/${id}/items`,
    createDocDraft: (id) => `/api/tickets/${id}/deposit-notice/draft`,
    listDocs: (id) => `/api/tickets/${id}/deposit-notices`,
    revision: (id) => `/api/tickets/${id}/revision`,
    // quotationStatus (mark-sent/accepted/rejected) is retired with ticket-native quotation
    // generation (see hrApi.js's tickets block). quotationFile (read/download) stays: both legacy and
    // PCR-issued quotations render from it.
    quotationFile: (id, quotationId, fmt) => `/api/tickets/${id}/quotations/${quotationId}/file?format=${fmt ?? 'xlsx'}`,
    // Deal tracking + activity.
    activities: (id) => `/api/tickets/${id}/activities`,
    tracking: (id) => `/api/tickets/${id}/tracking`,
    customer: (id) => `/api/tickets/${id}/customer`,
    // Deal parties (docs/decisions/deal-party-model.md): one row per customer taking part in the
    // deal (DESIGNER / OWNER / BUYER); each bidding contractor is one BUYER party with its own
    // quotation chain. The bid outcome is recorded once per deal, ticking one or more winners.
    parties: (id) => `/api/tickets/${id}/parties`,
    party: (id, partyId) => `/api/tickets/${id}/parties/${partyId}`,
    bidOutcome: (id) => `/api/tickets/${id}/bid-outcome`,
    undoBidOutcome: (id) => `/api/tickets/${id}/bid-outcome/undo`,
    undoSplitWinner: (id) => `/api/tickets/${id}/bid-outcome/winner/undo`,
    addOnOrders: (id) => `/api/tickets/${id}/add-on-orders`,
    orders: (id) => `/api/tickets/${id}/orders`,
    reusableApprovedItems: (id) => `/api/tickets/${id}/reusable-approved-items`,
    // The actor's own ACTIVE pre-outcome deals whose project name matches (case/whitespace-
    // insensitive), for the quotation editor's "โครงการนี้มีดีลของคุณอยู่แล้ว" prompt.
    openForProject: (projectName) => `/api/tickets/open-for-project?projectName=${encodeURIComponent(projectName ?? '')}`,
  },
  depositNotices: {
    // Cross-deal list (`?status=DRAFT|ISSUED`) and its per-status counts: DealDocumentListService.
    list: '/api/deposit-notices',
    counts: '/api/deposit-notices/counts',
    get: (id) => `/api/deposit-notices/${id}`,
    update: (id) => `/api/deposit-notices/${id}`,
    preview: (id) => `/api/deposit-notices/${id}/preview`,
    issue: (id) => `/api/deposit-notices/${id}/issue`,
    cancel: (id) => `/api/deposit-notices/${id}/cancel`,
    ai: (id) => `/api/deposit-notices/${id}/ai`,
    bundleSelection: (id) => `/api/deposit-notices/${id}/bundle-selection`,
    file: (id, fmt) => `/api/deposit-notices/${id}/file?format=${fmt}`,
    noteTemplates: '/api/document-note-templates',
    // ผู้จัดทำ choices for a deal's deposit notice / remaining invoice: { items: [{ id, name }] }
    preparerOptions: (ticketId) => `/api/tickets/${ticketId}/document-preparer-options`,
    // `quotationId` (optional): live-preview a specific qualifying quotation (see
    // RemainingInvoiceOptionsDto's quotationOptions/defaultQuotationId). There is no stateless
    // remaining-invoice file route; only an ISSUED/SUPERSEDED STORED remaining invoice is
    // downloadable, via `storedRemainingInvoices.file` below.
    remainingInvoiceOptions: (ticketId, quotationId, deliveryRequestId, draftId) => {
      const query = [quotationId != null ? `quotationId=${quotationId}` : null, deliveryRequestId != null ? `deliveryRequestId=${deliveryRequestId}` : null,
        draftId != null ? `draftId=${draftId}` : null]
        .filter(Boolean).join('&');
      return `/api/tickets/${ticketId}/remaining-invoice/options${query ? `?${query}` : ''}`;
    },
  },
  // ใบขอซื้อ (F-SM-001): one form per BRAND on a deal, generated on demand. Read-only: there is no
  // POST because nothing is stored. `ref` and `requiredBy` are caller-supplied for the same reason
  // (see ImportRequestQueryRepository's Javadoc).
  importRequests: {
    brands: (ticketId) => `/api/tickets/${ticketId}/import-request/brands`,
    pages: (ticketId, brand, requiredBy) => {
      const p = new URLSearchParams();
      if (brand) p.set('brand', brand);
      if (requiredBy) p.set('requiredBy', requiredBy);
      return `/api/tickets/${ticketId}/import-request/pages${p.toString() ? `?${p}` : ''}`;
    },
    file: (ticketId, brand, ref, requiredBy) => {
      const p = new URLSearchParams();
      if (brand) p.set('brand', brand);
      if (ref) p.set('ref', ref);
      if (requiredBy) p.set('requiredBy', requiredBy);
      return `/api/tickets/${ticketId}/import-request${p.toString() ? `?${p}` : ''}`;
    },
  },
  // The STORED ใบขอซื้อ aggregate: one row per (deal, factory), draft/issue/revise/advance-step
  // lifecycle. PLURAL paths, mirroring ImportRequestController's singular/plural split. Distinct from
  // `importRequests` above, the legacy read-only preview-per-brand family.
  storedImportRequests: {
    forTicket: (ticketId) => `/api/tickets/${ticketId}/import-requests`,
    // `itemFactories` (slice 6c, optional): the rep's unsaved picks for factory-less lines, sent as repeatable
    // `itemFactory=<ticketItemId>:<factoryId>` so the split preview places them (ImportRequestController#coverage).
    coverage: (ticketId, itemFactories) => {
      const p = new URLSearchParams();
      (Array.isArray(itemFactories) ? itemFactories : [])
        .forEach((f) => p.append('itemFactory', `${f.ticketItemId}:${f.factoryId}`));
      return `/api/tickets/${ticketId}/import-requests/coverage${p.toString() ? `?${p}` : ''}`;
    },
    get: (id) => `/api/import-requests/${id}`,
    issue: (id) => `/api/import-requests/${id}/issue`,
    revise: (id) => `/api/import-requests/${id}/revise`,
    advanceStep: (id) => `/api/import-requests/${id}/advance-step`,
    lineCode: (lineId) => `/api/import-requests/lines/${lineId}/code`,
    dealLineCodes: (ticketId) => `/api/tickets/${ticketId}/import-requests/line-codes`,
    askLineCodes: (ticketId) => `/api/tickets/${ticketId}/import-requests/line-codes/ask`,
    linkLine: (lineId) => `/api/import-requests/lines/${lineId}/link`,
    undoStep: (id) => `/api/import-requests/${id}/advance-step/undo`,
    leadTime: (id) => `/api/import-requests/${id}/lead-time`,
    emailDraft: (id) => `/api/import-requests/${id}/email-draft`,
    markEmailSent: (id) => `/api/import-requests/${id}/mark-email-sent`,
    // `copy`: 'factory' downloads the factory copy (no customer/project/deposit date); anything else (including
    // omitted) downloads the internal copy. See ImportRequestController#storedFile.
    file: (id, copy) => `/api/import-requests/${id}/file${copy ? `?copy=${encodeURIComponent(copy)}` : ''}`,
    requiredByNote: (ticketId) => `/api/tickets/${ticketId}/required-by-note`,
  },
  // สั่งของไม่มีโครงการ (create) and ของที่ฉันสั่ง (every incoming lot of the caller's orders and project deals).
  noProjectOrders: { create: '/api/no-project-orders', withdraw: (id) => `/api/no-project-orders/${id}/withdraw` },
  myIncoming: { get: '/api/my-incoming' },
  // การเงินนำเข้า (ImportTreasuryController, spec 0016): import writes, ceo and account read.
  importTreasury: {
    summary: '/api/import-treasury/summary',
    factories: '/api/import-treasury/factories',
    factoryFiles: (factoryId) => `/api/import-treasury/factories/${factoryId}/files`,
    factoryFile: (fileId) => `/api/import-treasury/factory-files/${fileId}`,
    factoryFileDownload: (fileId) => `/api/import-treasury/factory-files/${fileId}/file`,
    factoryCreditDays: (factoryId) => `/api/import-treasury/factories/${factoryId}/credit-days`,
    supplierInvoices: '/api/import-treasury/supplier-invoices',
    supplierInvoice: (id) => `/api/import-treasury/supplier-invoices/${id}`,
    supplierInvoiceFile: (id) => `/api/import-treasury/supplier-invoices/${id}/file`,
    supplierInvoicePaid: (id) => `/api/import-treasury/supplier-invoices/${id}/paid`,
    supplierInvoiceCancel: (id) => `/api/import-treasury/supplier-invoices/${id}/cancel`,
    fxRates: '/api/import-treasury/fx-rates',
    fxRatesReadNow: '/api/import-treasury/fx-rates/read-now',
  },
  // Shipment rounds (ShipmentRoundController): import's queue and round page. Documents and their files are import/CEO only.
  shipmentRounds: {
    list: () => '/api/shipment-rounds',
    get: (id) => `/api/shipment-rounds/${id}`,
    facts: (id) => `/api/shipment-rounds/${id}/facts`,
    advance: (id) => `/api/shipment-rounds/${id}/advance`,
    undo: (id) => `/api/shipment-rounds/${id}/advance/undo`,
    lots: (id) => `/api/shipment-rounds/${id}/lots`,
    lot: (id, lotId) => `/api/shipment-rounds/${id}/lots/${lotId}`,
    moveLot: (id, lotId) => `/api/shipment-rounds/${id}/lots/${lotId}/move`,
    returnLotToWaiting: (id, lotId) => `/api/shipment-rounds/${id}/lots/${lotId}/return-to-waiting`,
    extraLines: (id) => `/api/shipment-rounds/${id}/extra-lines`,
    extraLine: (id, lineId) => `/api/shipment-rounds/${id}/extra-lines/${lineId}`,
    documents: (id) => `/api/shipment-rounds/${id}/documents`,
    document: (id, docId) => `/api/shipment-rounds/${id}/documents/${docId}`,
    documentFile: (id, docId) => `/api/shipment-rounds/${id}/documents/${docId}/file`,
  },
  // The per-deal IMPORT view (ImportDealController) — the import-only projection of ONE deal (factories,
  // per-factory ใบขอซื้อ rows, items WITHOUT prices, read-only delivery status, the COMMENTED thread). import is
  // refused the whole-deal GET /api/tickets/{id}; this replaces it.
  importDeals: {
    get: (ticketId) => `/api/import/deals/${ticketId}`,
  },
  // Mirrors RemainingInvoiceController: the STORED ใบแจ้งหนี้ส่วนที่เหลือ aggregate. One row per
  // (deal, issued document), DRAFT -> ISSUED -> SUPERSEDED, minted on the shared
  // sales.document_sequence (doc_type AR_GLR, format GLR<yy><5-digit seq>-<version>). The stateless
  // preview route (depositNotices.remainingInvoiceOptions above) stays as the prefill source a new
  // draft snapshots from; only an ISSUED/SUPERSEDED STORED document is downloadable, via `file`
  // below. Authorisation is DepositNoticeService's issue-deposit-notice gate (write) /
  // requireTicketViewer (read), reused verbatim (see RemainingInvoiceService); these methods carry
  // no gate of their own.
  // DocumentChainController: the deal's document chain summary (quotation page chain card + deal page เงิน tab).
  documentChain: {
    forTicket: (ticketId) => `/api/tickets/${ticketId}/document-chain`,
  },
  storedRemainingInvoices: {
    list: '/api/remaining-invoices',
    counts: '/api/remaining-invoices/counts',
    forTicket: (ticketId) => `/api/tickets/${ticketId}/remaining-invoices`,
    get: (id) => `/api/remaining-invoices/${id}`,
    issue: (id) => `/api/remaining-invoices/${id}/issue`,
    ai: (id) => `/api/remaining-invoices/${id}/ai`,
    bundleSelection: (id) => `/api/remaining-invoices/${id}/bundle-selection`,
    revise: (id) => `/api/remaining-invoices/${id}/revise`,
    file: (id, fmt = 'pdf') => `/api/remaining-invoices/${id}/file?format=${fmt}`,
  },
  // Mirrors BillingNoteController: the STORED ใบวางบิล aggregate. Customer-scoped (many deals bill
  // together), DRAFT -> ISSUED -> {SUPERSEDED (revised) | CANCELLED | SETTLED}, minted on the same
  // shared AR_GLR sequence remaining invoices use. Authorisation is BillingNoteService's own grant
  // (can_issue_billing_note OR ceo, plus a wider read set); these methods carry no gate of their own.
  billingNotes: {
    candidates: (customerId) => `/api/customers/${customerId}/billing-note-candidates`,
    forCustomer: (customerId) => `/api/customers/${customerId}/billing-notes`,
    get: (id) => `/api/billing-notes/${id}`,
    issue: (id) => `/api/billing-notes/${id}/issue`,
    revise: (id) => `/api/billing-notes/${id}/revise`,
    cancel: (id) => `/api/billing-notes/${id}/cancel`,
    markReceived: (id) => `/api/billing-notes/${id}/mark-received`,
    markSettled: (id) => `/api/billing-notes/${id}/mark-settled`,
    file: (id) => `/api/billing-notes/${id}/file`,
  },
  catalog: {
    codes: (q) => `/api/catalog/codes?q=${encodeURIComponent(q)}`,
    search: (q) => `/api/catalog${q ? `?q=${encodeURIComponent(q)}` : ''}`,
    prices: (q, factoryId, limit) => {
      const p = new URLSearchParams();
      if (q) p.set('q', q);
      if (factoryId) p.set('factoryId', factoryId);
      if (limit) p.set('limit', limit);
      return `/api/catalog/prices${p.toString() ? `?${p}` : ''}`;
    },
    pricesBase: '/api/catalog/prices',
    price: (priceId) => `/api/catalog/prices/${priceId}`,
    // CEO-maintained thickness fallbacks, mirroring ThicknessDefaultController. PUT is a BULK save:
    // 244 (factory, collection) pairs cover every gap, and one request per pair would be 244 round
    // trips.
    thicknessDefaults: '/api/catalog/thickness-defaults',
  },
  // Mirrors DesignerController (designer/) — READ-ONLY ผู้ออกแบบ directory, V173. There is no write route here
  // on purpose; see that controller's own doc comment.
  designers: {
    search: (q) => `/api/designers${q ? `?q=${encodeURIComponent(q)}` : ''}`,
    byCode: (code) => `/api/designers/${encodeURIComponent(code)}`,
    // POST /api/designers; see DesignerController's Javadoc.
    create: '/api/designers',
  },
  // Lead-time change requests. Mirrors LeadTimeChangeController.
  leadTimeChanges: {
    forFactoryQuote: (factoryQuoteId) => `/api/factory-quotes/${factoryQuoteId}/lead-time-changes`,
    detail: (id) => `/api/lead-time-changes/${id}`,
    withdraw: (id) => `/api/lead-time-changes/${id}/withdraw`,
    approve: (id) => `/api/lead-time-changes/${id}/approve`,
    reject: (id) => `/api/lead-time-changes/${id}/reject`,
    forPricingRequest: (pricingRequestId) => `/api/pricing-requests/${pricingRequestId}/lead-time-changes`,
  },
  factoryConfigs: {
    list: '/api/factory-configs',
    // Names only (id + factoryName), readable by the IR creators (sales) too — see FactoryConfigController#names.
    names: '/api/factory-configs/names',
    // sendEmail (POST /api/tickets/{id}/factory-emails/send) is retired: factory RFQ email is
    // manual-only (see priceImport.factories/factory below and pricingRequests.factoryQuoteContacted).
  },
  locations: {
    provinces: '/api/locations/provinces',
    districts: (provinceCode) => `/api/locations/provinces/${provinceCode}/districts`,
    subdistricts: (districtCode) => `/api/locations/districts/${districtCode}/subdistricts`,
  },
  customers: {
    create: '/api/customers',
    // PUT /api/customers/{id}: a PATCH-shaped update on a PUT verb; a field the body omits is left
    // alone (see CustomerController#update).
    update: (customerId) => `/api/customers/${customerId}`,
    search: (q) => `/api/customers${q ? `?search=${encodeURIComponent(q)}` : ''}`,
    codes: '/api/customers/codes',
    contacts: (customerId) => `/api/customers/${customerId}/contacts`,
    createContact: (customerId) => `/api/customers/${customerId}/contacts`,
    // PUT /api/customers/{customerId}/contacts/{contactId}: PATCH-shaped, so a contact created
    // without an e-mail can gain one later (see CustomerController#updateContact).
    updateContact: (customerId, contactId) => `/api/customers/${customerId}/contacts/${contactId}`,
    projects: (customerId) => `/api/customers/${customerId}/projects`,
    createProject: (customerId) => `/api/customers/${customerId}/projects`,
  },
  dashboard: {
    summary: '/api/dashboard/summary',
  },
  // มีอะไรใหม่ release notice (ReleaseNoticeController). CEO/HR only, enforced by ReleaseNoticeService.
  releaseNotes: {
    audience: '/api/release-notes/audience',
    publishWithEmail: '/api/release-notes/publish-with-email',
    email: '/api/release-notes/email',
  },
  // แจ้งปัญหา / ขอฟีเจอร์ (FeedbackController). list/decide/update are admin-only, enforced by FeedbackService.
  feedback: {
    submit: '/api/feedback',
    mine: '/api/feedback/mine',
    list: '/api/feedback',
    decision: (id) => `/api/feedback/${id}/decision`,
    detail: (id) => `/api/feedback/${id}`,
    people: '/api/feedback/people',
    requesters: (id) => `/api/feedback/${id}/requesters`,
  },
  notifications: {
    list: '/api/notifications',
    markRead: (id) => `/api/notifications/${id}/read`,
  },
  fxRates: {
    list: '/api/fx-rates',
    upsert: (currency) => `/api/fx-rates/${currency}`,
    updateMargin: (currency) => `/api/fx-rates/${currency}/margin`,
    fetchNow: '/api/fx-rates/fetch-now',
  },
  priceCalcConfigs: {
    list: '/api/price-calc-configs',
    update: '/api/price-calc-configs',
  },
  // BRANCH 1 of the sales pricing-formula redesign (config storage + CEO editing UI only). Mirrors
  // PricingFormulaConfigController -- a NEW endpoint, distinct from priceCalcConfigs above (which keeps serving
  // the separate catalog price calculator, untouched).
  pricingFormulaConfig: {
    get: '/api/pricing-formula-config',
    update: '/api/pricing-formula-config',
    // Per-row freight add/delete. Both return the WHOLE config as a NEW version (every freightRateId
    // is reissued). Mirrors PricingFormulaConfigController.
    freightRates: '/api/pricing-formula-config/freight-rates',
    freightRate: (freightRateId) => `/api/pricing-formula-config/freight-rates/${freightRateId}`,
  },
  paymentSlips: {
    list: '/api/payment-slips',
    openDeals: '/api/payment-slips/open-deals',
    missing: '/api/payment-slips/missing',
    file: (id) => `/api/payment-slips/${id}/file`,
    action: (id, action) => `/api/payment-slips/${id}/${action}`,
  },
  salesDocuments: {
    taxInvoices: '/api/sales-documents/tax-invoices',
    money: '/api/sales-documents/money',
    moneyExport: '/api/sales-documents/money/export',
  },
  creditNotes: {
    list: (ticketId) => `/api/tickets/${ticketId}/credit-notes`,
    file: (id) => `/api/credit-notes/${id}/file`,
    action: (id, action) => `/api/credit-notes/${id}/${action}`,
  },
  finance: {
    deal: (id) => `/api/finance/deals/${id}`,
    action: (id, action) => `/api/finance/deals/${id}/${action}`,
  },
  // Stock (V297, spec 0031). Mirrors StockController, read only.
  stock: {
    models: '/api/stock/models',
    model: (id) => `/api/stock/models/${id}`,
    movements: (id) => `/api/stock/models/${id}/movements`,
  },
  // Warehouse delivery trips (V248, spec 0023). Mirrors DeliveryTripController: every warehouse person reads, delays a stop and
  // types เอกสารอื่น ๆ; the warehouse manager plans, edits, cancels and delivers.
  deliveryTrips: {
    home: '/api/delivery-trips/home',
    list: '/api/delivery-trips/list',
    outbound: '/api/delivery-trips/outbound',
    outboundExport: '/api/delivery-trips/outbound/export',
    driverMatch: '/api/delivery-trips/driver-match',
    create: '/api/delivery-trips',
    schedule: '/api/delivery-trips/schedule',
    otherDocs: (id, ticketId) => `/api/delivery-trips/${id}/tickets/${ticketId}/other-docs`,
    one: (id) => `/api/delivery-trips/${id}`,
    delay: (id, rid) => `/api/delivery-trips/${id}/rounds/${rid}/delay`,
    cancel: (id) => `/api/delivery-trips/${id}/cancel`,
    deliver: (id) => `/api/delivery-trips/${id}/deliver`,
  },
  // Delivery rounds (V236): one request per round from sales to the warehouse; files ride on the round.
  goodsIssues: {
    list: '/api/goods-issues',
    jobs: '/api/goods-issues/jobs',
    byId: (id) => `/api/goods-issues/${id}`,
    file: (id) => `/api/goods-issues/${id}/file`,
    cancel: (id) => `/api/goods-issues/${id}/cancel`,
    nextNumber: '/api/goods-issues/next-number',
  },
  // ใบยืม and ใบรับคืน (spec 0032): the warehouse manager's papers that move stock.
  goodsLoans: {
    list: '/api/goods-loans',
    byId: (id) => `/api/goods-loans/${id}`,
    extend: (id) => `/api/goods-loans/${id}/extend`,
    writeOff: (id) => `/api/goods-loans/${id}/write-off`,
    undoWriteOff: (id) => `/api/goods-loans/${id}/undo-write-off`,
    cancel: (id) => `/api/goods-loans/${id}/cancel`,
    file: (id) => `/api/goods-loans/${id}/file`,
    jobs: '/api/goods-loans/pickers/jobs',
    borrowers: '/api/goods-loans/pickers/borrowers',
    places: '/api/goods-loans/pickers/places',
    models: '/api/goods-loans/pickers/models',
    nextNumber: '/api/goods-loans/next-number',
  },
  goodsReturns: {
    list: '/api/goods-returns',
    byId: (id) => `/api/goods-returns/${id}`,
    cancel: (id) => `/api/goods-returns/${id}/cancel`,
    file: (id) => `/api/goods-returns/${id}/file`,
  },
  deliveryRequests: {
    awaitingInvoice: '/api/delivery-requests/awaiting-invoice',
    report: '/api/delivery-requests/report',
    reportExport: '/api/delivery-requests/report/export',
    replaceProof: (rid, attachmentId) => `/api/delivery-requests/${rid}/proof/${attachmentId}/replace`,
    removeProof: (rid, attachmentId) => `/api/delivery-requests/${rid}/proof/${attachmentId}/remove`,
    detail: (rid) => `/api/delivery-requests/${rid}/detail`,
    issued: '/api/delivery-requests/issued',
    cancelled: '/api/delivery-requests/cancelled',
    counts: '/api/delivery-requests/counts',
    paymentProof: (rid) => `/api/delivery-requests/${rid}/payment-proof`,
    list: (ticketId) => `/api/tickets/${ticketId}/delivery-requests`,
    one: (rid) => `/api/delivery-requests/${rid}`,
    files: (rid) => `/api/delivery-requests/${rid}/files`,
    send: (rid) => `/api/delivery-requests/${rid}/send`,
    forward: (rid) => `/api/delivery-requests/${rid}/forward`,
    plannedShipDate: (rid) => `/api/delivery-requests/${rid}/planned-ship-date`,
    sendBack: (rid) => `/api/delivery-requests/${rid}/return`,
    sendBackForwarded: (rid) => `/api/delivery-requests/${rid}/return-to-sales`,
    taxInvoice: (rid) => `/api/delivery-requests/${rid}/tax-invoice`,
    taxInvoiceFromAttachment: (rid) => `/api/delivery-requests/${rid}/tax-invoice/from-attachment`,
    checkInvoiceFile: (rid) => `/api/delivery-requests/${rid}/check-invoice-file`,
    attachInvoiceFile: (rid) => `/api/delivery-requests/${rid}/attach-invoice-file`,
    replaceInvoiceFile: (rid) => `/api/delivery-requests/${rid}/replace-invoice-file`,
    confirmInvoice: (rid) => `/api/delivery-requests/${rid}/confirm-invoice`,
    voidInvoice: (rid) => `/api/delivery-requests/${rid}/void-invoice`,
    invoiceTotal: (rid) => `/api/delivery-requests/${rid}/invoice-total`,
    recordDelivery: (rid) => `/api/delivery-requests/${rid}/deliveries`,
    latestDelivery: (rid) => `/api/delivery-requests/${rid}/deliveries/latest`,
    goodsIssuePrefill: (rid) => `/api/delivery-requests/${rid}/goods-issue-prefill`,
    undoDelivery: (rid) => `/api/delivery-requests/${rid}/deliveries/undo`,
    pickup: (rid) => `/api/delivery-requests/${rid}/pickup`,
    shipStatus: (rid) => `/api/delivery-requests/${rid}/ship-status`,
    shipStatuses: '/api/delivery-requests/ship-statuses',
    shipStatusOne: (code) => `/api/delivery-requests/ship-statuses/${encodeURIComponent(code)}`,
    // รหัสลูกค้า of a round (spec 0022)
    customerCodeOptions: (rid, q) => `/api/delivery-requests/${rid}/customer-code-options${q ? `?q=${encodeURIComponent(q)}` : ''}`,
    customerCode: (rid) => `/api/delivery-requests/${rid}/customer-code`,
    customerCodes: (rid) => `/api/delivery-requests/${rid}/customer-codes`,
  },
  attachments: {
    list: (ticketId) => `/api/tickets/${ticketId}/attachments`,
    upload: (ticketId) => `/api/tickets/${ticketId}/attachments`,
    file: (id) => `/api/attachments/${id}/file`,
    delete: (id) => `/api/attachments/${id}`,
  },
  commissions: {
    list: '/api/commissions',
    create: '/api/commissions',
    // The accountant's auto-create trigger at deal close. Mirrors CommissionController's
    // POST /api/commissions/from-deal (ACCOUNT-only).
    createFromDeal: '/api/commissions/from-deal',
    // sales_manager/ceo รออนุมัติ view: every SUBMITTED sale record (any payroll month), and the
    // sales_manager-only per-item weight adjustment. Mirrors CommissionController#pendingApproval / #itemWeights.
    pendingApproval: '/api/commissions/pending-approval',
    itemWeights: (id) => `/api/commissions/${id}/item-weights`,
    // The tax invoice file behind a record (sales_manager/ceo). A same-origin cookie link, opened in a new tab.
    invoiceFile: (id) => `/api/commissions/${id}/invoice-file`,
    deductions: (id) => `/api/commissions/${id}/deductions`,
    approve: (id) => `/api/commissions/${id}/approve`,
    reject: (id) => `/api/commissions/${id}/reject`,
    clawback: (id) => `/api/commissions/${id}/clawback`,
    // Manual commission entries (feat/commission-manual-adjustments). Mirrors CommissionController's POST
    // /api/commissions/manual.
    manual: '/api/commissions/manual',
    // The manual-commission rep picker's data source: active employees in ฝ่ายขาย, the same list for
    // sales_manager and ceo. Mirrors CommissionController#reps.
    reps: '/api/commissions/reps',
    simulator: '/api/commissions/simulator',
    payrollReady: '/api/commissions/payroll-ready',
    // A rep's own live monthly commission estimate, computed server-side from the same tier/incentive
    // config a real payroll run uses. Mirrors CommissionController#monthlySummary.
    monthlySummary: '/api/commissions/monthly-summary',
  },
  // Mirrors SalaryDocumentController. The own payslip stays payroll.ownPayslip.
  salaryDocuments: {
    myMonths: '/api/salary-documents/me/months',
    myCertificate: (periodId, lang) => `/api/salary-documents/me/certificate?periodId=${periodId}&lang=${lang}`,
    employeeMonths: (employeeId) => `/api/salary-documents/employees/${employeeId}/months`,
    employeePayslip: (employeeId, periodId) => `/api/salary-documents/employees/${employeeId}/payslip?periodId=${periodId}`,
    employeeCertificate: (employeeId, periodId, lang) =>
      `/api/salary-documents/employees/${employeeId}/certificate?periodId=${periodId}&lang=${lang}`,
  },
  payroll: {
    current: '/api/payroll',
    // Read-only pre-fill suggestions for a brand-new monthly run, from each employee's most recent
    // prior processed payroll_line. Mirrors PayrollController#suggestedInputs.
    suggestedInputs: '/api/payroll/suggested-inputs',
    preview: '/api/payroll/preview',
    process: '/api/payroll/process',
    export: (periodId, kind, effectiveDate) =>
      `/api/payroll/${periodId}/export/${kind}${effectiveDate ? `?effectiveDate=${effectiveDate}` : ''}`,
    // Preview-time detail xlsx export: HR reviews a month's full detail BEFORE processing it. There
    // is no periodId yet, so this POSTs the same payload /preview does. Only payroll-detail supports
    // this. Mirrors PayrollController#exportPreview.
    exportPreview: (kind, effectiveDate) =>
      `/api/payroll/preview/export/${kind}${effectiveDate ? `?effectiveDate=${effectiveDate}` : ''}`,
    payslip: (periodId, lineId) => `/api/payroll/${periodId}/lines/${lineId}/payslip.pdf`,
    ownPayslip: (periodId) => `/api/payroll/${periodId}/payslip/me`,
    // Bulk payslip ZIP: every payslip for a processed period, so HR can review the batch before
    // distribute() emails it. Mirrors PayrollController#bulkPayslipZip.
    payslipsZip: (periodId) => `/api/payroll/${periodId}/payslips.zip`,
    distribute: (periodId) => `/api/payroll/${periodId}/distribute`,
    taxAllowances: '/api/payroll/tax-allowances',
    // Tax-allowance DECLARATION workflow, staged separately from the legacy bulk editor above: a
    // declaration never touches hr.employee_tax_allowance until HR applies it. Mirrors
    // TaxAllowanceDeclarationController.
    taxAllowanceDeclarations: {
      me: '/api/payroll/tax-allowances/declarations/me',
      // Tax-effect estimate. Same body shape as `me` (POST): no employeeId field, same self-scoping.
      estimate: '/api/payroll/tax-allowances/declarations/me/estimate',
      // แบบ ล.ย.01 as a printable PDF. `form` renders a SAVED declaration; `formDraft` renders unsaved values,
      // because the employee must sign the sheet before a declaration exists.
      form: (declarationId) => `/api/payroll/tax-allowances/declarations/${declarationId}/form.pdf`,
      formDraft: '/api/payroll/tax-allowances/declarations/me/form.pdf',
      withdraw: (id) => `/api/payroll/tax-allowances/declarations/${id}`,
      register: '/api/payroll/tax-allowances/declarations',
      onBehalf: '/api/payroll/tax-allowances/declarations/on-behalf',
      approve: (id) => `/api/payroll/tax-allowances/declarations/${id}/approve`,
      reject: (id) => `/api/payroll/tax-allowances/declarations/${id}/reject`,
      apply: (id) => `/api/payroll/tax-allowances/declarations/${id}/apply`,
      // Yearly expiry: the mirror of the scheduled expiry sweep.
      reverify: (id) => `/api/payroll/tax-allowances/declarations/${id}/reverify`,
      // Evidence attachments. Nested POST/GET, mirrors PricingRequestController's
      // `.../{id}/attachments` shape.
      attachments: (id) => `/api/payroll/tax-allowances/declarations/${id}/attachments`,
    },
    taxAllowanceCaps: '/api/payroll/tax-allowances/caps',
    // Flat evidence-file routes, sibling of taxAllowances above -- mirrors PricingRequestController's flat
    // `/pricing-request-attachments/{id}/file` + DELETE shape. TaxAllowanceAttachmentController.
    taxAllowanceAttachmentFile: (attachmentId) => `/api/payroll/tax-allowance-attachments/${attachmentId}/file`,
    taxAllowanceAttachment: (attachmentId) => `/api/payroll/tax-allowance-attachments/${attachmentId}`,
    ytdSeed: '/api/payroll/ytd-seed',
    // The withholding-tax classification matrix. Mirrors PayrollController's
    // component-tax-treatments mapping.
    componentTaxTreatments: '/api/payroll/component-tax-treatments',
    // HR's in-progress, not-yet-processed inputs, persisted so a reload restores what was typed.
    // Mirrors PayrollController's input-draft mapping.
    inputDraft: '/api/payroll/input-draft',
    // Deduction obligation tracking: กยศ / กรมบังคับคดี obligation record + remittance ledger.
    // Mirrors DeductionObligationController.
    deductionObligations: {
      me: '/api/payroll/deduction-obligations/me',
      list: '/api/payroll/deduction-obligations',
      create: '/api/payroll/deduction-obligations',
      update: (id) => `/api/payroll/deduction-obligations/${id}`,
      progress: (id) => `/api/payroll/deduction-obligations/${id}/progress`,
      stop: (id) => `/api/payroll/deduction-obligations/${id}/stop`,
      acknowledgeCompletion: (id) => `/api/payroll/deduction-obligations/${id}/acknowledge-completion`,
      overrideContinue: (id) => `/api/payroll/deduction-obligations/${id}/override-continue`,
      clearOverride: (id) => `/api/payroll/deduction-obligations/${id}/clear-override`,
    },
    // Read-only garnishment shortfall ledger. Mirrors PayrollDeductionShortfallController.
    // Optional employeeId / kind query params.
    deductionShortfalls: '/api/payroll/deduction-shortfalls',
    // Written-consent register. ONE path, two verbs, mirroring DeductionWrittenConsentController
    // (@GetMapping and @PutMapping both on the bare class-level @RequestMapping). GET takes optional
    // employeeId / kind query params; PUT takes a JSON body and upserts one (employee, kind) row.
    //
    // A RECORD, NOT A GATE: nothing in PayrollCalculator reads the row this writes (see
    // DeductionWrittenConsentService's javadoc).
    deductionConsents: '/api/payroll/deduction-consents',
  },
  priceImport: {
    factories: '/api/price-import/factories',
    // PUT counterpart of factories above — updates one factory's master data (name/country/ currency/email/unit).
    // Mirrors PriceImportController.updateFactory.
    factory: (factoryId) => `/api/price-import/factories/${factoryId}`,
    // Country picker for the factory add/edit form (PriceImportController.countries,
    // PriceImportService.listCountries); replaces a free-text 2-letter input that 500'd on a
    // typo'd/unseeded code.
    countries: '/api/price-import/countries',
    versions: (factoryId) => `/api/price-import/versions?factoryId=${factoryId}`,
    upload: '/api/price-import/upload',
    uploadCommit: '/api/price-import/upload-commit',
    validate: (versionId) => `/api/price-import/validate/${versionId}`,
    staging: (versionId) => `/api/price-import/staging/${versionId}`,
    commit: (versionId) => `/api/price-import/commit/${versionId}`,
    profile: (factoryId) => `/api/price-import/profile/${factoryId}`,
  },
  // Mirrors PricingRequestController: ticket-scoped create/list live under /api/tickets/{ticketId}/...,
  // everything else is its own /api/pricing-requests/... resource.
  pricingRequests: {
    listForTicket: (ticketId) => `/api/tickets/${ticketId}/pricing-requests`,
    create: (ticketId) => `/api/tickets/${ticketId}/pricing-requests`,
    createInAddOn: (ticketId) => `/api/tickets/${ticketId}/add-on-orders/pricing-requests`,
    // A request raised before its job is known; link ties it to one (PricingRequestController#createDraftWithoutJob / #link).
    createWithoutJob: () => '/api/pricing-requests',
    link: (id) => `/api/pricing-requests/${id}/link`,
    queue: (params = {}) => {
      const p = new URLSearchParams();
      if (params.status) p.set('status', params.status);
      if (params.assignedImportId) p.set('assignedImportId', params.assignedImportId);
      if (params.activeOnly !== undefined) p.set('activeOnly', String(params.activeOnly));
      return `/api/pricing-requests${p.toString() ? `?${p}` : ''}`;
    },
    detail: (id) => `/api/pricing-requests/${id}`,
    // Import fills in the factory on one line Sales left blank — mirrors PricingRequestController.setItemFactory.
    // Shaped like the CEO's per-item overrides above (PUT .../items/{itemId}/...) because it writes exactly one
    // field on one line.
    // Import/CEO corrects the specs of existing lines in place (PricingRequestController.editItems).
    items: (id) => `/api/pricing-requests/${id}/items`,
    itemFactory: (id, itemId) => `/api/pricing-requests/${id}/items/${itemId}/factory`,
    // CEO price-review fixes (PricingDecisionController): re-point a quote's factory, set a line's
    // origin country, rename a line. CEO only, open DRAFT decision only.
    factoryQuoteFactory: (id, quoteId) => `/api/pricing-requests/${id}/factory-quotes/${quoteId}/factory`,
    itemOriginCountry: (id, itemId) => `/api/pricing-requests/${id}/items/${itemId}/origin-country`,
    itemName: (id, itemId) => `/api/pricing-requests/${id}/items/${itemId}/name`,
    itemFreight: (id, itemId) => `/api/pricing-requests/${id}/items/${itemId}/freight`,
    factoryEmailDrafts: (id) => `/api/pricing-requests/${id}/factory-email-drafts`,
    factoryQuotes: (id) => `/api/pricing-requests/${id}/factory-quotes`,
    factoryQuote: (id) => `/api/factory-quotes/${id}`,
    // "ติดต่อโรงงานแล้ว" (replaces the retired POST .../send).
    factoryQuoteContacted: (id) => `/api/factory-quotes/${id}/contacted`,
    factoryQuoteReceive: (id) => `/api/factory-quotes/${id}/receive`,
    factoryQuoteStartNegotiation: (id) => `/api/factory-quotes/${id}/start-negotiation`,
    factoryQuoteReady: (id) => `/api/factory-quotes/${id}/mark-ready-for-costing`,
    factoryQuoteNotAvailable: (id) => `/api/factory-quotes/${id}/not-available`,
    factoryQuoteAttachments: (id) => `/api/factory-quotes/${id}/attachments`,
    factoryQuoteAttachmentFile: (id) => `/api/factory-quote-attachments/${id}/file`,
    factoryQuoteAttachment: (id) => `/api/factory-quote-attachments/${id}`,
    costings: (id) => `/api/pricing-requests/${id}/costings`,
    costing: (id) => `/api/pricing-costings/${id}`,
    costingRecalculate: (id) => `/api/pricing-costings/${id}/recalculate`,
    costingSubmit: (id) => `/api/pricing-costings/${id}/submit`,
    // Step 3: CEO Selling Price Decision. Mirrors PricingDecisionController.
    pricingDecisions: (id) => `/api/pricing-requests/${id}/pricing-decisions`,
    pricingDecisionSalesView: (id) => `/api/pricing-requests/${id}/pricing-decision/sales-view`,
    pricingDecision: (id) => `/api/pricing-decisions/${id}`,
    pricingDecisionApprove: (id) => `/api/pricing-decisions/${id}/approve`,
    pricingDecisionReturnToImport: (id) => `/api/pricing-decisions/${id}/return-to-import`,
    // CEO owns costing: recalculate-cost is the CEO-side successor to the severed
    // /pricing-costings/{}/recalculate; cost-override is genuinely new per-line behaviour.
    pricingDecisionRecalculateCost: (id) => `/api/pricing-decisions/${id}/recalculate-cost`,
    pricingDecisionItemCostOverride: (decisionId, itemId) =>
      `/api/pricing-decisions/${decisionId}/items/${itemId}/cost-override`,
    // V152 (V109 engine wiring). CEO per-item duty product_type override — mirrors
    // PricingDecisionController.overrideItemProductType.
    pricingDecisionItemProductTypeOverride: (decisionId, itemId) =>
      `/api/pricing-decisions/${decisionId}/items/${itemId}/product-type-override`,
    // Step 4: Customer Quotation Generation and Issuance. Mirrors CustomerQuotationController.
    customerQuotations: (id) => `/api/pricing-requests/${id}/quotations`,
    customerQuotation: (id) => `/api/customer-quotations/${id}`,
    customerQuotationPreview: (id) => `/api/customer-quotations/${id}/preview`,
    customerQuotationIssue: (id) => `/api/customer-quotations/${id}/issue`,
    customerQuotationCancel: (id) => `/api/customer-quotations/${id}/cancel`,
    customerQuotationRevisions: (id) => `/api/customer-quotations/${id}/revisions`,
    customerQuotationFile: (id, format) => `/api/customer-quotations/${id}/file?format=${format}`,
    // Step 5: Customer Decision and Commercial Revisions.
    customerQuotationOutcome: (id) => `/api/customer-quotations/${id}/outcome`,
    // CEO discount-approval workflow. Mirrors DiscountApprovalController: a distinct controller and
    // id-space from customer-quotation ids above, grouped here because every other sub-resource of
    // the quotation surface lives in this JS namespace regardless of REST path prefix (see
    // customerQuotation vs customerQuotations just above).
    discountApprovalsForQuotation: (quotationId) => `/api/customer-quotations/${quotationId}/discount-approvals`,
    discountApprovalApprove: (id) => `/api/discount-approvals/${id}/approve`,
    discountApprovalReject: (id) => `/api/discount-approvals/${id}/reject`,
    // Step 6: Deposit, Payment, and Order Confirmation. Mirrors OrderConfirmationController.
    confirmOrder: (id) => `/api/pricing-requests/${id}/confirm-order`,
    depositNoticeFromQuotation: (id) => `/api/pricing-requests/${id}/deposit-notice`,
    submit: (id) => `/api/pricing-requests/${id}/submit`,
    pickup: (id) => `/api/pricing-requests/${id}/pickup`,
    customerChangeRevision: (id) => `/api/pricing-requests/${id}/customer-change-revision`,
    cancel: (id) => `/api/pricing-requests/${id}/cancel`,
    // Sales-level supporting attachments on the Pricing Request itself (V69, review remediation COMMIT 4) —
    // distinct from the raw factory-quote attachments above.
    attachments: (id) => `/api/pricing-requests/${id}/attachments`,
    attachmentFile: (id) => `/api/pricing-request-attachments/${id}/file`,
    attachment: (id) => `/api/pricing-request-attachments/${id}`,
    attachmentIncludeInFactoryEmail: (id) => `/api/pricing-request-attachments/${id}/include-in-factory-email`,
  },
  // Direct deal quotation. Bypasses the PricingRequest -> factory-quote -> CEO-costing chain: sales
  // adds items straight onto a quotation, types unit price + discount, sales_manager/ceo approves.
  // Mirrors th.co.glr.hr.dealquotation.DealQuotationController, a SIBLING package to pricingrequest/
  // and customerquotation/. `sales.quotation.origin = 'DEAL_DIRECT'` rows never overlap the
  // PCR-chain's `pricing_request_id IS NOT NULL` rows.
  dealQuotations: {
    listForTicket: (ticketId) => `/api/tickets/${ticketId}/deal-quotations`,
    create: (ticketId) => `/api/tickets/${ticketId}/deal-quotations`,
    // "เขียนใบเสนอราคาจากคำขอราคา": creates a PRICING_REQUEST-origin quotation on this SAME engine,
    // prefilled from an approved pricing request's CEO decision. Mirrors
    // DealQuotationController#createFromPricingRequest. NOT `/pricing-requests/{id}/quotations`:
    // that exact path is already customerQuotations.create (the legacy path).
    createFromPricingRequest: (pricingRequestId) => `/api/pricing-requests/${pricingRequestId}/deal-quotations`,
    // Read-only counterpart of the POST above: no create side effect, just "does this PR already
    // have a new-engine quotation". Mirrors DealQuotationController#findForPricingRequest.
    findForPricingRequest: (pricingRequestId) => `/api/pricing-requests/${pricingRequestId}/deal-quotations`,
    // Approver queue / role-scoped list. `status` filters by docStatus; sales is scoped to its own
    // deals server-side.
    //
    // `needsRework=true` is the list page's "แก้" tab and is NOT a docStatus: it is DRAFT rows sent
    // back with a reason (`approvalNote`) OR DRAFT revisions in progress (`parentQuotationId`). It is
    // a SERVER-side filter because the two senses live in different columns; client-side filtering
    // would run over a list the server may have truncated. Mutually exclusive with `status` in
    // practice; if both are passed the server ANDs them.
    list: (params = {}) => {
      const p = new URLSearchParams();
      if (params.status) p.set('status', params.status);
      if (params.needsRework) p.set('needsRework', 'true');
      return `/api/deal-quotations${p.toString() ? `?${p}` : ''}`;
    },
    // Per-status counts for the caller's OWN list scope, for the tab labels (F5). One request for all five numbers
    // rather than five list fetches.
    counts: '/api/deal-quotations/counts',
    // Options for the ผู้พิมพ์/พนักงานขาย print-name selectors: the union of active sales-division
    // employees and can_create_quotation grant holders. Mirrors DealQuotationController#displayNameOptions.
    displayNameOptions: '/api/deal-quotations/display-name-options',
    detail: (id) => `/api/deal-quotations/${id}`,
    calculateLine: '/api/deal-quotations/calculate-line',
    submit: (id) => `/api/deal-quotations/${id}/submit`,
    approve: (id) => `/api/deal-quotations/${id}/approve`,
    reject: (id) => `/api/deal-quotations/${id}/reject`,
    // Records what the customer said about an ISSUED PRICING_REQUEST-origin quotation. Mirrors
    // DealQuotationController#recordOutcome.
    outcome: (id) => `/api/deal-quotations/${id}/outcome`,
    revisions: (id) => `/api/deal-quotations/${id}/revisions`,
    // "สร้างจากใบเดิม" / สั่งเหมือนเดิม: clone an APPROVED quotation into a new, independent DRAFT.
    // Mirrors DealQuotationController#createReorder. Plural, sibling to `revisions` above: one source
    // may be cloned any number of times.
    reorders: (id) => `/api/deal-quotations/${id}/reorders`,
    // "สร้างดีลจากใบเสนอราคา": promote an APPROVED direct quotation's quotation-only container ticket
    // into the pipeline at ORDER_RECEIVED. Mirrors DealQuotationController#promoteToDeal.
    promoteToDeal: (id) => `/api/deal-quotations/${id}/confirm-order`,
    // Takes back a ยืนยันคำสั่งซื้อ pressed by mistake. Mirrors DealQuotationController#undoConfirmOrder.
    undoConfirmOrder: (id) => `/api/deal-quotations/${id}/undo-confirm-order`,
    cancel: (id) => `/api/deal-quotations/${id}/cancel`,
    file: (id, format) => `/api/deal-quotations/${id}/file?format=${format}`,
    // "คืนรายการ": re-adds a CEO-linked line a prior save dropped. Mirrors
    // DealQuotationController#restoreRemovedItem.
    restoreRemovedItem: (id, pricingDecisionItemId) => `/api/deal-quotations/${id}/items/${pricingDecisionItemId}/restore`,
    // เอกสารแนบ of a quotation. Mirrors DealQuotationAttachmentController. The list and the upload
    // are addressed by the quotation, and one stored file by its own id.
    attachments: (id) => `/api/deal-quotations/${id}/attachments`,
    attachment: (attachmentId) => `/api/deal-quotation-attachments/${attachmentId}`,
    attachmentFile: (attachmentId) => `/api/deal-quotation-attachments/${attachmentId}/file`,
  },
};

export const ROLE_PERMISSIONS = {
  // warehouse (WH-คลังสินค้า) and qc (QC&ISO) get the same self-service experience as a plain
  // employee, with no งานขาย / sales access. Their scoped involvement is separate (see
  // DivisionAccessPolicy).
  canUseEmployeeExperience: ['employee', 'warehouse', 'qc'],
  canViewEmployees: ['hr'],
  canManageEmployees: ['hr'],
  // Salary, salary history, and the "ข้อมูลอ่อนไหว" (sensitive) tab on the employee detail page. Mirrors
  // EmployeeController's requireAnyRole(user, "hr") gate on every employee endpoint — this key does not grant
  // anyone access they don't already have server-side.
  canViewSensitiveEmployeeData: ['hr'],
  canReviewProfileRequests: ['hr'],
  canViewAllAttendance: ['hr', 'ceo'],
  canImportAttendance: ['hr', 'ceo'],
  // CEO/HR "mark present" (stand-up / WFH roster). Mirrors AttendanceController's POST
  // /api/attendance/daily/mark-present requireAnyRole(user, "ceo", "hr") exactly.
  canMarkAttendance: ['hr', 'ceo'],
  canViewAllOvertime: ['hr', 'ceo'],
  // Mirrors SpecialMoneyService.VIEW_ALL_ROLES — hr/ceo see every welfare/special-money request; everyone else
  // is scoped to self + managed employees, same shape as overtime.
  canViewAllSpecialMoney: ['hr', 'ceo'],
  canViewAllLeave: ['hr', 'ceo'],
  // CEO leave-approval reach; mirrors LeaveService.REVIEW_ALL_ROLES containing "ceo".
  canReviewLeave: ['hr', 'ceo'],
  // Sales module sales_manager is read+comment oversight ONLY (a project-manager-style follow-up role for the
  // sales team) — it must never be added to canCreateTickets/canPickupTickets/canProposePrices/canApproveReject/
  // canGenerateQuotation/canConfirmPayments. Mirrors TicketService.VIEWER_ROLES.
  canViewTickets: ['sales', 'import', 'ceo', 'account', 'sales_manager'],
  // สต็อก (spec 0031). Mirrors auth/StockAccess#requireRead.
  canViewStock: ['sales', 'sales_manager', 'import', 'warehouse', 'account', 'ceo'],
  // Which roles may OPEN the whole-deal page (`/tickets/:id`, GET /api/tickets/{id}). `import` is
  // absent: the backend refuses it the whole-deal read (customer price and quotation chain) and
  // serves GET /api/import/deals/{id} instead, rendered by ImportDealPage at `/import/deals/:id`.
  // canViewTickets above still mirrors TicketService.VIEWER_ROLES for the list and the
  // import-readable sub-paths.
  canViewWholeDeal: ['sales', 'ceo', 'account', 'sales_manager'],
  // The warehouse works a delivery round on /tickets/:id (the round and its files only, never the deal): see RoundWorkView.
  canWorkDeliveryRounds: ['warehouse'],
  // Import's OWN per-deal page (ImportDealController: import + ceo). Presentation only — the endpoint enforces
  // the real gate and the row scope.
  canViewImportDeal: ['import', 'ceo'],
  // Role-scoped views (docs/role-scoped-views.md): the deal PIPELINE BROWSER (list `/tickets`, the รายการดีล nav
  // item, the SalesTabs deal-list tab) is narrower than ticket-detail read (canViewTickets above, unchanged) —
  // only roles whose job IS the pipeline get it.
  canViewDealPipeline: ['sales', 'sales_manager', 'ceo'],
  // นัดเข้าพบ (/visits). Mirrors VisitService.VISIT_ROLES — who GET /api/sales/visits serves an own list to — and
  // TEAM_ROLES — who GET /api/sales/visits/team serves the whole team's week to. Presentation only: VisitService
  // re-checks the role on every call.
  canViewVisits: ['sales', 'sales_manager', 'ceo'],
  // ของที่ฉันสั่ง: the rep's one page of everything incoming (MyIncomingService: sales, the manager and CEO, read-all holders).
  canViewMyOrders: ['sales', 'sales_manager', 'ceo'],
  canViewTeamVisits: ['sales_manager', 'ceo'],
  // Sales/CRM tool: which roles get the catalog SCREENS, scoped to the same audience as
  // canViewTickets.
  //
  // This is a FRONTEND UX CHOICE, narrower than the API, and NOT a security boundary. GET
  // /api/catalog and GET /api/catalog/prices are open to any authenticated user on the real backend
  // by product decision (including the supplier purchase price). Narrowing this list hides a
  // screen; it does not protect the data, and the data is not meant to be protected.
  canViewCatalog: ['sales', 'import', 'ceo', 'account', 'sales_manager'],
  // Money-receipt confirmations (รับยอดมัดจำ / รับชำระเต็มจำนวน) belong to ฝ่ายบัญชี, with CEO as fallback.
  // Mirrors TicketService.ACCOUNT_ROLES.
  canConfirmPayments: ['account', 'ceo'],
  // Who may READ a deal's documents (the เอกสาร panel) without being one of its participants. Mirrors
  // TicketAccessPolicy.canViewDocuments' role half — deliberately NARROWER than canViewTickets: `sales` and
  // `import` reach a deal's documents only on deals they participate in.
  canViewTicketDocuments: ['ceo', 'account', 'sales_manager'],
  // Who may ATTACH or REMOVE a deal's documents without being one of its participants (the deal's
  // own rep or whoever picked it up keep the ability regardless of role). Mirrors
  // TicketAccessPolicy.DOCUMENT_WRITER_ROLES, strictly narrower than reading a document, which
  // follows canViewTickets exactly.
  //
  // account is absent even though it READS every deal document: the closing tax invoice has exactly
  // one entry point (POST /api/commissions/from-deal), which dual-writes the INVOICE attachment AND
  // the rep's commission. A second upload path would satisfy the close gate's invoiceOnFile check
  // while the rep silently loses their commission.
  canManageTicketDocuments: ['sales_manager', 'ceo'],
  canCreateTickets: ['sales'],
  canPickupTickets: ['import'],
  // งานนำเข้า (/fulfilment) — Import's cross-deal fulfilment workspace, which advances the four stage-12
  // transitions in place. PRESENTATION ONLY, like every entry in this map: adding a role here would show it the
  // page and earn it four 403s, not grant it anything.
  canActOnFulfilment: ['import', 'ceo'],
  // การเงินนำเข้า (/import-treasury): ImportTreasuryPolicy. Import edits, the CEO and accounting read.
  canViewImportTreasury: ['import', 'ceo', 'account'],
  canManageImportTreasury: ['import'],
  canProposePrices: ['import'],
  canApproveReject: ['ceo'],
  canGenerateQuotation: ['sales'],
  // Sales is read-only on commissions: it may reach the /commissions route to see its own records +
  // calc detail, but has no list()/submit access on the real backend beyond that read. account is
  // here only so the route guard lets it in for the createFromDeal ("record invoice") flow; account
  // has NO route to GET /api/commissions (list()), see canListCommissionRecords below.
  canViewCommissions: ['sales', 'sales_manager', 'ceo', 'hr', 'account'],
  // Mirrors CommissionController's GET /api/commissions PreAuthorize exactly (SALES, SALES_MANAGER, CEO only —
  // NOT account, NOT hr). hr reads via canViewPayrollCommissions (payroll-ready) instead; account has no list
  // access at all, only createFromDeal.
  canListCommissionRecords: ['sales', 'sales_manager', 'ceo'],
  // Commission creation is the accountant's auto-create trigger (POST /api/commissions/from-deal)
  // at deal close; sales cannot. Mirrors CommissionService.CREATE_FROM_DEAL_ROLES exactly.
  canCreateCommissionFromDeal: ['account'],
  canApproveCommissions: ['sales_manager', 'ceo'],
  // Manual commission entries (feat/commission-manual-adjustments): a hand-typed ADJUSTMENT/
  // MANAGER/STOCK_BONUS/INCENTIVE amount, no invoice/tier-calc involved.
  canCreateManualCommission: ['sales_manager', 'ceo'],
  canViewPayrollCommissions: ['hr'],
  // View and manage are separate keys because the CEO has a deliberate backend read grant
  // (PayrollController: every GET, plus the non-persisting POST /preview and /preview/export/{kind},
  // is hasAnyRole('HR','CEO')). canViewPayroll gates the /payroll route and the read affordances
  // (period summary, lines, exports, payslip downloads, preview); canManagePayroll stays HR-only
  // and gates every write (process, input-draft PUT, tax-allowances PUT, ytd-seed PUT,
  // component-tax-treatments PUT, distribute). See PayrollPage.jsx's `canManage`.
  canViewPayroll: ['hr', 'ceo'],
  canManagePayroll: ['hr'],
  // Tax-allowance declaration (ล.ย.01) HR review screen. Mirrors TaxAllowanceDeclarationService:
  // the register read (GET /declarations) is hasAnyRole('HR','CEO'), while every mutation
  // (approve/reject/apply/reverify/on-behalf) is hasRole('HR') only; CEO gets read-only visibility.
  canViewTaxAllowanceRegister: ['hr', 'ceo'],
  canReviewTaxAllowances: ['hr'],
  canManagePriceImport: ['ceo', 'import'],
  canManageCatalogProducts: ['ceo', 'import'],
  // Import's PricingRequest queue (/pricing-requests).
  canViewPricingRequestQueue: ['import', 'ceo', 'sales_manager'],
  // Direct-deal quotation, the pricing-chain-BYPASS quotation. Route guard only, for `/quotations`:
  // mirrors the plan's Authz "view/list/download" role set exactly (sales scoped to its own deals
  // server-side, sales_manager/ceo oversight, import/account read-only). create/edit/submit/cancel/
  // revise and approve/reject are NARROWER; see quotationMeta.js's predicates, which mirror the
  // authz table one gate at a time.
  canViewDealQuotations: ['sales', 'sales_manager', 'ceo', 'import', 'account'],
  // Attendance calendar admin UI (/settings/attendance-calendar). Mirrors HolidayController /
  // WorkScheduleController / WorkScheduleAssignmentController's requireAnyRole(user, "hr", "ceo")
  // exactly. FRONTEND GATING ONLY: the backend enforces this role check on every endpoint; this key
  // decides who sees the SCREEN. See CLAUDE.md's "Mock API contract" on why a frontend permission
  // key is never itself evidence of a backend authorization change.
  canManageAttendanceCalendar: ['hr', 'ceo'],
  // §5 announcement PDF upload (/settings/leave-policy). Mirrors LeaveController#uploadPolicyDocument's
  // `requireAnyRole(user, "hr", "ceo")` exactly. Not the same question as reading the document: the
  // GET is open to every authenticated employee (`sessions.requireUser` only), because the rules
  // that bind you are yours to read; replacing them is not. FRONTEND GATING ONLY: LeaveController
  // enforces this independently; this key decides who sees the SCREEN. See CLAUDE.md's "Mock API
  // contract" on why a frontend permission key is never itself evidence of a backend authorization
  // change.
  canManageLeavePolicyDocument: ['hr', 'ceo'],
};
