// Canonical metadata for the PricingRequest aggregate: one deal may have several pricing requests
// (one per recipient / re-quote round), each walking from sales submission through Import factory
// communication and costing submission. Mirrors PricingRequestStatus / PricingRequestRecipient /
// QuantityType / PricingRequestEventKind (backend pricingrequest/ package).
//
// NOTE: every predicate here only drives which buttons/options the UI shows —
// the backend (PricingRequestService) re-checks everything server-side. Mock
// authz approximates the Java service and is NOT authoritative (see
// CLAUDE.md "Mock API contract").

// There is deliberately no bare PRICING_REQUEST_STATUSES array here: ALLOWED_TRANSITIONS below
// carries the identical statuses as its key set and is actually read, by canTransition. Take
// Object.keys(ALLOWED_TRANSITIONS) for the status set.

// Mirrors PricingRequestStatus.ALLOWED (backend pricingrequest/PricingRequestStatus.java) — key for
// key, value for value. DRAFT -> DRAFT is deliberately absent: editing a draft's fields is a
// mutation guarded by status = DRAFT, not a state transition.
//
// ⚠️ THIS IS A HAND-COPIED MIRROR, but it is GUARDED: pricingRequestMeta.test.js parses
// PricingRequestStatus.java out of the backend source tree and asserts this object against it, key
// for key and value for value (the same way stageCatalog.test.js and dealTrackingMeta.test.js guard
// DealStage / WinProbabilityDefaults). A vitest suite can pin these values but cannot, on its own,
// notice that the backend moved; the parse does.
//
// The durable fix is to SERVE the verdict on the pricing-request DTO the way `stageDecisions` does
// for deal stages, at which point there is no mirror left to test. That verdict would have to ride
// on PricingRequestSummaryDto, not just PricingRequestDetailDto: PricingRequestPanel.jsx calls
// canCancelPricingRequest on LIST rows from api.pricingRequests.listForTicket (summary shape),
// never a detail fetch. Until then, KEEP this table and canTransition as-is.
//
// Notable edges: cancel is refused only from QUOTATION_ISSUED onward (READY_FOR_CEO_REVIEW /
// CEO_REVIEWING / APPROVED_FOR_QUOTATION declare a CANCELLED edge); EVERY non-terminal status
// declares a SUPERSEDED edge, and QUOTATION_ACCEPTED deliberately does NOT — it is terminal,
// because amending an accepted deal is an ORDER amendment, not a quotation revision
// (canCreateCustomerRevision reads that set). COSTING_REVISION_REQUIRED is retired (the CEO owns
// costing; returnToImport goes straight to AWAITING_FACTORY_RESPONSE).
//
// Exported for the guard only — pricingRequestMeta.test.js compares it against the parsed Java.
// Application code goes through canTransition; do not read the table directly. Three callers use
// it: canCancelPricingRequest below (asks CANCELLED), mockApi.js's pricing-request cancel handler
// (via canTransition, also asks CANCELLED), and PricingRequestDetailPage.jsx's
// canCreateCustomerRevision (asks SUPERSEDED). They ask different questions, which is why the
// guard checks every edge for every status rather than the ones any one caller exercises.
import { actsAsOwner, holdsAllSalesDocumentsGrant, isOversightReader, isOwnerOrKeyer, isSalesOwner } from '../tickets/dealOwnership.js';
export const ALLOWED_TRANSITIONS = {
  DRAFT: ['SUBMITTED', 'CANCELLED'],
  // SUBMITTED -> READY_FOR_CEO_REVIEW is the factory-quote carry-forward edge: a customer-change revision whose
  // items are identical to its parent's copies the parent's factory quotes and has nothing left for Import to do
  // (PricingRequestService.carryFactoryQuotesForwardOnSubmit).
  SUBMITTED: ['IMPORT_REVIEWING', 'READY_FOR_CEO_REVIEW', 'CANCELLED', 'SUPERSEDED'],
  // Import's states. COSTING_IN_PROGRESS merged into AWAITING_FACTORY_RESPONSE
  // (เจรจาราคากับโรงงาน) and MORE_INFO_REQUIRED left the product.
  // Stock lines: IMPORT_REVIEWING -> READY_FOR_CEO_REVIEW mirrors the backend edge for
  // a request with nothing left for Import to quote (see PricingRequestStatus.ALLOWED).
  IMPORT_REVIEWING: ['AWAITING_FACTORY_RESPONSE', 'READY_FOR_CEO_REVIEW', 'CANCELLED', 'SUPERSEDED'],
  // FactoryQuoteService.markReadyForCosting auto-advances straight to READY_FOR_CEO_REVIEW
  // once every item's quote is resolvable — there is no Import-driven costing step in between.
  AWAITING_FACTORY_RESPONSE: ['READY_FOR_CEO_REVIEW', 'CANCELLED', 'SUPERSEDED'],
  // The back-edge to AWAITING_FACTORY_RESPONSE is FactoryQuoteService.receive()'s revision branch: a factory
  // sends a revised price while the request already sits with the CEO, so the request is pulled back until
  // Import re-marks the revised quote ready.
  READY_FOR_CEO_REVIEW: ['CEO_REVIEWING', 'AWAITING_FACTORY_RESPONSE', 'CANCELLED', 'SUPERSEDED'],
  // PricingDecisionService.returnToImport sends the request to AWAITING_FACTORY_RESPONSE,
  // not to a dedicated "revise the costing" status — the CEO's next startReview recomputes cost.
  CEO_REVIEWING: ['APPROVED_FOR_QUOTATION', 'AWAITING_FACTORY_RESPONSE', 'CANCELLED', 'SUPERSEDED'],
  // Step 4: the ONLY forward exit is issuing a customer quotation (CustomerQuotationService.issue).
  APPROVED_FOR_QUOTATION: ['QUOTATION_ISSUED', 'CANCELLED', 'SUPERSEDED'],
  // Step 5: the customer's ACCEPTED outcome is the one forward exit from QUOTATION_ISSUED
  // (CustomerQuotationService.recordOutcome). REJECTED/REVISION_REQUESTED/EXPIRED deliberately
  // do NOT transition the pricing request at all. No CANCELLED edge: cancel is refused from QUOTATION_ISSUED onward.
  QUOTATION_ISSUED: ['QUOTATION_ACCEPTED', 'SUPERSEDED'],
  QUOTATION_ACCEPTED: [],
  SUPERSEDED: [],
  CANCELLED: [],
};

