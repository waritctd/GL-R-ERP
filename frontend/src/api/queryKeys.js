// Central query-key factory for the shared server-state layer. Keeping keys in one place makes invalidation
// call sites unambiguous and typo-proof.
// The deal-detail key, shared by ticketDetail and documentChain below (the chain is nested under it).
const queryKeysTicketDetail = (id) => ['tickets', 'detail', id == null ? id : Number(id)];

export const queryKeys = {
  currentEmployee: (id) => ['currentEmployee', id],
  employees: () => ['employees'],
  employeeDetail: (id) => ['employeeDetail', id],
  profileRequests: () => ['profileRequests'],
  dashboardSummary: () => ['dashboardSummary'],
  ceoDashboard: () => ['ceoDashboard'],
  salaryDocumentMonths: (employeeId) => ['salaryDocuments', 'months', employeeId],
  payrollCurrent: (payrollMonth) => ['payroll', 'current', payrollMonth ?? ''],
  // Garnishment shortfall ledger. employeeId is the only server-side filter the
  // ledger page uses; the rest of its narrowing is client-side over the returned rows.
  deductionShortfalls: (employeeId) => ['payroll', 'deductionShortfalls', employeeId ?? ''],
  // Written-consent register. Both server-side filters are in the key: unlike the
  // shortfall ledger above, `kind` is a real request parameter here, so two different
  // kinds must not share one cache entry.
  deductionConsents: (employeeId, kind) => ['payroll', 'deductionConsents', employeeId ?? '', kind ?? ''],
  // Tax-allowance declaration workflow. Mirrors TaxAllowanceDeclarationController's endpoints.
  taxAllowanceDeclarationsMe: (year) => ['taxAllowanceDeclarations', 'me', year ?? ''],
  taxAllowanceDeclarationsRegister: (filters = {}) =>
    ['taxAllowanceDeclarations', 'register', filters.year ?? '', filters.status ?? ''],
  taxAllowanceCaps: (year) => ['taxAllowanceCaps', year ?? ''],
  // Evidence attachments. Mirrors TaxAllowanceDeclarationController's nested .../{id}/attachments endpoint.
  taxAllowanceAttachments: (declarationId) => ['taxAllowanceAttachments', declarationId ?? ''],
  // Stored tax allowance (hr.employee_tax_allowance): "register shows what payroll actually
  // uses". GET /api/payroll/tax-allowances?year=, joined into TaxAllowanceReviewPage.jsx's
  // register by employeeId. Distinct from taxAllowanceDeclarationsRegister above: same UI
  // screen, two different backend tables.
  taxAllowances: (year) => ['taxAllowances', year ?? ''],
  notifications: () => ['notifications'],
  // Payment slips (spec 0006). Mirrors PaymentSlipController; ['payment-slips'] invalidates all three.
  paymentSlips: ({ ticketId, status } = {}) => ['payment-slips', 'list', ticketId == null ? '' : Number(ticketId), status ?? ''],
  creditNotes: (ticketId) => ['credit-notes', Number(ticketId)],
  paymentSlipsMissing: () => ['payment-slips', 'missing'],
  paymentSlipsAiCustomers: (ticketId) => ['payment-slips', 'ai-customers', Number(ticketId)],
  // เอกสารขาย › การเงิน (spec 0015 S8). The slips tab reuses paymentSlips().
  salesDocumentsTaxInvoices: (filters = {}) => ['sales-documents', 'tax-invoices', filters.from ?? '', filters.to ?? '', filters.q ?? ''],
  salesDocumentsMoney: (filters = {}) => ['sales-documents', 'money', filters.from ?? '', filters.to ?? '', filters.q ?? '', filters.docType ?? '', filters.status ?? ''],
  paymentSlipsOpenDeals: (q) => ['payment-slips', 'open-deals', q ?? ''],
  feedbackMine: () => ['feedback', 'mine'],
  feedbackAll: () => ['feedback', 'all'],
  feedbackPeople: () => ['feedback', 'people'],
  // One stored photo's bytes, for its preview (spec 0035). Outside feedbackMine / feedbackAll on purpose.
  feedbackFile: (id) => ['feedback-file', Number(id)],
  // มีอะไรใหม่ admin: who publish / email would still reach, and each person's email outcome
  // (POST /api/release-notes/audience). action = 'publish' | 'email' (a confirm) | 'status' (the result panel).
  releaseNoteAudience: (releaseId, action) => ['releaseNoteAudience', releaseId, action ?? ''],
  leaveRequests: (filters = {}) => ['leave', 'list', filters.from, filters.to, filters.status, filters.employeeId],
  leaveBalances: (employeeId, year) => ['leave', 'balances', employeeId, year],
  // Manager team-quota summary -- TeamLeaveTab.jsx.
  leaveTeamBalances: (year) => ['leave', 'balances', 'team', year],
  leaveEmployees: () => ['leave', 'employees'],
  leaveTypes: () => ['leave', 'types'],
  leaveContactDefaults: (employeeId) => ['leave', 'contactDefaults', employeeId],
  // Leave-surface review summary: not yet constructed by any query; see routes.js's comment on
  // API_ROUTES.leave.reviewSummary.
  leaveReviewSummary: () => ['leave', 'reviewSummary'],
  // Leave-request composer: keyed on every field the dry-run gate chain actually branches on
  // (see LeaveService#preview's Javadoc) so distinct inputs never share a cache entry --
  // `depth` is included because a QUICK and FULL call for the identical employee/type/dates
  // can return different `coverageEvaluated`/`blocking`.
  //
  // `quotaPoolPreference` (pool choice): appended last so existing callers that never pass it
  // keep their exact key. Without it in the key, switching the carry-in/own-quota toggle would
  // reuse the cache entry of the old preference and the split shown would stay pinned.
  // startTime/endTime are part of the key: without them, two previews with the same
  // startDate/endDate but different times (ลาทั้งวัน off, or a narrowed timed span) would
  // collide on one entry and show a STALE totalDays.
  leavePreview: (params = {}) => ['leave', 'preview',
    params.employeeId ?? '', params.leaveTypeCode ?? '', params.startDate ?? '', params.endDate ?? '',
    params.startTime ?? '', params.endTime ?? '',
    params.purposeCode ?? '', params.requestedAsEmergency ?? false, params.hasAttachment ?? false,
    params.depth ?? 'FULL', params.quotaPoolPreference ?? 'CARRIED_IN_FIRST'],
  // Rules tab's policy-document link availability probe.
  leavePolicyDocumentAvailable: () => ['leave', 'policyDocumentAvailable'],
  // Leave-request composer: keyed on the exact { from, to }
  // window fetched -- see LeaveRequestPage.jsx's own comment on the lookahead-window choice.
  leaveCalendarContext: (from, to) => ['leave', 'calendarContext', from ?? '', to ?? ''],
  overtimeRequests: (filters = {}) => ['overtime', 'list', filters.from, filters.to, filters.status, filters.employeeId],
  overtimeEmployees: () => ['overtime', 'employees'],
  attendanceCorrectionRequests: (filters = {}) =>
    ['attendanceCorrection', 'list', filters.status ?? '', filters.employeeId ?? ''],
  // CommissionController#list only ever takes payrollMonth (no status param —
  // see CommissionPage.jsx's imperative load()); kept here so CeoOverview's
  // unfiltered fetch shares one cache entry with anything else that reads
  // "every commission record" for the current payroll month.
  // GET /api/commissions/pending-approval: the caller's own approval queue (dashboard landings).
  // Always cached as the endpoint returns it: the response's `commissions` entries, unreshaped.
  commissionsPendingApproval: () => ['commissions', 'pending-approval'],
  commissionsList: (payrollMonth) => ['commissions', 'list', payrollMonth ?? ''],
  // Reserved for a future react-query migration of CommissionPage's payrollReady() read
  // (GET /api/commissions/payroll-ready, the hr-only summary view); nothing constructs this key yet.
  commissionsPayrollReady: (payrollMonth) => ['commissions', 'payrollReady', payrollMonth ?? ''],
  // Self-service landing (EmployeeSelfService): own attendance.daily() reads. `to` defaults to "today"
  // server-side when omitted, same as AttendancePage's self view.
  attendanceDaily: (from, to) => ['attendance', 'daily', from ?? '', to ?? ''],
  // AttendancePage's team/company view: scoped by employeeId/divisionId as well as the date
  // range, unlike attendanceDaily above, whose key has neither filter (always "my own"), so it
  // stays a distinct key rather than an overload.
  attendanceDailyScoped: (from, to, employeeId, divisionId) =>
    ['attendance', 'daily', 'scoped', from ?? '', to ?? '', employeeId ?? '', divisionId ?? ''],
  specialMoneyRequests: (filters = {}) => ['specialMoney', 'list', filters.from, filters.to, filters.status, filters.employeeId, filters.type],
  specialMoneyEmployees: () => ['specialMoney', 'employees'],
  specialMoneyTypes: () => ['specialMoney', 'types'],
  specialMoneyUsage: (employeeId, year) => ['specialMoney', 'usage', employeeId, year],
  // Attachment list: mirrors SpecialMoneyController's nested .../{id}/attachments endpoint,
  // same shape as taxAllowanceAttachments above. First caller: AttachmentList.jsx.
  specialMoneyAttachments: (id) => ['specialMoney', 'attachments', id ?? ''],
  // CEO approve dialog's ceiling preview (GET .../approval-preview) -- keyed on the request id so opening a
  // different row's dialog re-fetches rather than reusing a stale ceiling.
  specialMoneyApprovalPreview: (id) => ['specialMoney', 'approvalPreview', id ?? ''],
  // ticketDetail/ticketAttachments: used by TicketDetailPage.
  // Every reader holds every page (listAllTickets), so they share one entry. '' is the role-scoped list;
  // 'CLOSED_PAID' is the second list AccountOverview and AccountFinancePage union in.
  ticketList: (status) => ['tickets', 'list', status ?? ''],
  // Deal list with the movement range (inclusive Bangkok days): rows carry stageChangedInRange / activityInRange.
  // `fold` = 'project': the one-row-per-project list (server-side ProjectFold); a different cache entry from the per-order one.
  // spec 0036: with `period` ("YYYY-Qn") the entry holds { tickets, olderCount } for that quarter (`scope` 'older' = the
  // งาน finished before it); without it the entry is the plain array of every period, as before.
  ticketListByRange: (from, to, fold, period, scope) => {
    const base = fold ? ['tickets', 'list', 'range', from, to, fold] : ['tickets', 'list', 'range', from, to];
    return period ? [...base, period, scope ?? 'in'] : base;
  },
  // Top-bar search results (GET /api/tickets?q=); under 'tickets' so a deal change refreshes them.
  ticketSearch: (q) => ['tickets', 'search', q],
  // The งานการเงิน page's search: `stage` is '' for the account-scoped list, 'CLOSED_PAID' for the second list the page unions in.
  financeSearch: (q, stage) => ['tickets', 'list', 'finance-search', q, stage ?? ''],
  // Coerced to Number: TicketDetailPage reaches this id via useParams() (a STRING), while
  // ImportFulfilmentPage/DealFulfilmentPanel pass the ticket's own numeric `id`/`ticketId`.
  // ['tickets','detail','7'] and ['tickets','detail',7] are DIFFERENT cache keys to react-query,
  // so an invalidation from one surface would miss the other's cached entry. Number(id) on an
  // empty/undefined id is left alone (NaN) rather than defaulted, like every other id-keyed
  // entry below that has no "no id yet" caller.
  ticketDetail: (id) => queryKeysTicketDetail(id),
  ticketCancelUndo: (id) => [...queryKeysTicketDetail(id), 'cancelUndo'],
  paymentReversal: (id, receiptId) => ['finance', 'deal', Number(id), 'reversal', receiptId],
  // The project's orders (root + add-ons) for the order box / switcher; under 'tickets' so a stage or money change refreshes it.
  stockModels: (q) => ['stock', 'models', q ?? ''],
  stockModel: (id) => ['stock', 'model', id ?? ''],
  stockMovements: (id) => ['stock', 'movements', id ?? ''],
  // A deal's delivery rounds; under 'tickets' so any deal refresh reloads it.
  deliveryTripsHome: () => ['delivery-trips', 'home'],
  goodsIssues: (params) => ['goods-issues', params],
  goodsIssueJobs: (q) => ['goods-issues', 'jobs', q],
  goodsIssue: (id) => ['goods-issues', 'one', id],
  goodsIssuePrefill: (rid) => ['goods-issues', 'prefill', rid],
  // Under the home key, so every write that refreshes the home list refreshes the trips tab too.
  deliveryTripsList: (range, q) => ['delivery-trips', 'home', 'list', range, q],
  // Under the home key too: one invalidate of deliveryTripsHome() refreshes ส่งของออก for every view and filter.
  deliveryTripsOutbound: (params) => ['delivery-trips', 'home', 'outbound', params],
  // The delivery statuses (the built-in eight and the warehouse manager's own), V286.
  shipStatuses: () => ['delivery-statuses'],
  deliveryDriverMatch: (name) => ['delivery-trips', 'driver-match', name],
  roundDetail: (rid) => ['delivery-rounds', 'detail', Number(rid)],
  shippingReport: (params) => ['delivery-rounds', 'report', params],
  // The ใบกำกับภาษี page. With no argument each is the prefix a write invalidates: the counts go with the queue and the cancelled
  // list with the issued one, so every write that moves an invoice refreshes all of them.
  invoiceQueue: (params) => ['delivery-rounds', 'awaiting-invoice', ...(params ? ['list', params] : [])],
  invoiceCounts: (params) => ['delivery-rounds', 'awaiting-invoice', 'counts', params],
  issuedInvoices: (params) => ['delivery-rounds', 'issued-invoices', ...(params ? ['list', params] : [])],
  cancelledInvoices: (params) => ['delivery-rounds', 'issued-invoices', 'cancelled', params],
  deliveryRequests: (id) => ['tickets', 'delivery-requests', id == null ? id : Number(id)],
  // The รหัสลูกค้า picker's lists for one round and search text (spec 0022).
  customerCodeOptions: (rid, q) => ['delivery-rounds', 'customer-code-options', Number(rid), q ?? ''],
  ticketOrders: (id) => ['tickets', 'orders', id == null ? id : Number(id)],
  // Immutable server enumeration — fetched once, never invalidated. See stageCatalog.js.
  dealStageCatalog: () => ['meta', 'deal-stages'],
  // Under 'tickets' so every existing ['tickets'] invalidation (an activity, a stage move, a lost deal) refreshes
  // the boards too.
  // spec 0036: the board of one quarter keys on it; with no quarter the key is the old one, so invalidation by prefix still hits.
  salesBoardMyWork: (quarter) => (quarter ? ['tickets', 'salesBoard', 'myWork', quarter] : ['tickets', 'salesBoard', 'myWork']),
  salesBoardTeam: (quarter) => (quarter ? ['tickets', 'salesBoard', 'team', quarter] : ['tickets', 'salesBoard', 'team']),
  salesBoardTeamBoard: (quarter) => (quarter ? ['tickets', 'salesBoard', 'teamBoard', quarter] : ['tickets', 'salesBoard', 'teamBoard']),
  salesBoardWeeklyReport: (week, ownerId) => ['tickets', 'salesBoard', 'weeklyReport', week ?? null, ownerId ?? null],
  // The Express upload's last summary + the owner switch; read by the account landing card, the page and the nav.
  receiptImportLatest: () => ['tickets', 'receiptImports', 'latest'],
  // Under 'tickets' too: a change to a deal's expected cash refreshes the boards' cash card through the same prefix.
  expectedPayments: (ticketId) => ['tickets', 'expectedPayments', ticketId == null ? ticketId : Number(ticketId)],
  // Under 'tickets' so every deal/visit write's ['tickets'] invalidation refreshes them too.
  salesVisitsOwn: (from, to) => ['tickets', 'salesVisits', 'own', from, to],
  salesVisitsTeam: (from, to) => ['tickets', 'salesVisits', 'team', from, to],
  // Slice 6.5: one deal's planned visits (the deal page's history) — under 'salesVisits' so planning, ticking or
  // cancelling a visit anywhere refreshes it.
  salesVisitsPlannedOnDeal: (ticketId) => ['tickets', 'salesVisits', 'deal', ticketId == null ? ticketId : Number(ticketId)],
  // The quiet threshold the deal list's ภาพรวมทีม badge names. Deliberately OUTSIDE 'tickets': it is near-static, so a
  // ['tickets'] invalidation (an activity, a stage move) must not refetch the whole team overview just to re-read it.
  salesBoardQuietDays: () => ['salesBoard', 'quietDays'],
  // The weekly sales-analytics snapshot. Outside 'tickets': no deal write changes it.
  salesAnalyticsSnapshot: () => ['salesAnalytics', 'snapshot'],
  // The weekly figures computed in the portal (analytics.metric_weekly); recomputed by a job, no write in the app changes them.
  salesAnalyticsMetrics: () => ['salesAnalytics', 'metrics'],
  // The live ERP figures (spec 0020), recomputed by the server on every request.
  salesAnalyticsErp: () => ['salesAnalytics', 'erp'],
  // The leave + check-in analytics page, per served scope. No write in the app changes it.
  peopleInsights: (scope, year) => ['peopleInsights', scope ?? 'default', year ?? 'default'],
  // Same reasoning, for UnitBasis's four codes. See features/pricingRequests/unitBasisCatalog.js.
  unitBasisCatalog: () => ['meta', 'unit-bases'],
  // See ticketDetail's comment above for why Number() matters.
  ticketPath: (id) => ['tickets', 'path', id == null ? id : Number(id)],
  ticketActions: (id) => ['tickets', 'actions', id == null ? id : Number(id)],
  // Finance-only read model of one deal (GET /api/finance/deals/{id}), account + ceo. Number()-coerced for the
  // same route-param-is-a-string reason as ticketDetail above.
  financeDeal: (id) => ['finance', 'deal', id == null ? id : Number(id)],
  ticketPayments: (id) => ['tickets', 'payments', id == null ? id : Number(id)],
  ticketDeliveries: (id) => ['tickets', 'deliveries', id == null ? id : Number(id)],
  // ของที่ฉันสั่ง (GET /api/my-incoming).
  myIncoming: () => ['myIncoming'],
  // ของกำลังมา on the deal's ส่งของ tab (GET /api/tickets/{id}/incoming).
  ticketIncoming: (id) => ['tickets', 'incoming', Number(id)],
  // Which brands a deal needs a ใบขอซื้อ for — one F-SM-001 per brand.
  importRequestBrands: (id) => ['tickets', 'import-request-brands', id],
  // The STORED ใบขอซื้อ aggregate: one entry per deal's whole per-factory list, and
  // one for a single row by its own id (the edit/issue/advance-step screens load it first).
  factoryNames: () => ['factoryConfigs', 'names'],
  // See ticketDetail's comment above for why Number() matters here:
  // ImportFulfilmentPage's rowsQueries and DealFulfilmentPanel's own storedIrQuery must land on the
  // SAME cache entry for the same deal regardless of whether their ticketId is a string or a number.
  storedImportRequests: (ticketId) => ['importRequests', 'byTicket', ticketId == null ? ticketId : Number(ticketId)],
  // GET /api/tickets/{id}/procurement-source: where each line comes from, and whether the rep has decided.
  procurementSource: (ticketId) => ['tickets', 'procurement-source', ticketId == null ? ticketId : Number(ticketId)],
  storedImportRequestDetail: (id) => ['importRequests', 'detail', id],
  // Import's queue (rounds + waiting IRs) and one round by id (GET /api/shipment-rounds[/{id}]).
  shipmentRounds: () => ['shipmentRounds', 'list'],
  // GET /api/import-treasury/factories and a factory's files (spec 0016).
  importTreasuryFactories: () => ['importTreasury', 'factories'],
  importTreasurySummary: () => ['importTreasury', 'summary'],
  importTreasuryFxRates: (days) => ['importTreasury', 'fxRates', days],
  importTreasuryInvoices: (status) => ['importTreasury', 'invoices', status],
  importTreasuryFactoryFiles: (factoryId) => ['importTreasury', 'factoryFiles', Number(factoryId)],
  shipmentRound: (id) => ['shipmentRounds', 'detail', Number(id)],
  // The import-only per-deal view (GET /api/import/deals/{id}). Number() for the same route-param string vs
  // numeric-field reason as ticketDetail above.
  importDeal: (ticketId) => ['importDeal', Number(ticketId)],
  ticketAttachments: (id) => ['tickets', 'attachments', id],
  // Deal parties (deal-party-model.md). Number()-coerced like ticketDetail above: TicketDetailPage
  // reaches the id via useParams() (a string) while the quotation editor passes a number.
  ticketParties: (ticketId) => ['tickets', 'parties', ticketId == null ? ticketId : Number(ticketId)],
  // GET /api/tickets/open-for-project?projectName= — keyed on the normalised name the server
  // matches on (case/whitespace-insensitive), so "S26 Hotel" and "s26  hotel" share one entry.
  openDealsForProject: (name) => ['tickets', 'open-for-project', String(name ?? '').trim().replace(/\s+/g, ' ').toLowerCase()],
  ticketActivities: (id) => ['tickets', 'activities', id == null ? id : Number(id)],
  depositNotices: (ticketId) => ['depositNotices', ticketId],
  // Cross-deal lists behind the ใบแจ้งมัดจำ / ใบแจ้งหนี้ส่วนที่เหลือ tabs of เอกสารขาย.
  depositNoticeList: (status) => ['depositNotices', 'list', status ?? ''],
  depositNoticeCounts: () => ['depositNotices', 'counts'],
  remainingInvoiceList: (status) => ['remainingInvoices', 'list', status ?? ''],
  remainingInvoiceCounts: () => ['remainingInvoices', 'counts'],
  depositNoteTemplates: () => ['depositNotices', 'templates'],
  documentPreparerOptions: (ticketId) => ['depositNotices', 'preparerOptions', ticketId],
  remainingInvoiceOptions: (ticketId, quotationId, deliveryRequestId, draftId) => ['remainingInvoice', 'options', ticketId, quotationId ?? null, deliveryRequestId ?? null, draftId ?? null],
  // The STORED remaining invoice aggregate: DRAFT/ISSUED/SUPERSEDED rows
  // for one deal. Separate from remainingInvoiceOptions above, which stays the stateless prefill
  // source a new draft snapshots from.
  storedRemainingInvoices: (ticketId) => ['remainingInvoice', 'stored', ticketId],
  // The deal's document chain summary (GET /tickets/{id}/document-chain): ONE key the quotation page's chain card
  // and the deal page's เงิน tab share, so an invalidation reaches both. It sits UNDER ticketDetail(id) (fix round 1,
  // F-1): every mutation that refreshes the deal — invalidateQueries(ticketDetail(id)) or ['tickets'] — refreshes the
  // chain with it, with no per-site call. Number()-coerced through ticketDetail.
  documentChain: (ticketId) => [...queryKeysTicketDetail(ticketId), 'documentChain'],
  customersSearch: (q) => ['customers', 'search', q ?? ''],
  customerBranches: (customerId) => ['customers', 'branches', customerId ?? null],
  // Every accounting customer code (รหัสลูกค้า picker). Outside the ['customers'] prefix on purpose: saving a
  // customer field invalidates that prefix, and the code list does not change with it.
  accountingCodes: () => ['accountingCodes'],
  // One customer MASTER row by id (quotation editor). There is no GET
  // /api/customers/{id}, so this is resolved through the name search and matched on id (see
  // QuotationEditorPage). Under the ['customers'] prefix so CustomerDetailsFields' post-save
  // invalidation refreshes it too.
  customerRecord: (id) => ['customers', 'record', id ?? ''],
  fxRates: () => ['fxRates'],
  priceCalcConfigs: () => ['priceCalcConfigs'],
  pricingFormulaConfig: () => ['pricingFormulaConfig'],
  // Thickness fallbacks. The gap list is derived from the catalogue, so it changes whenever a
  // price list is re-imported, not only when the CEO saves.
  catalogThicknessDefaults: () => ['catalogThicknessDefaults'],
  // The price_catalog.factories master list: the import factory picker on
  // PricingRequestDetailPage reads it (and invalidates it after adding a new factory in-flow).
  // No params: GET /api/price-import/factories takes none and returns the whole roster.
  priceImportFactories: () => ['priceImport', 'factories'],
  priceImportCountries: () => ['priceImport', 'countries'],
  pricingRequestsByTicket: (ticketId) => ['pricingRequests', 'byTicket', ticketId],
  pricingRequestQueue: (filters = {}) => ['pricingRequests', 'queue', filters.status ?? '', filters.assignedImportId ?? '', filters.activeOnly ?? true],
  pricingRequestDetail: (id) => ['pricingRequests', 'detail', id],
  pricingRequestFactoryQuotes: (id) => ['pricingRequests', 'factoryQuotes', id],
  pricingRequestCostings: (id) => ['pricingRequests', 'costings', id],
  pricingRequestAttachments: (id) => ['pricingRequests', 'attachments', id],
  // Lead-time change requests of one pricing request.
  pricingRequestLeadTimeChanges: (id) => ['pricingRequests', 'leadTimeChanges', id],
  pricingCostingDetail: (id) => ['pricingCostings', 'detail', id],
  // Step 3: CEO Selling Price Decision.
  pricingDecisions: (id) => ['pricingRequests', 'pricingDecisions', id],
  pricingDecisionSalesView: (id) => ['pricingRequests', 'pricingDecisionSalesView', id],
  pricingDecisionDetail: (id) => ['pricingDecisions', 'detail', id],
  // Step 4: Customer Quotation Generation and Issuance.
  customerQuotations: (pricingRequestId) => ['pricingRequests', 'customerQuotations', pricingRequestId],
  customerQuotationDetail: (id) => ['customerQuotations', 'detail', id],
  // The NEW engine's counterpart of customerQuotations above, for the SAME "ใบเสนอราคาลูกค้า" panel.
  dealQuotationForPricingRequest: (pricingRequestId) => ['pricingRequests', 'dealQuotationForPricingRequest', pricingRequestId],
  // CEO discount-approval workflow: per-line approval status for one quotation.
  discountApprovals: (quotationId) => ['customerQuotations', 'discountApprovals', quotationId],
  // Direct deal quotation. A sibling key space to
  // pricingRequests'/customerQuotations' above, never sharing an entry with them.
  reusableApprovedItems: (ticketId) => ['dealQuotations', 'reusableApprovedItems', ticketId ?? ''],
  dealQuotationsByTicket: (ticketId) => ['dealQuotations', 'byTicket', ticketId ?? ''],
  // The same list WITH `orderConfirmedQuotationId` (DealDocumentRegister): the full response, kept apart from the
  // items-only entry above so its four readers keep their array. A child of that key, so invalidating it refreshes both.
  dealQuotationsByTicketWithConfirmed: (ticketId) => ['dealQuotations', 'byTicket', ticketId ?? '', 'withConfirmed'],
  // `needsRework` is part of the key, not just `status`: the "แก้" tab is a DIFFERENT server-side
  // filter at the same empty `status`, so keying on status alone would serve ทั้งหมด's cached
  // rows to แก้ and vice versa.
  dealQuotationsList: (filters = {}) => ['dealQuotations', 'list', filters.status ?? '', filters.needsRework ? 'rework' : ''],
  dealQuotationCounts: (from) => (from ? ['dealQuotations', 'counts', from] : ['dealQuotations', 'counts']),
  dealQuotationDetail: (id) => ['dealQuotations', 'detail', id ?? ''],
  // The ผู้พิมพ์/พนักงานขาย print-name selector options.
  // No parameters: the scope is the caller's own session (sales/sales_manager or the grant).
  dealQuotationDisplayNameOptions: () => ['dealQuotations', 'displayNameOptions'],
  // One quotation's เอกสารแนบ, its own files and those it inherits from the documents it revises.
  dealQuotationAttachments: (quotationId) => ['dealQuotations', 'attachments', quotationId ?? ''],
  employeeSignature: (employeeId) => ['employeeSignature', employeeId ?? ''],
  // Step 7: Factory Purchase Order and Import Execution.
  // Attendance calendar admin. `holidays` is per year-range
  // (mirrors GET /api/holidays?from&to) since the tab's year selector re-queries per year; the
  // other two have no filters yet (workSchedules is the whole read-only catalogue,
  // workScheduleAssignments is the whole admin list).
  holidays: (from, to) => ['holidays', from ?? '', to ?? ''],
  workSchedules: () => ['workSchedules'],
  workScheduleAssignments: () => ['workScheduleAssignments'],
};
