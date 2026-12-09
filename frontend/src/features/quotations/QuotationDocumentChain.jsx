// "เอกสารต่อจากใบเสนอราคานี้" — the document chain card on an APPROVED direct quotation (owner-approved design
// 2026-11-17): ใบเสนอราคา → ยืนยันคำสั่งซื้อ → ใบแจ้งยอดเงินรับมัดจำ → ใบแจ้งหนี้ส่วนที่เหลือ. Every state is the server's
// (GET /tickets/{id}/document-chain, the same summary the deal page's เงิน tab reads); quotationChain.js turns it into
// steps. Every action goes through an existing endpoint behind an existing confirm: the page's ยืนยันคำสั่งซื้อ dialog (and its undo, ยกเลิกการยืนยันคำสั่งซื้อ, ยกเลิกผลประมูล or ยกเลิกผลของรายนี้, while nothing downstream exists),
// the deposit notice's issue dialog below (the deal page's own DepositIssueSummary body), RemainingInvoiceDialog.
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../api/index.js';
import { Button, buttonVariants } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { SkeletonText } from '../../components/common/Skeleton.jsx';
import { useIsDesktop } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { downloadBlob } from '../../utils/download.js';
import { warnIfBundleSkipped } from '../../utils/userMessages.js';
import {
  createDepositNoticeDraft, dealQuotationsWithConfirmedQueryOptions, depositNoticeFileName, depositNoticesQueryOptions, pickDepositNotice,
  resolveNoticeQuotation,
} from '../deposits/createDepositNoticeDraft.js';
import { DepositIssueSummary } from '../deposits/DepositNoticePage.jsx';
import { dealDocumentsLockedReason, invalidateDealDocuments } from '../documentChain/documentChain.js';
import { chainNextStep } from '../documentChain/documentChainText.js';
import { DocumentDownloadSheet } from '../tickets/DocumentDownloadSheet.jsx';
import { RemainingInvoiceDialog } from '../tickets/RemainingInvoiceDialog.jsx';
import { CONFIRM_ORDER_STEP_KEY, quotationChainSteps } from './quotationChain.js';

/** The step marker — DealStepper's visual language: check (done), filled ring (the viewer's turn), outlined number. */
function Marker({ state, n }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'relative z-[1] grid h-6 w-6 shrink-0 place-items-center rounded-full text-2xs font-extrabold mobile:h-5 mobile:w-5',
        state === 'done' && 'bg-success text-surface',
        state === 'current' && 'bg-primary text-surface ring-4 ring-primary-bg',
        state === 'waiting' && 'border border-info-border bg-info-bg text-info',
        state === 'todo' && 'border border-border-strong bg-surface text-text-muted',
        state === 'skipped' && 'border border-dashed border-border-muted bg-surface-subtle text-text-faint',
      )}
    >
      {state === 'done' ? <Icon name="check" size={12} />
        : state === 'waiting' ? <Icon name="clock" size={12} />
          : state === 'skipped' ? '–' : n}
    </span>
  );
}

const mono = 'font-mono text-xs font-bold text-text';

/** แก้ไข: the notice is its page (a link), the invoice its dialog (a button). The icon form needs the aria-label. */
function EditControl({ edit, variant, size, className, children }) {
  const label = { 'aria-label': edit.label, title: edit.label };
  return edit.to ? (
    <Link to={edit.to} {...label} className={cn(buttonVariants({ variant, size }), className)}>{children}</Link>
  ) : (
    <Button type="button" variant={variant} size={size} onClick={edit.onClick} className={className} {...label}>{children}</Button>
  );
}

/**
 * One step. Desktop rail (>=1041px): marker beside a column of title, number, meta, action. Tablet: a column under its marker. Phone: a row — finished and skipped steps
 * fold to ONE line (marker, title · number, a 44px download), the viewer's own step is its full-width button, a
 * waiting step is its title and who it waits on, a future step its title alone (the lock reason is desktop-only, to
 * keep the card near 160px above the document at 375px).
 */