export function canTransition(from, to) {
  return !!from && !!to && (ALLOWED_TRANSITIONS[from] ?? []).includes(to);
}

export const RECIPIENT_OPTIONS = [
  { code: 'DESIGNER', label: 'ผู้ออกแบบ (Designer)' },
  { code: 'OWNER', label: 'เจ้าของโครงการ' },
  { code: 'BUYER', label: 'ผู้ซื้อ / ผู้รับเหมา' },
];

export function pricingRequestRecipientLabel(value) {
  return RECIPIENT_OPTIONS.find((r) => r.code === value)?.label ?? value ?? '-';
}

/** Whose name heads the request: the contractor it was written for, else the งาน's own customer. */
export function pricingRequestCustomerName(request) {
  return (request?.partyId != null && request.recipientLabel) || request?.customerName || null;
}

export const QUANTITY_TYPE_OPTIONS = [
  { code: 'REFERENCE', label: 'อ้างอิง (เช่น 1 ตร.ม. ต่อแบบ)' },
  { code: 'ESTIMATE', label: 'ประมาณการ (ยังไม่ยืนยัน)' },
  { code: 'CONFIRMED', label: 'ยืนยันแล้ว (จาก BOQ)' },
];

export function quantityTypeLabel(value) {
  return QUANTITY_TYPE_OPTIONS.find((q) => q.code === value)?.label ?? value ?? '-';
}

