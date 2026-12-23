export const thaiMonths = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

export function formatThaiDate(value) {
  if (!value) return '-';
  // A bare "YYYY-MM-DD" is read as local midnight: as UTC midnight it shows a day early west of UTC.
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
  if (Number.isNaN(date.getTime())) return '-';
  return `${date.getDate()} ${thaiMonths[date.getMonth()]} ${date.getFullYear() + 543}`;
}

// A d/m/20yy or 20yy-mm-dd that is not part of a longer run of digits or slashes. The character before is captured, not a
// lookbehind: Safari before 16.4 cannot parse one, and the whole bundle would fail to load.
const NOTE_DATE = /(^|[^\d/])(?:(\d{1,2})\/(\d{1,2})\/(20\d{2})|(20\d{2})-(\d{2})-(\d{2}))(?![\d/])/g;

/**
 * For the free-text "กำหนดวันที่ต้องการของ" note, on screen only: every complete CE date in it shows as a Thai date;
 * all other text is returned as typed.
 */
export function formatDateNote(note) {
  if (!note) return note;
  return note.replace(NOTE_DATE, (found, before, day, month, year, isoYear, isoMonth, isoDay) => {
    const iso = `${year ?? isoYear}-${(month ?? isoMonth).padStart(2, '0')}-${(day ?? isoDay).padStart(2, '0')}`;
    const date = new Date(`${iso}T00:00:00Z`);
    // Rejects a day the month does not have, which Date would roll into the next one.
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso) return found;
    return before + formatThaiDate(iso);
  });
}

/** "21 ธ.ค. 2569 10:42", in Bangkok time. */
export function formatThaiDateTime(value) {
  if (!value || Number.isNaN(new Date(value).getTime())) return '-';
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date(value));
  return `${formatThaiDate(`${day}T12:00:00`)} ${formatBangkokTime(value)}`;
}

// Buddhist-era month/year for an `<input type="month">` value ("YYYY-MM"); display only.
// Parses the string directly: `new Date("YYYY-MM")` is UTC midnight and can roll to the wrong
// local month near a timezone boundary.
//
// Not named `formatThaiMonthYear`: specialMoneyRules.js exports a different function of that name
// (takes a `Date`), and a mistaken import would silently return '-'.
function monthYearFrom(value, monthNames) {
  const match = /^(\d{4})-(\d{2})$/.exec(value || '');
  const monthIndex = match ? Number(match[2]) - 1 : -1;
  if (monthIndex < 0 || monthIndex > 11) return '-';
  return `${monthNames[monthIndex]} ${Number(match[1]) + 543}`;
}

export function formatThaiMonthYearFromMonthInputValue(value) {
  return monthYearFrom(value, thaiMonths);
}

export const thaiMonthsLong = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];

// Full month name + BE year for a "YYYY-MM" value ("พฤศจิกายน 2569"); '-' when it is not one.
export function formatThaiMonthYearLongFromMonthInputValue(value) {
  return monthYearFrom(value, thaiMonthsLong);
}

