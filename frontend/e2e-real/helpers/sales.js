import { expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { attachSlip, apiWrite } from './api.js';

// Fixture builders for the sales-pipeline journey specs. ── Every deal is created by the test, never borrowed
// ──────────────────────────────────────── These run against a SHARED, long-lived UAT database that human
// testers navigate.

// ⚠️ THE THREE STATUS AXES ON A DEAL DO NOT SHARE A CASING CONVENTION. A deal row carries three
// independent state fields, and asserting the wrong case is a failure that reads like a broken
// feature rather than a broken test:
//
//     summary.status      TicketStatus    lowercase   'cancelled', 'quotation_issued', 'draft'
//     summary.lifecycle   DealLifecycle   UPPERCASE   'ACTIVE', 'CANCELLED', 'CLOSED_LOST'
//     summary.salesStage  DealStage       UPPERCASE   'LEAD_APPROACH', 'ORDER_RECEIVED'
//
// A cancelled deal returns `lifecycle` CANCELLED and `status` `cancelled` in the same response.
// It matters most at the confirm-order bridge, where the
// precondition is `ticket.status == 'quotation_issued'` — lowercase — while the stage it produces
// is 'ORDER_RECEIVED'. Use the constants below rather than inline literals.
export const TICKET_STATUS = {
  DRAFT: 'draft',
  QUOTATION_ISSUED: 'quotation_issued',
  CANCELLED: 'cancelled',
  CLOSED: 'closed',
};

/** The run id global-setup stamped. Every row a run creates carries it. */
export function runId() {
  const id = process.env.E2E_RUN_ID;
  if (!id) {
    throw new Error(
      'E2E_RUN_ID is not set — global-setup.js stamps it at the start of a remote run.\n' +
        '  Are you invoking playwright directly instead of `npm run test:e2e:uat`?'
    );
  }
  return id;
}

/** `2026-08-15`, in Asia/Bangkok — the timezone the backend's LocalDate fields are read in. */
function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());
}

/** `2026-09-14` — a follow-up date comfortably in the future, same timezone. */
function inThirtyDays() {
  const d = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(d);
}

/** Resolves a (customerId, projectId) pair that already exists on the target database. Deliberately does NOT
 * create either. */
async function resolveProject(session) {
  const customersResponse = await session.get('/api/customers', { failOnStatusCode: false });
  expect(customersResponse.status(), 'GET /api/customers').toBe(200);
  const { customers } = await customersResponse.json();
  expect(
    customers.length,
    'no customers exist on this database — the sales fixtures need at least one'
  ).toBeGreaterThan(0);

  for (const customer of customers) {
    const response = await session.get(`/api/customers/${customer.id}/projects`, {
      failOnStatusCode: false,
    });
    if (response.status() !== 200) continue;
    const { projects } = await response.json();
    if (projects.length > 0) {
      return { customerId: customer.id, customerName: customer.name, projectId: projects[0].id };
    }
  }

  throw new Error(
    `None of the ${customers.length} customers on this database has a project, and ` +
      'CreateTicketRequest.projectId is @NotNull — TicketService.create returns 400 without one.\n\n' +
      '  This fixture deliberately does not create a project: a per-run project would accumulate ' +
      'in a shared database with no cleanup path. Add one through the UI (or ask whoever owns ' +
      'UAT to), then re-run.'
  );
}

/** Creates a deal owned by `sales`, tracked and ready to advance. Sets `nextFollowUpAt` in the same breath, because it is half of the forward-stage readiness gate (TicketService.requireStageAdvanceReadiness) and every journey needs it for the whole run.
 * @returns {{id: number, code: string, customerId: number, projectId: number}} */
export async function createDeal(sessions, { caseName, entryChannel, items = [] } = {}) {
  const tag = runId();
  const { customerId, customerName, projectId } = await resolveProject(sessions.sales);

  const response = await apiWrite(sessions.sales, 'post', '/api/tickets', {
    // The run id leads the title so one prefix search finds everything a run touched. This is the only handle a
    // human has: sales.ticket.code is server-generated (tickets.nextTicketCode()).
    title: `${tag} ${caseName ?? 'deal'}`,
    priority: 'NORMAL',
    customerId,
    customerName,
    projectId,
    note: `created by the e2e sales suite, run ${tag}`,
    // Omitted deliberately when undefined: EntryChannel.UNSPECIFIED is legal at creation and ILLEGAL as a PATCH
    // input (setEntryChannel 400s on it), and asserting that asymmetry needs both paths to stay reachable.
    ...(entryChannel ? { entryChannel } : {}),
    items,
  });
  expect(response.status(), `POST /api/tickets (${caseName})`).toBe(200);
  const { ticket } = await response.json();

  await setTracking(sessions, ticket.summary.id, { nextFollowUpAt: inThirtyDays() });

  return {
    id: ticket.summary.id,
    code: ticket.summary.code,
    customerId,
    projectId,
  };
}

/** PUT /api/tickets/{id}/tracking — FULL REPLACE. TrackingUpdateRequest carries every tracking field, and a
 * null clears the stored value. */
export async function setTracking(sessions, ticketId, fields) {
  const response = await apiWrite(sessions.sales, 'put', `/api/tickets/${ticketId}/tracking`, fields);
  expect(response.status(), `PUT /api/tickets/${ticketId}/tracking`).toBe(200);
  return response;
}

/** POST /api/tickets/{id}/activities. `kind` is NotBlank; `activityDate` NotNull. */
export async function logActivity(sessions, ticketId, { kind = 'CALL', note } = {}) {
  const tag = runId();
  const response = await apiWrite(sessions.sales, 'post', `/api/tickets/${ticketId}/activities`, {
    activityDate: today(),
    kind,
    note: note ? `${tag} ${note}` : `${tag} e2e activity`,
  });
  expect(response.status(), `POST /api/tickets/${ticketId}/activities`).toBe(200);
  return response;
}

/** GET /api/tickets/{id} → the full TicketDto (summary, items, events, quotations). */
export async function readDeal(sessions, role, ticketId) {
  const response = await sessions[role].get(`/api/tickets/${ticketId}`, { failOnStatusCode: false });
  expect(response.status(), `${role} GET /api/tickets/${ticketId}`).toBe(200);
  const { ticket } = await response.json();
  return ticket;
}

/** The ordered STAGE_CHANGED chain, as `[{ from, to, message }]`. This is what proves a ROUTE rather than a
 * destination. `expect(salesStage).toBe('CLOSED_PAID')` would be satisfied by one illegal jump; the event
 * chain would not. */
export async function stageHistory(sessions, role, ticketId) {
  const ticket = await readDeal(sessions, role, ticketId);
  return (ticket.events ?? [])
    .filter((event) => event.kind === 'STAGE_CHANGED')
    .map((event) => ({ from: event.fromStatus, to: event.toStatus, message: event.message }));
}