// Mirrors th.co.glr.hr.pricingrequest.UnitBasis: the canonical unit-basis codes shared across
// the pricing-request / factory-quote / costing aggregate. requestedUnit stays a free-text display label alongside this canonical code —
// PricingRequestCreateModal's unit input writes both from the same select.
export const UNIT_BASIS_OPTIONS = [
  { code: 'PER_PIECE', label: 'แผ่น' },
  { code: 'PER_SQM', label: 'ตร.ม.' },
  { code: 'PER_BOX', label: 'กล่อง' },
  { code: 'PER_LINEAR_M', label: 'เมตร' },
];

export function unitBasisLabel(value) {
  return UNIT_BASIS_OPTIONS.find((u) => u.code === value)?.label ?? value ?? '-';
}

/**
 * Where สร้างคำขอราคา leads for this viewer on this job, or null when it cannot be asked at all:
 *  'direct' on the job itself (PricingRequestService.createDraft: owner sales, ACTIVE, order not confirmed);
 *  'addon'  the order is confirmed (or the job finished), so the request goes in a สั่งเพิ่ม order
 *           (AddOnPricingRequestService.create);
 *  'wake'   the job is paused or lost: it must be resumed / reopened first (the server lists who may).
 * A cancelled job has no way back, so nothing is offered.
 */
export function pricingRequestRoute(user, deal) {
  if (!isSalesOwner(deal, user)) return null;
  const lifecycle = deal?.lifecycle ?? 'ACTIVE';
  if (['ON_HOLD', 'DORMANT', 'CLOSED_LOST'].includes(lifecycle)) return 'wake';
  if (lifecycle !== 'ACTIVE' && lifecycle !== 'COMPLETED') return null;
  if (deal?.paymentStatus != null) return 'addon';
  return lifecycle === 'ACTIVE' ? 'direct' : null;
}


/** Mirrors PricingRequestService.link: the requester (who stands in for the owner of a request with no job), any status. */
export function canLinkPricingRequest(user, pr) {
  return pr?.ticketId == null
    && isSalesOwner({ createdById: pr?.ticketCreatedById, keyedById: pr?.ticketKeyedById }, user);
}

/** Mirrors PricingRequestService.updateDraft: owner sales, DRAFT only. */
export function canUpdatePricingRequest(user, pr) {
  return isSalesOwner({ createdById: pr?.ticketCreatedById, keyedById: pr?.ticketKeyedById }, user)
    && pr?.status === 'DRAFT';
}

/** Mirrors PricingRequestService.submit: owner sales, DRAFT only, deal order not yet confirmed. */
export function canSubmitPricingRequest(user, pr) {
  return isSalesOwner({ createdById: pr?.ticketCreatedById, keyedById: pr?.ticketKeyedById }, user)
    && pr?.status === 'DRAFT'
    && pr?.ticketPaymentStatus == null;
}

/** Mirrors PricingRequestService.pickup: any import user, SUBMITTED only. */
export function canPickupPricingRequest(user, pr) {
  return user?.role === 'import' && pr?.status === 'SUBMITTED';
}

// ── Step 3: CEO Selling Price Decision. Mirrors PricingDecisionService. ──────────────────

/** Mirrors PricingDecisionService.startReview: ceo only, READY_FOR_CEO_REVIEW only. */
export function canStartCeoReview(user, pr) {
  return user?.role === 'ceo' && pr?.status === 'READY_FOR_CEO_REVIEW';
}

/** Mirrors PricingDecisionService.update/recalculate/approve/returnToImport: ceo only, and only while the
 * request is CEO_REVIEWING (the decision itself must also be DRAFT — the caller passes the decision, not just
 * the pricing request, when that distinction matters). */
export function canActOnPricingDecision(user, pr) {
  return user?.role === 'ceo' && pr?.status === 'CEO_REVIEWING';
}

/** Mirrors PricingDecisionService.RAW_DECISION_ROLES: only import/ceo ever see cost/margin. */
export function canSeeRawPricingDecision(user) {
  return user?.role === 'import' || user?.role === 'ceo';
}

/** Mirrors PricingDecisionService.salesView's SALES_VIEW_ROLES + owner scoping for 'sales', and its
 * 404 outside the post-approval statuses. */
