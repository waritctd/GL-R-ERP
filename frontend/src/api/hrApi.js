import { API_BASE_URL, ApiError, apiFetch, apiRequest, csrfHeaders } from './client.js';
import { API_ROUTES } from './routes.js';

function withQuery(path, params = {}) {
  const query = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') query.set(key, value);
  });
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}

/** A slip's multipart write (spec 0006 / 0038): every given value is a form field, empty ones are left out. */
async function sendSlipForm(path, method, fields) {
  const formData = new FormData();
  Object.entries(fields).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') formData.append(key, value instanceof Blob ? value : String(value));
  });
  const res = await apiFetch(path, { method, credentials: 'include', headers: csrfHeaders(method), body: formData });
  if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.message || 'อัปโหลดไม่สำเร็จ'); }
  return res.json();
}

// A payslip or salary certificate PDF. The server says why it refused (no signer set up, no English name,
// period not processed), and the employee needs to read that.
async function fetchDownload(path) {
  const res = await apiFetch(path, { credentials: 'include' });
  if (!res.ok) {
    const payload = await res.json().catch(() => null);
    throw new Error(payload?.message || 'ดาวน์โหลดไม่สำเร็จ');
  }
  return res;
}

async function fetchSalaryDocument(path) {
  return (await fetchDownload(path)).blob();
}

/** The H1 confirm flag as a query object: present only when true, so a normal call's URL is unchanged. */
function duplicateQuery(options) {
  return options?.confirmPossibleDuplicate ? { confirmPossibleDuplicate: true } : {};
}

// The PDF bundle's X-Document-Bundle-Skipped header ("po,quotation") rides on the blob for bundleSkippedMessage.
async function withBundleSkipped(res) {
  const blob = await res.blob();
  blob.bundleSkipped = res.headers?.get?.('X-Document-Bundle-Skipped') ?? '';
  blob.bundleLarge = res.headers?.get?.('X-Document-Bundle-Large') === 'true';
  return blob;
}