/** Best-effort teardown. NEVER throws. `cancel` is owner-only (TicketService:2123 compares createdById to the
 * actor) and the `sales` persona is the owner, so it works — but teardown must not turn a passing assertion
 * red, and must not mask a real failure with a second one. */
export async function cancelDeal(sessions, ticketId) {
  try {
    await apiWrite(sessions.sales, 'post', `/api/tickets/${ticketId}/cancel`, {
      reason: 'OTHER',
      note: `${runId()} e2e teardown`,
    });
  } catch {
    // Swallowed on purpose — see the header.
  }
}

// ── The pricing-request chain ──────────────────────────────────────────────────────
//
// createDeal (above) gets a deal to LEAD_APPROACH. Everything below drives it from there to
// ORDER_RECEIVED through the PricingRequest -> FactoryQuote -> PricingDecision ->
// CustomerQuotation -> OrderConfirmation aggregate chain (backend/src/main/java/th/co/glr/hr/
// {pricingrequest,factoryquote,pricingdecision,customerquotation,orderconfirmation}/).
//
// ── Every hop's role is enforced, not a convenience ──────────────────────────────────────────
// sales creates/submits the PCR and everything customer-facing (quotation, outcome,
// confirm-order); import owns pickup through factory costing; ceo alone computes the landed
// cost and decides the selling price. A wrong role on any of these is a 403 from the real
// service (PricingRequestService/FactoryQuoteService/PricingDecisionService each keep their own
// role set — see each function's own file:line below), not a client-side convenience the mock
// would let slide.
//
// ── Currency is pinned THB throughout, on purpose ────────────────────────────────────────────
// FxResolver.resolve (pricing/FxResolver.java:34-39) returns rate 1 for THB via a synthetic
// fallback with no `sales.fx_rates` row required; any other currency needs a BOT-sourced rate
// less than 7 days old, and UAT's BOT_FX_API_TOKEN is sync:false, so that fetcher may be
// silently no-op'ing. Every currency field below — the PCR item's targetCurrency, the factory
// quote item's own currency, the pricing decision's currency — is 'THB', independently: each is
// resolved through FxResolver separately (PricingRequestService never touches FX at all; the
// factory-quote item's currency feeds LandedCostCalculator.calculate's per-line resolveFx;
// PricingDecisionService.startReview resolves a SECOND, independent FX pin for the decision's
// own currency).
//
// ── sqmPerUnit is required unconditionally, not only for a PER_SQM line ──────────────────────
// LandedCostCalculator.calculate calls resolveSqmPerPiece for EVERY line regardless of unit
// basis (pricingcosting/LandedCostCalculator.java:90, 212-234) — freight/insurance/inland are
// always priced per sqm of product. Every fixture below uses PER_PIECE for both the requested
// and quoted unit basis (the simplest basis — pricePerPiece/quantityToPieces need no conversion
// factor for it) but still supplies the factory quote item's own sqmPerUnit, which
// resolveSqmPerPiece prefers over the PCR item's requestedQtySqm/requestedQty fallback.
export const PRICING_REQUEST_STATUS = {
  DRAFT: 'DRAFT',
  SUBMITTED: 'SUBMITTED',
  IMPORT_REVIEWING: 'IMPORT_REVIEWING',
  AWAITING_FACTORY_RESPONSE: 'AWAITING_FACTORY_RESPONSE',
  READY_FOR_CEO_REVIEW: 'READY_FOR_CEO_REVIEW',
  CEO_REVIEWING: 'CEO_REVIEWING',
  APPROVED_FOR_QUOTATION: 'APPROVED_FOR_QUOTATION',
  QUOTATION_ISSUED: 'QUOTATION_ISSUED',
  QUOTATION_ACCEPTED: 'QUOTATION_ACCEPTED',
  CANCELLED: 'CANCELLED',
  SUPERSEDED: 'SUPERSEDED',
};

export const FACTORY_QUOTE_STATUS = {
  DRAFT: 'DRAFT',
  RESPONSE_RECEIVED: 'RESPONSE_RECEIVED',
  READY_FOR_COSTING: 'READY_FOR_COSTING',
};

export const PRICING_DECISION_STATUS = {
  DRAFT: 'DRAFT',
  APPROVED: 'APPROVED',
};

export const QUOTATION_STATUS = {
  DRAFT: 'DRAFT',
  ISSUED: 'ISSUED',
  ACCEPTED: 'ACCEPTED',
};

/** th.co.glr.hr.pricingrequest.PricingRequestRecipient's three values. */
export const PRICING_REQUEST_RECIPIENT = { DESIGNER: 'DESIGNER', OWNER: 'OWNER', BUYER: 'BUYER' };

/** The DealStage each recipient auto-advances the deal to on the quotation's first issue —
 * TicketService.stageForQuotationRecipient (ticket/TicketService.java:1910-1921). Exported so a spec can
 * assert the mapping without hand-copying it a second time. */
export const STAGE_FOR_RECIPIENT = {
  DESIGNER: 'QUOTE_DESIGN_SIDE',
  OWNER: 'QUOTE_OWNER',
  BUYER: 'QUOTE_BUYER',
};

/** The literal STAGE_CHANGED message every AUTOMATIC hop carries — see stageHistory's Javadoc above. */
export const AUTO_STAGE_MESSAGE = 'อัตโนมัติจากขั้นตอนของดีล';

/** Discovers a factory this database can actually cost, so PricingDecisionService.startReview (the CEO step, eight calls after this one) does not 422.
 * The costing engine's only per-factory gate is that the quote's factory exists in sales.factory_config
 * (LandedCostCalculator#costShipment, findByName). sales.price_calc_config is NOT a gate: as of V152 the engine no longer
 * reads it (LandedCostCalculator class Javadoc), so requiring a factory.country that matches one of its rows refused
 * databases — CI's demo seed among them, ISO 'IT' factories vs a free-text 'Italy' config — the engine costs fine.
 * Freight keys come from the catalog link, else the item's own Sales-entered origin country (createPricingRequest sets one).
 * @returns {{id: number, factoryName: string, email: string, currency: string, unit: string, country: string}} */
export async function resolveFactory(sessions) {
  const factoriesResponse = await sessions.import.get('/api/factory-configs', { failOnStatusCode: false });
  expect(factoriesResponse.status(), 'GET /api/factory-configs').toBe(200);
  const { factories } = await factoriesResponse.json();

  const usable = factories.find((factory) => factory.factoryName && factory.country) ?? factories.find((f) => f.factoryName);
  expect(
    usable,
    `none of the ${factories.length} rows in sales.factory_config has a name — LandedCostCalculator#costShipment 422s ` +
      'with "ไม่พบ factory config" for a quote whose factory is not configured. This is a master-data gap, not a test bug.'
  ).toBeTruthy();
  return usable;
}