export function canSeePricingDecisionSalesView(user, pr) {
  if (!['APPROVED_FOR_QUOTATION', 'QUOTATION_ISSUED', 'QUOTATION_ACCEPTED'].includes(pr?.status)) return false;
  if (holdsAllSalesDocumentsGrant(user)) return true;
  if (!user || !['sales', 'sales_manager', 'ceo', 'import'].includes(user.role)) return false;
  if (user.role === 'sales') return isOwnerOrKeyer({ createdById: pr?.ticketCreatedById, keyedById: pr?.ticketKeyedById }, user.id);
  return true;
}

// ── Step 4: Customer Quotation Generation and Issuance. Mirrors CustomerQuotationService. ──

/** Mirrors CustomerQuotationService.create's gate: sales only, and only once the pricing request is
 * APPROVED_FOR_QUOTATION. */
export function canCreateCustomerQuotation(user, pr) {
  if (!isSalesOwner({ createdById: pr?.ticketCreatedById, keyedById: pr?.ticketKeyedById }, user)) return false;
  return pr?.status === 'APPROVED_FOR_QUOTATION';
}

/** Mirrors CustomerQuotationService's edit/issue/cancel/createRevision owner gate: sales (ticket owner) only —
 * ceo/import/sales_manager are always read-only on this aggregate, never just hidden buttons on an
 * otherwise-writable page. */
export function canManageCustomerQuotation(user, pr) {
  return isSalesOwner({ createdById: pr?.ticketCreatedById, keyedById: pr?.ticketKeyedById }, user);
}

/** Mirrors CustomerQuotationService.VIEW_ROLES: sales (owner-scoped)/sales_manager/ceo/import may read; account
 * has no positive grant anywhere on this aggregate and stays forbidden. */
export function canViewCustomerQuotation(user, pr) {
  if (holdsAllSalesDocumentsGrant(user) || isOversightReader(user)) return true;
  if (!user || !['sales', 'sales_manager', 'ceo', 'import'].includes(user.role)) return false;
  if (user.role === 'sales') return isOwnerOrKeyer({ createdById: pr?.ticketCreatedById, keyedById: pr?.ticketKeyedById }, user.id);
  return true;
}

/** Mirrors CustomerQuotationService.requireDraft: only a DRAFT/READY_TO_ISSUE quotation may be edited,
 * previewed-for-editing, or cancelled — an ISSUED one is immutable (rule 8). */
export function isCustomerQuotationEditable(quotation) {
  return ['DRAFT', 'READY_TO_ISSUE'].includes(quotation?.docStatus);
}

/**
 * Mirrors the reissue-through-CEO-chain refusal in CustomerQuotationService.update: a REVISION may
 * not carry ANY discount, so a non-zero salesDiscount on a quotation with a parent is a 409. A
 * first quotation is untouched — there the CEO's own decision supplied the ceiling/floor, so
 * discounting inside it is authority the CEO granted.
 *
 * This reads the SERVER's own `parentQuotationId` (CustomerQuotationDtos.java) rather than
 * re-deriving "is this a revision" from docStatus: a revision IS a DRAFT, so
 * isCustomerQuotationEditable is true for it and the page would offer a discount input that could
 * only 409. createRevision does not carry prior discounts forward, so a rep opening a revision
 * sees every discount at zero, and retyping one is the natural reaction.
 *
 * Editability of the discount is therefore narrower than editability of the quotation:
 * description and item notes stay writable on a revision, only the money does not.
 */
export function isCustomerQuotationDiscountEditable(quotation) {
  return isCustomerQuotationEditable(quotation) && quotation?.parentQuotationId == null;
}

// ── CEO discount-approval workflow. Mirrors
// DiscountApprovalService. ──────────────────────────────────────────────────────────────

/** Mirrors DiscountApprovalService.CEO_ROLES: CEO only — explicitly NOT sales_manager. The owner's words were
 * "must be approved by CEO"; unlike sales_manager's read-only oversight elsewhere on this chain, nothing
 * grants it write access here. */
