/* Hallmark · genre: modern-minimal · macrostructure: Workbench · design-system: design.md · designed-as-app
 * Tokens only (no new colour/font/radius); radius on the DESIGN.md §8 scale, see also §20
 * (anti-patterns). The ใบเสนอราคา panel's route choice is two sibling header buttons (no
 * dialog, §16); ใบเสนอราคาตรง is hidden while the deal holds a live คำขอราคา.
 */
import { flushSync } from 'react-dom';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api, ROLE_PERMISSIONS } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { canAccessPath } from '../../app/permissions.js';
import { Breadcrumbs } from '../../components/common/Breadcrumbs.jsx';
import { Button, buttonVariants } from '../../components/common/Button.jsx';
import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { ConfirmOrderDialog } from '../quotations/ConfirmOrderDialog.jsx';
import { EmptyState } from '../../components/common/EmptyState.jsx';
import { fieldErrorId } from '../../components/common/FormField.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { OverflowMenu } from '../../components/common/OverflowMenu.jsx';
import { Panel } from '../../components/common/Layout.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { PhoneFold } from './PhoneFold.jsx';
import { Skeleton, SkeletonText } from '../../components/common/Skeleton.jsx';
import { Tabs, TabPanel } from '../../components/common/Tabs.jsx';
import {
  dealLostReasonLabel,
  dealStageLabel,
  formatFileSize,
  formatThaiDate,
  formatMoney,
  quotationRecipientLabel,
  quotationStatusLabel,
} from '../../utils/format.js';
import { downloadBlob } from '../../utils/download.js';
import { activePricingRequestsSummary } from '../pricingRequests/pricingRequestMeta.js';
import { PricingRequestPanel } from '../pricingRequests/PricingRequestPanel.jsx';
import { CANCEL_REASON_LABEL } from './stageMeta.js';
import { CancelDealModal } from './CancelDealModal.jsx';
import { ReopenCancelledModal } from './ReopenCancelledModal.jsx';
import { hasActivitySince, isReadyToAdvance, lastStageChangeAt, STAGE_ADVANCE_GATE_HINT, STAGE_ADVANCE_GATE_MESSAGE } from './dealTrackingMeta.js';
import { DealAttachmentsPanel } from './DealAttachmentsPanel.jsx';
import { createDepositNoticeDraft, depositNoticesQueryOptions, pickDepositNotice } from '../deposits/createDepositNoticeDraft.js';
import { DealDocumentRegister, canReadStoredImportRequests } from './DealDocumentRegister.jsx';
import { ProcurementSourceDialog } from './ProcurementSourceDialog.jsx';
import { RemainingInvoiceDialog } from './RemainingInvoiceDialog.jsx';
import { DealFulfilmentPanel } from './DealFulfilmentPanel.jsx';
import { DeliveryRoundsPanel } from './delivery/DeliveryRoundsPanel.jsx';
import { deliveryRoundsQueryOptions, requestActionLabel, shipPrimaryOf } from './delivery/deliveryRoundsQuery.js';
import { thaiDateTime } from './delivery/deliveryRound.js';
import { DealHistoryPanel } from './DealHistoryPanel.jsx';
import { depositOutsidePortalOf, hasNoDeposit } from '../finance/moneyMilestone.js';
import { DealLegacyQuotations } from './DealLegacyQuotations.jsx';
import { DealPaymentSection } from './DealPaymentSection.jsx';
import { CreditNotes } from '../creditNotes/CreditNotes.jsx';
import { SlipWhoTable } from '../paymentSlips/PaymentSlips.jsx';
import { ExpectedPaymentsPanel } from '../salesBoard/ExpectedPaymentsPanel.jsx';
import { ADD_EXPECTED_PARAM } from '../salesBoard/cashFormat.js';
import { DealQuotationPanel } from './DealQuotationPanel.jsx';
import {
  canReviseDealQuotation, orderConfirmationOf, canViewDealQuotation, newestQuotationByRequest,
  DEAD_PRICING_REQUEST_STATUSES, stageForQuotationRecipient, dealQuotationStatusLabel,
} from '../quotations/quotationMeta.js';
import {
  AwaitingInvoiceNotice, canMoveDealToS2, DealStagePanel, NextStageLine, nextStageLine,
} from './DealStagePanel.jsx';
import { DealHeader } from './DealHeader.jsx';
import { DealInfoCard } from './DealInfoCard.jsx';
import { DealItemsPanel, useDealItemsEdit } from './DealItemsPanel.jsx';
import { DealLatestQuotationItems } from './DealLatestQuotationItems.jsx';
import { DealQuickActions, DealSampleDialog } from './DealQuickActions.jsx';
import { DealContactsCard, DealDocumentsCard, RecentActivityCard } from './DealOverviewCards.jsx';
import {
  DealFilesTab, DealMoneyTab, DealOverviewTab, DealQuoteTab, DealShipTab,
} from './DealTabBodies.jsx';
import { repStepIndex } from './dealSteps.js';
import { latestPricedQuotation } from './dealTimeline.js';
import { nextStepFor } from './nextStep.js';
import { NextStepCard, actorForGate, stepFromPath } from './NextStepCard.jsx';
import { DealPartiesPanel } from './DealPartiesPanel.jsx';
import { AddOnOrderSheet } from './AddOnOrderSheet.jsx';
import { BidOutcomeModal } from './BidOutcomeModal.jsx';
import { DealWaiverCard } from './DealWaiverCard.jsx';
import { DealIrBeforeDepositCard } from './DealIrBeforeDepositCard.jsx';
import { DealStageCorrectionCard } from './DealStageCorrectionCard.jsx';
import { canOpenAddOn } from './orderChain.js';
import { OrderSwitcher, useProjectOrders } from './OrderSwitcher.jsx';
import { RoundFilesSection } from './delivery/RoundFilesSection.jsx';
import { ProjectOrdersCard, ProjectQuotationsByOrder, ProjectTotalsTiles } from './ProjectOrdersCard.jsx';
import {
  buyerParties, isAwaitingBidOutcome, isBiddingParty,
} from './dealPartyMeta.js';
import { visibleSections } from './salesViewScope.js';
import { isOversightReader } from './dealOwnership.js';
import {
  findStage, nextOnRoute, offRoutePartiesFor, routePositionForChannel, stageIndexIn, useStageCatalog,
} from './stageCatalog.js';
import { PARTY_LABEL } from './salesActions.js';
import {
  resolveTicketDetailTab, TICKET_DETAIL_TABS, visibleTicketDetailTabIds,
} from './ticketDetailTabs.js';
import { isRemainingInvoiceReady, pickRemainingInvoice } from './remainingInvoiceReadiness.js';
import { actsAsOwner, holdsAllSalesDocumentsGrant, isSalesOwner } from './dealOwnership.js';
import { invalidateDealDocuments, useDocumentChain } from '../documentChain/documentChain.js';
import { quoteNextPartyBanner, resolveWorkState, secondaryWorkActions } from './workState.js';

// Ticket-detail IA rebuild Phase 1 (see
// docs/ui-repair/02-information-architecture/TICKET_INFORMATION_ARCHITECTURE.md
// "Action bar (sticky)"): where the sticky primary button sends the viewer
// when workState.js hands back an action this page has no dedicated `can.*`
// button for (FOLLOW_UP/LOG_ACTIVITY/RECORD_DELIVERY for sales; the
// fulfilment chain for import; the deposit/final-payment/close-ready steps
// for account) — an
// in-page anchor id when the real control already lives further down THIS
// page, so the button scrolls to it instead of duplicating its logic (never
// a second copy of a mutation the real panel already owns and gates).
// Import's pickup step and account's commission step point at a different
// ROUTE entirely (nextImportAction/nextAccountAction's own `to`), handled
// separately below. CREATE_PCR/ISSUE_QUOTATION/CONFIRM_ORDER are NOT
// scroll targets — CREATE_PCR/CONFIRM_ORDER open their owning panel via a
// forwardRef (see pricingRequestPanelRef/dealQuotationPanelRef below) and
// ISSUE_QUOTATION writes its quotation on this page, so they are deliberately
// absent from this map.
const IN_PAGE_JUMP_TARGET = {
  // salesActions.js SALES_ACTION keys
  // The follow-up date lives on ข้อมูลงาน; an activity is logged from the timeline's "+ บันทึก".
  follow_up: 'deal-tracking-panel',
  log_activity: 'deal-timeline-panel',
  // Stages 13-14 (ส่งมอบสินค้า) belong to Sales too, additive to import/CEO: salesActions.js's
  // RECORD_DELIVERY bucket reuses importActions.js's nextFulfilmentActionCode (not
  // nextImportAction), so it needs its own entry. Import's camelCase `recordDelivery` below is
  // unreachable (nextImportAction no longer emits it) but kept: it maps to this same panel, so it is
  // already correct if import is ever re-prompted.
  record_delivery: 'deal-fulfilment-panel',
  // importActions.js codes
  issueImportRequest: 'deal-fulfilment-panel',
  markIrSent: 'deal-fulfilment-panel',
  markShipping: 'deal-fulfilment-panel',
  markGoodsReceived: 'deal-fulfilment-panel',
  recordDelivery: 'deal-fulfilment-panel',
  // accountActions.js keys (chaseOverdue/confirmDeposit/confirmFinalPayment/confirmCloseReady) are
  // deliberately absent: account works a deal on /finance/deals/:id, so the sticky bar navigates
  // to the resolver's `to` instead of scrolling to a control on this page.
};

// Every jump target above (and the ref-opened CREATE_PCR/CONFIRM_ORDER panels) lives inside a
// conditionally-MOUNTED TabPanel (Tabs.jsx keeps only the active tab's children mounted). A trigger
// OUTSIDE the tabs (the sticky header primary CTA, the "⋯" overflow menu) can be clicked while a
// DIFFERENT tab is active, when the target element/ref doesn't exist and `scrollToSection` or a
// forwardRef call would silently no-op. `runOnTab` (inside the component, where
// `activeTab`/`setActiveTab` live) switches to the owning tab FIRST, then performs the
// jump/ref-call once that tab's panel has mounted.
const JUMP_TARGET_TAB = {
  // ข้อมูลงาน and the timeline live on ภาพรวม, DealFulfilmentPanel on ส่งของ (see ticketDetailTabs.js).
  'deal-tracking-panel': 'overview',
  'deal-timeline-panel': 'overview',
  'deal-fulfilment-panel': 'ship',
};

// The ขั้นต่อไป card's fallback button, when the page has no action for this viewer at this stage: it takes them to
// the tab where that stage's work lives (nextStep.js's `tab`). A tab switch only — never an action of its own.
const NEXT_STEP_TAB_LABEL = {
  overview: 'ไปที่ภาพรวม',
  quote: 'ไปที่ใบเสนอราคา',
  money: 'ไปที่เงิน',
  ship: 'ไปที่ส่งของ',
  files: 'ไปที่ไฟล์',
};

/** A trigger for the เสนอราคา<party> route choice: a menu of the parties (and "ไม่มีผู้รับเหมา"), or one button when
 * there is a single choice. The page renders it twice from the same `items` / `onSingle`: the primary and the
 * ใบเสนอราคา tab's second trigger. */
function RouteChoiceTrigger({
  testId, actionKey, variant, placement, onOpenChange, asMenu, items, singleLabel, onSingle,
}) {
  return asMenu ? (
    <OverflowMenu
      items={items}
      label="เสนอราคา"
      triggerLabel={<>เสนอราคา<Icon name="chevronDown" size={14} /></>}
      triggerIcon={null}
      triggerClassName={buttonVariants({ variant })}
      triggerProps={{ 'data-testid': testId, 'data-action': actionKey }}
      align="end"
      mobilePlacement={placement}
      onOpenChange={onOpenChange}
    />
  ) : (
    <Button type="button" variant={variant} data-testid={testId} data-action={actionKey} onClick={onSingle}>
      {singleLabel}
    </Button>
  );
}

function scrollToSection(id) {
  const el = typeof document !== 'undefined' ? document.getElementById(id) : null;
  if (!el) return;
  // jsdom (Vitest) doesn't implement scrollIntoView — guarded so the same jump helper used by the sticky primary
  // CTA doesn't throw under test, only under a real browser's absence of it.
  el.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  el.focus?.({ preventScroll: true });
}

// The "ประวัติการดำเนินการ" events panel is merged with the deal-tracking activity log into
// DealHistoryPanel.jsx (กิจกรรม tab), which owns its own copies of the event constants.

const TERMINAL = ['closed', 'cancelled'];

// docStatusColors lives in DealLegacyQuotations.jsx, its only caller.