/** Creates a pricing-request draft through the sales API. */
export async function createPricingRequest(
  sessions,
  ticketId,
  { factoryName, recipientType = PRICING_REQUEST_RECIPIENT.DESIGNER, requestedQty = 10 } = {}
) {
  const tag = runId();
  const response = await apiWrite(sessions.sales, 'post', `/api/tickets/${ticketId}/pricing-requests`, {
    recipientType,
    recipientLabel: `${tag} recipient`,
    targetCurrency: 'THB',
    note: `${tag} e2e pricing request`,
    clientRequestId: randomUUID(),
    items: [
      {
        brand: 'E2E',
        model: `${tag} model`,
        productDescription: `${tag} sales pipeline e2e product`,
        factory: factoryName,
        requestedQty,
        requestedQtySqm: requestedQty,
        requestedUnit: 'PCS',
        requestedUnitBasis: 'PER_PIECE',
        quantityType: 'CONFIRMED',
        // PricingRequestService#requireItemFieldsComplete: the direct-deal form's required tile fields. A draft is
        // refused 400 without them (this helper had gone stale against develop).
        color: 'E2E white',
        texture: 'R10',
        size: '60x60',
        thicknessMm: 9,
        sqmPerPiece: 0.36,
        piecesPerBox: 4,
        quantityMode: 'AREA',
        areaSqm: requestedQty,
        originCountry: 'อิตาลี',
      },
    ],
  });
  expect(response.status(), `POST /api/tickets/${ticketId}/pricing-requests`).toBe(201);
  const { pricingRequest } = await response.json();
  return pricingRequest;
}

/** Step 2. sales POST /api/pricing-requests/{id}/submit -> SUBMITTED. PricingRequestController.submit
 * (pricingrequest/PricingRequestController.java:101-105) takes no request body. */
export async function submitPricingRequest(sessions, pricingRequestId) {
  const response = await apiWrite(sessions.sales, 'post', `/api/pricing-requests/${pricingRequestId}/submit`);
  expect(response.status(), `POST /api/pricing-requests/${pricingRequestId}/submit`).toBe(200);
  const { pricingRequest } = await response.json();
  return pricingRequest;
}

/** Step 3. import POST /api/pricing-requests/{id}/pickup -> IMPORT_REVIEWING. PricingRequestController.pickup
 * (pricingrequest/PricingRequestController.java:107-111), no request body. */
export async function pickupPricingRequest(sessions, pricingRequestId) {
  const response = await apiWrite(sessions.import, 'post', `/api/pricing-requests/${pricingRequestId}/pickup`);
  expect(response.status(), `POST /api/pricing-requests/${pricingRequestId}/pickup`).toBe(200);
  const { pricingRequest } = await response.json();
  return pricingRequest;
}

/** Generates factory-email drafts without advancing the pricing request.
 * @returns {Array} the created/current FactoryQuoteDto list (one per distinct factory name */
export async function generateFactoryEmailDrafts(sessions, pricingRequestId) {
  const response = await apiWrite(sessions.import, 'post', `/api/pricing-requests/${pricingRequestId}/factory-email-drafts`);
  expect(response.status(), `POST /api/pricing-requests/${pricingRequestId}/factory-email-drafts`).toBe(200);
  const { items } = await response.json();
  return items;
}

/**
 * Step 5. import POST /api/factory-quotes/{id}/receive -> quote RESPONSE_RECEIVED; the FIRST
 * response on a PCR still IMPORT_REVIEWING also auto-advances it to AWAITING_FACTORY_RESPONSE
 * (FactoryQuoteService.receive, factoryquote/FactoryQuoteService.java:464-586 — the
 * DRAFT/REQUESTED branch at :499-538 that a freshly-drafted quote always takes).
 *
 * receive() 409s on a still-DRAFT quote ("ต้องกด ติดต่อโรงงานแล้ว ก่อนกรอกราคา"),
 * so this helper first records the factory as contacted (POST /api/factory-quotes/{id}/contacted,
 * today in Asia/Bangkok) — the real-stack equivalent of Import pressing ติดต่อโรงงานแล้ว.
 * A quote that is already past DRAFT is left alone.
 *
 * currency is pinned THB (see this file's header). sqmPerUnit is supplied even though the
 * chosen unitBasis is PER_PIECE — see this file's header on why that field is unconditional.
 *
 * Body shape ReceiveFactoryQuoteRequest / ReceiveFactoryQuoteItemRequest
 * (factoryquote/FactoryQuoteRequests.java:28-55). quotedUnit is canonicalized through the SAME
 * UnitBasis.canonicalize as unitBasis (FactoryQuoteService.java:721-722, pricingrequest/
 * UnitBasis.java:42-55) — 'PCS' is one of its recognised PER_PIECE synonyms, not arbitrary free
 * text like the PCR item's own requestedUnit.
 *
 * @param pricingRequestItemId  the PCR item id this response covers (from createPricingRequest's
 *                    returned `.items[0].id`) — must exactly match ReceiveFactoryQuoteItemRequest
 *                    .pricingRequestItemId, or validateAndNormalizeResponseItems 400s
 *                    ("การตอบกลับของโรงงานต้องครบตามรายการที่ขอไปทุกรายการเท่านั้น").
 */
export async function receiveFactoryQuote(
  sessions,
  factoryQuoteId,
  pricingRequestItemId,
  { rawUnitPrice = 150, quotedQuantity = 10 } = {}
) {
  const tag = runId();
  const contactedOn = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Bangkok' }).format(new Date());
  const contacted = await apiWrite(sessions.import, 'post', `/api/factory-quotes/${factoryQuoteId}/contacted`, { contactedOn });
  // 409 = already contacted by an earlier step of the same flow: fine, price entry is unlocked.
  expect([200, 409], `POST /api/factory-quotes/${factoryQuoteId}/contacted`).toContain(contacted.status());
  const response = await apiWrite(sessions.import, 'post', `/api/factory-quotes/${factoryQuoteId}/receive`, {
    supplierQuoteRef: `${tag}-quote`,
    defaultCurrency: 'THB',
    paymentTerms: '30% deposit, 70% before shipment',
    leadTimeText: '30 days',
    items: [
      {
        pricingRequestItemId,
        supplierProductDescription: `${tag} supplier response`,
        quotedQuantity,
        quotedUnit: 'PCS',
        unitBasis: 'PER_PIECE',
        rawUnitPrice,
        currency: 'THB',
        sqmPerUnit: 1,
        leadTimeText: '30 days',
      },
    ],
    clientRequestId: randomUUID(),
  });
  expect(response.status(), `POST /api/factory-quotes/${factoryQuoteId}/receive`).toBe(200);
  const { factoryQuote } = await response.json();
  return factoryQuote;
}