export function canDecideDiscountApproval(user) {
  return user?.role === 'ceo';
}

// ── Step 5: Customer Decision and Commercial Revisions. Mirrors CustomerQuotationService.recordOutcome. ──

/** Mirrors CustomerQuotationService.recordOutcome's gate: sales (ticket owner) only, and only while the
 * quotation is ISSUED — the same owner scoping as canManageCustomerQuotation, plus the docStatus gate
 * recordOutcome's own WHERE clause enforces server-side. */
export function canRecordCustomerQuotationOutcome(user, pr, quotation) {
  return canManageCustomerQuotation(user, pr) && quotation?.docStatus === 'ISSUED'
    && !['SUPERSEDED', 'CANCELLED'].includes(pr?.status);
}

/** Once a REVISION_REQUESTED outcome is recorded, Sales must explicitly choose commercial-only
 * (createRevision, reachable from ISSUED or REVISION_REQUESTED) vs cost-affecting
 * (createCustomerChangeRevision, reachable from most non-terminal pricing-request statuses —
 * see canCreateCustomerRevision's own inline gate in PricingRequestDetailPage). This predicate
 * only covers the commercial-only button's own visibility, and hides it for a SUPERSEDED or
 * CANCELLED request (the server answers 409 for those, as it does for recordOutcome). */
export function canCreateCommercialOnlyRevision(user, pr, quotation) {
  return canManageCustomerQuotation(user, pr) && ['ISSUED', 'REVISION_REQUESTED'].includes(quotation?.docStatus)
    && !['SUPERSEDED', 'CANCELLED'].includes(pr?.status);
}

// ── Step 6: Deposit, Payment, and Order Confirmation. Mirrors OrderConfirmationService. ──

/** Mirrors OrderConfirmationService.confirmOrder's gate: sales (ticket owner) only, reachable ONLY from
 * QUOTATION_ACCEPTED (Step 5's terminal status), and only until the bridge has already run once
 * (orderConfirmedAt is set on the FIRST successful call and never cleared). */
export function canConfirmOrder(user, pr) {
  return canManageCustomerQuotation(user, pr) && pr?.status === 'QUOTATION_ACCEPTED' && !pr?.orderConfirmedAt
    && !confirmOrderBlockedReason(pr);
}

/** Mirrors OrderConfirmationService.isBridgeableTicketStatus: the bridge can only advance a ticket sitting at
 * 'draft' (or already at 'quotation_issued'). Any other ticket status makes confirmOrder 409, so the UI
 * refuses first. */
const BRIDGEABLE_TICKET_STATUSES = ['draft', 'quotation_issued'];

/** Why "ยืนยันคำสั่งซื้อ" cannot work on an accepted request, or null when nothing blocks it. */
export function confirmOrderBlockedReason(pr) {
  if (pr?.status !== 'QUOTATION_ACCEPTED' || pr?.orderConfirmedAt) return null;
  const ticketStatus = pr?.ticketStatus;
  if (ticketStatus == null || BRIDGEABLE_TICKET_STATUSES.includes(ticketStatus)) return null;
  return `ยืนยันคำสั่งซื้อไม่ได้ — สถานะงาน (ticket) เป็น '${ticketStatus}' ซึ่งไม่ตรงกับขั้นตอนนี้ `
    + `(ต้องเป็น 'draft' หรือ 'quotation_issued') กรุณาแจ้งทีมพัฒนา/ฝ่าย IT เพื่อตรวจสอบสถานะงานนี้`;
}

/** Mirrors OrderConfirmationService.createDepositNoticeFromQuotation's gate: sales (ticket owner)
 * only, reachable once the bridge action above has run (the endpoint's own precondition —
 * ticket.status=quotation_issued — is only true after confirmOrder). `acceptedQuotation` is the
 * page's new-engine quotation, when it has one: a ไม่รับมัดจำ (0%) one 409s on the server,
 * so it is not offered. The deal's deposit policy is not on the pricing-request payload. Never
 * offered while the deal has an ISSUED deposit notice (one per deal,
 * DepositNoticeService.createDraftFromQuotation). */