function Step({ index, step, last, railDone, onAction, actionBusy, download, edit, onUndo, undoLabel, undoRefusal }) {
  const isDesktop = useIsDesktop();
  const folded = step.state === 'done' || step.state === 'skipped';
  const muted = step.state === 'todo' || step.state === 'skipped';
  // Desktop rail (>=1041px): a numbered marker, the title and one line under it.
  if (isDesktop) {
    const line = [
      step.state === 'current' ? 'ถึงตาคุณ' : null, step.detail, step.meta, step.locked,
      step.waitingOn ? `รอ${step.waitingOn}` : null,
    ].filter((part, at, parts) => part && !(at === 1 && parts[2]?.includes(part))).join(' · ');
    return (
      <li
        data-step={index + 1}
        data-step-key={step.key}
        data-state={step.state}
        aria-current={step.state === 'current' ? 'step' : undefined}
        className="grid grid-cols-[24px_minmax(0,1fr)] gap-2.5 py-2"
      >
        <span
          aria-hidden="true"
          className={cn(
            'grid h-6 w-6 place-items-center rounded-full border-[1.5px] border-solid text-xs font-bold',
            step.state === 'done' ? 'border-transparent bg-success-bg text-success-dark'
              : step.state === 'current' ? 'border-primary bg-primary text-surface' : 'border-border-input text-text-muted',
          )}
        >
          {index + 1}
        </span>
        <span className="flex min-w-0 flex-col items-start gap-1">
          <span>
            <strong className="block text-sm">{step.title}</strong>
            <span className="block text-xs text-text-muted">{line}</span>
          </span>
          {step.action && onAction ? (
            <Button
              type="button" variant="primary" loading={actionBusy}
              onClick={onAction} data-chain-primary="true" data-testid={`quotation-chain-${step.action}`}
            >
              {step.actionLabel}
            </Button>
          ) : null}
          {onUndo ? (
            <Button type="button" variant="text" onClick={onUndo} data-testid="quotation-chain-undo-confirm" className="text-xs font-bold">
              {undoLabel}
            </Button>
          ) : null}
          {undoRefusal ? <span data-testid="quotation-chain-undo-refusal" className="text-xs leading-snug text-text-muted">{undoRefusal}</span> : null}
          {edit || download ? (
            <span className="flex flex-wrap gap-2">
              {edit ? <EditControl edit={edit} variant="secondary" size="sm" className="gap-1.5"><Icon name="pencil" size={14} />{edit.text}</EditControl> : null}
              {download ? (
                <Button type="button" variant="secondary" size="sm" onClick={download.onClick} aria-label={download.label} title={download.label} className="gap-1.5">
                  <Icon name="download" size={14} />
                  ดาวน์โหลด
                </Button>
              ) : null}
            </span>
          ) : null}
        </span>
      </li>
    );
  }
  return (
    <li
      data-step={index + 1}
      data-step-key={step.key}
      data-state={step.state}
      aria-current={step.state === 'current' ? 'step' : undefined}
      className="relative grid min-w-0 grid-cols-1 content-start gap-y-1.5 pr-5 mobile:grid-cols-[1.25rem_minmax(0,1fr)_auto] mobile:items-center mobile:gap-x-2.5 mobile:gap-y-0 mobile:pr-0"
    >
      {!last ? (
        <>
          <span aria-hidden="true" className={cn('absolute left-8 right-2 top-3 h-0.5 mobile:hidden', railDone ? 'bg-success' : 'bg-border')} />
          <span aria-hidden="true" className={cn('absolute -bottom-1.5 left-[9px] top-1/2 hidden w-0.5 mobile:block', railDone ? 'bg-success' : 'bg-border')} />
        </>
      ) : null}
      <Marker state={step.state} n={index + 1} />
      <div className={cn('flex min-w-0 flex-col items-start gap-1', !folded && 'mobile:flex-row mobile:flex-wrap mobile:items-baseline mobile:gap-x-1.5 mobile:gap-y-0', muted && 'opacity-80', step.state !== 'current' && 'mobile:py-0.5')}>
        <strong
          className={cn(
            'text-sm leading-snug',
            step.state === 'current' ? 'font-extrabold text-text mobile:hidden' : muted ? 'font-bold text-text-secondary' : 'font-extrabold text-text',
          )}
        >
          {step.title}
        </strong>
        {step.detail ? (
          <span className={cn(mono, step.state === 'skipped' && 'font-sans font-normal text-text-muted')}>
            <span aria-hidden="true" className="hidden text-text-muted mobile:inline">· </span>{step.detail}
          </span>
        ) : null}
        {step.meta ? <span className={cn('text-xs leading-snug text-text-muted', step.state === 'current' && 'mobile:hidden')}>{step.meta}</span> : null}
        {step.waitingOn ? (
          <span className="inline-flex items-center gap-1 text-xs font-bold leading-snug text-info">
            <Icon name="clock" size={12} className="shrink-0" />
            รอ{step.waitingOn}
          </span>
        ) : null}
        {step.locked ? (
          <span className={cn('inline-flex items-start gap-1 text-xs leading-snug text-text-muted', (step.waitingOn || step.state === 'todo') && 'mobile:hidden')}>
            <Icon name="lock" size={12} className="mt-0.5 shrink-0" />
            <span>{step.locked}</span>
          </span>
        ) : null}
        {step.action ? (
          <Button
            type="button" variant="primary" className="mt-1 mobile:mt-0 mobile:w-full" loading={actionBusy}
            onClick={onAction} data-chain-primary="true" data-testid={`quotation-chain-${step.action}`}
          >
            {step.actionLabel}
          </Button>
        ) : null}
        {onUndo ? (
          <Button
            type="button" variant="text" onClick={onUndo} data-testid="quotation-chain-undo-confirm"
            className="mt-1 text-xs font-bold mobile:mt-0"
          >
            {undoLabel}
          </Button>
        ) : null}
        {undoRefusal ? <span data-testid="quotation-chain-undo-refusal" className="text-xs leading-snug text-text-muted mobile:w-full">{undoRefusal}</span> : null}
        {edit || download ? (
          <span className="mt-1 flex w-full flex-wrap gap-2 mobile:mt-1.5 mobile:grid mobile:grid-cols-2 [&>*]:mobile:w-full">
            {edit ? <EditControl edit={edit} variant="secondary" size="sm" className="gap-1.5"><Icon name="pencil" size={14} />{edit.text}</EditControl> : null}
            {download ? (
              <Button
                type="button" variant="secondary" size="sm" onClick={download.onClick}
                aria-label={download.label} title={download.label} className="gap-1.5"
              >
                <Icon name="download" size={14} />
                ดาวน์โหลด
              </Button>
            ) : null}
          </span>
        ) : null}
      </div>
      <span className="hidden mobile:block" aria-hidden="true" />
    </li>
  );
}