/** Marks a factory quote ready for costing; the request advances when all items resolve. */
export async function markFactoryQuoteReadyForCosting(sessions, factoryQuoteId) {
  const response = await apiWrite(sessions.import, 'post', `/api/factory-quotes/${factoryQuoteId}/mark-ready-for-costing`);
  expect(response.status(), `POST /api/factory-quotes/${factoryQuoteId}/mark-ready-for-costing`).toBe(200);
  const { factoryQuote } = await response.json();
  return factoryQuote;
}

/**
 * Step 7. ceo POST /api/pricing-requests/{id}/pricing-decisions -> decision DRAFT, PCR
 * READY_FOR_CEO_REVIEW -> CEO_REVIEWING. The landed cost is computed HERE
 * (PricingDecisionService.startReview, pricingdecision/PricingDecisionService.java:98-186 —
 * `LandedCostCalculator.calculate(summary)` at line 139); Import never submits a costing of its
 * own (the CEO owns costing — PricingCostingService is read-only).
 *
 * Body shape StartPricingDecisionRequest (pricingdecision/PricingDecisionRequests.java:11-12) —
 * every field optional. currency is pinned THB again, independently of the factory-quote item's
 * own currency pin (see this file's header) — this is the DECISION's own FX resolution
 * (PricingDecisionService.java:144-145). defaultMarginPct is supplied so every item's
 * proposedMarginPct/proposedSellingPricePerRequestedUnit is populated immediately
 * (PricingDecisionService.java:168-174, PricingDecisionRepository.WriteItem) — approve() 422s
 * ("ทุกรายการต้องระบุ margin และราคาขายขั้นต่ำก่อนอนุมัติ") on any item with a null margin.
 */
export async function startPricingDecision(sessions, pricingRequestId, { defaultMarginPct = 0.3 } = {}) {
  const tag = runId();
  const response = await apiWrite(sessions.ceo, 'post', `/api/pricing-requests/${pricingRequestId}/pricing-decisions`, {
    defaultMarginPct,
    currency: 'THB',
    ceoNote: `${tag} e2e pricing decision`,
    clientRequestId: randomUUID(),
  });
  expect(response.status(), `POST /api/pricing-requests/${pricingRequestId}/pricing-decisions`).toBe(200);
  const { decision } = await response.json();
  return decision;
}

/** NOT one of the chain's 12 numbered hops — it moves no PCR status — but load-bearing: without it, approve()
 * (step 8) always 422s. */
export async function setPricingDecisionMinimums(sessions, decisionId, items) {
  const response = await apiWrite(sessions.ceo, 'put', `/api/pricing-decisions/${decisionId}`, {
    items: items.map((item) => ({
      pricingDecisionItemId: item.id,
      minimumSellingPrice: item.frozenLandedCostPerRequestedUnitThb,
    })),
  });
  expect(response.status(), `PUT /api/pricing-decisions/${decisionId}`).toBe(200);
  const { decision } = await response.json();
  return decision;
}

/** Approves the decision using its stored item margins and makes the request ready for quotation. */
export async function approvePricingDecision(sessions, decisionId) {
  const response = await apiWrite(sessions.ceo, 'post', `/api/pricing-decisions/${decisionId}/approve`, {
    ceoNote: `${runId()} e2e approval`,
    clientRequestId: randomUUID(),
  });
  expect(response.status(), `POST /api/pricing-decisions/${decisionId}/approve`).toBe(200);
  const { decision } = await response.json();
  return decision;
}

/**
 * Step 9. sales POST /api/pricing-requests/{id}/quotations -> customer quotation DRAFT.
 * CustomerQuotationController.create (customerquotation/CustomerQuotationController.java:49-60);
 * body shape CreateCustomerQuotationRequest (customerquotation/CustomerQuotationRequests.java:
 * 13-20) — every field optional. Requires the PCR at APPROVED_FOR_QUOTATION with a current
 * APPROVED decision (CustomerQuotationService.create, :101-145) and sources every line's price
 * from PricingDecisionSalesViewDto — never from cost (sales can never see cost/margin, only the
 * approved selling price).
 *
 * Never moves the PCR status (a DRAFT quotation is not yet a commitment); a caller
 * should re-read the PCR afterward to confirm that, rather than assume it.
 */
export async function createCustomerQuotation(sessions, pricingRequestId) {
  const tag = runId();
  const response = await apiWrite(sessions.sales, 'post', `/api/pricing-requests/${pricingRequestId}/quotations`, {
    paymentTerms: '30% deposit, 70% before shipment',
    leadTime: '30 days',
    deliveryTerms: 'DAP site',
    customerNotes: `${tag} e2e customer quotation`,
    clientRequestId: randomUUID(),
  });
  expect(response.status(), `POST /api/pricing-requests/${pricingRequestId}/quotations`).toBe(201);
  const { quotation } = await response.json();
  return quotation;
}

/** Issues the quotation and advances the pricing request and recipient-specific deal stage. */
export async function issueCustomerQuotation(sessions, quotationId) {
  const response = await apiWrite(sessions.sales, 'post', `/api/customer-quotations/${quotationId}/issue`, {
    clientRequestId: randomUUID(),
  });
  expect(response.status(), `POST /api/customer-quotations/${quotationId}/issue`).toBe(200);
  const { quotation } = await response.json();
  return quotation;
}

/** Records customer acceptance and advances an issued pricing request to quotation accepted. */
export async function acceptCustomerQuotation(sessions, quotationId) {
  const tag = runId();
  const response = await apiWrite(sessions.sales, 'post', `/api/customer-quotations/${quotationId}/outcome`, {
    outcome: 'ACCEPTED',
    customerNote: `${tag} e2e customer accepted`,
    clientRequestId: randomUUID(),
  });
  expect(response.status(), `POST /api/customer-quotations/${quotationId}/outcome`).toBe(200);
  const { quotation } = await response.json();
  return quotation;
}

/** Confirms an accepted order and bridges it into ticket payment and stage tracking.
 * @returns {{ticket: object, pricingRequest: object}} OrderConfirmationResultDto */
export async function confirmOrder(sessions, pricingRequestId) {
  const response = await apiWrite(sessions.sales, 'post', `/api/pricing-requests/${pricingRequestId}/confirm-order`, {
    clientRequestId: randomUUID(),
  });
  expect(response.status(), `POST /api/pricing-requests/${pricingRequestId}/confirm-order`).toBe(200);
  const { result } = await response.json();
  return result;
}

/** GET /api/pricing-requests/{id} -> the full PricingRequestDetailDto (summary, items, events). */
export async function readPricingRequest(sessions, role, pricingRequestId) {
  const response = await sessions[role].get(`/api/pricing-requests/${pricingRequestId}`, { failOnStatusCode: false });
  expect(response.status(), `${role} GET /api/pricing-requests/${pricingRequestId}`).toBe(200);
  const { pricingRequest } = await response.json();
  return pricingRequest;
}