export function canCreateDepositNoticeFromQuotation(user, pr, acceptedQuotation = null, depositNotices = []) {
  return canManageCustomerQuotation(user, pr) && pr?.status === 'QUOTATION_ACCEPTED' && Boolean(pr?.orderConfirmedAt)
    && !(acceptedQuotation?.docStatus === 'ACCEPTED' && acceptedQuotation.depositPercent === 0)
    && !issuedDepositNotice(depositNotices);
}

/** The deal's ISSUED deposit notice (at most one is live), or null. */
export function issuedDepositNotice(depositNotices = []) {
  return (depositNotices ?? []).find((d) => d.status === 'ISSUED') ?? null;
}

/** Mirrors PricingRequestService.cancel: owner sales OR ceo, any cancellable status. */
export function canCancelPricingRequest(user, pr) {
  if (!pr) return false;
  const isOwnerOrCeo = user?.role === 'ceo'
    || actsAsOwner({ createdById: pr?.ticketCreatedById, keyedById: pr?.ticketKeyedById }, user);
  return isOwnerOrCeo && canTransition(pr.status, 'CANCELLED');
}

/**
 * Deal-level pricing-request summary for DealStagePanel's glance strip. Surfaces every
 * non-CANCELLED request rather than a single "latest" (highest-id-wins would let a DRAFT created
 * after an active IMPORT_REVIEWING request hide the request Import is working on, and a cancelled
 * newest request would make the strip vanish while an older one is live). CANCELLED requests are
 * dead ends with nothing left to track, so they are the one status excluded.
 *
 * Returns null when there is nothing live to show (no requests at all, or every request is
 * CANCELLED) so the caller can render nothing.
 */
export function activePricingRequestsSummary(pricingRequests = []) {
  const active = pricingRequests.filter((pr) => pr.status !== 'CANCELLED');
  if (active.length === 0) return null;
  const counts = {};
  for (const pr of active) {
    counts[pr.status] = (counts[pr.status] ?? 0) + 1;
  }
  return {
    total: active.length,
    counts,
    // Stable order (creation order, oldest first) rather than re-sorting by status, so the strip doesn't reshuffle
    // every time one request's status changes.
    requests: [...active].sort((a, b) => a.id - b.id),
  };
}

// Mirrors PricingRequestItemDto.resolvedFactory(): the catalog snapshot first, then Sales's own
// free text. `null` is exactly what makes FactoryQuoteService.groupByFactory refuse a line.
export function itemFactoryName(item) {
  return item?.resolvedFactoryName?.trim() || item?.factory?.trim() || null;
}

// Mirrors PricingRequestItemDto.displayName() — same fields, same precedence as the row heading
// the detail page renders, so the server's "รายการที่ N (ชื่อสินค้า)" names something visible.
export function itemDisplayName(item) {
  const name = [item?.catalogBrand ?? item?.brand, item?.catalogModel ?? item?.model]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(' ');
  return name || item?.productDescription?.trim() || '-';
}

// Statuses before FactoryQuoteService.markReadyForCosting's auto-advance to READY_FOR_CEO_REVIEW.
export const PRE_CEO_GATE_STATUSES = ['DRAFT', 'SUBMITTED', 'IMPORT_REVIEWING', 'AWAITING_FACTORY_RESPONSE'];

/**
 * After ยืนยันราคาเสนอ: why the request did NOT reach the CEO. Returns null when it did (or is
 * past that point). Client-side only, from the detail DTO + factory quotes the page already has.
 * Mirrors FactoryQuoteService.markReadyForCosting's gate, which EXEMPTS stock lines
 * (stockSource != null: no factory, no quote; setItemFactory 409s on them), so those are never
 * blamed for a factory — except an IN_TRANSIT line still missing its expectedArrivalDate.
 * Lists, in order: unrouted import lines, IN_TRANSIT lines without an ETA, factories whose
 * current quote is NOT_AVAILABLE (declined) or not yet READY_FOR_COSTING, and routed import lines
 * no current quote covers. Falls back to a neutral line when nothing is derivable.
 */