export function TicketDetailPage({ user, ticketId, onBack, showToast }) {
  const isPhone = useIsMobile();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // Ticket-detail IA rebuild Phase 2: the active tab lives in the URL, not local state — list → detail → back
  // and a shared deep link both keep it, and `{ replace: true }` keeps switching tabs out of the back-button
  // history stack.
  const [searchParams, setSearchParams] = useSearchParams();
  function setActiveTab(tabId) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', tabId);
      next.delete('scope');
      return next;
    }, { replace: true });
  }
  // ?add=expected opened the เงินที่คาดว่าจะเข้า form once; drop it so a reload or a tab switch does not reopen it.
  const clearAddParam = useCallback(() => setSearchParams((prev) => {
    const next = new URLSearchParams(prev);
    next.delete('add');
    return next;
  }, { replace: true }), [setSearchParams]);
  // A cross-tab trigger queues its real action here and switches tabs; the effect below runs it once the
  // destination tab's TabPanel has actually mounted — see JUMP_TARGET_TAB's own doc comment for why this can't
  // just scroll/call-ref immediately.
  const pendingTabActionRef = useRef(null);

  // `role`/`sections`/the tab derivation below only need `user`/`searchParams`, so — unlike
  // `isOwner`/`summary`-derived values further down — they can sit before the loading/no-ticket early returns:
  // the pending-tab-action effect that reads `activeTab` cannot itself come after a conditional return.
  const role = user.role;
  // Which sections this viewer's role gets in full vs. hidden entirely (salesViewScope.js;
  // presentation only, never a security boundary). These section ids compose
  // ticketDetailTabs.js's tabs; a role-hidden section's TAB is simply absent from the tablist.
  // v2.3.0 oversight reader (sales manager, or a read-all grant holder on any role but import/account): reads like a sales
  // manager. Read gates below take `|| reader`; every write control keeps its own role/owner check (the role is never faked).
  const reader = isOversightReader(user);
  const sections = visibleSections(role, reader);

  // Ticket-detail IA rebuild Phase 2: `?tab=` is the single source of truth for which tab is open — an absent,
  // unknown, or role-hidden value falls back to `overview` (resolveTicketDetailTab), so a stale deep link (a
  // role change, a typo, hand-editing the URL) never renders a blank or forbidden panel.
  const visibleTabIds = visibleTicketDetailTabIds(role, reader);
  const activeTab = resolveTicketDetailTab(searchParams.get('tab'), role, reader);
  const tabItems = TICKET_DETAIL_TABS
    .filter((tab) => visibleTabIds.includes(tab.id))
    .map((tab) => ({ id: tab.id, label: tab.label, helper: tab.helper }));

  // Runs a cross-tab trigger's real action (a scroll, or a ref-call into a panel in a different
  // tab), switching to that tab first if needed. See JUMP_TARGET_TAB's doc comment: every such
  // panel is conditionally MOUNTED (Tabs.jsx's TabPanel), so calling straight through would no-op
  // on any tab but the target one.
  function runOnTab(tabId, run) {
    if (activeTab === tabId) { run(); return; }
    pendingTabActionRef.current = { tabId, run };
    setActiveTab(tabId);
  }
  // `activeTab` only changes (and this effect only re-fires) once the URL update above has actually committed —
  // by then the destination TabPanel's children (and any ref inside them) have already mounted in the SAME
  // commit, so `pending.run()` here always finds a live target.
  useEffect(() => {
    const pending = pendingTabActionRef.current;
    if (pending && pending.tabId === activeTab) {
      pendingTabActionRef.current = null;
      pending.run();
    }
  }, [activeTab]);

  // The sticky deal chrome (state header + detail tabs) condenses as you scroll down.
  // Driven by TWO 0-size sentinels + IntersectionObserver (effect below) with hysteresis,
  // NOT by reading scroller.scrollTop:
  //   - condensing the header shrinks the page; a scrollTop threshold let that shrink feed
  //     back across the threshold and oscillate — the original "jitter / snaps to top" bug;
  //   - a single sentinel line still flickered on SLOW scroll parked right at the trigger.
  // Two sentinels give a dead-band: condense once scrolled past the LOWER sentinel, expand
  // only when the TOP sentinel is back in view. Slow-scrolling inside the band changes
  // nothing, so the collapse can't flip-flop. Sentinel visibility never depends on the
  // chrome's own height, so there is still no feedback loop. Plus "Gate A" (in the effect):
  // a page only slightly taller than the viewport never condenses at all, because condensing
  // it would shrink it below the condense line and clamp scrollTop back to the top — the
  // remaining slow-scroll indecision. Only genuinely tall pages condense, where it is stable.
  const expandSentinelRef = useRef(null);
  const condenseSentinelRef = useRef(null);
  // Separately, the chrome's measured height is published to `--deal-header-h` (second
  // effect below) so the content wrapper's descendant `scroll-mt-[calc(var(--deal-header-h,18rem) + …)]`
  // offsets focus and scrollIntoView targets below the sticky header (the shell deliberately has
  // no desktop scroll-padding-top — see AppShell.jsx). Measuring is orthogonal to the condense
  // trigger above and does not affect scrollTop/scrollHeight.
  const ticketStickyChromeRef = useRef(null);
  const [ticketChromeCondensed, setTicketChromeCondensed] = useState(false);
  // An open menu in the sticky header holds it as it is: condensing moves the header's buttons,
  // which remounts the menu and closes it. A condense that came while a menu was open is applied
  // when it closes.
  const headerMenuOpenRef = useRef(false);
  const heldCondensedRef = useRef(null);
  const onHeaderMenuOpenChange = useCallback((open) => {
    headerMenuOpenRef.current = open;
    if (!open && heldCondensedRef.current !== null) {
      setTicketChromeCondensed(heldCondensedRef.current);
      heldCondensedRef.current = null;
    }
  }, []);

  // Imperative handle onto DealStagePanel (see its doc comment): the header overflow menu / bottom
  // danger zone trigger its modals from here, but DealStagePanel stays the sole owner of whether
  // each is available and of the modal/mutation itself.
  const dealStagePanelRef = useRef(null);
  // The two request cards keep their dialogs mounted on every tab; ⋯ opens them (U1).
  const stageCorrectionRef = useRef(null);
  const dealInfoRef = useRef(null);
  const dealPartiesRef = useRef(null);
  const depositWaiverRef = useRef(null);
  // Imperative handle onto PricingRequestPanel: the sticky header's CREATE_PCR primary CTA opens
  // its create modal directly instead of duplicating a second "สร้างคำขอราคา" button (same
  // convention as dealStagePanelRef above).
  const pricingRequestPanelRef = useRef(null);
  // Imperative handle onto DealQuotationPanel: the sticky header's CONFIRM_ORDER primary CTA
  // triggers its confirm directly instead of scrolling to a second copy of the button.
  const dealQuotationPanelRef = useRef(null);
  const fulfilmentPanelRef = useRef(null);
  // The items editor's unsaved edit lives here, not in DealItemsPanel, so a tab switch (which unmounts the panel)
  // does not throw it away (fix round 1, M3).
  const itemsEdit = useDealItemsEdit();

  // The items table and its edit mode (state, catalog autocomplete, 'editItems.*' errors) live in DealItemsPanel.

  // Revision form
  const [showReviseForm, setShowReviseForm] = useState(false);
  const [reviseScope, setReviseScope] = useState('QTY_OR_NOTE');
  const [reviseReason, setReviseReason] = useState('');

  // Inline field-level validation for the revise form (a modal): 'revise.reason'. DealItemsPanel owns the
  // 'editItems.*' keys; DealFulfilmentPanel owns its own delivery error toasts.
  // fieldRefs holds the DOM node for each key so a failed submit can scroll/focus the first invalid
  // control (same shape as TicketCreateModal.jsx, CeoSettingsPage.jsx and DepositNoticePage.jsx).
  const [fieldErrors, setFieldErrors] = useState({});
  const fieldRefs = useRef({});
  function clearFieldError(key) {
    setFieldErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }
  // Sets exactly one key. Used (instead of setFieldErrorsForPrefix) for the per-item override.<itemId> key:
  // itemIds are numeric, and setFieldErrorsForPrefix's startsWith match would treat 'override.1' as a prefix of
  // 'override.10' — silently wiping out a different item's error.
  function setFieldError(key, message) {
    setFieldErrors((prev) => ({ ...prev, [key]: message }));
  }
  function focusFirstInvalid(key) {
    const node = fieldRefs.current[key];
    if (!node) return;
    if (typeof node.scrollIntoView === 'function') node.scrollIntoView({ behavior: 'smooth', block: 'center' });
    node.focus();
  }

  // Delivery/stock-reservation modal state lives in DealFulfilmentPanel.

  // Comment
  const [commentText, setCommentText] = useState('');

  // Confirmation dialogs (state-driven, replaces native browser confirm)
  const [confirm, setConfirm] = useState(null); // { kind: 'deleteAttachment', id, name } | { kind: 'cancelTicket' } | { kind: 'finalPayment' } | null

  // Download busy-state — keyed so each quotation/format pair (and the remaining-invoice download) gets its own
  // disabled+label state instead of one shared flag that would disable every download button at once. Not
  // server-state mutations (no cache to invalidate), so left as local state.
  const [downloadingQuotationKey, setDownloadingQuotationKey] = useState(null); // `${quotationId}-${format}` | null
  const [remainingInvoiceDialogOpen, setRemainingInvoiceDialogOpen] = useState(false);
  const [remainingInvoiceOpenId, setRemainingInvoiceOpenId] = useState(null); // a partial notice the เงิน tab asked to open
  const [procurementDialogOpen, setProcurementDialogOpen] = useState(false);

  const ticketQuery = useQuery({
    queryKey: queryKeys.ticketDetail(ticketId),
    queryFn: () => api.tickets.get(ticketId).then((r) => r.ticket),
    enabled: !!ticketId,
  });
  const ticket = ticketQuery.data ?? null;

  // FX rates power the "≈ x บาท" companion figure next to a factory price quoted in a foreign
  // currency (the catalog is EUR + USD only). Plain currency conversion, no markup: a marked-up
  // supplier cost shown next to real quoted prices read as a selling price it never was. The fetch
  // degrades silently (retry: false, no error toast) because it is optional display enrichment (like
  // attachmentsQuery below). A missing rate leaves the original currency alone, never converted at
  // an assumed 1:1.
  // The deal's quotation rows (DEAL_DIRECT + PRICING_REQUEST origin), for the sticky "แก้ใบเสนอราคา"
  // CTA. Same key/fn as DealDocumentRegister so the two share one fetch.
  const dealQuotationsQuery = useQuery({
    queryKey: queryKeys.dealQuotationsByTicket(Number(ticketId)),
    queryFn: () => api.dealQuotations.listForTicket(Number(ticketId)).then((r) => r.items ?? []),
    enabled: Boolean(ticketId) && canViewDealQuotation(user),
  });
  const fxRatesQuery = useQuery({
    queryKey: queryKeys.fxRates(),
    queryFn: () => api.fxRates.list().then((res) => res.fxRates ?? []),
    retry: false,
  });
  const fxRatesByCurrency = useMemo(() => {
    const map = { THB: 1 };
    for (const rate of fxRatesQuery.data ?? []) {
      if (rate?.currency) map[rate.currency] = Number(rate.rateToThb);
    }
    return map;
  }, [fxRatesQuery.data]);
  // Identity-aware gate, not role-only: the deal's participants (createdById/assignedToId) reach
  // its documents regardless of role, and the ROLE half mirrors TicketAccessPolicy.canViewDocuments
  // (`sales`- AND `import`-scoped to participation).
  //
  // `account` is NOT filtered out: it confirms deposit and final-payment receipts against exactly
  // these files. A non-assignee `import` stays filtered out: AttachType spans
  // SIGNED_QUOTATION/INVOICE, which carry the approved customer price that salesViewScope hides
  // from import and the backend refuses it on three other endpoints. `hr` is route-gated off this
  // page entirely and refused by the backend.
  //
  // Computed here (before the loading/no-ticket early return, where `isOwner` lives) so the
  // attachments query never fires for a viewer the backend would 403, like `activitiesQuery`'s
  // `enabled` gate. A presentation projection of the backend gate, not a new authorization rule.
  const documentsTicketSummary = ticket?.summary ?? null;
  const canViewDocumentsTab = Boolean(documentsTicketSummary) && (
    actsAsOwner(documentsTicketSummary, user)
    || user.id === documentsTicketSummary.assignedToId
    || ROLE_PERMISSIONS.canViewTicketDocuments.includes(role)
    || reader
  );
  // The pipeline's shape (stages, phases, gates, lost/cancel reason codes), fetched once from GET
  // /api/meta/deal-stages.
  const { catalog: stageCatalog } = useStageCatalog();
  const actionsQuery = useQuery({
    queryKey: queryKeys.ticketActions(ticketId),
    queryFn: () => api.tickets.actions(ticketId),
    enabled: !!ticketId && !!ticket,
    // Keep the previous action list while a refetch is in flight: every doAction invalidates this
    // query, and without a placeholder the cockpit's buttons vanish for a beat on each action.
    placeholderData: (previous) => previous,
  });
  const availableActions = actionsQuery.data?.availableActions ?? [];
  // Per-stage verdicts from TicketService.stageDecisions: which stages this user may move THIS deal
  // to, which need a written reason, and why each refused one is refused.
  const stageDecisions = actionsQuery.data?.stageDecisions ?? [];
  const actionNames = new Set(availableActions.map((action) => action.action));
  const hasAction = (action) => actionNames.has(action);
  // isLoading-only (not isFetching): this gate swaps the ENTIRE page for a skeleton, and
  // isFetching would flash it on every quiet background refetch (window refocus, another tab's
  // invalidate).
  const loading = ticketQuery.isLoading;
  const canViewPricingRequests = ['sales', 'import', 'ceo', 'sales_manager'].includes(user?.role) || reader;

  const paymentsQuery = useQuery({
    queryKey: queryKeys.ticketPayments(ticketId),
    queryFn: () => api.tickets.listPayments(ticketId).then((r) => r.items ?? []),
    enabled: !!ticketId && !!ticket,
  });
  const paymentReceipts = paymentsQuery.data ?? [];

  // Delivery history lives in DealFulfilmentPanel's own query.

  // Commit 6: the deal's own pricing requests — read here (not inside PricingRequestPanel) so DealStagePanel's
  // substep strip can also key off the most recent one, without a second fetch of the same list.
  const pricingRequestsQuery = useQuery({
    queryKey: queryKeys.pricingRequestsByTicket(ticketId),
    queryFn: () => api.pricingRequests.listForTicket(ticketId).then((r) => r.items ?? []),
    enabled: canViewPricingRequests && !!ticketId && !!ticket,
  });
  const pricingRequests = canViewPricingRequests ? (pricingRequestsQuery.data ?? []) : [];

  // Deal tracking: visible to the deal owner (sales), sales_manager, ceo (mirrors salesViewScope.js's
  // dealTracking section id and TicketService.requireDealOwnership; import/account have no business
  // in it).
  const canViewDealTracking = ['sales', 'sales_manager', 'ceo'].includes(user?.role) || reader;
  // The eighteen-step job path (S7), already filtered for this reader by the service. A failed read just leaves the
  // stage-based card as it was.
  const pathQuery = useQuery({
    queryKey: queryKeys.ticketPath(ticketId),
    queryFn: () => api.tickets.path(ticketId),
    enabled: !!ticketId && !!ticket && canViewDealTracking,
    placeholderData: (previous) => previous,
    retry: false,
  });
  const jobPath = pathQuery.data ?? null;
  const activitiesQuery = useQuery({
    queryKey: queryKeys.ticketActivities(ticketId),
    queryFn: () => api.tickets.listActivities(ticketId).then((r) => r.items ?? []),
    enabled: canViewDealTracking && !!ticketId && !!ticket,
  });
  const activities = canViewDealTracking ? (activitiesQuery.data ?? []) : [];
  // Slice 6.5: the deal's PLANNED visits for ประวัติ. Asked by the same roles that read the activity feed (the visit
  // roles); the server serves only the ones this viewer could already read (VisitService#plannedOnDeal) — the page
  // shows what it is given and never filters by owner itself. A failure leaves the history as it was.
  const plannedVisitsQuery = useQuery({
    queryKey: queryKeys.salesVisitsPlannedOnDeal(ticketId),
    queryFn: () => api.salesVisits.plannedOnDeal(ticketId),
    enabled: canViewDealTracking && !!ticketId && !!ticket,
  });
  const plannedVisits = canViewDealTracking ? (plannedVisitsQuery.data ?? []) : [];

  // Deal parties (deal-party-model.md): the contractors bidding this deal, its designer and owner.
  // Same audience as the whole-deal read (GET /tickets/{id}): sales, sales_manager, ceo.
  const partiesQuery = useQuery({
    queryKey: queryKeys.ticketParties(ticketId),
    queryFn: () => api.tickets.parties(ticketId).then((r) => r.parties ?? []),
    enabled: canViewDealTracking && !!ticketId && !!ticket,
  });
  const parties = canViewDealTracking ? (partiesQuery.data ?? []) : [];
  const [bidOutcomeOpen, setBidOutcomeOpen] = useState(false);
  const [addOnOpen, setAddOnOpen] = useState(false);
  // Phone folds (M05): ประวัติ opens before the main button scrolls to it.
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [sampleOpen, setSampleOpen] = useState(false);
  // The project's orders (root + add-ons): the overview box, the order chips on เงิน / ส่งของ / ไฟล์ and the quotation
  // tab's per-order lists. Same audience as the whole-deal read (sales, sales_manager, ceo).
  const ordersQuery = useProjectOrders(ticketId, canViewDealTracking && !!ticket);
  const projectOrders = ordersQuery.data?.orders ?? [];
  // The ส่งของ tab's one primary is the delivery-rounds panel's request action when this viewer has it (design M10); the
  // page's stage next-step stays on the stage panel and ภาพรวม. Same query key as the panel, so one fetch.
  // ประวัติ (ภาพรวม) words a BALANCE receipt by the rounds' pre-portal mark, so ภาพรวม also loads them when the words hang on it.
  const historyNeedsRounds = activeTab === 'overview' && hasNoDeposit({
    depositPolicy: ticket?.summary?.depositPolicy, payments: paymentsQuery.data,
    depositTakenOutsidePortal: depositOutsidePortalOf(ticket?.summary) ?? false,
  });
  const deliveryRoundsQuery = useQuery({
    ...deliveryRoundsQueryOptions(ticketId),
    enabled: canViewDealTracking && !!ticketId && !!ticket && (activeTab === 'ship' || (isPhone && activeTab === 'overview') || historyNeedsRounds),
  });
  const shipPrimary = activeTab === 'ship' ? shipPrimaryOf(deliveryRoundsQuery.data) : null;
  const deliveryRequestAvailable = shipPrimary?.kind === 'request';
  const deliveryRecordRound = shipPrimary?.kind === 'record' ? shipPrimary.round : null;
  const showOrderSwitcher = projectOrders.length > 1;
  const allScope = searchParams.get('scope') === 'all';
  const orderSwitcherFor = (tab, allLabel = null) => (showOrderSwitcher ? (
    <OrderSwitcher
      orders={projectOrders}
      currentId={ticketId}
      hrefFor={(order) => `/tickets/${order.ticketId}?tab=${tab}`}
      allLabel={allLabel}
      allHref={allLabel ? `/tickets/${ticketId}?tab=${tab}&scope=all` : null}
      allActive={Boolean(allLabel) && allScope}
    />
  ) : null);

  // The main button creates the deposit notice / remaining invoice, so the sales rep's page reads
  // both. Same keys and shapes as DealPaymentSection's reads, so the cache is shared (one fetch).
  const readsDocs = (isSalesOwner(ticket?.summary, user) || reader) && !!ticketId;
  const depositNoticesQuery = useQuery({ ...depositNoticesQueryOptions(ticketId), enabled: readsDocs });
  const remainingInvoicesQuery = useQuery({
    queryKey: queryKeys.storedRemainingInvoices(ticketId),
    queryFn: () => api.storedRemainingInvoices.listForTicket(ticketId).then((r) => r.remainingInvoices ?? []),
    enabled: readsDocs,
  });
  // Same key/fn as DealFulfilmentPanel's own read, so the two share one cache entry. Read for every
  // role the backend lets read stored IRs, since the header's การนำเข้า chip follows them on every tab.
  const storedIrQuery = useQuery({
    queryKey: queryKeys.storedImportRequests(ticketId),
    queryFn: () => api.storedImportRequests.listForTicket(ticketId).then((r) => r.importRequests ?? []),
    enabled: !!ticketId && canReadStoredImportRequests(user, ticket?.summary),
  });
  const importRequests = storedIrQuery.data;
  // The stage-10 "จัดซื้อสินค้า" decision: read for the owning rep and the CEO; the server says whether it is pending/editable.
  // Only the ส่งของ tab's DealFulfilmentPanel (and the dialog it opens) reads it, so it is fetched there and not on every
  // open of every active deal: while another tab shows, a broad ['tickets'] invalidation only marks it stale.
  const procurementSourceQuery = useQuery({
    queryKey: queryKeys.procurementSource(ticketId),
    queryFn: () => api.tickets.getProcurementSource(ticketId),
    enabled: (readsDocs || role === 'ceo') && !!ticketId && (activeTab === 'ship' || procurementDialogOpen)
      && ticket?.summary?.lifecycle === 'ACTIVE' && ticket?.summary?.fulfillmentStatus == null,
  });
  const procurementSource = procurementSourceQuery.data;
  const depositNotice = pickDepositNotice(depositNoticesQuery.data);
  // The deal's document chain summary: the SAME server source as the quotation page's chain card. The เงิน tab's steps
  // read it (DealPaymentSection, same key: one fetch) and so does the ขั้นต่อไป card at the money stages.
  const documentChainQuery = useDocumentChain(ticketId, { enabled: !!ticketId && !!ticket && sections.depositNotice });
  const documentChain = documentChainQuery.data ?? null;
  // undefined until the list is read: nextSalesAction then never offers the invoice.
  const remainingInvoice = remainingInvoicesQuery.data === undefined ? undefined : pickRemainingInvoice(remainingInvoicesQuery.data);
  const createDepositNoticeMutation = useMutation({
    // Reads the list fresh (another tab may have made a draft): an existing DRAFT is only opened, never doubled.
    mutationFn: async () => {
      const docs = await queryClient.fetchQuery({ ...depositNoticesQueryOptions(ticketId), staleTime: 0 });
      return pickDepositNotice(docs)?.status === 'DRAFT' ? null : createDepositNoticeDraft(ticketId);
    },
    onSuccess: () => {
      // The chain's keys (the quotation page's card reads them too).
      invalidateDealDocuments(queryClient, ticketId);
      navigate(`/tickets/${ticketId}/deposit`);
    },
    onError: (err) => showToast('error', err.message || 'สร้างเอกสารฉบับร่างไม่สำเร็จ'),
  });

  useEffect(() => {
    if (ticketQuery.error) showToast('error', ticketQuery.error.message || 'โหลดข้อมูลไม่สำเร็จ');
  }, [ticketQuery.error, showToast]);

  const attachmentsQuery = useQuery({
    queryKey: queryKeys.ticketAttachments(ticketId),
    queryFn: () => api.attachments.list(ticketId).then((r) => r.attachments ?? []),
    // Never fire this request for a viewer AttachmentController would 403: see
    // `canViewDocumentsTab` above.
    enabled: !!ticketId && canViewDocumentsTab,
  });
  const attachments = attachmentsQuery.data ?? [];
  // Same isLoading-only reasoning as `loading` above — a re-upload/delete shouldn't flash the attachment list
  // back to its skeleton rows.
  const attachLoading = attachmentsQuery.isLoading;
  // Attachment load failures were silently swallowed before ("non-critical") — preserved as-is, no error toast
  // wired up here.

  // No factoryConfigs fetch: the ticket-native propose-price flow is gone.

  // Shared post-mutation side effects: the ticket-detail fast path (the backend returns the full
  // ticket, so no refetch) plus refreshing list/dashboard/notifications, which would otherwise go
  // stale after every action.
  function applyTicketUpdate(updatedTicket) {
    if (updatedTicket) {
      queryClient.setQueryData(queryKeys.ticketDetail(ticketId), updatedTicket);
      // The fast path writes the deal itself, so the chain (nested under ticketDetail) is not reached by it: every action
      // through here (ลูกค้ายืนยัน, final payment, hold / dormant / resume / lost / reopen, cancel, close, procurement)
      // can move the document chain, so it is re-read (fix round 1, F-1).
      queryClient.invalidateQueries({ queryKey: queryKeys.documentChain(ticketId) });
    } else {
      // The re-pointed money calls (recordPayment / confirmFinalPayment / confirmCloseReady) answer with the finance
      // view `{ deal }`, which carries no ticket — writing `undefined` into the cache would blank the page, so
      // re-read the ticket instead.
      queryClient.invalidateQueries({ queryKey: queryKeys.ticketDetail(ticketId) });
    }
    queryClient.invalidateQueries({ queryKey: queryKeys.ticketActions(ticketId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.ticketPath(ticketId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.ticketPayments(ticketId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.ticketDeliveries(ticketId) });
    queryClient.invalidateQueries({ queryKey: ['tickets', 'list'] });
    // The ceo can open the same deal on /finance/deals/:id; its cached finance view is money state too.
    queryClient.invalidateQueries({ queryKey: ['finance'] });
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboardSummary() });
    queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
  }

  // The UI-draft reset every successful action runs.
  function resetActionDrafts() {
    // A successful action closes every modal below (payment among them), so clear every field
    // error with them: a stale one must not greet the user on the next open.
    // (DealItemsPanel closes its own edit mode when its save succeeds.)
    setFieldErrors({});
    setShowReviseForm(false);
    setReviseReason('');
    setCommentText('');
  }

  // Generic action mutation: mutationFn/onSuccess receive the (fn, successMsg) pair as variables,
  // so every action call site below shares it.
  const actionMutation = useMutation({
    mutationFn: ({ fn }) => fn(),
    onSuccess: (response, { successMsg }) => {
      applyTicketUpdate(response.ticket);
      // A quotation read carries its job's state (jobClosed): cancel / lost / reopen must not leave it stale.
      queryClient.invalidateQueries({ queryKey: ['dealQuotations'] });
      // Same for the quotation page's สั่งเพิ่ม button, which only an open job offers.
      queryClient.invalidateQueries({ queryKey: [...queryKeys.ticketDetail(ticketId), 'addOnSummary'] });
      showToast('success', successMsg);
      resetActionDrafts();
    },
    onError: (error) => showToast('error', error.message || 'เกิดข้อผิดพลาด'),
  });
  const actionLoading = actionMutation.isPending;

  // doAction swallows its own rejection (mutateAsync always rejects, even after onError runs) so
  // call sites can fire it without a try/catch. Resolves true when the action succeeded (DealItemsPanel
  // closes its edit mode on that).
  async function doAction(fn, successMsg) {
    try {
      await actionMutation.mutateAsync({ fn, successMsg });
      return true;
    } catch { /* onError above already toasted */ }
    return false;
  }

  // "ยืนยันคำสั่งซื้อ" for an APPROVED direct quotation, from the sticky CTA. The same endpoint (and
  // confirm copy) as the quotation editor's own action (hrApi's dealQuotations.promoteToDeal). Not
  // routed through actionMutation: that expects a `{ ticket }` response, this endpoint answers
  // `{ result }`. Every refusal surfaces the server's own Thai message and re-reads the deal.
  const confirmOrderDirectMutation = useMutation({
    mutationFn: (quotationId) => api.dealQuotations.promoteToDeal(quotationId),
    onSuccess: () => {
      setConfirm(null);
      showToast('success', 'ยืนยันคำสั่งซื้อแล้ว');
      queryClient.invalidateQueries({ queryKey: ['tickets'] });
      invalidateDealDocuments(queryClient, ticketId);
    },
    onError: (error) => {
      setConfirm(null);
      showToast('error', error.message || 'ยืนยันคำสั่งซื้อไม่สำเร็จ');
      queryClient.invalidateQueries({ queryKey: ['tickets'] });
    },
  });

  // Sticky "แก้ใบเสนอราคา": mint a revision of the target quotation and open it. The server
  // (DealQuotationService#createRevision) re-checks owner + status and refuses a second open
  // revision (409); its Thai message is surfaced as-is.
  const reviseQuotationMutation = useMutation({
    mutationFn: (quotationId) => api.dealQuotations.createRevision(quotationId),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['dealQuotations'] });
      queryClient.invalidateQueries({ queryKey: ['tickets'] });
      navigate(`/quotations/${res.quotation.id}`);
    },
    onError: (error) => {
      showToast('error', error.message || 'สร้างฉบับแก้ไขไม่สำเร็จ');
      queryClient.invalidateQueries({ queryKey: ['dealQuotations'] });
    },
  });

  // "เสนอใบราคา<party>": write the new-engine quotation from the approved request and open it — the
  // same call PricingRequestDetailPage makes. The server hands back the request's open draft instead
  // of minting a second one (DealQuotationService#createFromPricingRequest). The create moves the
  // deal's stage and lists, so those are re-read; the navigation belongs to the click (per-call
  // callbacks), so a rep who has already left the deal is not pulled back.
  const createQuotationFromRequestMutation = useMutation({
    mutationFn: (pricingRequestId) => api.dealQuotations.createFromPricingRequest(pricingRequestId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['dealQuotations'] });
      queryClient.invalidateQueries({ queryKey: queryKeys.ticketDetail(ticketId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.ticketActions(ticketId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.ticketPath(ticketId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.pricingRequestsByTicket(ticketId) });
    },
    // A refusal (409) is the way to the request page (review V12), so it reads as information.
    onError: (error) => showToast(error?.status === 409 ? 'info' : 'error', error.message || 'ดำเนินการไม่สำเร็จ'),
  });
  function createQuotationFromRequest(pricingRequestId) {
    createQuotationFromRequestMutation.mutate(pricingRequestId, {
      onSuccess: (res) => { if (res?.quotation?.id) navigate(`/quotations/${res.quotation.id}`); },
      // A refusal (legacy price mode, an old-engine quotation, …): both engines' controls are on
      // the request page.
      onError: (error) => { if (error?.status === 409) navigate(`/pricing-requests/${pricingRequestId}`); },
    });
  }

  // Attachments upload/delete — invalidate the attachments query instead of manually reloading + setting local
  // array state.
  const uploadAttachmentMutation = useMutation({
    mutationFn: ({ file, attachType }) => api.attachments.upload(ticketId, file, attachType),
    onSuccess: (_res, { file }) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.ticketAttachments(ticketId) });
      // An INVOICE upload unlocks ฝ่ายบัญชี's close confirmation, so the action list has to be re-read — otherwise
      // the button only appears after the user navigates away and back.
      queryClient.invalidateQueries({ queryKey: queryKeys.ticketActions(ticketId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.ticketPath(ticketId) });
      // Use queryKeys.ticketDetail (there is no bare `queryKeys.ticket`): a throw here, after the
      // two invalidations, would abort before `showToast`. react-query does not route an onSuccess
      // throw to onError and handleUploadAttachment's `catch {}` swallows the rejection, so a
      // successful upload would report nothing and the ticket detail (whose summary drives the
      // invoiceOnFile close gate) would never refetch.
      queryClient.invalidateQueries({ queryKey: queryKeys.ticketDetail(ticketId) });
      showToast('success', `แนบไฟล์ ${file.name} แล้ว`);
    },
    onError: (err) => showToast('error', err.message || 'อัปโหลดไม่สำเร็จ'),
  });
  const uploadingFile = uploadAttachmentMutation.isPending;

  const deleteAttachmentMutation = useMutation({
    mutationFn: (id) => api.attachments.delete(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.ticketAttachments(ticketId) });
      // Deleting the invoice re-locks the close confirmation — same reason as upload.
      queryClient.invalidateQueries({ queryKey: queryKeys.ticketActions(ticketId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.ticketPath(ticketId) });
      // Same `queryKeys.ticket` TypeError as the upload handler above — see its comment. Deleting a file silently
      // reported nothing either.
      queryClient.invalidateQueries({ queryKey: queryKeys.ticketDetail(ticketId) });
      showToast('success', 'ลบไฟล์แล้ว');
    },
    onError: (err) => showToast('error', err.message || 'ลบไม่สำเร็จ'),
  });
  const deletingAttachment = deleteAttachmentMutation.isPending;

  // Deal tracking: full-replace PUT; the response is the full ticket detail (same
  // applyTicketUpdate fast path as actionMutation above).
  const updateTrackingMutation = useMutation({
    mutationFn: (payload) => api.tickets.updateTracking(ticketId, payload),
    onSuccess: (response) => {
      applyTicketUpdate(response.ticket);
      showToast('success', 'บันทึกข้อมูลงานแล้ว');
    },
    onError: (err) => showToast('error', err.message || 'บันทึกไม่สำเร็จ'),
  });

  // addActivity returns the bare DealActivityDto (not a ticket), so it invalidates rather than using
  // applyTicketUpdate's setQueryData fast path: the ticket detail needs a refetch because `stale`
  // and the stage-advance readiness depend on the activity just logged.
  const addActivityMutation = useMutation({
    mutationFn: (payload) => api.tickets.addActivity(ticketId, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.ticketActivities(ticketId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.ticketDetail(ticketId) });
      queryClient.invalidateQueries({ queryKey: ['tickets', 'list'] });
      showToast('success', 'บันทึกกิจกรรมแล้ว');
    },
    onError: (err) => showToast('error', err.message || 'บันทึกไม่สำเร็จ'),
  });

  // Manual refresh: refreshes both the ticket AND its attachments.
  function refreshTicket() {
    queryClient.invalidateQueries({ queryKey: queryKeys.ticketDetail(ticketId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.ticketAttachments(ticketId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.procurementSource(ticketId) });
    queryClient.invalidateQueries({ queryKey: ['tickets', 'ir-before-deposit', Number(ticketId)] });
  }

  // Condense the sticky chrome with hysteresis — see the ticketChromeCondensed declaration
  // for WHY two sentinels (dead-band, no scrollTop, no feedback loop, no slow-scroll flicker).
  useEffect(() => {
    if (loading) return undefined;
    const expandAt = expandSentinelRef.current;
    const condenseAt = condenseSentinelRef.current;
    if (!expandAt || !condenseAt || typeof IntersectionObserver === 'undefined') return undefined;
    const scroller = expandAt.closest('.content-scroll');
    const mobileQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 720px)')
      : null;
    // Mobile renders the chrome static (never sticky, never condensed) — keep it expanded.
    // Gate A: only condense when the page overflows by MORE than the (expanded) chrome's own
    // height. Condensing shrinks the chrome — and therefore the page — by at most that height;
    // requiring the scroll overflow to exceed it guarantees the page stays scrolled past the
    // condense line afterwards, so scrollTop can't clamp back to the top and re-expand. That
    // clamp is what made a short/medium page (little taller than the viewport) flip "condense /
    // don't condense" on slow scroll and fight scrolling down. A page that short simply never
    // condenses — its full header is fine, there is barely anything to scroll. When the scroll
    // box can't be measured (no .content-scroll ancestor, e.g. unit tests), fall back to
    // condensing so the sentinel wiring stays observable.
    const hasRoomToCondense = () => {
      if (!scroller || scroller.clientHeight === 0) return true;
      const chromeHeight = ticketStickyChromeRef.current?.getBoundingClientRect().height ?? 0;
      return scroller.scrollHeight - scroller.clientHeight > chromeHeight + 80;
    };
    // While a header menu is open the change is held, and applied when it closes (review V10).
    const setCondensed = (value) => {
      if (headerMenuOpenRef.current) heldCondensedRef.current = value;
      else setTicketChromeCondensed(value);
    };
    const onIntersect = (entries) => {
      if (mobileQuery?.matches) { setTicketChromeCondensed(false); return; }
      for (const entry of entries) {
        // Back at the very top → expand. Scrolled past the lower sentinel → condense, but only
        // when there is room (Gate A). Anything in the band between the two sentinels leaves the
        // state unchanged (the dead-band / hysteresis).
        if (entry.target === expandAt && entry.isIntersecting) setCondensed(false);
        else if (entry.target === condenseAt && !entry.isIntersecting && hasRoomToCondense()) {
          setCondensed(true);
        }
      }
    };
    const onBreakpoint = () => { if (mobileQuery?.matches) setTicketChromeCondensed(false); };
    // The IntersectionObserver fires only as a sentinel crosses the scroll viewport; it does NOT
    // re-fire when content below grows/shrinks or the viewport resizes while the sentinels stay on
    // the same side, which can leave the condensed state stale (a page too short to condense that
    // grows tall stays expanded; a condensed page that shrinks stays condensed). Re-derive the
    // state synchronously from the sentinels' current positions on those events (same dead-band as
    // onIntersect). Needs real geometry, so it no-ops where the scroll box can't be measured (unit
    // tests); there the IO path drives.
    const reevaluate = () => {
      if (mobileQuery?.matches) { setTicketChromeCondensed(false); return; }
      if (!scroller || scroller.clientHeight === 0) return;
      if (!hasRoomToCondense()) { setCondensed(false); return; }
      const viewTop = scroller.getBoundingClientRect().top;
      if (expandAt.getBoundingClientRect().bottom >= viewTop) setCondensed(false);
      else if (condenseAt.getBoundingClientRect().bottom < viewTop) setCondensed(true);
      // else: between the two sentinels (the dead-band) — leave the state unchanged.
    };
    const observer = new IntersectionObserver(onIntersect, { root: scroller ?? null, threshold: 0 });
    observer.observe(expandAt);
    observer.observe(condenseAt);
    mobileQuery?.addEventListener?.('change', onBreakpoint);
    // Watch content growth (the content root's box) and viewport resize (the scroll box) so the
    // re-check above actually runs on those changes.
    const contentRoot = expandAt.parentElement;
    let resize;
    if (typeof ResizeObserver !== 'undefined') {
      resize = new ResizeObserver(reevaluate);
      if (contentRoot) resize.observe(contentRoot);
      if (scroller) resize.observe(scroller);
    }
    return () => {
      observer.disconnect();
      resize?.disconnect();
      mobileQuery?.removeEventListener?.('change', onBreakpoint);
    };
  }, [loading, ticketId]);

  // Publish the chrome's measured height to `--deal-header-h` so the content wrapper's
  // descendant `scroll-mt-[calc(var(--deal-header-h,18rem) + …)]` offsets focus and
  // scrollIntoView targets below the sticky header. This re-measures when the header
  // condenses/expands (ResizeObserver), which is fine: writing a scroll-margin custom property
  // never moves scrollTop/scrollHeight, so it cannot feed the condense loop. The write is coalesced per frame and skipped when the
  // value is unchanged (see below).
  useLayoutEffect(() => {
    if (loading) return undefined;
    const chrome = ticketStickyChromeRef.current;
    if (!chrome || typeof document === 'undefined') return undefined;
    let lastWritten = null;
    const writeHeight = () => {
      const height = Math.ceil(chrome.getBoundingClientRect().height);
      // Skip the write when the rounded height is unchanged: the condense/expand transition fires
      // the ResizeObserver on every intermediate frame, but most frames land on a value already
      // written.
      if (height > 0 && height !== lastWritten) {
        lastWritten = height;
        document.documentElement.style.setProperty('--deal-header-h', `${height}px`);
      }
    };
    // Coalesce the ResizeObserver burst during that animation to at most one measure+write per
    // frame instead of one per observer callback.
    const hasRaf = typeof requestAnimationFrame === 'function';
    let frame = 0;
    const schedule = hasRaf
      ? () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; writeHeight(); }); }
      : writeHeight;

    writeHeight();
    if (typeof ResizeObserver === 'undefined') {
      return () => document.documentElement.style.removeProperty('--deal-header-h');
    }

    const observer = new ResizeObserver(schedule);
    observer.observe(chrome);
    return () => {
      observer.disconnect();
      if (frame && hasRaf) cancelAnimationFrame(frame);
      document.documentElement.style.removeProperty('--deal-header-h');
    };
  }, [loading, ticketId]);

  if (loading) {
    return (
      <div className="grid w-full grid-cols-1 gap-[18px] min-w-0 max-w-page" aria-busy="true" aria-label="กำลังโหลดข้อมูลงาน">
        <div className="flex items-start justify-between gap-4">
          <div className="flex-1">
            <Skeleton width={80} height={28} radius="var(--radius-md)" className="skeleton" />
            <div className="mt-3">
              <Skeleton width="40%" height={22} />
            </div>
            <div className="mt-2">
              <Skeleton width={220} height={16} />
            </div>
          </div>
        </div>
        <Panel>
          <Panel.Header>
            <Skeleton width="30%" height={16} />
          </Panel.Header>
          <div className="p-[14px_18px]">
            <SkeletonText lines={4} />
          </div>
        </Panel>
        {/* bordered/px-5 py-4 (vs. the legacy 16px-inline/0-vertical .table-panel > .panel-header)
            is a small deliberate shift, as in the CommissionPage port; Panel.Header's doc comment
            calls the old borderless header a defect. */}
        <Panel flush>
          <Panel.Header bordered>
            <Skeleton width="30%" height={16} />
          </Panel.Header>
          <div className="p-[14px_18px]">
            <SkeletonText lines={5} />
          </div>
        </Panel>
      </div>
    );
  }

  if (!ticket) {
    return (
      <div className="grid w-full grid-cols-1 gap-[18px] min-w-0 max-w-page">
        <EmptyState icon="fileText" title="ไม่พบงาน" description="กลับไปหน้ารายการ" />
        <Button type="button" variant="secondary" onClick={onBack}>
          <Icon name="chevronLeft" />
          กลับ
        </Button>
      </div>
    );
  }

  const { summary, items, events, quotations } = ticket;
  // The billing form is the only writer of lastFollowUpAt, so ติดตามล่าสุด is the later of it and the newest activity.
  const latestFollowUp = [summary.lastFollowUpAt, ...activities.map((a) => a.activityDate)].filter(Boolean).sort().pop() ?? null;
  // While sales.ticket_item is still empty (pre-order-confirmation), the items grid falls back to
  // the deal's live pricing-request/quotation line items instead of "0 รายการ" (see
  // TicketService#get for the pick rule). Those rows are NOT ticket_item, so they render
  // read-only: no edit affordance, no add-item control.
  const fromPricingChain = ticket.fromPricingChain ?? false;
  // Nothing on this page reads `quotationOnly`: a quotation-first deal is an ordinary deal
  // (IA §7, "Nothing hidden").
  const st = summary.status;
  const isOwner = actsAsOwner(summary, user);
  // Reading a deal's documents is the same question as reading the deal (account/import reach the
  // เอกสาร panel, hr does not), but WRITING stays narrow: TicketAccessPolicy.canManageDocuments is
  // participant OR sales_manager/ceo. Mirrored here so the panel does not offer account/import an
  // upload the backend answers with a 403.
  const canManageDocuments = isOwner
    || (summary.assignedToId != null && user.id === summary.assignedToId)
    || ROLE_PERMISSIONS.canManageTicketDocuments.includes(role);

  // The items table's price columns (showProposed / showApproved / showCalcBreakdown) are decided in DealItemsPanel.

  const ps = summary.paymentStatus;
  // A sales-role reader (read-all grant) who does not own the deal gets no sales-side control. An all-sales-documents
  // grant holder (a sales_manager too) acts as the sales owner, as on the server (DepositNoticeService#mayWriteDealDocuments).
  const isSales   = (ROLE_PERMISSIONS.canCreateTickets.includes(role) || holdsAllSalesDocumentsGrant(user)) && !(reader && !isOwner);
  // This page's money button is account's. A Sales Support grant holder also records money (auth/MoneyRecorder) but only
  // from the finance deal page, so they get no button here. canConfirmPayments still includes ceo and backs /finance
  // visibility, so it is deliberately NOT used for the flags below.
  const isMoneyRecorder = role === 'account';
  // The close gate is the server's three-party sequence, surfaced via availableActions.
  // DealStagePanel has no "ส่งมอบ x/y" badge: it would duplicate DealFulfilmentPanel's aggregate +
  // progress bar, which computes the same totals from this same `items` prop.

  // Documents that already exist stay reachable from the deal-stage panel
  // through the later stages: the latest quotation file. The deposit-notice
  // view/issue affordance moved into DealPaymentSection (การเงิน tab).
  const sortedQuotations = [...(quotations ?? [])].sort((a, b) => new Date(b.issuedAt ?? 0) - new Date(a.issuedAt ?? 0));
  const activeQuotations = sortedQuotations.filter((q) => !['SUPERSEDED', 'CANCELLED', 'REJECTED'].includes(q.docStatus));
  const stageRecipientPriority = summary.salesStage === 'QUOTE_BUYER'
    ? ['BUYER', 'OWNER', 'DESIGNER', 'UNSPECIFIED']
    : ['DESIGNER', 'OWNER', 'BUYER', 'UNSPECIFIED'];
  const latestQuotation = stageRecipientPriority
    .map((recipient) => activeQuotations.find((q) => (q.recipientType ?? 'UNSPECIFIED') === recipient))
    .find(Boolean) ?? activeQuotations[0] ?? sortedQuotations[0] ?? null;
  const quotationGroups = ['DESIGNER', 'OWNER', 'BUYER', 'UNSPECIFIED']
    .map((recipientType) => ({
      recipientType,
      label: quotationRecipientLabel(recipientType).label,
      quotations: sortedQuotations.filter((q) => (q.recipientType ?? 'UNSPECIFIED') === recipientType),
    }))
    .filter((group) => group.quotations.length > 0);

  // Who the deal's pricing request is currently assigned to, for the ภาพรวม tab's "ผู้เกี่ยวข้อง"
  // section. `canViewPricingRequests` is the role-scoped readout: a viewer without pricing-request
  // visibility gets 'ไม่แสดงในมุมมองนี้' rather than a peek at who owns it.
  const pricingSummary = activePricingRequestsSummary(pricingRequests);
  const latestPr = pricingSummary ? pricingSummary.requests[pricingSummary.requests.length - 1] : null;
  const assignedImport = canViewPricingRequests
    ? latestPr
      ? latestPr.assignedImportName || 'ยังไม่มีผู้รับเรื่อง'
      : 'ยังไม่มีคำขอราคา'
    : 'ไม่แสดงในมุมมองนี้';

  // 'draft' included since V50: a lightweight lead-stage deal gets its product items here, then submits into the
  // price-request flow when it reaches the quote stages.
  const EDITABLE_STATUSES = ['draft', 'submitted', 'in_review', 'price_proposed'];
  const can = {
    // Pricing runs entirely on the PricingRequest chain (PricingRequestPanel below the items table
    // + DealQuotationPanel for the customer-facing quotation tail + order-confirm). The
    // deposit-notice and deposit-payment affordances live in DealPaymentSection, and the
    // fulfilment chain (issueImportRequest/markIrSent/markShipping/markGoodsReceived/reserveStock/
    // recordDelivery/completeDelivery) in DealFulfilmentPanel, which owns its own mutations against
    // the same hrApi methods rather than this page's shared actionMutation.
    // Not once the order is confirmed (ps set, ขั้น 10+): no new pricing round can start on the deal.
    revise:            (st === 'approved' || st === 'quotation_issued' || st === 'document_issued') && ps == null && isSalesOwner(summary, user),
    // Three-party close: ฝ่ายบัญชี confirms, then the CEO verifies. Sales is not part of the
    // sequence, so there is no owner/canCreateTickets gate: the server decides and we mirror its
    // availableActions.
    confirmClose:       hasAction('CONFIRM_CLOSE'),
    revokeCloseConfirm: hasAction('REVOKE_CLOSE_CONFIRM'),
    verifyClose:        hasAction('VERIFY_CLOSE'),
    cancel:           hasAction('CANCEL') && !TERMINAL.includes(st)   && isOwner,
    // A flag-only reader cannot comment (the server refuses it, D4); an owner, sales manager or CEO keeps the box.
    comment:          !TERMINAL.includes(st) && !(reader && !isOwner && role !== 'sales_manager' && role !== 'ceo'),
    // A fallback (fromPricingChain) grid shows borrowed quotation lines, not real ticket_item rows,
    // so there is nothing for editItems to save: the affordance (and the add-item control inside
    // edit mode) is hidden rather than left to fail server-side.
    editItems: hasAction('EDIT_ITEMS') && EDITABLE_STATUSES.includes(st) && isSalesOwner(summary, user) && !fromPricingChain,
    // Dual-track (ข้อ 13)
    confirmCustomer:    hasAction('CONFIRM_CUSTOMER') && st === 'quotation_issued' && ps == null && isSales, // not at CUSTOMER_CONFIRMED: a re-confirm moves nothing and would hide สร้างใบแจ้งยอดเงินรับมัดจำ (2026-10-28)
    confirmFinalPayment:hasAction('FINAL_PAYMENT') && st === 'quotation_issued' && isMoneyRecorder,
    downloadRemainingInvoice: isRemainingInvoiceReady({ status: st }, documentChain) && isSales,
  };

  // No tab is per-instance gated: `tabItems`/`activeTab` are role-level only and used directly. The attachments
  // panel's identity check (`canViewDocumentsTab`) is an inner render condition inside the always-visible ไฟล์ tab.

  // Slice 6.1, the drawn tab counts — from the two lists this page already loads, no extra request: ใบเสนอราคา counts
  // this deal's quotation rows still in force (not SUPERSEDED / CANCELLED), ไฟล์ counts the uploaded files. Read
  // in-band ("ไฟล์ 3"), not through Tabs' badgeLabel (its sr-only span escapes a scrolled-off tab on a 320px phone).
  // `mobile:hidden`: on a phone the counts step aside so ไฟล์ stays reachable on the strip.
  const inForceQuotationCount = (dealQuotationsQuery.data ?? [])
    .filter((q) => !['SUPERSEDED', 'CANCELLED'].includes(q.docStatus)).length;
  const fileCount = (attachmentsQuery.data ?? []).length;
  // Round files (rows with deliveryRequestId) show grouped by round; the flat lists keep the deal's own files only.
  const ownFiles = (attachments ?? []).filter((a) => a.deliveryRequestId == null);
  // The rounds GET is the server's read rule (it refuses import); the section renders nothing for a refused viewer.
  const canViewRoundFiles = activeTab === 'files' && user?.role !== 'import';
  const tabItemsWithCounts = tabItems.map((tab) => {
    const count = { quote: inForceQuotationCount, files: fileCount }[tab.id];
    return count > 0 ? { ...tab, badge: count, badgeClassName: 'mobile:hidden' } : tab;
  });

  // `can.editItems` lives in the items table's panel header (it's an items action) and
  // `can.revokeCloseConfirm` in the money tab (a close-lifecycle action), each rendered at its own
  // site rather than behind one shared `hasActions` flag. The empty-draft hint travels with
  // `can.editItems`.

  // Next-action summary for the current viewer only, derived strictly from the `can` flags above
  // (which encode real status+role permission checks), so the wording matches what the button does
  // (see api.tickets.* in src/api/mockApi.js). Never invents an owner or action the data can't
  // support. 'revise' is deliberately NOT in this cascade: it is an OPTIONAL action, not a blocker,
  // so it must not compete for the one sticky primary CTA slot; it stays reachable from the header
  // overflow menu.
  const NEXT_ACTION_STEPS = [
    // Dual-track steps: the customer quotation lives in DealQuotationPanel, the deposit-notice /
    // deposit-payment steps in DealPaymentSection, and the fulfilment chain in DealFulfilmentPanel,
    // so this list covers only the operational chain this page's own primaryAction still drives.
    ['confirmCustomer',  'ยืนยันว่าลูกค้าตกลงคำสั่งซื้อแล้ว'],
    ['confirmFinalPayment','ยืนยันว่าลูกค้าชำระส่วนที่เหลือครบแล้ว'],
    ['confirmClose',      'ส่งมอบและรับเงินครบแล้ว — ยืนยันเพื่อส่งให้ CEO ตรวจสอบปิดงาน'],
    ['verifyClose',       'ฝ่ายบัญชียืนยันแล้ว — ตรวจสอบและปิดงานได้เลย'],
  ];
  const nextAction = NEXT_ACTION_STEPS.find(([key, text]) => can[key] && text)?.[1] ?? null;

  // The blocker line (region 7 of the IA — "unmet precondition"): why the deal isn't moving even though it might
  // not be this viewer's turn to act. Kept to the fact only (design law: brief — who/what, not
  // what-to-do-about-it-by-when).
  const closeConfirmedAt = summary?.closeConfirmedAt ?? null;
  // !isMoneyRecorder on the two payment-wait lines: account is the ONLY role that CLEARS these
  // waits (confirmDeposit/confirmFinalPayment, see nextAccountAction in accountActions.js), so for
  // account the blocker would read "รอชำระมัดจำ" beside its own "ยืนยันรับมัดจำ" primary CTA, stating
  // the same fact twice. The CEO is not a money recorder either (isAccount/canConfirmPayments still
  // includes ceo for SET_BILLING), so the CEO must see the same read-only status as sales/import.
  // The CEO can only verify an ACTIVE deal (canVerifyClose), so on any other lifecycle (COMPLETED
  // after the verify, or cancelled/lost/paused) there is no CEO step left to wait for.
  const blocker = closeConfirmedAt && !can.verifyClose && (summary?.lifecycle ?? 'ACTIVE') === 'ACTIVE'
    ? 'รอ CEO ตรวจสอบปิดงาน'
    : ps === 'DEPOSIT_NOTICE_ISSUED' && !isMoneyRecorder ? 'รอชำระมัดจำ'
      : ps === 'AWAITING_FINAL_PAYMENT' && !isMoneyRecorder ? 'รอชำระส่วนที่เหลือ'
        : null;

  // The cockpit's primary action: the ONE workflow button for this viewer's current sub-step. The
  // customer-quotation actions live in DealQuotationPanel, the deposit-notice/deposit-payment
  // actions in DealPaymentSection, and the fulfilment chain in DealFulfilmentPanel, each with its
  // own primary buttons, so this page's primaryAction does not drive them.
  const primaryAction = can.confirmCustomer ? (
    <Button type="button" variant="primary" disabled={actionLoading} data-testid="ticket-detail-confirm-customer"
      onClick={() => doAction(() => api.tickets.confirmCustomer(ticketId), 'ลูกค้ายืนยันแล้ว')}>
      ลูกค้ายืนยัน
    </Button>
  ) : can.confirmFinalPayment ? (
    <Button type="button" variant="primary" disabled={actionLoading} data-testid="ticket-detail-confirm-final"
      onClick={() => setConfirm({ kind: 'finalPayment' })}>
      ยืนยันชำระครบ (Final Payment)
    </Button>
  ) : can.confirmClose ? (
    <Button type="button" variant="primary" disabled={actionLoading} data-testid="ticket-detail-confirm-close"
      onClick={() => doAction(() => api.tickets.confirmCloseReady(ticketId),
        'ยืนยันพร้อมปิดงานแล้ว — รอ CEO ตรวจสอบ')}>
      <Icon name="check" size={14} />
      ยืนยันพร้อมปิดงาน
    </Button>
  ) : can.verifyClose ? (
    <Button type="button" variant="primary" disabled={actionLoading} data-testid="ticket-detail-verify-close"
      onClick={() => setConfirm({ kind: 'verifyClose' })}>
      <Icon name="check" size={14} />
      ตรวจสอบและปิดงาน
    </Button>
  ) : null;
  // The button's own label, for the ขั้นต่อไป card's title (fix round 2): the card names the action once, as its title,
  // and the `nextAction` sentence explains it once, beneath (as the banner line).
  const primaryActionLabel = can.confirmCustomer ? 'ลูกค้ายืนยัน'
    : can.confirmFinalPayment ? 'ยืนยันชำระครบ (Final Payment)'
      : can.confirmClose ? 'ยืนยันพร้อมปิดงาน'
        : can.verifyClose ? 'ตรวจสอบและปิดงาน'
          : null;

  // Sticky action bar. `primaryAction` above (confirmCustomer/finalPayment/close/verify) is a REAL,
  // server-gated button and always wins. workState.js's resolveWorkState fills the gap for every
  // earlier cascade step (CREATE_PCR/ISSUE_QUOTATION/CONFIRM_ORDER/FOLLOW_UP/LOG_ACTIVITY for
  // sales; the fulfilment chain for import; deposit/final-payment/close-ready for account) that
  // this page has no `can.*` button for, as a "jump to the real control" convenience (in-page
  // scroll, or a real route when the control lives elsewhere), never a duplicate of the mutation.
  //
  // CREATE_PCR/ISSUE_QUOTATION/CONFIRM_ORDER are the exceptions to "jump, don't duplicate": a
  // panel that also rendered its own same-label button would show it twice at once (a sticky bar
  // never scrolls away). CREATE_PCR/CONFIRM_ORDER trigger their owning panel via a forwardRef
  // (pricingRequestPanelRef / dealQuotationPanelRef); ISSUE_QUOTATION writes the quotation right
  // here. No panel renders its own trigger: the sticky bar is the only copy of each label.
  // The quotation "แก้ใบเสนอราคา" would revise: the newest row this viewer may revise per
  // quotationMeta.canReviseDealQuotation (the single rule; owner + status live there), plus any
  // open revision draft hanging off it. Same query key as DealDocumentRegister, so one fetch.
  const dealQuotationRows = dealQuotationsQuery.data ?? [];
  const confirmedRow = dealQuotationRows.find((q) => q.id === confirm?.quotationId);
  // What confirming from `quotationId` cancels (DealQuotationRepository#cancelOtherOpenDirectQuotations).
  const openDirectRowsOtherThan = (quotationId) => dealQuotationRows.filter(
    (q) => q.origin === 'DEAL_DIRECT' && q.id !== quotationId && (q.docStatus === 'DRAFT' || q.docStatus === 'PENDING_APPROVAL'),
  );
  const livePricingRequestCodes = pricingRequests
    .filter((pr) => !DEAD_PRICING_REQUEST_STATUSES.has(pr.status)).map((pr) => pr.requestCode);
  const reviseCandidate = dealQuotationRows
    .filter((q) => canReviseDealQuotation(user, q, orderConfirmationOf(ticket?.events)))
    // The server refuses a revise on a SUPERSEDED/CANCELLED request's quotation (409).
    .filter((q) => !DEAD_PRICING_REQUEST_STATUSES.has(pricingRequests.find((pr) => pr.id === q.pricingRequestId)?.status))
    .reduce((best, q) => (best == null || q.id > best.id ? q : best), null);
  const openRevisionDraft = reviseCandidate
    ? dealQuotationRows.find((q) => q.docStatus === 'DRAFT' && q.parentQuotationId === reviseCandidate.id)
    : null;
  const reviseTarget = reviseCandidate
    ? { quotationId: reviseCandidate.id, number: reviseCandidate.number, openDraftId: openRevisionDraft?.id }
    : null;
  // For the sales route choice, the redo and the approval wait. Empty while the list loads:
  // requests then go by status.
  const quotationByRequest = newestQuotationByRequest(dealQuotationRows);
  // The deal's served route (catalog.routes for its entryChannel); null until the catalog loads.
  // Review V5: until the quotation list is read, a sent designer quotation may be being redone —
  // treated like an unknown route (no route choice; ⋯ still offers its outcome).
  // (Read once is enough: a failed refetch keeps the rows it read.)
  const offRouteParties = dealQuotationsQuery.data !== undefined ? offRoutePartiesFor(stageCatalog, summary.entryChannel) : null;
  const workState = resolveWorkState(user, summary, pricingRequests, { reviseTarget, offRouteParties, quotationByRequest, depositNotice, remainingInvoice, chain: documentChain, importRequests, items });
  // At the owner/buyer quote stages revise is an ADDITIONAL action (header "⋯" menu), never a
  // replacement for the primary บันทึกผลใบเสนอราคา: the client may simply accept the original.
  // The summary serves only the newest live direct quotation; an APPROVED one beside a newer owner/buyer
  // DRAFT/PENDING is read off the deal's rows so ⋯ can still confirm it (only the owner may; the confirm needs 'draft').
  const approvedDirect = isOwner && (summary.status ?? 'draft') === 'draft'
    ? dealQuotationRows.filter((q) => q.origin === 'DEAL_DIRECT' && q.docStatus === 'APPROVED')
      .reduce((newest, q) => (newest == null || q.id > newest.id ? q : newest), null)
    : null;
  const secondaryActions = secondaryWorkActions(user, summary, pricingRequests, {
    reviseTarget, offRouteParties, quotationByRequest, depositNotice, remainingInvoice, chain: documentChain, importRequests, items,
    approvedDirect: approvedDirect && { id: approvedDirect.id, number: approvedDirect.number }, primary: workState.action,
  });
  const outcomeSecondary = secondaryActions.find((action) => action.key === 'record_quotation_outcome') ?? null;
  const reviseSecondary = secondaryActions.find((action) => action.key === 'revise_quotation') ?? null;
  const confirmDirectSecondary = secondaryActions.find((action) => action.key === 'confirm_order_direct') ?? null;
  // The backend refuses a non-owner for both documents: no main button for them.
  const OWNER_ONLY_ACTIONS = ['create_deposit_notice', 'create_remaining_invoice', 'create_import_request'];
  // Like the quotation list above: with the deal's request list unread, a DRAFT may be hiding, so no create_pcr.
  const requestListUnread = canViewPricingRequests && pricingRequestsQuery.data === undefined;
  const workStateAction = (OWNER_ONLY_ACTIONS.includes(workState.action?.key) && !isOwner)
    || (workState.action?.key === 'create_pcr' && requestListUnread) ? null : workState.action;
  const lost = summary.lifecycle === 'CLOSED_LOST';
  const isActiveLifecycle = (summary.lifecycle ?? 'ACTIVE') === 'ACTIVE';
  // ถัดไป names where the main button leads: ขั้น 10 for confirm-order, else the stage of the newest live
  // request's recipient when that is ahead of the deal (e.g. a buyer request opened by the skip).
  const newestLiveRequest = pricingRequests.filter((pr) => !DEAD_PRICING_REQUEST_STATUSES.has(pr.status))
    .reduce((newest, pr) => (newest == null || pr.id > newest.id ? pr : newest), null);
  const requestStage = stageForQuotationRecipient(newestLiveRequest?.recipientType);
  // The request's stage must also be on THIS deal's route (the server's verdict), else it is not where the deal goes.
  const requestStageOnRoute = stageDecisions.find((decision) => decision.stage === requestStage)?.onRoute !== false;
  const requestStageAhead = requestStage != null && requestStageOnRoute
    && stageIndexIn(stageCatalog, requestStage) > stageIndexIn(stageCatalog, summary.salesStage);
  const confirmOrderCta = ['confirm_order', 'confirm_order_direct'].includes(workStateAction?.key);
  const ctaStage = confirmOrderCta ? 'ORDER_RECEIVED'
    : requestStageAhead ? requestStage : null;
  // Mirrors DealStagePanel's own `next`/`canAdvance`, PLUS an explicit `isActiveLifecycle` guard:
  // DealStagePanel got it "for free" from which JSX branch rendered its inline "เลื่อนไป" button
  // (only the plain-ACTIVE branch, never ON_HOLD/DORMANT/lost, which render their own recovery
  // actions), the same implicit gate made explicit for canEditStage/canHoldDeal/canDormantDeal
  // above.
  //
  // Not this file's single-arg `hasAction(action)`: DealStagePanel's hasAction takes a second
  // `targetStage` argument and requires an exact match, so an ADVANCE_STAGE entry for some OTHER
  // target stage would false-positive through the single-arg version. Checked directly against
  // `availableActions` so it stays identical to DealStagePanel's gate.
  const next = isActiveLifecycle && !lost ? nextOnRoute(stageCatalog, summary.salesStage, stageDecisions) : null;
  const hasAdvanceStageAction = Boolean(next) && availableActions.some(
    (item) => item.action === 'ADVANCE_STAGE' && item.targetStage === next.code,
  );
  // hasAdvanceStageAction IS the server's verdict for this exact target (TicketService
  // .addStageActions derives ADVANCE_STAGE from stageDecisions, so it reflects the fact gates too).
  const canAdvance = Boolean(next) && !next.auto && hasAdvanceStageAction;
  // The one block the rep clears themselves (follow-up date + an activity since the last move),
  // read off the server's own reason, as DealStagePanel's `readinessBlocked` does.
  const nextDecision = next ? stageDecisions.find((decision) => decision.stage === next.code) : null;
  const advanceAwaitsReadiness = Boolean(next) && !next.auto && nextDecision?.blockedReason === STAGE_ADVANCE_GATE_MESSAGE;
  let advanceInHeader = false;
  // The ใบเสนอราคา tab's second trigger for the route choice (set only in the quote_next_party branch below).
  let routeChoiceSecondTrigger = null;
  let stickyPrimaryLabel = nextAction;
  let stickyPrimaryAction = primaryAction;
  // True only when the button the page SHOWS is สร้าง/ออกใบแจ้งยอดเงินรับมัดจำ (not merely when the resolver proposed
  // it: บันทึกผลประมูล and the money/close buttons outrank it). The เงิน tab then points at it instead of offering a
  // second copy; before 2026-11-17 this read workStateAction, and the tab pointed at a button that was not there.
  let stickyCreatesNotice = false;
  // The เสนอราคา<party> line, minus a skip this viewer cannot take (set below).
  let quoteBannerText = workState.bannerText;
  // "บันทึกผลประมูล" (deal-party-model.md): offered to the deal's editors (owner/keyer sales,
  // sales_manager, ceo — DealPartyService re-checks) on an ACTIVE deal with at least one contractor
  // still bidding. It outranks the quote-stage actions below, never the money/close steps.
  const canEditParties = (role === 'sales' && isOwner) || role === 'sales_manager' || role === 'ceo';
  const bidOutcomeAvailable = canEditParties && isActiveLifecycle && parties.some(isBiddingParty);
  const awaitingBid = isAwaitingBidOutcome(parties);
  const bidOutcomeBanner = bidOutcomeAvailable && awaitingBid
    ? `รอผลประมูล · ผู้รับเหมา ${buyerParties(parties).filter(isBiddingParty).length} ราย เสนอราคาแล้ว · กด "บันทึกผลประมูล" เมื่อทราบผล เลือกผู้ชนะได้มากกว่า 1 ราย`
    : null;
  // Once a contractor has won, or the goods are delivered, the next step is the money: a contractor still waiting
  // moves to ⋯, it does not lead.
  const bidOutcomeInMenu = bidOutcomeAvailable && (parties.some((p) => p.status === 'AWARDED')
    || ['DELIVERED', 'CLOSED_PAID'].includes(summary.salesStage));
  if (bidOutcomeAvailable && !bidOutcomeInMenu && !can.confirmFinalPayment && !can.confirmClose && !can.verifyClose) {
    stickyPrimaryLabel = 'บันทึกผลประมูล';
    stickyPrimaryAction = (
      <Button type="button" variant="primary" data-testid="ticket-primary-action" data-action="record_bid_outcome"
        onClick={() => setBidOutcomeOpen(true)}>
        <Icon name="check" size={14} />
        บันทึกผลประมูล
      </Button>
    );
  }
  if (!stickyPrimaryAction && workStateAction) {
    const actionKey = workStateAction.key ?? workStateAction.code;
    const jumpId = IN_PAGE_JUMP_TARGET[actionKey];
    const to = workStateAction.to;
    // data-testid="ticket-primary-action" + data-action={actionKey}: a stable e2e hook for this
    // slot. It is generic and reused across every branch below because this bar is the ONE sticky
    // primary slot and its action changes with stage/role, so a spec asserts "the primary slot now
    // offers X" (via data-action) instead of a per-action testid. The server-gated `can.*` buttons
    // above (confirmCustomer/confirmFinalPayment/confirmClose/verifyClose) keep their own
    // `ticket-detail-confirm-*`/`ticket-detail-verify-close` testids.
    // `!jumpId` is load-bearing: an action with an in-page target on THIS page must scroll to it,
    // never navigate away, even when its resolver supplies a `to`.
    //
    // nextImportAction points the four fulfilment codes at /fulfilment; without `!jumpId` an import
    // user standing on the deal, one scroll from the real button on DealFulfilmentPanel, would be
    // sent to a list page, and four IN_PAGE_JUMP_TARGET entries would stop working while
    // recordDelivery (whose `to` is /tickets/:id) kept scrolling.
    //
    // Decided here rather than in nextImportAction because the resolver also serves the dashboard
    // and the workspace, where /fulfilment is correct. Only this page knows it contains the target.
    if (to && to !== `/tickets/${ticketId}` && !jumpId) {
      stickyPrimaryAction = (
        <Button type="button" variant="primary" data-testid="ticket-primary-action" data-action={actionKey} onClick={() => navigate(to)}>
          {workStateAction.label}
          <Icon name="chevronRight" size={14} />
        </Button>
      );
      stickyPrimaryLabel = workStateAction.label;
    } else if (actionKey === 'create_pcr') {
      // PricingRequestPanel lives in the "สินค้าและราคา" tab, mounted only while that tab is active:
      // `runOnTab` switches to it first, then calls the ref.
      stickyPrimaryAction = (
        <Button type="button" variant="primary" data-testid="ticket-primary-action" data-action={actionKey} onClick={() => runOnTab('quote', () => pricingRequestPanelRef.current?.openCreate())}>
          <Icon name="plus" size={14} />
          {workStateAction.label}
        </Button>
      );
      stickyPrimaryLabel = workStateAction.label;
    } else if (actionKey === 'quote_next_party') {
      // "เสนอราคา<next party>" once a designer/owner quotation is sent. More than one party left: a
      // menu, later parties reading "ข้ามไปเสนอราคา<party>"; one left: a plain button. The menu
      // trigger reads the neutral "เสนอราคา". Each opens the price-request form with ผู้รับ pre-filled.
      const parties = workStateAction.parties;
      // A direct route choice opens the quotation editor addressed to the party instead.
      const openFor = (party) => (workStateAction.direct
        ? navigate(`/quotations/new?ticket=${ticketId}&recipient=${party}`)
        : runOnTab('quote', () => pricingRequestPanelRef.current?.openCreate({ recipientType: party })));
      // An owner may buy directly: beside the contractor, "ไม่มีผู้รับเหมา" records the owner's answer (the
      // request page, or the confirm dialog for a direct quotation) so ยืนยันคำสั่งซื้อ follows.
      const skipBuyerItem = !workStateAction.skipBuyer ? null
        : workStateAction.direct
          ? isOwner && confirmDirectSecondary && {
            key: 'none', label: 'ไม่มีผู้รับเหมา — ยืนยันคำสั่งซื้อ', testId: 'quote-party-none',
            disabled: confirmOrderDirectMutation.isPending,
            onSelect: () => setConfirm({ kind: 'confirmOrderDirect', quotationId: confirmDirectSecondary.quotationId, number: confirmDirectSecondary.quotationNumber }),
          }
          : outcomeSecondary && {
            key: 'none', label: 'ไม่มีผู้รับเหมา — บันทึกผลใบเสนอราคา', testId: 'quote-party-none',
            onSelect: () => navigate(`/pricing-requests/${outcomeSecondary.pricingRequestId}`),
          };
      if (workStateAction.skipBuyer && !skipBuyerItem) quoteBannerText = quoteNextPartyBanner({ ...workStateAction, skipBuyer: false });
      // ONE set of choices for both triggers of this route choice: the page's primary (in the ขั้นต่อไป card / phone
      // bottom bar, menu opening up) and its second copy on the ใบเสนอราคา tab (fix round 1, ruling 1: same
      // handler, same choice, shown exactly when the primary is). Nothing else on the page starts a quotation.
      const choiceItems = [...parties.map((party, index) => ({
        key: party,
        label: `${index > 0 ? 'ข้ามไป' : ''}เสนอราคา${PARTY_LABEL[party]}`,
        testId: `quote-party-${party}`,
        onSelect: () => openFor(party),
      })), skipBuyerItem].filter(Boolean);
      const asMenu = parties.length > 1 || Boolean(skipBuyerItem);
      stickyPrimaryAction = (
        <RouteChoiceTrigger
          testId="ticket-primary-action" actionKey={actionKey} variant="primary" placement="up"
          onOpenChange={onHeaderMenuOpenChange} asMenu={asMenu} items={choiceItems}
          singleLabel={workStateAction.label} onSingle={() => openFor(parties[0])}
        />
      );
      routeChoiceSecondTrigger = (
        <RouteChoiceTrigger
          testId="quote-tab-route-choice" actionKey={actionKey} variant="secondary" placement="down"
          asMenu={asMenu} items={choiceItems}
          singleLabel={workStateAction.label} onSingle={() => openFor(parties[0])}
        />
      );
      stickyPrimaryLabel = workStateAction.label;
    } else if (actionKey === 'submit_pricing_request') {
      // A later party's private DRAFT: sent to import through PricingRequestPanel's own ส่งให้ฝ่ายนำเข้า
      // (its ref, on the items tab) rather than a scroll jump the deal page pulls back to the top.
      stickyPrimaryAction = (
        <Button type="button" variant="primary" data-testid="ticket-primary-action" data-action={actionKey}
          onClick={() => runOnTab('quote', () => pricingRequestPanelRef.current?.submit(workStateAction.pricingRequestId))}>
          {workStateAction.label}
        </Button>
      );
      stickyPrimaryLabel = workStateAction.label;
    } else if (actionKey === 'issue_quotation') {
      stickyPrimaryAction = (
        <Button type="button" variant="primary" data-testid="ticket-primary-action" data-action={actionKey}
          disabled={createQuotationFromRequestMutation.isPending}
          onClick={() => createQuotationFromRequest(workStateAction.pricingRequestId)}>
          {workStateAction.label}
        </Button>
      );
      stickyPrimaryLabel = workStateAction.label;
    } else if (actionKey === 'create_deposit_notice') {
      // DRAFT already made: just open it; else make it (same path as DepositNoticePage's สร้าง) and open it.
      stickyCreatesNotice = true;
      stickyPrimaryAction = (
        <Button type="button" variant="primary" data-testid="ticket-primary-action" data-action={actionKey}
          disabled={createDepositNoticeMutation.isPending}
          onClick={() => createDepositNoticeMutation.mutate()}>
          {workStateAction.label}
        </Button>
      );
      stickyPrimaryLabel = workStateAction.label;
    } else if (actionKey === 'create_remaining_invoice') {
      stickyPrimaryAction = (
        <Button type="button" variant="primary" data-testid="ticket-primary-action" data-action={actionKey}
          onClick={() => setRemainingInvoiceDialogOpen(true)}>
          {workStateAction.label}
        </Button>
      );
      stickyPrimaryLabel = workStateAction.label;
    } else if (actionKey === 'create_import_request') {
      // A DRAFT IR already exists (label says so): just show it; else run the panel's own create.
      const hasDraft = importRequests?.some((r) => r.status === 'DRAFT');
      stickyPrimaryAction = (
        <Button type="button" variant="primary" data-testid="ticket-primary-action" data-action={actionKey}
          disabled={importRequests === undefined}
          onClick={() => runOnTab('ship', () => (hasDraft ? fulfilmentPanelRef.current?.showIrSection() : fulfilmentPanelRef.current?.createIrDrafts()))}>
          {workStateAction.label}
        </Button>
      );
      stickyPrimaryLabel = workStateAction.label;
    } else if (actionKey === 'confirm_order') {
      // DealQuotationPanel lives in the "เอกสาร" tab.
      stickyPrimaryAction = (
        <Button type="button" variant="primary" data-testid="ticket-primary-action" data-action={actionKey} onClick={() => runOnTab('quote', () => dealQuotationPanelRef.current?.openConfirmOrder())}>
          {workStateAction.label}
        </Button>
      );
      stickyPrimaryLabel = workStateAction.label;
    } else if (actionKey === 'record_quotation_outcome') {
      // salesActions.js's RECORD_QUOTATION_OUTCOME bucket (a QUOTATION_ISSUED PR whose customer
      // decision hasn't been recorded yet). The accept/reject/revision controls for both quotation
      // engines live on the pricing-request page, so this opens it; it never records anything itself.
      stickyPrimaryAction = (
        <Button type="button" variant="primary" data-testid="ticket-primary-action" data-action={actionKey} onClick={() => navigate(`/pricing-requests/${workStateAction.pricingRequestId}`)}>
          {workStateAction.label}
        </Button>
      );
      stickyPrimaryLabel = workStateAction.label;
    } else if (actionKey === 'revise_quotation') {
      // (An open revision draft carries `to`, which the navigate branch above already handled.)
      stickyPrimaryAction = (
        <Button
          type="button"
          variant="primary"
          data-testid="ticket-primary-action"
          data-action={actionKey}
          disabled={reviseQuotationMutation.isPending}
          onClick={() => reviseQuotationMutation.mutate(workStateAction.quotationId)}
        >
          {workStateAction.label}
        </Button>
      );
      stickyPrimaryLabel = workStateAction.label;
    } else if (actionKey === 'confirm_order_direct') {
      // An APPROVED direct quotation: the customer's order is confirmed right here, behind the same
      // confirm the quotation editor uses (consequential and irreversible, DESIGN.md principle 10).
      // SUBMIT and the approvers' action need no branch: both carry a `to` (/quotations/:id), which
      // the first branch above navigates.
      stickyPrimaryAction = (
        <Button
          type="button"
          variant="primary"
          data-testid="ticket-primary-action"
          data-action={actionKey}
          disabled={confirmOrderDirectMutation.isPending}
          onClick={() => setConfirm({
            kind: 'confirmOrderDirect', quotationId: workStateAction.quotationId, number: workStateAction.quotationNumber,
          })}
        >
          {workStateAction.label}
        </Button>
      );
      stickyPrimaryLabel = workStateAction.label;
    } else if (actionKey === 'advance_stage') {
      // ขั้น 1–2 are moved by hand. On an S1 deal the one manual move is to S2 (drawing m-stage, 2026-11-16):
      // "ย้ายไป S2 · สเปคผ่าน" opens that dialog, for exactly the viewers whose แก้ไขสถานะ… could pick S2
      // (canMoveDealToS2). The step inside S1 (LEAD_APPROACH → PRESENTATION) stays reachable in ⋯ as
      // "เลื่อนไป: 2. …" and "แก้ไขสถานะ…" — secondary, not removed. Elsewhere: DealStagePanel's startAdvance moves
      // at once when ready, else opens its follow-up + activity form, as before.
      if (canMoveDealToS2({ summary, stageDecisions })) {
        advanceInHeader = true;
        stickyPrimaryLabel = 'ย้ายไป S2 · สเปคผ่าน';
        stickyPrimaryAction = (
          <Button type="button" variant="primary" data-testid="ticket-primary-action" data-action={actionKey} disabled={actionLoading} onClick={() => dealStagePanelRef.current?.openMoveToS2()}>
            {stickyPrimaryLabel}
            <Icon name="chevronRight" size={14} />
          </Button>
        );
      } else if (canAdvance || advanceAwaitsReadiness) {
        advanceInHeader = true;
        stickyPrimaryLabel = `เลื่อนไป: ${next.no}. ${dealStageLabel(next.code, summary.entryChannel).label}`;
        stickyPrimaryAction = (
          <Button type="button" variant="primary" data-testid="ticket-primary-action" data-action={actionKey} disabled={actionLoading} onClick={() => dealStagePanelRef.current?.startAdvance()}>
            {stickyPrimaryLabel}
            <Icon name="chevronRight" size={14} />
          </Button>
        );
      }
    } else if (jumpId) {
      // Every IN_PAGE_JUMP_TARGET id lives inside a tab; JUMP_TARGET_TAB names which, so runOnTab can
      // switch there before scrolling.
      stickyPrimaryAction = (
        <Button type="button" variant="primary" data-testid="ticket-primary-action" data-action={actionKey} onClick={() => runOnTab(JUMP_TARGET_TAB[jumpId] ?? activeTab, () => (
          // Request #141: only the warehouse manager records a delivery. A job with goods ready sends the request to the warehouse.
          actionKey === 'record_delivery' || actionKey === 'recordDelivery'
            ? setSearchParams((prev) => { const next = new URLSearchParams(prev); next.set('request', 'open'); return next; })
            : (jumpId === 'deal-timeline-panel' && flushSync(() => setTimelineOpen(true)), scrollToSection(jumpId))))}>
          {workStateAction.label}
          <Icon name="chevronRight" size={14} />
        </Button>
      );
      stickyPrimaryLabel = workStateAction.label;
    }
  }

  // The work-state banner line. Resolver-derived CTAs (workStateAction, the branches above) render
  // `workStateAction.label` verbatim on the button, so the line would repeat it: null, the button
  // carries it alone. The four `can.*` CTAs differ: `nextAction` is a descriptive SENTENCE
  // ("ส่งมอบและรับเงินครบแล้ว — ยืนยันเพื่อส่งให้ CEO ตรวจสอบปิดงาน") naming the precondition and the
  // consequence, while the button is a terse verb ("ยืนยันพร้อมปิดงาน"), and no other surface says
  // it, so they keep their line, prefix-free.
  //
  // `primaryAction` (not stickyPrimaryLabel) is the discriminator: it is set only by that
  // four-branch cascade, and it always wins over the resolver.
  //
  // workState can hand back its own finished line (`workState.bannerText`: the rep's direct
  // quotation waiting on ผจก.ขาย/CEO), which reads before the blocker line. The เสนอราคา<party>
  // primary also carries one, shown beside its button.
  const bannerText = stickyPrimaryLabel === 'บันทึกผลประมูล'
    ? bidOutcomeBanner
    : primaryAction
    ? nextAction
    : stickyPrimaryLabel
      ? (quoteBannerText ?? null)
      : (quoteBannerText || blocker);

  // Overflow-menu / danger-zone availability mirrors DealStagePanel's canEditStage/canLost/canHold/
  // canDormant gates (same hasAction/stageDecisions reads on the same server payload) so the header
  // menu never offers something that panel wouldn't allow. DealStagePanel stays the single
  // authority (its ref-exposed open functions re-check these conditions instead of trusting the
  // caller). It rendered its แก้ไขสถานะ…/เสียงาน/พักดีลไว้/พัก dormant row only in its final "lifecycle
  // is plain ACTIVE" JSX branch, and that branch position kept "พัก dormant" off an ON_HOLD deal
  // (which legitimately has MARK_DORMANT in availableActions, and whose own banner already offers
  // that button). Mirrored explicitly here so the header menu can't duplicate it.
  const canEditStage = isActiveLifecycle && hasAction('UPDATE_STAGE')
    && stageDecisions.some((decision) => decision.allowed) && !lost;
  const canLostDeal = isActiveLifecycle && hasAction('MARK_LOST') && !lost && summary.salesStage !== 'CLOSED_PAID';
  const canHoldDeal = isActiveLifecycle && hasAction('PLACE_ON_HOLD');
  const canDormantDeal = isActiveLifecycle && hasAction('MARK_DORMANT');
  // The paused / lost banners DealStagePanel used to render offered these; their gates, mirrored here so the
  // ขั้นต่อไป card and ⋯ show exactly what the banners showed (DealStagePanel's openers re-check them):
  // ดำเนินการต่อ on ON_HOLD/DORMANT with RESUME, พัก dormant on ON_HOLD with MARK_DORMANT, เปิดงานอีกครั้ง on a lost
  // deal with REOPEN.
  const isPaused = summary.lifecycle === 'ON_HOLD' || summary.lifecycle === 'DORMANT';
  const canResumeDeal = isPaused && hasAction('RESUME');
  const canDormantPausedDeal = summary.lifecycle === 'ON_HOLD' && hasAction('MARK_DORMANT');
  const canReopenDeal = lost && hasAction('REOPEN');
  // A cancelled job (drawing UC1): the server lists REOPEN_CANCELLED to whoever may cancel it.
  const canUndoCancel = summary.lifecycle === 'CANCELLED' && hasAction('REOPEN_CANCELLED');

  // The ขั้นต่อไป card (nextStep.js names the step) and its ONE button: the action this page already resolved for
  // this viewer (stickyPrimaryAction, unchanged), else the paused / lost deal's ดำเนินการต่อ / เปิดงานอีกครั้ง, else —
  // for an ACTIVE deal whose step this viewer has no button for — a switch to the tab that holds that stage's work.
  const nextStep = nextStepFor({
    salesStage: summary.salesStage, lifecycle: summary.lifecycle ?? 'ACTIVE', depositPolicy: summary.depositPolicy,
    chain: documentChain,
  });
  let cardAction = stickyPrimaryAction;
  // Fix round 1 (L1): the title names what the button does. With the page's own resolved action that is the action's
  // label (the stage table's step can be a different one, e.g. ติดตามผลใบเสนอราคา over ติดตามลูกค้า); otherwise the
  // table's step (paused / lost: the state the resume / reopen button acts on; the tab button: where that step lives).
  // For the four server-gated buttons stickyPrimaryLabel is the explanatory sentence, already said by bannerText, so the
  // title is the button's own label instead.
  let cardTitle = !stickyPrimaryAction ? nextStep.title
    : stickyPrimaryAction === primaryAction ? primaryActionLabel
      : (stickyPrimaryLabel ?? nextStep.title);
  if (!cardAction && nextStep.kind === 'resume' && canResumeDeal) {
    cardAction = (
      <span className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="primary" data-testid="ticket-primary-action" data-action="resume" disabled={actionLoading}
          onClick={() => dealStagePanelRef.current?.openResume()}>
          ดำเนินการต่อ
        </Button>
        {/* Fix round 1, ruling 5: change (or clear) the วันที่จะกลับมาดู without leaving the pause — same gate as
            ดำเนินการต่อ (RESUME is listed exactly when the caller may hold / dormant the deal). */}
        <Button type="button" variant="secondary" data-testid="change-return-date" disabled={actionLoading}
          onClick={() => dealStagePanelRef.current?.openChangeReturnDate()}>
          เปลี่ยนวันที่จะกลับมาดู
        </Button>
      </span>
    );
  } else if (!cardAction && nextStep.kind === 'reopen' && canReopenDeal) {
    cardAction = (
      <Button type="button" variant="primary" data-testid="ticket-primary-action" data-action="reopen" disabled={actionLoading}
        onClick={() => dealStagePanelRef.current?.reopen()}>
        เปิดงานอีกครั้ง
      </Button>
    );
  } else if (!cardAction && canUndoCancel) {
    cardAction = (
      <Button type="button" variant="primary" data-testid="ticket-primary-action" data-action="reopen-cancelled"
        className="mobile:w-full mobile:justify-center" disabled={actionLoading} onClick={() => setConfirm({ kind: 'undoCancel' })}>
        เปิดงานอีกครั้ง
      </Button>
    );
  } else if (!cardAction && (nextStep.kind === 'step' || nextStep.kind === 'done') && nextStep.tab
    && nextStep.tab !== activeTab && visibleTabIds.includes(nextStep.tab)) {
    cardAction = (
      <Button type="button" variant="secondary" data-testid="next-step-tab" onClick={() => setActiveTab(nextStep.tab)}>
        {NEXT_STEP_TAB_LABEL[nextStep.tab]}
        <Icon name="chevronRight" size={14} />
      </Button>
    );
  }

  if (deliveryRequestAvailable) {
    cardTitle = requestActionLabel(deliveryRoundsQuery.data);
    cardAction = (
      <Button
        type="button"
        variant="primary"
        data-testid="ticket-primary-action"
        data-action="request_delivery"
        onClick={() => setSearchParams((prev) => { const next = new URLSearchParams(prev); next.set('request', 'open'); return next; })}
      >
        {requestActionLabel(deliveryRoundsQuery.data)}
      </Button>
    );
  }

  // M16: on the issuer's phone, step 3's own ยืนยันและแจ้งคลัง is the one pinned button of the ส่งของ tab.
  const issuerPinned = isPhone && activeTab === 'ship' && !shipPrimary
    && (deliveryRoundsQuery.data?.rounds ?? []).some((r) => r.status === 'FORWARDED' && r.viewer?.canIssue);
  if (issuerPinned) cardAction = null;

  // รวมโครงการ (R1.2): a project-wide view has no per-order action, so the sticky primary gives way to a hint.
  if (showOrderSwitcher && allScope && activeTab === 'money') {
    cardAction = <span className="text-sm text-text-muted" data-testid="all-scope-hint">เลือกออเดอร์เพื่อดำเนินการ</span>;
  }

  // The header's โทรแล้ว / นัดเข้าพบ and the timeline's any-kind activity form share one gate: TicketService
  // #addActivity's requireDealOwnership (owner/keyer sales, sales_manager, ceo) — the old "บันทึกกิจกรรม" form's
  // gate, unchanged. นัดเข้าพบ also needs an ACTIVE deal (VisitService#create refuses any other).
  const canAddActivity = canViewDealTracking && (isOwner || role === 'sales_manager' || role === 'ceo');
  const designerNames = parties.filter((p) => p.role === 'DESIGNER').map((p) => p.customerName).filter(Boolean);
  const ownerNames = parties.filter((p) => p.role === 'OWNER').map((p) => p.customerName).filter(Boolean);
  const quickActionDeal = {
    ticketId: Number(ticketId),
    title: summary.projectName || summary.title,
    customerName: summary.customerName,
    code: summary.code,
    designerName: designerNames[0] ?? summary.designerName ?? '',
  };
  // What the old paused / lost banners said (fix round 1, M2): the stage the deal was left at, and for a lost deal
  // why and when it was lost. Shown under the ขั้นต่อไป card's title.
  const leftAtStage = findStage(stageCatalog, summary.salesStage);
  const stageProgress = stageCatalog?.stages?.length ? routePositionForChannel(stageCatalog, summary.salesStage, summary.entryChannel) : null;
  const leftAt = leftAtStage
    ? `ขั้นเดิม ${leftAtStage.no}. ${dealStageLabel(summary.salesStage, summary.entryChannel).label}`
    : null;
  const cancelEvent = summary.lifecycle === 'CANCELLED' ? events.findLast((e) => e.kind === 'CANCELLED') : null;
  const cardFacts = lost
    ? [
      // Always both lines, "-" when unrecorded, as the old lost banner did (fix round 2).
      `เหตุผล: ${dealLostReasonLabel(summary.lostReason).label}`,
      `ปิดเมื่อ ${formatThaiDate(summary.lostAt)}`,
      leftAt,
    ].filter(Boolean)
    : cancelEvent ? [
      `ยกเลิกโดย ${cancelEvent.actorName}`,
      formatThaiDate(cancelEvent.createdAt),
      CANCEL_REASON_LABEL[summary.cancelReason],
    ].filter(Boolean)
    : isPaused ? [leftAt].filter(Boolean) : [];
  // The ONE "ถัดไป" line (fix round 1, L3): DealStagePanel's own computation, shown in the card rather than in a second
  // strip under the tab bar — and, as before, only for a deal that is plain ACTIVE (not paused, not lost) and not done.
  const nextLine = !isPaused && !lost && summary.salesStage !== 'CLOSED_PAID'
    ? nextStageLine({
      summary,
      availableActions,
      stageDecisions,
      catalog: stageCatalog,
      quoteParties: workStateAction?.key === 'quote_next_party' ? workStateAction.parties : null,
      ctaStage,
    })
    : null;

  // Stage-advance readiness (dealTrackingMeta.js's gate, shared with DealInfoCard's badge),
  // lifted here so it sits next to the "เลื่อนไป" action in the header overflow menu. Consulted
  // only when canAdvance is true, which is only true for a sales-gated next stage (every
  // import/account-gated stage in SALES_STAGES is `auto: true`), so `activities` being empty for
  // import/account viewers never matters.
  //
  // `activitiesQuery.isLoading` guards the initial fetch: `activities` defaults to `[]`, which would
  // read as "not ready" for a beat on every load and briefly disable เลื่อนไป. Treated as ready
  // while loading.
  const readyToAdvance = activitiesQuery.isLoading
    || isReadyToAdvance(summary, hasActivitySince(activities, lastStageChangeAt(events, summary.createdAt)));
  // The ย้ายไป S2 dialog asks for its note as the activity only when there is none since the last stage change.
  const hasRecentActivity = activitiesQuery.isLoading
    ? null : hasActivitySince(activities, lastStageChangeAt(events, summary.createdAt));

  // Named handlers (not inline closures in the array below) so each ref read happens inside an ordinary
  // event-handler function, not lexically inside an object/array literal being built during render.
  function handleOpenEditStage() { dealStagePanelRef.current?.openEditStage(); }
  function handleOpenHold() { dealStagePanelRef.current?.openHold(); }
  function handleOpenMarkLost() { dealStagePanelRef.current?.openMarkLost(); }
  function handleOpenDormant() { dealStagePanelRef.current?.openDormant(); }
  function handleOpenAdvance() { dealStagePanelRef.current?.openAdvance(); }
  // ขอแก้ไข (Revise) opens as a modal, so it needs no runOnTab wrapper: a plain flag flip works
  // whichever tab is active.
  function handleOpenRevise() { setShowReviseForm(true); clearFieldError('revise.reason'); }

  // react-hooks/refs flags every named handler below as "passing a ref to a function" because they end up as
  // values inside this array, which is itself passed to OverflowMenu as a prop.
  // eslint-disable-next-line react-hooks/refs
  const overflowItems = [
    // "เลื่อนไป" lives in the overflow, not DealStagePanel: the sticky header's primary CTA is the
    // ONE resolver-derived primary, so a second filled primary in the pipeline panel would compete
    // with it. Shown only when canAdvance (the real ADVANCE_STAGE/canSetStage gate), and
    // disabled-with-reason (never silently hidden) when the readiness precondition isn't met.
    // `disabled={actionLoading}` has to carry the old inline buttons' in-flight condition (rendered
    // via OverflowMenu's aria-disabled, see its doc comment): without it, reopening the menu
    // mid-mutation and clicking again fires a second request (a 409 "Deal is already in stage X",
    // TicketService.java:1143). The re-check inside each opener (DealStagePanel's
    // openAdvance/openEditStage/openHold/openDormant) is the actual guard; this is the visible
    // half. While ยืนยันคำสั่งซื้อ is the primary, a second เลื่อนไป would compete with it.
    // U1: the board's first group. Both dialogs live on ภาพรวม, so the menu switches there first (runOnTab).
    canViewDealTracking && (isOwner || role === 'sales_manager' || role === 'ceo') && {
      key: 'editInfo', label: 'แก้ไขข้อมูลงาน', icon: 'pencil', onSelect: () => runOnTab('overview', () => dealInfoRef.current?.edit()), testId: 'deal-edit-info',
    },
    canViewDealTracking && canEditParties && isActiveLifecycle && {
      key: 'addParty', label: 'เพิ่มผู้รับเหมา', icon: 'plus', onSelect: () => runOnTab('overview', () => dealPartiesRef.current?.add()), testId: 'deal-add-party',
    },
    // ส่งตัวอย่าง moved here from the header's buttons (same gate as โทรแล้ว, same dialog).
    canAddActivity && isActiveLifecycle && {
      key: 'sendSample', label: 'ส่งตัวอย่าง', icon: 'package', onSelect: () => setSampleOpen(true), testId: 'deal-send-sample',
    },
    // ขั้น 12 moves on by itself when the IR is issued, so moving on by hand there is the board's ข้ามไปขั้นอื่นด้วยตนเอง
    // (it used to be a box above the card). Same gate as that box: the panel's own advance / guided advance.
    (canAdvance || (summary.salesStage === 'PROCUREMENT' && advanceAwaitsReadiness)) && !confirmOrderCta && {
      key: 'advanceStage',
      label: summary.salesStage === 'PROCUREMENT' && next
        ? 'ข้ามไปขั้นอื่นด้วยตนเอง'
        : `เลื่อนไป: ${next ? dealStageLabel(next.code, summary.entryChannel).label : ''}`,
      icon: 'chevronRight',
      disabled: summary.salesStage === 'PROCUREMENT' ? actionLoading : (!readyToAdvance || actionLoading),
      disabledReason: summary.salesStage !== 'PROCUREMENT' && !readyToAdvance ? STAGE_ADVANCE_GATE_HINT : undefined,
      onSelect: summary.salesStage === 'PROCUREMENT' ? () => dealStagePanelRef.current?.skipByHand() : handleOpenAdvance,
      testId: 'deal-stage-advance',
    },
    bidOutcomeInMenu && { key: 'recordBidOutcome', label: 'บันทึกผลประมูล', icon: 'check', disabled: actionLoading, onSelect: () => setBidOutcomeOpen(true) },
    canEditStage && {
      key: 'editStage', label: 'แก้ไขสถานะ…', icon: 'pencil', disabled: actionLoading, onSelect: handleOpenEditStage,
    },
    // พัก dormant: on a paused deal it also takes over the old paused banner's button (canDormantPausedDeal).
    (canDormantDeal || canDormantPausedDeal) && { key: 'dormant', label: 'ตั้งเป็นงานเงียบ', icon: 'clock', disabled: actionLoading, onSelect: handleOpenDormant },
    // A sent designer/owner quotation's outcome is recorded on its request page, whatever the
    // primary is ("always in ⋯").
    outcomeSecondary && {
      key: 'recordQuotationOutcome',
      label: outcomeSecondary.label,
      icon: 'clipboard',
      onSelect: () => navigate(`/pricing-requests/${outcomeSecondary.pricingRequestId}`),
    },
    reviseSecondary && {
      key: 'reviseQuotation',
      label: reviseSecondary.label,
      icon: 'pencil',
      disabled: reviseQuotationMutation.isPending,
      onSelect: () => (reviseSecondary.to ? navigate(reviseSecondary.to) : reviseQuotationMutation.mutate(reviseSecondary.quotationId)),
      testId: 'deal-quotation-revise',
    },
    confirmDirectSecondary && {
      key: 'confirmOrderDirect',
      label: confirmDirectSecondary.label,
      icon: 'check',
      disabled: confirmOrderDirectMutation.isPending,
      onSelect: () => setConfirm({
        kind: 'confirmOrderDirect', quotationId: confirmDirectSecondary.quotationId, number: confirmDirectSecondary.quotationNumber,
      }),
    },
    can.revise && { key: 'revise', label: 'ขอแก้ไข', icon: 'pencil', onSelect: handleOpenRevise },
    // U1: the rare moves live here on every screen (they were quiet links and two boxes on ภาพรวม), behind the
    // SAME gates, opening the same dialogs. The cards read the server's availableActions themselves.
    hasAction('REQUEST_STAGE_CORRECTION') && { key: 'stageCorrection', label: 'ปรับสถานะให้ตรงกับความจริง', icon: 'check', disabled: actionLoading, onSelect: () => stageCorrectionRef.current?.ask(), testId: 'deal-stage-correction-ask' },
    hasAction('REQUEST_DEPOSIT_WAIVER') && { key: 'depositWaiver', label: 'ขอไม่เก็บมัดจำ', icon: 'check', disabled: actionLoading, onSelect: () => depositWaiverRef.current?.ask(), testId: 'deal-waiver-ask' },
    hasAction('GOODS_WITHOUT_ORDER') && { key: 'goodsWithoutOrder', label: 'สินค้าถึงแล้ว ไม่ต้องสั่งซื้อ', icon: 'check', disabled: actionLoading, onSelect: () => depositWaiverRef.current?.goods(), testId: 'deal-goods-without-order' },
    canHoldDeal && { key: 'hold', label: 'พักงาน', icon: 'bookmark', disabled: actionLoading, onSelect: handleOpenHold },
    canLostDeal && { key: 'lose', label: 'ปิดงาน (เสียงาน)', icon: 'circleX', tone: 'danger', disabled: actionLoading, onSelect: handleOpenMarkLost },
    canReopenDeal && { key: 'reopen', label: 'เปิดงานอีกครั้ง', icon: 'refresh', disabled: actionLoading, onSelect: () => dealStagePanelRef.current?.reopen() },
    can.cancel && { key: 'cancel', label: 'ยกเลิกงาน', icon: 'trash', tone: 'danger', disabled: actionLoading, onSelect: () => setConfirm({ kind: 'cancelTicket' }) },
  ].filter(Boolean);

  async function handleUploadAttachment(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    // INVOICE is never produced here — not inferred from the filename, and no longer settable via an explicit type
    // either. It gates the close and must come from CommissionService.createFromDeal, which writes it alongside
    // the commission (see the "ไฟล์แนบ" panel comment below).
    const attachType = file.name.toLowerCase().includes('po') ? 'PO' : 'OTHER';
    try {
      await uploadAttachmentMutation.mutateAsync({ file, attachType });
    } catch { /* onError above already toasted */ } finally {
      e.target.value = '';
    }
  }

  function handleDeleteAttachment(id, name, size) {
    setConfirm({ kind: 'deleteAttachment', id, name, size });
  }

  async function confirmDeleteAttachment(id) {
    try {
      await deleteAttachmentMutation.mutateAsync(id);
    } catch { /* onError above already toasted */ } finally {
      setConfirm(null);
    }
  }

  // Final Payment is confirmed through a confirm-dialog + doAction (like cancelTicket below)
  // because it auto-records a full BALANCE receipt server-side (TicketService.confirmFinalPayment),
  // one of the most financially consequential actions. doAction swallows/toasts its own error, so
  // closing the dialog afterwards is unconditional.
  async function confirmFinalPaymentAction() {
    await doAction(() => api.tickets.confirmFinalPayment(ticketId), 'ชำระครบแล้ว');
    setConfirm(null);
  }

  async function handleDownloadQuotation(quotationId, number, format) {
    const key = `${quotationId}-${format}`;
    setDownloadingQuotationKey(key);
    try {
      const blob = format === 'pdf'
        ? await api.tickets.downloadQuotationPdf(ticketId, quotationId)
        : await api.tickets.downloadQuotationXlsx(ticketId, quotationId);
      downloadBlob(blob, number ?? 'quotation', format);
    } catch (err) {
      showToast('error', err.message || 'ดาวน์โหลดไม่สำเร็จ');
    } finally {
      setDownloadingQuotationKey((current) => (current === key ? null : current));
    }
  }

  async function handleComment() {
    if (!commentText.trim()) return;
    await doAction(() => api.tickets.comment(ticketId, { message: commentText.trim() }), 'เพิ่มความคิดเห็นแล้ว');
  }

  // openDeliveryModal/closeDeliveryModal/openStockModal live in DealFulfilmentPanel.

  // เอกสารของงาน (board RV1): the in-force deal quotation (else the legacy one) and the deposit notice, each under the
  // flag the page already uses for it. A row with no data is left out.
  const overviewDocumentRows = [];
  if (sections.dealQuotation || sections.quotation) {
    // A live quotation over a draft one, then the newest.
    const dq = (dealQuotationsQuery.data ?? []).filter((q) => !['SUPERSEDED', 'CANCELLED'].includes(q.docStatus))
      .sort((a, b) => (a.docStatus === 'DRAFT') - (b.docStatus === 'DRAFT') || b.id - a.id)[0];
    if (sections.dealQuotation && dq) {
      const st = dealQuotationStatusLabel(dq.docStatus);
      const when = dq.approvedAt;
      overviewDocumentRows.push({
        key: 'quotation', title: `ใบเสนอราคา ${dq.number}`, pill: st, to: `/quotations/${dq.id}`,
        sub: [dq.grandTotal != null ? formatMoney(dq.grandTotal) : null, when ? `${st.label} ${formatThaiDate(when)}` : st.label].filter(Boolean).join(' · '),
      });
    } else if (sections.quotation && latestQuotation) {
      const st = quotationStatusLabel(latestQuotation.docStatus);
      overviewDocumentRows.push({
        key: 'quotation', title: `ใบเสนอราคา ${latestQuotation.number}`, pill: st,
        busy: downloadingQuotationKey === `${latestQuotation.id}-pdf`,
        onOpen: () => handleDownloadQuotation(latestQuotation.id, latestQuotation.number, 'pdf'),
        sub: [latestQuotation.totalAmount != null ? formatMoney(latestQuotation.totalAmount) : null, st.label].filter(Boolean).join(' · '),
      });
    }
  }
  if (sections.depositNotice && depositNotice) {
    const issued = depositNotice.status === 'ISSUED';
    // รับเงินแล้ว: the deposit receipt (recorded only once the account has confirmed the money), earliest first.
    const depositReceipt = !sections.payment ? null : [...paymentReceipts].filter((r) => r.kind === 'DEPOSIT')
      .sort((a, b) => new Date(a.receivedAt ?? 0) - new Date(b.receivedAt ?? 0))[0];
    overviewDocumentRows.push({
      key: 'deposit', title: depositNotice.docNumber ? `ใบแจ้งมัดจำ ${depositNotice.docNumber}` : 'ใบแจ้งมัดจำ (ฉบับร่าง)',
      pill: depositReceipt ? { label: 'รับเงินแล้ว', tone: 'success' } : { label: issued ? 'ออกเอกสารแล้ว' : 'ร่าง', tone: issued ? 'success' : 'neutral' },
      to: `/tickets/${ticketId}/deposit`,
      sub: depositReceipt
        ? `${formatMoney(depositReceipt.amount)} · รับเงินแล้ว ${formatThaiDate(depositReceipt.receivedAt)}`
        : [sections.payment && depositNotice.totalPayable != null ? formatMoney(depositNotice.totalPayable) : null,
          issued && (depositNotice.issueDate ?? depositNotice.docDate) ? `ออกเมื่อ ${formatThaiDate(depositNotice.issueDate ?? depositNotice.docDate)}` : null].filter(Boolean).join(' · '),
    });
  }
  // ความเคลื่อนไหวล่าสุด: the audit trail, newest first.
  const recentEvents = [...(events ?? [])].sort((a, b) => new Date(b.createdAt ?? 0) - new Date(a.createdAt ?? 0) || b.id - a.id).slice(0, 4);

  const quotationsNode = (
    <>
      {/* ใบเสนอราคาของงานนี้: the register's quotation family (was the เอกสาร tab's first section). Its header
          carries NO quotation entry of its own (fix round 1, ruling 1; the 5560009a guard): only a second
          trigger for the page's primary while that primary is the route choice (เสนอราคา<party>) — same
          builder, same handler, present exactly when the primary is. */}
      <DealDocumentRegister
        part="quotations"
        showToast={showToast}
        quotationsAction={routeChoiceSecondTrigger}
        ticketId={ticketId}
        user={user}
        summary={summary}
        chain={documentChain}
        sections={sections}
        canViewPricingRequests={canViewPricingRequests}
        canViewDocumentsTab={canViewDocumentsTab}
        pricingRequests={pricingRequests}
        pricingRequestsLoading={canViewPricingRequests && pricingRequestsQuery.isLoading}
        legacyQuotations={sortedQuotations}
        attachments={attachments}
        attachLoading={attachLoading}
      />
      {/* The customer-facing tail of the PricingRequest chain (issue/outcome + confirm-order). Renders nothing
          until a request reaches APPROVED_FOR_QUOTATION (see DealQuotationPanel's doc comment). The primary
          button's CONFIRM_ORDER calls dealQuotationPanelRef directly. */}
      {sections.dealQuotation && canViewPricingRequests ? (
        <div id="deal-quotation-panel" tabIndex={-1} className="mobile:scroll-mt-[420px] outline-none">
          <DealQuotationPanel ref={dealQuotationPanelRef} ticketId={ticketId} pricingRequests={pricingRequests} quotationByRequest={quotationByRequest} user={user} showToast={showToast}
            depositMainButtonLabel={workStateAction?.key === 'create_deposit_notice' ? workStateAction.label : null}
            depositNoticeExists={depositNotice != null} />
        </div>
      ) : null}
      {/* Legacy ticket-native quotation rows (DealLegacyQuotations.jsx); null when there are none. */}
      {sections.quotation ? (
        quotationGroups.length > 0 ? (
          <PhoneFold title="ใบเสนอราคา (เอกสารเดิม)" testId="legacy-quotations-fold">
            <DealLegacyQuotations
              quotationGroups={quotationGroups}
              downloadingQuotationKey={downloadingQuotationKey}
              handleDownloadQuotation={handleDownloadQuotation}
            />
          </PhoneFold>
        ) : null
      ) : null}
    </>
  );

  return (
    // Bottom room on a phone exactly when the ขั้นต่อไป card's button bar is fixed to the bottom of the screen — that is
    // whenever the card has a button (fix round 1, M1); the ⋯ menu and the work-state line sit at the top now.
    <div className={`relative grid w-full grid-cols-1 gap-[18px] min-w-0 max-w-page ${cardAction ? 'mobile:pb-36' : ''}`}>
      {/* Hysteresis sentinels for the sticky-chrome condense IntersectionObserver (see the
          ticketChromeCondensed declaration). Absolutely positioned + 0-size so they add no
          layout/gap. The pair marks "the very top" and "scrolled past ~56px" independent of
          the chrome's own height, giving a dead-band so slow scrolling can't flip-flop the
          collapse — and no scroll-position feedback loop. */}
      <div ref={expandSentinelRef} data-testid="deal-chrome-expand-sentinel" aria-hidden="true" className="pointer-events-none absolute left-0 top-0 h-px w-px" />
      <div ref={condenseSentinelRef} data-testid="deal-chrome-condense-sentinel" aria-hidden="true" className="pointer-events-none absolute left-0 top-14 h-px w-px" />
      {/* The breadcrumb is the single up-nav: its first crumb (งานทั้งหมด, the deal list) still runs onBack. */}
      {isPhone ? null : <Breadcrumbs items={[{ label: 'งานทั้งหมด', onClick: onBack }, { label: summary.code || summary.customerName || summary.title }]} />}

      {/* The deal page header (DealHeader.jsx, drawing a-deal): identity, โทรแล้ว / นัดเข้าพบ / ⋯, the S stepper and
          the ขั้นต่อไป card with the ONE primary button; the tab bar closes the same card. Sticky and condensing as
          before (see the ticketChromeCondensed declaration). */}
      <div
        ref={ticketStickyChromeRef}
        data-testid="ticket-detail-sticky-chrome"
        data-sticky-chrome=""
        className="sticky top-[calc(var(--deal-scroll-pad-y)*-1)] z-10 bg-[var(--color-bg)] mobile:static mobile:bg-transparent"
      >
        <div className="overflow-hidden rounded-md border border-border bg-surface mobile:overflow-visible mobile:border-0 mobile:bg-transparent">
          <DealHeader
            summary={summary}
            stepIndex={repStepIndex(stageCatalog, summary.salesStage)}
            primaryAction={cardAction}
            overflowItems={overflowItems}
            headerAction={activeTab === 'files' && canViewDocumentsTab && !(showOrderSwitcher && allScope) && !TERMINAL.includes(st) && canManageDocuments ? (
              <Button type="button" variant="icon" className="size-11" aria-label="แนบไฟล์" disabled={uploadingFile}
                onClick={() => document.getElementById('ticket-attachment-file')?.click()}>
                <Icon name="plus" size={20} />
              </Button>
            ) : null}
            quickActions={isPhone ? null : (
              <DealQuickActions
                deal={quickActionDeal}
                canLogCall={canAddActivity}
                canPlanVisit={canAddActivity && isActiveLifecycle}
                // ตามครั้งถัดไป: the server's rule for a date — the activity's ownership gate (canAddActivity) AND an
                // ACTIVE deal (TicketService#addActivity, fix round 1 M1).
                canSetFollowUp={canAddActivity && isActiveLifecycle}
                showToast={showToast}
              />
            )}
            prePortal={deliveryRoundsQuery.data?.order?.prePortal === true}
            dealValue={sections.payment ? summary.amountPayable ?? null : null}
            winProbability={canViewDealTracking ? summary.effectiveWinProbability ?? null : null}
            awaitingBid={awaitingBid ? { projectName: summary.projectName, count: buyerParties(parties).length } : null}
            condensed={ticketChromeCondensed}
            primaryInBar={activeTab !== 'overview'}
            onMenuOpenChange={onHeaderMenuOpenChange}
            onRefresh={refreshTicket}
            stageLine={stepFromPath(jobPath, stageProgress)}
            orderCount={projectOrders.length}
            compact={isPhone && activeTab !== 'overview'}
          />
          {/* Tap targets: the shared Tabs strip is 40px tall; the deal page's tabs are 44px on every screen. */}
          <div className="border-t border-border bg-surface px-4 sm:px-5 [&_[role=tab]]:min-h-[44px]">
            {/* onSurface: this strip is on a white card, unlike the two page-background call
                sites (see Tabs.jsx). */}
            <Tabs
              onSurface
              items={tabItemsWithCounts}
              value={activeTab}
              onChange={setActiveTab}
              ariaLabel="รายละเอียดงาน"
              idPrefix="ticket-detail"
              tabClassName="mobile:flex-1 mobile:justify-center mobile:px-1 mobile:text-phone-md"
            />
          </div>
        </div>
      </div>

      <div className={`flex min-w-0 flex-col gap-4 ${isPhone && activeTab !== 'overview' ? '-mt-[18px]' : ''} min-[721px]:[&_*:not([role=dialog]_*)]:scroll-mt-[calc(var(--deal-header-h,18rem)_+_var(--space-4))]`}>

      {/* DealStagePanel: no longer the "สถานะดีล (Pipeline)" panel (the S stepper and ขั้นต่อไป card above replace
          it) but still mounted on every tab — it owns the stage / hold / dormant / lost / resume modals the header,
          the card and the ⋯ menu open through its ref — and shows the slim "ถัดไป: …" strip with the full
          route behind ดูขั้นตอนทั้งหมด. Generation buttons reuse the exact handlers/permissions of the action row. */}
      {/* Both cards stay mounted for the ⋯ menu's dialogs, and draw a request's state on ภาพรวม only. */}
      <DealSampleDialog deal={quickActionDeal} open={sampleOpen} onClose={() => setSampleOpen(false)} canSetFollowUp={canAddActivity && isActiveLifecycle} showToast={showToast} />
      <DealWaiverCard ref={depositWaiverRef} inline={activeTab === 'overview'} ticketId={ticketId} availableActions={availableActions} onUpdated={applyTicketUpdate} showToast={showToast} />
      {activeTab === 'overview' || activeTab === 'ship' ? <DealIrBeforeDepositCard ticketId={ticketId} availableActions={availableActions} paymentStatus={summary.paymentStatus} depositPolicy={summary.depositPolicy} onUpdated={applyTicketUpdate} showToast={showToast} /> : null}
      <DealStageCorrectionCard ref={stageCorrectionRef} inline={activeTab === 'overview'} ticketId={ticketId} salesStage={summary.salesStage} ownerId={summary.createdById} catalog={stageCatalog} availableActions={availableActions} onUpdated={applyTicketUpdate} showToast={showToast} />
      {activeTab !== 'overview' && summary.salesStage === 'CLOSED_PAID' && !summary.invoiceOnFile ? <AwaitingInvoiceNotice /> : null}
      {/* Off ภาพรวม it draws nothing, only its dialogs: `contents`, so it takes no gap. */}
      {/* Always `contents`: the panel draws nothing on ภาพรวม, and a box here added an empty flex row (a ~50px band under the tabs). */}
      <div className="contents">
      <DealStagePanel
        ref={dealStagePanelRef}
        summary={summary}
        availableActions={availableActions}
        stageDecisions={stageDecisions}
        catalog={stageCatalog}
        events={ticket.events}
        quoteParties={workStateAction?.key === 'quote_next_party' ? workStateAction.parties : null}
        ctaStage={ctaStage}
        collapsed={activeTab !== 'overview'}
        stepsToggle={false}
        // Its "ถัดไป" line is shown in the ขั้นต่อไป card (one "what's next" statement on the page).
        showNextLine={false}
        // primaryAction lives solely in the ขั้นต่อไป card ("one primary CTA"); not passed here too.
        advanceReady={readyToAdvance}
        hasRecentActivity={hasRecentActivity}
        advanceInHeader={advanceInHeader}
        actionLoading={actionLoading}
        onUpdateStage={(payload) => doAction(() => api.tickets.updateStage(ticketId, payload), 'อัปเดตสถานะงานแล้ว')}
        onMarkLost={(payload) => doAction(() => api.tickets.markLost(ticketId, payload), 'บันทึกเสียงานแล้ว')}
        onReopen={() => doAction(() => api.tickets.reopen(ticketId, {}), 'เปิดงานอีกครั้งแล้ว')}
        onHold={(payload) => doAction(() => api.tickets.hold(ticketId, payload), 'พักงานไว้แล้ว')}
        onDormant={(payload) => doAction(() => api.tickets.dormant(ticketId, payload), 'พักยาวแล้ว')}
        onResume={(payload) => doAction(() => api.tickets.resume(ticketId, payload), 'ดำเนินการต่อแล้ว')}
        onSetTenderRequirement={(payload) => doAction(() => api.tickets.setTenderRequirement(ticketId, payload), 'บันทึกสถานะประมูลแล้ว')}
        onSetEntryChannel={(payload) => doAction(() => api.tickets.setEntryChannel(ticketId, payload), 'บันทึกช่องทางรับงานแล้ว')}
        docActions={(can.downloadRemainingInvoice || (sections.quotation && latestQuotation)) ? (
          <>
            {/* Import/account: the view-only quotation download link isn't role-gated by `can.*`;
                sections.quotation hides it for the role that has no business in that document. The
                deposit-notice affordance lives in DealPaymentSection and the Import Request button
                in DealFulfilmentPanel. */}
            {sections.quotation && latestQuotation && (
              <Button type="button" variant="text" size="sm" className="min-h-0 gap-1.5 text-sm font-bold"
                disabled={downloadingQuotationKey === `${latestQuotation.id}-pdf`}
                onClick={() => handleDownloadQuotation(latestQuotation.id, latestQuotation.number, 'pdf')}>
                <Icon name="fileText" size={14} />
                {downloadingQuotationKey === `${latestQuotation.id}-pdf`
                  ? 'กำลังดาวน์โหลด…'
                  : `ใบเสนอราคา ${latestQuotation.number} (PDF)`}
              </Button>
            )}
            {can.downloadRemainingInvoice && (
              <Button type="button" variant="text" size="sm" className="min-h-0 gap-1.5 text-sm font-bold" onClick={() => setRemainingInvoiceDialogOpen(true)}>
                <Icon name="fileText" size={14} />
                {remainingInvoice === undefined || remainingInvoice?.status === 'ISSUED' ? 'ดาวน์โหลดใบแจ้งหนี้ส่วนที่เหลือ' : 'สร้างใบแจ้งหนี้ส่วนที่เหลือ'}
              </Button>
            )}
          </>
        ) : null}
      />
      </div>

      {/* The five tabs (ticketDetailTabs.js): ภาพรวม · ใบเสนอราคา · เงิน · ส่งของ · ไฟล์. Each body is a layout
          (DealTabBodies.jsx); every panel in it keeps the gate it had in the old six tabs, decided right here. Tabs.jsx
          keeps only the active one mounted. */}
      <div className="min-w-0 [&>[role=tabpanel]]:pt-0">
      <TabPanel id="overview" idPrefix="ticket-detail" active={activeTab === 'overview'}>
        <DealOverviewTab
          banner={(() => {
            // M05: a round sent to the warehouse and not yet reviewed (status SENT), as the drawing's amber banner.
            const waiting = isPhone ? (deliveryRoundsQuery.data?.rounds ?? []).find((r) => r.status === 'SENT') : null;
            if (!waiting) return null;
            const orderNo = projectOrders.find((o) => o.ticketId === Number(ticketId))?.orderNo ?? 1;
            return (
              <button
                type="button"
                data-testid="warehouse-wait-banner"
                onClick={() => setActiveTab('ship')}
                className="flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-md border border-warning-border bg-warning-bg-soft px-3.5 py-3 text-left text-phone-md text-text"
              >
                <Icon name="clock" size={18} className="flex-none" />
                <span className="min-w-0 flex-1"><b>รอคลังตรวจเอกสาร</b><br />{`ออเดอร์ ${orderNo} · คำขอส่งของ ครั้งที่ ${waiting.roundNo} · ส่งเรื่อง ${thaiDateTime(waiting.sentAt)}`}</span>
                <Icon name="chevronRight" size={18} className="flex-none text-text-muted" />
              </button>
            );
          })()}
          projectOrders={(
            <ProjectOrdersCard
              ordersQuery={ordersQuery}
              currentId={ticketId}
              canAddOn={canOpenAddOn(summary, user)}
              onAddOn={() => setAddOnOpen(true)}
            />
          )}
          documents={<DealDocumentsCard isPhone={isPhone} rows={overviewDocumentRows} />}
          recent={(
            <RecentActivityCard
              events={recentEvents}
              onShowAll={() => {
                flushSync(() => setTimelineOpen(true));
                scrollToSection('deal-timeline-panel');
              }}
            />
          )}
          contacts={canViewDealTracking ? (
            <DealContactsCard isPhone={isPhone} parties={parties} />
          ) : null}
          timeline={(
            // id: the primary button's LOG_ACTIVITY jump target (IN_PAGE_JUMP_TARGET).
            <div id="deal-timeline-panel" tabIndex={-1} className="mobile:scroll-mt-[420px] outline-none">
              {/* The ticket's audit trail (ticket.events) and the deal-tracking activity log as one stream. The
                  audit trail and the comment box (`can.comment`) are backed by requireViewAccess, which every viewer
                  passes; only the follow-up feed (`activities`) and its add-activity form stay gated on
                  requireDealOwnership (TicketIaAuthzMatrixIntegrationTest's activities_* cases). */}
              <PhoneFold title="ประวัติและบันทึก" open={timelineOpen} onToggle={setTimelineOpen} testId="timeline-fold"><DealHistoryPanel
                events={events}
                activities={activities}
                loading={activitiesQuery.isLoading}
                canViewActivityFeed={canViewDealTracking}
                canComment={can.comment}
                commentText={commentText}
                onCommentTextChange={setCommentText}
                onSubmitComment={handleComment}
                commentSubmitting={actionLoading}
                canAddActivity={canAddActivity}
                onAddActivity={(payload) => addActivityMutation.mutateAsync(payload)}
                addingActivity={addActivityMutation.isPending}
                plannedVisits={plannedVisits}
                visitsHref={canAccessPath('/visits', user) ? '/visits' : null}
                noDeposit={hasNoDeposit({
                  depositPolicy: summary.depositPolicy, payments: paymentsQuery.data,
                  depositTakenOutsidePortal: depositOutsidePortalOf(summary, deliveryRoundsQuery.data),
                })}
              /></PhoneFold>
            </div>
          )}
          info={(
            // id: the primary button's FOLLOW_UP jump target (the follow-up date lives here).
            <div id="deal-tracking-panel" tabIndex={-1} className="mobile:scroll-mt-[420px] outline-none">
              <DealInfoCard
                ref={dealInfoRef}
                showEditButton={false}
                summary={summary}
                events={events}
                activities={activities}
                designers={designerNames}
                owners={ownerNames}
                latestFollowUp={latestFollowUp}
                quotationExpiry={latestQuotation?.validityDate ?? null}
                assignedImport={assignedImport}
                trackingVisible={canViewDealTracking}
                canEdit={canViewDealTracking && (isOwner || role === 'sales_manager' || role === 'ceo')}
                onUpdateTracking={(payload) => updateTrackingMutation.mutateAsync(payload)}
                updating={updateTrackingMutation.isPending}
              />
            </div>
          )}
          parties={canViewDealTracking ? (
            // ผู้รับเหมาที่เสนอราคา: one row per bidding contractor (deal-party-model.md).
            <PhoneFold title="ผู้รับเหมาที่เสนอราคา" testId="parties-fold"><DealPartiesPanel
              ref={dealPartiesRef}
              showAddButton={false}
              hideTitle={isPhone}
              ticketId={ticketId}
              parties={parties}
              loading={partiesQuery.isLoading}
              canEdit={canEditParties && isActiveLifecycle}
              showToast={showToast}
            /></PhoneFold>
          ) : null}
          contact={isPhone ? (
            <DealQuickActions
              deal={quickActionDeal}
              canLogCall={canAddActivity}
              canPlanVisit={canAddActivity && isActiveLifecycle}
              canSetFollowUp={canAddActivity && isActiveLifecycle}
              showToast={showToast}
            />
          ) : null}
          status={(
            <NextStepCard
              isPhone={isPhone}
              title={cardTitle}
              hint={nextStep.hint}
              step={nextStep.kind === 'step' || nextStep.kind === 'done' ? { ...stageProgress, finished: nextStep.kind === 'done' } : null}
              actor={nextStep.kind === 'step' ? actorForGate(findStage(stageCatalog, summary.salesStage)?.gate) : null}
              facts={cardFacts}
              // At a money stage the line under the title is the document chain's next step (nextStep.fromChain), the
              // same sentence the quotation page's chain card prints; elsewhere it is the stage line.
              nextLine={!nextStep.fromChain && nextLine?.lineStage ? <NextStageLine line={nextLine} entryChannel={summary.entryChannel} /> : null}
              bannerText={bannerText}
              // Condensed, the sticky header bar carries the button, so the card does not repeat it.
              primaryAction={ticketChromeCondensed ? null : cardAction}
              onViewSteps={() => dealStagePanelRef.current?.toggleSteps()}
              path={jobPath}
              stageText={!isActiveLifecycle || lost}
            />
          )}
        />
      </TabPanel>

      <TabPanel id="quote" idPrefix="ticket-detail" active={activeTab === 'quote'}>
        <DealQuoteTab
          orderQuotations={showOrderSwitcher ? (
            <ProjectQuotationsByOrder orders={projectOrders} currentId={Number(ticketId)} currentContent={quotationsNode} />
          ) : null}
          addOn={canOpenAddOn(summary, user) ? (
            <div>
              <Button type="button" variant="secondary" className="w-full sm:w-auto" data-testid="add-on-order-open" onClick={() => setAddOnOpen(true)}>
                <Icon name="plus" size={16} />
                สั่งเพิ่ม (ออเดอร์ใหม่)
              </Button>
            </div>
          ) : null}
          quotations={showOrderSwitcher ? null : quotationsNode}
          latestItems={<DealLatestQuotationItems quotation={latestPricedQuotation(dealQuotationRows)} />}
          items={(
            <PhoneFold title={`รายการสินค้า (${items.length} รายการ)`} testId="items-fold"><DealItemsPanel
              hideTitle={isPhone}
              ticketId={ticketId}
              role={role}
              items={items}
              st={st}
              isOwner={isOwner}
              canEditItems={can.editItems}
              fromPricingChain={fromPricingChain}
              fxRatesByCurrency={fxRatesByCurrency}
              actionLoading={actionLoading}
              onAction={doAction}
              edit={itemsEdit}
            /></PhoneFold>
          )}
          pricingRequests={(
            // id: kept as an in-page anchor. The panel's render condition is `Boolean(sections.pricingRequest) &&
            // canViewPricingRequests` — the tab itself is unconditionally visible.
            <div id="pricing-request-panel" tabIndex={-1} className="mobile:scroll-mt-[420px] outline-none">
              {canViewPricingRequests && Boolean(sections.pricingRequest) ? (
                <PricingRequestPanel ref={pricingRequestPanelRef} ticketId={ticketId} deal={summary} ticketItems={items} user={user} showToast={showToast}
                  parties={canViewDealTracking && partiesQuery.isLoading ? null : parties}
                  wake={canResumeDeal ? { lost: false, run: () => doAction(() => api.tickets.resume(ticketId, {}), 'ดำเนินการต่อแล้ว') }
                    : canReopenDeal ? { lost: true, run: () => doAction(() => api.tickets.reopen(ticketId, {}), 'เปิดงานอีกครั้งแล้ว') } : null}
                  openOnMount={searchParams.get('newPriceRequest') === '1'}
                  onOpened={() => setSearchParams((prev) => {
                    const next = new URLSearchParams(prev);
                    next.delete('newPriceRequest');
                    return next;
                  }, { replace: true })} />
              ) : null}
            </div>
          )}
        />
      </TabPanel>

      <TabPanel id="money" idPrefix="ticket-detail" active={activeTab === 'money'}>
        <DealMoneyTab
          orderSwitcher={orderSwitcherFor('money', 'รวมโครงการ')}
          projectTotals={showOrderSwitcher && allScope ? <ProjectTotalsTiles totals={ordersQuery.data?.totals} /> : null}
          legend={sections.payment && ['sales', 'sales_manager', 'account', 'ceo'].includes(user?.role) ? <SlipWhoTable /> : null}
          payment={sections.payment ? (
            <>
            <CreditNotes key={ticketId} ticketId={ticketId} user={user} />
            <DealPaymentSection
              ticketId={ticketId}
              user={user}
              summary={summary}
              events={events}
              paymentReceipts={paymentReceipts}
              paymentsLoading={paymentsQuery.isLoading}
              pricingRequests={pricingRequests}
              availableActions={availableActions}
              canReadDepositNotices={sections.depositNotice}
              canManageRemainingInvoice={can.downloadRemainingInvoice}
              onManageRemainingInvoice={(id) => { setRemainingInvoiceOpenId(typeof id === 'number' ? id : null); setRemainingInvoiceDialogOpen(true); }}
              mainButtonCreatesNotice={stickyCreatesNotice}
              onCreateDepositNotice={() => createDepositNoticeMutation.mutate()}
              actionLoading={actionLoading || createDepositNoticeMutation.isPending}
              showToast={showToast}
            />
            </>
          ) : null}
          // เงินที่คาดว่าจะเข้า (spec 2026-11-15 §7.7): the deal's writers only — owner/keyer, sales_manager, ceo — the
          // same set ExpectedPaymentService lets write.
          expected={role === 'ceo' || role === 'sales_manager' || (isSalesOwner(summary, user)) || reader ? (
            <PhoneFold title="เงินที่คาดว่าจะเข้า" testId="expected-fold"
              open={searchParams.get('add') === ADD_EXPECTED_PARAM || undefined}>
            <ExpectedPaymentsPanel
              ticketId={ticketId}
              dealValue={summary.amountPayable ?? null}
              dealTitle={summary.title || summary.customerName || ''}
              canWrite={role === 'ceo' || role === 'sales_manager' || isSalesOwner(summary, user)}
              showToast={showToast}
              startAdding={searchParams.get('add') === ADD_EXPECTED_PARAM}
              onStartedAdding={clearAddParam}
            />
            </PhoneFold>
          ) : null}
          // A close-lifecycle action, so it belongs with เงิน (gate: `can.revokeCloseConfirm`, the server's
          // canRevokeCloseConfirmation, account/ceo-only).
          closeActions={can.revokeCloseConfirm ? (
            <Panel className="bg-surface-muted">
              <div className="flex flex-wrap gap-2.5 p-[12px_18px]">
                <Button type="button" variant="secondary" disabled={actionLoading}
                  onClick={() => doAction(() => api.tickets.revokeCloseConfirmation(ticketId, {}),
                    'ยกเลิกการยืนยันปิดงานแล้ว')}>
                  ยกเลิกการยืนยันปิดงาน
                </Button>
              </div>
            </Panel>
          ) : null}
        />
      </TabPanel>

      <TabPanel id="ship" idPrefix="ticket-detail" active={activeTab === 'ship'}>
        <DealShipTab
          orderSwitcher={orderSwitcherFor('ship')}
          fulfilment={(
            // Spec 0021: the ใบขอซื้อ (IR) block first, then the delivery requests (DeliveryRoundsPanel, passed as children),
            // then the delivery total line. id (DOM): the primary button's fulfilment jump target.
            <div id="deal-fulfilment-panel" tabIndex={-1} className="mobile:scroll-mt-[420px] outline-none">
              {sections.delivery ? (
                <DealFulfilmentPanel
                  ref={fulfilmentPanelRef}
                  ticketId={ticketId}
                  prePortal={deliveryRoundsQuery.data?.order?.prePortal === true}
                  user={user}
                  summary={summary}
                  items={items}
                  availableActions={availableActions}
                  procurementSource={procurementSource}
                  procurementSourceLoading={procurementSourceQuery.isLoading}
                  onChooseProcurementSource={() => setProcurementDialogOpen(true)}
                  showToast={showToast}
                >
                  {canViewDealTracking ? <DeliveryRoundsPanel
                    ticketId={ticketId}
                    user={user}
                    canAddProof={(isSales && isOwner) || role === 'ceo'} // DeliveryRequestService#requireWrite
                    multiOrder={showOrderSwitcher}
                    pinInvoiceToShell={issuerPinned}
                    canBillRound={isSalesOwner(summary, user)}
                    showRequestButton={!deliveryRequestAvailable}
                    hostRecordRoundId={deliveryRecordRound?.id ?? null}
                    hostHasPrimary={Boolean(shipPrimary)}
                    // D9: a warehouse-role reader keeps the round review buttons; what each round allows stays the server's (round.viewer).
                    warehouseUserId={role === 'warehouse' ? user.id : null}
                    showToast={showToast}
                    onCreateIr={() => fulfilmentPanelRef.current?.createIrDrafts()}
                  /> : null}
                </DealFulfilmentPanel>
              ) : null}
            </div>
          )}
        />
      </TabPanel>

      <TabPanel id="files" idPrefix="ticket-detail" active={activeTab === 'files'}>
        <DealFilesTab
          orderSwitcher={orderSwitcherFor('files', 'ทั้งโครงการ')}
          rounds={canViewRoundFiles ? (showOrderSwitcher && allScope
            ? projectOrders.map((o) => <RoundFilesSection key={o.ticketId} ticketId={o.ticketId} heading={`ออเดอร์ ${o.orderNo}`} withOwnFiles />)
            : <RoundFilesSection ticketId={ticketId} />) : null}
          register={showOrderSwitcher && allScope ? null : (
            // The old เอกสาร tab's document register minus the quotation family (now on ใบเสนอราคา): deposit
            // notice, remaining invoice, ใบขอซื้อ, attachments — each family behind its own gate inside.
            <DealDocumentRegister
              part="files"
              showToast={showToast}
              depositCtaShown={workStateAction?.key === 'create_deposit_notice'}
              ticketId={ticketId}
              user={user}
              summary={summary}
              chain={documentChain}
              sections={sections}
              canViewPricingRequests={canViewPricingRequests}
              canViewDocumentsTab={canViewDocumentsTab}
              pricingRequests={pricingRequests}
              pricingRequestsLoading={canViewPricingRequests && pricingRequestsQuery.isLoading}
              legacyQuotations={sortedQuotations}
              attachments={ownFiles}
              attachLoading={attachLoading}
            />
          )}
          attachments={canViewDocumentsTab && !(showOrderSwitcher && allScope) ? (
            // DealAttachmentsPanel (was in ประวัติ) behind its INNER condition `canViewDocumentsTab`
            // (createdById/assignedToId participant OR ROLE_PERMISSIONS.canViewTicketDocuments). `canUpload` /
            // `notTerminal` reproduce the original `!TERMINAL.includes(st) && ...` guards.
            <DealAttachmentsPanel
              flat
              attachments={ownFiles}
              attachLoading={attachLoading}
              canManageDocuments={canManageDocuments}
              uploadingFile={uploadingFile}
              onUploadAttachment={handleUploadAttachment}
              onDeleteAttachment={handleDeleteAttachment}
              canUpload={!TERMINAL.includes(st) && canManageDocuments}
              notTerminal={!TERMINAL.includes(st)}
              user={user}
            />
          ) : null}
        />
      </TabPanel>
      </div>
      </div>

      {/* ขอแก้ไข (Revise) is a modal: an inline section opened ~400px below
          its overflow-menu trigger and forced a tab switch plus scroll-into-view. handleOpenRevise
          is a plain flag flip (see its doc comment). */}
      {can.revise && showReviseForm && (
        <Modal
          title="ขอแก้ไข"
          onClose={() => { setShowReviseForm(false); setReviseReason(''); clearFieldError('revise.reason'); }}
          footer={(
            <>
              <Button type="button" variant="secondary" disabled={actionLoading}
                onClick={() => { setShowReviseForm(false); setReviseReason(''); clearFieldError('revise.reason'); }}>
                ยกเลิก
              </Button>
              {/* This button is already disabled={!reviseReason.trim()}, so the guard inside onClick
                  is defensive and unreachable through the UI; it is wired for consistency with the
                  other forms. */}
              <Button type="button" variant="primary" disabled={actionLoading || !reviseReason.trim()}
                onClick={() => {
                  if (!reviseReason.trim()) {
                    setFieldError('revise.reason', 'กรุณาระบุเหตุผล');
                    focusFirstInvalid('revise.reason');
                    return;
                  }
                  clearFieldError('revise.reason');
                  doAction(() => api.tickets.revision(ticketId, { scope: reviseScope, reason: reviseReason.trim() }), 'ส่งคำขอแก้ไขแล้ว');
                }}>
                ยืนยันขอแก้ไข
              </Button>
            </>
          )}
        >
          <div className="flex flex-col gap-2.5">
            <div className="text-sm font-semibold">ประเภทการแก้ไข</div>
            {[
              { value: 'QTY_OR_NOTE',  label: 'แก้จำนวน / หมายเหตุ / % มัดจำ', sub: 'ไม่ต้องอนุมัติใหม่ — ออกเอกสารรอบแก้ไขใหม่ได้เลย' },
              { value: 'PRICE_CHANGE', label: 'แก้ราคา / ส่วนลดต่อหน่วย',       sub: 'CEO ต้องอนุมัติใหม่' },
              { value: 'NEW_ITEM',     label: 'เพิ่มสินค้าใหม่',                sub: 'ฝ่ายนำเข้าตั้งราคา → CEO อนุมัติ' },
            ].map((opt) => (
              // eslint-disable-next-line jsx-a11y/label-has-associated-control -- label nests the radio control; its text is the dynamic opt.label
              <label key={opt.value} className="flex cursor-pointer items-start gap-2.5 text-sm">
                <input type="radio" name="reviseScope" value={opt.value}
                  checked={reviseScope === opt.value}
                  onChange={() => setReviseScope(opt.value)}
                  className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-info-dot" />
                <span>
                  <strong>{opt.label}</strong>
                  <span className="block text-xs text-text-muted">{opt.sub}</span>
                </span>
              </label>
            ))}
            <label className="text-sm font-semibold">
              เหตุผลการแก้ไข *
              <textarea rows={2}
                id="revise-reason"
                ref={(el) => { fieldRefs.current['revise.reason'] = el; }}
                value={reviseReason}
                onChange={(e) => { setReviseReason(e.target.value); clearFieldError('revise.reason'); }}
                placeholder="ระบุเหตุผล…" className="mt-1"
                aria-invalid={fieldErrors['revise.reason'] ? true : undefined}
                aria-describedby={fieldErrors['revise.reason'] ? fieldErrorId('revise-reason') : undefined}
              />
              {fieldErrors['revise.reason'] ? (
                <p id={fieldErrorId('revise-reason')} role="alert" className="mx-0 mb-0 mt-1 text-2xs font-bold text-danger">
                  {fieldErrors['revise.reason']}
                </p>
              ) : null}
            </label>
          </div>
        </Modal>
      )}

      {/* Delivery/stock-reservation modals moved into DealFulfilmentPanel (Phase 3 Slice S4). */}

      {remainingInvoiceDialogOpen ? (
        // mirrors RemainingInvoiceService's own write gate — sales role + this deal's own owner, see
        // DealDocumentRegister.jsx's identical predicate.
        <RemainingInvoiceDialog ticketId={ticketId} canWrite={isSalesOwner(summary, user)} user={user} showToast={showToast}
          openId={remainingInvoiceOpenId} onClose={() => { setRemainingInvoiceDialogOpen(false); setRemainingInvoiceOpenId(null); }} />
      ) : null}

      {procurementDialogOpen ? (
        <ProcurementSourceDialog
          open
          ticketId={ticketId}
          items={items}
          procurementSource={procurementSource}
          onClose={() => setProcurementDialogOpen(false)}
          onDecided={(decided, { anyImport }) => {
            setProcurementDialogOpen(false);
            applyTicketUpdate(decided);
            // Decided now: flip the cached read first so the CTA never offers จัดซื้อสินค้า again during the refetch.
            queryClient.setQueryData(queryKeys.procurementSource(ticketId), (old) => (old ? { ...old, decidedAt: new Date().toISOString(), editable: false, pending: false } : old));
            queryClient.invalidateQueries({ queryKey: queryKeys.procurementSource(ticketId) });
            // The choice may have confirmed the order first (spec 0024 AC-5), which creates the deal lines the IR reads.
            queryClient.invalidateQueries({ queryKey: queryKeys.storedImportRequests(ticketId) });
            // The IR itself is made from the main button that follows, never from here.
            if (anyImport) setActiveTab('ship');
          }}
        />
      ) : null}

      <ConfirmDialog
        open={confirm?.kind === 'deleteAttachment'}
        tone="danger"
        title="ลบไฟล์"
        message={isPhone ? (
          // M62: a question, the file as a row, and what cannot be undone.
          <div className="grid gap-4">
            <p className="m-0 text-xl font-bold text-text">ลบไฟล์นี้ออก?</p>
            <div className="flex items-center gap-3 rounded-md border border-border bg-surface px-4 py-3">
              <span className="grid size-10 flex-none place-items-center rounded-md bg-surface-subtle">
                <Icon name={/\.(png|jpe?g|gif|webp|heic)$/i.test(confirm?.name ?? '') ? 'image' : 'paperclip'} size={20} className="text-icon-muted" />
              </span>
              <span className="grid min-w-0">
                <b className="text-base [overflow-wrap:anywhere]">{confirm?.name}</b>
                {confirm?.size != null ? <small className="text-sm text-text-muted">{formatFileSize(confirm.size)}</small> : null}
              </span>
            </div>
            <p className="m-0 text-md text-text-muted">ไฟล์ที่ลบแล้วกู้คืนไม่ได้</p>
          </div>
        ) : `ลบไฟล์ "${confirm?.name}" ออก?`}
        confirmLabel={isPhone ? 'ลบไฟล์' : undefined}
        cancelLabel={isPhone ? 'เก็บไฟล์ไว้' : undefined}
        // A dismiss of its own (not the cancel handler) keeps the sheet's เก็บไฟล์ไว้ button next to its ยกเลิก header.
        onDismiss={() => setConfirm(null)}
        busy={deletingAttachment}
        onCancel={() => setConfirm(null)}
        onConfirm={() => confirmDeleteAttachment(confirm?.id)}
      />

      {/* A bare yes/no confirm can't capture WHY, and cancel is irreversible — so this is the mark-lost modal's
       * reason picker, not a ConfirmDialog. */}
      {confirm?.kind === 'cancelTicket' && (
        <CancelDealModal
          catalog={stageCatalog}
          submitting={actionLoading}
          onClose={() => setConfirm(null)}
          onSubmit={async (payload) => {
            await doAction(() => api.tickets.cancel(ticketId, payload), 'ยกเลิกงานแล้ว');
            setConfirm(null);
          }}
        />
      )}

      {confirm?.kind === 'undoCancel' && (
        <ReopenCancelledModal
          ticketId={ticketId}
          entryChannel={summary.entryChannel}
          submitting={actionLoading}
          onClose={() => setConfirm(null)}
          onSubmit={async (payload) => {
            await doAction(() => api.tickets.undoCancel(ticketId, payload), 'เปิดงานอีกครั้งแล้ว');
            setConfirm(null);
          }}
        />
      )}

      <ConfirmDialog
        open={confirm?.kind === 'finalPayment'}
        tone="danger"
        title="ยืนยันการรับชำระครบถ้วน"
        message={(() => {
          // Same summary.amountOutstanding the การชำระเงิน panel above renders as "คงเหลือ" (line ~1091) — reused as-is,
          // not recomputed, so this dialog can never disagree with the panel the user just looked at.
          const outstanding = Number(summary.amountOutstanding ?? 0);
          const hasOutstanding = outstanding > 0;
          return (
            <div className="flex flex-col gap-2">
              <p className="confirm-dialog-message text-text-secondary leading-normal m-0">
                {hasOutstanding
                  ? 'ระบบจะบันทึกรับชำระส่วนที่เหลือเต็มจำนวนเป็นรายการ BALANCE แล้วทำเครื่องหมายงานนี้ว่าชำระครบแล้ว'
                  : 'ยอดคงเหลือเป็นศูนย์อยู่แล้ว ระบบจะทำเครื่องหมายงานนี้ว่าชำระครบแล้วโดยไม่บันทึกรายการรับชำระใหม่'}
              </p>
              {hasOutstanding && (
                <div className="flex justify-between border-t border-border pt-2 text-md font-bold">
                  <span>ยอดที่จะบันทึกเป็นรับชำระ (คงเหลือ)</span>
                  <span className="font-mono">{formatMoney(outstanding)}</span>
                </div>
              )}
              <p className="m-0 text-xs text-icon-muted">
                สถานะการชำระเงินจะเปลี่ยนเป็น &quot;ชำระครบแล้ว&quot; และไม่สามารถย้อนกลับได้
              </p>
            </div>
          );
        })()}
        confirmLabel="ยืนยันชำระครบ"
        busy={actionLoading}
        onConfirm={confirmFinalPaymentAction}
        onCancel={() => setConfirm(null)}
      />

      {/* W4-10 (owner ruling 2026-10-30): the CEO's close cannot be undone, so it asks first. */}
      <ConfirmDialog
        open={confirm?.kind === 'verifyClose'}
        title="ยืนยันตรวจสอบและปิดงาน"
        message="เมื่อตรวจสอบและปิดงานแล้ว งานนี้จะปิดและย้อนกลับไม่ได้"
        confirmLabel="ตรวจสอบและปิดงาน"
        busy={actionLoading}
        // Close first: a second click on the open dialog would send twice.
        onConfirm={() => { setConfirm(null); doAction(() => api.tickets.verifyClose(ticketId), 'ตรวจสอบและปิดงานแล้ว'); }}
        onCancel={() => setConfirm(null)}
      />

      {/* Slice 2 §E — the sticky "ยืนยันคำสั่งซื้อ" of an APPROVED direct quotation. The copy is the quotation
       * editor's own (quotationMeta's CONFIRM_ORDER_FROM_QUOTATION_COPY), so the two doors to the same
       * act say the same thing. */}
      {addOnOpen ? <AddOnOrderSheet summary={summary} onClose={() => setAddOnOpen(false)} /> : null}
      {bidOutcomeOpen ? (
        <BidOutcomeModal
          ticketId={ticketId}
          summary={summary}
          projectName={summary.projectName}
          parties={parties}
          quotations={dealQuotationRows}
          openRequestCodes={livePricingRequestCodes}
          onClose={() => setBidOutcomeOpen(false)}
          showToast={showToast}
        />
      ) : null}

      <ConfirmOrderDialog
        open={confirm?.kind === 'confirmOrderDirect'}
        number={confirm?.number}
        depositPercent={confirmedRow?.depositPercent}
        undoable
        cancelledNumbers={confirm?.kind === 'confirmOrderDirect' ? openDirectRowsOtherThan(confirm.quotationId).map((q) => q.number) : undefined}
        openRequestCodes={livePricingRequestCodes}
        cancelLabel="ปิด"
        // Until the row is read the deposit wording (it may be 0%) is unknown: no confirm yet.
        busy={confirmOrderDirectMutation.isPending || (confirm?.kind === 'confirmOrderDirect' && !confirmedRow)}
        // Close first (as the pricing-request door does): a second click on the open dialog would send twice.
        onConfirm={() => { const { quotationId } = confirm; setConfirm(null); confirmOrderDirectMutation.mutate(quotationId); }}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}