// ── The refusal matrix ─────────────────────────────────────────────────────────────
//
// Everything above proves a deal CAN reach a stage. This proves the guards that decide it CANNOT.
// TicketService.updateStage (ticket/TicketService.java:1497-1534) evaluates, in order:
// write-access -> lifecycle -> same-stage -> the FACT GATE -> the NOTE RULE -> READINESS. Get
// that order wrong and a refusal test can pass for the wrong reason — e.g. asserting the 400 note
// message against ORDER_RECEIVED (a fact-gated target) would actually be observing the 409 FACT
// message instead, because requireStageMoveAllowed (:1555-1574) runs requireStageFactsHold
// (:1701-1718) before updateStage's own note check ever runs. uat-sales-refusals.spec.js is
// written around this ordering explicitly; see that file's own header.

/** POST /api/tickets/{id}/stage as `role` — TicketController.updateStage (ticket/TicketController.java:203-209),
 * body shape UpdateStageRequest{stage, note} (ticket/TicketController.java:303-304), decided by
 * TicketService.updateStage (ticket/TicketService.java:1497-1534). */
export async function advanceStage(
  sessions,
  role,
  ticketId,
  targetStage,
  { note = null, expect: expectation = 'ok' } = {}
) {
  await logActivity(sessions, ticketId, { note: `advanceStage clock reset before -> ${targetStage}` });
  const response = await apiWrite(sessions[role], 'post', `/api/tickets/${ticketId}/stage`, {
    stage: targetStage,
    note,
  });
  const wantStatus = expectation === 'ok' ? 200 : expectation;
  expect(
    response.status(),
    `${role} POST /api/tickets/${ticketId}/stage -> ${targetStage} (note=${JSON.stringify(note)})`
  ).toBe(wantStatus);
  return response;
}

/** GET /api/tickets/{id}/actions -> the server's own per-stage verdicts. See refusal #6, which recomputes the
 * same predicate independently in JS and asserts agreement for all 15 stages. */
/** ⚠️ `allowed` IS TIME-DEPENDENT. Only assert `allowed` after logActivity(), or you are asserting the clock
 * rather than the rule — Case B's first version did exactly that, expected true, and the server was right to
 * say false. */
export async function stageDecisions(sessions, role, ticketId) {
  const response = await sessions[role].get(`/api/tickets/${ticketId}/actions`, { failOnStatusCode: false });
  expect(response.status(), `${role} GET /api/tickets/${ticketId}/actions`).toBe(200);
  const { stageDecisions: decisions } = await response.json();
  return decisions;
}

// ── The four route journeys (Cases A-D) ────────────────────────────────────────────
//
// DealStage.java:78-100 (Javadoc on ORDER's own Javadoc block, "the owner's four real sales
// routes") names four routes through the 15-stage pipeline that are NOT a straight walk through
// DealStage.ORDER (:67-73):
//
//   A  designer -> owner -> contractor, the full route:
//      S1->S2->S4->S3->S5->S6->S7->S8->S9->S10->(S11)->S12…S17->S18->S19∥S20
//   B  the owner buys direct: skips S3, S4, S7, S8 (no designer, no separate buyer)
//   C  a contractor arrives with a BOQ and spec already in hand: starts at S8, skipping S1-S7
//   D  everything already in stock: skips S12-S17 (PROCUREMENT) only
//
// `expect(salesStage).toBe('CLOSED_PAID')` proves a DESTINATION; it is satisfied by any route
// that happens to end there, including an illegal one. expectRoute below proves the ROUTE.

/**
 * Asserts `history` (from {@link stageHistory}) is a legitimate, unbroken, non-oscillating walk
 * that lands exactly on `expectedStages`, with the stated provenance on every hop.
 *
 * Four independent checks — independent in the sense that each is computed without leaning on
 * whether another one passed, so a bug that would fool one cannot also fool the rest:
 *
 *   1. CHAIN CONTINUITY — hop[i].from === hop[i-1].to for every i. Catches an interleaved write
 *      (a STAGE_CHANGED event from a concurrent actor landing between two of this test's own
 *      hops) that landed on the right stages in the wrong order.
 *   2. EXACT WALK — `[expectedStages[0], ...history.map(h => h.to)]` deep-equals `expectedStages`.
 *      A missing hop and an extra hop both fail this; a set/subset comparison would catch
 *      neither (a route that visits every expected stage PLUS one illegal detour is still a
 *      superset match).
 *   3. NO STAGE VISITED TWICE — computed from the walked sequence ALONE, never by consulting
 *      `expectedStages`, specifically so a wrong `expectedStages` could never accidentally
 *      launder an oscillating real route (A->B->A) into a passing test. A dedup over the exact
 *      same array checked in #2 would not be independent in that sense.
 *   4. PROVENANCE — `expectedMessages[i]` is compared against `history[i].message`.
 *      {@link AUTO_STAGE_MESSAGE} for a hop the SYSTEM advanced (issuing a quotation,
 *      confirming an order, receiving goods, completing delivery, confirming final payment);
 *      the caller's literal note (`null` throughout every case here) for a hop a human
 *      drove through POST /stage. Proves the SYSTEM walked the auto hops rather than the test
 *      clicking them there by hand — a route with the right stages but every hop manual would be
 *      a materially different, and wrong, claim about this pipeline.
 *
 * @param history          stageHistory()'s return — `[{from, to, message}]`.
 * @param expectedStages   the full walked sequence, starting stage included —
 *                          `[start, hop1.to, hop2.to, ...]`. One longer than `history`.
 * @param expectedMessages one entry per hop (same length as `history`) — {@link AUTO_STAGE_MESSAGE}
 *                          or the exact note (`null` for every manual hop here).
 */