export function formatShortDate(value) {
  if (!value) return '-';
  // A bare "YYYY-MM-DD" is parsed directly: `new Date(value)` reads it as UTC midnight, which rolls
  // to the previous day west of UTC. A full ISO datetime (a real instant) falls through to
  // `new Date()`, where reading it back in local time is correct.
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (dateOnly) {
    const [, year, month, day] = dateOnly;
    const monthIndex = Number(month) - 1;
    if (monthIndex < 0 || monthIndex > 11) return '-';
    return `${day}/${month}/${Number(year) + 543}`;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}/${date.getFullYear() + 543}`;
}

/** Canonical address formatter; do not re-add a page-local version. `currentAddress` is four separate fields
 * (line1/district/province/postalCode), and rendering only `line1` silently dropped the district, province and
 * postcode. */
export function formatAddress(address) {
  if (!address) return '-';
  const parts = [address.line1, address.district, address.province, address.postalCode]
    .map((part) => (typeof part === 'string' ? part.trim() : part))
    .filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : '-';
}

/** Thai names of a payment receipt's kind; the one copy every payment surface reads. */
export const PAYMENT_KIND_LABEL = { DEPOSIT: 'มัดจำ', BALANCE: 'ส่วนที่เหลือ', ADJUSTMENT: 'ปรับปรุงยอด/คืนเงิน' };

export function formatMoney(value) {
  if (value === null || value === undefined || value === '') return '-';
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '-';
  return `฿${amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

// Thai honorifics a stored name may already carry — either the employee master's `nameTh` (title_id-derived,
// e.g. "นายสมชาย ใจดี") or a free-text `user.name` seeded with one baked in (e.g. "คุณสมหมาย ขายดี").
const THAI_HONORIFICS = ['นางสาว', 'นาง', 'นาย', 'ดร.', 'คุณ'];

// Prepends "คุณ" unless `name` already starts with a Thai honorific; stored names are
// inconsistent (some already carry "คุณ", `employee.nameTh` bakes in นาย/นาง/นางสาว).
export function greetingName(name) {
  const trimmed = (name ?? '').trim();
  if (!trimmed) return '';
  return THAI_HONORIFICS.some((title) => trimmed.startsWith(title)) ? trimmed : `คุณ${trimmed}`;
}

/** The server's initials, unless it built them from the "-" it stores for a blank English name. */
export function employeeInitials(employee, name) {
  return employee?.initials && employee.initials !== '-' ? employee.initials : initialsFromName(name || employee?.nameTh);
}

export function initialsFromName(name = '') {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase() || 'GL';
}

// Login-topbar role badge (AppShell.jsx). Canonical source; do not re-add a page-local map for it elsewhere.
// ROLE_LABEL_KEYS backs the same digest guard as the other *_LABEL_KEYS exports in this file.
const ROLE_LABELS = {
  hr: 'HR',
  employee: 'EMPLOYEE',
  sales: 'SALES',
  sales_manager: 'SALES MANAGER',
  import: 'IMPORT',
  warehouse: 'WAREHOUSE',
  qc: 'QC',
  ceo: 'CEO',
  // AC-ฝ่ายบัญชี division (DivisionAccessPolicy.roleFor).
  account: 'ฝ่ายบัญชี',
  // No `admin` entry: no role derivation or login path ever assigns it.
};
export const ROLE_LABEL_KEYS = Object.keys(ROLE_LABELS);

// What the person is shown as: operator is a display identity layered over the permission role.
export function displayRole(user) {
  return user?.operator ? 'operator' : user?.role;
}

/** The label under the product name. Display only: a QC person the portal treats as a sales rep (by their quotation grant)
 * still reads as QC. */
export function headerRoleLabel(user, employee) {
  if (user?.role === 'sales' && !user.operator && employee?.divisionTh?.startsWith('QC')) return 'QC';
  return roleLabel(displayRole(user));
}

export function roleLabel(role) {
  return ROLE_LABELS[role] ?? role?.toUpperCase() ?? '-';
}

// Mirrors TicketStatus.VALUES (backend ticket/TicketStatus.java). Key coverage against the backend is guarded
// both ways by utils/statusCatalog.test.js; TICKET_STATUS_LABEL_KEYS exists only so that guard can enumerate
// this map's keys without a second hand-typed copy of them.
const TICKET_STATUS_LABELS = {
  draft:            { label: 'แบบร่าง',          tone: 'neutral' },
  submitted:        { label: 'รอฝ่ายนำเข้ารับเรื่อง', tone: 'warning' },
  in_review:        { label: 'กำลังดำเนินการ',    tone: 'info' },
  price_proposed:   { label: 'รอการอนุมัติ',      tone: 'warning' },
  approved:         { label: 'อนุมัติแล้ว',       tone: 'success' },
  rejected:         { label: 'ตีกลับ',            tone: 'danger' },
  quotation_issued: { label: 'ออกใบเสนอราคาแล้ว', tone: 'success' },
  document_issued:  { label: 'ออกใบแจ้งยอดแล้ว',  tone: 'success' },
  closed:           { label: 'ปิดแล้ว',           tone: 'neutral' },
  cancelled:        { label: 'ยกเลิกแล้ว',        tone: 'danger' },
};
export const TICKET_STATUS_LABEL_KEYS = Object.keys(TICKET_STATUS_LABELS);

export function ticketStatusLabel(status) {
  return TICKET_STATUS_LABELS[status] ?? { label: status, tone: 'neutral' };
}

// PricingRequest status -> StatusBadge tone (commit 6). Canonical source; do not re-add a page-local map for
// pricing-request status elsewhere. Status order/gates live in features/pricingRequests/pricingRequestMeta.js.
const PRICING_REQUEST_STATUS_LABELS = {
    DRAFT: { label: 'แบบร่าง', tone: 'neutral' },
    SUBMITTED: { label: 'รอฝ่ายนำเข้ารับเรื่อง', tone: 'warning' },
    // Import has three stages: รับเรื่อง -> เจรจาราคากับโรงงาน -> รอ CEO อนุมัติราคา.
    IMPORT_REVIEWING: { label: 'รับเรื่อง', tone: 'info' },
    // COSTING_IN_PROGRESS is kept on purpose, with the same label and tone: rows can still hold it
    // between deploying this code and the migration running, and historical pricing_request_event
    // rows keep it. Without the entry such a row falls through to the raw enum string below.
    AWAITING_FACTORY_RESPONSE: { label: 'เจรจาราคากับโรงงาน', tone: 'info' },
    COSTING_IN_PROGRESS: { label: 'เจรจาราคากับโรงงาน', tone: 'info' },
    // Tone follows SUBMITTED (waiting on someone), not 'success', which would paint a pending
    // approval green.
    READY_FOR_CEO_REVIEW: { label: 'รอ CEO อนุมัติราคา', tone: 'warning' },
    // Step 3 (CEO Selling Price Decision).
    CEO_REVIEWING: { label: 'CEO กำลังพิจารณาราคาขาย', tone: 'info' },
    APPROVED_FOR_QUOTATION: { label: 'อนุมัติราคาขายแล้ว', tone: 'success' },
    // Retired status, kept only because the frontend can deploy against a backend that still writes
    // it before the migration has run. Without the entry such a row falls through to the raw enum
    // string below. Callers pass a request's own status, never an event's.
    COSTING_REVISION_REQUIRED: { label: 'CEO ตีกลับให้แก้ไขต้นทุน', tone: 'danger' },
    // QUOTATION_ISSUED would otherwise fall back to the raw status string.
    QUOTATION_ISSUED: { label: 'ออกใบเสนอราคาลูกค้าแล้ว', tone: 'success' },
    QUOTATION_ACCEPTED: { label: 'ลูกค้ายอมรับใบเสนอราคาแล้ว', tone: 'success' },
    // Retired by V140 along with the ขอข้อมูลเพิ่มเติม feature. Kept for the same two reasons as
    // COSTING_IN_PROGRESS above — the deploy-before-migration window, and historical event rows — not because
    // anything can still reach this status.
    MORE_INFO_REQUIRED: { label: 'รอข้อมูลเพิ่มเติม', tone: 'warning' },
    SUPERSEDED: { label: 'ถูกแทนที่แล้ว', tone: 'neutral' },
    CANCELLED: { label: 'ยกเลิกแล้ว', tone: 'danger' },
};
export const PRICING_REQUEST_STATUS_LABEL_KEYS = Object.keys(PRICING_REQUEST_STATUS_LABELS);

export function pricingRequestStatusLabel(status) {
  return PRICING_REQUEST_STATUS_LABELS[status] ?? { label: status || '-', tone: 'neutral' };
}

// Mirrors FactoryQuoteStatus.VALUES (backend factoryquote/FactoryQuoteStatus.java). Key coverage guarded both
// ways by utils/statusCatalog.test.js.
const FACTORY_QUOTE_STATUS_LABELS = {
    DRAFT: { label: 'ร่างอีเมลถึงโรงงาน', tone: 'neutral' },
    REQUESTED: { label: 'ส่งขอราคาแล้ว', tone: 'warning' },
    RESPONSE_RECEIVED: { label: 'ได้รับราคาโรงงานแล้ว', tone: 'info' },
    NEGOTIATING: { label: 'กำลังเจรจา', tone: 'warning' },
    // The constant's name is a fossil: costing moved to the CEO, so there is no costing step for a
    // quote to be "ready for". The label is "รอ CEO อนุมัติราคา", one wording for this state across
    // the app. Label text is not pinned by the status-catalog guard, only the status keys.
    READY_FOR_COSTING: { label: 'รอ CEO อนุมัติราคา', tone: 'success' },
    CANCELLED: { label: 'ยกเลิกแล้ว', tone: 'danger' },
    // Both were missing (flagged by statusCatalog.test.js's KNOWN_UNLABELLED list).
    // SUPERSEDED is ordinary history (neutral, not danger): every revised factory quote supersedes
    // the previous one and quote history renders unfiltered through this function.
    SUPERSEDED: { label: 'รอบเก่า', tone: 'neutral' },
    // danger, matching CANCELLED: for THIS factory the line is a dead end and Import has to source it elsewhere.
    // Names the factory rather than the item ("ไม่มีสินค้า" alone) because several factories are usually asked and
    // only one declines.
    NOT_AVAILABLE: { label: 'โรงงานไม่มีสินค้า', tone: 'danger' },
};
export const FACTORY_QUOTE_STATUS_LABEL_KEYS = Object.keys(FACTORY_QUOTE_STATUS_LABELS);

export function factoryQuoteStatusLabel(status) {
  return FACTORY_QUOTE_STATUS_LABELS[status] ?? { label: status || '-', tone: 'neutral' };
}

// Formats costing status only; per-line override staleness is displayed separately.
export function pricingCostingStatusLabel(status) {
  const map = {
    DRAFT: { label: 'ร่างต้นทุน', tone: 'neutral' },
    CALCULATED: { label: 'คำนวณแล้ว', tone: 'warning' },
    SUBMITTED: { label: 'ส่งให้ CEO แล้ว', tone: 'success' },
    CANCELLED: { label: 'ยกเลิกแล้ว', tone: 'danger' },
  };
  return map[status] ?? { label: status || '-', tone: 'neutral' };
}

// Mirrors PricingDecisionStatus (backend pricingdecision/PricingDecisionStatus.java) — that class declares no
// aggregating VALUES/VALID field, so the guard reflects every public static final String it declares directly
// (all four genuinely are members; see StatusCatalogContractTest).
const PRICING_DECISION_STATUS_LABELS = {
  DRAFT: { label: 'รอพิจารณา', tone: 'warning' },
  APPROVED: { label: 'อนุมัติแล้ว', tone: 'success' },
  RETURNED: { label: 'ตีกลับให้แก้ไข', tone: 'danger' },
  SUPERSEDED: { label: 'ถูกแทนที่แล้ว', tone: 'neutral' },
};
export const PRICING_DECISION_STATUS_LABEL_KEYS = Object.keys(PRICING_DECISION_STATUS_LABELS);

export function pricingDecisionStatusLabel(status) {
  return PRICING_DECISION_STATUS_LABELS[status] ?? { label: status || '-', tone: 'neutral' };
}

// Mirrors Priority.VALID (backend ticket/Priority.java) — that class names its canonical set VALID rather than
// VALUES, and separately declares a DEFAULT alias (= NORMAL) with no vocabulary of its own; the backend digest
// reads VALID specifically to sidestep it.
const TICKET_PRIORITY_LABELS = {
  LOW:    { label: 'ต่ำ',   tone: 'neutral' },
  NORMAL: { label: 'กลาง',  tone: 'warning' },
  HIGH:   { label: 'สูง',   tone: 'danger' },
};
export const TICKET_PRIORITY_LABEL_KEYS = Object.keys(TICKET_PRIORITY_LABELS);

export function ticketPriorityLabel(priority) {
  return TICKET_PRIORITY_LABELS[priority] ?? { label: priority, tone: 'neutral' };
}

// "Who this is waiting on" -- rendered BESIDE a รออนุมัติ/pending status badge (leave/overtime/
// special-money), never baked into leaveStatusLabel/overtimeStatusLabel/specialMoneyStatusLabel themselves
// (those stay shared, domain-status -> {label, tone} only).
const PENDING_APPROVER_ROLE_LABELS = {
  hr: 'ฝ่ายบุคคล',
  manager: 'ผู้จัดการ',
  ceo: 'CEO',
};

export function pendingApproverText(role, name) {
  if (!role) return null;
  const roleLabel = PENDING_APPROVER_ROLE_LABELS[role] || role.toUpperCase();
  // No name: either the backend never resolved one (e.g. more than one active person holds a generic role -- see
  // LeaveRepository/OvertimeRepository/SpecialMoneyRepository's resolvePendingApproverName ambiguity handling)
  // or this role never carries one.
  return name ? `${roleLabel} (${greetingName(name)})` : roleLabel;
}

export function requestStatus(status) {
  const map = {
    pending: { label: 'รออนุมัติ', tone: 'warning' },
    approved: { label: 'อนุมัติแล้ว', tone: 'success' },
    rejected: { label: 'ปฏิเสธแล้ว', tone: 'danger' },
  };
  return map[status] ?? { label: status, tone: 'neutral' };
}

// Commission approval status -> StatusBadge tone. Canonical source; do not re-add a page-local
// `statusInfo`/map for commission status elsewhere.
const COMMISSION_STATUS_LABELS = {
  SUBMITTED: { label: 'รอผู้จัดการ', tone: 'warning' },
  MANAGER_APPROVED: { label: 'รอ CEO', tone: 'info' },
  APPROVED: { label: 'อนุมัติแล้ว', tone: 'success' },
  REJECTED: { label: 'ปฏิเสธแล้ว', tone: 'danger' },
  VOID: { label: 'ยกเลิก', tone: 'danger' },
};
export const COMMISSION_STATUS_LABEL_KEYS = Object.keys(COMMISSION_STATUS_LABELS);

export function commissionStatusLabel(status) {
  return COMMISSION_STATUS_LABELS[status] ?? { label: status, tone: 'neutral' };
}

// Overtime approval status -> StatusBadge tone. Canonical source; do not re-add a page-local map.
//
// `pendingApproverRole` is an optional second argument: SUBMITTED rows that OvertimeService routes
// straight to the CEO (manager-less ฝ่าย, or the requester is a ผู้จัดการ) must not read
// 'รอผู้จัดการ'. The caller says which route this row took (see
// OvertimeRepository#resolvePendingApproverRole).
// Mirrors OvertimeStatus (a Java enum, so the backend digest reads it via getEnumConstants()).
// See StatusCatalogContractTest.
const OVERTIME_STATUS_LABELS = {
  SUBMITTED: { label: 'รอผู้จัดการ', tone: 'warning' },
  MANAGER_APPROVED: { label: 'รอ CEO', tone: 'info' },
  APPROVED: { label: 'อนุมัติแล้ว', tone: 'success' },
  REJECTED: { label: 'ปฏิเสธแล้ว', tone: 'danger' },
  CANCELLED: { label: 'ยกเลิกแล้ว', tone: 'neutral' },
};
export const OVERTIME_STATUS_LABEL_KEYS = Object.keys(OVERTIME_STATUS_LABELS);

export function overtimeStatusLabel(status, pendingApproverRole) {
  if (status === 'SUBMITTED' && pendingApproverRole === 'ceo') {
    // Same as MANAGER_APPROVED below: the CEO holds it now.
    return { label: 'รอ CEO', tone: 'info' };
  }
  return OVERTIME_STATUS_LABELS[status] ?? { label: status || '-', tone: 'neutral' };
}

// Attendance-correction request status -> StatusBadge tone. Single CEO-only stage, same shape as
// special-money's status set (no MANAGER_APPROVED — there is no manager stage at all here).
const ATTENDANCE_CORRECTION_STATUS_LABELS = {
  SUBMITTED: { label: 'รอ CEO', tone: 'warning' },
  APPROVED: { label: 'อนุมัติแล้ว', tone: 'success' },
  REJECTED: { label: 'ปฏิเสธแล้ว', tone: 'danger' },
  CANCELLED: { label: 'ยกเลิกแล้ว', tone: 'neutral' },
};
export const ATTENDANCE_CORRECTION_STATUS_LABEL_KEYS = Object.keys(ATTENDANCE_CORRECTION_STATUS_LABELS);

export function attendanceCorrectionStatusLabel(status) {
  return ATTENDANCE_CORRECTION_STATUS_LABELS[status] ?? { label: status || '-', tone: 'neutral' };
}

// Special-money (welfare) request status -> StatusBadge tone. Canonical source; do not re-add a
// page-local map.
//
// Welfare is single-stage: every request goes straight to the CEO, so `SUBMITTED` is "waiting for
// the CEO". `MANAGER_APPROVED` is retained because `SpecialMoneyStatus` and the `chk_smr_status`
// constraint still carry it and old rows exist; it is not reachable for new requests and reads the
// same to the employee.
// Mirrors SpecialMoneyStatus (a Java enum), see OVERTIME_STATUS_LABELS above.
//
// SPECIAL_MONEY_STATUSES derives from the labels object so the two cannot drift.
const SPECIAL_MONEY_STATUS_LABELS = {
  SUBMITTED: { label: 'รอ CEO อนุมัติ', tone: 'warning' },
  MANAGER_APPROVED: { label: 'รอ CEO อนุมัติ (คำขอเดิม)', tone: 'warning' },
  APPROVED: { label: 'อนุมัติแล้ว', tone: 'success' },
  REJECTED: { label: 'ปฏิเสธ', tone: 'danger' },
  CANCELLED: { label: 'ยกเลิก', tone: 'neutral' },
};
export const SPECIAL_MONEY_STATUSES = Object.keys(SPECIAL_MONEY_STATUS_LABELS);

export function specialMoneyStatusLabel(status) {
  return SPECIAL_MONEY_STATUS_LABELS[status] ?? { label: status || '-', tone: 'neutral' };
}

// Leave request status -> StatusBadge tone. Canonical source; do not re-add a page-local `statusInfo`/map for
// leave status elsewhere. Mirrors LeaveStatus (backend leave/LeaveStatus.java), a Java enum — see
// OVERTIME_STATUS_LABELS's comment above for why that changes the extraction strategy.
const LEAVE_STATUS_LABELS = {
    SUBMITTED: { label: 'รออนุมัติ', tone: 'warning' },
    APPROVED: { label: 'อนุมัติแล้ว', tone: 'success' },
    REJECTED: { label: 'ปฏิเสธแล้ว', tone: 'danger' },
    CANCELLED: { label: 'ยกเลิกแล้ว', tone: 'neutral' },
    AUTO_REJECTED: { label: 'โควตาไม่พอ', tone: 'danger' },
};
export const LEAVE_STATUS_LABEL_KEYS = Object.keys(LEAVE_STATUS_LABELS);

export function leaveStatusLabel(status) {
  return LEAVE_STATUS_LABELS[status] ?? { label: status || '-', tone: 'neutral' };
}

// Project sales-pipeline stage -> StatusBadge tone.
//
// Canonical source for the WORDING; stage order, phases, gates and the auto-advance flag come
// from GET /api/meta/deal-stages (see features/tickets/stageCatalog.js).
//
// Completeness against the backend's stage list is enforced at runtime by stageMeta.js's
// assertStageLabelsComplete and at build time by features/tickets/stageCatalog.test.js, which
// reads DealStage.java.
const DEAL_STAGE_LABELS = {
  LEAD_APPROACH:       { label: 'เข้าถึงเจ้าของ/ผู้ออกแบบโครงการ', tone: 'neutral' },
  PRESENTATION:        { label: 'นำเสนอสินค้า', tone: 'info' },
  SPEC_APPROVED:       { label: 'ผู้ออกแบบอนุมัติสเปค', tone: 'info' },
  // The designer stage no longer covers "เจ้าของ" (the owner has their own stage below).
  QUOTE_DESIGN_SIDE:   { label: 'เสนอราคาผู้ออกแบบ', tone: 'info' },
  QUOTE_OWNER:         { label: 'เสนอราคาเจ้าของโครงการ', tone: 'info' },
  OWNER_SIGNOFF:       { label: 'เจ้าของอนุมัติสเปค', tone: 'success' },
  AWAITING_BUYER:      { label: 'รอผลประมูล / รอผู้ซื้อ', tone: 'warning' },
  QUOTE_BUYER:         { label: 'เสนอราคาผู้ซื้อ/ผู้รับเหมา', tone: 'info' },
  NEGOTIATION:         { label: 'เจรจา ติดตามใบสั่งซื้อ/มัดจำ', tone: 'warning' },
  ORDER_RECEIVED:      { label: 'ได้รับใบสั่งซื้อ', tone: 'success' },
  DEPOSIT_RECEIVED:    { label: 'ได้รับเงินมัดจำ', tone: 'success' },
  PROCUREMENT:         { label: 'จัดซื้อและนำเข้าสินค้า', tone: 'info' },
  DELIVERY_SCHEDULING: { label: 'นัดส่งสินค้า / นัดรับเงินส่วนที่เหลือ', tone: 'warning' },
  DELIVERED:           { label: 'ส่งมอบสินค้าครบถ้วน', tone: 'success' },
  CLOSED_PAID:         { label: 'ปิดงาน — รับเงินครบถ้วน', tone: 'success' },
};

/** Does this stage code have Thai display copy? The predicate behind the label guard. */
export function hasDealStageLabel(stage) {
  return Object.prototype.hasOwnProperty.call(DEAL_STAGE_LABELS, stage);
}

/**
 * Stages whose WORDING follows the deal's entry channel — `stage -> channel -> label`.
 *
 * Both default labels hedge with a slash because one string had to serve every route; once the
 * channel is known the hedge resolves to the party the deal actually involves.
 *   S1 LEAD_APPROACH — "เข้าถึงเจ้าของ/ผู้ออกแบบโครงการ"
 *   S3 SPEC_APPROVED — not a designer stage; it means "the party who specifies has agreed the spec"
 *
 * A channel not listed here (DESIGNER_LED, UNSPECIFIED, unknown, absent) keeps the
 * DEAL_STAGE_LABELS wording. For UNSPECIFIED no party is known, so the hedged label is honest.
 *
 * Not every slash is a route hedge: S7 "รอผลประมูล / รอผู้ซื้อ" joins two situations and S18
 * "นัดส่งสินค้า / นัดรับเงินส่วนที่เหลือ" joins two activities. Neither varies by channel, and a
 * test pins that they stay identical.
 *
 * Wording only. WHICH stages a route visits is the backend's (`DealRoute`), served as `onRoute`.
 */
const STAGE_LABEL_BY_CHANNEL = {
  LEAD_APPROACH: {
    DESIGNER_LED: 'เข้าถึงผู้ออกแบบโครงการ',
    OWNER_DIRECT: 'เข้าถึงเจ้าของโครงการ',
    BUYER_DIRECT: 'เข้าถึงผู้ซื้อ/ผู้รับเหมา',
  },
  SPEC_APPROVED: {
    OWNER_DIRECT: 'เจ้าของตกลงตามสเปคแล้ว',
    BUYER_DIRECT: 'ผู้ซื้อ/ผู้รับเหมาตกลงตามสเปคแล้ว',
  },
};

/** Selects affected frontend tests, including readers outside the import graph.
 * @param {string} stage
 * @param {string} [entryChannel] the deal's `entryChannel`. Optional on purpose: the many call */
export function dealStageLabel(stage, entryChannel) {
  // The fallback renders the raw code rather than throwing: a shipped build must still draw the deal. It is
  // deliberately ugly, and the guard above is what makes sure nobody has to rely on seeing it —
  // assertStageLabelsComplete has already thrown in dev/test by this point.
  const base = DEAL_STAGE_LABELS[stage] ?? { label: stage || '-', tone: 'neutral' };
  const byChannel = STAGE_LABEL_BY_CHANNEL[stage];
  if (byChannel && Object.prototype.hasOwnProperty.call(byChannel, entryChannel)) {
    // Only the label varies; tone stays the base's, so a stage's colour never depends on the route.
    return { ...base, label: byChannel[entryChannel] };
  }
  return base;
}

// Project lost reason -> StatusBadge tone (V50). Canonical source.
export function dealLostReasonLabel(reason) {
  const map = {
    PRODUCT_FIT:       'ไม่มีสินค้าที่ลูกค้าต้องการ',
    PRICE:             'ราคา',
    LEAD_TIME:         'ระยะเวลาส่งมอบ',
    PAYMENT_TERMS:     'เงื่อนไขการชำระเงิน',
    RELATIONSHIP:      'ความสัมพันธ์ / connection',
    PROJECT_ON_HOLD:   'โครงการหยุดก่อสร้างชั่วคราว',
    PROJECT_CANCELLED: 'โครงการหยุดก่อสร้างถาวร',
    ALREADY_PURCHASED: 'ลูกค้าสั่งซื้อกระเบื้องไปหมดแล้ว',
  };
  return { label: map[reason] ?? reason ?? '-', tone: 'danger' };
}

export function dealLifecycleLabel(value) {
  const map = {
    ACTIVE:      { label: 'กำลังดำเนินการ', tone: 'success' },
    ON_HOLD:     { label: 'พักไว้ชั่วคราว', tone: 'warning' },
    DORMANT:     { label: 'พักยาว', tone: 'neutral' },
    CLOSED_LOST: { label: 'เสียงาน', tone: 'danger' },
    CANCELLED:   { label: 'ยกเลิก', tone: 'danger' },
    COMPLETED:   { label: 'เสร็จสมบูรณ์', tone: 'success' },
  };
  return map[value] ?? { label: value || '-', tone: 'neutral' };
}

export function tenderRequirementLabel(value) {
  const map = {
    REQUIRED: 'ต้องประมูล',
    NOT_REQUIRED: 'ไม่ต้องประมูล',
    UNKNOWN: 'ยังไม่ทราบ',
  };
  return { label: map[value] ?? value ?? '-', tone: value === 'REQUIRED' ? 'warning' : 'neutral' };
}

export function depositPolicyLabel(value) {
  const map = {
    REQUIRED: 'ต้องเก็บมัดจำ',
    NOT_REQUIRED: 'ไม่เก็บมัดจำ',
    WAIVED: 'ยกเว้นมัดจำ',
    CREDIT_CUSTOMER: 'ลูกค้าเครดิต',
  };
  const tone = value === 'REQUIRED' ? 'neutral' : value === 'CREDIT_CUSTOMER' ? 'info' : 'warning';
  return { label: map[value] ?? value ?? '-', tone };
}

export function paymentStageLabel(value) {
  const map = {
    NOT_STARTED: { label: 'ยังไม่ถึงขั้นชำระ', tone: 'neutral' },
    NO_DEPOSIT: { label: 'ไม่เก็บมัดจำ', tone: 'neutral' },
    NOT_REQUIRED: { label: 'ไม่ต้องชำระ', tone: 'neutral' },
    DEPOSIT_PENDING: { label: 'รอมัดจำ', tone: 'warning' },
    DEPOSIT_RECEIVED: { label: 'รับมัดจำแล้ว', tone: 'success' },
    PARTIALLY_PAID: { label: 'ชำระบางส่วน', tone: 'warning' },
    BALANCE_PENDING: { label: 'รอชำระส่วนที่เหลือ', tone: 'warning' },
    FULLY_PAID: { label: 'ชำระครบแล้ว', tone: 'success' },
  };
  return map[value] ?? { label: value || '-', tone: 'neutral' };
}

export function overdueBadgeLabel(overdue) {
  return overdue
    ? { label: 'เกินกำหนด', tone: 'danger' }
    : { label: 'ยังไม่เกินกำหนด', tone: 'neutral' };
}

/** Labels for sales.ticket.fulfillment_status — exactly FulfilmentStatus.java's seven codes. That one is a
 * TicketEventKind and is live; this axis is fulfillment_status, which never held it. Do not re-add either here
 * on the strength of seeing the name elsewhere. */
export function fulfilmentStatusLabel(value) {
  const map = {
    IR_ISSUED: { label: 'ออกใบขอซื้อแล้ว', tone: 'info' },
    IR_SENT: { label: 'ส่งคำขอนำเข้าแล้ว', tone: 'info' },
    SHIPPING: { label: 'สินค้าเดินทาง', tone: 'info' },
    GOODS_RECEIVED: { label: 'สินค้าถึงโกดังแล้ว', tone: 'success' },
    FROM_STOCK: { label: 'สินค้าจากสต็อก', tone: 'success' },
    PARTIALLY_DELIVERED: { label: 'ส่งมอบบางส่วน', tone: 'warning' },
    FULLY_DELIVERED: { label: 'ส่งมอบครบแล้ว', tone: 'success' },
  };
  return map[value] ?? { label: value || '-', tone: 'neutral' };
}

// Step 7: Factory Purchase Order and Import Execution — mirrors

/**
 * The FIELD labels for "who is this offered to": เสนอแก่.
 *
 * The deal's entry channel and the quotation's recipient answer the same question, so they share
 * one label. Where both appear on one surface (the new-deal card at /quotations/new) each is
 * qualified; where only one appears, the plain form is used.
 *
 * This renames the FIELD only. The remedy button ("แก้ช่องทางรับงาน") and the server's refusal
 * ("… — แก้ช่องทางรับงานก่อน", DealRoute.refusalMessage) name the ACTION, not the field. Both said ดีล until 2026-11-17.
 *
 * The channel's OPTION labels below deliberately differ from {@link quotationRecipientLabel}'s:
 * the how-the-deal-arrived nuance ("ผู้ออกแบบนำงานมา", "เจ้าของติดต่อโดยตรง"; DealRoute.channelPhrase says the same) matters more than
 * symmetry. Do not "fix" that.
 */
export const OFFERED_TO_LABEL = 'เสนอแก่';
export const DEAL_OFFERED_TO_LABEL = 'งานนี้เสนอแก่';
export const QUOTATION_OFFERED_TO_LABEL = 'ใบเสนอราคานี้เสนอแก่';

export function entryChannelLabel(value) {
  const map = {
    DESIGNER_LED: 'ผู้ออกแบบนำงานมา',
    OWNER_DIRECT: 'เจ้าของติดต่อโดยตรง',
    BUYER_DIRECT: 'ผู้ซื้อ/ผู้รับเหมาติดต่อโดยตรง',
    // Stored-only: no channel was stated. Never offered as a choice.
    UNSPECIFIED: 'ยังไม่ระบุช่องทาง',
  };
  return { label: map[value] ?? value ?? '-', tone: 'neutral' };
}

export function quotationRecipientLabel(value) {
  const map = {
    DESIGNER: 'ผู้ออกแบบ',
    OWNER: 'เจ้าของ',
    BUYER: 'ผู้ซื้อ-ผู้รับเหมา',
    UNSPECIFIED: 'ไม่ระบุ',
  };
  return { label: map[value] ?? value ?? '-', tone: 'neutral' };
}

export function quotationStatusLabel(value) {
  const map = {
    DRAFT: { label: 'แบบร่าง', tone: 'neutral' },
    READY_TO_ISSUE: { label: 'พร้อมออกใบเสนอราคา', tone: 'warning' },
    APPROVED: { label: 'อนุมัติแล้ว', tone: 'success' },
    ISSUED: { label: 'ออกแล้ว', tone: 'success' },
    SENT: { label: 'ส่งแล้ว', tone: 'info' },
    ACCEPTED: { label: 'ลูกค้ายอมรับ', tone: 'success' },
    REJECTED: { label: 'ลูกค้าปฏิเสธ', tone: 'danger' },
    REVISION_REQUESTED: { label: 'ลูกค้าขอแก้ไข', tone: 'warning' },
    EXPIRED: { label: 'หมดอายุ', tone: 'warning' },
    CANCELLED: { label: 'ยกเลิก', tone: 'danger' },
    SUPERSEDED: { label: 'ถูกแทนที่', tone: 'neutral' },
  };
  return map[value] ?? { label: value || '-', tone: 'neutral' };
}

// Central label for sales.deposit_notice.status. DRAFT | ISSUED | SUPERSEDED; the column has no
// CHECK constraint and the backend never writes anything else. An unmapped value falls through to
// the raw status code: a guessed fallback label (e.g. "ฉบับร่าง" for SUPERSEDED) would make a
// superseded, already-issued document look like an untouched draft.
export function depositNoticeStatusLabel(value) {
  const map = {
    DRAFT: { label: 'ฉบับร่าง', tone: 'neutral' },
    ISSUED: { label: 'ออกแล้ว', tone: 'success' },
    SUPERSEDED: { label: 'ถูกแทนที่', tone: 'neutral' },
    CANCELLED: { label: 'ยกเลิก', tone: 'danger' },
  };
  return map[value] ?? { label: value || '-', tone: 'neutral' };
}

// CEO discount-approval workflow. Mirrors sales.quotation_item_discount_approval.status.
export function discountApprovalStatusLabel(value) {
  const map = {
    PENDING: { label: 'รอ CEO อนุมัติส่วนลด', tone: 'warning' },
    APPROVED: { label: 'CEO อนุมัติส่วนลดแล้ว', tone: 'success' },
    REJECTED: { label: 'CEO ปฏิเสธส่วนลด', tone: 'danger' },
  };
  return map[value] ?? { label: value || '-', tone: 'neutral' };
}

// Payroll run status -> StatusBadge tone. Canonical source; do not re-add a page-local `statusInfo`/map for
// payroll status elsewhere.
export function payrollStatusLabel(status) {
  const map = {
    PREVIEW: { label: 'ตัวอย่าง', tone: 'info' },
    OPEN: { label: 'เปิดรอบ', tone: 'warning' },
    PROCESSED: { label: 'ประมวลผลแล้ว', tone: 'success' },
    CLOSED: { label: 'ปิดรอบ', tone: 'neutral' },
    VOID: { label: 'ยกเลิก', tone: 'danger' },
    // Paid outside the ERP, loaded only so payslips can be downloaded (backend PayrollPeriodStatus).
    HISTORICAL: { label: 'ข้อมูลย้อนหลัง', tone: 'neutral' },
  };
  return map[status] ?? { label: status || '-', tone: 'neutral' };
}

// PayrollDeductionKind -> Thai label. Canonical source; do not re-add a page-local map. NOTE this is NOT the
// same enum as DeductionObligationKind (STUDENT_LOAN / LEGAL_EXECUTION), which labels an obligation record.
export function payrollDeductionKindLabel(kind) {
  const map = {
    WITHHOLDING_TAX: 'ภาษีหัก ณ ที่จ่าย',
    SOCIAL_SECURITY: 'ประกันสังคม',
    STUDENT_LOAN: 'กยศ.',
    LEGAL_EXECUTION_GARNISHMENT: 'อายัดเงินเดือนตามหมายบังคับคดี',
    WARNING_LETTER: 'หักตามใบเตือน',
    CUSTOMER_RETURN: 'ลูกค้าคืนสินค้า',
    OTHER_PRETAX: 'หักอื่นๆ ก่อนภาษี',
    OTHER_POST_TAX: 'หักอื่นๆ หลังภาษี',
  };
  return map[kind] ?? kind ?? '-';
}

// The PayrollDeductionKind values the written-consent register may record: the kinds where "did
// the employee sign a consent letter?" is a question. Mirrors
// DeductionWrittenConsentService.CONSENT_APPLICABLE_KINDS (V107's CHECK constraint).
//
// The other four are excluded because the backend 400s on them:
//   WITHHOLDING_TAX / SOCIAL_SECURITY / STUDENT_LOAN — ม.76 item (1); deductible without consent.
//   LEGAL_EXECUTION_GARNISHMENT                      — a court order; consent is irrelevant to it.
//
// mockApi.js keeps its own mirror of this list; mockApi.deductionConsents.test.js pins the two
// together, since contract.test.js compares names and parameter counts, never values.
export const CONSENT_APPLICABLE_DEDUCTION_KINDS = [
  'WARNING_LETTER',
  'CUSTOMER_RETURN',
  'OTHER_PRETAX',
  'OTHER_POST_TAX',
];

// Bangkok is the business zone for every attendance/leave/overtime date. Deriving "today" from the browser's
// zone instead makes a late-evening session disagree with the server about which day it is — which matters
// most on the attendance page, whose primary control is a date stepper.
function bangkokDateParts(date = new Date()) {
  return Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
}

export function bangkokTodayIso(date = new Date()) {
  const parts = bangkokDateParts(date);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

// `monthsBack` walks calendar months on the Bangkok wall-clock date (months are not a fixed
// length), using the Intl-derived {year, month} parts like bangkokTodayIso above. Math.floor and
// modulo on a "months since epoch" count handle the year rollover.
export function bangkokMonthStartIso(date = new Date(), monthsBack = 0) {
  const parts = bangkokDateParts(date);
  const totalMonths = Number(parts.year) * 12 + (Number(parts.month) - 1) - monthsBack;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-01`;
}

// Pure calendar-day arithmetic on a YYYY-MM-DD string. Does not round-trip through
// `Date#toISOString()`: Bangkok midnight is 17:00 UTC the previous day, so that reads a day
// behind. `Date.UTC` here is day-count arithmetic only; a bare date has no timezone.
export function addDaysIso(iso, deltaDays) {
  const [year, month, day] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + deltaDays);
  const y = String(date.getUTCFullYear()).padStart(4, '0');
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// A stored file's size for a list row, as "245 KB" or "1.2 MB". Anything under 1 KB reads "1 KB",
// because "0 KB" beside a file name reads as an empty file. The unit is chosen after rounding, so
// a size just under a megabyte reads "1.0 MB" and never "1024 KB".
export function formatFileSize(bytes) {
  if (bytes == null) return '-';
  const kilobytes = Math.max(1, Math.round(Number(bytes) / 1024));
  return kilobytes < 1024 ? `${kilobytes} KB` : `${(Number(bytes) / 1024 / 1024).toFixed(1)} MB`;
}

// Clock time only, pinned to Bangkok. Used by the attendance day table, where the date already labels the row
// and repeating it in every cell is noise.
export function formatBangkokTime(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  return new Intl.DateTimeFormat('th-TH', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Bangkok',
  }).format(date);
}

// Minutes -> "8:45". Hours are the unit people reason about for a working day; raw minutes ("525") force
// arithmetic at every glance.
export function formatDuration(minutes) {
  if (minutes === null || minutes === undefined || Number.isNaN(minutes)) return '-';
  const safe = Math.max(0, Math.round(minutes));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
}

// Attendance day status -> StatusBadge tone. Canonical source; do not re-add a page-local map. NOTE:
// late/early-leave are REPORTING ONLY. Thai Labour Protection Act §76 forbids deducting wages as a penalty for
// lateness or absence, so these badges must never gain a "deduction" affordance.
export function attendanceStatusLabel(status) {
  const map = {
    PRESENT: { label: 'ปกติ', tone: 'success' },
    LATE: { label: 'มาสาย', tone: 'warning' },
    // Marked present with no punches (CEO/HR stand-up roster or WFH) — distinct tone from both PRESENT
    // (success/green) and LATE (warning/orange) so it reads as its own category, not a variant of either.
    WFH: { label: 'WFH', tone: 'info' },
    MISSING_CHECK_IN: { label: 'ขาดสแกนเข้า', tone: 'warning' },
    MISSING_CHECK_OUT: { label: 'ขาดสแกนออก', tone: 'warning' },
    NON_WORKDAY: { label: 'วันหยุด', tone: 'neutral' },
    // Distinct from NON_WORKDAY: a company holiday (นักขัตฤกษ์) carries a different pay meaning for a rostered
    // ฝ่ายขาย shift (OT-eligible) than an ordinary Saturday does (not) — see AttendanceDayFlag#HOLIDAY on the
    // backend.
    HOLIDAY: { label: 'วันหยุดนักขัตฤกษ์', tone: 'neutral' },
    NO_RECORD: { label: '-', tone: 'neutral' },
  };
  return map[status] ?? { label: status || '-', tone: 'neutral' };
}

// Per-day flags -> badges. A day can carry several (late in AND early out), so this returns a list. Minutes
// are baked into the label because "มาสาย" alone prompts "by how much?".
export function attendanceFlagLabels(day) {
  if (!day) return [];
  const labels = [];
  if (day.late_minutes > 0) {
    labels.push({ key: 'LATE', label: `สาย ${day.late_minutes} นาที`, tone: 'warning' });
  }
  if (day.early_leave_minutes > 0) {
    labels.push({
      key: 'EARLY_LEAVE',
      label: `ออกก่อน ${day.early_leave_minutes} นาที`,
      tone: 'warning',
    });
  }
  const flags = day.flags ?? [];
  if (flags.includes('WFH')) {
    labels.push({ key: 'WFH', label: 'WFH', tone: 'info' });
  }
  if (flags.includes('MISSING_CHECK_IN')) {
    labels.push({ key: 'MISSING_CHECK_IN', label: 'ขาดสแกนเข้า', tone: 'warning' });
  }
  if (flags.includes('MISSING_CHECK_OUT')) {
    labels.push({ key: 'MISSING_CHECK_OUT', label: 'ขาดสแกนออก', tone: 'warning' });
  }
  if (day.overtime_minutes > 0) {
    labels.push({
      key: 'OVERTIME_APPROVED',
      label: `โอที ${formatDuration(day.overtime_minutes)}`,
      tone: 'info',
    });
  } else if (flags.includes('WORKED_LATE_UNAPPROVED')) {
    // Deliberately NOT called overtime: overtime pay requires approval, and promising it here would set an
    // expectation payroll will not meet.
    labels.push({ key: 'WORKED_LATE_UNAPPROVED', label: 'ออกช้า', tone: 'neutral' });
  }
  if (flags.includes('HOLIDAY')) {
    labels.push({ key: 'HOLIDAY', label: 'วันหยุดนักขัตฤกษ์', tone: 'neutral' });
  } else if (flags.includes('NON_WORKDAY')) {
    labels.push({ key: 'NON_WORKDAY', label: 'วันหยุด', tone: 'neutral' });
  }
  return labels;
}

// Where a day's attendance came from, derived from the daily row's site_code. Punched days carry the check-in
// punch's site (SHOWROOM / WAREHOUSE); a CEO/HR "marked present" day with no scans is written with site_code
// 'WFH'. Returns null for days with no record so the caller can render "-".
export function attendanceSourceLabel(day) {
  const map = {
    SHOWROOM: 'Showroom',
    WAREHOUSE: 'Warehouse',
    WFH: 'WFH',
  };
  const site = day?.site_code;
  if (!site) return null;
  return map[site] ?? site;
}
