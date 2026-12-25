import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button, buttonVariants } from '../../components/common/Button.jsx';
import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { EmptyState } from '../../components/common/EmptyState.jsx';
import { SkeletonText } from '../../components/common/Skeleton.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { downloadBlob } from '../../utils/download.js';
import {
  formatMoney, formatThaiDate, overdueBadgeLabel, paymentStageLabel,
} from '../../utils/format.js';
import {
  dealQuotationsWithConfirmedQueryOptions, depositNoticeFileName, depositNoticesQueryOptions, pickDepositNotice,
  resolveNoticeQuotation,
} from '../deposits/createDepositNoticeDraft.js';
import { DepositIssueSummary } from '../deposits/DepositNoticePage.jsx';
import { canCreateDepositNoticeFromQuotation } from '../pricingRequests/pricingRequestMeta.js';
import { invalidateDealDocuments, useDocumentChain } from '../documentChain/documentChain.js';
import { depositBadge, depositHint, remainingBadge, remainingHint } from '../documentChain/documentChainText.js';
import { EVENT_KIND_LABEL, PAYMENT_TRACK_KINDS } from './DealHistoryPanel.jsx';
import { issuedPartialNotices, pickRemainingInvoice, unbilledRemainder } from './remainingInvoiceReadiness.js';
import { isSalesOwner } from './dealOwnership.js';
import { ReceiptSourceChip } from '../finance/ReceiptSourceChip.jsx';
import { deliveryRoundsQueryOptions } from './delivery/deliveryRoundsQuery.js';
import { SlipActions, unresolvedReturns, useSlips } from '../paymentSlips/PaymentSlips.jsx';
import { depositOutsidePortalOf, hasNoDeposit, paymentKindLabel } from '../finance/moneyMilestone.js';
import { ExpressDoneTick, NoticeAiLine } from './NoticeAi.jsx';

/** `Date.parse`-safe timestamp, or `null`: an unparseable row sorts last rather than floating to the top as `NaN` would. */
function toTimestamp(value) {
  if (!value) return null;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? null : t;
}

function MoneyEventRow({ event }) {
  return (
    <li className="flex items-start gap-2">
      <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-success" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <strong className="block text-sm text-text">{EVENT_KIND_LABEL[event.kind] ?? event.kind}</strong>
        {event.actorName ? <span className="text-xs text-icon-muted">{event.actorName}</span> : null}
        <small className="block text-2xs text-text-muted">{formatThaiDate(event.createdAt)}</small>
      </div>
    </li>
  );
}

/** The invoice line of a round, with both figures: ใบกำกับ ฿X · รับไว้ก่อนแล้ว ฿Y · บันทึกรับเพิ่ม ฿Z. */
function invoiceFigures(invoice) {
  if (invoice?.total == null) return '';
  const recorded = Number(invoice.recordedAmount ?? 0);
  // A confirm records nothing since 2026-12-05; only an older round has the two money figures.
  if (recorded <= 0) return `ใบกำกับ ${formatMoney(invoice.total)}`;
  const earlier = Number(invoice.total) - recorded;
  return [`ใบกำกับ ${formatMoney(invoice.total)}`, `รับไว้ก่อนแล้ว ${formatMoney(earlier)}`, `บันทึกรับเพิ่ม ${formatMoney(recorded)}`].join(' · ');
}

// The two document steps' STATES are the server's (GET /tickets/{id}/document-chain — the summary the quotation
// page's chain card reads too), their badges and hints documentChainText.js's. Before 2026-11-17 this file derived
// both itself; the derivation moved, unchanged, into DocumentChainRules (Java), so the two pages cannot disagree.
const DEPOSIT_STEP = { NOT_REQUIRED: 'skipped', NOT_YET: 'notyet', TO_CREATE: 'create', DRAFT: 'draft', ISSUED: 'issued', PAID: 'paid' };
const REMAINING_STEP = { WAITING: 'wait', TO_CREATE: 'create', DRAFT: 'draft', ISSUED: 'issued', PAID: 'paid', NOT_NEEDED: 'notneeded' };

const ERROR_BADGE = { label: 'โหลดไม่สำเร็จ', tone: 'danger' };

// A failed list read must never fall through to "none yet" (that would offer สร้าง over an existing document).
function ListError({ onRetry }) {
  return (
    <>
      <span role="alert" className="text-xs text-danger">โหลดเอกสารไม่สำเร็จ</span>
      <Button type="button" variant="secondary" onClick={onRetry}>ลองใหม่</Button>
    </>
  );
}