export function expectRoute(history, expectedStages, expectedMessages) {
  expect(
    Array.isArray(history) && history.length > 0,
    `expectRoute: history must have at least one hop (got ${JSON.stringify(history)}) — an empty ` +
      'history has no starting stage to walk from; assert stageHistory() directly for that case ' +
      "(Case C's baseline does exactly that)."
  ).toBe(true);
  expect(
    expectedMessages.length,
    `expectRoute: expectedMessages must have exactly one entry per hop (${history.length} hops, ` +
      `got ${expectedMessages.length} messages)`
  ).toBe(history.length);

  // 1. Chain continuity.
  for (let i = 1; i < history.length; i++) {
    expect(
      history[i].from,
      `expectRoute: hop ${i} (${history[i].from} -> ${history[i].to}) does not continue from hop ` +
        `${i - 1}'s destination (${history[i - 1].to}) — an interleaved write, or two runs of this ` +
        'test colliding on the same deal'
    ).toBe(history[i - 1].to);
  }

  // 2. Exact walk: the starting stage plus every hop's destination, in order.
  const walked = [history[0].from, ...history.map((hop) => hop.to)];
  expect(
    walked,
    'expectRoute: the actual walked stage sequence must exactly equal the expected route — a ' +
      'missing hop, an extra hop, or a wrong order all fail this'
  ).toEqual(expectedStages);

  // 3. No stage visited twice — derived from `walked` alone (never from `expectedStages`), so an oscillating
  // real route cannot be "expected" into passing by a matching-but-wrong expectation.
  expect(
    new Set(walked).size,
    `expectRoute: a stage was visited more than once in the actual route — ${JSON.stringify(walked)}`
  ).toBe(walked.length);

  // 4. Provenance per hop: AUTO_STAGE_MESSAGE for a system advance, the caller's note otherwise.
  expect(
    history.map((hop) => hop.message),
    'expectRoute: per-hop provenance must match — an AUTO_STAGE_MESSAGE hop the test expected to ' +
      'be manual (or vice versa) means the route was not actually driven the way this test claims'
  ).toEqual(expectedMessages);
}

/** Asserts none of `stages` was ever visited — as a `from` OR a `to` — across `history`. */
export function expectNeverEntered(history, stages) {
  const touched = new Set(history.flatMap((hop) => [hop.from, hop.to]));
  for (const stage of stages) {
    expect(
      touched.has(stage),
      `expectNeverEntered: ${stage} was entered (as a hop's from or to) but this route must never ` +
        `touch it — actual touched stages: ${JSON.stringify([...touched])}`
    ).toBe(false);
  }
}

/**
 * POST /api/tickets/{id}/entry-channel — labels how the deal arrived. TicketController.entryChannel
 * (ticket/TicketController.java:263-269); TicketService.setEntryChannel (ticket/TicketService.java:
 * 2000-2030) is gated by requireDealOwnership (owner sales rep / sales_manager / ceo — NOT a fixed
 * role set, unlike most of this file's other new helpers) and refuses EntryChannel.UNSPECIFIED as
 * an INPUT even though it is legal as the stored default (V144).
 *
 * No note is required the first time a channel is stated — entryChannelIsStated (:2439-2443) reads
 * false for the UNSPECIFIED default every deal in this suite starts at (createDeal never passes
 * entryChannel), so `changingExistingNonDefault` is false and the 400 never fires.
 *
 * @param value one of EntryChannel's three real routes — DESIGNER_LED / OWNER_DIRECT / BUYER_DIRECT
 *              — the exact three literals Cases A/B/C are named after in the spec.
 */
export async function setEntryChannel(sessions, ticketId, value, { note = null } = {}) {
  const response = await apiWrite(sessions.sales, 'post', `/api/tickets/${ticketId}/entry-channel`, {
    value,
    note,
  });
  expect(response.status(), `sales POST /api/tickets/${ticketId}/entry-channel -> ${value}`).toBe(200);
  const { ticket } = await response.json();
  return ticket;
}

/**
 * POST /api/tickets/{id}/deposit-policy — TicketController.depositPolicy (ticket/
 * TicketController.java:271-277); TicketService.waiveDeposit requires the OWNING sales rep, or
 * sales_manager as a backup (see TicketService#canSetDepositPolicy) and a
 * non-blank reason, and refuses (409) once a real deposit notice has actually been issued —
 * paymentStatus must still be null or CUSTOMER_CONFIRMED (DepositPolicy.NON_REQUIRED =
 * {NOT_REQUIRED, WAIVED, CREDIT_CUSTOMER}).
 *
 * ⚠️ This is called as `sessions.sales`, not `sessions.account`, and that is not a workaround: every deal this file drives
 * is created via createDeal(sessions.sales, ...) so sessions.sales is always the
 * deal's createdById, and sessions.sales is also always
 * the OWNING rep TicketService#canSetDepositPolicy requires.
 *
 * ⚠️ Needed BEFORE, not merely "at some point before", any deposit-gated step these journeys reach
 * without ever running the real DepositNoticeService document flow:
 *   - issuing a per-factory ใบขอซื้อ (issueImportRequestDraft) is gated on the same deposit
 *     condition (TicketService#requireImportRequestIssuable), so waive BEFORE issuing.
 *   - confirmFinalPayment's canConfirmFinalPaymentNow (:1470-1481) accepts the identical
 *     bypass — `bypassesDepositNotice(depositPolicy) && paymentStatus === CUSTOMER_CONFIRMED`.
 *
 * @param opts.policy default 'NOT_REQUIRED' — the literal every case here uses.
 */
export async function waiveDeposit(sessions, ticketId, { policy = 'NOT_REQUIRED', reason }) {
  const response = await apiWrite(sessions.sales, 'post', `/api/tickets/${ticketId}/deposit-policy`, {
    policy,
    reason,
  });
  expect(response.status(), `sales POST /api/tickets/${ticketId}/deposit-policy -> ${policy}`).toBe(200);
  const { ticket } = await response.json();
  return ticket;
}

/**
 * POST /api/tickets/{id}/import-requests — ImportRequestController.createDrafts: one ใบขอซื้อ,
 * created AND ISSUED in the same call, per FACTORY. This is how every deal starts its import: the
 * one-click legacy `POST /api/tickets/{id}/import-request` (issueImportRequest) answers 409 for
 * every deal. Needs the deal's OWNING sales rep (or ceo); an unconfirmed deal is confirmed first (spec 0024);
 * each line must resolve to a factory (PCR item factory, catalogue link or typed name), else 409
 * "รายการนี้ยังไม่ได้ระบุโรงงาน". A deal whose lines are all covered from stock answers 409
 * "ดีลนี้ไม่มีรายการที่ต้องออกใบขอซื้อ".
 *
 * @param opts.expect 'ok' (default, asserts 200 and returns the rows) or an exact status — Case D
 *                    asserts 409 through this same call.
 */
export async function createImportRequestDrafts(sessions, ticketId, { expect: expectation = 'ok' } = {}) {
  if (expectation === 'ok') { // no IR goes out without product codes (V293): type the missing ones, as the code step does
    const { lineCodes } = await (await sessions.sales.get(`/api/tickets/${ticketId}/import-requests/coverage`)).json();
    const codes = lineCodes.filter((l) => l.missing).map((l) => ({ ticketItemId: l.ticketItemId, code: `E2E-${l.ticketItemId}` }));
    if (codes.length > 0) {
      const typed = await apiWrite(sessions.sales, 'post', `/api/tickets/${ticketId}/import-requests/line-codes`, { codes });
      expect(typed.status(), `sales POST /api/tickets/${ticketId}/import-requests/line-codes`).toBe(200);
    }
  }
  const response = await apiWrite(sessions.sales, 'post', `/api/tickets/${ticketId}/import-requests`, {});
  const wantStatus = expectation === 'ok' ? 200 : expectation;
  expect(response.status(), `sales POST /api/tickets/${ticketId}/import-requests`).toBe(wantStatus);
  if (wantStatus !== 200) {
    return response;
  }
  const { importRequests } = await response.json();
  return importRequests;
}