export const api = {
  auth: {
    login: (payload) => apiRequest(API_ROUTES.auth.login, { method: 'POST', body: payload }),
    logout: () => apiRequest(API_ROUTES.auth.logout, { method: 'POST' }),
    me: () => apiRequest(API_ROUTES.auth.me),
    changePassword: (payload) => apiRequest(API_ROUTES.auth.changePassword, { method: 'POST', body: payload }),
    // Self-service "forgot password". Mirrors AuthController#forgotPassword: always resolves with the same generic
    // { message } shape, whether or not the address matched an employee - never branch on this response to infer
    // account existence.
    forgotPassword: (payload) => apiRequest(API_ROUTES.auth.forgotPassword, { method: 'POST', body: payload }),
    // Mirrors AuthController#resetPassword. Rejects (ApiError) with a Thai message when the token is
    // missing/expired/already used, or when the new password equals the employee's own code.
    resetPassword: (payload) => apiRequest(API_ROUTES.auth.resetPassword, { method: 'POST', body: payload }),
  },
  // Read-only "view as employee". Mirrors ViewAsController; the owner gate is server-side.
  viewAs: {
    candidates: () => apiRequest(API_ROUTES.viewAs.candidates),
    start: (employeeId) => apiRequest(API_ROUTES.viewAs.root, { method: 'POST', body: { employeeId } }),
    stop: () => apiRequest(API_ROUTES.viewAs.root, { method: 'DELETE' }),
  },
  // Test-site-only role switcher. Mirrors TestSiteRoleSwitcherController.
  testSite: {
    accounts: () => apiRequest(API_ROUTES.testSite.accounts),
    switchTo: (email) => apiRequest(API_ROUTES.testSite.switch, { method: 'POST', body: { email } }),
  },
  // System admins only. Mirrors GrantAdminController.
  adminGrants: {
    people: (params) => apiRequest(withQuery(API_ROUTES.adminGrants.root, params)),
    detail: (employeeId) => apiRequest(`${API_ROUTES.adminGrants.root}/${employeeId}`),
    grant: (employeeId, payload) => apiRequest(`${API_ROUTES.adminGrants.root}/${employeeId}`, { method: 'POST', body: payload }),
    revoke: (employeeId, capability) => apiRequest(`${API_ROUTES.adminGrants.root}/${employeeId}/${capability}`, { method: 'DELETE' }),
  },
  // Admin-only: who did what, and system errors. Mirrors ActivityLogController; the gate is
  // ActivityLogService.requireAdmin, which re-reads hr.employee.is_admin per request — a client that fakes
  // `admin` on the session gains nothing.
  activityLog: {
    audit: (params) => apiRequest(withQuery(API_ROUTES.activityLog.audit, params)),
    events: (params) => apiRequest(withQuery(API_ROUTES.activityLog.events, params)),
  },
  // Admin-only test send of one weekly digest. Mirrors WeeklyDigestController; the gate is server-side.
  weeklyDigest: {
    test: (payload) => apiRequest(API_ROUTES.weeklyDigest.test, { method: 'POST', body: payload }),
  },
  employees: {
    list: (params) => apiRequest(withQuery(API_ROUTES.employees.list, params)),
    create: (payload) => apiRequest(API_ROUTES.employees.create, { method: 'POST', body: payload }),
    get: (id) => apiRequest(API_ROUTES.employees.detail(id)),
    update: (id, payload) => apiRequest(API_ROUTES.employees.detail(id), { method: 'PATCH', body: payload }),
    // HR resets to a temporary password shown once; never log or persist it, and require a password change at next
    // login.
    resetPassword: (id) => apiRequest(API_ROUTES.employees.resetPassword(id), { method: 'POST' }),
    // Quotation v2's approver signature (hr.employee_signature, V166). Multipart upload — same idiom as
    // pricingRequests.uploadAttachment below — png/jpeg <= 1 MB, gated self/ceo/admin.
    uploadSignature: async (id, file) => {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch(API_ROUTES.employees.signature(id), {
        method: 'PUT',
        credentials: 'include',
        // csrfHeaders('PUT') is required, not decorative -- CsrfCookieFilter 403s any unsafe /api/ method missing
        // X-XSRF-TOKEN; see the tax-allowance upload's own comment on the older attachment call sites that forgot this
        // and only 403'd in production.
        headers: { ...csrfHeaders('PUT') },
        body: formData,
      });
      // EmployeeSignatureController's PUT returns 204 with no body on success; mirrors apiRequest's
      // `if (response.status === 204) return null` (client.js). This call needs a raw fetch for the
      // multipart body, so it must not call res.json() on a 204 ("Unexpected end of JSON input").
      // Error responses never carry 204 (the global handler maps them to 4xx/5xx with a JSON body,
      // handled below).
      if (res.status === 204) return null;
      const contentType = res.headers.get('content-type') ?? '';
      const payload = contentType.includes('application/json') ? await res.json().catch(() => ({})) : null;
      if (!res.ok) {
        throw new Error(payload?.message || 'อัปโหลดไม่สำเร็จ');
      }
      return payload;
    },
    // Returns the URL to GET, not a fetch — same idiom as pricingRequests.attachmentUrl / attachments.fileUrl
    // below: an <img src> hits this directly (session cookie carries auth), there is no JSON envelope to unwrap.
    getSignature: (id) => API_ROUTES.employees.signature(id),
    // Probe-only existence check, used by SignatureCard.jsx to decide whether to render an image at all (#M1)
    // instead of finding out via the browser's onerror handler AFTER a broken-image box already flashed.
    hasSignature: async (id) => {
      const res = await apiFetch(API_ROUTES.employees.signature(id), { method: 'HEAD', credentials: 'include' });
      return res.ok;
    },
    deleteSignature: (id) => apiRequest(API_ROUTES.employees.signature(id), { method: 'DELETE' }),
  },
  profileRequests: {
    list: () => apiRequest(API_ROUTES.profileRequests.list),
    create: (payload) => apiRequest(API_ROUTES.profileRequests.create, { method: 'POST', body: payload }),
    update: (id, payload) => apiRequest(API_ROUTES.profileRequests.detail(id), { method: 'PATCH', body: payload }),
  },
  attendance: {
    daily: (params) => apiRequest(withQuery(API_ROUTES.attendance.daily, params)),
    // Backs the per-day drill-down; no longer rendered as its own table.
    list: (params) => apiRequest(withQuery(API_ROUTES.attendance.punches, params)),
    unmapped: (params) => apiRequest(withQuery(API_ROUTES.attendance.unmapped, params)),
    employees: () => apiRequest(API_ROUTES.attendance.employees),
    recalculate: (payload) =>
      apiRequest(API_ROUTES.attendance.recalculate, { method: 'POST', body: payload }),
    // CEO/HR stand-up / WFH roster: marks everyone in employee_ids present with no punches for work_date.
    // Resubmitting reconciles the roster — leaving someone off un-marks them.
    markPresent: (payload) =>
      apiRequest(API_ROUTES.attendance.markPresent, { method: 'POST', body: payload }),
    backfillCards: (payload) =>
      apiRequest(API_ROUTES.attendance.cardsBackfill, { method: 'POST', body: payload }),
    importDat: (payload) => apiRequest(API_ROUTES.attendance.importDat, { method: 'POST', body: payload }),
    devices: () => apiRequest(API_ROUTES.attendance.devices),
    // HR monthly attendance summary (xlsx). Plain fetch + res.blob(), same shape as payroll.exportFile above --
    // apiRequest's JSON handling is wrong for a binary download.
    monthlySummary: async (params) => {
      const res = await apiFetch(withQuery(API_ROUTES.attendance.monthlySummary, params), { credentials: 'include' });
      if (!res.ok) throw new Error('Download failed');
      return res.blob();
    },
  },
  // Mirrors HolidayController (attendance/schedule/) — hr.holiday admin CRUD, HR/CEO only.
  holidays: {
    list: (params) => apiRequest(withQuery(API_ROUTES.holidays.list, params)),
    create: (payload) => apiRequest(API_ROUTES.holidays.create, { method: 'POST', body: payload }),
    update: (date, payload) => apiRequest(API_ROUTES.holidays.detail(date), { method: 'PUT', body: payload }),
    remove: (date) => apiRequest(API_ROUTES.holidays.detail(date), { method: 'DELETE' }),
    fetch: () => apiRequest(API_ROUTES.holidays.fetch, { method: 'POST' }),
  },
  // Mirrors WorkScheduleController (attendance/schedule/) — read-only hr.work_schedule catalogue.
  workSchedules: {
    list: () => apiRequest(API_ROUTES.workSchedules.list),
  },
  // Mirrors WorkScheduleAssignmentController (attendance/schedule/) — hr.work_schedule_assignment admin CRUD,
  // HR/CEO only.
  workScheduleAssignments: {
    list: () => apiRequest(API_ROUTES.workScheduleAssignments.list),
    create: (payload) =>
      apiRequest(API_ROUTES.workScheduleAssignments.create, { method: 'POST', body: payload }),
    end: (assignmentId, payload) =>
      apiRequest(API_ROUTES.workScheduleAssignments.end(assignmentId), { method: 'POST', body: payload }),
  },
  overtime: {
    list: (params) => apiRequest(withQuery(API_ROUTES.overtime.list, params)),
    employees: () => apiRequest(API_ROUTES.overtime.employees),
    create: (payload) => apiRequest(API_ROUTES.overtime.create, { method: 'POST', body: payload }),
    approve: (id, payload = {}) => apiRequest(API_ROUTES.overtime.approve(id), { method: 'POST', body: payload }),
    reject: (id, payload = {}) => apiRequest(API_ROUTES.overtime.reject(id), { method: 'POST', body: payload }),
    cancel: (id, payload = {}) => apiRequest(API_ROUTES.overtime.cancel(id), { method: 'POST', body: payload }),
  },
  // Mirrors AttendanceCorrectionController (attendance/correction/) — an employee who missed a
  // clock-in/clock-out scan requests the correct time; CEO-only approval, NO manager stage (see
  // AttendanceCorrectionService class javadoc).
  attendanceCorrection: {
    list: (params) => apiRequest(withQuery(API_ROUTES.attendanceCorrection.list, params)),
    create: (payload) => apiRequest(API_ROUTES.attendanceCorrection.create, { method: 'POST', body: payload }),
    approve: (id, payload = {}) => apiRequest(API_ROUTES.attendanceCorrection.approve(id), { method: 'POST', body: payload }),
    reject: (id, payload = {}) => apiRequest(API_ROUTES.attendanceCorrection.reject(id), { method: 'POST', body: payload }),
    cancel: (id) => apiRequest(API_ROUTES.attendanceCorrection.cancel(id), { method: 'POST' }),
  },
  specialMoney: {
    list: (params) => apiRequest(withQuery(API_ROUTES.specialMoney.list, params)),
    employees: () => apiRequest(API_ROUTES.specialMoney.employees),
    usage: (params) => apiRequest(withQuery(API_ROUTES.specialMoney.usage, params)),
    types: () => apiRequest(API_ROUTES.specialMoney.types),
    create: (payload) => apiRequest(API_ROUTES.specialMoney.create, { method: 'POST', body: payload }),
    approve: (id, payload = {}) => apiRequest(API_ROUTES.specialMoney.approve(id), { method: 'POST', body: payload }),
    approvalPreview: (id) => apiRequest(API_ROUTES.specialMoney.approvalPreview(id)),
    reject: (id, payload = {}) => apiRequest(API_ROUTES.specialMoney.reject(id), { method: 'POST', body: payload }),
    cancel: (id, payload = {}) => apiRequest(API_ROUTES.specialMoney.cancel(id), { method: 'POST', body: payload }),
    attachments: (id) => apiRequest(API_ROUTES.specialMoney.attachments(id)),
    // Evidence upload. Multipart, so it bypasses apiRequest's JSON body handling the same way leave.create does
    // for its attachment.
    addAttachment: async (id, file) => {
      const formData = new FormData();
      formData.append('file', file);
      const response = await apiFetch(API_ROUTES.specialMoney.attachments(id), {
        method: 'POST',
        credentials: 'include',
        headers: csrfHeaders(),
        body: formData,
      });
      if (!response.ok) {
        const problem = await response.json().catch(() => ({}));
        throw new Error(problem.message || 'อัปโหลดเอกสารไม่สำเร็จ');
      }
      return response.json();
    },
    attachmentDownloadUrl: (attachmentId) => API_ROUTES.specialMoney.attachmentDownload(attachmentId),
  },
  leave: {
    list: (params) => apiRequest(withQuery(API_ROUTES.leave.list, params)),
    employees: () => apiRequest(API_ROUTES.leave.employees),
    types: () => apiRequest(API_ROUTES.leave.types),
    balances: (params) => apiRequest(withQuery(API_ROUTES.leave.balances, params)),
    // Manager team-quota summary; see routes.js's comment on the scope.
    teamBalances: (params) => apiRequest(withQuery(API_ROUTES.leave.teamBalances, params)),
    // Sub-day leave + paper-form contact block: autofill for the contact-during-leave block, reusing
    // the /balances access predicate.
    contactDefaults: (params) => apiRequest(withQuery(API_ROUTES.leave.contactDefaults, params)),
    create: async (payload) => {
      if (!Object.prototype.hasOwnProperty.call(payload, 'attachmentFile')) {
        return apiRequest(API_ROUTES.leave.create, { method: 'POST', body: payload });
      }
      const formData = new FormData();
      if (payload.employeeId) formData.append('employeeId', String(payload.employeeId));
      formData.append('leaveTypeCode', payload.leaveTypeCode);
      formData.append('startDate', payload.startDate);
      formData.append('endDate', payload.endDate);
      formData.append('reason', payload.reason);
      // Sub-day leave: only appended when the requester picked times (guard undefined/null so a whole-day submit
      // never sends empty startTime/endTime multipart fields).
      if (payload.startTime) formData.append('startTime', payload.startTime);
      if (payload.endTime) formData.append('endTime', payload.endTime);
      // Paper-form contact block: optional overrides of the autofilled default.
      if (payload.contactHouseNo) formData.append('contactHouseNo', payload.contactHouseNo);
      if (payload.contactSubdistrict) formData.append('contactSubdistrict', payload.contactSubdistrict);
      if (payload.contactDistrict) formData.append('contactDistrict', payload.contactDistrict);
      if (payload.contactProvince) formData.append('contactProvince', payload.contactProvince);
      if (payload.contactPhone) formData.append('contactPhone', payload.contactPhone);
      // §5.3.5 pool choice (V161): LeaveController's multipart endpoint resolves this the same way as every other
      // query param here -- Spring binds the string to LeaveQuotaPoolPreference via Enum.valueOf.
      if (payload.quotaPoolPreference) formData.append('quotaPoolPreference', payload.quotaPoolPreference);
      if (payload.purposeCode) formData.append('purposeCode', payload.purposeCode);
      // false is a real answer (not emergency); null/undefined means the type has no such question.
      if (typeof payload.requestedAsEmergency === 'boolean') formData.append('requestedAsEmergency', String(payload.requestedAsEmergency));
      if (payload.attachmentFile) formData.append('attachment', payload.attachmentFile);
      // Every submission from LeaveRequestPage.jsx's payload always sets `attachmentFile` (null when
      // no file was chosen), so `hasOwnProperty('attachmentFile')` above is ALWAYS true and every
      // leave submit takes this branch. This bare fetch() must attach the XSRF header like
      // `apiRequest()` does, or the real backend 403s "Invalid CSRF token" (mocks never enforce CSRF).
      const res = await apiFetch(API_ROUTES.leave.create, {
        method: 'POST',
        credentials: 'include',
        headers: csrfHeaders('POST'),
        body: formData,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'ส่งคำขอลาไม่สำเร็จ');
      }
      return res.json();
    },
    approve: (id, payload = {}) => apiRequest(API_ROUTES.leave.approve(id), { method: 'POST', body: payload }),
    reject: (id, payload = {}) => apiRequest(API_ROUTES.leave.reject(id), { method: 'POST', body: payload }),
    cancel: (id, payload = {}) => apiRequest(API_ROUTES.leave.cancel(id), { method: 'POST', body: payload }),
    // Leave-surface IA rebuild, Phase A0 (not yet landed) — see routes.js's own comment.
    reviewSummary: () => apiRequest(API_ROUTES.leave.reviewSummary),
    // Leave-request composer: `options.signal` lets a caller abort an in-flight dry-run when a
    // newer one supersedes it (the debounced step-2 QUICK preview); see LeaveRequestPage.jsx.
    preview: (payload, options = {}) =>
      apiRequest(API_ROUTES.leave.preview, { method: 'POST', body: payload, signal: options.signal }),
    // HEAD-probes (no body transfer) so LeavePolicyBar.jsx can prefer a real uploaded document over
    // its bundled fallback WITHOUT ever presenting an unverified answer as verified (see
    // LeavePolicyBar.jsx's header comment).
    //
    // `fetch` resolves if and only if an HTTP response actually came back, which separates "the
    // server answered" from "nothing answered". The DOCUMENT ITSELF is served in every case (a leave
    // policy is reference material, so withholding it is the worse failure); the rows below differ
    // only in the STRENGTH OF THE WARNING shown next to it:
    //
    //   2xx + content-type: application/pdf     -> 'available'      a current document exists; no warning
    //   404                                      -> 'absent'         the server ANSWERED "nothing stored" --
    //                                                                 that confirms the bundled copy IS
    //                                                                 current, so this is an answer, not a
    //                                                                 failure; no warning
    //   2xx, but NOT a PDF (a static host's SPA -> 'unverified'      learned nothing about whether a real
    //     catch-all serving index.html), OR                          API exists behind this path; mild
    //     fetch REJECTS (network/DNS/CORS --                         warning
    //     no HTTP response at all)
    //   any other status (500/401/403/502/…)    -> 'check-failed'    POSITIVE evidence a backend exists and
    //                                                                 refused to answer; strong warning + retry
    //
    // A 500 warns harder than a rejection: it proves a backend exists, could hold a newer
    // announcement, and is failing to say so. A transport rejection or a non-PDF 200 carries no such
    // evidence, so those share the milder 'unverified' label.
    //
    // This never throws for an HTTP reason: every row still has a document to fall back to (the
    // bundled copy), so it hands the caller a label to render, not an error to recover from.
    //
    // HEAD keeps the response's headers and drops the body (Spring's DispatcherServlet answers HEAD
    // on a @GetMapping this way, see LeaveController#policyDocument), which makes the content-type
    // check possible without transferring the PDF. The check exists because a static host's SPA
    // catch-all answers `200 text/html` for ANY unmatched path; a bare `res.ok` would read that as
    // "available" and show an HTML page as the announcement PDF.
    policyDocumentAvailable: async () => {
      let res;
      try {
        res = await apiFetch(API_ROUTES.leave.policyDocument, { method: 'HEAD', credentials: 'include' });
      } catch {
        return 'unverified';
      }
      if (res.status === 404) return 'absent';
      if (!res.ok) return 'check-failed';
      const contentType = res.headers.get('content-type') ?? '';
      return contentType.includes('application/pdf') ? 'available' : 'unverified';
    },
    downloadPolicyDocument: async () => {
      const res = await apiFetch(API_ROUTES.leave.policyDocument, { credentials: 'include' });
      if (!res.ok) throw new Error('Download failed');
      return res.blob();
    },
    // Uploads a new version of the §5 announcement PDF. SAME PATH as the GET above, different verb
    // (LeaveController maps both onto /policy-document).
    //
    // hr + ceo (`requireAnyRole(user, "hr", "ceo")`), unlike the GET, which every authenticated
    // employee may call: reading the rules that bind you is not the same question as replacing them.
    //
    // NEVER overwrites. Each call INSERTs a new row keyed on the `effectiveFrom` given here, so a
    // superseded announcement stays retrievable by id; only which row answers "current" changes.
    // "Current" is the latest effective_from that is <= today, so an upload dated in the FUTURE is
    // stored and returns 200, yet the GET keeps serving the previous version until that date.
    //
    // The server accepts only `application/pdf` and caps the body at 10 MB. Both checks read the
    // CLIENT-DECLARED content type (`MultipartFile#getContentType`), so neither is a guarantee about
    // the bytes (see LeavePolicyDocumentPage.jsx).
    //
    // Resolves `{ document }`, a LeavePolicyDocumentDto (documentId, fileName, mimeType, fileSize,
    // effectiveFrom, uploadedAt). Bare fetch() rather than apiRequest because the body is multipart;
    // csrfHeaders is still required, since CsrfCookieFilter rejects any unsafe /api/ method without a
    // matching X-XSRF-TOKEN (a hand-rolled fetch that forgets it 403s on the real backend while
    // passing under mocks, which never enforce CSRF).
    uploadPolicyDocument: async (file, effectiveFrom) => {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('effectiveFrom', effectiveFrom);
      const res = await apiFetch(API_ROUTES.leave.policyDocument, {
        method: 'POST',
        credentials: 'include',
        headers: csrfHeaders('POST'),
        body: formData,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'อัปโหลดเอกสารประกาศไม่สำเร็จ');
      }
      return res.json();
    },
    // Phase A4: certificate download for a review row (ReviewQueueTab.jsx) or the requester's own expanded row
    // (MyLeaveTab.jsx).
    downloadAttachment: async (attachmentId) => {
      const res = await apiFetch(API_ROUTES.leave.attachmentDownload(attachmentId), { credentials: 'include' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'ดาวน์โหลดเอกสารไม่สำเร็จ');
      }
      return res.blob();
    },
    // Leave-request composer, Phase C: caller's own holiday + resolved work-schedule context for { from, to } --
    // see routes.js's comment. `params` mirrors the shape of other range-taking reads on this namespace
    // (balances/list) rather than positional (from, to) args.
    calendarContext: (params) => apiRequest(withQuery(API_ROUTES.leave.calendarContext, params)),
    // Printable leave-records report (รายงานสรุปใบลางาน); see routes.js's comment on the scope.
    // `params` is { year, month } (month optional, whole-year when omitted); read as a blob (a PDF),
    // same fetch-not-apiRequest shape as downloadPayslip/downloadAttachment above. Mirrors
    // LeaveController#ownReportPdf / #teamReportPdf.
    downloadMyReport: async (params) => {
      const res = await apiFetch(withQuery(API_ROUTES.leave.reportMe, params), { credentials: 'include' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'ดาวน์โหลดรายงานใบลาไม่สำเร็จ');
      }
      return res.blob();
    },
    downloadTeamReport: async (params) => {
      const res = await apiFetch(withQuery(API_ROUTES.leave.reportTeam, params), { credentials: 'include' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'ดาวน์โหลดรายงานใบลาไม่สำเร็จ');
      }
      return res.blob();
    },
  },
  tickets: {
    list: (params) => apiRequest(withQuery(API_ROUTES.tickets.list, params)),
    create: (payload) => apiRequest(API_ROUTES.tickets.create, { method: 'POST', body: payload }),
    get: (id) => apiRequest(API_ROUTES.tickets.detail(id)),
    listPayments: (id) => apiRequest(API_ROUTES.tickets.payments(id)),
    // S9: the Express AI number on an ISSUED notice, { aiNumber, aiDate, attachmentId? }; an empty aiNumber clears it.
    // -> { depositNotice | remainingInvoice, otherJobs: [{ ticketId, displayCode }] } (the same number on other jobs: a warning, not a block).
    saveDepositNoticeAi: (id, body) => apiRequest(API_ROUTES.depositNotices.ai(id), { method: 'PUT', body }),
    saveRemainingInvoiceAi: (id, body) => apiRequest(API_ROUTES.storedRemainingInvoices.ai(id), { method: 'PUT', body }),
    // Spec 0037: the same on a payment with no notice -> { paymentReceipt, otherJobs }.
    saveReceiptAi: (receiptId, body) => apiRequest(API_ROUTES.tickets.receiptAi(receiptId), { method: 'PUT', body }),
    // S9: "ทำใน Express แล้ว" tick on a received payment -> the updated receipt.
    setReceiptExpressDone: (receiptId) => apiRequest(API_ROUTES.tickets.receiptExpressDone(receiptId), { method: 'POST' }),
    clearReceiptExpressDone: (receiptId) => apiRequest(API_ROUTES.tickets.receiptExpressDone(receiptId), { method: 'DELETE' }),
    // The four account-only money calls below go to the finance routes, not /api/tickets; the
    // method names are unchanged. Response shape is { deal } (the finance view), not { ticket }.
    recordPayment: (id, payload) => apiRequest(API_ROUTES.finance.action(id, 'payments'), { method: 'POST', body: payload }),
    setBilling: (id, payload) => apiRequest(API_ROUTES.tickets.billing(id), { method: 'POST', body: payload }),
    listDeliveries: (id) => apiRequest(API_ROUTES.tickets.deliveries(id)),
    path: (id) => apiRequest(API_ROUTES.tickets.path(id)),
    incoming: (id) => apiRequest(API_ROUTES.tickets.incoming(id)),
    reserveStock: (id, payload) => apiRequest(API_ROUTES.tickets.reserveStock(id), { method: 'POST', body: payload }),
    // "จัดซื้อสินค้า" dialog: where each deal line comes from (stock vs import). GET -> { legacy,
    // editable, decidedAt, quotationNumber, lines }; POST { lines:[{itemId, fromStock}] } -> { ticket }.
    getProcurementSource: (id) => apiRequest(API_ROUTES.tickets.procurementSource(id)),
    decideProcurementSource: (id, payload) => apiRequest(API_ROUTES.tickets.procurementSource(id), { method: 'POST', body: payload }),
    // V148 (per-item stock-commission weighting): the sales_manager/CEO-approved counterpart to reserveStock
    // above.
    updateItemWeightMultipliers: (id, payload) =>
      apiRequest(API_ROUTES.tickets.itemWeightMultipliers(id), { method: 'POST', body: payload }),
    recordDelivery: (id, payload) => apiRequest(API_ROUTES.tickets.deliveries(id), { method: 'POST', body: payload }),
    deliveryAllowance: (id) => apiRequest(API_ROUTES.tickets.deliveryAllowance(id)),
    // ไม่ได้รับของ (sales manager / CEO): the most that may be marked, the mark, and taking it off
    notDeliveredAllowed: (id, itemId) => apiRequest(`${API_ROUTES.tickets.notDelivered(id, itemId)}/allowed`),
    markNotDelivered: (id, itemId, payload) => apiRequest(API_ROUTES.tickets.notDelivered(id, itemId), { method: 'POST', body: payload }),
    clearNotDelivered: (id, itemId) => apiRequest(`${API_ROUTES.tickets.notDelivered(id, itemId)}/clear`, { method: 'POST' }),
    completeDelivery: (id, payload = {}) => apiRequest(API_ROUTES.tickets.completeDelivery(id), { method: 'POST', body: payload }),
    actions: (id) => apiRequest(API_ROUTES.tickets.action(id, 'actions')),
    // Ticket-native submit/pickup/propose-price/approve/reject/quotation/mark-quotation-* and the
    // per-item price override are retired: TicketController no longer routes them, and
    // pricing/quotation runs through the PricingRequest chain (api.pricingRequests.* below).
    // Quotation READ/download stays (downloadQuotationXlsx/Pdf) so the 3 legacy pre-redesign
    // quotations remain visible.
    // Three-party close: ฝ่ายบัญชี confirms, then the CEO verifies. There is no single-step close;
    // sales is not part of the sequence.
    confirmCloseReady: (id) => apiRequest(API_ROUTES.finance.action(id, 'close/confirm'), { method: 'POST' }),
    revokeCloseConfirmation: (id, body) =>
      apiRequest(API_ROUTES.tickets.action(id, 'close/revoke'), { method: 'POST', body }),
    verifyClose: (id) =>
      apiRequest(API_ROUTES.tickets.action(id, 'close/verify'), { method: 'POST' }),
    cancel: (id, body) => apiRequest(API_ROUTES.tickets.action(id, 'cancel'), { method: 'POST', body }),
    editItems: (id, payload) => apiRequest(API_ROUTES.tickets.editItems(id), { method: 'PATCH', body: payload }),
    comment: (id, payload) => apiRequest(API_ROUTES.tickets.action(id, 'comments'), { method: 'POST', body: payload }),
    createDocDraft: (id, payload) => apiRequest(API_ROUTES.tickets.createDocDraft(id), { method: 'POST', body: payload }),
    listDocs: (id) => apiRequest(API_ROUTES.tickets.listDocs(id)),
    // Prefill + preview for the remaining-invoice download dialog. Mirrors
    // DepositNoticeService#getRemainingInvoiceOptions. `quotationId` (optional): live-preview a specific qualifying
    // quotation when several exist — see RemainingInvoiceOptionsDto's own quotationOptions/defaultQuotationId Javadoc.
    // `deliveryRequestId` (optional): a sent round, whose quantities come back as each line's roundQty (spec 0029 rule 7).
    remainingInvoiceOptions: (id, quotationId, deliveryRequestId, draftId) =>
      apiRequest(API_ROUTES.depositNotices.remainingInvoiceOptions(id, quotationId, deliveryRequestId, draftId)),
    // There is no stateless remaining-invoice file download: RemainingInvoiceDialog downloads
    // through storedRemainingInvoices.file, an ISSUED/SUPERSEDED document's own frozen snapshot.
    confirmCustomer: (id) => apiRequest(API_ROUTES.tickets.action(id, 'confirm-customer'), { method: 'POST' }),
    confirmDepositPaid: (id) => apiRequest(API_ROUTES.finance.action(id, 'deposit-paid'), { method: 'POST' }),
    issueImportRequest: (id) => apiRequest(API_ROUTES.tickets.action(id, 'import-request'), { method: 'POST' }),
    markIrSent: (id) => apiRequest(API_ROUTES.tickets.action(id, 'ir-sent'), { method: 'POST' }),
    markShipping: (id) => apiRequest(API_ROUTES.tickets.action(id, 'shipping'), { method: 'POST' }),
    markGoodsReceived: (id) => apiRequest(API_ROUTES.tickets.action(id, 'goods-received'), { method: 'POST' }),
    confirmFinalPayment: (id, options = {}) => apiRequest(withQuery(API_ROUTES.finance.action(id, 'final-payment'), duplicateQuery(options)), { method: 'POST' }),
    // Deal pipeline (V50): manual stage change / lost / reopen on the deal itself.
    updateStage: (id, payload) => apiRequest(API_ROUTES.tickets.action(id, 'stage'), { method: 'POST', body: payload }),
    markLost: (id, payload) => apiRequest(API_ROUTES.tickets.action(id, 'lost'), { method: 'POST', body: payload }),
    reopen: (id, payload = {}) => apiRequest(API_ROUTES.tickets.action(id, 'reopen'), { method: 'POST', body: payload }),
    // Take a cancel back (drawing UC1): what would come back, then do it.
    cancelUndoPreview: (id) => apiRequest(API_ROUTES.tickets.action(id, 'cancel-undo')),
    undoCancel: (id, payload) => apiRequest(API_ROUTES.tickets.action(id, 'cancel-undo'), { method: 'POST', body: payload }),
    hold: (id, payload = {}) => apiRequest(API_ROUTES.tickets.action(id, 'hold'), { method: 'POST', body: payload }),
    dormant: (id, payload = {}) => apiRequest(API_ROUTES.tickets.action(id, 'dormant'), { method: 'POST', body: payload }),
    resume: (id, payload = {}) => apiRequest(API_ROUTES.tickets.action(id, 'resume'), { method: 'POST', body: payload }),
    setTenderRequirement: (id, payload) => apiRequest(API_ROUTES.tickets.action(id, 'tender-requirement'), { method: 'POST', body: payload }),
    setEntryChannel: (id, payload) => apiRequest(API_ROUTES.tickets.action(id, 'entry-channel'), { method: 'POST', body: payload }),
    getStageCorrection: (id) => apiRequest(API_ROUTES.tickets.action(id, 'stage-correction')),
    requestStageCorrection: (id, payload) => apiRequest(API_ROUTES.tickets.action(id, 'stage-correction'), { method: 'POST', body: payload }),
    decideStageCorrection: (id, payload) => apiRequest(API_ROUTES.tickets.action(id, 'stage-correction/decision'), { method: 'POST', body: payload }),
    revertStageCorrection: (id, payload) => apiRequest(API_ROUTES.tickets.action(id, 'stage-correction/revert'), { method: 'POST', body: payload }),
    getDepositWaiver: (id) => apiRequest(API_ROUTES.tickets.action(id, 'deposit-waiver')),
    requestDepositWaiver: (id, payload) => apiRequest(API_ROUTES.tickets.action(id, 'deposit-waiver'), { method: 'POST', body: payload }),
    decideDepositWaiver: (id, payload) => apiRequest(API_ROUTES.tickets.action(id, 'deposit-waiver/decision'), { method: 'POST', body: payload }),
    // Order before the deposit, by CEO approval (docs/specs/0034).
    getIrBeforeDeposit: (id) => apiRequest(API_ROUTES.tickets.action(id, 'ir-before-deposit')),
    requestIrBeforeDeposit: (id, payload) => apiRequest(API_ROUTES.tickets.action(id, 'ir-before-deposit'), { method: 'POST', body: payload }),
    decideIrBeforeDeposit: (id, payload) => apiRequest(API_ROUTES.tickets.action(id, 'ir-before-deposit/decision'), { method: 'POST', body: payload }),
    cancelIrBeforeDeposit: (id, payload) => apiRequest(API_ROUTES.tickets.action(id, 'ir-before-deposit/cancel'), { method: 'POST', body: payload }),
    receiveGoodsWithoutOrder: (id, payload) => apiRequest(API_ROUTES.tickets.action(id, 'goods-without-order'), { method: 'POST', body: payload }),
    setDepositPolicy: (id, payload) => apiRequest(API_ROUTES.tickets.action(id, 'deposit-policy'), { method: 'POST', body: payload }),
    downloadQuotationXlsx: async (id, quotationId) => {
      const res = await apiFetch(API_ROUTES.tickets.quotationFile(id, quotationId, 'xlsx'), { credentials: 'include' });
      if (!res.ok) throw new Error('Download failed');
      return res.blob();
    },
    downloadQuotationPdf: async (id, quotationId) => {
      const res = await apiFetch(API_ROUTES.tickets.quotationFile(id, quotationId, 'pdf'), { credentials: 'include' });
      if (!res.ok) throw new Error('Download failed');
      return res.blob();
    },
    // Deal tracking + activity. Mirrors TicketController's addActivity/activities/updateTracking.
    addActivity: (id, payload) => apiRequest(API_ROUTES.tickets.activities(id), { method: 'POST', body: payload }),
    listActivities: (id) => apiRequest(API_ROUTES.tickets.activities(id)),
    updateTracking: (id, payload) => apiRequest(API_ROUTES.tickets.tracking(id), { method: 'PUT', body: payload }),
    changeCustomer: (id, payload) => apiRequest(API_ROUTES.tickets.customer(id), { method: 'PUT', body: payload }),
    // Deal parties (docs/decisions/deal-party-model.md). Mirrors the dealparty controller:
    //   GET    parties            -> { parties: Party[] } (same view access as the ticket)
    //   POST   addParty           { customerId, role, contactId? } -> { party }; 409 when that
    //                             customer already holds that role on the deal
    //   PATCH  updateParty        { status?: NEGOTIATING|QUOTED|WITHDRAWN, contactId?, headline?: true } -> { party }
    //   DELETE removeParty        -> 204; only an ACTIVE party with no quotation, else 409
    //   POST   recordBidOutcome   { awardedPartyIds, primaryPartyId?, othersOutcome, notAwardedReason? }
    //                             -> { result: { primaryTicketId, childTicketIds, ticket } }
    //   GET    openForProject     -> { deals } — the actor's own ACTIVE pre-outcome deals on that project
    parties: (ticketId) => apiRequest(API_ROUTES.tickets.parties(ticketId)),
    addParty: (ticketId, payload) => apiRequest(API_ROUTES.tickets.parties(ticketId), { method: 'POST', body: payload }),
    updateParty: (ticketId, partyId, payload) =>
      apiRequest(API_ROUTES.tickets.party(ticketId, partyId), { method: 'PATCH', body: payload }),
    removeParty: (ticketId, partyId) => apiRequest(API_ROUTES.tickets.party(ticketId, partyId), { method: 'DELETE' }),
    recordBidOutcome: (ticketId, payload) =>
      apiRequest(API_ROUTES.tickets.bidOutcome(ticketId), { method: 'POST', body: payload }),
    //   POST   undoBidOutcome     { reason?, outcomeId? } → { ticket }
    undoBidOutcome: (ticketId, payload = {}) =>
      apiRequest(API_ROUTES.tickets.undoBidOutcome(ticketId), { method: 'POST', body: payload }),
    //   POST   undoSplitWinner    { reason? } on the split CHILD deal → { ticket } (the main deal)
    undoSplitWinner: (childId, payload = {}) =>
      apiRequest(API_ROUTES.tickets.undoSplitWinner(childId), { method: 'POST', body: payload }),
    orders: (ticketId) => apiRequest(API_ROUTES.tickets.orders(ticketId)),
    createAddOnOrder: (ticketId) => apiRequest(API_ROUTES.tickets.addOnOrders(ticketId), { method: 'POST' }),
    openForProject: (projectName) => apiRequest(API_ROUTES.tickets.openForProject(projectName)),
  },
  depositNotices: {
    // All deals' notices as `{ depositNotices: [...] }`; `status` is DRAFT or ISSUED, absent = every one this viewer sees.
    listAll: ({ status } = {}) => apiRequest(withQuery(API_ROUTES.depositNotices.list, { status })),
    counts: () => apiRequest(API_ROUTES.depositNotices.counts),
    noteTemplates: () => apiRequest(API_ROUTES.depositNotices.noteTemplates),
    preparerOptions: (ticketId) => apiRequest(API_ROUTES.depositNotices.preparerOptions(ticketId)),
    get: (id) => apiRequest(API_ROUTES.depositNotices.get(id)),
    update: (id, payload) => apiRequest(API_ROUTES.depositNotices.update(id), { method: 'PUT', body: payload }),
    preview: (id) => apiRequest(API_ROUTES.depositNotices.preview(id), { method: 'POST' }),
    // payload.expectedUpdatedAt (optional): the draft's updatedAt as the caller last read it; 409 if it moved on.
    issue: (id, payload) => apiRequest(API_ROUTES.depositNotices.issue(id), { method: 'POST', body: payload }),
    // ISSUED -> CANCELLED (#77): owner / sales_manager / ceo, only while no money is recorded; `reason` 5-500 chars.
    cancel: (id, reason) => apiRequest(API_ROUTES.depositNotices.cancel(id), { method: 'POST', body: { reason } }),
    downloadXlsx: async (id) => {
      const res = await apiFetch(API_ROUTES.depositNotices.file(id, 'xlsx'), { credentials: 'include' });
      if (!res.ok) throw new Error('Download failed');
      return res.blob();
    },
    bundleSelection: (id) => apiRequest(API_ROUTES.depositNotices.bundleSelection(id)),
    // The sheet saves its choice (which attachments, and the quotation) here, then downloads the PDF with it.
    saveBundleSelection: (id, selection) =>
      apiRequest(API_ROUTES.depositNotices.bundleSelection(id), { method: 'PUT', body: selection }),
    downloadPdf: async (id) => {
      const res = await apiFetch(API_ROUTES.depositNotices.file(id, 'pdf'), { credentials: 'include' });
      if (!res.ok) {
        // e.g. 413 "chosen files too large": the server's own Thai message reaches the sheet
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'Download failed');
      }
      return withBundleSkipped(res);
    },
    listByTicket: (ticketId) => apiRequest(API_ROUTES.tickets.listDocs(ticketId)),
    // `quotationId` (optional): the delivery request's chosen quotation the notice is drafted from.
    createDraft: (ticketId, payload, { quotationId } = {}) => apiRequest(
      `${API_ROUTES.tickets.createDocDraft(ticketId)}${quotationId != null ? `?quotationId=${encodeURIComponent(quotationId)}` : ''}`,
      { method: 'POST', body: payload },
    ),
  },
  // Mirrors RemainingInvoiceController: the STORED ใบแจ้งหนี้ส่วนที่เหลือ aggregate. DRAFT -> ISSUED
  // -> SUPERSEDED. `createDraft`'s `quotationId` is optional (RemainingInvoiceDraftRequest); omit
  // to snapshot the newest qualifying quotation, the same default the stateless preview
  // (`tickets.remainingInvoiceOptions`) uses. Authorisation is enforced entirely in
  // RemainingInvoiceService; these methods carry no gate of their own.
  // Mirrors DocumentChainController: `{ documentChain }` — where the deal stands in ใบเสนอราคา → ยืนยันคำสั่งซื้อ →
  // ใบแจ้งยอดเงินรับมัดจำ → ใบแจ้งหนี้ส่วนที่เหลือ, computed by the server (DocumentChainService) so the quotation
  // page's chain card and the deal page's เงิน tab read one source. Read scope = the deposit-notice read gate.
  documentChain: {
    get: (ticketId) => apiRequest(API_ROUTES.documentChain.forTicket(ticketId)),
  },
  storedRemainingInvoices: {
    listAll: ({ status } = {}) => apiRequest(withQuery(API_ROUTES.storedRemainingInvoices.list, { status })),
    counts: () => apiRequest(API_ROUTES.storedRemainingInvoices.counts),
    listForTicket: (ticketId) => apiRequest(API_ROUTES.storedRemainingInvoices.forTicket(ticketId)),
    createDraft: (ticketId, payload) =>
      apiRequest(API_ROUTES.storedRemainingInvoices.forTicket(ticketId), { method: 'POST', body: payload }),
    get: (id) => apiRequest(API_ROUTES.storedRemainingInvoices.get(id)),
    update: (id, payload) => apiRequest(API_ROUTES.storedRemainingInvoices.get(id), { method: 'PUT', body: payload }),
    issue: (id) => apiRequest(API_ROUTES.storedRemainingInvoices.issue(id), { method: 'POST' }),
    revise: (id) => apiRequest(API_ROUTES.storedRemainingInvoices.revise(id), { method: 'POST' }),
    deleteDraft: (id) => apiRequest(API_ROUTES.storedRemainingInvoices.get(id), { method: 'DELETE' }),
    // Binary, so it goes through fetch directly — same shape as storedImportRequests.download above.
    bundleSelection: (id) => apiRequest(API_ROUTES.storedRemainingInvoices.bundleSelection(id)),
    saveBundleSelection: (id, selection) =>
      apiRequest(API_ROUTES.storedRemainingInvoices.bundleSelection(id), { method: 'PUT', body: selection }),
    download: async (id) => {
      const res = await apiFetch(API_ROUTES.storedRemainingInvoices.file(id), { credentials: 'include' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'ดาวน์โหลดใบแจ้งหนี้ส่วนที่เหลือไม่สำเร็จ');
      }
      return withBundleSkipped(res);
    },
  },
  // Mirrors BillingNoteController: the STORED ใบวางบิล aggregate. Customer-scoped, DRAFT -> ISSUED
  // -> {SUPERSEDED | CANCELLED | SETTLED}. `createDraft`'s `payload` is a BillingNoteDraftRequest-
  // shaped body (type required on create; lines, when supplied, whole-value replace).
  // Authorisation is enforced entirely in BillingNoteService; these methods carry no gate of their own.
  billingNotes: {
    candidates: (customerId) => apiRequest(API_ROUTES.billingNotes.candidates(customerId)),
    listForCustomer: (customerId) => apiRequest(API_ROUTES.billingNotes.forCustomer(customerId)),
    createDraft: (customerId, payload) =>
      apiRequest(API_ROUTES.billingNotes.forCustomer(customerId), { method: 'POST', body: payload }),
    get: (id) => apiRequest(API_ROUTES.billingNotes.get(id)),
    update: (id, payload) => apiRequest(API_ROUTES.billingNotes.get(id), { method: 'PUT', body: payload }),
    issue: (id) => apiRequest(API_ROUTES.billingNotes.issue(id), { method: 'POST' }),
    revise: (id) => apiRequest(API_ROUTES.billingNotes.revise(id), { method: 'POST' }),
    cancel: (id, reason) => apiRequest(API_ROUTES.billingNotes.cancel(id), { method: 'POST', body: { reason } }),
    markReceived: (id, payload) => apiRequest(API_ROUTES.billingNotes.markReceived(id), { method: 'POST', body: payload }),
    markSettled: (id) => apiRequest(API_ROUTES.billingNotes.markSettled(id), { method: 'POST' }),
    remove: (id) => apiRequest(API_ROUTES.billingNotes.get(id), { method: 'DELETE' }),
    // Binary, so it goes through fetch directly — same shape as storedRemainingInvoices.download above.
    download: async (id) => {
      const res = await apiFetch(API_ROUTES.billingNotes.file(id), { credentials: 'include' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'ดาวน์โหลดใบวางบิลไม่สำเร็จ');
      }
      return res.blob();
    },
  },
  // Mirrors ImportRequestController's SINGULAR (preview) routes. Import/CEO only, enforced in
  // ImportRequestService — these methods carry no gate of their own and must not be read as one.
  importRequests: {
    brands: (ticketId) => apiRequest(API_ROUTES.importRequests.brands(ticketId)),
    pages: (ticketId, brand, requiredBy) =>
      apiRequest(API_ROUTES.importRequests.pages(ticketId, brand, requiredBy)),
    // Binary, so it goes through fetch directly rather than apiRequest — same shape as
    // tickets.downloadRemainingInvoice above, which is the other PDF this app hands over.
    download: async (ticketId, brand, ref, requiredBy) => {
      const res = await apiFetch(API_ROUTES.importRequests.file(ticketId, brand, ref, requiredBy),
        { credentials: 'include' });
      if (!res.ok) throw new Error('Download failed');
      return res.blob();
    },
  },
  // Mirrors ImportDealController — the import-only per-deal view. Resolves `{ deal }`; `deal.importRequests` is
  // the same shape storedImportRequests.listForTicket returns, and `deal.items` never carries a price.
  importDeals: {
    get: (ticketId) => apiRequest(API_ROUTES.importDeals.get(ticketId)),
  },
  // Mirrors ImportRequestController's PLURAL routes: the STORED ใบขอซื้อ aggregate. One row per
  // (deal, factory), draft -> issue -> revise, with per-factory progress (S12-S17), lead time /
  // expected arrival, and an order-email draft. Authorisation is enforced entirely in
  // ImportRequestService (see its Javadoc for the matrix: owning sales rep + CEO write the
  // body/issue/revise/delete; import + CEO advance steps and post-issue lead time;
  // import/CEO/sales_manager read unrestricted, sales scoped to their own deals; the footer +
  // vessel ETA are CEO-only). These methods carry no gate of their own.
  storedImportRequests: {
    createDrafts: (ticketId, payload) =>
      apiRequest(API_ROUTES.storedImportRequests.forTicket(ticketId), { method: 'POST', body: payload }),
    listForTicket: (ticketId) => apiRequest(API_ROUTES.storedImportRequests.forTicket(ticketId)),
    // `{ hasUncoveredFactories, uncoveredFactoryNames, splitPreview }` — read-only; kept off the list so the import
    // pages do not pay for it. `itemFactories` (optional) are the unsaved picks the split preview should apply.
    coverage: (ticketId, itemFactories) =>
      apiRequest(API_ROUTES.storedImportRequests.coverage(ticketId, itemFactories)),
    get: (id) => apiRequest(API_ROUTES.storedImportRequests.get(id)),
    // PATCH: an absent field is left alone, never blanked — see ImportRequestRequests.
    // UpdateImportRequestRequest's own Javadoc.
    update: (id, payload) => apiRequest(API_ROUTES.storedImportRequests.get(id), { method: 'PATCH', body: payload }),
    issue: (id, payload) => apiRequest(API_ROUTES.storedImportRequests.issue(id), { method: 'POST', body: payload }),
    revise: (id) => apiRequest(API_ROUTES.storedImportRequests.revise(id), { method: 'POST' }),
    deleteDraft: (id) => apiRequest(API_ROUTES.storedImportRequests.get(id), { method: 'DELETE' }),
    // import / CEO: an IR line that points at no deal line gets its deal line (the stuck-deal exit)
    linkLine: (lineId, ticketItemId) => apiRequest(API_ROUTES.storedImportRequests.linkLine(lineId), { method: 'POST', body: { ticketItemId } }),
    // V293 (IrLineCodeService): correct the product code of one IR line in place -> { emailUpdated } (false = the unsent
    // order email was edited by hand and still has the old code).
    correctCode: (lineId, code) => apiRequest(API_ROUTES.storedImportRequests.lineCode(lineId), { method: 'POST', body: { code } }),
    // Before the IR: type codes for deal lines (`codes` = [{ ticketItemId, code }]), or ask import for them. Both -> { lineCodes }.
    saveLineCodes: (ticketId, codes) => apiRequest(API_ROUTES.storedImportRequests.dealLineCodes(ticketId), { method: 'POST', body: { codes } }),
    askLineCodes: (ticketId, ticketItemIds) => apiRequest(API_ROUTES.storedImportRequests.askLineCodes(ticketId), { method: 'POST', body: { ticketItemIds } }),
    advanceStep: (id, payload) =>
      apiRequest(API_ROUTES.storedImportRequests.advanceStep(id), { method: 'POST', body: payload }),
    // V216 (slice 5): undo the caller's OWN latest advance within 30 s. `payload` is { expectedStep } — the step that
    // advance set; the server 409s once the row has moved on, 403s anyone but that advance's actor.
    undoStep: (id, payload) =>
      apiRequest(API_ROUTES.storedImportRequests.undoStep(id), { method: 'POST', body: payload }),
    setLeadTime: (id, payload) =>
      apiRequest(API_ROUTES.storedImportRequests.leadTime(id), { method: 'POST', body: payload }),
    updateEmailDraft: (id, payload) =>
      apiRequest(API_ROUTES.storedImportRequests.emailDraft(id), { method: 'PATCH', body: payload }),
    markEmailSent: (id) => apiRequest(API_ROUTES.storedImportRequests.markEmailSent(id), { method: 'POST' }),
    // Binary, so it goes through fetch directly — same shape as importRequests.download above. `copy`: 'factory' |
    // undefined (internal, the default).
    download: async (id, copy) => {
      const res = await apiFetch(API_ROUTES.storedImportRequests.file(id, copy), { credentials: 'include' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'ดาวน์โหลดใบขอซื้อไม่สำเร็จ');
      }
      return res.blob();
    },
    // "กำหนดวันที่ต้องการของ" on the DEAL: sales-owned (owner or CEO), snapshotted onto each new
    // draft. Distinct from the per-form `requiredByNote` body field on `update` above, which moves
    // only while that ONE form is still DRAFT.
    setRequiredByNote: (ticketId, payload) =>
      apiRequest(API_ROUTES.storedImportRequests.requiredByNote(ticketId), { method: 'PUT', body: payload }),
  },
  // Mirrors NoProjectOrderController: POST creates an ISSUED order with no project (every field required); GET my-incoming
  // is the caller's one page of incoming goods (lots + unplanned quantity), no price and no factory document.
  noProjectOrders: {
    create: (payload) => apiRequest(API_ROUTES.noProjectOrders.create, { method: 'POST', body: payload }),
    // The requester, import or the CEO takes back an order that is on no round yet (409 once a lot rides on one).
    withdraw: (id) => apiRequest(API_ROUTES.noProjectOrders.withdraw(id), { method: 'POST' }),
  },
  myIncoming: {
    get: () => apiRequest(API_ROUTES.myIncoming.get),
  },
  // Mirrors ImportTreasuryController (spec 0016): import writes, ceo and account read, every other role gets 403.
  importTreasury: {
    summary: () => apiRequest(API_ROUTES.importTreasury.summary),
    fxRates: (days = 30) => apiRequest(`${API_ROUTES.importTreasury.fxRates}?days=${days}`),
    saveFxRate: (body) => apiRequest(API_ROUTES.importTreasury.fxRates, { method: 'POST', body }),
    readFxRatesNow: () => apiRequest(API_ROUTES.importTreasury.fxRatesReadNow, { method: 'POST' }),
    factories: () => apiRequest(API_ROUTES.importTreasury.factories),
    factoryFiles: (factoryId) => apiRequest(API_ROUTES.importTreasury.factoryFiles(factoryId)),
    // kind: PRICE_LIST | CONDITIONS; note and validFrom (ISO date) optional.
    uploadFactoryFile: async (factoryId, { kind, file, note, validFrom }) => {
      const formData = new FormData();
      formData.append('kind', kind);
      formData.append('file', file);
      if (note) formData.append('note', note);
      if (validFrom) formData.append('validFrom', validFrom);
      const res = await apiFetch(API_ROUTES.importTreasury.factoryFiles(factoryId), {
        method: 'POST', credentials: 'include', headers: csrfHeaders('POST'), body: formData,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'อัปโหลดไฟล์ไม่สำเร็จ');
      }
      return res.json();
    },
    removeFactoryFile: (fileId) => apiRequest(API_ROUTES.importTreasury.factoryFile(fileId), { method: 'DELETE' }),
    setCreditDays: (factoryId, creditDays) => apiRequest(API_ROUTES.importTreasury.factoryCreditDays(factoryId), { method: 'PUT', body: { creditDays } }),
    // status: OPEN | PAID | ALL
    supplierInvoices: (status = 'OPEN') => apiRequest(`${API_ROUTES.importTreasury.supplierInvoices}?status=${status}`),
    // fields: factoryId, invoiceNo, invoiceDate, amount, currency, dueDate?, note?, shipmentRoundId?, file?
    createSupplierInvoice: async (fields) => {
      const formData = new FormData();
      Object.entries(fields).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') formData.append(k, v); });
      const res = await apiFetch(API_ROUTES.importTreasury.supplierInvoices, {
        method: 'POST', credentials: 'include', headers: csrfHeaders('POST'), body: formData,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'บันทึกใบแจ้งหนี้ไม่สำเร็จ');
      }
      return res.json();
    },
    updateSupplierInvoice: (id, body) => apiRequest(API_ROUTES.importTreasury.supplierInvoice(id), { method: 'PATCH', body }),
    markSupplierInvoicePaid: (id, paidOn) => apiRequest(API_ROUTES.importTreasury.supplierInvoicePaid(id), { method: 'POST', body: { paidOn } }),
    undoSupplierInvoicePaid: (id) => apiRequest(API_ROUTES.importTreasury.supplierInvoicePaid(id), { method: 'DELETE' }),
    cancelSupplierInvoice: (id, reason) => apiRequest(API_ROUTES.importTreasury.supplierInvoiceCancel(id), { method: 'POST', body: { reason } }),
    downloadSupplierInvoiceFile: async (id) => {
      const res = await apiFetch(API_ROUTES.importTreasury.supplierInvoiceFile(id), { credentials: 'include' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'ดาวน์โหลดไฟล์ไม่สำเร็จ');
      }
      return res.blob();
    },
    downloadFactoryFile: async (fileId) => {
      const res = await apiFetch(API_ROUTES.importTreasury.factoryFileDownload(fileId), { credentials: 'include' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'ดาวน์โหลดไฟล์ไม่สำเร็จ');
      }
      return res.blob();
    },
  },
  // Mirrors ShipmentRoundController (V239 rounds): reads import/CEO/sales_manager/read-all holders; writes and the round's
  // documents (proforma, invoice, ...) import and CEO only. `advance` payload: { targetStep, eventDate, expectedStep, note, facts,
  // documents: [{ kind, docNo }] }; `updateFacts` payload: { facts, stepDates }.
  shipmentRounds: {
    list: () => apiRequest(API_ROUTES.shipmentRounds.list()),
    get: (id) => apiRequest(API_ROUTES.shipmentRounds.get(id)),
    // Planning (N04) and lots: `createRound` { factoryId, label, transportMode, lots: [{ importRequestId, itemId, qty }] };
    // `removeLot` / `moveLot` answer { round: null } when the emptied round was deleted.
    createRound: (payload) => apiRequest(API_ROUTES.shipmentRounds.list(), { method: 'POST', body: payload }),
    addLots: (id, payload) => apiRequest(API_ROUTES.shipmentRounds.lots(id), { method: 'POST', body: payload }),
    changeLot: (id, lotId, payload) => apiRequest(API_ROUTES.shipmentRounds.lot(id, lotId), { method: 'PUT', body: payload }),
    removeLot: (id, lotId) => apiRequest(API_ROUTES.shipmentRounds.lot(id, lotId), { method: 'DELETE' }),
    moveLot: (id, lotId, payload) => apiRequest(API_ROUTES.shipmentRounds.moveLot(id, lotId), { method: 'POST', body: payload }),
    // a lot recorded as exactly 0 received goes back to รอจัดรอบ (answers { round: null } when the round is left empty)
    returnLotToWaiting: (id, lotId) => apiRequest(API_ROUTES.shipmentRounds.returnLotToWaiting(id, lotId), { method: 'POST' }),
    addExtraLine: (id, payload) => apiRequest(API_ROUTES.shipmentRounds.extraLines(id), { method: 'POST', body: payload }),
    removeExtraLine: (id, lineId) => apiRequest(API_ROUTES.shipmentRounds.extraLine(id, lineId), { method: 'DELETE' }),
    updateFacts: (id, payload) => apiRequest(API_ROUTES.shipmentRounds.facts(id), { method: 'PUT', body: payload }),
    advance: (id, payload) => apiRequest(API_ROUTES.shipmentRounds.advance(id), { method: 'POST', body: payload }),
    undo: (id, payload) => apiRequest(API_ROUTES.shipmentRounds.undo(id), { method: 'POST', body: payload }),
    // Documents: many per round and kind; a number or a file (or both). Multipart because the file is optional.
    addDocument: async (id, { kind, docNo, docDate, note, file }) => {
      const formData = new FormData();
      formData.append('kind', kind);
      if (docNo) formData.append('docNo', docNo);
      if (docDate) formData.append('docDate', docDate);
      if (note) formData.append('note', note);
      if (file) formData.append('file', file);
      const res = await apiFetch(API_ROUTES.shipmentRounds.documents(id), {
        method: 'POST', credentials: 'include', headers: csrfHeaders('POST'), body: formData,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'เพิ่มเอกสารไม่สำเร็จ');
      }
      return res.json();
    },
    updateDocument: (id, docId, payload) =>
      apiRequest(API_ROUTES.shipmentRounds.document(id, docId), { method: 'PUT', body: payload }),
    deleteDocument: (id, docId) => apiRequest(API_ROUTES.shipmentRounds.document(id, docId), { method: 'DELETE' }),
    attachFile: async (id, docId, file) => {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch(API_ROUTES.shipmentRounds.documentFile(id, docId), {
        method: 'POST', credentials: 'include', headers: csrfHeaders('POST'), body: formData,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'แนบไฟล์ไม่สำเร็จ');
      }
      return res.json();
    },
    removeFile: (id, docId) => apiRequest(API_ROUTES.shipmentRounds.documentFile(id, docId), { method: 'DELETE' }),
    downloadFile: async (id, docId) => {
      const res = await apiFetch(API_ROUTES.shipmentRounds.documentFile(id, docId), { credentials: 'include' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'ดาวน์โหลดไฟล์ไม่สำเร็จ');
      }
      return res.blob();
    },
  },
  catalog: {
    search: (q) => apiRequest(API_ROUTES.catalog.search(q ?? '')),
    // Product codes only, never a price (the IR code field).
    codes: (q) => apiRequest(API_ROUTES.catalog.codes(q ?? '')),
    prices: (q, factoryId, limit) => apiRequest(API_ROUTES.catalog.prices(q, factoryId, limit)),
    addProduct: (input) => apiRequest(API_ROUTES.catalog.pricesBase, { method: 'POST', body: input }),
    updateProduct: (priceId, input) => apiRequest(API_ROUTES.catalog.price(priceId), { method: 'PUT', body: input }),
    deleteProduct: (priceId) => apiRequest(API_ROUTES.catalog.price(priceId), { method: 'DELETE' }),
  },
  // Mirrors DesignerController. READ-ONLY ผู้ออกแบบ (designer) directory for the quotation-editor
  // picker ("อ่านอย่างเดียว อัปเดตจาก Excel"): no update/delete method here and there must never be
  // one. search() excludes the 13 rows seeded active=false (ยกเลิก); getByCode() resolves ANY code,
  // active or not, so the editor can still show who is selected on an old quotation. The NAME this
  // returns is confidential and exists only for the picker's display; never let it reach a DTO or
  // field that flows into a rendered quotation (see DesignerDto's Javadoc on the backend).
  designers: {
    search: (q) => apiRequest(API_ROUTES.designers.search(q ?? '')),
    getByCode: (code) => apiRequest(API_ROUTES.designers.byCode(code)),
    // Mirrors customers.create's shape (a single payload arg, POST). Gated server-side by
    // DealEntryAccess.requireCanEnterDeal, same as customers.create.
    create: (payload) => apiRequest(API_ROUTES.designers.create, { method: 'POST', body: payload }),
  },
  // Mirrors DealStageMetaController (ticket/). The deal pipeline's shape — stages with their display number,
  // S-sheet code, phase, write gate and auto-advance flag, plus the phase list and the lost/cancel reason CODE
  // sets. Labels stay client-side; see utils/format.js + stageMeta.js.
  meta: {
    dealStages: () => apiRequest(API_ROUTES.meta.dealStages),
    // Mirrors UnitBasisMetaController (pricingrequest/) — UnitBasis's four codes with their Thai display units.
    unitBases: () => apiRequest(API_ROUTES.meta.unitBases),
  },
  // Mirrors SalesAnalyticsController (salesanalytics/). snapshot: {snapshot: {payload, asOf, uploadedAt} | null}.
  // Read-only here: the weekly refresh job PUTs the document from the CEO's signed-in page, not this client.
  salesAnalytics: {
    snapshot: () => apiRequest(API_ROUTES.salesAnalytics.snapshot),
    // metrics: {weekStart, computedAt, metrics: [{key, dimension, label, value, previous}], checks: [{key, passed, detail}]}.
    metrics: () => apiRequest(API_ROUTES.salesAnalytics.metrics),
    // erp: SalesErpRepository.ErpInsightDto, computed live from the sales tables on every call (spec 0020).
    erp: () => apiRequest(API_ROUTES.salesAnalytics.erp),
  },
  // Mirrors PeopleInsightsController (peopleinsights/). get({ year?, scope? }): scope 'all' or a team id the caller may pick.
  peopleInsights: {
    get: (params) => apiRequest(withQuery(API_ROUTES.peopleInsights.get, params)),
  },
  // Mirrors SalesBoardController (salesboard/). myWork: the caller's own ACTIVE deals (followUp + board), sales /
  // sales_manager / ceo. teamOverview: per-rep rows + the team's quiet deals, sales_manager / ceo only.
  // teamBoard: { board, quietDays } — every rep's open deals in myWork.board's row shape (owner on each row), for the
  // งานทั้งหมด board; sales_manager / ceo only (SalesBoardService.teamBoard).
  salesBoard: {
    myWork: ({ quarter } = {}) => apiRequest(withQuery(API_ROUTES.salesBoard.myWork, { quarter })),
    teamOverview: ({ quarter } = {}) => apiRequest(withQuery(API_ROUTES.salesBoard.teamOverview, { quarter })),
    teamBoard: ({ quarter } = {}) => apiRequest(withQuery(API_ROUTES.salesBoard.teamBoard, { quarter })),
    // The weekly report (WeeklyReportService): `week` = any date of the week, `ownerId` = one rep's report (sales_manager / ceo; a sales rep always gets their own).
    weeklyReport: ({ week, ownerId } = {}) => apiRequest(withQuery(API_ROUTES.salesBoard.weeklyReport, { week, ownerId })),
    // Mirrors PipelineImportController: multipart `file` (.xlsx / UTF-8 .csv). dryRun=true previews and writes
    // nothing; dryRun=false commits the whole file in one transaction. sales_manager / ceo only (the service's gate).
    pipelineImport: async (file, dryRun) => {
      const formData = new FormData();
      formData.append('file', file);
      const response = await apiFetch(withQuery(API_ROUTES.salesBoard.pipelineImports, { dryRun: dryRun !== false }), {
        method: 'POST', credentials: 'include', headers: csrfHeaders('POST'), body: formData,
      });
      if (!response.ok) {
        const problem = await response.json().catch(() => ({}));
        throw new Error(problem.message || 'นำเข้าไม่สำเร็จ');
      }
      return response.json();
    },
    // The template .xlsx, for a download link (header row only; invented examples on a second sheet).
    pipelineImportTemplateUrl: () => API_ROUTES.salesBoard.pipelineImportTemplate,
  },
  // Mirrors ExpectedPaymentController (salesboard/, V212). A deal's expected cash: `{ kind: DEPOSIT|ON_DELIVERY|BALANCE,
  // amount, expectedWeek }` (expectedWeek = the ISO week's Monday, 400 otherwise). list = the non-cancelled rows by
  // week; cancel (DELETE) soft-cancels an OPEN row; editing or cancelling a RECEIVED row is 409. Read: the deal's
  // owner/keyer, sales_manager, ceo, account (in its finance scope); write: not account. Gates live in
  // ExpectedPaymentService.
  expectedPayments: {
    list: (ticketId) => apiRequest(API_ROUTES.expectedPayments.list(ticketId)),
    create: (ticketId, payload) => apiRequest(API_ROUTES.expectedPayments.list(ticketId), { method: 'POST', body: payload }),
    update: (ticketId, id, payload) => apiRequest(API_ROUTES.expectedPayments.detail(ticketId, id), { method: 'PUT', body: payload }),
    cancel: (ticketId, id) => apiRequest(API_ROUTES.expectedPayments.detail(ticketId, id), { method: 'DELETE' }),
  },
  // Mirrors ReceiptImportController (salesboard/receipts/, V213). upload(file) = multipart `file` (.csv UTF-8 or .xlsx,
  // the documented column template — no real Express export exists yet) -> ImportSummary { matched, duplicates,
  // unmatched, invalid (+ amounts), errors[{ line, message }] }; latest -> { latest, openUnmatched }; template -> the
  // CSV template as a Blob. ACCOUNT ONLY (review H2/H3): upload, latest ({ uploadEnabled, latest, openUnmatched } —
  // the upload is off until the owner switches it on), template, unmatched / ignored rows (with candidates), deals(q)
  // (picker, account's scope), resolve(rowId, { ticketId } | { allocations: [{ ticketId, amount }] } — a split must sum
  // to the row), ignore / unignore, flagManager. managerView: sales_manager / ceo, read-only { openUnmatched, flagged }.
  // Gates live in ReceiptImportService.
  receiptImports: {
    upload: async (file) => {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch(API_ROUTES.receiptImports.upload, {
        method: 'POST', credentials: 'include', headers: csrfHeaders('POST'), body: formData,
      });
      if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.message || 'อัปโหลดไม่สำเร็จ'); }
      return res.json();
    },
    latest: () => apiRequest(API_ROUTES.receiptImports.latest),
    template: async () => {
      const res = await apiFetch(API_ROUTES.receiptImports.template, { credentials: 'include' });
      if (!res.ok) throw new Error('ดาวน์โหลดแม่แบบไม่สำเร็จ');
      return res.blob();
    },
    unmatched: () => apiRequest(API_ROUTES.receiptImports.unmatched),
    ignored: () => apiRequest(API_ROUTES.receiptImports.ignored),
    managerView: () => apiRequest(API_ROUTES.receiptImports.managerView),
    deals: (q) => apiRequest(withQuery(API_ROUTES.receiptImports.deals, { q })),
    resolve: (rowId, payload) => apiRequest(API_ROUTES.receiptImports.resolve(rowId), { method: 'POST', body: payload }),
    ignore: (rowId) => apiRequest(API_ROUTES.receiptImports.ignore(rowId), { method: 'POST' }),
    unignore: (rowId) => apiRequest(API_ROUTES.receiptImports.unignore(rowId), { method: 'POST' }),
    flagManager: (rowId) => apiRequest(API_ROUTES.receiptImports.flagManager(rowId), { method: 'POST' }),
    // A POSSIBLE_MANUAL_DUPLICATE row IS the hand-typed receipt: link it, write nothing (review N1). "คนละรายการ" is resolve.
    sameAsManual: (rowId) => apiRequest(API_ROUTES.receiptImports.sameAsManual(rowId), { method: 'POST' }),
  },
  // Mirrors VisitController (salesboard/). list: the caller's own visits planned in [from, to] (ISO dates, at most
  // 31 days inclusive); team: every rep's, sales_manager / ceo only. create `{ ticketId?, contactName, plannedDate,
  // plannedTime?, note?, done?, nextFollowUpAt? }` (done = log a visit that happened today, in one step); done
  // `{ note?, nextFollowUpAt? }` and cancel only from PLANNED (409 otherwise). nextFollowUpAt (slice 6.4, ตามต่อ) sets
  // the deal's next follow-up date, only on a done visit whose activity lands on its deal. Role and ownership gates
  // live in VisitService.
  salesVisits: {
    list: ({ from, to }) => apiRequest(withQuery(API_ROUTES.salesVisits.list, { from, to })),
    team: ({ from, to }) => apiRequest(withQuery(API_ROUTES.salesVisits.team, { from, to })),
    create: (payload) => apiRequest(API_ROUTES.salesVisits.create, { method: 'POST', body: payload }),
    done: (id, payload = {}) => apiRequest(API_ROUTES.salesVisits.done(id), { method: 'POST', body: payload }),
    cancel: (id) => apiRequest(API_ROUTES.salesVisits.cancel(id), { method: 'POST' }),
    // Slice 6.5: the deal's PLANNED visits this caller may already read (own; every owner's for sales_manager / ceo).
    plannedOnDeal: (ticketId) => apiRequest(API_ROUTES.salesVisits.plannedOnDeal(ticketId)),
  },
  // Lead-time change requests. Import raises ONE per factory quote
  // (`{ reason, lines: [{ pricingRequestItemId, newMinDays, newMaxDays }] }`); the owning rep or a
  // sales manager approves/rejects it as a whole, quoting the `version` they loaded
  // (`{ expectedVersion }` / `{ reason, expectedVersion }`; 409 = import edited it meanwhile).
  // Role gates live in LeadTimeChangeService, not here.
  leadTimeChanges: {
    create: (factoryQuoteId, payload) => apiRequest(API_ROUTES.leadTimeChanges.forFactoryQuote(factoryQuoteId), { method: 'POST', body: payload }),
    update: (id, payload) => apiRequest(API_ROUTES.leadTimeChanges.detail(id), { method: 'PUT', body: payload }),
    withdraw: (id) => apiRequest(API_ROUTES.leadTimeChanges.withdraw(id), { method: 'POST' }),
    approve: (id, payload) => apiRequest(API_ROUTES.leadTimeChanges.approve(id), { method: 'POST', body: payload }),
    reject: (id, payload) => apiRequest(API_ROUTES.leadTimeChanges.reject(id), { method: 'POST', body: payload }),
    listForPricingRequest: (pricingRequestId) => apiRequest(API_ROUTES.leadTimeChanges.forPricingRequest(pricingRequestId)),
  },
  factoryConfigs: {
    list: () => apiRequest(API_ROUTES.factoryConfigs.list),
    names: () => apiRequest(API_ROUTES.factoryConfigs.names),
    // sendEmail is retired — POST /api/tickets/{id}/factory-emails/send no longer exists (factory RFQ email is
    // manual-only). See priceImport.updateFactory / pricingRequests.markFactoryQuoteContacted.
  },
  locations: {
    provinces: () => apiRequest(API_ROUTES.locations.provinces),
    districts: (provinceCode) => apiRequest(API_ROUTES.locations.districts(provinceCode)),
    subdistricts: (districtCode) => apiRequest(API_ROUTES.locations.subdistricts(districtCode)),
  },
  customers: {
    create: (payload) => apiRequest(API_ROUTES.customers.create, { method: 'POST', body: payload }),
    // เลขที่ผู้เสียภาษี / โทร. are editable on the SELECTED customer in DealCustomerCard so a wrong
    // one can be corrected where the rep notices it. PATCH semantics on the PUT verb: send ONLY the
    // changed fields; an omitted field is left alone (CustomerController#update). Gated by
    // DealEntryAccess, like create().
    update: (id, payload) => apiRequest(API_ROUTES.customers.update(id), { method: 'PUT', body: payload }),
    search: (q) => apiRequest(API_ROUTES.customers.search(q ?? '')),
    // every accounting customer code { code, name, taxId }, for the รหัสลูกค้า picker; update() takes customerCode
    codes: () => apiRequest(API_ROUTES.customers.codes),
    contacts: (customerId) => apiRequest(API_ROUTES.customers.contacts(customerId)),
    createContact: (customerId, payload) => apiRequest(API_ROUTES.customers.createContact(customerId), { method: 'POST', body: payload }),
    // PATCH semantics on the PUT verb, as customers.update above: send ONLY the changed fields; an
    // omitted field is left alone (CustomerController#updateContact). Lets a rep add an e-mail to a
    // ผู้สั่งซื้อ created without one. Gated by DealEntryAccess, like createContact().
    updateContact: (customerId, contactId, payload) => apiRequest(API_ROUTES.customers.updateContact(customerId, contactId), { method: 'PUT', body: payload }),
    projects: (customerId) => apiRequest(API_ROUTES.customers.projects(customerId)),
    createProject: (customerId, payload) => apiRequest(API_ROUTES.customers.createProject(customerId), { method: 'POST', body: payload }),
    // Request #153: the branches a document of this customer may print after the company name, as { branches: [name] }
    // (สำนักงานใหญ่ is always offered and is not in the list). addBranch saves one on the customer and returns the list;
    // the gate is CustomerService#addBranch (whoever may create a deposit notice, remaining invoice or billing note).
    branches: (customerId) => apiRequest(API_ROUTES.customers.branches(customerId)),
    addBranch: (customerId, name) => apiRequest(API_ROUTES.customers.branches(customerId), { method: 'POST', body: { name } }),
  },
  fxRates: {
    list: () => apiRequest(API_ROUTES.fxRates.list),
    upsert: (currency, payload) => apiRequest(API_ROUTES.fxRates.upsert(currency), { method: 'PUT', body: payload }),
    updateMargin: (currency, payload) => apiRequest(API_ROUTES.fxRates.updateMargin(currency), { method: 'PUT', body: payload }),
    fetchNow: () => apiRequest(API_ROUTES.fxRates.fetchNow, { method: 'POST' }),
  },
  priceCalcConfigs: {
    list: () => apiRequest(API_ROUTES.priceCalcConfigs.list),
    update: (payload) => apiRequest(API_ROUTES.priceCalcConfigs.update, { method: 'POST', body: payload }),
  },
  // BRANCH 1 of the sales pricing-formula redesign (config storage + CEO editing UI only).
  pricingFormulaConfig: {
    get: () => apiRequest(API_ROUTES.pricingFormulaConfig.get),
    update: (payload) => apiRequest(API_ROUTES.pricingFormulaConfig.update, { method: 'POST', body: payload }),
    addFreightRate: (payload) => apiRequest(API_ROUTES.pricingFormulaConfig.freightRates, { method: 'POST', body: payload }),
    deleteFreightRate: (freightRateId) => apiRequest(API_ROUTES.pricingFormulaConfig.freightRate(freightRateId), { method: 'DELETE' }),
  },
  // V153 thickness fallbacks — mirrors ThicknessDefaultController. save() sends the WHOLE edited set in one
  // request and gets the refreshed gap list back, so the panel re-renders from server truth rather than patching
  // local state.
  catalogThicknessDefaults: {
    list: () => apiRequest(API_ROUTES.catalog.thicknessDefaults),
    save: (payload) => apiRequest(API_ROUTES.catalog.thicknessDefaults, { method: 'PUT', body: payload }),
  },
  // Finance-only deal read (account + ceo) -- mirrors FinanceDealController. account: row-scoped to its list
  // scope; deposit-paid / final-payment / payments / close-confirm are account-only, billing / close-revoke /
  // stage / comments are account + ceo.
  // Payment slips (spec 0006), mirrors PaymentSlipController. The three finance money writes take the slipId of a
  // waiting slip. fileUrl is a same-origin cookie link: `inline` to look, else a download.
  paymentSlips: {
    list: ({ ticketId, status } = {}) => {
      const params = new URLSearchParams();
      if (ticketId != null) params.set('ticketId', String(ticketId));
      if (status) params.set('status', status);
      const query = params.toString();
      return apiRequest(query ? `${API_ROUTES.paymentSlips.list}?${query}` : API_ROUTES.paymentSlips.list);
    },
    openDeals: (q) => apiRequest(q ? `${API_ROUTES.paymentSlips.openDeals}?q=${encodeURIComponent(q)}` : API_ROUTES.paymentSlips.openDeals),
    missing: () => apiRequest(API_ROUTES.paymentSlips.missing),
    // submit and changeKind carry spec 0038's type and AI customer; multipart, so both bypass apiRequest.
    submit: ({ ticketId, file, amount, transferDate, note, invoiceNumber, ...kind }) =>
      sendSlipForm(API_ROUTES.paymentSlips.list, 'POST', { ticketId, file, amount, transferDate, note, invoiceNumber, ...kind }),
    changeKind: (id, kind) => sendSlipForm(API_ROUTES.paymentSlips.action(id, 'kind'), 'PUT', kind),
    aiCustomers: (ticketId) => apiRequest(API_ROUTES.paymentSlips.aiCustomers(ticketId)),
    addressFileUrl: (id, inline = false) => `${API_ROUTES.paymentSlips.addressFile(id)}${inline ? '?inline=true' : ''}`,
    fileUrl: (id, inline = false) => `${API_ROUTES.paymentSlips.file(id)}${inline ? '?inline=true' : ''}`,
    sendBack: (id, reason) => apiRequest(API_ROUTES.paymentSlips.action(id, 'return'), { method: 'POST', body: { reason } }),
    withdraw: (id) => apiRequest(API_ROUTES.paymentSlips.action(id, 'withdraw'), { method: 'POST' }),
    link: (id, receiptId) => apiRequest(API_ROUTES.paymentSlips.action(id, 'link'), { method: 'POST', body: { receiptId } }),
    editAmount: (id, amount) => apiRequest(API_ROUTES.paymentSlips.action(id, 'amount'), { method: 'POST', body: { amount } }),
  },
  // เอกสารขาย › การเงิน lists (spec 0015 S8), mirrors SalesDocumentsController. Read only: account, ceo, MANAGE_ALL holders.
  salesDocuments: {
    taxInvoices: (filters = {}) => apiRequest(withQuery(API_ROUTES.salesDocuments.taxInvoices, filters)),
    // การรับเงิน (request #136): receipts plus AI / IV not yet paid. filters { from, to, q, docType: QT|AI|IV, status: AWAITING_NUMBER|AWAITING_MONEY|COMPLETE }
    // -> { rows: [{ rowType: RECEIPT|DOCUMENT, status, docType, docNumber, receiptKind, ticketId, ticketCode, customerName, irNumber, irCount, amount, date, receivedAt,
    // dueDate, overdue, moneyState, receiptId, docCode, expressDoneAt, expressDoneByName, fileId }], counts: { all, awaitingNumber, awaitingMoney, complete, overdue, notDue, noDueDate, todayCount, todayTotal } }
    money: (filters = {}) => apiRequest(withQuery(API_ROUTES.salesDocuments.money, filters)),
    // The same filters as money, every row, as an xlsx -> { blob }.
    exportMoney: async (filters = {}) => {
      const res = await apiFetch(withQuery(API_ROUTES.salesDocuments.moneyExport, filters), { credentials: 'include' });
      if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.message || 'ดาวน์โหลดไม่สำเร็จ'); }
      return { blob: await res.blob() };
    },
  },
  creditNotes: {
    list: (ticketId) => apiRequest(API_ROUTES.creditNotes.list(ticketId)),
    create: (ticketId, body) => apiRequest(API_ROUTES.creditNotes.list(ticketId), { method: 'POST', body }),
    cancel: (id, reason) => apiRequest(API_ROUTES.creditNotes.action(id, 'cancel'), { method: 'POST', body: { reason } }),
    refund: (id, body) => apiRequest(API_ROUTES.creditNotes.action(id, 'refund'), { method: 'POST', body }),
    fileUrl: (id) => API_ROUTES.creditNotes.file(id),
  },
  finance: {
    getDeal: (id) => apiRequest(API_ROUTES.finance.deal(id)),
    reversalPreview: (id, receiptId) => apiRequest(API_ROUTES.finance.action(id, `payments/${receiptId}/reversal`)),
    reversePayment: (id, receiptId, body) =>
      apiRequest(API_ROUTES.finance.action(id, `payments/${receiptId}/reverse`), { method: 'POST', body }),
    addComment: (id, payload) => apiRequest(API_ROUTES.finance.action(id, 'comments'), { method: 'POST', body: payload }),
    // { confirmPossibleDuplicate: true } re-sends after the 409 POSSIBLE_DUPLICATE warning (a matching Express receipt
    // is already on the deal, review H1); it travels as a query parameter.
    // body { amount }: what actually came in, any amount above 0 (omit: the notice total)
    confirmDepositPaid: (id, options = {}, body) => apiRequest(withQuery(API_ROUTES.finance.action(id, 'deposit-paid'), duplicateQuery(options)), { method: 'POST', body }),
    editDepositAmount: (id, body) => apiRequest(API_ROUTES.finance.action(id, 'deposit-amount'), { method: 'POST', body }),
    confirmFinalPayment: (id, options = {}, body) => apiRequest(withQuery(API_ROUTES.finance.action(id, 'final-payment'), duplicateQuery(options)), { method: 'POST', body }),
    recordPayment: (id, payload) => {
      const { confirmPossibleDuplicate, ...body } = payload ?? {};
      return apiRequest(withQuery(API_ROUTES.finance.action(id, 'payments'), duplicateQuery({ confirmPossibleDuplicate })), { method: 'POST', body });
    },
    confirmCloseReady: (id) => apiRequest(API_ROUTES.finance.action(id, 'close/confirm'), { method: 'POST' }),
    revokeCloseConfirmation: (id, body) =>
      apiRequest(API_ROUTES.finance.action(id, 'close/revoke'), { method: 'POST', body }),
    updateStage: (id, payload) => apiRequest(API_ROUTES.finance.action(id, 'stage'), { method: 'POST', body: payload }),
  },
  // Delivery rounds (V236). list -> { order, rounds, approvedQuotations, canStart, startBlockedReason }; the writes
  // return { round }. A file is removed with attachments.delete (the uploader may) and opened with attachments.fileUrl.
  // ใบจ่ายสินค้า (spec 0027, GoodsIssueController). The manager prefills, issues and cancels; readers list and open. file -> { blob }.
  goodsIssues: {
    list: (params = {}) => apiRequest(withQuery(API_ROUTES.goodsIssues.list, params)),
    get: (id) => apiRequest(API_ROUTES.goodsIssues.byId(id)),
    jobs: (q = '') => apiRequest(withQuery(API_ROUTES.goodsIssues.jobs, { q })),
    prefill: (rid) => apiRequest(API_ROUTES.deliveryRequests.goodsIssuePrefill(rid)),
    issue: (body) => apiRequest(API_ROUTES.goodsIssues.list, { method: 'POST', body }),
    cancel: (id, reason) => apiRequest(API_ROUTES.goodsIssues.cancel(id), { method: 'POST', body: { reason } }),
    nextNumber: () => apiRequest(API_ROUTES.goodsIssues.nextNumber),
    setNextNumber: (next) => apiRequest(API_ROUTES.goodsIssues.nextNumber, { method: 'PUT', body: { next } }),
    file: async (id, format = 'pdf') => {
      const res = await apiFetch(withQuery(API_ROUTES.goodsIssues.file(id), { format }), { credentials: 'include' });
      if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.message || 'ดาวน์โหลดไม่สำเร็จ'); }
      return { blob: await res.blob() };
    },
  },
  // Stock (spec 0031): what stands where, and why. Read only, the ledger is written by the features that move goods.
  stock: {
    models: (params) => apiRequest(withQuery(API_ROUTES.stock.models, params)),
    model: (id) => apiRequest(API_ROUTES.stock.model(id)),
    movements: (id, params) => apiRequest(withQuery(API_ROUTES.stock.movements(id), params)),
  },
  deliveryTrips: {
    home: () => apiRequest(API_ROUTES.deliveryTrips.home),
    // ส่งของออก as one list (request #140): view TODO (default) | ON_TRIP | DELIVERED | ALL, q searches the buyer, invoice number, job code, project
    // and note, from/to (ISO, inclusive) cut by the day each row counts under; DELIVERED with no dates is the last 30 days
    // -> { today, counts: { todo, onTrip, delivered, all }, from, to, items: [{ round (as in home), group, shipDay, tripId, tripDate, tripSlot, tripVehicleType }], truncated } (300 rows at most).
    outbound: (params) => apiRequest(withQuery(API_ROUTES.deliveryTrips.outbound, params)),
    // The delivery desk (request #141; spec 0026): params { view: ALL (default) | QUEUE | DELIVERED, q, from, to, sort: date | customer | doc | status, dir: asc | desc,
    // page (0-based), size (50, 100 at most) } -> { today, counts: { all, queue, delivered }, page, size, total, items: [{ round (as in home), group: QUEUE | DELIVERED, day,
    // tripId, tripDate, tripSlot, tripVehicleType, statusGroup, statusLabel, recordedSource: RECORDED | IMPORTED | STATUS | null, recordedByName, recordedOn }] }.
    // exportOutbound: the same filters as an xlsx -> { blob, rows, truncated }.
    exportOutbound: async (params) => {
      const res = await apiFetch(withQuery(API_ROUTES.deliveryTrips.outboundExport, params), { credentials: 'include' });
      if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.message || 'ดาวน์โหลดไม่สำเร็จ'); }
      return { blob: await res.blob(), rows: Number(res.headers.get('X-Export-Rows')) || 0, truncated: res.headers.get('X-Export-Truncated') === 'true' };
    },
    // The trips tab (spec 0023 p6): range THIS_WEEK (every open trip and this week's finished ones) | NEXT_WEEK | ALL (newest first),
    // q searches an invoice number, a customer or project, a job code, เอกสารอื่น ๆ or the driver -> { today, trips, truncated } (at most 300 trips).
    list: (params) => apiRequest(withQuery(API_ROUTES.deliveryTrips.list, params)),
    // Whom a typed คนขับ counts as, the manager's form -> { name }: the employee who will be told, null for an outsourced driver.
    driverMatch: (name) => apiRequest(withQuery(API_ROUTES.deliveryTrips.driverMatch, { name })),
    // body { deliveryDate, route?, timeSlot?, vehicle?, note?, roundIds, vehicleType? (one of the seven), driver? }
    create: (body) => apiRequest(API_ROUTES.deliveryTrips.create, { method: 'POST', body }),
    update: (id, body) => apiRequest(API_ROUTES.deliveryTrips.one(id), { method: 'PATCH', body }),
    // บันทึกข้อมูลการจัดส่ง (spec 0023), the manager only. body { roundId, deliveryDate, timeSlot: เช้า | บ่าย, vehicleType, driver?,
    // contactName?, contactPhone?, deliveryAddress?, deliveryMapUrl? } (the last four: null keeps what the request has, '' clears it)
    // -> the Trip the round joined (same date, slot and vehicle type) or a new one. Sets the round to ตามรอบรถ; tells sales and a matched driver.
    schedule: (body) => apiRequest(API_ROUTES.deliveryTrips.schedule, { method: 'POST', body }),
    // เอกสารอื่น ๆ of one job on one trip, any warehouse person; '' clears -> Trip.
    setOtherDocs: (id, ticketId, otherDocs) => apiRequest(API_ROUTES.deliveryTrips.otherDocs(id, ticketId), { method: 'PATCH', body: { otherDocs } }),
    delay: (id, rid, delayed) => apiRequest(API_ROUTES.deliveryTrips.delay(id, rid), { method: 'POST', body: { delayed } }),
    cancel: (id) => apiRequest(API_ROUTES.deliveryTrips.cancel(id), { method: 'POST' }),
    deliver: (id) => apiRequest(API_ROUTES.deliveryTrips.deliver(id), { method: 'POST' }),
  },
  deliveryRequests: {
    // The ใบกำกับภาษี page (spec 0030): the issue grant, account inside its scope, and every warehouse person; others 403.
    // params { q, repId } on all four -> the waiting rounds { items: [{ roundId, ticketId, roundNo, displayCode, buyerName, projectName,
    // ownerName, forwardedAt, requestedDate, laterQty, plannedShipDate, invoiceFileUnconfirmed, facts, money }] }.
    // facts { quotationNumber, irNumber, irCount, itemName, itemQty, itemCount, note, taxId, branch, repId, repName, shipDate, voidedBefore };
    // money { state SLIP_PENDING|PAID|UNPAID|AFTER_DELIVERY|BILLING|null, slipId (null for the warehouse), amount, depositAmount, depositNumber }.
    awaitingInvoice: (params) => apiRequest(withQuery(API_ROUTES.deliveryRequests.awaitingInvoice, params)),
    // -> { waiting, issued, cancelled, reps: [{ id, name }] }: the size of each list under the same filters; reps ignore them.
    invoiceCounts: (params) => apiRequest(withQuery(API_ROUTES.deliveryRequests.counts, params)),
    // + page -> { items: [{ voidId, roundId (null once the round is gone), ticketId, roundNo, displayCode, buyerName, projectName, invoiceNumber, invoiceDate,
    // invoiceTotal, paymentState, reason, voidedByName, voidedAt, facts }], page, size, total }, newest first, each as it was issued.
    cancelled: (params) => apiRequest(withQuery(API_ROUTES.deliveryRequests.cancelled, params)),
    // Shipping report (spec 0015 S3; the invoice total, no other money). params { from, to, status, q, page, size } -> { items: [{ deliveryRequestId, ticketId,
    // roundNo, displayCode, invoiceNumber, customerName, projectName, sentOn, shipStatus, plannedShipDate, tripDate, shipDate,
    // shipRemark, correctionCount, cancelled, sheet: { invoiceDate, customerCode, customerName, taxId, branch, jobCode, ownerName, shipDate, invoiceNumber, projectName, amount, placeAndContact } }], page, size, total }; `sheet` holds the export's twelve columns. Import is refused; a plain rep reads only their own jobs.
    report: (params) => apiRequest(withQuery(API_ROUTES.deliveryRequests.report, params)),
    // The same filters as report, at most 5,000 rows, as an xlsx (spec 0023). The amount is the invoice total for every reader.
    // -> { blob, rows, truncated }: truncated says the filter matched more rows than the file holds.
    exportReport: async (params) => {
      const res = await apiFetch(withQuery(API_ROUTES.deliveryRequests.reportExport, params), { credentials: 'include' });
      if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.message || 'ดาวน์โหลดไม่สำเร็จ'); }
      return { blob: await res.blob(), rows: Number(res.headers.get('X-Export-Rows')) || 0, truncated: res.headers.get('X-Export-Truncated') === 'true' };
    },
    // A proof of delivery attached by mistake (spec 0023), whoever may attach it: replaced by `file`, or removed. The old file
    // stays reachable as kind DELIVERY_PROOF_REMOVED -> { round }.
    replaceProof: async (rid, attachmentId, file) => {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch(API_ROUTES.deliveryRequests.replaceProof(rid, attachmentId), {
        method: 'POST', credentials: 'include', headers: csrfHeaders('POST'), body: formData,
      });
      if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.message || 'เปลี่ยนไฟล์ไม่สำเร็จ'); }
      return res.json();
    },
    removeProof: (rid, attachmentId) => apiRequest(API_ROUTES.deliveryRequests.removeProof(rid, attachmentId), { method: 'POST' }),
    // The round page (spec 0015 S4) -> { round (RoundDto as the reader sees it, no invoice amount for the warehouse), order (OrderRef),
    // events: [{ kind STATUS_SET|DOC_CORRECTION|CANCEL|TRIP_PLANNED|TRIP_DELAYED|TRIP_EDITED|TRIP_CANCELLED|PROOF_REPLACED|PROOF_REMOVED,
    // shipStatus, reason, actorName, at }] oldest first, paymentState, canAttachProof, canChangeProof }.
    // Same readers as report; 404 for a draft, 403 for import and for a rep who does not own the job.
    detail: (rid) => apiRequest(API_ROUTES.deliveryRequests.detail(rid)),
    // The confirmed invoices, + page, newest first -> { page, size, total, items: [{ roundId, ticketId, roundNo, displayCode, buyerName, projectName,
    // invoiceNumber, invoiceDate, attachmentId, fileName, invoiceTotal, paymentState, invoicedAt, canVoid, hasPaymentProof, invoiceIssuance, facts, money }] }.
    issued: (params) => apiRequest(withQuery(API_ROUTES.deliveryRequests.issued, params)),
    // Issuer only, FORWARDED or INVOICED: proof of payment -> { round, slip }. On an INVOICED round it also goes to account as a waiting slip and the round turns PAID; slip is SENT, ALREADY_WAITING or NONE (null on FORWARDED, record only). `invoiceIssuance` is the round's own value as
    // shown; 409 once an invoice of the order has been voided since.
    attachPaymentProof: async (rid, file, invoiceIssuance) => {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('invoiceIssuance', invoiceIssuance);
      const res = await apiFetch(API_ROUTES.deliveryRequests.paymentProof(rid), {
        method: 'POST', credentials: 'include', headers: csrfHeaders('POST'), body: formData,
      });
      if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.message || 'อัปโหลดไม่สำเร็จ'); }
      return res.json();
    },
    list: (ticketId) => apiRequest(API_ROUTES.deliveryRequests.list(ticketId)),
    createDraft: (ticketId, payload = {}) =>
      apiRequest(API_ROUTES.deliveryRequests.list(ticketId), { method: 'POST', body: payload }),
    update: (rid, payload) => apiRequest(API_ROUTES.deliveryRequests.one(rid), { method: 'PATCH', body: payload }),
    addFile: async (rid, file) => {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch(API_ROUTES.deliveryRequests.files(rid), {
        method: 'POST', credentials: 'include', headers: csrfHeaders('POST'), body: formData,
      });
      if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.message || 'อัปโหลดไม่สำเร็จ'); }
      return res.json();
    },
    // body: { systemDocs: [{ kind: QUOTATION | DEPOSIT_NOTICE | REMAINING_INVOICE | IMPORT_REQUEST, id }], customerCode? (null keeps, '' clears) }
    send: (rid, body = {}) => apiRequest(API_ROUTES.deliveryRequests.send(rid), { method: 'POST', body }),
    // Warehouse only, from SENT. sendBack body: { reasonCodes: [ADDRESS_TAX_ID | PAYMENT_PROOF | DELIVERY_DATE_PLACE], detail }.
    // body (optional): { plannedShipDate: 'YYYY-MM-DD' }, the date the warehouse plans to ship (today or later).
    forward: (rid, body) => apiRequest(API_ROUTES.deliveryRequests.forward(rid), { method: 'POST', ...(body ? { body } : {}) }),
    // Warehouse only, while FORWARDED: change the planned ship date ('YYYY-MM-DD', today or later) or clear it (null).
    setPlannedShipDate: (rid, plannedShipDate) => apiRequest(API_ROUTES.deliveryRequests.plannedShipDate(rid), { method: 'PATCH', body: { plannedShipDate } }),
    sendBack: (rid, body) => apiRequest(API_ROUTES.deliveryRequests.sendBack(rid), { method: 'POST', body }),
    // The invoice issuer (a per-person grant), from FORWARDED. attachTaxInvoice -> { attachmentId, read: { invoiceNumber,
    // invoiceDate, total }, readOk, buyerMismatch ({ pdfName, pdfTaxId, roundName, roundTaxId } or null) } (nothing recorded yet); confirmInvoice body { invoiceNumber, invoiceDate, total, paymentState? (PAID | AFTER_DELIVERY | BILLING) } -> { round }. Records no money; PAID with proof sends account a payment slip.
    attachTaxInvoice: async (rid, file) => {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch(API_ROUTES.deliveryRequests.taxInvoice(rid), {
        method: 'POST', credentials: 'include', headers: csrfHeaders('POST'), body: formData,
      });
      if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.message || 'อัปโหลดไม่สำเร็จ'); }
      return res.json();
    },
    // Issuer picks a PDF already attached to the round (kind OTHER) as the invoice file: same response as attachTaxInvoice (spec 0028 slice 2).
    attachTaxInvoiceFromAttachment: (rid, attachmentId) => apiRequest(API_ROUTES.deliveryRequests.taxInvoiceFromAttachment(rid), { method: 'POST', body: { attachmentId } }),
    confirmInvoice: (rid, body) => apiRequest(API_ROUTES.deliveryRequests.confirmInvoice(rid), { method: 'POST', body }),
    // Reads a PDF for a confirmed invoice with no file and compares it; writes nothing -> { read, numberMismatch, dateMismatch, totalMismatch, buyerName, buyerMismatch }.
    checkInvoiceFile: async (rid, file) => {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch(API_ROUTES.deliveryRequests.checkInvoiceFile(rid), {
        method: 'POST', credentials: 'include', headers: csrfHeaders('POST'), body: formData,
      });
      if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.message || 'อ่านไฟล์ไม่สำเร็จ'); }
      return res.json();
    },
    // The first file of a confirmed invoice that has none -> { round }. A file of another invoice number is a 409.
    attachInvoiceFile: async (rid, file) => {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch(API_ROUTES.deliveryRequests.attachInvoiceFile(rid), {
        method: 'POST', credentials: 'include', headers: csrfHeaders('POST'), body: formData,
      });
      if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.message || 'แนบไฟล์ไม่สำเร็จ'); }
      return res.json();
    },
    // Swaps only the PDF of a confirmed invoice (issuer grant or account); `replaces` = the file on screen, `reason` required (5 to 1,000 characters) -> { round, buyerMismatch }.
    replaceInvoiceFile: async (rid, file, replaces, reason) => {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('replaces', String(replaces));
      formData.append('reason', reason);
      const res = await apiFetch(API_ROUTES.deliveryRequests.replaceInvoiceFile(rid), {
        method: 'POST', credentials: 'include', headers: csrfHeaders('POST'), body: formData,
      });
      if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.message || 'เปลี่ยนไฟล์ไม่สำเร็จ'); }
      return res.json();
    },
    // Cancels a confirmed invoice before any delivery (issuer grant or account); body { reason } (5 to 1,000 characters); the round goes back to FORWARDED.
    voidInvoice: (rid, body) => apiRequest(API_ROUTES.deliveryRequests.voidInvoice(rid), { method: 'POST', body }),
    editInvoiceTotal: (rid, body) => apiRequest(API_ROUTES.deliveryRequests.invoiceTotal(rid), { method: 'POST', body }),
    // The invoice issuer returns a FORWARDED round to sales; body { reason }.
    sendBackForwarded: (rid, body) => apiRequest(API_ROUTES.deliveryRequests.sendBackForwarded(rid), { method: 'POST', body }),
    recordDelivery: (rid, body) => apiRequest(API_ROUTES.deliveryRequests.recordDelivery(rid), { method: 'POST', body }),
    // Request #141: the newest delivery record of a request (the undo dialog reads it) and taking it back; the warehouse manager only.
    latestDelivery: (rid) => apiRequest(API_ROUTES.deliveryRequests.latestDelivery(rid)),
    undoDelivery: (rid) => apiRequest(API_ROUTES.deliveryRequests.undoDelivery(rid), { method: 'POST' }),
    // Delivery status of a round (spec 0015 S2). body { shipStatus: UNSET (clears it, spec 0023) | BY_ROUND | PICKUP_WAREHOUSE | PICKUP_SHOWROOM | DELIVERED | DAMAGED | DOC_CORRECTED | CANCELLED | OTHER,
    // reason? (5 to 1,000 characters; required for DOC_CORRECTED and CANCELLED), remark? (for the drivers, at most 500) } -> { round }.
    // The warehouse manager only (request #141); a delivered-side status needs nothing left to deliver.
    setShipStatus: (rid, body) => apiRequest(API_ROUTES.deliveryRequests.shipStatus(rid), { method: 'PATCH', body }),
    // The delivery statuses (V286): the built-in eight and the warehouse manager's own -> { statuses: [{ code, label, group: QUEUE | DELIVERED, system, active, used }] }.
    // Only the warehouse manager adds (body { label, group }) or changes an own status (body { label?, active?, group? }; the group is fixed once used).
    shipStatuses: () => apiRequest(API_ROUTES.deliveryRequests.shipStatuses),
    addShipStatus: (body) => apiRequest(API_ROUTES.deliveryRequests.shipStatuses, { method: 'POST', body }),
    updateShipStatus: (code, body) => apiRequest(API_ROUTES.deliveryRequests.shipStatusOne(code), { method: 'PATCH', body }),
    setPickup: (rid, customerPickup) => apiRequest(API_ROUTES.deliveryRequests.pickup(rid), { method: 'PATCH', body: { customerPickup } }),
    // รหัสลูกค้า (spec 0022), optional everywhere. Who may: DeliveryRequestService#codeEdit (the job's delivery writers in any
    // status, the warehouse manager, Sales Support; only the last two create). customerCodeOptions -> { suggested,
    // used: [{ code, name, taxId, uses, lastUsedOn }], matches: [{ code, name, taxId, branch }], canCreate }.
    customerCodeOptions: (rid, q) => apiRequest(API_ROUTES.deliveryRequests.customerCodeOptions(rid, q?.trim() ?? '')),
    // customerCode null or '' clears it -> { round }
    setCustomerCode: (rid, customerCode) => apiRequest(API_ROUTES.deliveryRequests.customerCode(rid), { method: 'PATCH', body: { customerCode } }),
    // body { code, name, taxId?, branch?, apply? } -> { code: { code, name, taxId, branch }, round }; 409 for a code already there
    createCustomerCode: (rid, body) => apiRequest(API_ROUTES.deliveryRequests.customerCodes(rid), { method: 'POST', body }),
  },
  attachments: {
    list: (ticketId) => apiRequest(API_ROUTES.attachments.list(ticketId)),
    upload: async (ticketId, file, attachType, quotationId) => {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('attachType', attachType || 'OTHER');
      if (quotationId) formData.append('quotationId', String(quotationId));
      const res = await apiFetch(API_ROUTES.attachments.upload(ticketId), {
        method: 'POST', credentials: 'include', headers: csrfHeaders('POST'), body: formData,
      });
      if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.message || 'อัปโหลดไม่สำเร็จ'); }
      return res.json();
    },
    fileUrl: (id) => API_ROUTES.attachments.file(id),
    // The file's bytes, to show in a tab (the route answers Content-Disposition: attachment, which only downloads).
    fileBlob: async (id) => {
      const res = await apiFetch(API_ROUTES.attachments.file(id), { credentials: 'include' });
      if (!res.ok) throw new Error('Download failed');
      return res.blob();
    },
    delete: (id) => apiRequest(API_ROUTES.attachments.delete(id), { method: 'DELETE' }),
  },
  dashboard: {
    summary: () => apiRequest(API_ROUTES.dashboard.summary),
    ceo: () => apiRequest(API_ROUTES.dashboard.ceo),
  },
  notifications: {
    list: async () => {
      const payload = await apiRequest(API_ROUTES.notifications.list);
      return {
        notifications: Array.isArray(payload) ? payload : (payload?.notifications ?? []),
      };
    },
    markRead: (id) => apiRequest(API_ROUTES.notifications.markRead(id), { method: 'PATCH' }),
  },
  // มีอะไรใหม่ (ReleaseNoticeController). payload = audiences.js noticePayload(release):
  // { releaseId, title, date, changes: [{ title, roles, why }] } (+ resendUnconfirmed, honoured by email only).
  // publishWithEmail = bell + email in one press; email = the retry for whoever has not received it. The server's
  // bell-only POST /publish is no longer called (kept for the previous bundle; see serverContract SERVER_ONLY).
  releaseNotes: {
    audience: (payload) => apiRequest(API_ROUTES.releaseNotes.audience, { method: 'POST', body: payload }),
    publishWithEmail: (payload) => apiRequest(API_ROUTES.releaseNotes.publishWithEmail, { method: 'POST', body: payload }),
    email: (payload) => apiRequest(API_ROUTES.releaseNotes.email, { method: 'POST', body: payload }),
  },
  // แจ้งปัญหา / ขอฟีเจอร์. decide payload { decision: 'ACCEPT'|'DENY', eta?, reason? }; update { status?, eta? }.
  feedback: {
    submit: (payload) => apiRequest(API_ROUTES.feedback.submit, { method: 'POST', body: payload }),
    listMine: () => apiRequest(API_ROUTES.feedback.mine),
    listAll: () => apiRequest(API_ROUTES.feedback.list),
    decide: (id, payload) => apiRequest(API_ROUTES.feedback.decision(id), { method: 'POST', body: payload }),
    update: (id, payload) => apiRequest(API_ROUTES.feedback.detail(id), { method: 'PATCH', body: payload }),
    people: () => apiRequest(API_ROUTES.feedback.people),
    setRequesters: (id, employeeIds) => apiRequest(API_ROUTES.feedback.requesters(id), { method: 'PUT', body: { employeeIds } }),
    // Photos and PDF on a request (spec 0035, FeedbackController). One file per call; the reporter only, while PENDING.
    // withForm = the file travels with the form, so it rings no extra bell. -> { id, fileName, mimeType, fileSize, uploadedAt }
    addFile: async (id, file, withForm = false) => {
      const formData = new FormData();
      formData.append('file', file, file.name);
      if (withForm) formData.append('withForm', 'true');
      const res = await apiFetch(`${API_BASE_URL}${API_ROUTES.feedback.files(id)}`, {
        method: 'POST', credentials: 'include', headers: csrfHeaders('POST'), body: formData,
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) throw new ApiError(payload.message || 'แนบไฟล์ไม่สำเร็จ ลองใหม่อีกครั้ง', res.status, payload);
      return payload;
    },
    // The bytes, for a preview or to open in a tab. A requester of the request, or an admin.
    fileBlob: async (fileId) => {
      const res = await apiFetch(`${API_BASE_URL}${API_ROUTES.feedback.file(fileId)}`, { credentials: 'include' });
      if (!res.ok) throw new ApiError('ไม่พบไฟล์นี้', res.status);
      return res.blob();
    },
    removeFile: (fileId) => apiRequest(API_ROUTES.feedback.file(fileId), { method: 'DELETE' }),
  },
  commissions: {
    // Returns the URL to GET (cookie auth), like attachments.fileUrl: the browser opens or saves the file.
    invoiceFileUrl: (id) => API_ROUTES.commissions.invoiceFile(id),
    list: (params) => apiRequest(withQuery(API_ROUTES.commissions.list, params)),
    // sales_manager/ceo รออนุมัติ view: -> { commissions: [PendingCommissionDto] }.
    pendingApproval: () => apiRequest(API_ROUTES.commissions.pendingApproval),
    // sales_manager only: { lines: [{ itemId, weightMultiplier }] } -> { pending: PendingCommissionDto }.
    adjustItemWeights: (id, payload) => apiRequest(API_ROUTES.commissions.itemWeights(id), { method: 'POST', body: payload }),
    create: async (payload) => {
      if (!Object.prototype.hasOwnProperty.call(payload, 'invoiceAttachment')) {
        return apiRequest(API_ROUTES.commissions.create, { method: 'POST', body: payload });
      }
      const formData = new FormData();
      if (payload.sourceTicketId) formData.append('sourceTicketId', String(payload.sourceTicketId));
      if (payload.salesRepId) formData.append('salesRepId', String(payload.salesRepId));
      formData.append('invoiceNumber', payload.invoiceNumber);
      formData.append('invoiceDate', payload.invoiceDate);
      formData.append('grossAmount', String(payload.grossAmount));
      formData.append('bankFees', String(payload.bankFees ?? 0));
      formData.append('suspenseVat', String(payload.suspenseVat ?? 0));
      formData.append('transportFee', String(payload.transportFee ?? 0));
      formData.append('cutFee', String(payload.cutFee ?? 0));
      formData.append('shortfall', String(payload.shortfall ?? 0));
      formData.append('withholdingTax', String(payload.withholdingTax ?? 0));
      formData.append('overpayment', String(payload.overpayment ?? 0));
      if (payload.invoiceAttachment) formData.append('invoiceAttachment', payload.invoiceAttachment);
      const res = await apiFetch(API_ROUTES.commissions.create, {
        method: 'POST',
        credentials: 'include',
        headers: csrfHeaders('POST'),
        body: formData,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'บันทึกค่าคอมไม่สำเร็จ');
      }
      return res.json();
    },
    // Auto-create trigger: the accountant records the tax invoice for a close-eligible deal and the
    // commission is created for the deal's owner. Always multipart (the invoice file is required,
    // unlike `create`'s optional-attachment JSON path). Mirrors CommissionController#createFromDeal.
    createFromDeal: async (payload) => {
      const formData = new FormData();
      formData.append('ticketId', String(payload.ticketId));
      formData.append('invoiceNumber', payload.invoiceNumber);
      formData.append('invoiceDate', payload.invoiceDate);
      if (payload.grossAmount !== null && payload.grossAmount !== undefined) {
        formData.append('grossAmount', String(payload.grossAmount));
      }
      formData.append('bankFees', String(payload.bankFees ?? 0));
      formData.append('suspenseVat', String(payload.suspenseVat ?? 0));
      formData.append('transportFee', String(payload.transportFee ?? 0));
      formData.append('cutFee', String(payload.cutFee ?? 0));
      formData.append('shortfall', String(payload.shortfall ?? 0));
      formData.append('withholdingTax', String(payload.withholdingTax ?? 0));
      formData.append('overpayment', String(payload.overpayment ?? 0));
      if (payload.invoiceAttachment) formData.append('invoiceAttachment', payload.invoiceAttachment);
      const res = await apiFetch(API_ROUTES.commissions.createFromDeal, {
        method: 'POST',
        credentials: 'include',
        headers: csrfHeaders('POST'),
        body: formData,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'บันทึกใบกำกับไม่สำเร็จ');
      }
      return res.json();
    },
    // `payload` passes straight through as the JSON body, so `weightMultiplier` (calc-refine, V82) rides along
    // with the existing deduction fields automatically — no new plumbing needed here, only in the caller. Mirrors
    // UpdateCommissionDeductionsRequest verbatim.
    updateDeductions: (id, payload) => apiRequest(API_ROUTES.commissions.deductions(id), { method: 'PATCH', body: payload }),
    // Manual commission entries (feat/commission-manual-adjustments): sales_manager/ceo submit a hand-typed {
    // salesRepId, kind, amount, reason, payrollMonth } — no invoice, never touches the tier calc. Mirrors
    // CommissionController#createManual / ManualCommissionRequest verbatim.
    createManualCommission: (payload) => apiRequest(API_ROUTES.commissions.manual, { method: 'POST', body: payload }),
    // The manual-commission rep picker's data source: active employees in ฝ่ายขาย, the SAME list for
    // sales_manager and ceo. The full rule is on CommissionService#listManualCommissionRepOptions.
    // Mirrors CommissionController#reps.
    reps: () => apiRequest(API_ROUTES.commissions.reps),
    approve: (id) => apiRequest(API_ROUTES.commissions.approve(id), { method: 'POST' }),
    reject: (id, payload = {}) => apiRequest(API_ROUTES.commissions.reject(id), { method: 'POST', body: payload }),
    clawback: (id, payload) => apiRequest(API_ROUTES.commissions.clawback(id), { method: 'POST', body: payload }),
    simulate: (payload) => apiRequest(API_ROUTES.commissions.simulator, { method: 'POST', body: payload }),
    payrollReady: (params) => apiRequest(withQuery(API_ROUTES.commissions.payrollReady, params)),
    // A rep's own live monthly commission estimate: { payrollMonth, salesRepId } query params, both
    // optional (default to the caller's own rep id / the current payroll month server-side).
    // Mirrors CommissionController#monthlySummary.
    monthlySummary: (params) => apiRequest(withQuery(API_ROUTES.commissions.monthlySummary, params)),
  },
  salaryDocuments: {
    myMonths: () => apiRequest(API_ROUTES.salaryDocuments.myMonths),
    employeeMonths: (employeeId) => apiRequest(API_ROUTES.salaryDocuments.employeeMonths(employeeId)),
    downloadMyCertificate: (periodId, lang) => fetchSalaryDocument(API_ROUTES.salaryDocuments.myCertificate(periodId, lang)),
    downloadEmployeePayslip: (employeeId, periodId) =>
      fetchSalaryDocument(API_ROUTES.salaryDocuments.employeePayslip(employeeId, periodId)),
    downloadEmployeeCertificate: (employeeId, periodId, lang) =>
      fetchSalaryDocument(API_ROUTES.salaryDocuments.employeeCertificate(employeeId, periodId, lang)),
  },
  payroll: {
    current: (params) => apiRequest(withQuery(API_ROUTES.payroll.current, params)),
    // Pre-fill suggestions only: read-only, never feeds preview/process directly. Mirrors
    // PayrollController#suggestedInputs / PayrollService#suggestedInputs.
    suggestedInputs: (params) => apiRequest(withQuery(API_ROUTES.payroll.suggestedInputs, params)),
    preview: (payload) => apiRequest(API_ROUTES.payroll.preview, { method: 'POST', body: payload }),
    process: (payload) => apiRequest(API_ROUTES.payroll.process, { method: 'POST', body: payload }),
    // Statutory export files (KBank PCT / PND1 / SSO). Fetched as a binary blob so the legacy
    // CP874/TIS-620 Thai bytes survive intact; a UTF-8 text wrap would corrupt every fixed-width
    // offset after a Thai name.
    exportFile: async (periodId, kind, effectiveDate) => {
      const res = await apiFetch(API_ROUTES.payroll.export(periodId, kind, effectiveDate), { credentials: 'include' });
      if (!res.ok) throw new Error('Download failed');
      return res.blob();
    },
    // The server's refusal message matters here (missing months). Employee codes with missing data ride on the blob.
    exportPnd1a: async (year) => {
      const res = await fetchDownload(API_ROUTES.payroll.exportPnd1a(year));
      const blob = await res.blob();
      blob.incompleteCodes = res.headers?.get?.('X-Incomplete-Employee-Codes') ?? '';
      return blob;
    },
    // Same idea as exportFile, but POSTs the payrollMonth/inputs payload (no periodId exists yet for
    // an unprocessed month) and reads the response as a binary blob so the xlsx bytes survive.
    // Mirrors PayrollController#exportPreview.
    exportPreviewFile: async (payload, kind, effectiveDate) => {
      const res = await apiFetch(API_ROUTES.payroll.exportPreview(kind, effectiveDate), {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...csrfHeaders('POST'),
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error('Download failed');
      return res.blob();
    },
    downloadPayslip: async (periodId, lineId) => {
      const res = await apiFetch(API_ROUTES.payroll.payslip(periodId, lineId), { credentials: 'include' });
      if (!res.ok) throw new Error('Download failed');
      return res.blob();
    },
    downloadOwnPayslip: (periodId) => fetchSalaryDocument(API_ROUTES.payroll.ownPayslip(periodId)),
    // Bulk payslip ZIP: every payslip for a processed period, so HR can review the batch before
    // distributePayslips() emails it. Mirrors PayrollController#bulkPayslipZip.
    downloadPayslipsZip: async (periodId) => {
      const res = await apiFetch(API_ROUTES.payroll.payslipsZip(periodId), { credentials: 'include' });
      if (!res.ok) throw new Error('Download failed');
      return res.blob();
    },
    distributePayslips: (periodId) => apiRequest(API_ROUTES.payroll.distribute(periodId), { method: 'POST' }),
    // C1: standing tax-allowance declaration, persisted per employee/tax-year so HR does not retype it every run.
    // GET is HR+CEO (view), PUT is HR-only (edit).
    getTaxAllowances: (year) => apiRequest(withQuery(API_ROUTES.payroll.taxAllowances, { year })),
    saveTaxAllowances: (year, items) => apiRequest(withQuery(API_ROUTES.payroll.taxAllowances, { year }), { method: 'PUT', body: { items } }),
    // Tax-allowance DECLARATION workflow, staged separately from the legacy bulk editor above; a
    // declaration never touches payroll until HR applies it per employee. Mirrors
    // TaxAllowanceDeclarationController.
    //
    // Self-service: /me shape, no employeeId anywhere; the server resolves the caller from the
    // session, same idiom as downloadOwnPayslip above.
    getMyTaxAllowanceDeclarations: (year) => apiRequest(withQuery(API_ROUTES.payroll.taxAllowanceDeclarations.me, { year })),
    submitMyTaxAllowanceDeclaration: (declaration) => apiRequest(API_ROUTES.payroll.taxAllowanceDeclarations.me, { method: 'POST', body: declaration }),
    withdrawMyTaxAllowanceDeclaration: (id) => apiRequest(API_ROUTES.payroll.taxAllowanceDeclarations.withdraw(id), { method: 'DELETE' }),
    // Tax-effect estimate ("what this saves me"). Same body shape as
    // submitMyTaxAllowanceDeclaration: no employeeId, ever; the server resolves the caller from the
    // session. Real Thai tax math, run server-side through PayrollCalculator, never reimplemented
    // here. Mirrors PayrollService#estimateAllowanceEffect.
    estimateMyTaxAllowanceDeclaration: (declaration) =>
      apiRequest(API_ROUTES.payroll.taxAllowanceDeclarations.estimate, { method: 'POST', body: declaration }),
    // แบบ ล.ย.01 as a flattened PDF of the government's own form. Both return a Blob rather than JSON, so they use
    // fetch directly — the same shape downloadTaxAllowanceAttachment uses.
    renderMyTaxAllowanceForm: async (declaration) => {
      const res = await apiFetch(API_ROUTES.payroll.taxAllowanceDeclarations.formDraft, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...csrfHeaders('POST') },
        body: JSON.stringify(declaration),
      });
      if (!res.ok) throw new Error('สร้างไฟล์ PDF แบบ ล.ย.01 ไม่สำเร็จ');
      return res.blob();
    },
    downloadTaxAllowanceForm: async (declarationId) => {
      const res = await apiFetch(API_ROUTES.payroll.taxAllowanceDeclarations.form(declarationId), { credentials: 'include' });
      if (!res.ok) throw new Error('ดาวน์โหลดแบบ ล.ย.01 ไม่สำเร็จ');
      return res.blob();
    },
    // HR/CEO register (view), HR-only mutations (approve/reject/apply/on-behalf).
    getTaxAllowanceDeclarations: (params) => apiRequest(withQuery(API_ROUTES.payroll.taxAllowanceDeclarations.register, params)),
    createTaxAllowanceDeclarationOnBehalf: (declaration) =>
      apiRequest(API_ROUTES.payroll.taxAllowanceDeclarations.onBehalf, { method: 'POST', body: declaration }),
    approveTaxAllowanceDeclaration: (id, reviewerNote) =>
      apiRequest(API_ROUTES.payroll.taxAllowanceDeclarations.approve(id), { method: 'POST', body: { reviewerNote } }),
    rejectTaxAllowanceDeclaration: (id, reviewerNote) =>
      apiRequest(API_ROUTES.payroll.taxAllowanceDeclarations.reject(id), { method: 'POST', body: { reviewerNote } }),
    // No body: approveTaxAllowanceDeclaration promotes to payroll on its own, so only a row approved
    // before the whole-year ruling and never applied can still reach this endpoint.
    applyTaxAllowanceDeclaration: (id) =>
      apiRequest(API_ROUTES.payroll.taxAllowanceDeclarations.apply(id), { method: 'POST' }),
    // HR only: EXPIRED -> APPROVED. Nothing expires on its own any more, so this only reaches rows
    // expired before 2026-12-30. Mirrors TaxAllowanceDeclarationService#reverify.
    reverifyTaxAllowanceDeclaration: (id) =>
      apiRequest(API_ROUTES.payroll.taxAllowanceDeclarations.reverify(id), { method: 'POST' }),
    // Caps metadata, sourced from the backend so the UI never hardcodes a ค่าลดหย่อน cap.
    getTaxAllowanceCaps: (year) => apiRequest(withQuery(API_ROUTES.payroll.taxAllowanceCaps, { year })),
    // Evidence attachments. Access (owning employee + HR, re-checked on every call, no uploader
    // short-circuit, CEO excluded) is enforced entirely server-side by
    // TaxAllowanceDeclarationService#requireOwnerOrHr.
    //
    // csrfHeaders('POST') is applied explicitly (older attachment call sites forgot it and 403'd in
    // production; hrApi.uploadCsrf.test.js fails on any unsafe raw fetch() that does).
    // sectionKey: which of TAX_ALLOWANCE_GROUPS' five keys this evidence belongs to. Optional, so
    // callers outside the section flow can omit it and get "general/uncategorized". Sent as a plain
    // form field alongside `file`, not JSON (multipart request).
    uploadTaxAllowanceAttachment: async (declarationId, file, sectionKey) => {
      const formData = new FormData();
      formData.append('file', file);
      if (sectionKey) formData.append('sectionKey', sectionKey);
      const res = await apiFetch(API_ROUTES.payroll.taxAllowanceDeclarations.attachments(declarationId), {
        method: 'POST',
        credentials: 'include',
        headers: { ...csrfHeaders('POST') },
        body: formData,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'อัปโหลดไม่สำเร็จ');
      }
      return res.json();
    },
    listTaxAllowanceAttachments: (declarationId) =>
      apiRequest(API_ROUTES.payroll.taxAllowanceDeclarations.attachments(declarationId)),
    downloadTaxAllowanceAttachment: async (attachmentId) => {
      const res = await apiFetch(API_ROUTES.payroll.taxAllowanceAttachmentFile(attachmentId), { credentials: 'include' });
      if (!res.ok) throw new Error('Download failed');
      return res.blob();
    },
    deleteTaxAllowanceAttachment: (attachmentId, reason) =>
      apiRequest(API_ROUTES.payroll.taxAllowanceAttachment(attachmentId), { method: 'DELETE', body: { reason } }),
    // C2: year-to-date backfill seed for a mid-year go-live. Same view/edit split.
    getYtdSeed: (year) => apiRequest(withQuery(API_ROUTES.payroll.ytdSeed, { year })),
    saveYtdSeed: (year, items) => apiRequest(withQuery(API_ROUTES.payroll.ytdSeed, { year }), { method: 'PUT', body: { items } }),
    // The withholding-tax classification matrix. GET is HR+CEO (view), PUT is HR-only (edit), same
    // split as tax-allowances/ytd-seed above. The PUT body is the raw array (not wrapped in
    // { items }); mirrors PayrollController#putComponentTaxTreatments, which binds a bare
    // List<ComponentTaxTreatmentUpsertRequest>.
    getComponentTaxTreatments: (year) => apiRequest(withQuery(API_ROUTES.payroll.componentTaxTreatments, { year })),
    saveComponentTaxTreatments: (year, items) =>
      apiRequest(withQuery(API_ROUTES.payroll.componentTaxTreatments, { year }), { method: 'PUT', body: items }),
    // HR's in-progress, not-yet-processed inputs, persisted so a reload restores what was typed
    // instead of only what sits in hr.payroll_line. GET is HR+CEO (view), PUT is HR-only (edit).
    // `payload` is the same { payrollMonth, inputs } shape as preview/process. Mirrors
    // PayrollController#getInputDraft / #putInputDraft.
    //
    // Optimistic concurrency: getInputDraft's response carries a month-level `etag`
    // (PayrollService#getInputDraft/PayrollDraftETag); the caller threads it as `ifMatch` on the
    // next saveInputDraft call, which sends it as the `If-Match` header. The backend REQUIRES it
    // (428 if absent, 409 if it no longer matches); see PayrollService#saveInputDraft's javadoc.
    getInputDraft: (params) => apiRequest(withQuery(API_ROUTES.payroll.inputDraft, params)),
    saveInputDraft: (payload, { ifMatch } = {}) =>
      apiRequest(API_ROUTES.payroll.inputDraft, {
        method: 'PUT',
        body: payload,
        headers: ifMatch ? { 'If-Match': ifMatch } : {},
      }),
    // Deduction obligation tracking: กยศ / กรมบังคับคดี obligation record + remittance ledger.
    // Mirrors DeductionObligationController. Self-service /me is read-only: there is no
    // employee-facing mutation call in this group (a dispute goes to the authority, never HR).
    getMyDeductionObligations: () => apiRequest(API_ROUTES.payroll.deductionObligations.me),
    getDeductionObligations: (params) => apiRequest(withQuery(API_ROUTES.payroll.deductionObligations.list, params)),
    getDeductionObligationProgress: (id) => apiRequest(API_ROUTES.payroll.deductionObligations.progress(id)),
    createDeductionObligation: (payload) =>
      apiRequest(API_ROUTES.payroll.deductionObligations.create, { method: 'POST', body: payload }),
    updateDeductionObligation: (id, payload) =>
      apiRequest(API_ROUTES.payroll.deductionObligations.update(id), { method: 'PUT', body: payload }),
    stopDeductionObligation: (id) =>
      apiRequest(API_ROUTES.payroll.deductionObligations.stop(id), { method: 'POST' }),
    acknowledgeDeductionObligationCompletion: (id) =>
      apiRequest(API_ROUTES.payroll.deductionObligations.acknowledgeCompletion(id), { method: 'POST' }),
    overrideDeductionObligationContinue: (id, reason) =>
      apiRequest(API_ROUTES.payroll.deductionObligations.overrideContinue(id), { method: 'POST', body: { reason } }),
    clearDeductionObligationOverride: (id) =>
      apiRequest(API_ROUTES.payroll.deductionObligations.clearOverride(id), { method: 'POST' }),
    // Garnishment shortfall ledger. hr + ceo, read-only: rows are written only by
    // DeductionObligationService#recordGarnishmentShortfalls during a payroll run. Optional
    // `employeeId` / `kind` params; the server applies no LIMIT and no pagination.
    getDeductionShortfalls: (params) => apiRequest(withQuery(API_ROUTES.payroll.deductionShortfalls, params)),
    // Written-consent register. hr + ceo may read (DeductionWrittenConsentService.VIEW_ROLES); only
    // hr may write (EDIT_ROLES). Optional `employeeId` / `kind` params; the server applies no LIMIT
    // and no pagination, and orders by employee_code then deduction_kind.
    //
    // Resolves `{ items }`, a record of which deductions HR holds written employee consent for on
    // paper. It is NOT an enforcement gate: no payroll calculation reads it.
    getDeductionConsents: (params) => apiRequest(withQuery(API_ROUTES.payroll.deductionConsents, params)),
    // Upserts ONE (employeeId, deductionKind) row — the table's UNIQUE key, so re-recording the same pair
    // overwrites rather than appending (V107). The audit log carries the history; this row only ever holds the
    // current fact.
    upsertDeductionConsent: (payload) =>
      apiRequest(API_ROUTES.payroll.deductionConsents, { method: 'PUT', body: payload }),
  },
  priceImport: {
    // email/unit: the RFQ contact address and default quoting unit on price_catalog.factories (see
    // PriceImportService.listFactories).
    factories: () => apiRequest(API_ROUTES.priceImport.factories),
    // country is REQUIRED and validated against price_catalog.country (PriceImportService's
    // createFactory javadoc); a blank/unseeded country gets a clean 400. countryOther is required
    // when country is 'ZZ' (อื่นๆ) and forbidden otherwise (PriceImportService.requireValidCountryOther).
    createFactory: (name, country, countryOther, defaultCurrency, email, unit) => apiRequest(API_ROUTES.priceImport.factories, {
      method: 'POST',
      body: { name, country, countryOther, defaultCurrency, email, unit },
    }),
    // PUT /api/price-import/factories/{factoryId}: same body/validation as createFactory. 404
    // unknown id, 400 bad country, 409 duplicate name (PriceImportService.updateFactory). Omitting
    // countryOther while country stays 'ZZ' KEEPS the stored value server-side.
    updateFactory: (factoryId, name, country, countryOther, defaultCurrency, email, unit) =>
      apiRequest(API_ROUTES.priceImport.factory(factoryId), {
        method: 'PUT',
        body: { name, country, countryOther, defaultCurrency, email, unit },
      }),
    // price_catalog.country options for the add/edit factory form's country select.
    countries: () => apiRequest(API_ROUTES.priceImport.countries),
    versions: (factoryId) => apiRequest(API_ROUTES.priceImport.versions(factoryId)),
    upload: async (factoryId, file, label) => {
      const formData = new FormData();
      formData.append('factoryId', String(factoryId));
      formData.append('file', file);
      if (label) formData.append('label', label);
      const csrfToken = document.cookie.split('; ')
        .find((c) => c.startsWith('XSRF-TOKEN='))
        ?.split('=')[1];
      const res = await apiFetch(API_ROUTES.priceImport.upload, {
        method: 'POST',
        credentials: 'include',
        headers: csrfToken ? { 'X-XSRF-TOKEN': csrfToken } : {},
        body: formData,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'อัปโหลดไม่สำเร็จ');
      }
      return res.json();
    },
    uploadAndCommit: async (factoryId, file, label, thicknessFile) => {
      const formData = new FormData();
      formData.append('factoryId', String(factoryId));
      formData.append('file', file);
      if (thicknessFile) formData.append('thicknessFile', thicknessFile);
      if (label) formData.append('label', label);
      const csrfToken = document.cookie.split('; ')
        .find((c) => c.startsWith('XSRF-TOKEN='))
        ?.split('=')[1];
      const res = await apiFetch(API_ROUTES.priceImport.uploadCommit, {
        method: 'POST',
        credentials: 'include',
        headers: csrfToken ? { 'X-XSRF-TOKEN': csrfToken } : {},
        body: formData,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'อัปโหลดไม่สำเร็จ');
      }
      return res.json();
    },
    validate: (versionId) => apiRequest(API_ROUTES.priceImport.validate(versionId), { method: 'POST' }),
    staging: (versionId) => apiRequest(API_ROUTES.priceImport.staging(versionId)),
    commit: (versionId) => apiRequest(API_ROUTES.priceImport.commit(versionId), { method: 'POST' }),
    getProfile: (factoryId) => apiRequest(API_ROUTES.priceImport.profile(factoryId)),
    updateProfile: (factoryId, json) => apiRequest(API_ROUTES.priceImport.profile(factoryId), {
      method: 'PUT',
      body: JSON.parse(json),
    }),
  },
  // Mirrors PricingRequestController + PricingRequestService (pricingrequest/). Detail-shaped responses
  // (create/get/update/submit/pickup/cancel) come back wrapped as { pricingRequest }; list-shaped responses
  // (listForTicket/queue) come back as { items }.
  pricingRequests: {
    listForTicket: (ticketId) => apiRequest(API_ROUTES.pricingRequests.listForTicket(ticketId)),
    create: (ticketId, payload) => apiRequest(API_ROUTES.pricingRequests.create(ticketId), { method: 'POST', body: payload }),
    // The job's order is confirmed: opens a สั่งเพิ่ม order and creates the DRAFT there (summary.ticketId is the new order).
    createInAddOn: (ticketId, payload) => apiRequest(API_ROUTES.pricingRequests.createInAddOn(ticketId), { method: 'POST', body: payload }),
    // No job yet: the request is tied to one later with link ({ ticketId, partyId? }).
    createWithoutJob: (payload) => apiRequest(API_ROUTES.pricingRequests.createWithoutJob(), { method: 'POST', body: payload }),
    link: (id, payload) => apiRequest(API_ROUTES.pricingRequests.link(id), { method: 'POST', body: payload }),
    queue: (params) => apiRequest(API_ROUTES.pricingRequests.queue(params)),
    get: (id) => apiRequest(API_ROUTES.pricingRequests.detail(id)),
    update: (id, payload) => apiRequest(API_ROUTES.pricingRequests.detail(id), { method: 'PUT', body: payload }),
    // Import-only, and only while the request is in Import's hands. `payload` is { factoryId }: a
    // real price_catalog.factories row's id, picked from the SearchableCombobox in
    // PricingRequestDetailPage, not a free-typed name (a name that did not exactly match a master row
    // left resolved_factory_id NULL and dead-ended the factory-email/CEO-costing lookups). Fills a
    // blank factory; never re-routes a line that already has one (the service 409s), and 404s when
    // factoryId does not resolve (PricingRequestService#setItemFactory).
    setItemFactory: (id, itemId, payload) =>
      apiRequest(API_ROUTES.pricingRequests.itemFactory(id, itemId), { method: 'PUT', body: payload }),
    // Import/CEO only, IMPORT_REVIEWING / AWAITING_FACTORY_RESPONSE only. `payload` is
    // { items: [{ pricingRequestItemId, item: <PricingRequestItemRequest> }] }: existing lines are updated in place,
    // none added or removed (PricingRequestService#editItems).
    editItems: (id, payload) =>
      apiRequest(API_ROUTES.pricingRequests.items(id), { method: 'PUT', body: payload }),
    generateFactoryEmailDrafts: (id) => apiRequest(API_ROUTES.pricingRequests.factoryEmailDrafts(id), { method: 'POST' }),
    listFactoryQuotes: (id) => apiRequest(API_ROUTES.pricingRequests.factoryQuotes(id)),
    getFactoryQuote: (id) => apiRequest(API_ROUTES.pricingRequests.factoryQuote(id)),
    updateFactoryQuote: (id, payload) => apiRequest(API_ROUTES.pricingRequests.factoryQuote(id), { method: 'PUT', body: payload }),
    // "ติดต่อโรงงานแล้ว": records that import (or the CEO) already contacted the factory outside the
    // system. `payload` is `{ contactedOn: 'YYYY-MM-DD', note? }` (date required, not in the future,
    // Asia/Bangkok). DRAFT -> REQUESTED, which unlocks price entry; final (a second call is a 409,
    // there is no undo). Replaces the retired POST .../send.
    markFactoryQuoteContacted: (id, payload) => apiRequest(API_ROUTES.pricingRequests.factoryQuoteContacted(id), { method: 'POST', body: payload }),
    receiveFactoryQuote: (id, payload) => apiRequest(API_ROUTES.pricingRequests.factoryQuoteReceive(id), { method: 'POST', body: payload }),
    startFactoryNegotiation: (id, payload) => apiRequest(API_ROUTES.pricingRequests.factoryQuoteStartNegotiation(id), { method: 'POST', body: payload }),
    markFactoryQuoteReady: (id) => apiRequest(API_ROUTES.pricingRequests.factoryQuoteReady(id), { method: 'POST' }),
    markFactoryQuoteNotAvailable: (id, payload) => apiRequest(API_ROUTES.pricingRequests.factoryQuoteNotAvailable(id), { method: 'POST', body: payload }),
    createCosting: (id, payload = {}) => apiRequest(API_ROUTES.pricingRequests.costings(id), { method: 'POST', body: payload }),
    listCostings: (id) => apiRequest(API_ROUTES.pricingRequests.costings(id)),
    getCosting: (id) => apiRequest(API_ROUTES.pricingRequests.costing(id)),
    recalculateCosting: (id, payload = {}) => apiRequest(API_ROUTES.pricingRequests.costingRecalculate(id), { method: 'POST', body: payload }),
    submitCosting: (id, payload = {}) => apiRequest(API_ROUTES.pricingRequests.costingSubmit(id), { method: 'POST', body: payload }),
    // Step 3: CEO Selling Price Decision. Mirrors PricingDecisionController.
    startPricingDecision: (id, payload = {}) => apiRequest(API_ROUTES.pricingRequests.pricingDecisions(id), { method: 'POST', body: payload }),
    listPricingDecisions: (id) => apiRequest(API_ROUTES.pricingRequests.pricingDecisions(id)),
    getPricingDecisionSalesView: (id) => apiRequest(API_ROUTES.pricingRequests.pricingDecisionSalesView(id)),
    getPricingDecision: (id) => apiRequest(API_ROUTES.pricingRequests.pricingDecision(id)),
    updatePricingDecision: (id, payload) => apiRequest(API_ROUTES.pricingRequests.pricingDecision(id), { method: 'PUT', body: payload }),
    approvePricingDecision: (id, payload = {}) => apiRequest(API_ROUTES.pricingRequests.pricingDecisionApprove(id), { method: 'POST', body: payload }),
    returnPricingDecisionToImport: (id, payload) => apiRequest(API_ROUTES.pricingRequests.pricingDecisionReturnToImport(id), { method: 'POST', body: payload }),
    // "CEO owns costing". No request body: PricingDecisionController.recalculateCost takes none.
    recalculatePricingDecisionCost: (id) => apiRequest(API_ROUTES.pricingRequests.pricingDecisionRecalculateCost(id), { method: 'POST' }),
    overridePricingDecisionItemCost: (decisionId, itemId, payload) =>
      apiRequest(API_ROUTES.pricingRequests.pricingDecisionItemCostOverride(decisionId, itemId), { method: 'PUT', body: payload }),
    // CEO price-review fixes. Each returns { decision }; the first two recalculate cost server-side.
    repointFactoryQuote: (id, quoteId, payload) =>
      apiRequest(API_ROUTES.pricingRequests.factoryQuoteFactory(id, quoteId), { method: 'PUT', body: payload }),
    setItemOriginCountry: (id, itemId, payload) =>
      apiRequest(API_ROUTES.pricingRequests.itemOriginCountry(id, itemId), { method: 'PUT', body: payload }),
    renameItem: (id, itemId, payload) =>
      apiRequest(API_ROUTES.pricingRequests.itemName(id, itemId), { method: 'PUT', body: payload }),
    // payload { freightThb } - THB total for a line the freight table has no band for; null clears it.
    setItemFreight: (id, itemId, payload) =>
      apiRequest(API_ROUTES.pricingRequests.itemFreight(id, itemId), { method: 'PUT', body: payload }),
    // V152 (V109 engine wiring). No request body arity beyond { productType } — null clears it.
    overridePricingDecisionItemProductType: (decisionId, itemId, payload) =>
      apiRequest(API_ROUTES.pricingRequests.pricingDecisionItemProductTypeOverride(decisionId, itemId), { method: 'PUT', body: payload }),
    // Step 4: Customer Quotation Generation and Issuance. Mirrors CustomerQuotationController.
    createCustomerQuotation: (id, payload = {}) => apiRequest(API_ROUTES.pricingRequests.customerQuotations(id), { method: 'POST', body: payload }),
    listCustomerQuotations: (id) => apiRequest(API_ROUTES.pricingRequests.customerQuotations(id)),
    getCustomerQuotation: (id) => apiRequest(API_ROUTES.pricingRequests.customerQuotation(id)),
    updateCustomerQuotation: (id, payload) => apiRequest(API_ROUTES.pricingRequests.customerQuotation(id), { method: 'PUT', body: payload }),
    previewCustomerQuotation: (id) => apiRequest(API_ROUTES.pricingRequests.customerQuotationPreview(id), { method: 'POST' }),
    issueCustomerQuotation: (id, payload = {}) => apiRequest(API_ROUTES.pricingRequests.customerQuotationIssue(id), { method: 'POST', body: payload }),
    cancelCustomerQuotation: (id, payload = {}) => apiRequest(API_ROUTES.pricingRequests.customerQuotationCancel(id), { method: 'POST', body: payload }),
    createCustomerQuotationRevision: (id, payload = {}) => apiRequest(API_ROUTES.pricingRequests.customerQuotationRevisions(id), { method: 'POST', body: payload }),
    // Step 5: Customer Decision and Commercial Revisions. Mirrors CustomerQuotationController.recordOutcome.
    recordCustomerQuotationOutcome: (id, payload = {}) => apiRequest(API_ROUTES.pricingRequests.customerQuotationOutcome(id), { method: 'POST', body: payload }),
    // CEO discount-approval workflow. Mirrors DiscountApprovalController.
    listDiscountApprovalsForQuotation: (quotationId) => apiRequest(API_ROUTES.pricingRequests.discountApprovalsForQuotation(quotationId)),
    approveDiscountApproval: (id) => apiRequest(API_ROUTES.pricingRequests.discountApprovalApprove(id), { method: 'POST' }),
    rejectDiscountApproval: (id, payload) => apiRequest(API_ROUTES.pricingRequests.discountApprovalReject(id), { method: 'POST', body: payload }),
    // Step 6: Deposit, Payment, and Order Confirmation. Mirrors OrderConfirmationController.
    confirmOrder: (id, payload = {}) => apiRequest(API_ROUTES.pricingRequests.confirmOrder(id), { method: 'POST', body: payload }),
    createDepositNoticeFromQuotation: (id, payload = {}) => apiRequest(API_ROUTES.pricingRequests.depositNoticeFromQuotation(id), { method: 'POST', body: payload }),
    downloadCustomerQuotationPdf: async (id) => {
      const res = await apiFetch(API_ROUTES.pricingRequests.customerQuotationFile(id, 'pdf'), { credentials: 'include' });
      if (!res.ok) throw new Error('Download failed');
      return res.blob();
    },
    downloadCustomerQuotationXlsx: async (id) => {
      const res = await apiFetch(API_ROUTES.pricingRequests.customerQuotationFile(id, 'xlsx'), { credentials: 'include' });
      if (!res.ok) throw new Error('Download failed');
      return res.blob();
    },
    submit: (id) => apiRequest(API_ROUTES.pricingRequests.submit(id), { method: 'POST' }),
    pickup: (id) => apiRequest(API_ROUTES.pricingRequests.pickup(id), { method: 'POST' }),
    createCustomerChangeRevision: (id, payload) => apiRequest(API_ROUTES.pricingRequests.customerChangeRevision(id), { method: 'POST', body: payload }),
    uploadFactoryQuoteAttachment: async (id, file) => {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch(API_ROUTES.pricingRequests.factoryQuoteAttachments(id), {
        method: 'POST',
        credentials: 'include',
        headers: csrfHeaders('POST'),
        body: formData,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'อัปโหลดไม่สำเร็จ');
      }
      return res.json();
    },
    factoryQuoteAttachmentUrl: (id) => API_ROUTES.pricingRequests.factoryQuoteAttachmentFile(id),
    deleteFactoryQuoteAttachment: (id, reason) => apiRequest(
      `${API_ROUTES.pricingRequests.factoryQuoteAttachment(id)}${reason ? `?reason=${encodeURIComponent(reason)}` : ''}`,
      { method: 'DELETE' },
    ),
    cancel: (id, payload) => apiRequest(API_ROUTES.pricingRequests.cancel(id), { method: 'POST', body: payload }),
    // Sales-level supporting attachments on the Pricing Request itself (V69, review remediation COMMIT 4) —
    // distinct from the raw factory-quote attachments above.
    uploadAttachment: async (id, file) => {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch(API_ROUTES.pricingRequests.attachments(id), {
        method: 'POST',
        credentials: 'include',
        headers: csrfHeaders('POST'),
        body: formData,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'อัปโหลดไม่สำเร็จ');
      }
      return res.json();
    },
    listAttachments: (id) => apiRequest(API_ROUTES.pricingRequests.attachments(id)),
    attachmentUrl: (id) => API_ROUTES.pricingRequests.attachmentFile(id),
    deleteAttachment: (id) => apiRequest(API_ROUTES.pricingRequests.attachment(id), { method: 'DELETE' }),
    setAttachmentIncludeInFactoryEmail: (id, includeInFactoryEmail) => apiRequest(
      API_ROUTES.pricingRequests.attachmentIncludeInFactoryEmail(id),
      { method: 'PUT', body: { includeInFactoryEmail } },
    ),
  },
  // Quotation v2 — direct deal quotation (QUOTATION-V2-PLAN.md). Mirrors
  // th.co.glr.hr.dealquotation.DealQuotationController.
  dealQuotations: {
    listForTicket: (ticketId) => apiRequest(API_ROUTES.dealQuotations.listForTicket(ticketId)),
    list: (params) => apiRequest(API_ROUTES.dealQuotations.list(params)),
    // `{ all, pendingApproval, needsRework, cancelled, approved }`: DealQuotationCountsDto itself,
    // BARE, with no `{ counts: ... }` envelope (DealQuotationController#counts returns the record
    // directly, unlike its wrapping neighbours). Scoped exactly like list() above. Scope is the
    // caller's session; optional `{ from }` (YYYY-MM-DD) keeps quotations dated on/after it.
    counts: ({ from } = {}) => apiRequest(from ? `${API_ROUTES.dealQuotations.counts}?from=${encodeURIComponent(from)}` : API_ROUTES.dealQuotations.counts),
    // The ผู้พิมพ์/พนักงานขาย print-name selector options: the union of active sales-division
    // employees and can_create_quotation grant holders. `{ items: [{ id, name }] }`, same
    // CommissionRepOptionDto shape as the commission rep picker.
    displayNameOptions: () => apiRequest(API_ROUTES.dealQuotations.displayNameOptions),
    get: (id) => apiRequest(API_ROUTES.dealQuotations.detail(id)),
    create: (ticketId, payload) => apiRequest(API_ROUTES.dealQuotations.create(ticketId), { method: 'POST', body: payload }),
    // No request body: everything is derived server-side from the pricing request and its
    // CEO-approved decision.
    createFromPricingRequest: (pricingRequestId) => apiRequest(
      API_ROUTES.dealQuotations.createFromPricingRequest(pricingRequestId), { method: 'POST' },
    ),
    // Read-only GET. { quotation: null } when this PR has no new-engine quotation yet (not a 404:
    // "none yet" is the normal state, not an error).
    findForPricingRequest: (pricingRequestId) => apiRequest(
      API_ROUTES.dealQuotations.findForPricingRequest(pricingRequestId),
    ),
    update: (id, payload) => apiRequest(API_ROUTES.dealQuotations.detail(id), { method: 'PUT', body: payload }),
    // Stateless preview: the same calc the server applies on save, run against one item input with
    // nothing persisted. Debounced 300ms by the editor; see QuotationEditorPage.jsx.
    // `?documentLanguage=` so the preview prints in the document's language; omitted (null/'') means TH.
    calculateLine: (payload, documentLanguage) => apiRequest(
      withQuery(API_ROUTES.dealQuotations.calculateLine, { documentLanguage }), { method: 'POST', body: payload },
    ),
    submit: (id, payload = {}) => apiRequest(API_ROUTES.dealQuotations.submit(id), { method: 'POST', body: payload }),
    approve: (id, payload = {}) => apiRequest(API_ROUTES.dealQuotations.approve(id), { method: 'POST', body: payload }),
    reject: (id, payload) => apiRequest(API_ROUTES.dealQuotations.reject(id), { method: 'POST', body: payload }),
    // Records what the customer said about an ISSUED PRICING_REQUEST-origin quotation. `outcome` is
    // one of ACCEPTED/REJECTED/REVISION_REQUESTED (mirrors CustomerQuotationController's identical
    // legacy endpoint at pricingRequests.recordCustomerQuotationOutcome). ACCEPTED transitions the
    // pricing request to QUOTATION_ACCEPTED; "only one finalized quotation per deal, across both
    // คำขอราคา origins" is enforced server-side, not here.
    recordOutcome: (id, payload) => apiRequest(API_ROUTES.dealQuotations.outcome(id), { method: 'POST', body: payload }),
    createRevision: (id, payload = {}) => apiRequest(API_ROUTES.dealQuotations.revisions(id), { method: 'POST', body: payload }),
    // "สร้างจากใบเดิม" / สั่งเหมือนเดิม: clone an APPROVED quotation into a new, independent DRAFT.
    // The source stays APPROVED; see DealQuotationService#createReorder.
    // Add-on orders only: the approved lines this order may reuse at their approved price.
    reusableApprovedItems: (ticketId) => apiRequest(API_ROUTES.tickets.reusableApprovedItems(ticketId)),
    createReorder: (id, payload = {}) => apiRequest(API_ROUTES.dealQuotations.reorders(id), { method: 'POST', body: payload }),
    // "สร้างดีลจากใบเสนอราคา". No request body. Responds
    // `{ result: { ticketId, ticket: TicketSummaryDto, quotation: DealQuotationDto } }`
    // (DealQuotationDtos.PromoteToDealResultDto). Idempotent server-side: a replay on an
    // already-promoted deal returns the same shape. See DealQuotationService#promoteToDeal.
    promoteToDeal: (id) => apiRequest(API_ROUTES.dealQuotations.promoteToDeal(id), { method: 'POST' }),
    // Undo of the above; body `{ reason? }` (optional, <= 500 chars). Same `{ result }` shape; a replay answers 200.
    undoConfirmOrder: (id, payload = {}) => apiRequest(API_ROUTES.dealQuotations.undoConfirmOrder(id), { method: 'POST', body: payload }),
    cancel: (id, payload = {}) => apiRequest(API_ROUTES.dealQuotations.cancel(id), { method: 'POST', body: payload }),
    // No request body: everything is rebuilt server-side from the same approved decision item.
    restoreRemovedItem: (id, pricingDecisionItemId) => apiRequest(
      API_ROUTES.dealQuotations.restoreRemovedItem(id, pricingDecisionItemId), { method: 'POST' },
    ),
    // The files attached to a quotation (เอกสารแนบ). Mirrors
    // th.co.glr.hr.dealquotation.DealQuotationAttachmentController. `{ items }` lists the
    // quotation's own files and then those of the documents it revises (`inherited: true`).
    listAttachments: (id) => apiRequest(API_ROUTES.dealQuotations.attachments(id)),
    // A raw fetch, because the body is FormData. apiRequest would have added the CSRF header, so
    // this adds it itself (hrApi.uploadCsrf.test.js fails if it ever stops).
    uploadAttachment: async (id, file) => {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch(API_ROUTES.dealQuotations.attachments(id), {
        method: 'POST',
        credentials: 'include',
        headers: csrfHeaders('POST'),
        body: formData,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message || 'แนบเอกสารไม่สำเร็จ');
      }
      return res.json();
    },
    deleteAttachment: (attachmentId) => apiRequest(
      API_ROUTES.dealQuotations.attachment(attachmentId), { method: 'DELETE' },
    ),
    // A link's address, not a request. The server answers it as a download.
    attachmentUrl: (attachmentId) => API_ROUTES.dealQuotations.attachmentFile(attachmentId),
    downloadPdf: async (id) => {
      const res = await apiFetch(API_ROUTES.dealQuotations.file(id, 'pdf'), { credentials: 'include' });
      if (!res.ok) throw new Error('Download failed');
      return res.blob();
    },
    // The quotation as clean text for the "คัดลอกข้อมูล" button (same render model as the PDF).
    downloadText: async (id) => {
      const res = await apiFetch(API_ROUTES.dealQuotations.file(id, 'text'), { credentials: 'include' });
      if (!res.ok) throw new Error('Download failed');
      return res.text();
    },
    downloadXlsx: async (id) => {
      const res = await apiFetch(API_ROUTES.dealQuotations.file(id, 'xlsx'), { credentials: 'include' });
      if (!res.ok) throw new Error('Download failed');
      return res.blob();
    },
  },
};