/** The one-line situation for a quotation that does not carry the chain (quotationChainView's `notice`). */
export function QuotationChainNotice({ view }) {
  return (
    <p
      data-testid="quotation-chain-notice"
      data-reason={view.reason}
      className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border bg-surface px-4 py-2.5 text-sm text-text-secondary"
    >
      <Icon name="info" size={14} className="shrink-0 text-text-muted" />
      <span className="min-w-0 flex-1">{view.text}</span>
      {view.link ? (
        <Link
          to={view.link.to}
          className="inline-flex min-h-[38px] items-center gap-1 font-bold text-primary no-underline hover:text-primary-hover mobile:min-h-[44px]"
        >
          {view.link.label}
          <Icon name="chevronRight" size={14} />
        </Link>
      ) : null}
    </p>
  );
}

// No `onConfirmOrder`: the page draws ยืนยันคำสั่งซื้อ itself (the desktop status panel).
export function QuotationDocumentChain({ quotation, chain, onConfirmOrder, onUndoConfirm, onUndoBid, onUndoWinner, confirmBusy = false, showToast }) {
  const queryClient = useQueryClient();
  const ticketId = quotation.ticketId;
  const [noticeDialogOpen, setNoticeDialogOpen] = useState(false);
  const [remainingOpen, setRemainingOpen] = useState(false);
  const [sheetKind, setSheetKind] = useState(null); // 'deposit' | 'remaining': the ดาวน์โหลด file-choice sheet

  // สร้าง/ออกใบแจ้งยอดเงินรับมัดจำ: the deal page's own path — the list is read fresh, an existing DRAFT is opened
  // (never doubled), otherwise the server makes the draft. Then the dialog shows THAT draft.
  const openNotice = useMutation({
    mutationFn: async () => {
      const docs = await queryClient.fetchQuery({ ...depositNoticesQueryOptions(ticketId), staleTime: 0 });
      const current = pickDepositNotice(docs);
      if (current?.status !== 'DRAFT') {
        // A pricing-request quotation keeps its own route (the helper prefers the accepted request, else names this
        // quotation). A direct one names itself, even when the deal also holds an accepted pricing request.
        return quotation.origin === 'PRICING_REQUEST'
          ? createDepositNoticeDraft(ticketId, undefined, quotation.id)
          : api.depositNotices.createDraft(ticketId, {}, { quotationId: quotation.id });
      }
      if (current.reference === quotation.number) return null;
      // A draft under any other reference (another quotation of this deal, or free text): re-point it here
      // (feedback #82). The server swaps in this quotation's lines, percent and customer, or refuses with 409 when it
      // cannot; it never opens under this quotation with another's figures. Notes are sent back because an omitted
      // list clears them.
      return api.depositNotices.update(current.id, {
        reference: quotation.number, notes: current.notes ?? [], expectedUpdatedAt: current.updatedAt,
      });
    },
    onSuccess: async (created) => {
      if (created) await invalidateDealDocuments(queryClient, ticketId);
      setNoticeDialogOpen(true);
    },
    onError: (err) => showToast?.('error', err.message || 'สร้างเอกสารฉบับร่างไม่สำเร็จ'),
  });

  if (!chain) {
    return (
      <section data-testid="quotation-document-chain" className="rounded-md border border-border bg-surface p-5 mobile:px-3.5 mobile:py-2.5">
        <SkeletonText lines={2} />
      </section>
    );
  }

  const steps = quotationChainSteps(quotation, chain);
  const next = chainNextStep(chain);
  const hasAction = steps.some((s) => s.action);
  const deposit = chain.deposit ?? {};
  const remaining = chain.remaining ?? {};
  // Server's say-so (order.undoable: nothing downstream blocks), the viewer's right to confirm, and THIS quotation being the one confirmed.
  const confirmedHere = chain.order?.confirmedFromQuotationId != null && Number(chain.order.confirmedFromQuotationId) === Number(quotation.id);
  const mayUndoConfirm = Boolean(onUndoConfirm && chain.viewer?.mayConfirmOrder && confirmedHere);
  const canUndo = mayUndoConfirm && Boolean(chain.order?.undoable);
  // An order confirmed by a bid result is taken back as a whole result. bidOutcomeId is only sent to who may
  // (DealPartyService#bidUndoState, its own audience), so no viewer flag is read here.
  const bid = onUndoBid && confirmedHere && chain.order.bidOutcomeId != null ? chain.order : null;

  // A split winner's own deal can take back just itself; both fields are only sent to who may. A result recorded on
  // this child itself is undone first, so `bid` wins.
  const winner = !bid && onUndoWinner && confirmedHere && (chain.order.winnerUndoable || chain.order.winnerUndoRefusal)
    ? chain.order : null;

  // The sheet saves the file choice and then calls this; it shows any error itself.
  async function downloadFromSheet() {
    const notice = sheetKind === 'deposit';
    const blob = await (notice ? api.depositNotices.downloadPdf(deposit.issuedNoticeId) : api.storedRemainingInvoices.download(remaining.invoiceId));
    downloadBlob(blob, notice ? depositNoticeFileName({ docNumber: deposit.docNumber, reference: quotation.number }, ticketId) : remaining.docNumber ?? 'remaining-invoice', 'pdf');
    warnIfBundleSkipped(blob, showToast);
  }
  const downloads = {
    notice: deposit.issuedNoticeId != null ? {
      label: 'ดาวน์โหลด PDF ใบแจ้งยอดเงินรับมัดจำ', onClick: () => setSheetKind('deposit'),
    } : null,
    invoice: remaining.invoiceId != null ? {
      label: 'ดาวน์โหลด PDF ใบแจ้งหนี้ส่วนที่เหลือ', onClick: () => setSheetKind('remaining'),
    } : null,
  };
  // Only a viewer the server lets write (the chain's flags) is offered แก้ไข. An issued notice opens its page in edit
  // mode and comes back here (?from=quotation).
  // The server refuses a write on a deal that is not ACTIVE (409), so the owner of a closed / held deal gets the reason instead.
  const lockedReason = dealDocumentsLockedReason(chain.lifecycle, chain.dealStatus);
  const mayWriteNotice = Boolean(chain.viewer?.mayWriteDepositNotice) && !lockedReason;
  const mayWriteInvoice = Boolean(chain.viewer?.mayWriteRemainingInvoice) && !lockedReason;
  const ownerLocked = Boolean(lockedReason) && (chain.viewer?.mayWriteDepositNotice || chain.viewer?.mayWriteRemainingInvoice)
    && steps.some((s) => s.edit);
  const edits = {
    notice: mayWriteNotice ? {
      to: `/tickets/${ticketId}/deposit?${new URLSearchParams({ ...(deposit.state === 'DRAFT' ? {} : { edit: '1' }), from: 'quotation', quotation: String(quotation.id) })}`,
    } : null,
    invoice: mayWriteInvoice ? { onClick: () => setRemainingOpen(true) } : null,
  };
  const actions = {
    confirm: { onClick: onConfirmOrder, busy: confirmBusy },
    deposit: { onClick: () => openNotice.mutate(), busy: openNotice.isPending },
    remaining: { onClick: () => setRemainingOpen(true), busy: false },
  };

  return (
    <section
      data-testid="quotation-document-chain"
      aria-labelledby="quotation-chain-title"
      className="rounded-md border border-border bg-surface p-5 mobile:px-3.5 mobile:py-2.5 desktop:pt-4 desktop:pb-3.5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
        <h2 id="quotation-chain-title" className="m-0 text-lg mobile:text-sm mobile:font-extrabold">เอกสารต่อจากใบเสนอราคานี้</h2>
        {!hasAction && next.line ? (
          <p data-testid="quotation-chain-next" className="m-0 text-xs text-text-muted">{next.line}</p>
        ) : null}
      </div>
      <ol
        aria-label="เอกสารต่อจากใบเสนอราคานี้"
        className="m-0 mt-3.5 grid list-none grid-cols-4 p-0 mobile:mt-2 mobile:grid-cols-1 mobile:gap-y-1 desktop:grid-cols-1"
      >
        {steps.map((step, index) => {
          const action = step.action ? actions[step.action] : null;
          return (
            <Step
              key={step.title}
              index={index}
              step={step}
              last={index === steps.length - 1}
              railDone={step.state === 'done' || step.state === 'skipped'}
              onAction={action?.onClick}
              actionBusy={action?.busy ?? false}
              download={step.download ? downloads[step.download] : null}
              edit={edits[step.edit] ? { ...edits[step.edit], text: step.editDraft ? 'แก้ไขร่าง' : 'แก้ไข', label: `${step.editDraft ? 'แก้ไขร่าง' : 'แก้ไข'}${step.title}` } : null}
              onUndo={step.key !== CONFIRM_ORDER_STEP_KEY ? null : winner ? (winner.winnerUndoable ? onUndoWinner : null) : bid ? (bid.bidUndoable ? onUndoBid : null) : canUndo ? onUndoConfirm : null}
              undoLabel={winner ? 'ยกเลิกผลของรายนี้' : bid ? 'ยกเลิกผลประมูล' : 'ยกเลิกการยืนยันคำสั่งซื้อ'}
              undoRefusal={step.key === CONFIRM_ORDER_STEP_KEY ? (winner ? winner.winnerUndoRefusal : bid ? bid.bidUndoRefusal : mayUndoConfirm && !chain.order.undoable && (chain.lifecycle == null || chain.lifecycle === 'ACTIVE') ? chain.order.undoRefusal : null) : null}
            />
          );
        })}
      </ol>
      {ownerLocked ? (
        <p data-testid="quotation-chain-locked" className="m-0 mt-2 flex items-start gap-1 text-xs leading-snug text-text-muted">
          <Icon name="lock" size={12} className="mt-0.5 shrink-0" />
          {lockedReason}
        </p>
      ) : null}

      {noticeDialogOpen ? (
        <DepositNoticeIssueDialog
          ticketId={ticketId}
          quotationNumber={quotation.number}
          onClose={() => setNoticeDialogOpen(false)}
          onIssued={(docNumber) => {
            setNoticeDialogOpen(false);
            showToast?.('success', `ออกเอกสาร ${docNumber} แล้ว`);
          }}
          showToast={showToast}
        />
      ) : null}
      {sheetKind ? (
        <DocumentDownloadSheet
          kind={sheetKind}
          documentId={sheetKind === 'deposit' ? deposit.issuedNoticeId : remaining.invoiceId}
          ticketId={ticketId}
          reference={quotation.number}
          canSave={Boolean(sheetKind === 'deposit' ? chain.viewer?.mayWriteDepositNotice : chain.viewer?.mayWriteRemainingInvoice)}
          onClose={() => setSheetKind(null)}
          onDownload={downloadFromSheet}
        />
      ) : null}
      {remainingOpen ? (
        <RemainingInvoiceDialog
          ticketId={ticketId}
          quotationId={quotation.id}
          initialQuotationId={quotation.id}
          canWrite={mayWriteInvoice}
          showToast={showToast}
          onClose={() => {
            setRemainingOpen(false);
            invalidateDealDocuments(queryClient, ticketId);
          }}
        />
      ) : null}
    </section>
  );
}