export function ceoGateBlockerMessage(request, factoryQuotes = []) {
  if (!PRE_CEO_GATE_STATUSES.includes(request?.summary?.status)) return null;
  const items = request?.items ?? [];
  const parts = [];
  const numbered = items.map((item, index) => ({ item, label: `รายการที่ ${index + 1} (${itemDisplayName(item)})` }));
  const importLines = numbered.filter(({ item }) => item.stockSource == null);

  const missing = importLines.filter(({ item }) => !itemFactoryName(item)).map(({ label }) => label);
  if (missing.length) parts.push(`ยังไม่ได้ระบุโรงงาน: ${missing.join(', ')}`);

  numbered
    .filter(({ item }) => item.stockSource === 'IN_TRANSIT' && !item.expectedArrivalDate)
    .forEach(({ label }) => parts.push(`${label} ยังไม่ได้ระบุวันที่คาดว่าจะถึง`));

  const waiting = new Set();
  const declined = new Set();
  const covered = new Set();
  for (const { current } of groupFactoryQuotesByFactory(factoryQuotes)) {
    (current.items ?? []).forEach((line) => covered.add(line.pricingRequestItemId));
    if (current.status === 'NOT_AVAILABLE') declined.add(current.factoryName);
    else if (current.status !== 'READY_FOR_COSTING') waiting.add(current.factoryName);
  }
  for (const { item } of importLines) {
    const name = itemFactoryName(item);
    if (name && !covered.has(item.id)) waiting.add(name);
  }
  declined.forEach((name) => parts.push(`โรงงาน ${name} แจ้งไม่พร้อมเสนอราคา`));
  waiting.forEach((name) => parts.push(`รอยืนยันราคาโรงงาน ${name}`));

  return parts.length ? parts.join(' · ') : 'ระบบยังไม่พบว่าครบเงื่อนไขส่งถึง CEO — ตรวจสอบรายการและราคาโรงงานอีกครั้ง';
}

/**
 * Groups a pricing request's factory quotes by factory (an explicit requirement). `factoryQuotes` holds full revision history —
 * FactoryQuoteService.receive() supersedes-and-creates-a-new-row on every response after the
 * first, and PricingRequestDetailPage has always rendered that history unfiltered — so a factory
 * asked twice can own several rows here, only one of them `current`.
 *
 * Keyed by `factoryId` when the quote resolved to a canonical factory-master row, falling back to
 * `factoryName` — `FactoryQuoteDto.factoryId` is nullable (a quote can exist against a name with
 * no catalog/config row behind it). Group order follows first-appearance order in `factoryQuotes`,
 * which the API/mock already return in a stable (creation) order, so the section does not
 * reshuffle itself between renders.
 *
 * `current` is the live quote — what the item-editing grid and ยืนยันราคาเสนอ act on. `history` is
 * every OTHER quote for that same factory, oldest first: never re-rendered as a second editing
 * grid (the mockup shows one row per item, not one row per revision), but never dropped either —
 * surfaced as the same compact "ประวัติ: ..." line this page already uses for pricing-decision and
 * customer-quotation revisions, so the audit trail stays reachable, just de-emphasised.
 */
export function groupFactoryQuotesByFactory(factoryQuotes) {
  const order = [];
  const byKey = new Map();
  for (const quote of factoryQuotes) {
    const key = quote.factoryId != null ? `id:${quote.factoryId}` : `name:${quote.factoryName}`;
    let group = byKey.get(key);
    if (!group) {
      group = { key, factoryName: quote.factoryName, quotes: [] };
      byKey.set(key, group);
      order.push(group);
    }
    group.quotes.push(quote);
  }
  return order.map((group) => {
    const sorted = [...group.quotes].sort((a, b) => a.revisionNo - b.revisionNo);
    const current = sorted.find((q) => q.current) ?? sorted[sorted.length - 1];
    return {
      ...group,
      quotes: sorted,
      current,
      history: sorted.filter((q) => q.id !== current.id),
    };
  });
}