/**
 * The deal page's เงิน tab (drawing a-deal-money, 2026-11-16; before that the one-panel การเงิน tab of
 * the owner design 2026-10-31): three KPI tiles มูลค่างาน / รับแล้ว (with the paid bar) / คงค้าง, then
 * "รับแล้ว" — the receipts (each with its Express / บันทึกเอง source chip) and the money-track events —
 * beside "เอกสาร" — the payment-stage badge and three document steps (ใบแจ้งยอดเงินรับมัดจำ →
 * ใบแจ้งหนี้ส่วนที่เหลือ → รับชำระครบ). Same data and controls as the one panel had.
 *
 * The deposit step keeps the old มัดจำ card's gates: the owning sales rep creates / edits / issues;
 * every viewer who can read the notice can preview a draft and download an issued one. The remaining
 * invoice opens the existing RemainingInvoiceDialog through the page (`onManageRemainingInvoice`),
 * gated by `canManageRemainingInvoice` (= can.downloadRemainingInvoice). Account records payments on
 * /finance/deals/:id, so the last step is status only.
 *
 * `mainButtonCreatesNotice`: the page's main button already offers สร้างใบแจ้งยอดเงินรับมัดจำ, so the
 * step carries a hint instead of a second create button.
 */
export function DealPaymentSection({
  ticketId, user, summary, events = [], paymentReceipts = [], paymentsLoading = false,
  pricingRequests = [], availableActions = [],
  canReadDepositNotices = true, canManageRemainingInvoice = false, onManageRemainingInvoice,
  mainButtonCreatesNotice = false, onCreateDepositNotice,
  actionLoading = false, showToast,
}) {
  const queryClient = useQueryClient();
  const isPhone = useIsMobile();
  const isOwnerSales = isSalesOwner(summary, user);
  const ps = summary.paymentStatus;
  const hasAction = (action) => availableActions.some((item) => item.action === action);

  const [downloadingFormat, setDownloadingFormat] = useState(null);
  const [previewHtml, setPreviewHtml] = useState('');
  const [confirmIssue, setConfirmIssue] = useState(false);

  const depositQuery = useQuery({ ...depositNoticesQueryOptions(ticketId), enabled: !!ticketId && canReadDepositNotices });
  const remainingQuery = useQuery({
    queryKey: queryKeys.storedRemainingInvoices(ticketId),
    queryFn: () => api.storedRemainingInvoices.listForTicket(ticketId).then((r) => r.remainingInvoices ?? []),
    enabled: !!ticketId,
  });
  const doc = useMemo(() => pickDepositNotice(depositQuery.data), [depositQuery.data]);
  // Read as soon as a draft the viewer could issue is shown (and served from cache when the register already loaded
  // it), so it is ready before the confirm opens: the confirm names the quotation when the draft's subtotal is not
  // its quotation's. A failed read shows no line.
  const noticeQuotationsQuery = useQuery({
    ...dealQuotationsWithConfirmedQueryOptions(ticketId),
    enabled: !!ticketId && isOwnerSales && doc?.status === 'DRAFT',
  });
  const allRemaining = remainingQuery.data ?? [];
  // Several partial notices stand side by side (spec 0029): they are listed one by one under the whole-balance row.
  const partials = issuedPartialNotices(allRemaining);
  const partialDraft = allRemaining.find((r) => r.partial && r.status === 'DRAFT') ?? null;
  const invoice = pickRemainingInvoice(allRemaining.filter((r) => !r.partial));
  // ค้างเรียกเก็บ: the whole remainder (the options' total) less what the issued notices ask. Read only once a partial notice exists.
  const remainderQuery = useQuery({
    queryKey: queryKeys.remainingInvoiceOptions(ticketId, null),
    queryFn: () => api.tickets.remainingInvoiceOptions(ticketId, null).then((r) => r.options),
    enabled: !!ticketId && partials.length > 0 && canManageRemainingInvoice,
    retry: false,
  });
  const unbilled = remainderQuery.data && !remainderQuery.data.blockingReason
    ? unbilledRemainder(remainderQuery.data.totalPayable, allRemaining) : null;

  // The order's delivery rounds: a confirmed tax invoice is a receipt here, and a round still waiting for its invoice is
  // announced (its money comes from the invoice). A role that may not read rounds simply sees neither.
  const roundsQuery = useQuery({ ...deliveryRoundsQueryOptions(ticketId), retry: false });
  const rounds = roundsQuery.data?.rounds ?? [];
  const waitingRounds = rounds.filter((r) => ['SENT', 'FORWARDED'].includes(r.status)).sort((x, y) => x.roundNo - y.roundNo);
  // Mirrors PaymentSlipService's readers; any other role gets the rows without a slip status.
  const slipRoles = ['sales', 'sales_manager', 'account', 'ceo'].includes(user?.role);
  const slipsQuery = useSlips({ ticketId }, slipRoles);

  const chainQuery = useDocumentChain(ticketId, { enabled: !!ticketId && canReadDepositNotices });
  const chain = chainQuery.data ?? null;

  function invalidateAfterDepositChange() {
    // The chain's keys (both pages) plus this tab's payment rows.
    invalidateDealDocuments(queryClient, ticketId);
    queryClient.invalidateQueries({ queryKey: queryKeys.ticketPayments(ticketId) });
  }

  const issueMutation = useMutation({
    // The dialog shows the amounts as listed; the stamp makes the server refuse if the draft moved on since.
    mutationFn: () => api.depositNotices.issue(doc.id, { expectedUpdatedAt: doc.updatedAt ?? null }),
    onSuccess: (res) => {
      showToast?.('success', `ออกเอกสาร ${res.depositNotice.docNumber} แล้ว`);
      setPreviewHtml('');
      setConfirmIssue(false);
      invalidateAfterDepositChange();
    },
    onError: (err) => {
      setConfirmIssue(false);
      showToast?.('error', err.message || 'ออกเอกสารไม่สำเร็จ');
    },
  });
  const previewMutation = useMutation({
    mutationFn: () => api.depositNotices.preview(doc.id),
    onSuccess: (html) => setPreviewHtml(html),
    onError: (err) => showToast?.('error', err.message || 'Preview ไม่สำเร็จ'),
  });

  async function download(key, fetchBlob, name, format) {
    setDownloadingFormat(key);
    try {
      downloadBlob(await fetchBlob(), name, format);
    } catch (err) {
      showToast?.('error', err.message || 'ดาวน์โหลดไม่สำเร็จ');
    } finally {
      setDownloadingFormat(null);
    }
  }
  const downloadButton = (key, label, fetchBlob, name, format) => (
    <Button type="button" variant="secondary" disabled={downloadingFormat === key}
      onClick={() => download(key, fetchBlob, name, format)}>
      {downloadingFormat === key ? 'กำลังดาวน์โหลด…' : label}
    </Button>
  );

  // ── Step 1: ใบแจ้งยอดเงินรับมัดจำ ───────────────────────────────────────────────────────────────
  const acceptedPr = useMemo(
    () => pricingRequests.filter((pr) => pr.status === 'QUOTATION_ACCEPTED').sort((a, b) => b.id - a.id)[0] ?? null,
    [pricingRequests],
  );
  const canCreateNotice = acceptedPr != null && canCreateDepositNoticeFromQuotation(user, acceptedPr, depositQuery.data);
  // Legacy dual-track deal (no pricing-request chain): the notice page creates it, as the old card linked.
  const legacyCreate = !doc && !canCreateNotice && isOwnerSales && hasAction('ISSUE_DEPOSIT_NOTICE')
    && summary.status === 'quotation_issued' && ps != null;

  const dep = DEPOSIT_STEP[chain?.deposit?.state] ?? 'notyet';
  // A direct-quotation deal has neither an accepted pricing request nor (on the Java service) an
  // ISSUE_DEPOSIT_NOTICE action, so neither button above exists for it: when the page's main button does not create
  // the notice either (e.g. it is บันทึกผลประมูล for a deal still holding another bidder), the step offers the same
  // create — the page's own handler, the server's TO_CREATE state and its write flag (2026-11-17).
  // Spec 0024 R4: on a no-deposit or already-paid deal the notice is optional, so the same create is offered there
  // (the server still allows it on any confirmed order); `optionalCreate` only widens the buttons, never the hint.
  const optionalCreate = (dep === 'skipped' || dep === 'paid') && ps != null && summary.status === 'quotation_issued';
  const chainCreate = !doc && !canCreateNotice && !legacyCreate && (dep === 'create' || optionalCreate)
    && Boolean(chain?.viewer?.mayWriteDepositNotice) && !chain?.deposit?.blockedReason;
  const showCreate = dep === 'create' ? !mainButtonCreatesNotice : optionalCreate;
  const createVariant = dep === 'create' ? 'primary' : 'secondary';
  // A notice drafted or issued on a no-deposit / paid deal shows as such, by its own status.
  const noticeStep = doc && (dep === 'skipped' || dep === 'paid') ? (doc.status === 'DRAFT' ? 'draft' : 'issued') : dep;

  const chainLoading = chainQuery.isLoading;
  const chainError = chainQuery.isError;
  const depositLoading = depositQuery.isLoading || chainLoading;
  const depositError = depositQuery.isError || chainError;
  const depositReceipt = paymentReceipts
    .filter((r) => r.kind === 'DEPOSIT')
    .sort((a, b) => (toTimestamp(b.receivedAt) ?? -Infinity) - (toTimestamp(a.receivedAt) ?? -Infinity))[0];
  const docMeta = doc ? [
    doc.docNumber ?? 'ฉบับร่าง — ยังไม่ออกเลขที่เอกสาร',
    dep === 'paid' && depositReceipt ? `รับเงิน ${formatThaiDate(depositReceipt.receivedAt)}`
      : (doc.issueDate ?? doc.docDate) ? `ออกเมื่อ ${formatThaiDate(doc.issueDate ?? doc.docDate)}` : null,
  ].filter(Boolean).join(' · ') : null;
  const depositStepHint = chain ? depositHint(chain, { mainButtonCreatesNotice }) : null;

  // ── Step 2: ใบแจ้งหนี้ส่วนที่เหลือ ──────────────────────────────────────────────────────────────
  const rem = REMAINING_STEP[chain?.remaining?.state] ?? 'wait';
  const remainingLoading = remainingQuery.isLoading || chainLoading;
  const remainingError = remainingQuery.isError || chainError;
  const remainingStepHint = chain ? remainingHint(chain) : null;

  // ── Step 3: รับชำระครบ (the stat row says it) ───────────────────────────────────────────────────
  const outstanding = Number(summary.amountOutstanding ?? 0);

  // ── Balance + progress ────────────────────────────────────────────────────────────────────────
  const payable = Number(summary.amountPayable ?? 0);
  const paidAmount = Number(summary.amountPaid ?? 0);
  const percentPaid = payable > 0 ? Math.min(100, Math.max(0, Math.floor((paidAmount / payable) * 100))) : 0;

  const historyEvents = useMemo(
    () => events.filter((event) => PAYMENT_TRACK_KINDS.has(event.kind))
      .sort((a, b) => (toTimestamp(b.createdAt) ?? -Infinity) - (toTimestamp(a.createdAt) ?? -Infinity)),
    [events],
  );
  const stage = paymentStageLabel(summary.paymentStage);

  // ── U4 (spec 0015, board RV3): one card, a row per money step. A slip sits on the row it belongs to: a confirmed slip by its
  // receipt, a round's slip by the invoice note SlipFields prefills; whatever is left gets a row of its own.
  const slips = (slipsQuery.data ?? []).filter((x) => x.status !== 'WITHDRAWN');
  const newest = (match) => slips.filter(match).sort((x, y) => y.id - x.id)[0] ?? null;
  const slipForReceipt = (receipt) => (receipt ? newest((x) => x.receiptId === receipt.receiptId) : null);
  // A slip confirmed against the invoice records its receipt without setting the round's receiptId, so fall back to that slip's receipt.
  const receiptOfRound = (r) => {
    const id = r.invoice?.receiptId ?? newest((x) => x.status === 'CONFIRMED' && x.sourceInvoiceNumber === r.invoice?.number)?.receiptId;
    return paymentReceipts.find((p) => p.receiptId === id) ?? null;
  };
  const invoicedRounds = rounds.filter((r) => r.status === 'INVOICED' && r.invoice?.total != null).sort((x, y) => x.roundNo - y.roundNo);
  const roundNote = (r) => `จากใบกำกับภาษี ${r.invoice.number}`;
  const roundSlip = (r) => slipForReceipt(receiptOfRound(r)) ?? newest((x) => x.sourceInvoiceNumber === r.invoice.number)
    ?? newest((x) => x.note === roundNote(r));
  const usedReceiptIds = new Set([depositReceipt?.receiptId, ...invoicedRounds.map((r) => receiptOfRound(r)?.receiptId)].filter(Boolean));
  const noDeposit = hasNoDeposit({
    depositPolicy: summary.depositPolicy, payments: paymentReceipts,
    depositTakenOutsidePortal: depositOutsidePortalOf(summary, roundsQuery.data),
  });
  const otherReceipts = paymentReceipts.filter((r) => !usedReceiptIds.has(r.receiptId));
  const roundNotes = new Set(invoicedRounds.map(roundNote));
  const rowSlipIds = new Set([slipForReceipt(depositReceipt), ...invoicedRounds.map(roundSlip), ...otherReceipts.map(slipForReceipt)]
    .filter(Boolean).map((x) => x.id));
  const returnedOpen = new Set(unresolvedReturns(slips).map((x) => x.id));
  const straySlips = slips.filter((x) => !rowSlipIds.has(x.id) && !roundNotes.has(x.note) && (x.status !== 'RETURNED' || returnedOpen.has(x.id)));
  const linkable = paymentReceipts.map((r) => ({ id: r.receiptId, kind: r.kind, amount: r.amount, receivedAt: r.receivedAt }));
  const slipActions = (slip, extra = {}) => (
    <SlipActions slip={slip} user={user} ticketId={ticketId} amountDue={outstanding} receipts={linkable} {...extra} />
  );
  const noRows = !depositLoading && !roundsQuery.isLoading && !slipsQuery.isLoading && !doc && !invoice && !partials.length && !partialDraft && !rounds.length && !paymentReceipts.length && !slips.length;

  const stats = (
    <div data-testid="money-kpis" className="flex flex-wrap items-end gap-x-8 gap-y-3 px-4 py-3.5 mobile:flex-col mobile:items-stretch mobile:gap-2.5">
      <div className="flex flex-col mobile:flex-row mobile:items-baseline mobile:justify-between"><span className="text-xs text-text-muted mobile:text-phone-md">มูลค่ารวม VAT</span><b className="text-xl tabular-nums mobile:text-phone-md">{formatMoney(payable)}</b></div>
      <div className="flex flex-col mobile:flex-row mobile:items-baseline mobile:justify-between"><span className="text-xs text-text-muted mobile:text-phone-md">{isPhone ? 'รับแล้ว' : `รับแล้ว · ${percentPaid}%`}</span><b className="text-xl tabular-nums text-success-dark mobile:text-phone-md">{formatMoney(paidAmount)}</b></div>
      <div className="flex flex-col mobile:flex-row mobile:items-baseline mobile:justify-between"><span className="text-xs text-text-muted mobile:text-phone-md">ค้างรับ</span><b className="text-xl tabular-nums mobile:text-phone-md">{formatMoney(outstanding)}</b></div>
      <div
        role="progressbar" aria-label={`ชำระแล้ว ${percentPaid}%`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percentPaid}
        className="h-1.5 min-w-32 flex-1 overflow-hidden rounded-full bg-surface-subtle mobile:hidden"
      >
        <div className="h-full rounded-full bg-success" style={{ width: `${percentPaid}%` }} />
      </div>
    </div>
  );

  const rowsCard = (
    <section data-testid="money-card" aria-label="เงิน" className="flex min-w-0 flex-col overflow-hidden rounded-md border border-border bg-surface">
      {isPhone ? null : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
            <h2 className="m-0 text-md font-extrabold">เงิน</h2>
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge tone={stage.tone}>{stage.label}</StatusBadge>
              {summary.overdue && <StatusBadge tone={overdueBadgeLabel(true).tone}>{overdueBadgeLabel(true).label}</StatusBadge>}
            </div>
          </div>
          {stats}
        </>
      )}
      <MoneyRow
        testId="payment-step-deposit"
        title={doc ? `มัดจำ ${Math.round(Number(doc.depositPercent ?? 0.5) * 100)}% · ${formatMoney(doc.totalPayable)}` : 'ใบแจ้งยอดเงินรับมัดจำ'}
        badge={depositReceipt ? { label: 'ยืนยันรับเงินแล้ว', tone: 'success' }
          : depositLoading ? { label: 'กำลังโหลด…', tone: 'neutral' } : depositError ? ERROR_BADGE : depositBadge(chain)}
        muted={dep === 'skipped'}
        lines={depositLoading || depositError ? [] : [docMeta, depositReceipt ? `${depositReceipt.recordedByName || '-'} ยืนยัน ${formatThaiDate(depositReceipt.receivedAt)}${depositReceipt.note ? ` · ${depositReceipt.note}` : ''}` : null,
          slipForReceipt(depositReceipt)?.receiptCount > 1 && slipForReceipt(depositReceipt).status === 'CONFIRMED'
            ? `สลิปยืนยันแล้ว · ใช้กับ ${slipForReceipt(depositReceipt).receiptCount} รายการรับชำระ` : null,
          depositStepHint]}
        extra={(
          <>
            {doc && !depositLoading && !depositError ? <NoticeAiLine kind="deposit" notice={doc} ticketId={ticketId} user={user} showToast={showToast} /> : null}
            {depositReceipt ? <ExpressDoneTick receipt={depositReceipt} ticketId={ticketId} user={user} showToast={showToast} /> : null}
            {previewHtml ? (
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <span className="text-2xs font-bold text-text-muted">ตัวอย่างเอกสาร</span>
                  <Button type="button" variant="icon" onClick={() => setPreviewHtml('')} aria-label="ปิดตัวอย่าง">×</Button>
                </div>
                <iframe srcDoc={previewHtml} title="Deposit notice preview" className="h-64 w-full rounded border border-border-subtle" />
              </div>
            ) : null}
          </>
        )}
      >
        {depositLoading ? null : depositError ? <ListError onRetry={() => { depositQuery.refetch(); chainQuery.refetch(); }} /> : (
          <>
            {showCreate && !doc && (canCreateNotice || chainCreate) ? (
              <Button type="button" variant={createVariant} disabled={actionLoading} onClick={() => onCreateDepositNotice?.()}>
                สร้างใบแจ้งยอดเงินรับมัดจำ
              </Button>
            ) : null}
            {showCreate && legacyCreate ? (
              <Link to={`/tickets/${ticketId}/deposit`} className={buttonVariants({ variant: createVariant })}>
                สร้างใบแจ้งยอดเงินรับมัดจำ
              </Link>
            ) : null}
            {noticeStep === 'draft' ? (
              <>
                <Button type="button" variant="secondary" disabled={previewMutation.isPending}
                  onClick={() => previewMutation.mutate()}>
                  {previewMutation.isPending ? 'กำลังโหลดตัวอย่าง…' : 'ตัวอย่าง'}
                </Button>
                {isOwnerSales ? (
                  <>
                    <Link to={`/tickets/${ticketId}/deposit`} className={buttonVariants({ variant: 'secondary' })}>แก้ไขรายการ</Link>
                    <Button type="button" variant="primary" disabled={issueMutation.isPending}
                      onClick={() => setConfirmIssue(true)} data-testid="deal-deposit-issue-notice">
                      ออกเอกสาร
                    </Button>
                  </>
                ) : null}
              </>
            ) : null}
            {noticeStep === 'issued' && doc?.status === 'ISSUED' ? (
              <>
                {downloadButton('dep-pdf', 'PDF', () => api.depositNotices.downloadPdf(doc.id), depositNoticeFileName(doc, ticketId), 'pdf')}
                {downloadButton('dep-xlsx', 'Excel', () => api.depositNotices.downloadXlsx(doc.id), depositNoticeFileName(doc, ticketId), 'xlsx')}
              </>
            ) : null}
            {depositReceipt && slipRoles ? slipActions(slipForReceipt(depositReceipt)) : null}
          </>
        )}
      </MoneyRow>

      {invoicedRounds.map((r) => {
        const receipt = receiptOfRound(r);
        const slip = roundSlip(r);
        const recorded = receipt != null && Number(r.invoice.recordedAmount ?? 0) > 0;
        const state = recorded ? 'CONFIRMED' : (slip?.status ?? 'NONE');
        return (
          <MoneyRow
            key={`round-${r.id}`} testId="round-invoiced-no-receipt"
            title={`คำขอส่งของ ครั้งที่ ${r.roundNo} · ${formatMoney(r.invoice.total)}`}
            badge={ROW_BADGE[state]}
            lines={[
              [r.invoice.number, state === 'NONE' ? (r.invoice.slipSent ? 'ส่งสลิปให้ฝ่ายบัญชีแล้ว' : 'ยังไม่มีสลิป') : slipLine(slip, receipt, true)].filter(Boolean).join(' · '),
              recorded ? invoiceFigures(r.invoice) : null,
              state === 'RETURNED' ? { bad: `เหตุผล: ${slip.returnReason}` } : null,
            ]}
            extra={receipt ? <ExpressDoneTick receipt={receipt} ticketId={ticketId} user={user} showToast={showToast} /> : null}
          >
            {slipRoles ? slipActions(slip, { defaultNote: roundNote(r), invoiceNumber: r.invoice.number, amountDue: r.invoice.total }) : null}
          </MoneyRow>
        );
      })}

      {waitingRounds.map((r) => (
        <MoneyRow key={`wait-${r.id}`} testId="round-waiting-invoice" title={`คำขอส่งของ ครั้งที่ ${r.roundNo}`}
          badge={{ label: 'รอใบกำกับ', tone: 'warning' }} lines={['รอผู้ออกใบกำกับภาษี']} />
      ))}

      <MoneyRow
        testId="payment-step-remaining" title="ใบแจ้งหนี้ส่วนที่เหลือ"
        badge={remainingLoading ? { label: 'กำลังโหลด…', tone: 'neutral' } : remainingError ? ERROR_BADGE : remainingBadge(chain)}
        lines={remainingLoading || remainingError ? [] : [
          invoice ? [invoice.docNumber ?? 'ฉบับร่าง — ยังไม่ออกเลขที่เอกสาร', invoice.docDate ? `${invoice.status === 'ISSUED' ? 'ออกเมื่อ' : 'วันที่'} ${formatThaiDate(invoice.docDate)}` : null].filter(Boolean).join(' · ') : null,
          remainingStepHint,
        ]}
        extra={invoice && !remainingLoading && !remainingError
          ? <NoticeAiLine kind="remaining" notice={invoice} ticketId={ticketId} user={user} showToast={showToast} /> : null}
      >
        {remainingLoading ? null : remainingError ? <ListError onRetry={() => { remainingQuery.refetch(); chainQuery.refetch(); }} /> : (
          <>
            {rem === 'create' && canManageRemainingInvoice && chain?.remaining?.canCreate ? (
              <Button type="button" variant="primary" onClick={() => onManageRemainingInvoice?.()}>สร้างใบแจ้งหนี้ส่วนที่เหลือ</Button>
            ) : null}
            {invoice?.status === 'ISSUED' ? downloadButton(
              'rem-pdf', 'PDF', () => api.storedRemainingInvoices.download(invoice.id), invoice.docNumber, 'pdf',
            ) : null}
            {invoice && canManageRemainingInvoice ? (
              <Button type="button" variant="secondary" onClick={() => onManageRemainingInvoice?.()}>จัดการเอกสาร</Button>
            ) : null}
          </>
        )}
      </MoneyRow>

      {partials.map((n, i) => {
        const paid = Number(n.paidAmount ?? 0);
        const badge = n.outstanding != null && Number(n.outstanding) <= 0 ? { label: 'ชำระแล้ว', tone: 'success' }
          : paid > 0 ? { label: `ชำระแล้ว ${formatMoney(paid)}`, tone: 'warning' } : { label: 'ค้างชำระ', tone: 'neutral' };
        return (
          <MoneyRow key={`partial-${n.id}`} testId="partial-notice" title={`ใบแจ้งหนี้บางส่วน ครั้งที่ ${i + 1} · ${formatMoney(n.grandTotal)}`}
            badge={badge}
            lines={[
              [n.docNumber, `${n.items?.length ?? 0} รายการ`, n.docDate ? formatThaiDate(n.docDate) : null].filter(Boolean).join(' · '),
              n.outstanding != null && Number(n.outstanding) > 0 ? `ค้างชำระ ${formatMoney(n.outstanding)}` : null,
            ]}
            extra={<NoticeAiLine kind="remaining" notice={n} ticketId={ticketId} user={user} showToast={showToast} />}
          >
            {downloadButton(`rem-pdf-${n.id}`, 'PDF', () => api.storedRemainingInvoices.download(n.id), n.docNumber, 'pdf')}
            {canManageRemainingInvoice ? (
              <Button type="button" variant="secondary" onClick={() => onManageRemainingInvoice?.(n.id)}>เปิด / แก้ไข</Button>
            ) : null}
          </MoneyRow>
        );
      })}

      {canManageRemainingInvoice && (partials.length > 0 || partialDraft) ? (
        <MoneyRow testId="partial-unbilled" title={unbilled == null ? 'ใบแจ้งหนี้บางส่วน' : `ค้างเรียกเก็บ ${formatMoney(unbilled)}`}
          badge={partialDraft ? { label: 'มีร่างอยู่', tone: 'warning' } : unbilled === 0 ? { label: 'เรียกเก็บครบแล้ว', tone: 'success' } : { label: 'ยังไม่ออกใบแจ้งหนี้', tone: 'neutral' }}
          lines={[unbilled == null ? null : 'ส่วนที่ยังไม่มีใบแจ้งหนี้บางส่วนหรือใบแจ้งหนี้ตามรอบส่งของครอบคลุม']}>
          {partialDraft || unbilled == null || unbilled > 0 ? (
            <Button type="button" variant="primary" onClick={() => onManageRemainingInvoice?.(partialDraft?.id)}>
              {partialDraft ? 'เปิดร่างใบแจ้งหนี้บางส่วน' : 'ออกใบแจ้งหนี้บางส่วนถัดไป'}
            </Button>
          ) : null}
        </MoneyRow>
      ) : null}

      {otherReceipts.map((rc) => (
        <MoneyRow key={`receipt-${rc.receiptId}`} testId="money-receipt" title={`${paymentKindLabel(rc.kind, noDeposit) ?? rc.kind} · ${formatMoney(rc.amount)}`}
          badge={ROW_BADGE.CONFIRMED}
          lines={[`${rc.recordedByName || '-'}${rc.note ? ` · ${rc.note}` : ''} · ${formatThaiDate(rc.receivedAt)}`]}
          extra={(
            <>
              <ReceiptSourceChip source={rc.source} />
              {rc.splitFromReceiptId != null ? <StatusBadge tone="info">แบ่งจากมัดจำ</StatusBadge> : null}
              <ExpressDoneTick receipt={rc} ticketId={ticketId} user={user} showToast={showToast} />
            </>
          )}
        >
          {/* A goods receipt split from the deposit is covered by the deposit's slip: never ask for another. */}
          {slipRoles && (rc.splitFromReceiptId == null || slipForReceipt(rc)) ? slipActions(slipForReceipt(rc), { amountDue: rc.amount }) : null}
        </MoneyRow>
      ))}

      {straySlips.map((x) => (
        <MoneyRow key={`slip-${x.id}`} testId="payment-slip" title={`สลิป · ${formatMoney(x.amount)}`}
          badge={ROW_BADGE[x.status] ?? ROW_BADGE.NONE}
          lines={[slipLine(x), x.note, x.status === 'RETURNED' ? { bad: `เหตุผล: ${x.returnReason}` } : null]}>
          {slipActions(x, { amountDue: x.amount })}
        </MoneyRow>
      ))}

      {noRows ? <div className="border-t border-border px-4 py-3"><EmptyState icon="clock" title="ยังไม่มีความเคลื่อนไหว" description="เหตุการณ์และการรับชำระของงานนี้จะปรากฏที่นี่" /></div> : null}
      {paymentsLoading ? <div className="border-t border-border px-4 py-3"><SkeletonText lines={2} /></div> : null}

      {slipsQuery.isError ? (
        <div className="flex items-center justify-between gap-2 border-t border-border px-4 py-2.5">
          <span role="alert" className="text-xs text-danger">โหลดสลิปไม่สำเร็จ</span>
          <Button type="button" variant="secondary" onClick={() => slipsQuery.refetch()}>ลองใหม่</Button>
        </div>
      ) : null}
      {slipRoles ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5">
          <span className="text-xs text-text-muted">ยอดจากใบกำกับนับเป็นรับแล้วเมื่อฝ่ายบัญชียืนยันรับเงินจากสลิป</span>
          {slipActions(null, { variant: 'secondary' })}
        </div>
      ) : null}
      {historyEvents.length ? (
        <details className="border-t border-border px-4 py-2.5" data-testid="money-history">
          <summary className="min-h-11 cursor-pointer text-sm font-bold leading-[44px] text-text-secondary">ประวัติการชำระ</summary>
          <ul className="m-0 flex list-none flex-col gap-2.5 p-0 pb-2">
            {historyEvents.map((event) => <MoneyEventRow key={`event-${event.id}`} event={event} />)}
          </ul>
        </details>
      ) : null}
    </section>
  );

  return (
    <div className="flex flex-col gap-4">
      {isPhone ? <div className="overflow-hidden rounded-md border border-border bg-surface">{stats}</div> : null}
      {rowsCard}
      {isPhone ? <p className="m-0 px-1 text-sm text-text-muted">ยืนยันรับเงินและส่งสลิปกลับ ทำได้เฉพาะฝ่ายบัญชี</p> : null}

      {doc ? (
        <ConfirmDialog
          open={confirmIssue}
          title="ยืนยันการออกเอกสาร"
          message={(
            <DepositIssueSummary customerName={doc.customerName} depositPercent={doc.depositPercent}
              subtotal={doc.subtotal} reference={doc.reference}
              quotation={resolveNoticeQuotation(noticeQuotationsQuery.data, doc.reference)}
              deposit={doc.depositAmount} vatPercent={doc.vatPercent} vat={doc.vatAmount} total={doc.totalPayable} />
          )}
          confirmLabel="ออกเอกสาร"
          busy={issueMutation.isPending}
          onCancel={() => setConfirmIssue(false)}
          onConfirm={() => issueMutation.mutate()}
        />
      ) : null}
    </div>
  );
}