/**
 * POST /api/import-requests/{id}/issue — owning rep / ceo issues one factory's DRAFT. The FIRST issue
 * on a deal also sets fulfillment_status IR_ISSUED and auto-advances the deal to PROCUREMENT
 * (TicketService#recordFirstImportRequestIssued). Gated on the deposit (waiveDeposit first).
 */
export async function issueImportRequestDraft(sessions, importRequestId) {
  const response = await apiWrite(sessions.sales, 'post', `/api/import-requests/${importRequestId}/issue`, {});
  expect(response.status(), `sales POST /api/import-requests/${importRequestId}/issue`).toBe(200);
  const { importRequest } = await response.json();
  return importRequest;
}

/**
 * POST /api/import-requests/{id}/advance-step — import/ceo moves ONE factory's ISSUED row to
 * `targetStep` (ORDERED, PICKED_UP, IN_TRANSIT, AWAITING_CUSTOMS, RECEIVED). When the LAST required
 * factory reaches RECEIVED the server rolls the deal up to GOODS_RECEIVED and auto-advances it to
 * DELIVERY_SCHEDULING — the only non-stock way there, replacing the legacy ir-sent / shipping /
 * goods-received clicks (those now 409 on any deal holding a per-factory row).
 */
export async function advanceImportStep(sessions, importRequestId, targetStep) {
  const response = await apiWrite(sessions.import, 'post', `/api/import-requests/${importRequestId}/advance-step`, {
    targetStep,
  });
  expect(response.status(), `import POST /api/import-requests/${importRequestId}/advance-step -> ${targetStep}`).toBe(200);
  const { importRequest } = await response.json();
  return importRequest;
}

/**
 * POST /api/tickets/{id}/reserve-stock — despite the name, and despite TicketEventKind.
 * STOCK_RESERVED, **nothing is reserved**: see TicketService.reserveStock's own Javadoc (ticket/
 * TicketService.java:926-983) for the full "this is an uncorroborated sales declaration, not an
 * inventory system" warning. TicketController.reserveStock (ticket/TicketController.java:106-114);
 * TicketService.reserveStock (:984-1034) is gated by canDeclareStockCoverage (:2517-2520 — the
 * deal OWNER, or import, or ceo; sales_manager is deliberately excluded) AND floored at
 * DealStage.ORDER_RECEIVED (stockCoverageStageReached, :2551-2553 — a 409 below it).
 *
 * When every line is FULLY covered (qtyFromStock >= qty on every item), sets fulfillment_status
 * FROM_STOCK and auto-advances straight to DealStage.DELIVERY_SCHEDULING (:1020-1031) — skipping
 * PROCUREMENT entirely and PERMANENTLY: {@link createImportRequestDrafts} then refuses 409 (nothing left
 * to order), which is what makes "this
 * route skipped procurement" a structural fact rather than an ordering coincidence.
 *
 * @param role   'ceo' only — every other role gets 403; the rep declares stock through
 *               POST /api/tickets/{id}/procurement-source (the "จัดซื้อสินค้า" dialog) instead.
 * @param lines  [{itemId, qtyFromStock}] — read real item ids/quantities off a fresh
 *               `readDeal(...).items`, never invented. Ticket items are populated by
 *               confirmOrder's own reconciliation (OrderConfirmationService.reconcileTicketItems,
 *               orderconfirmation/OrderConfirmationService.java:269-307) — createDeal's `items`
 *               option is NOT what ends up here, since none of these PCR items carry a
 *               sourceTicketItemId (see createPricingRequest's own doc), so reconcileTicketItems
 *               always takes its INSERT branch and creates a wholly new ticket_item row from the
 *               confirmed pricing request's own quantity.
 */
export async function declareStockCoverage(sessions, role, ticketId, lines) {
  const response = await apiWrite(sessions[role], 'post', `/api/tickets/${ticketId}/reserve-stock`, { lines });
  expect(response.status(), `${role} POST /api/tickets/${ticketId}/reserve-stock`).toBe(200);
  const { ticket } = await response.json();
  return ticket;
}

/**
 * Delivers everything left on the deal, the way the app does it (request #141, spec 0026): the owning rep makes a delivery
 * request, picks the tax invoice customer (the deal's own) and sends it; then the warehouse manager records the request as
 * delivered in full. No tax invoice is confirmed here, so the record carries a note (required).
 *
 * The old POST /api/tickets/{id}/deliveries[/complete] routes answer 403 to everyone now: sales may no longer record goods
 * (TicketService#canRecordGoods) and the warehouse never reads the priced deal they return (TicketController).
 *
 * The demo seed's one warehouse person counts as the manager (WarehouseStaff#managerRecipientIds). The UAT seed has no
 * warehouse persona, so uat-sales-journeys.spec.js cannot pass this step until one is seeded there.
 *
 * The source is STOCK for a deal fulfilled from stock, else WAREHOUSE, which needs the goods received first: see
 * {@link markGoodsReceived}. Recording the last goods moves the deal to DELIVERED. Returns the deal as the owning rep reads it.
 */
export async function completeDelivery(sessions, ticketId, { note, recipientName } = {}) {
  expect(sessions.warehouse, 'completeDelivery needs a warehouse manager session').toBeTruthy();
  const step = async (role, method, path, data) => {
    const response = await apiWrite(sessions[role], method, path, data);
    expect(response.status(), `${role} ${method.toUpperCase()} ${path}: ${await response.text()}`).toBe(200);
    return (await response.json()).round;
  };
  const deal = await readDeal(sessions, 'sales', ticketId);
  const draft = await step('sales', 'post', `/api/tickets/${ticketId}/delivery-requests`, {});
  await step('sales', 'patch', `/api/delivery-requests/${draft.id}`, {
    invoiceCustomerId: deal.summary.customerId,
    invoiceCustomerSource: 'DEAL',
  });
  await step('sales', 'post', `/api/delivery-requests/${draft.id}/send`, { systemDocs: [] });
  await step('warehouse', 'post', `/api/delivery-requests/${draft.id}/deliveries`, {
    complete: true,
    note: note ?? null,
    recipientName: recipientName ?? null,
    noInvoiceNote: 'e2e: ส่งก่อนออกใบกำกับ',
  });
  return readDeal(sessions, 'sales', ticketId);
}