/**
 * The deposit notice's issue dialog on the quotation page: the saved DRAFT's own figures (DepositIssueSummary — the
 * deal page's issue confirm body, its "cannot be edited after issuing" warning first), แก้รายละเอียด to the full notice
 * page, and ออกเอกสาร — the same request the deal page sends (the draft's updatedAt stamp). Cancelling keeps the draft.
 */
function DepositNoticeIssueDialog({ ticketId, quotationNumber, onClose, onIssued, showToast }) {
  const queryClient = useQueryClient();
  const listQuery = useQuery({ ...depositNoticesQueryOptions(ticketId), staleTime: 0 });
  const draft = (listQuery.data ?? []).find((d) => d.status === 'DRAFT') ?? null;
  // The deal's quotation list (cache-shared with the document register): the dialog names the quotation when the
  // draft's subtotal is not its quotation's. A failed read (no view access) just shows no line.
  const quotationsQuery = useQuery(dealQuotationsWithConfirmedQueryOptions(ticketId));
  const issue = useMutation({
    mutationFn: () => api.depositNotices.issue(draft.id, { expectedUpdatedAt: draft.updatedAt ?? null }),
    onSuccess: (res) => {
      invalidateDealDocuments(queryClient, ticketId);
      onIssued(res.depositNotice.docNumber);
    },
    onError: (err) => {
      invalidateDealDocuments(queryClient, ticketId);
      showToast?.('error', err.message || 'ออกเอกสารไม่สำเร็จ');
    },
  });

  return (
    <Modal
      title="ออกใบแจ้งยอดเงินรับมัดจำ"
      subtitle={`ฉบับร่างจากใบเสนอราคา ${quotationNumber}`}
      onClose={onClose}
      testId="quotation-chain-deposit-dialog"
      footer={(
        <div className="flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <Link
            to={`/tickets/${ticketId}/deposit`}
            className="inline-flex min-h-[38px] items-center gap-1.5 text-sm font-bold text-primary no-underline hover:text-primary-hover mobile:min-h-[44px]"
          >
            <Icon name="pencil" size={14} />
            แก้รายละเอียด
          </Link>
          <div className="ml-auto flex gap-2">
            <Button type="button" variant="secondary" onClick={onClose} disabled={issue.isPending}>ยกเลิก</Button>
            <Button type="button" variant="primary" loading={issue.isPending} disabled={!draft} onClick={() => issue.mutate()}>
              ออกเอกสาร
            </Button>
          </div>
        </div>
      )}
    >
      {listQuery.isLoading || (quotationsQuery.isLoading && !quotationsQuery.data) ? (
        <SkeletonText lines={4} />
      ) : draft ? (
        <DepositIssueSummary
          customerName={draft.customerName} depositPercent={draft.depositPercent} subtotal={draft.subtotal}
          reference={draft.reference} deposit={draft.depositAmount} vatPercent={draft.vatPercent}
          vat={draft.vatAmount} total={draft.totalPayable}
          quotation={resolveNoticeQuotation(quotationsQuery.data, draft.reference)}
        />
      ) : (
        <p className="m-0 text-sm text-danger">ไม่พบฉบับร่าง — ลองใหม่อีกครั้ง</p>
      )}
    </Modal>
  );
}