const ROW_BADGE = {
  CONFIRMED: { label: 'ยืนยันรับเงินแล้ว', tone: 'success' },
  PENDING: { label: 'สลิปรอยืนยัน', tone: 'warning' },
  RETURNED: { label: 'ส่งสลิปกลับ', tone: 'danger' },
  NONE: { label: 'ยังไม่แนบสลิป', tone: 'neutral' },
};

function slipLine(slip, receipt = null, withAmount = false) {
  if (slip) return `โอน ${withAmount ? `${formatMoney(slip.amount)} · ` : ''}${formatThaiDate(slip.transferDate)} · ส่งโดย ${slip.submittedByName ?? '—'}`;
  return receipt ? `${receipt.recordedByName || '-'} · ${formatThaiDate(receipt.receivedAt)}` : '';
}

/** One row of the เงิน card (board RV3): title + state, grey lines (a `{ bad }` line is red), the buttons on the right. */
function MoneyRow({ testId, title, badge, muted = false, lines = [], extra = null, children = null }) {
  return (
    <div data-testid={testId} className={cn('grid gap-x-4 gap-y-2 border-t border-border px-4 py-3 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center', muted && 'opacity-65')}>
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <strong className="text-md [overflow-wrap:anywhere]">{title}</strong>
          <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
        </div>
        {lines.filter(Boolean).map((line, i) => (typeof line === 'string'
          ? <span key={`${i}-${line}`} className="text-xs text-text-muted [overflow-wrap:anywhere]">{line}</span>
          : line.bad ? <span key={`${i}-bad`} className="text-xs font-bold text-danger [overflow-wrap:anywhere]">{line.bad}</span> : null))}
        {extra}
      </div>
      {children ? <div className="flex flex-wrap items-center justify-end gap-2 [&>*]:mobile:min-h-11">{children}</div> : null}
    </div>
  );
}