/**
 * POST /api/finance/deals/{id}/final-payment — FinanceDealController.confirmFinalPayment (finance/), which
 * delegates to TicketService.confirmFinalPayment. The response is the finance view
 * `{ deal }` (deal.salesStage, deal.money.*), not `{ ticket }`. TicketService.confirmFinalPayment
 * requires PAYMENT_RECORD_ROLES (account ONLY, no CEO fallback) and canConfirmFinalPaymentNow (paymentStatus AWAITING_FINAL_PAYMENT or
 * DEPOSIT_PAID, or a bypass deposit policy with paymentStatus CUSTOMER_CONFIRMED — see
 * {@link waiveDeposit}). Always called as sessions.account below — never sessions.ceo.
 *
 * Records the full outstanding balance via recordPaymentInternal -> reconcilePaymentStatus, or —
 * if the deal is somehow already fully covered — advances the payment track directly (:1220-1234);
 * either path ends in maybeAdvanceClosedPaid (:1341 / :1231). DealStage.CLOSED_PAID only fires once
 * BOTH FULLY_PAID and FULLY_DELIVERED hold (closedPaidFactsHold, :1755-1757), so this must run
 * AFTER {@link completeDelivery} to actually land there — calling it first would silently no-op
 * the stage advance while still moving the payment track, which is why this file always sequences
 * them delivery-then-payment.
 */
export async function confirmFinalPayment(sessions, ticketId) {
  // Large enough to cover any deal this suite builds; a slip short of the balance is refused.
  const slipId = await attachSlip(sessions.account, ticketId, 999999999);
  const response = await apiWrite(sessions.account, 'post', `/api/finance/deals/${ticketId}/final-payment`, { slipId });
  expect(response.status(), `account POST /api/finance/deals/${ticketId}/final-payment`).toBe(200);
  const { deal } = await response.json();
  return deal;
}

/**
 * Runs the pricing-request chain (steps 1-10: createPricingRequest through
 * issueCustomerQuotation) for ONE recipient, stopping right after `issue` — the call that trips
 * TicketService.advanceStageForCustomerQuotationIssue (STAGE_FOR_RECIPIENT). Does NOT accept the
 * quotation or confirm the order; see {@link runPricingChainToOrder} for the version that also
 * does the tail.
 *
 * Exists because Case A drives THREE independent chains (DESIGNER -> OWNER -> BUYER) on one deal
 * — "a deal has one sales_stage and one live PCR at a time" is a business
 * discipline this helper enforces by construction (each call is a fresh, self-contained chain),
 * not a constraint PricingRequestService.createDraft itself checks (it has none — confirmed by
 * reading it: no gate on any OTHER pricing request the ticket may already carry).
 *
 * @returns {{pricingRequestId: number, quotationId: number}}
 */
export async function runPricingChainToIssue(
  sessions,
  ticketId,
  { factoryName, recipientType, requestedQty = 10 }
) {
  const pcr = await createPricingRequest(sessions, ticketId, { factoryName, recipientType, requestedQty });
  const pcrId = pcr.summary.id;
  const pcrItemId = pcr.items[0].id;

  await submitPricingRequest(sessions, pcrId);
  await pickupPricingRequest(sessions, pcrId);

  const drafts = await generateFactoryEmailDrafts(sessions, pcrId);
  const receivedQuote = await receiveFactoryQuote(sessions, drafts[0].id, pcrItemId);
  await markFactoryQuoteReadyForCosting(sessions, receivedQuote.id);

  const decision = await startPricingDecision(sessions, pcrId, { defaultMarginPct: 0.3 });
  await setPricingDecisionMinimums(sessions, decision.id, decision.items);
  await approvePricingDecision(sessions, decision.id);

  const quotation = await createCustomerQuotation(sessions, pcrId);
  const issued = await issueCustomerQuotation(sessions, quotation.id);

  return { pricingRequestId: pcrId, quotationId: issued.id };
}

/**
 * {@link runPricingChainToIssue} plus the tail (recordOutcome ACCEPTED -> confirm-order) —
 * the only way S10+ (ORDER_RECEIVED and beyond) becomes reachable at all: ORDER_RECEIVED is
 * fact-gated on payment_status, whose only writer is confirmCustomer, reachable only via
 * confirm-order from PCR QUOTATION_ACCEPTED (see confirmOrder's own doc above in this file).
 *
 * Do not use this for a chain that needs a MANUAL stage move inserted between `issue` and
 * `confirm-order` (Cases A, B and D all do — the manual move to NEGOTIATION must happen before
 * confirm-order's own auto-advance would otherwise jump straight past it). Call
 * {@link runPricingChainToIssue}, insert the manual move via `advanceStage`, then call
 * `acceptCustomerQuotation` + `confirmOrder` directly.
 *
 * @returns {{pricingRequestId: number, quotationId: number, ticket: object}}
 */
export async function runPricingChainToOrder(sessions, ticketId, opts) {
  const { pricingRequestId, quotationId } = await runPricingChainToIssue(sessions, ticketId, opts);
  await acceptCustomerQuotation(sessions, quotationId);
  const result = await confirmOrder(sessions, pricingRequestId);
  return { pricingRequestId, quotationId, ticket: result.ticket };
}

// ── Direct (deal-level) quotations ───────────────────────────────────────────────────────────
const DIRECT_QUOTATION_ITEM = {
  lineType: 'TILE',
  brand: 'Pietre Di Sardegna',
  model: 'Pietre Di Sardegna',
  color: 'Punta Molara',
  texture: 'R11',
  sizeText: '60x120',
  thicknessMm: 2,
  sqmPerPiece: 0.72,
  quantityMode: 'AREA',
  areaSqm: 120,
  wastageMode: 'PERCENT',
  wastageValue: 10,
  piecesPerBox: 2,
  unitPrice: 1748.13,
  discountPct: 0,
  originCountry: 'อิตาลี',
  leadTimeMinDays: 75,
  leadTimeMaxDays: 90,
  locationLabel: null,
};

export function inDays(days) {
  const bangkokToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());
  const date = new Date(`${bangkokToday}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** QuotationEditorPage#buildUpsertPayload's shape. `recipientType` is OMITTED (never null) when
 * there is none — exactly how that method spreads it. */
export function directQuotationBody(recipientType) {
  return {
    contactId: null,
    deptCode: 'P003',
    unitCode: 'D002',
    offerDate: inDays(0),
    depositPercent: 50,
    remainderMode: 'ON_DELIVERY',
    creditDays: null,
    validityDays: 30,
    validityMode: 'DAYS',
    validityUntil: null,
    customerNotes: null,
    priceMode: 'NET',
    documentLanguage: 'TH',
    currency: 'THB',
    printedByDisplayId: null,
    salesRepDisplayId: null,
    projectName: null,
    omitContactHonorific: false,
    orderedByName: null,
    items: [DIRECT_QUOTATION_ITEM],
    ...(recipientType ? { recipientType } : {}),
  };
}
