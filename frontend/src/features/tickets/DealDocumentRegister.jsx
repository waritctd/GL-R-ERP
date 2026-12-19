import { useId, useMemo, useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { EmptyState } from '../../components/common/EmptyState.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Panel } from '../../components/common/Layout.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { PhoneCard, PhoneFileIcon, PhonePill, PhoneRow, PhoneSection } from '../../components/common/phone.jsx';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { downloadBlob } from '../../utils/download.js';
import { warnIfBundleSkipped } from '../../utils/userMessages.js';
import { DocumentDownloadSheet } from './DocumentDownloadSheet.jsx';
import {
  depositNoticeStatusLabel, formatMoney, formatThaiDate, quotationRecipientLabel, quotationStatusLabel,
} from '../../utils/format.js';
import { canViewCustomerQuotation } from '../pricingRequests/pricingRequestMeta.js';
import { canViewDealQuotation, dealQuotationStatusLabel, depositTermsSummary } from '../quotations/quotationMeta.js';
import { depositNoticeFileName } from '../deposits/createDepositNoticeDraft.js';
import { isRemainingInvoiceReady } from './remainingInvoiceReadiness.js';
import { buttonVariants } from '../../components/common/Button.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { RemainingInvoiceDialog } from './RemainingInvoiceDialog.jsx';
import { attachTypeLabel } from './dealTrackingMeta.js';
import {
  dropLegacyDuplicatedByChain, groupChainQuotations, groupDepositNotices,
  groupDirectQuotations, groupLegacyQuotations, groupRemainingInvoices, sortGroupsNewestFirst,
} from './dealDocumentVersions.js';
import { isOversightReader, isSalesOwner } from './dealOwnership.js';
import { AiAwaitingChip, aiText } from './NoticeAi.jsx';

/** Same read gate as ImportRequestService#requireRead: import / CEO / sales_manager, or the OWNING sales rep. */
export function canReadStoredImportRequests(user, summary) {
  return ['import', 'ceo', 'sales_manager'].includes(user?.role)
    || isOversightReader(user)
    || (isSalesOwner(summary, user));
}

/**
 * Slice D ("the เอกสาร document register"): one read-only roll-up of every document a deal can
 * produce — customer quotations (the PricingRequest/CustomerQuotation chain, the legacy
 * ticket-native rows and the direct v2 quotations), the deposit notice, the remaining invoice, and
 * formal attachments (PO / signed quotation / tax invoice / other) — rendered together in the
 * เอกสาร tab. Every document is shown with ALL its versions: the current (newest) version first,
 * older versions always visible beneath it (see dealDocumentVersions.js for grouping).
 *
 * Deliberately a ROLL-UP, not a replacement: DealQuotationPanel/DealLegacyQuotations (also in this
 * same tab), DealPaymentSection (การเงิน), the docActions remaining-invoice button (DealStagePanel),
 * and DealAttachmentsPanel (ประวัติ) all keep their existing create/issue/upload/delete affordances
 * exactly where they are — this component only ever reads and downloads. Do not add a mutation
 * here; if a document needs an action, it belongs on the panel that already owns that document's
 * lifecycle.
 *
 * THE AUTHORIZATION SHAPE (the reason this file exists, not just a UI convenience): a single
 * "can this role see the เอกสาร tab" gate cannot express who may see WHICH row, because the three
 * document families are governed by three different real backend gates that do not coincide:
 *
 *   - quotation rows (customer-quotation chain + legacy embedded ticket.quotations): the existing
 *     pricing-and-quotation role gate this tab already used pre-Slice-D — `canViewQuotations`
 *     below, unchanged from the tab's old `Boolean(sections.dealQuotation || sections.quotation) &&
 *     PRICING_AND_QUOTATION_ROLES.has(role)` predicate (ticketDetailTabs.js used to enforce this at
 *     the TAB level; Slice D moves it in here, per row family, verbatim). Mirrors
 *     CustomerQuotationService.VIEW_ROLES (quotation_salesManagerCeoImportCanAllList /
 *     quotation_accountCannotListCustomerQuotations) for the new chain, and
 *     TicketService#projectForRole's unconditional (role-only, NOT participant-scoped) stripping
 *     of import's embedded `ticket.quotations` for the legacy rows.
 *
 *     KNOWN GAP, preserved (see ticketDetailTabs.js's own header comment, unchanged by this
 *     slice): `sections.quotation`/`sections.dealQuotation` are `false` for `import` regardless of
 *     participation, even though `CustomerQuotationService.VIEW_ROLES` genuinely includes `import`
 *     — so an import rep who has picked this deal up (is its assignee) sees ZERO quotation rows
 *     here even though the raw service call would not 403 them. That is a deliberate, pre-existing
 *     frontend choice (salesViewScope.js is out of bounds for this branch), not something this
 *     slice fixes or should quietly "correct" by widening the gate — doing so would hand an
 *     assignee-only import rep the approved customer price. The embedded-legacy-quotations half of
 *     this IS backend-enforced unconditionally (`projectForRole`), independent of participation.
 *
 *   - the deposit notice AND the remaining invoice: BOTH are backed by the exact same
 *     `DepositNoticeService#requireTicketViewer` gate (`listByTicket`/`getRemainingInvoiceXlsx`
 *     both call it first, before any status check) — sales scoped to the deal it owns, ceo/
 *     account/sales_manager unconditionally, and `import` refused OUTRIGHT, even as this deal's
 *     assignee. This is `sections.depositNotice` exactly (salesViewScope.js already encodes the
 *     same role set) — reused here rather than re-derived, since re-deriving it would risk drifting
 *     from the money tab's own gate for the exact same data.
 *
 *     THIS DELIBERATELY DIVERGES FROM THE OTHER ROW FAMILY'S SHAPE: unlike attachments below,
 *     import is refused here even when it IS a participant (assignedToId). Grouping the remaining
 *     invoice with attachments under one "participant OR canViewTicketDocuments" predicate — the
 *     shape this branch's brief originally sketched — would have been WRONG: it would let an
 *     import assignee download the remaining-invoice xlsx, which the real endpoint 403s
 *     unconditionally. See this branch's PR body for the full note; this is reported, not silently
 *     patched over.
 *
 *   - attachments (PO / signed quotation / tax invoice / other): `canViewDocumentsTab`, passed down
 *     unchanged from TicketDetailPage — participant (createdById/assignedToId) OR
 *     ROLE_PERMISSIONS.canViewTicketDocuments (ceo/account/sales_manager), mirroring
 *     TicketAccessPolicy.canViewDocuments exactly. This is the ONE row family where a participant
 *     import rep (this deal's assignee) genuinely gains access under this slice — reusing the
 *     `attachments` the parent already fetched (query already gated at its own `enabled`, so it
 *     never fires for a viewer who would 403) rather than re-fetching here.
 *
 * A role/section combination admitted to NONE of the three families renders one honest
 * "ไม่มีเอกสารให้แสดงในมุมมองนี้" empty state instead of three silently-omitted sections — the
 * brief's own warning: a swallowed 403 rendering an empty register reads as "no documents exist",
 * which is worse than an honest "not available in this view".
 */
export function DealDocumentRegister({
  showToast,
  // W3-10: the page header's สร้างใบแจ้งยอดเงินรับมัดจำ button is up (the page's own signal).
  depositCtaShown = false,
  ticketId,
  user,
  summary,
  chain = null,
  sections,
  canViewPricingRequests,
  canViewDocumentsTab,
  pricingRequests = [],
  pricingRequestsLoading = false,
  legacyQuotations = [],
  attachments = [],
  attachLoading = false,
  // Deal page redesign (2026-11-16): the register is split across two tabs. 'quotations' renders only the quotation
  // family, as the ใบเสนอราคา tab's "ใบเสนอราคาของงานนี้" card (with `quotationsAction` in its header); 'files'
  // renders every other family on the ไฟล์ tab; 'all' (the default) is the whole register. Each family keeps its own
  // gate below — `part` only ever narrows what one instance shows (and fetches).
  part = 'all',
  quotationsAction = null,
}) {
  const [busyKey, setBusyKey] = useState(null);
  const [remainingInvoiceDialogOpen, setRemainingInvoiceDialogOpen] = useState(false);
  const quotationsOnly = part === 'quotations';
  // M19: on a phone the ไฟล์ tab is flat rows, the current quotation included; a row opens that document's sheet.
  const phone = useIsMobile();
  const flatFiles = part === 'files' && phone;
  const [openRow, setOpenRow] = useState(null);
  const [now] = useState(() => Date.now());

  // Unchanged from the pre-Slice-D `documents` tab gate (ticketDetailTabs.js) — see this file's own header
  // comment for why it stays a two-part role+section check rather than collapsing to just
  // `canViewPricingRequests`.
  const canViewQuotations = (part !== 'files' || flatFiles) && canViewPricingRequests && Boolean(sections?.dealQuotation || sections?.quotation);
  // Mirrors DepositNoticeService#requireTicketViewer via salesViewScope's own `depositNotice` section id (see
  // header comment) — governs BOTH the deposit notice and the remaining invoice.
  const canViewDepositAndInvoice = !quotationsOnly && Boolean(sections?.depositNotice);
  // The attachments family's gate is the page's own canViewDocumentsTab, unchanged.
  // On the ไฟล์ tab the attachments panel (ไฟล์อื่นของงาน) owns these rows, so the files part does not list them twice.
  const showAttachments = part === 'all' && canViewDocumentsTab;
  // the remaining invoice's own WRITE gate — mirrors RemainingInvoiceService#requireDepositNoticeIssueGate /
  // mockApi's requireRemainingInvoiceWriteGate exactly (sales role + this deal's own owner, no CEO carve-out).
  const canWriteRemainingInvoice = isSalesOwner(summary, user);

  const eligiblePricingRequests = useMemo(
    () => (canViewQuotations ? pricingRequests.filter((pr) => canViewCustomerQuotation(user, pr)) : []),
    [canViewQuotations, pricingRequests, user],
  );

  // One listCustomerQuotations call per eligible pricing request — there is no ticket-level "all customer
  // quotations for this deal" endpoint, so a complete register necessarily fans out across every request this
  // viewer may read, not just the single "currently relevant" one that panel narrows to.
  const customerQuotationQueries = useQueries({
    queries: eligiblePricingRequests.map((pr) => ({
      queryKey: queryKeys.customerQuotations(pr.id),
      queryFn: () => api.pricingRequests.listCustomerQuotations(pr.id).then((r) => r.items ?? []),
      enabled: canViewQuotations,
    })),
  });
  const customerQuotationsLoading = canViewQuotations && customerQuotationQueries.some((q) => q.isLoading);
  const customerQuotationRows = useMemo(() => customerQuotationQueries.flatMap((q, idx) => (
    (q.data ?? []).map((doc) => ({ ...doc, pricingRequestId: eligiblePricingRequests[idx]?.id }))
  )), [customerQuotationQueries, eligiblePricingRequests]);

  // Direct (v2) quotations, listed here with their versions.
  const directQuotationsQuery = useQuery({
    // The full response: `orderConfirmedQuotationId` names the version the order was confirmed from, which leads
    // its group (see dealDocumentVersions.js#inForceFirst).
    queryKey: queryKeys.dealQuotationsByTicketWithConfirmed(Number(ticketId)),
    queryFn: () => api.dealQuotations.listForTicket(Number(ticketId))
      .then((r) => ({ items: r.items ?? [], orderConfirmedQuotationId: r.orderConfirmedQuotationId ?? null })),
    enabled: Boolean(ticketId) && canViewQuotations && canViewDealQuotation(user),
  });

  const depositNoticesQuery = useQuery({
    queryKey: queryKeys.depositNotices(ticketId),
    queryFn: () => api.depositNotices.listByTicket(ticketId).then((r) => r.depositNotices ?? []),
    // Never fire this for a viewer DepositNoticeService#requireTicketViewer would 403 — same reasoning as
    // TicketDetailPage's own `attachmentsQuery`/`activitiesQuery` `enabled` gates.
    enabled: Boolean(ticketId) && canViewDepositAndInvoice,
  });
  const depositGroups = useMemo(() => groupDepositNotices(depositNoticesQuery.data ?? []), [depositNoticesQuery.data]);

  // Stored remaining-invoice versions. Same key form as RemainingInvoiceDialog (raw `ticketId`) so both share
  // one cache entry; same gate as the deposit notice (requireTicketViewer).
  const remainingInvoicesQuery = useQuery({
    queryKey: queryKeys.storedRemainingInvoices(ticketId),
    queryFn: () => api.storedRemainingInvoices.listForTicket(ticketId).then((r) => r.remainingInvoices ?? []),
    enabled: Boolean(ticketId) && canViewDepositAndInvoice,
  });
  const remainingGroups = useMemo(() => groupRemainingInvoices(remainingInvoicesQuery.data ?? []), [remainingInvoicesQuery.data]);

  // CR-1 (R6/R9): the stored ใบขอซื้อ rows — one IR per factory — in a 5th section. Same read gate as
  // ImportRequestService#requireRead (and DealFulfilmentPanel's canReadStoredIr): import / CEO / sales_manager,
  // or the OWNING sales rep. Same query key as that panel, so one fetch feeds both.
  const canViewImportRequests = !quotationsOnly && canReadStoredImportRequests(user, summary);
  const importRequestsQuery = useQuery({
    queryKey: queryKeys.storedImportRequests(ticketId),
    queryFn: () => api.storedImportRequests.listForTicket(ticketId).then((r) => r.importRequests ?? []),
    enabled: Boolean(ticketId) && canViewImportRequests,
  });
  const importRequestRows = useMemo(
    () => [...(importRequestsQuery.data ?? [])]
      .filter((r) => r.status !== 'SUPERSEDED')
      .sort((a, b) => (a.factoryName ?? '').localeCompare(b.factoryName ?? '', 'th') || (a.version ?? 0) - (b.version ?? 0)),
    [importRequestsQuery.data],
  );

  const chainGroups = useMemo(() => groupChainQuotations(customerQuotationRows), [customerQuotationRows]);
  // Legacy rows that also exist in the chain (same id) render once, as the chain row. Until the chain queries
  // have settled ONCE we cannot tell which those are, so hold the legacy rows back rather than flash duplicates.
  const [chainSettledOnce, setChainSettledOnce] = useState(false);
  if (!chainSettledOnce && !customerQuotationsLoading && !pricingRequestsLoading) setChainSettledOnce(true);
  const legacyRows = useMemo(
    () => (!chainSettledOnce ? [] : dropLegacyDuplicatedByChain(legacyQuotations, customerQuotationRows)),
    [chainSettledOnce, legacyQuotations, customerQuotationRows],
  );
  const legacyGroups = useMemo(() => groupLegacyQuotations(legacyRows), [legacyRows]);
  const orderConfirmedQuotationId = directQuotationsQuery.data?.orderConfirmedQuotationId ?? null;
  const directGroups = useMemo(
    () => groupDirectQuotations(directQuotationsQuery.data?.items ?? [], { orderConfirmedQuotationId }),
    [directQuotationsQuery.data, orderConfirmedQuotationId],
  );
  const quotationDocCount = chainGroups.length + legacyGroups.length + directGroups.length;

  const remainingInvoiceReady = isRemainingInvoiceReady(summary, chain);

  async function handleDownload(key, run) {
    setBusyKey(key);
    try {
      const blob = await run();
      return blob;
    } finally {
      setBusyKey(null);
    }
  }

  async function downloadLegacyQuotation(q, format) {
    const key = `legacy-${q.id}-${format}`;
    const blob = await handleDownload(key, () => (format === 'pdf'
      ? api.tickets.downloadQuotationPdf(ticketId, q.id)
      : api.tickets.downloadQuotationXlsx(ticketId, q.id)));
    downloadBlob(blob, q.number ?? `quotation-${q.id}`, format);
  }

  async function downloadCustomerQuotation(q, format) {
    const key = `chain-${q.id}-${format}`;
    const blob = await handleDownload(key, () => (format === 'pdf'
      ? api.pricingRequests.downloadCustomerQuotationPdf(q.id)
      : api.pricingRequests.downloadCustomerQuotationXlsx(q.id)));
    downloadBlob(blob, q.number ?? `quotation-${q.id}`, format);
  }

  // The PDFs of a deposit notice / remaining invoice open the download sheet (which files go in); Excel is notice-only.
  const [pdfSheet, setPdfSheet] = useState(null); // { kind: 'deposit' | 'remaining', row }

  async function downloadDepositNotice(doc, format) {
    if (format === 'pdf') {
      setPdfSheet({ kind: 'deposit', row: doc });
      return;
    }
    const key = `deposit-${doc.id}-${format}`;
    const blob = await handleDownload(key, () => (format === 'pdf'
      ? api.depositNotices.downloadPdf(doc.id)
      : api.depositNotices.downloadXlsx(doc.id)));
    downloadBlob(blob, depositNoticeFileName(doc, ticketId), format);
    warnIfBundleSkipped(blob, showToast);
  }

  async function downloadDirectQuotation(q, format) {
    const key = `direct-${q.id}-${format}`;
    const blob = await handleDownload(key, () => (format === 'pdf'
      ? api.dealQuotations.downloadPdf(q.id)
      : api.dealQuotations.downloadXlsx(q.id)));
    downloadBlob(blob, q.number ?? `quotation-${q.id}`, format);
  }

  function downloadRemainingInvoice(v) {
    setPdfSheet({ kind: 'remaining', row: v });
  }

  async function downloadFromSheet() {
    const { kind, row } = pdfSheet;
    const deposit = kind === 'deposit';
    const blob = await handleDownload(`${kind}-${row.id}-pdf`, () => (deposit
      ? api.depositNotices.downloadPdf(row.id)
      : api.storedRemainingInvoices.download(row.id)));
    downloadBlob(blob, deposit ? depositNoticeFileName(row, ticketId) : (row.docNumber || `draft-${row.id}`), 'pdf');
    warnIfBundleSkipped(blob, showToast);
  }

  async function downloadImportRequest(row) {
    const key = `ir-${row.id}-pdf`;
    const blob = await handleDownload(key, () => api.storedImportRequests.download(row.id, undefined));
    downloadBlob(blob, `IR-${row.docNumber ?? `draft-${row.id}`}-${row.factoryName}`, 'pdf');
  }

  function openRemainingInvoiceDialog() {
    setRemainingInvoiceDialogOpen(true);
  }

  const hasAnyVisibleSection = canViewQuotations || canViewDepositAndInvoice || showAttachments || canViewImportRequests;
  // The ไฟล์ tab's "เอกสารจากระบบ n ฉบับ" (design M19): the system documents this register lists.
  const systemDocCount = (canViewDepositAndInvoice ? depositGroups.length + remainingGroups.length : 0)
    + (canViewImportRequests ? importRequestRows.length : 0);
  const panelTitle = quotationsOnly ? 'ใบเสนอราคาของงานนี้' : part === 'files' ? `เอกสารจากระบบ ${systemDocCount} ฉบับ` : 'เอกสารของงาน';
  const panelTestId = quotationsOnly ? 'deal-quotations-card' : 'deal-document-register';

  if (!hasAnyVisibleSection) {
    if (part === 'files') return null;
    return (
      <Panel title={panelTitle} actions={quotationsOnly ? quotationsAction : null} data-testid={panelTestId}>
        <div className="p-4">
          <EmptyState icon="fileText" title="ไม่มีเอกสารให้แสดงในมุมมองนี้" description="สิทธิ์การเข้าถึงของบทบาทนี้ไม่ครอบคลุมเอกสารของงานนี้" />
        </div>
      </Panel>
    );
  }

  const pdfXlsx = (busyPrefix, run, v) => [
    { label: 'PDF', busy: busyKey === `${busyPrefix}-${v.id}-pdf`, onClick: () => run(v, 'pdf') },
    { label: 'Excel', busy: busyKey === `${busyPrefix}-${v.id}-xlsx`, onClick: () => run(v, 'xlsx') },
  ];

  const chainItem = (q) => ({
    id: q.id,
    testId: `document-version-chain-${q.id}`,
    title: q.number ?? `ร่างใบเสนอราคา #${q.id}`,
    status: quotationStatusLabel(q.docStatus),
    date: q.issuedAt ?? q.createdAt,
    amount: q.grandTotal,
    recipient: quotationRecipientLabel(q.recipientType ?? 'UNSPECIFIED').label,
    meta: `ครั้งที่ ${q.quotationRevisionNo ?? 1}`,
    // Download gate unchanged: only ISSUED / ACCEPTED chain rows.
    actions: q.docStatus === 'ISSUED' || q.docStatus === 'ACCEPTED'
      ? pdfXlsx('chain', downloadCustomerQuotation, q) : [],
  });
  const legacyItem = (q) => ({
    id: q.id,
    testId: `document-version-legacy-${q.id}`,
    title: q.number,
    status: quotationStatusLabel(q.docStatus),
    date: q.issuedAt,
    amount: q.totalAmount,
    recipient: quotationRecipientLabel(q.recipientType ?? 'UNSPECIFIED').label,
    meta: 'เอกสารเดิม',
    actions: pdfXlsx('legacy', downloadLegacyQuotation, q),
  });
  const directItem = (q) => ({
    id: q.id,
    testId: `document-version-direct-${q.id}`,
    title: q.number ?? `ร่างใบเสนอราคา #${q.id}`,
    status: dealQuotationStatusLabel(q.docStatus),
    date: q.approvedAt ?? q.createdAt,
    amount: q.grandTotal,
    // DealQuotationDto#recipientType (Round 8). An older backend omits it: undefined -> no chip (never a wrong
    // one) — the frontend deploys before the backend image.
    recipient: q.recipientType ? quotationRecipientLabel(q.recipientType).label : null,
    meta: `ครั้งที่ ${q.revisionNo ?? 1}`,
    // The version the order was confirmed from says so, and every row states its deposit terms in the PDF's own
    // wording, so "มัดจำเท่าไร" is answered without opening a file.
    flag: orderConfirmedQuotationId != null && Number(q.id) === Number(orderConfirmedQuotationId) ? 'ใช้ยืนยันคำสั่งซื้อ' : null,
    terms: depositTermsSummary(q),
    // Mirrors DealDirectQuotationPanel: PDF + Excel for every status.
    actions: pdfXlsx('direct', downloadDirectQuotation, q),
    // The number links to the quotation (the query that lists these is gated on canViewDealQuotation).
    to: `/quotations/${q.id}`,
  });
  // S9: the AI number and the amber chip ride the document's terms line.
  const aiLine = (d) => (aiText(d) || d.aiAwaitingMoney ? <>{aiText(d)} <AiAwaitingChip notice={d} /></> : null);
  const depositItem = (doc) => ({
    id: doc.id,
    terms: aiLine(doc),
    testId: `document-version-deposit-${doc.id}`,
    title: doc.docNumber ?? `ร่างใบแจ้งยอดมัดจำ #${doc.id}`,
    status: depositNoticeStatusLabel(doc.status),
    date: doc.issueDate ?? doc.createdAt,
    meta: doc.status === 'CANCELLED'
      ? `ยกเลิกโดย ${doc.cancelledByName || '-'} · เหตุผล: ${doc.cancelReason ?? '-'}`
      : `มัดจำ ${Math.round(Number(doc.depositPercent ?? 0.5) * 100)}%`,
    // GLA-117: a SUPERSEDED notice was once ISSUED and DepositNoticeService#getPdf/getXlsx re-render from that
    // persisted snapshot with no status guard — so it stays downloadable exactly like an ISSUED one. Only DRAFT
    // (never rendered, no doc number yet) has no download actions.
    actions: doc.status === 'ISSUED' || doc.status === 'SUPERSEDED' || doc.status === 'CANCELLED'
      ? pdfXlsx('deposit', downloadDepositNotice, doc) : [],
  });
  const remainingItem = (v) => ({
    id: v.id,
    terms: aiLine(v),
    testId: `document-version-remaining-${v.id}`,
    title: v.docNumber ? `${v.docNumber}${v.partial ? ' (บางส่วน)' : ''}` : v.partial ? 'ใบแจ้งหนี้บางส่วน (ยังไม่ออกเลข)' : 'ใบแจ้งหนี้ส่วนที่เหลือ (ยังไม่ออกเลข)',
    status: depositNoticeStatusLabel(v.status),
    date: v.issuedAt ?? v.createdAt,
    amount: v.grandTotal,
    // Same rule as RemainingInvoiceDialog's version history: any stored, non-DRAFT version.
    actions: v.status === 'DRAFT' ? [] : [
      { label: 'PDF', busy: busyKey === `remaining-${v.id}-pdf`, onClick: () => downloadRemainingInvoice(v) },
    ],
  });

  const importRequestItem = (r) => ({
    id: r.id,
    testId: `document-version-ir-${r.id}`,
    // a draft has no number yet: a dash here, the ฉบับร่าง chip says the rest (once)
    title: r.docNumber ?? '—',
    status: r.status === 'ISSUED' ? { label: 'ออกเลขแล้ว', tone: 'success' } : { label: 'ฉบับร่าง', tone: 'neutral' },
    date: r.issuedAt ?? r.createdAt,
    // One IR per factory: the factory is what tells two rows apart, so it leads the meta line.
    meta: r.factoryName,
    // Every stored row has a renderable PDF (a draft included — sales downloads it on create).
    actions: [{ label: 'PDF', busy: busyKey === `ir-${r.id}-pdf`, onClick: () => downloadImportRequest(r) }],
  });

  const renderGroups = (groups, toItem) => groups.map((g) => (
    <DocumentGroup key={g.key} items={g.versions.map(toItem)} />
  ));
  // One list across the three quotation families, ordered by each document's newest version.
  const quotationGroups = sortGroupsNewestFirst([
    ...chainGroups.map((g) => ({ ...g, toItem: chainItem })),
    ...legacyGroups.map((g) => ({ ...g, toItem: legacyItem })),
    ...directGroups.map((g) => ({ ...g, toItem: directItem })),
  ]);

  const dialogs = (
    <>
      {pdfSheet ? (
        <DocumentDownloadSheet kind={pdfSheet.kind} documentId={pdfSheet.row.id} ticketId={ticketId}
          reference={pdfSheet.row.reference} canSave={canWriteRemainingInvoice} onClose={() => setPdfSheet(null)} onDownload={downloadFromSheet} />
      ) : null}
      {remainingInvoiceDialogOpen ? (
        <RemainingInvoiceDialog ticketId={ticketId} canWrite={canWriteRemainingInvoice} user={user} showToast={showToast}
          onClose={() => setRemainingInvoiceDialogOpen(false)} />
      ) : null}
    </>
  );

  // The readiness row (create/download via the dialog). Its title says what the button DOES, so it does not repeat the
  // section heading.
  const remainingReadinessRow = (
    <DocumentRow
      icon="fileText"
      title="ออกใบแจ้งหนี้ส่วนที่เหลือ"
      meta={remainingInvoiceReady ? 'พร้อมดาวน์โหลด' : 'ยังไม่ถึงขั้นตอน (ต้องออกใบเสนอราคาและสินค้าพร้อมส่งมอบก่อน)'}
      status={{ label: remainingInvoiceReady ? 'พร้อมใช้งาน' : 'รอขั้นตอน', tone: remainingInvoiceReady ? 'success' : 'neutral' }}
      actions={remainingInvoiceReady ? [
        { label: 'Excel', busy: false, onClick: openRemainingInvoiceDialog },
      ] : []}
    />
  );

  if (flatFiles) {
    const line = (item, lead) => [lead, item.status?.label, item.date ? formatThaiDate(item.date) : null].filter(Boolean).join(' · ');
    const row = (key, title, head, sub, content) => ({
      key, title, sub, content,
      isNew: head?.date != null && now - new Date(head.date).getTime() < 24 * 60 * 60 * 1000,
    });
    const rows = [
      ...quotationGroups.map((g) => {
        const items = g.versions.map(g.toItem);
        return row(`quotation-${g.key}`, `ใบเสนอราคา ${items[0].title}`, items[0], line(items[0]), <DocumentGroup items={items} />);
      }),
      ...depositGroups.map((g) => {
        const items = g.versions.map(depositItem);
        return row(`deposit-${g.key}`, 'ใบแจ้งยอดเงินรับมัดจำ', items[0], line(items[0]), <DocumentGroup items={items} />);
      }),
      ...importRequestRows.map((r) => {
        const item = importRequestItem(r);
        return row(`ir-${r.id}`, `ใบขอซื้อ ${r.docNumber ?? '(ฉบับร่าง)'}`, item, [r.factoryName, item.status.label].filter(Boolean).join(' · '), <DocumentGroup items={[item]} />);
      }),
    ];
    if (canViewDepositAndInvoice && (remainingInvoiceReady || remainingGroups.length > 0)) {
      const head = remainingGroups[0] ? remainingItem(remainingGroups[0].versions[0]) : null;
      rows.push(row('remaining', 'ใบแจ้งหนี้ส่วนที่เหลือ', head, head ? line(head) : 'พร้อมดาวน์โหลด', (
        <>
          {remainingReadinessRow}
          {renderGroups(remainingGroups, remainingItem)}
        </>
      )));
    }
    if (!canViewDepositAndInvoice && !canViewImportRequests && rows.length === 0) return null;
    const loading = depositNoticesQuery.isLoading || remainingInvoicesQuery.isLoading || importRequestsQuery.isLoading;
    const opened = rows.find((r) => r.key === openRow);
    return (
      <div data-testid={panelTestId}>
        <PhoneSection title="เอกสารจากระบบ" meta={`${rows.length} ฉบับ`}>
          {importRequestsQuery.isError ? <p className="m-0 text-sm font-bold text-danger">โหลดใบขอซื้อไม่สำเร็จ — ลองรีเฟรชหน้านี้</p> : null}
          {directQuotationsQuery.isError || depositNoticesQuery.isError || remainingInvoicesQuery.isError
            ? <p role="alert" className="m-0 text-sm font-bold text-danger">โหลดเอกสารบางรายการไม่สำเร็จ — ลองรีเฟรชหน้านี้</p> : null}
          {rows.length > 0 ? (
            <PhoneCard>
              {rows.map((r) => (
                <PhoneRow key={r.key} data-testid={`file-row-${r.key}`} onClick={() => setOpenRow(r.key)} chevron={!r.isNew}
                  title={<span className="flex items-center gap-3"><PhoneFileIcon tone="doc" /><span className="flex min-w-0 flex-col"><span className="text-phone-md [overflow-wrap:anywhere]">{r.title}</span><small className="text-sm font-normal text-text-muted">{r.sub}</small></span></span>}
                  trailing={r.isNew ? <PhonePill tone="info">ใหม่</PhonePill> : null} />
              ))}
            </PhoneCard>
          ) : loading ? <Skeleton height={56} /> : <p className="m-0 px-1 text-sm text-text-muted">ยังไม่มีเอกสารจากระบบ</p>}
        </PhoneSection>
        {/* Closed while a download sheet / dialog is up, so two dialogs never stack. */}
        {opened && !pdfSheet && !remainingInvoiceDialogOpen ? (
          <Modal title={opened.title} closeLabel="ปิด" onClose={() => setOpenRow(null)}>
            <div className="flex flex-col gap-3 p-4">{opened.content}</div>
          </Modal>
        ) : null}
        {dialogs}
      </div>
    );
  }

  return (
    <Panel flush className="flex flex-col" title={panelTitle} actions={quotationsOnly ? quotationsAction : null} data-testid={panelTestId}>
      {canViewQuotations ? (
        <RegisterSection testId="register-quotations" title={quotationsOnly ? null : 'ใบเสนอราคา'} count={quotationDocCount} unit="เอกสาร">
          {customerQuotationsLoading && quotationDocCount === 0 ? (
            // Only block on the async chain fetch while there is NOTHING else to show yet — legacy rows arrive as a prop
            // and must never wait on an unrelated query.
            <Skeleton height={40} />
          ) : quotationDocCount === 0 ? (
            directQuotationsQuery.isLoading
              ? <Skeleton height={40} />
              : <p className="text-xs text-text-muted">ยังไม่มีใบเสนอราคาสำหรับงานนี้</p>
          ) : (
            <div className="flex flex-col gap-3">
              {quotationGroups.map((g) => <DocumentGroup key={g.key} items={g.versions.map(g.toItem)} />)}
            </div>
          )}
        </RegisterSection>
      ) : null}

      {canViewDepositAndInvoice ? (
        <RegisterSection testId="register-deposit" title="ใบแจ้งยอดมัดจำ"
          count={depositGroups.length} unit="เอกสาร">
          {depositNoticesQuery.isLoading ? (
            <Skeleton height={40} />
          ) : depositGroups[0]?.versions.length ? (
            renderGroups(depositGroups, depositItem)
          ) : (
            <p className="text-xs text-text-muted">
              ยังไม่มีใบแจ้งยอดมัดจำสำหรับงานนี้
              {depositCtaShown ? ' — กดปุ่ม “สร้างใบแจ้งยอดเงินรับมัดจำ” ด้านบนของหน้า' : ''}
            </p>
          )}
        </RegisterSection>
      ) : null}

      {canViewDepositAndInvoice ? (
        <RegisterSection testId="register-remaining-invoice" title="ใบแจ้งหนี้ส่วนที่เหลือ" count={remainingGroups.length} unit="เอกสาร">
          {/* The readiness row always leads the section; the stored versions follow. */}
          {remainingReadinessRow}
          {remainingGroups.length > 0 ? (
            renderGroups(remainingGroups, remainingItem)
          ) : remainingInvoicesQuery.isLoading ? (
            <Skeleton height={40} />
          ) : (
            <p className="text-xs text-text-muted">ยังไม่มีใบแจ้งหนี้ส่วนที่เหลือสำหรับงานนี้</p>
          )}
        </RegisterSection>
      ) : null}

      {canViewImportRequests ? (
        <RegisterSection testId="register-import-requests" title="ใบขอซื้อ (รายโรงงาน)" count={importRequestRows.length} unit="เอกสาร">
          {importRequestsQuery.isLoading ? (
            <Skeleton height={40} />
          ) : importRequestsQuery.isError ? (
            <p className="text-xs font-bold text-danger">โหลดใบขอซื้อไม่สำเร็จ — ลองรีเฟรชหน้านี้</p>
          ) : importRequestRows.length === 0 ? (
            <p className="text-xs text-text-muted">ยังไม่มีใบขอซื้อสำหรับงานนี้</p>
          ) : (
            <div className="flex flex-col gap-3">
              {importRequestRows.map((r) => <DocumentGroup key={`ir-${r.id}`} items={[importRequestItem(r)]} />)}
            </div>
          )}
        </RegisterSection>
      ) : null}

      {showAttachments ? (
        <RegisterSection testId="register-attachments" title="ไฟล์แนบ (PO / ใบเซ็น / ใบกำกับภาษี)">
          {attachLoading ? (
            <Skeleton height={40} />
          ) : attachments.length === 0 ? (
            <p className="text-xs text-text-muted">ยังไม่มีไฟล์แนบสำหรับงานนี้</p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {attachments.map((att) => (
                <DocumentRow
                  key={`attachment-${att.id}`}
                  icon="paperclip"
                  title={att.fileName}
                  meta={attachTypeLabel(att.attachType)}
                  status={null}
                  actions={[{
                    label: 'ดูไฟล์',
                    href: api.attachments.fileUrl(att.id),
                  }]}
                />
              ))}
            </div>
          )}
        </RegisterSection>
      ) : null}

      {dialogs}
    </Panel>
  );
}

// Sections are divided, not boxed: one Panel, a divider above every section but the first.
function RegisterSection({ testId, title, count, unit, children }) {
  return (
    <section className="flex flex-col gap-3 px-5 py-4 mobile:px-4 mobile:py-3.5 [&+&]:border-t [&+&]:border-border-subtle" data-testid={testId}>
      {title || count > 0 ? (
        <div className="flex items-baseline gap-2">
          {title ? <strong className="text-sm font-bold text-text">{title}</strong> : null}
          {count > 0 ? <span className="text-xs text-text-muted">{`${count} ${unit}`}</span> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

// One document: the head version as a normal row, the others indented beneath under "ฉบับอื่น N ฉบับ".
// The head is items[0] as the caller ordered it: newest for most families, the version in force for a direct
// quotation (dealDocumentVersions.js#inForceFirst). The others start open, so nothing is hidden by default;
// the toggle only lets a long history fold away.
function DocumentGroup({ items }) {
  const [current, ...older] = items;
  const [open, setOpen] = useState(true);
  const listId = useId();
  return (
    <div className="flex flex-col gap-1.5" data-testid="document-group">
      <DocumentRow icon="fileText" {...current} />
      {older.length > 0 ? (
        <div className="ml-1.5 flex flex-col gap-1 border-l border-border-subtle pl-6 mobile:pl-3">
          <button type="button" data-testid="document-older-toggle" aria-expanded={open} aria-controls={listId}
            onClick={() => setOpen((v) => !v)}
            className={cn('inline-flex cursor-pointer items-center gap-1 self-start border-0 bg-transparent p-0 py-1 text-xs font-bold text-link', TOUCH_TARGET)}>
            <span aria-hidden="true" className={cn('inline-flex transition-transform duration-150 ease-out motion-reduce:transition-none', !open && '-rotate-90')}>
              <Icon name="chevronDown" size={12} />
            </span>
            {`ฉบับอื่น ${older.length} ฉบับ`}
          </button>
          <div id={listId} hidden={!open} className="flex flex-col gap-1">
            {older.map((v) => <DocumentRow key={v.testId} muted {...v} />)}
          </div>
        </div>
      ) : null}
    </div>
  );
}

// Below desktop (<=1040px, the `nav-drawer` band) every button/link is a 44px touch target; the 8px gap
// between them is kept by `gap-2`. Desktop stays compact.
const TOUCH_TARGET = 'nav-drawer:min-h-11 nav-drawer:min-w-11';

function DocumentRow({ testId, icon, title, meta, status, date, amount, recipient, flag, terms, actions = [], muted = false, to }) {
  const hasAmount = amount !== undefined && amount !== null;
  const metaText = [date ? formatThaiDate(date) : null, meta].filter(Boolean).join(' · ');
  const phone = useIsMobile();
  if (phone) {
    // M06 / M19: a tappable row (number, date · meta, status pills, amount), its downloads under it as full-width buttons.
    const name = <b className={cn('text-phone-md [overflow-wrap:anywhere]', muted && 'font-semibold text-text-muted')}>{title}</b>;
    return (
      <div data-testid={testId} className="flex flex-col gap-2 py-2">
        <div className="flex min-h-12 items-center gap-3">
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            {to ? <Link to={to} className="text-text no-underline">{name}</Link> : name}
            {metaText ? <small className="text-sm text-text-muted">{metaText}</small> : null}
            {terms ? <small data-testid="document-terms" className="text-sm text-text-secondary">{terms}</small> : null}
            <span className="mt-1 flex flex-wrap gap-1.5">
              {status ? <StatusBadge tone={status.tone}>{status.label}</StatusBadge> : null}
              {flag ? <span data-testid="document-flag" className="rounded-pill bg-primary-bg px-2 text-sm font-bold text-primary">{flag}</span> : null}
              {recipient && !muted ? (
                <span data-testid="document-recipient" className="max-w-full truncate rounded-pill bg-surface-subtle px-2 text-sm font-bold text-text-secondary">
                  <span className="sr-only">สำหรับ: </span>{recipient}
                </span>
              ) : null}
            </span>
          </span>
          {hasAmount ? <span className="whitespace-nowrap text-right text-phone-md font-bold tabular-nums">{formatMoney(amount)}</span> : null}
          {to ? <Icon name="chevronRight" size={18} className="flex-none text-text-muted" aria-hidden="true" /> : null}
        </div>
        {actions.length > 0 ? (
          <div className="flex gap-2">
            {actions.map((action) => (action.href ? (
              <a key={action.label} href={action.href} target="_blank" rel="noreferrer"
                className={cn(buttonVariants({ variant: 'secondary' }), 'min-h-11 flex-1')}>{action.label}</a>
            ) : (
              <Button key={action.label} type="button" variant="secondary" className="min-h-11 flex-1" disabled={action.busy} onClick={action.onClick}>
                {action.busy ? 'กำลังดาวน์โหลด…' : action.label}
              </Button>
            )))}
          </div>
        ) : null}
      </div>
    );
  }
  return (
    // Line 1: number + status + recipient (wraps). Line 2: date/meta. Line 3 (mobile) / right side
    // of line 2 (desktop): amount on the left, actions on the right.
    // `to`: the number is a plain link to the document (the title only).
    <div data-testid={testId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1">
        {!muted && icon ? <Icon name={icon} size={13} style={{ color: 'var(--color-text-muted)', flexShrink: 0 }} /> : null}
        {to ? (
          <Link to={to} className={cn('min-w-0 truncate text-link mobile:whitespace-normal mobile:break-all', muted ? 'text-xs' : 'text-sm font-bold')}>{title}</Link>
        ) : (
          <span className={cn('min-w-0 truncate mobile:whitespace-normal mobile:break-all', muted ? 'text-xs text-text-muted' : 'text-sm font-bold text-text')}>{title}</span>
        )}
        {status ? <StatusBadge tone={status.tone}>{status.label}</StatusBadge> : null}
        {/* Which version the deal's order was confirmed from: shown wherever that row sits. */}
        {flag ? (
          <span data-testid="document-flag" className="rounded-pill bg-primary-bg px-2 text-xs font-bold text-primary">{flag}</span>
        ) : null}
        {/* Recipient of the whole document: shown on the current (top) row only. */}
        {recipient && !muted ? (
          <span data-testid="document-recipient" title={`สำหรับ: ${recipient}`}
            className="max-w-full truncate rounded-pill border border-border-subtle bg-surface-muted px-2 text-xs font-bold text-text-secondary">
            <span className="sr-only">สำหรับ: </span>{recipient}
          </span>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-1 basis-full flex-wrap items-center justify-between gap-x-3 gap-y-2">
        {metaText ? <span className="text-xs text-text-muted mobile:basis-full">{metaText}</span> : null}
        {terms ? (
          <span data-testid="document-terms"
            className={cn('basis-full text-xs', muted ? 'text-text-muted' : 'font-bold text-text-secondary')}>{terms}</span>
        ) : null}
        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-2 mobile:w-full mobile:basis-full mobile:justify-between">
          {hasAmount ? (
            <span className={cn('tabular-nums', muted ? 'text-xs text-text-muted' : 'text-sm text-text')}>{formatMoney(amount)}</span>
          ) : null}
          {actions.length > 0 ? (
            <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
              {actions.map((action) => (action.href ? (
                // Not a <Button>: this is a real navigation link (target="_blank" to a file URL) — Button renders a <button>,
                // which has no href.
                <a key={action.label} href={action.href} target="_blank" rel="noreferrer"
                  className={cn(buttonVariants({ variant: 'secondary' }), 'px-2.5 py-1 text-xs', TOUCH_TARGET)}>
                  {action.label}
                </a>
              ) : (
                <Button key={action.label} type="button" variant="secondary" className={TOUCH_TARGET}
                  style={{ fontSize: 12, padding: '4px 10px' }} disabled={action.busy} onClick={action.onClick}>
                  {action.busy ? 'กำลังดาวน์โหลด…' : action.label}
                </Button>
              )))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
