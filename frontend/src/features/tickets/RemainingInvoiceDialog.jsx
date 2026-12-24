import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useInRouterContext } from 'react-router-dom';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { DialogSummary } from '../../components/common/DocumentDialogParts.jsx';
import { FormField } from '../../components/common/FormField.jsx';
import { AddresseeSection, KEEP_NAMES } from '../deposits/AddresseePicker.jsx';
import { HEAD_OFFICE, PrintedBranchField, companyTaxId, startingPrintedBranch } from '../deposits/PrintedBranchField.jsx';
import { DocumentPreparerSelect } from '../deposits/DocumentPreparerSelect.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { downloadBlob } from '../../utils/download.js';
import { DocumentDownloadSheet } from './DocumentDownloadSheet.jsx';
import { PartialPick, partialLiveMoney, picksToLines, pickProblem, startingPicks } from './PartialPick.jsx';
import { warnIfBundleSkipped } from '../../utils/userMessages.js';
import { invalidateDealDocuments } from '../documentChain/documentChain.js';
import { formatMoney, formatThaiDate } from '../../utils/format.js';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import { paymentTermsLine } from '../finance/paymentDueText.js';
import { canRecordMoney } from '../../app/permissions.js';

const STATUS_LABEL = { DRAFT: 'ร่าง', ISSUED: 'ออกแล้ว', SUPERSEDED: 'ถูกแทนที่แล้ว' };
const STATUS_TONE = { DRAFT: 'neutral', ISSUED: 'success', SUPERSEDED: 'neutral' };

/** The sheets' "จากใบเสนอราคา" row (boards Q05, Q08): the quotation the invoice is for, a link where a router is mounted. */
function ReferenceRow({ number, sub, quotationId }) {
  const inRouter = useInRouterContext();
  const className = 'flex min-h-[44px] w-full min-w-0 items-center gap-2.5 rounded-md bg-surface-muted px-3 py-2 text-left text-text no-underline';
  const body = (
    <>
      <Icon name="fileText" size={16} className="shrink-0 text-icon-muted" />
      <span className="flex min-w-0 flex-1 flex-col">
        <small className="text-xs text-text-muted">จากใบเสนอราคา</small>
        <code className="text-sm font-bold text-text">{number || '-'}</code>
        {sub ? <small className="text-xs text-text-muted [overflow-wrap:anywhere]">{sub}</small> : null}
      </span>
      {quotationId != null && inRouter ? <Icon name="chevronRight" size={16} className="shrink-0 text-icon-muted" /> : null}
    </>
  );
  return quotationId != null && inRouter
    ? <Link to={`/quotations/${quotationId}`} className={className} data-testid="remaining-invoice-reference">{body}</Link>
    : <div className={className} data-testid="remaining-invoice-reference">{body}</div>;
}

/** One choice of the edit sheet (board Q05): title, what it does, chevron. */
function ChoiceOption({ icon, title, hint, onClick, disabled, testId }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
      className="flex min-h-[56px] w-full cursor-pointer items-center gap-3 rounded-md border border-border bg-surface px-3 py-2.5 text-left disabled:cursor-not-allowed disabled:opacity-60"
    >
      <Icon name={icon} size={18} className="shrink-0 text-primary" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <b className="text-sm text-text">{title}</b>
        <small className="text-xs text-text-muted [overflow-wrap:anywhere]">{hint}</small>
      </span>
      <Icon name="chevronRight" size={16} className="shrink-0 text-icon-muted" />
    </button>
  );
}

/**
 * A titled section of either form. Inside the dialog a full Panel (its own border and padding) would sit as a box in
 * a box, so the section keeps the Panel TITLE's look (the deposit notice page's `h2 m-0 text-lg`, one level down here
 * because the dialog's own title is the h2) over a hairline, and lays its fields out exactly as the page does.
 */
function Section({ title, children }) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="m-0 min-w-0 border-b border-border-subtle pb-2 text-lg break-words mobile:border-0 mobile:px-1 mobile:pb-0 mobile:text-sm mobile:font-bold mobile:text-text-secondary">{title}</h3>
      {children}
    </section>
  );
}

/** เรียน as the stored invoice shows it (feedback #74). */
function shownNames(draft) {
  return { addressee: { name: draft.customerName, detail: customerDetail(draft.customerTaxId, draft.customerAddress) } };
}

/** The customer whose line the invoice prints, for สาขาที่พิมพ์ท้ายชื่อบริษัท (request #153). */
function branchCustomerOf(draft) {
  return { id: draft.customerId ?? null, name: draft.customerName, taxId: draft.customerTaxId };
}

function customerDetail(taxId, address) {
  return [taxId && `เลขประจำตัวผู้เสียภาษี ${taxId}`, address].filter(Boolean).join('\n') || null;
}

/** The deposit notice page's field grid: two columns, one on mobile. */
const FIELD_GRID = 'grid grid-cols-2 gap-3 mobile:grid-cols-1';

const ITEM_GRID = 'grid-cols-[minmax(0,3fr)_minmax(5.5rem,0.9fr)_minmax(5.5rem,0.9fr)_minmax(7rem,1fr)] tablet:min-w-0 reflow-cards';

/**
 * The stored lines of the document, READ-ONLY: a snapshot of the deposit notice (or quotation) taken when the draft
 * was saved. Nothing here is editable; the server re-snapshots them on save.
 */
function StoredItems({ items }) {
  return (
    <Section title="รายการสินค้า">
      <div className="overflow-x-auto overflow-y-hidden rounded-md border border-border" data-testid="remaining-invoice-items">
        <div className={`${ITEM_GRID} table-head`}>
          <span>รายละเอียด</span>
          <span className="text-right">จำนวน</span>
          <span className="text-right">ราคาสุทธิ/หน่วย</span>
          <span className="text-right">เป็นเงิน</span>
        </div>
        {items.map((it, idx) => (
          <div key={it.id ?? idx} className={`${ITEM_GRID} data-row`}>
            <span className="min-w-0" data-label="รายละเอียด"><span className="font-bold [overflow-wrap:anywhere]">{it.description}</span></span>
            <span className="tabular-nums text-right" data-label="จำนวน">{`${Number(it.qty).toLocaleString('th-TH')} ${it.unit ?? ''}`.trim()}</span>
            <span className="tabular-nums text-right" data-label="ราคาสุทธิ/หน่วย">{formatMoney(it.netUnitPrice ?? it.unitPrice)}</span>
            <span className="tabular-nums text-right font-bold" data-label="เป็นเงิน">{formatMoney(it.amount)}</span>
          </div>
        ))}
      </div>
    </Section>
  );
}

/** The deposit notice page's totals block: right-aligned figures, the payable row emphasised. */
function TotalsBlock({ rows, payable }) {
  const phone = useIsMobile();
  if (phone) {
    // M59: the figures are one card of label / value rows, money right-aligned, the payable row ruled off and larger.
    return (
      <div className="flex flex-col gap-2 rounded-md border border-border bg-surface px-4 py-3.5" data-testid="remaining-invoice-preview">
        {rows.map((r) => (
          <div key={r.label} className={`flex justify-between gap-3 text-base ${r.bold ? 'font-bold text-text' : 'text-text-muted'}`}>
            <span>{r.label}</span>
            <b className="font-bold tabular-nums text-text">{r.value}</b>
          </div>
        ))}
        <div className="flex justify-between gap-3 border-t border-border-subtle pt-2.5 text-lg font-bold text-text">
          <span>{payable.label}</span>
          <b className="tabular-nums">{payable.value}</b>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-end gap-1" data-testid="remaining-invoice-preview">
      {rows.map((r) => (
        <span key={r.label} className={`text-sm ${r.bold ? 'font-bold text-text' : 'text-text-muted'}`}>
          {r.label} <span className="tabular-nums text-text">{r.value}</span>
        </span>
      ))}
      <span className="text-lg font-extrabold">{payable.label} <span className="tabular-nums">{payable.value}</span></span>
    </div>
  );
}

/**
 * Drawing m-remaining's summary line: "ส่วนที่เหลือ … = มูลค่า … − มัดจำ …". All three figures are ONE served row's own
 * fields (the options preview's netAmount/itemsTotal/depositAmount, or a stored row's netAmount/itemsTotal/
 * depositDeduction), consistent by construction: DepositNoticeService#computeRemainingInvoiceMoney sets
 * netAmount = itemsTotal − depositAmount. Nothing is computed here. "มัดจำ", not the drawing's "มัดจำที่ได้รับ": the
 * deduction is the notice's deposit (pre-VAT). With no deduction on the row
 * the equation is left out rather than completed with a zero the server did not send.
 */
/**
 * Feedback #88: the draft's money (a stored row, or the issue preview mapped onto its fields) as it will be saved, live while the rep types ยอดชำระ, in whole satang as
 * DepositNoticeService#computeRemainingInvoiceMoney does it: computed = items − deposit plus its own VAT; a typed total
 * replaces it with VAT backed out, and `adjustment` (net minus items minus deposit, the PDF's ส่วนลด / ปรับยอด line) is
 * null when nothing is typed (a never-typed draft shows its stored figures). No VAT when the stored draft has none (EN).
 */
function liveRemainingMoney(draft, typedTotal) {
  const cents = (v) => Math.round(Number(v ?? 0) * 100);
  const noVat = Number(draft.vatAmount) === 0 && Number(draft.netAmount) !== 0;
  const computedNet = cents(draft.itemsTotal) - cents(draft.depositDeduction);
  const typed = typedTotal === '' ? NaN : cents(typedTotal);
  if (!(typed > 0) && draft.typedTotal == null) {
    return { net: draft.netAmount, vat: draft.vatAmount, grand: draft.grandTotal, adjustment: null };
  }
  if (!(typed > 0)) {
    const vat = noVat ? 0 : Math.round((computedNet * 7) / 100);
    return { net: computedNet / 100, vat: vat / 100, grand: (computedNet + vat) / 100, adjustment: null };
  }
  const vat = noVat ? 0 : Math.round((typed * 7) / 107);
  return { net: (typed - vat) / 100, vat: vat / 100, grand: typed / 100, adjustment: (typed - vat - computedNet) / 100 };
}

// A round invoice leaves the rest of the balance for later rounds, so it must not read as a discount (as in the PDF).
const adjustmentLabel = (doc) => (doc?.deliveryRequestId != null && !doc.partial ? 'หัก ส่วนที่ไม่ได้เรียกเก็บในรอบส่งนี้' : 'ส่วนลด / ปรับยอด');

function RemainingSummaryLine({ net, itemsTotal, deposit, payable, adjustment = null, doc = null }) {
  const adjustWord = doc?.deliveryRequestId != null && !doc.partial ? 'ไม่เรียกเก็บในรอบนี้' : 'ปรับยอด';
  const phone = useIsMobile();
  const hasDeduction = deposit !== null && deposit !== undefined;
  if (phone && payable != null) {
    // M59 draws the payable amount first, in a green banner, with what it is made of.
    return (
      <div data-testid="remaining-invoice-summary" className="flex items-start gap-2.5 rounded-md border border-success-border bg-success-bg px-3.5 py-3 text-base text-text">
        <Icon name="check" size={18} className="mt-0.5 flex-none text-success-dark" />
        <span className="min-w-0 [overflow-wrap:anywhere]">
          ยอดชำระ <b className="tabular-nums">{formatMoney(payable)}</b>
          {` · ยอดสินค้า ${formatMoney(itemsTotal)}`}
          {hasDeduction ? ` หักมัดจำ ${formatMoney(deposit)}` : null}
          {adjustment != null ? ` ${adjustWord} ${formatMoney(adjustment)}` : null}
        </span>
      </div>
    );
  }
  return (
    <DialogSummary testId="remaining-invoice-summary">
      {`ส่วนที่เหลือ ${formatMoney(net)} (ก่อน VAT)`}
      {hasDeduction ? ` = มูลค่า ${formatMoney(itemsTotal)} − มัดจำ ${formatMoney(deposit)}` : null}
      {adjustment != null ? `${hasDeduction ? '' : ` = มูลค่า ${formatMoney(itemsTotal)}`} ${adjustment < 0 ? '−' : '+'} ${adjustWord} ${formatMoney(Math.abs(adjustment))}` : null}
    </DialogSummary>
  );
}

/**
 * The drawn footer row: the write buttons, right-aligned. The drawing's source note ("ทุกบรรทัดเติมจากใบเสนอราคาและ
 * การส่งของแล้ว") is left out (fix round 1, F6): the lines come from the matched deposit notice's snapshot, or the
 * quotation when there is no notice, or legacy approved prices (DepositNoticeService#resolveFromQuotation /
 * #resolveLegacy), never from deliveries — and nothing this dialog receives says which, so no one sentence is true
 * for every deal.
 */
function DialogFooterRow({ children }) {
  return (
    // On a phone the row sticks to the bottom of the sheet's scrolling body, as M59's บันทึกร่าง bar does.
    <div className="flex items-center justify-between gap-2 border-t border-border pt-3 mobile:sticky mobile:bottom-[calc(var(--spacing)*-4)] mobile:z-10 mobile:-mx-4 mobile:-mb-4 mobile:flex-col-reverse mobile:items-stretch mobile:bg-surface mobile:px-4 mobile:pb-7 [&>button]:mobile:w-full" data-testid="remaining-invoice-footer">
      {children}
    </div>
  );
}

/**
 * ใบแจ้งหนี้ส่วนที่เหลือ — a STORED, versioned document: DRAFT ->
 * ISSUED -> SUPERSEDED, minted on the shared GLR<yy><seq>-<version> sequence. This dialog covers
 * the whole lifecycle in one place:
 *
 *  - No live document yet -> the pre-existing prefill preview
 *    (`api.tickets.remainingInvoiceOptions`, unchanged — see DepositNoticeService's own Javadoc)
 *    with one action, "สร้างร่าง", which POSTs a new stored DRAFT instead of downloading a
 *    one-shot file.
 *  - A live DRAFT -> an editable form (same fields) with "บันทึก" (re-snapshot + save), "ลบร่าง",
 *    and "ออกใบแจ้งหนี้" (issue — mints the real number).
 *  - A live ISSUED document (no draft) -> a read-only summary, "แก้ไขฉบับปัจจุบัน" (edits the same document in place:
 *    same number and status), "ออกฉบับใหม่" (revise — prepares a new correcting DRAFT), and a download button.
 *  - Every ISSUED/SUPERSEDED version is listed below, each individually downloadable — including
 *    while a revision DRAFT is open above it: the document being corrected stays ISSUED (see
 *    RemainingInvoiceService#revise's Javadoc) and must stay reachable/downloadable.
 *
 * `canWrite`: the caller must pass
 * whether the VIEWING user is this deal's owning sales rep — EXACTLY the predicate
 * `DepositNoticeService#requireDepositNoticeIssueGate`/mockApi's own
 * `requireRemainingInvoiceWriteGate` enforce server-side (sales role + `user.id ===
 * ticket.createdById`), never re-derived here. Defaults to `true` for backward compatibility with
 * every existing caller/test that renders this dialog without knowing about the gate yet — a real
 * caller (DealDocumentRegister, TicketDetailPage) always passes the computed value explicitly.
 * This is UI convenience only (hides buttons that would otherwise just 403), never the actual
 * security boundary — that is, and stays, the backend gate above.
 */
export function RemainingInvoiceDialog({ ticketId, canWrite = true, onClose, onDownloaded, showToast, initialQuotationId = null, quotationId = null, scopeQuotationId, initialAction, deliveryRequestId = null, roundNo = null, user = null, openId = null }) {
  const queryClient = useQueryClient();
  // initialAction: 'choice' opens the แก้ไข choice sheet (board Q05) on an issued invoice, 'edit' goes straight to แก้ไขฉบับปัจจุบัน.
  const [choosing, setChoosing] = useState(initialAction === 'choice');
  const [editingIssued, setEditingIssued] = useState(initialAction === 'edit');

  // Slice 6.1: the payment terms and due date, READ-ONLY, from the summary the server already serves
  // (TicketSummaryDto#paymentDueBasis / #paymentDueCreditDays / #paymentDueDate). Same key and fn as the deal page's
  // own ticket read (TicketDetailPage), so there it is a cache hit; elsewhere one GET. A read the viewer may not make
  // just leaves the line out.
  const dealQuery = useQuery({
    queryKey: queryKeys.ticketDetail(ticketId),
    queryFn: () => api.tickets.get(ticketId).then((r) => r.ticket),
    enabled: Boolean(ticketId),
    retry: false,
  });
  const termsLine = paymentTermsLine(dealQuery.data?.summary);

  const listQuery = useQuery({
    queryKey: queryKeys.storedRemainingInvoices(ticketId),
    queryFn: () => api.storedRemainingInvoices.listForTicket(ticketId).then((r) => r.remainingInvoices ?? []),
    enabled: Boolean(ticketId),
  });
  // `quotationId` narrows the deal's documents to one buyer quotation's (the เอกสารขาย rows); without it the dialog
  // works on the whole deal as before. Older invoices have no customerQuotationId (the server list resolves them to a
  // quotation by reference or by the confirmed order): they are used only when that quotation has none of its own, so
  // on a two-buyer deal a buyer's own invoice is never shadowed by a legacy one.
  // `scopeQuotationId` scopes by the invoice's OWN quotation where the visible link (`quotationId`) may be hidden from
  // the viewer (account): a number narrows to it, null = a legacy invoice with none, undefined = no scoping by it.
  const scopeId = scopeQuotationId === undefined ? quotationId : scopeQuotationId;
  const scoped = scopeQuotationId !== undefined || quotationId != null;
  const list = useMemo(() => {
    const all = listQuery.data ?? [];
    // Opened from a delivery round (#96): that round's own invoices only.
    if (deliveryRequestId != null) return all.filter((d) => d.deliveryRequestId === deliveryRequestId);
    if (!scoped) return all;
    const own = all.filter((d) => (d.customerQuotationId ?? null) === scopeId);
    return own.length ? own : all.filter((d) => d.customerQuotationId == null);
  }, [listQuery.data, scoped, scopeId, deliveryRequestId]);
  const draft = list.find((d) => d.status === 'DRAFT');
  // partial notices stand beside each other: none of them is "the" issued invoice of the deal
  // `openId` = a partial notice opened from the deal's เงิน tab: its own sheet (lines, download, แก้ไข)
  const opened = openId != null ? list.find((d) => d.id === openId && d.status === 'ISSUED' && d.partial) ?? null : null;
  const issued = opened ?? list.find((d) => d.status === 'ISSUED' && (deliveryRequestId != null || !d.partial) && (d.deliveryRequestId ?? null) === deliveryRequestId);
  const hasIssuedPartial = deliveryRequestId == null && list.some((d) => d.status === 'ISSUED' && d.partial);
  const history = useMemo(
    () => [...list].filter((d) => d.status !== 'DRAFT').sort((a, b) => b.version - a.version),
    [list],
  );

  // Every write here (save / issue / revise / delete) moves the document chain: the invoice list AND the summary the
  // deal page's เงิน tab and the quotation page's chain card read.
  function invalidateList() {
    return invalidateDealDocuments(queryClient, ticketId);
  }

  // A past version's PDF goes through the same sheet (which files go in); `versionSheet` is the row it is open for.
  const [versionSheet, setVersionSheet] = useState(null);
  function handleDownloadVersion(id, docNumber) {
    setVersionSheet({ id, docNumber });
  }
  async function downloadVersion() {
    const blob = await api.storedRemainingInvoices.download(versionSheet.id);
    downloadBlob(blob, versionSheet.docNumber || `draft-${versionSheet.id}`, 'pdf');
    warnIfBundleSkipped(blob, showToast);
    onDownloaded?.();
  }

  if (!ticketId) return null;

  // The issued invoice's own sheet (board Q08): ดาวน์โหลด is its footer. The choice sheet (Q05) is titled with the number
  // and closes with ยกเลิก.
  const issuedSheet = !listQuery.isLoading && !listQuery.isError && !(draft && canWrite && !opened) && Boolean(issued);
  const choiceSheet = issuedSheet && canWrite && choosing && !editingIssued && !issued.partial;
  const issuedSummaryFooter = issuedSheet && !editingIssued && !choiceSheet;

  return (
    <>
    {versionSheet ? (
      <DocumentDownloadSheet kind="remaining" documentId={versionSheet.id} ticketId={ticketId} canSave={canWrite}
        onClose={() => setVersionSheet(null)} onDownload={downloadVersion} />
    ) : null}
    <Modal
      title={choiceSheet ? `แก้ไข ${issued.docNumber}` : roundNo != null ? `ใบแจ้งหนี้ คำขอส่งของ ครั้งที่ ${roundNo}` : 'ใบแจ้งหนี้ส่วนที่เหลือ'}
      subtitle={!choiceSheet && !issuedSummaryFooter && issued?.docNumber ? `เลขที่เอกสารล่าสุด ${issued.docNumber}` : undefined}
      onClose={onClose}
      closeLabel={choiceSheet || issuedSummaryFooter ? 'ปิด' : undefined}
      testId="remaining-invoice-dialog"
      footer={issuedSummaryFooter ? (
        <Button type="button" variant="primary" className="mobile:w-full" onClick={() => handleDownloadVersion(issued.id, issued.docNumber)}
          data-testid="remaining-invoice-download">
          <Icon name="download" size={16} />ดาวน์โหลด
        </Button>
      ) : <Button type="button" variant="secondary" onClick={onClose} className="mobile:w-full">{choiceSheet ? 'ยกเลิก' : 'ปิด'}</Button>}
    >
      {listQuery.isLoading ? (
        <Skeleton height={220} />
      ) : listQuery.isError ? (
        <p className="m-0 text-sm font-bold text-danger" role="alert">
          {listQuery.error?.message || 'โหลดข้อมูลใบแจ้งหนี้ส่วนที่เหลือไม่สำเร็จ'}
        </p>
      ) : (
        <>
          {termsLine ? (
            <p data-testid="remaining-invoice-terms"
              className="m-0 mb-3 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-md border border-border-subtle bg-surface-muted px-3 py-2 text-sm">
              <span className="font-bold text-text-secondary">เงื่อนไขชำระ</span>
              <span className="text-text [overflow-wrap:anywhere]">{termsLine}</span>
            </p>
          ) : null}
          {draft && canWrite && !opened ? (
            <DraftEditor draft={draft} issuedOfSameQuotation={draft.partial ? list.find((d) => d.id === draft.revisesId && d.status === 'ISSUED') : list.find((d) => d.status === 'ISSUED' && !d.partial && d.customerQuotationId === draft.customerQuotationId)} onSaved={invalidateList} onIssued={invalidateList}
              onDeleted={invalidateList} onDownloaded={onDownloaded} showToast={showToast} />
          ) : issued ? (
            <IssuedSummary issued={issued} canWrite={canWrite} onRevised={invalidateList} onDownloaded={onDownloaded}
              showToast={showToast} editing={editingIssued} setEditing={setEditingIssued} choosing={choiceSheet}
              onChoose={() => { setChoosing(false); setEditingIssued(true); }}
              reference={{ number: issued.reference, quotationId: quotationId ?? issued.customerQuotationId ?? null,
                sub: [issued.customerName, dealQuery.data?.summary?.code ? `งาน ${dealQuery.data.summary.code}` : null].filter(Boolean).join(' · ') }} />
          ) : canWrite ? (
            <CreateForm ticketId={ticketId} onCreated={invalidateList} onClose={onClose} user={user} initialQuotationId={initialQuotationId} deliveryRequestId={deliveryRequestId} forcePartial={hasIssuedPartial} />
          ) : (
            <WaitingForSalesState />
          )}
          {/* Rendered unconditionally alongside EITHER branch: opening a revision (draft && canWrite
              both true, while the predecessor is still ISSUED per RemainingInvoiceService#revise's
              Javadoc) must not hide the live ISSUED document AND its download. `history` already
              includes every non-DRAFT row (the live ISSUED one included), so a revision in progress
              still shows the predecessor's own download button here. */}
          {history.length > 0 && !choiceSheet ? (
            <VersionHistory versions={history} onDownload={handleDownloadVersion} />
          ) : null}
        </>
      )}
    </Modal>
    </>
  );
}

/** Nothing issued yet, and the viewer is not the deal's owning sales rep — there is nothing
 * for them to write OR to read/download, so the dialog says so plainly instead of either hiding
 * itself (which would look like the feature is broken) or showing controls that would only 403. */
function WaitingForSalesState() {
  return (
    <p className="m-0 rounded-md border border-border-subtle bg-surface-muted p-3 text-sm text-text-secondary"
      data-testid="remaining-invoice-waiting-for-sales">
      ยังไม่มีใบแจ้งหนี้ส่วนที่เหลือสำหรับงานนี้ — รอฝ่ายขายออกเอกสาร
    </p>
  );
}

/** Every past ISSUED/SUPERSEDED version, newest first, each individually downloadable (board Q08's ประวัติเอกสาร). */
function VersionHistory({ versions, onDownload }) {
  return (
    <div className="mt-4 flex flex-col gap-2 border-t border-border-subtle pt-4" data-testid="remaining-invoice-history">
      <h4 className="m-0 flex items-baseline gap-2 text-sm font-bold text-text-secondary">
        ประวัติเอกสาร <span className="text-xs font-normal text-text-muted">{`${versions.length} ฉบับ`}</span>
      </h4>
      <ul className="m-0 flex list-none flex-col overflow-hidden rounded-md border border-border-subtle p-0">
        {versions.map((v) => (
          <li key={v.id} className="flex items-center gap-2 border-b border-border-subtle px-3 py-2 text-sm last:border-b-0">
            <span className="flex min-w-0 flex-1 flex-col">
              <code className="font-bold text-text">{v.docNumber}</code>
              <small className="text-xs text-text-muted">{[v.docDate ? formatThaiDate(v.docDate) : null, v.grandTotal != null ? formatMoney(v.grandTotal) : null].filter(Boolean).join(' · ')}</small>
            </span>
            <StatusBadge tone={STATUS_TONE[v.status] ?? 'neutral'}>{STATUS_LABEL[v.status] ?? v.status}</StatusBadge>
            <Button type="button" variant="icon" size="sm" onClick={() => onDownload(v.id, v.docNumber)}
              aria-label={`ดาวน์โหลด ${v.docNumber}`} title={`ดาวน์โหลด ${v.docNumber}`}
              data-testid={`remaining-invoice-download-version-${v.id}`}>
              <Icon name="download" size={14} />
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Read-only summary of the currently-live ISSUED document, plus the "ออกฉบับใหม่" action —
 * hidden when `canWrite` is false: a non-owning viewer still reads/downloads, never revises. */
function IssuedSummary({ issued, canWrite, onRevised, onDownloaded, showToast, editing, setEditing, choosing, onChoose, reference }) {
  const [revising, setRevising] = useState(false);
  const [error, setError] = useState(null);

  async function handleRevise() {
    setError(null);
    setRevising(true);
    try {
      await api.storedRemainingInvoices.revise(issued.id);
      await onRevised?.();
    } catch (err) {
      setError(err.message || 'ออกฉบับใหม่ไม่สำเร็จ');
    } finally {
      setRevising(false);
    }
  }

  if (editing) {
    return (
      <DraftEditor draft={issued} issuedMode onCancel={() => setEditing(false)} onDownloaded={onDownloaded} showToast={showToast}
        onSaved={async () => { await onRevised?.(); setEditing(false); }} />
    );
  }

  const nextNumber = issued.baseNumber ? `${issued.baseNumber}-${Number(issued.version ?? 1) + 1}` : null;
  const editHint = `แก้ในเอกสาร ${issued.docNumber} ใช้เลขที่เดิม ระบบบันทึกประวัติการแก้ไข`;
  const reviseHint = `เปิดร่างฉบับถัดไป${nextNumber ? ` เลขที่ ${nextNumber}` : ''} เมื่อออกแล้ว ฉบับ ${issued.docNumber} จะถูกแทนที่`;

  if (choosing) {
    return (
      <div className="flex flex-col gap-3" data-testid="remaining-invoice-choice">
        <ReferenceRow {...reference} />
        <div className="flex flex-col gap-2">
          <ChoiceOption icon="pencil" title="แก้ไขฉบับปัจจุบัน" hint={editHint} onClick={onChoose} testId="remaining-invoice-edit" />
          <ChoiceOption icon="copy" title="ออกฉบับใหม่" hint={reviseHint} onClick={handleRevise} disabled={revising} testId="remaining-invoice-revise" />
        </div>
        {error ? <p className="m-0 text-sm font-bold text-danger" role="alert">{error}</p> : null}
        <p className="m-0 text-sm text-text-muted">ลูกค้าได้รับเอกสารฉบับนี้ไปแล้วหรือยัง ถ้าได้รับแล้วและยอดเปลี่ยน ควรออกฉบับใหม่</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-1.5">
        <StatusBadge tone="success">ออกแล้ว</StatusBadge>
        {issued.partial ? <StatusBadge tone="neutral">ใบแจ้งหนี้บางส่วน</StatusBadge> : null}
        {issued.partial && issued.outstanding != null ? (
          <StatusBadge tone={Number(issued.outstanding) <= 0 ? 'success' : 'warning'}>
            {Number(issued.outstanding) <= 0 ? 'ชำระแล้ว' : `ค้างชำระ ${formatMoney(issued.outstanding)}`}
          </StatusBadge>
        ) : null}
        {issued.version > 1 ? <StatusBadge tone="neutral">{`ฉบับที่ ${issued.version}`}</StatusBadge> : null}
      </div>
      <ReferenceRow {...reference} />
      {issued.partial && issued.items?.length ? <StoredItems items={issued.items} /> : null}
      <section className="flex flex-col gap-2">
        <h3 className="m-0 text-sm font-bold text-text">ฉบับปัจจุบัน</h3>
        <div className="flex flex-col gap-1 rounded-md border border-border-subtle bg-surface-muted p-3 text-sm" data-testid="remaining-invoice-issued-summary">
          <div className="flex justify-between"><span className="text-text-muted">เลขที่เอกสาร</span><b>{issued.docNumber}</b></div>
          <div className="flex justify-between"><span className="text-text-muted">วันที่</span><b>{formatThaiDate(issued.docDate)}</b></div>
          <div className="flex justify-between"><span className="text-text-muted">ผู้จัดทำ</span><b>{issued.preparerName || issued.createdByName || '-'}</b></div>
          <div className="flex justify-between"><span className="text-text-muted">ยอดสินค้า</span><b className="tabular-nums">{formatMoney(issued.itemsTotal)}</b></div>
          <div className="flex justify-between"><span className="text-text-muted">หักมัดจำ</span><b className="tabular-nums">{formatMoney(issued.depositDeduction)}</b></div>
          {issued.deliveryRequestId != null || (issued.partial && Math.abs(issued.netAmount - (issued.itemsTotal - issued.depositDeduction)) >= 0.005) ? (
            <div className="flex justify-between gap-3"><span className="text-text-muted">{adjustmentLabel(issued)}</span><b className="tabular-nums">{formatMoney(issued.netAmount - (issued.itemsTotal - issued.depositDeduction))}</b></div>
          ) : null}
          <div className="flex justify-between font-bold"><span>รวมเป็นเงิน</span><span className="tabular-nums">{formatMoney(issued.netAmount)}</span></div>
          <div className="flex justify-between"><span className="text-text-muted">ภาษีมูลค่าเพิ่ม 7%</span><b className="tabular-nums">{formatMoney(issued.vatAmount)}</b></div>
          <div className="flex justify-between border-t border-border-subtle pt-2 text-md font-bold">
            <span>ยอดชำระ</span><span className="tabular-nums">{formatMoney(issued.grandTotal)}</span>
          </div>
        </div>
      </section>
      {error ? <p className="m-0 text-sm font-bold text-danger" role="alert">{error}</p> : null}
      {canWrite ? (
        <section className="flex flex-col gap-2" data-testid="remaining-invoice-issued-actions">
          {issued.partial ? (
            <>
              <Button type="button" variant="secondary" disabled={revising} onClick={handleRevise} data-testid="remaining-invoice-revise">
                <Icon name="pencil" size={14} />{revising ? 'กำลังเปิดร่าง…' : 'แก้ไข'}
              </Button>
              <p className="m-0 text-xs text-text-muted" data-testid="remaining-invoice-action-help">{reviseHint}</p>
            </>
          ) : (
            <>
              <Button type="button" variant="secondary" onClick={() => setEditing(true)} data-testid="remaining-invoice-edit">
                <Icon name="pencil" size={14} />แก้ไขฉบับปัจจุบัน
              </Button>
              <Button type="button" variant="secondary" disabled={revising} onClick={handleRevise} data-testid="remaining-invoice-revise">
                <Icon name="copy" size={14} />{revising ? 'กำลังออกฉบับใหม่…' : 'ออกฉบับใหม่'}
              </Button>
              <p className="m-0 text-xs text-text-muted" data-testid="remaining-invoice-action-help">
                <b className="text-text-secondary">แก้ไขฉบับปัจจุบัน</b> {editHint} · <b className="text-text-secondary">ออกฉบับใหม่</b> {reviseHint}
              </p>
            </>
          )}
        </section>
      ) : null}
    </div>
  );
}

/** Editable form for the live DRAFT — save (re-snapshot), issue, or delete. With `issuedMode` the same form edits an
 * ISSUED document in place: only save and cancel (same number, same status; no issue, no delete). */
function DraftEditor({ draft, issuedOfSameQuotation, issuedMode = false, onCancel, onSaved, onIssued, onDeleted, onDownloaded, showToast }) {
  const templatesQuery = useQuery({
    queryKey: queryKeys.depositNoteTemplates(),
    queryFn: () => api.depositNotices.noteTemplates().then((r) => r.templates ?? []),
  });
  const templates = useMemo(
    () => [...(templatesQuery.data ?? [])].sort((a, b) => a.sortOrder - b.sortOrder),
    [templatesQuery.data],
  );

  // Restores the deposit-reference suggestion list: `api.tickets.remainingInvoiceOptions` (the
  // stateless preview) still serves `depositReferenceOptions`, and CreateForm below already queries
  // it for this. A NON-BLOCKING query feeding a <datalist> ONLY (like the reference field's own
  // `list=`); it never prefills a form field from this result, which preserves the invariant that
  // the editor's own FIELD VALUES come only from the stored `draft` row (pinned by this file's test
  // "prefills the editor from the stored draft").
  const depositReferenceOptionsQuery = useQuery({
    queryKey: queryKeys.remainingInvoiceOptions(draft.ticketId, draft.customerQuotationId, null, draft.id),
    queryFn: () => api.tickets.remainingInvoiceOptions(draft.ticketId, draft.customerQuotationId, null, draft.id)
      .then((r) => r.options),
    enabled: Boolean(draft.ticketId),
  });
  const depositReferenceOptions = depositReferenceOptionsQuery.data?.depositReferenceOptions ?? [];
  // The issue confirm shows THIS query's amounts, refetched when it opens: update + issue re-snapshot the money
  // from live data on the server, so the draft's last saved snapshot may no longer be what gets issued.
  const freshPreview = depositReferenceOptionsQuery.data;
  const previewLoading = depositReferenceOptionsQuery.isFetching;
  const previewFailed = !previewLoading && (depositReferenceOptionsQuery.isError || !freshPreview);
  const previewBlocking = !previewLoading && !previewFailed ? freshPreview.blockingReason : null;

  const pickLines = freshPreview?.lines ?? [];
  // A stored pick is keyed by the line seq: when the quotation changed and that seq now names another line, the pick is
  // not carried over (full quantities start again) and the rep is told to choose again.
  const storedPicks = Object.fromEntries((draft.items ?? []).filter((it) => it.sourceSeq != null
    && pickLines.some((l) => l.seq === it.sourceSeq && l.description === it.description)).map((it) => [it.sourceSeq, it.qty]));
  const picksStale = draft.partial && pickLines.length > 0
    && (draft.items ?? []).some((it) => it.sourceSeq != null && !pickLines.some((l) => l.seq === it.sourceSeq && l.description === it.description));
  const [picks, setPicks] = useState({});
  const [quotationChanged, setQuotationChanged] = useState(false);
  // Seeded when the draft (or its stored lines) changes or its lines first arrive; a preview refetch (the issue button)
  // must not drop picks typed but not yet saved.
  const picksSeed = `${draft.id}|${pickLines.length > 0}|${(draft.items ?? []).map((it) => `${it.sourceSeq}:${it.qty}`).join(',')}`;
  useEffect(() => { if (draft.partial) setPicks(startingPicks(pickLines, storedPicks, !picksStale && Object.keys(storedPicks).length > 0 ? '0' : null)); }, [picksSeed]); // eslint-disable-line react-hooks/exhaustive-deps
  const [reference, setReference] = useState(draft.reference ?? '');
  const [depositReference, setDepositReference] = useState(draft.depositReference ?? '');
  const [docDate, setDocDate] = useState(draft.docDate ?? '');
  const [notes, setNotes] = useState(draft.notes ?? []);
  const [preparerId, setPreparerId] = useState(draft.preparerId ?? null);
  // feedback #88: the VAT-inclusive total the rep types ('' = คำนวณอัตโนมัติ); sent as typedTotal (null when empty)
  const [typedTotal, setTypedTotal] = useState(draft.typedTotal != null ? String(draft.typedTotal) : '');
  // เรียน (feedback #74): the pending choice sent on save, and what the picker shows meanwhile
  const [names, setNames] = useState(KEEP_NAMES);
  const [shown, setShown] = useState(() => shownNames(draft));
  const [printedBranch, setPrintedBranch] = useState(() => startingPrintedBranch(draft));
  const [branchCustomer, setBranchCustomer] = useState(() => branchCustomerOf(draft));
  const [saving, setSaving] = useState(false);
  const [issuing, setIssuing] = useState(false);
  // Issuing mints the legal document number and cannot be undone, so it asks first.
  const [confirmingIssue, setConfirmingIssue] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [error, setError] = useState(null);

  // Re-prefill whenever a genuinely different (or freshly re-snapshotted) draft loads — same "key on the object
  // itself" discipline the stateless preview dialog already used.
  useEffect(() => {
    setReference(draft.reference ?? '');
    setDepositReference(draft.depositReference ?? '');
    setDocDate(draft.docDate ?? '');
    setPreparerId(draft.preparerId ?? null);
    setTypedTotal(draft.typedTotal != null ? String(draft.typedTotal) : '');
    setNames(KEEP_NAMES);
    setShown(shownNames(draft));
    setPrintedBranch(startingPrintedBranch(draft));
    setBranchCustomer(branchCustomerOf(draft));
    setNotes(draft.notes ?? []);
  }, [draft]);

  // What every save sends. printedBranch: null keeps the stored choice (a customer with no company tax id has none);
  // a changed เรียน always sends the form's, which went back to สำนักงานใหญ่ with it.
  function draftBody() {
    const otherAddressee = names.addresseeCustomerId != null || names.addresseeReset != null;
    return { reference, depositReference, docDate, notes, preparerId, typedTotal: typedTotal === '' ? null : Number(typedTotal),
      printedBranch: otherAddressee || companyTaxId(branchCustomer.taxId) ? printedBranch : null,
      ...(draft.partial ? { lines: picksToLines(picks, pickLines) } : {}), ...names };
  }

  function toggleNote(text) {
    setNotes((current) => (current.includes(text) ? current.filter((n) => n !== text) : [...current, text]));
  }

  // The server refuses a pick whose line changed (409): reload the lines and start the picks again.
  async function reloadPicksIfChanged(err) {
    if (!draft.partial || !/รายการในใบเสนอราคาเปลี่ยนไป/.test(err?.message ?? '')) return;
    const fresh = await depositReferenceOptionsQuery.refetch();
    setPicks(startingPicks(fresh.data?.lines ?? [], null));
    setQuotationChanged(true);
  }

  async function handleSave() {
    setError(null);
    setSaving(true);
    try {
      await api.storedRemainingInvoices.update(draft.id, draftBody());
      await onSaved?.();
    } catch (err) {
      await reloadPicksIfChanged(err);
      setError(err.message || 'บันทึกไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  }

  // "ออกใบแจ้งหนี้" must not silently discard edits typed but never saved with "บันทึก": issue() on the
  // backend freezes whatever is LAST SAVED on the row (it only re-snapshots the COMPUTED content;
  // the dialog fields reference/depositReference/docDate/notes are preserved verbatim). So this
  // saves the CURRENT form state first, then issues.
  async function handleIssue() {
    setConfirmingIssue(false);
    setError(null);
    setIssuing(true);
    try {
      await api.storedRemainingInvoices.update(draft.id, draftBody());
      await api.storedRemainingInvoices.issue(draft.id);
      await onIssued?.();
    } catch (err) {
      await reloadPicksIfChanged(err);
      setError(err.message || 'ออกใบแจ้งหนี้ไม่สำเร็จ');
    } finally {
      setIssuing(false);
    }
  }

  async function handleDelete() {
    setError(null);
    setDeleting(true);
    try {
      await api.storedRemainingInvoices.deleteDraft(draft.id);
      await onDeleted?.();
    } catch (err) {
      setError(err.message || 'ลบร่างไม่สำเร็จ');
    } finally {
      setDeleting(false);
    }
  }

  async function handleDownload() {
    setError(null);
    setDownloading(true);
    try {
      const blob = await api.storedRemainingInvoices.download(draft.id);
      downloadBlob(blob, draft.docNumber || `draft-${draft.id}`, 'pdf');
      warnIfBundleSkipped(blob, showToast);
      onDownloaded?.();
    } finally {
      setDownloading(false); // an error reaches the download sheet, which shows it and stays open
    }
  }

  const busy = saving || issuing || deleting;
  // a bad pick stops save and issue only: the draft can still be deleted or left
  const pickBlocked = busy || (draft.partial && Boolean(pickProblem(pickLines, picks)));
  // a partial draft's figures follow the picks, and a typed total replaces them as on a whole notice (#88)
  const partialFigures = draft.partial && freshPreview && pickLines.length ? partialLiveMoney(freshPreview, pickLines, picks) : null;
  const partialBase = partialFigures ? { ...draft, itemsTotal: partialFigures.goods, depositDeduction: partialFigures.deposit,
    netAmount: partialFigures.net, vatAmount: partialFigures.vat, grandTotal: partialFigures.grand } : null;
  const shownDraft = partialBase ?? draft;
  const live = liveRemainingMoney(partialBase ? { ...partialBase, typedTotal: null } : draft, typedTotal);
  // the issue confirm: the same calculation on the server's fresh (untyped) preview, so its lines add up as the PDF's
  const issueMoney = partialBase ? liveRemainingMoney({ ...partialBase, typedTotal: null }, typedTotal) : freshPreview ? liveRemainingMoney({ itemsTotal: freshPreview.itemsTotal,
    depositDeduction: freshPreview.depositAmount, netAmount: freshPreview.netAmount, vatAmount: freshPreview.vatAmount,
    grandTotal: freshPreview.totalPayable, typedTotal: null }, typedTotal) : null;

  return (
    <div className="flex flex-col gap-4" data-testid="remaining-invoice-draft-editor">
      {/* The draft's own stored figures, as the preview box below already shows them; the issue confirm still
          re-reads the server's fresh preview before anything is issued. */}
      {/* a partial notice shows no whole-remainder line: the total block below explains its own figures */}
      {draft.partial ? null : (
        <RemainingSummaryLine net={live.net} itemsTotal={shownDraft.itemsTotal} deposit={shownDraft.depositDeduction} payable={live.grand}
          adjustment={live.adjustment} doc={draft} />
      )}
      <Section title="ลูกค้า">
        <AddresseeSection idPrefix="remaining-invoice" showToast={showToast}
          addressee={{
            ...shown.addressee,
            isDefault: names.addresseeReset === true || (draft.addresseeCustomerId == null && names.addresseeCustomerId == null),
            pending: names.addresseeCustomerId != null || names.addresseeReset != null,
          }}
          onPick={(c) => {
            setNames({ addresseeCustomerId: c.id, addresseeReset: null });
            setShown({ addressee: { name: c.name, detail: customerDetail(c.taxId, c.address) } });
            // another customer starts on สำนักงานใหญ่ again
            setPrintedBranch(HEAD_OFFICE);
            setBranchCustomer({ id: c.id, name: c.name, taxId: c.taxId });
          }}
          onReset={() => {
            setNames({ addresseeCustomerId: null, addresseeReset: true });
            setShown({ addressee: { name: 'ลูกค้าตามใบเสนอราคา', detail: null } });
            // the quotation's customer is not known here until the save: the list shows again after it
            setPrintedBranch(HEAD_OFFICE);
            setBranchCustomer({ id: null, name: null, taxId: null });
          }} />
        <div className={FIELD_GRID}>
          <PrintedBranchField idPrefix="remaining-invoice" showToast={showToast} customerId={branchCustomer.id}
            customerName={branchCustomer.name} taxId={branchCustomer.taxId} value={printedBranch} onChange={setPrintedBranch} />
        </div>
      </Section>

      <Section title="ข้อมูลเอกสาร">
        <div className={FIELD_GRID}>
          <FormField label="อ้างอิงใบเสนอราคา / ใบสั่งซื้อ (H9)" htmlFor="remaining-invoice-reference">
            <input id="remaining-invoice-reference" type="text" value={reference}
              onChange={(e) => setReference(e.target.value)} />
          </FormField>
          {draft.depositDeduction ? (
            <FormField label="เลขอ้างอิงมัดจำ (แถวหัก มัดจำ)" htmlFor="remaining-invoice-deposit-reference">
              <input id="remaining-invoice-deposit-reference" type="text" list="remaining-invoice-deposit-reference-options"
                value={depositReference} onChange={(e) => setDepositReference(e.target.value)} />
            </FormField>
          ) : null}
          <datalist id="remaining-invoice-deposit-reference-options">
            {depositReferenceOptions.map((opt) => (
              <option key={opt.value || '(blank)'} value={opt.value}>{opt.label}</option>
            ))}
          </datalist>
          <FormField label="วันที่ (H7)" htmlFor="remaining-invoice-issue-date">
            <ThaiDateInput id="remaining-invoice-issue-date" value={docDate ?? ''}
              onChange={(e) => setDocDate(e.target.value)} />
          </FormField>
          <DocumentPreparerSelect ticketId={draft.ticketId} id="remaining-invoice-preparer" value={preparerId}
            storedName={draft.preparerName} onChange={setPreparerId} />
          <FormField label="ยอดชำระ (รวม VAT)" htmlFor="remaining-invoice-typed-total"
            hint="เว้นว่างให้ระบบคำนวณเอง หรือกรอกยอดกลมที่ลูกค้าจะโอน (ไม่เกินยอดคงเหลือ)">
            <input id="remaining-invoice-typed-total" type="number" min="0" step="0.01" inputMode="decimal"
              placeholder="คำนวณอัตโนมัติ" value={typedTotal} onChange={(e) => setTypedTotal(e.target.value)} />
          </FormField>
        </div>
      </Section>

      {draft.partial && (picksStale || quotationChanged) ? (
        <p className="m-0 text-sm font-bold text-danger" role="alert" data-testid="partial-stale">รายการในใบเสนอราคาเปลี่ยนไป กรุณาเลือกรายการใหม่</p>
      ) : null}
      {draft.partial && pickLines.length > 0 ? (
        <PartialPick options={freshPreview} lines={pickLines} picks={picks} setPicks={setPicks} enabled onToggle={() => {}} locked />
      ) : draft.items?.length ? <StoredItems items={draft.items} /> : null}

      <Section title="เงื่อนไข">
        <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
          <legend className="p-0 text-sm font-bold text-text-secondary">หมายเหตุ</legend>
          {templates.length === 0 ? (
            <p className="m-0 text-xs text-text-muted">ไม่มีหมายเหตุให้เลือก</p>
          ) : templates.map((note) => (
            <label key={note.id} className="flex items-start gap-2 text-sm font-normal text-text">
              <input type="checkbox" className="mt-0.5" checked={notes.includes(note.text)}
                onChange={() => toggleNote(note.text)} />
              <span>{note.text}</span>
            </label>
          ))}
        </fieldset>
      </Section>

      <Section title="ยอดรวม">
        <TotalsBlock
          rows={[
            { label: 'ยอดสินค้า', value: formatMoney(shownDraft.itemsTotal) },
            { label: 'หักมัดจำ', value: formatMoney(shownDraft.depositDeduction) },
            ...(live.adjustment != null ? [{ label: adjustmentLabel(draft), value: formatMoney(live.adjustment) }] : []),
            { label: 'รวมเป็นเงิน', value: formatMoney(live.net), bold: true },
            { label: 'ภาษีมูลค่าเพิ่ม 7%', value: formatMoney(live.vat) },
          ]}
          payable={{ label: 'ยอดชำระ', value: formatMoney(live.grand) }} />
      </Section>

      {error ? <p className="m-0 text-sm font-bold text-danger" role="alert">{error}</p> : null}

      {/* Not in the drawing, kept: the draft's preview download and ลบร่าง, each with its old gate. */}
      <div className="flex flex-wrap gap-2 mobile:flex-col [&>button]:mobile:w-full">
        <Button type="button" variant="secondary" disabled={downloading} onClick={() => setSheetOpen(true)}
          data-testid="remaining-invoice-download-draft">
          {downloading ? 'กำลังดาวน์โหลด…' : issuedMode ? 'ดาวน์โหลด' : 'ดาวน์โหลด (ตัวอย่าง)'}
        </Button>
        {sheetOpen ? (
          <DocumentDownloadSheet kind="remaining" documentId={draft.id} ticketId={draft.ticketId} canSave
            onClose={() => setSheetOpen(false)} onDownload={handleDownload} />
        ) : null}
        {issuedMode ? null : (
          <Button type="button" variant="danger" disabled={busy} onClick={handleDelete}
            data-testid="remaining-invoice-delete-draft">
            {deleting ? 'กำลังลบ…' : 'ลบร่าง'}
          </Button>
        )}
      </div>

      <DialogFooterRow>
        <Button type="button" variant="secondary" disabled={pickBlocked} onClick={handleSave}
          data-testid="remaining-invoice-save-draft">
          {saving ? 'กำลังบันทึก…' : issuedMode ? 'บันทึก' : 'บันทึกร่าง'}
        </Button>
        {issuedMode ? (
          <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}
            data-testid="remaining-invoice-cancel-edit">
            ยกเลิก
          </Button>
        ) : (
          <Button type="button" variant="primary" disabled={pickBlocked} onClick={() => { depositReferenceOptionsQuery.refetch(); setConfirmingIssue(true); }}
            data-testid="remaining-invoice-issue">
            {issuing ? 'กำลังออกเอกสาร…' : 'ออกใบแจ้งหนี้'}
          </Button>
        )}
      </DialogFooterRow>

      <ConfirmDialog
        open={confirmingIssue}
        title="ยืนยันการออกเอกสาร"
        message={(
          <div className="flex flex-col gap-1 text-sm">
            <div className="flex justify-between"><span className="text-text-muted">อ้างอิง</span><span>{reference || '-'}</span></div>
            {previewLoading ? <p className="m-0 text-text-muted">กำลังคำนวณยอด…</p> : null}
            {previewFailed ? <p className="m-0 font-bold text-danger" role="alert">คำนวณยอดไม่สำเร็จ — ระบบจะคำนวณใหม่ตอนออกเอกสาร</p> : null}
            {previewBlocking ? <p className="m-0 font-bold text-danger" role="alert">{previewBlocking}</p> : null}
            {!previewLoading && !previewFailed && !previewBlocking ? (
              <>
                <div className="flex justify-between"><span className="text-text-muted">ยอดสินค้า</span><span>{formatMoney(partialFigures ? partialFigures.goods : freshPreview.itemsTotal)}</span></div>
                <div className="flex justify-between"><span className="text-text-muted">หักมัดจำ</span><span>{formatMoney(partialFigures ? partialFigures.deposit : freshPreview.depositAmount)}</span></div>
                {issueMoney.adjustment != null ? (
                  <div className="flex justify-between"><span className="text-text-muted">{adjustmentLabel(draft)}</span><span>{formatMoney(issueMoney.adjustment)}</span></div>
                ) : null}
                <div className="flex justify-between"><span className="text-text-muted">ภาษีมูลค่าเพิ่ม 7%</span><span>{formatMoney(issueMoney.vat)}</span></div>
                <div className="flex justify-between font-bold"><span>ยอดชำระ</span><span>{formatMoney(issueMoney.grand)}</span></div>
              </>
            ) : null}
            <p className="m-0 pt-2 text-text-secondary">
              {issuedOfSameQuotation
                ? `เลขที่เอกสาร ${issuedOfSameQuotation.baseNumber}-${issuedOfSameQuotation.version + 1}`
                : 'ระบบจะออกเลขที่เอกสารใหม่เมื่อยืนยัน'}
            </p>
          </div>
        )}
        confirmLabel="ออกใบแจ้งหนี้"
        busy={issuing}
        confirmDisabled={previewLoading || Boolean(previewBlocking)}
        onConfirm={handleIssue}
        onCancel={() => setConfirmingIssue(false)}
      />
    </div>
  );
}

/** A job whose deposit was taken before the portal, with no receipt recorded yet: the invoice would bill in full. A warning, never a stop. */
function OutsideDepositWarning({ ticketId, recorder, onClose }) {
  const to = recorder ? `/finance/deals/${ticketId}` : `/tickets/${ticketId}?tab=money`;
  const label = recorder ? 'บันทึกรับเงินมัดจำ' : 'แนบสลิปมัดจำ';
  const inRouter = useInRouterContext();
  const cls = 'font-bold text-warning-dark underline';
  return (
    <div className="flex flex-col gap-1 rounded-md border border-warning-border bg-warning-bg-soft px-3 py-2 text-sm text-warning-dark"
      role="status" data-testid="remaining-invoice-outside-deposit">
      <strong>ยังไม่ได้บันทึกมัดจำที่รับนอกระบบ</strong>
      <span>งานนี้รับมัดจำก่อนใช้ระบบ แต่ยังไม่มีรายการรับเงินในระบบ ใบแจ้งหนี้นี้จึงยังไม่หักมัดจำ และจะเรียกเก็บเต็มจำนวน</span>
      {inRouter
        ? <Link to={to} className={cls} onClick={onClose} data-testid="remaining-invoice-outside-deposit-link">{label}</Link>
        : <a href={to} className={cls} onClick={onClose} data-testid="remaining-invoice-outside-deposit-link">{label}</a>}
    </div>
  );
}

/**
 * No live document yet — the stateless prefill preview (`api.tickets.remainingInvoiceOptions`),
 * whose terminal action creates a STORED DRAFT (`api.storedRemainingInvoices.createDraft`) instead
 * of downloading a one-shot file.
 */
/** The round's quantity on each line, as the starting picks of a round invoice (0 where the round has none). */
const roundPicksOf = (lines) => Object.fromEntries((lines ?? []).map((l) => [l.seq, l.roundQty ?? 0]));

function CreateForm({ ticketId, onCreated, onClose, user = null, initialQuotationId = null, deliveryRequestId = null, forcePartial = false }) {
  const [selectedQuotationId, setSelectedQuotationId] = useState(initialQuotationId);
  const [partial, setPartial] = useState(forcePartial || deliveryRequestId != null);
  const [picks, setPicks] = useState({});

  const optionsQuery = useQuery({
    queryKey: queryKeys.remainingInvoiceOptions(ticketId, selectedQuotationId, deliveryRequestId),
    queryFn: () => api.tickets.remainingInvoiceOptions(ticketId, selectedQuotationId, deliveryRequestId).then((r) => r.options),
    enabled: Boolean(ticketId),
  });
  const options = optionsQuery.data;

  const [reference, setReference] = useState('');
  const [depositReference, setDepositReference] = useState('');
  const [issueDate, setIssueDate] = useState('');
  const [selectedNoteIds, setSelectedNoteIds] = useState([]);
  const [initialized, setInitialized] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState(null);

  // This effect keys on `options` itself, not a derived scalar.
  useEffect(() => {
    if (!options) return;
    setReference(options.defaultReference ?? '');
    setDepositReference(options.defaultDepositReference ?? '');
    setIssueDate(options.defaultIssueDate ?? '');
    setSelectedNoteIds((options.noteTemplates ?? []).filter((t) => t.defaultSelected).map((t) => t.id));
    setPicks(startingPicks(options.lines, deliveryRequestId != null ? roundPicksOf(options.lines) : null));
    setInitialized(true);
  }, [options]);

  const blockingReason = options?.blockingReason ?? null;
  const showQuotationPicker = (options?.quotationOptions ?? []).length >= 2;

  const sortedNotes = useMemo(
    () => [...(options?.noteTemplates ?? [])].sort((a, b) => a.sortOrder - b.sortOrder),
    [options],
  );

  function toggleNote(id) {
    setSelectedNoteIds((current) => (current.includes(id) ? current.filter((n) => n !== id) : [...current, id]));
  }

  async function handleCreateDraft() {
    setCreateError(null);
    setCreating(true);
    try {
      const noteTexts = sortedNotes.filter((t) => selectedNoteIds.includes(t.id)).map((t) => t.text);
      await api.storedRemainingInvoices.createDraft(ticketId, {
        quotationId: selectedQuotationId ?? options?.defaultQuotationId ?? undefined,
        reference, depositReference, docDate: issueDate, notes: noteTexts,
        ...(deliveryRequestId != null ? { deliveryRequestId } : {}),
        ...(partial ? { partial: true, lines: picksToLines(picks, options?.lines) } : {}),
      });
      await onCreated?.();
    } catch (err) {
      setCreateError(err.message || 'สร้างร่างไม่สำเร็จ');
    } finally {
      setCreating(false);
    }
  }

  const pickLines = options?.lines ?? [];
  const partialOn = partial;
  const canCreate = initialized && !blockingReason && !creating && !(partialOn && pickProblem(pickLines, picks));
  const outsideDepositMissing = options?.outsideDepositMissing === true;

  return (
    <div className="flex flex-col gap-4">
      {optionsQuery.isLoading ? (
        <Skeleton height={220} />
      ) : optionsQuery.isError ? (
        <p className="m-0 text-sm font-bold text-danger" role="alert">
          {optionsQuery.error?.message || 'โหลดข้อมูลใบแจ้งหนี้ส่วนที่เหลือไม่สำเร็จ'}
        </p>
      ) : !options ? (
        <Skeleton height={220} />
      ) : (
        <>
          {/* A blocked preview is a document the server will not issue, so it gets no headline figures. */}
          {deliveryRequestId != null ? (
            <p className="m-0 text-sm text-text-secondary" data-testid="remaining-invoice-round-hint">
              เรียกเก็บเฉพาะของคำขอนี้ จำนวนเริ่มต้นตั้งตามของในคำขอ ปรับจำนวนแต่ละรายการได้
            </p>
          ) : !blockingReason && !partialOn ? (
            <RemainingSummaryLine net={options.netAmount} itemsTotal={options.itemsTotal} deposit={options.depositAmount} payable={options.totalPayable} />
          ) : null}

          {outsideDepositMissing ? <OutsideDepositWarning ticketId={ticketId} recorder={canRecordMoney(user)} onClose={onClose} /> : null}

          {blockingReason ? (
            <p className="m-0 rounded-md border border-danger bg-danger-bg p-3 text-sm font-bold text-danger" role="alert"
              data-testid="remaining-invoice-blocking-reason">
              {blockingReason} — สร้างร่างไม่ได้จนกว่าจะแก้ไข
            </p>
          ) : null}

          {(options.unmatchedRoundLines ?? []).length > 0 ? (
            <p className="m-0 rounded-md border border-warning-border bg-warning-bg p-3 text-sm font-bold text-warning-dark" role="alert" data-testid="round-unmatched">
              รายการในคำขอที่หาในใบเสนอราคาไม่พบ หรือเกินส่วนที่เหลือ: {options.unmatchedRoundLines.map((u) => `${u.description} × ${Number(u.qty)}`).join(', ')} กรุณาเลือกจำนวนเอง
            </p>
          ) : null}
          {pickLines.length > 0 && !blockingReason ? (
            <PartialPick options={options} lines={pickLines} picks={picks} setPicks={setPicks} enabled={partialOn}
              onToggle={(on) => { setPartial(on); if (on) setPicks(startingPicks(pickLines)); }} locked={forcePartial || deliveryRequestId != null} />
          ) : null}

          <Section title="ข้อมูลเอกสาร">
            <div className={FIELD_GRID}>
              {showQuotationPicker ? (
                <FormField label="ใบเสนอราคา (มีมากกว่า 1 ฉบับที่ใช้ได้)" htmlFor="remaining-invoice-quotation">
                  <select id="remaining-invoice-quotation"
                    value={selectedQuotationId ?? options.defaultQuotationId ?? ''}
                    onChange={(e) => setSelectedQuotationId(e.target.value ? Number(e.target.value) : null)}>
                    {options.quotationOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </FormField>
              ) : null}

              <FormField label="อ้างอิงใบเสนอราคา / ใบสั่งซื้อ (H9)" htmlFor="remaining-invoice-reference">
                <div className="flex gap-2">
                  <input id="remaining-invoice-reference" type="text" className="min-w-0 flex-1" list="remaining-invoice-reference-options"
                    value={reference} placeholder="พิมพ์เลขที่ใบสั่งซื้อของลูกค้า หรือเว้นว่าง"
                    onChange={(e) => setReference(e.target.value)} />
                  <Button type="button" variant="secondary" onClick={() => setReference('')} title="ล้างค่า" aria-label="ล้างอ้างอิง">
                    ล้าง
                  </Button>
                </div>
                <datalist id="remaining-invoice-reference-options">
                  {(options.referenceOptions ?? []).map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </datalist>
              </FormField>

              {options.depositAmount > 0 && (options.depositReferenceOptions ?? []).length > 0 ? (
                <FormField label="เลขอ้างอิงมัดจำ (แถวหัก มัดจำ)" htmlFor="remaining-invoice-deposit-reference">
                  <select id="remaining-invoice-deposit-reference" value={depositReference}
                    onChange={(e) => setDepositReference(e.target.value)}>
                    {options.depositReferenceOptions.map((opt) => (
                      <option key={opt.value || '(blank)'} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </FormField>
              ) : null}

              <FormField label="วันที่ (H7)" htmlFor="remaining-invoice-issue-date">
                <ThaiDateInput id="remaining-invoice-issue-date" value={issueDate}
                  onChange={(e) => setIssueDate(e.target.value)} />
              </FormField>
            </div>
          </Section>

          <Section title="เงื่อนไข">
            <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
              <legend className="p-0 text-sm font-bold text-text-secondary">หมายเหตุ</legend>
              {sortedNotes.length === 0 ? (
                <p className="m-0 text-xs text-text-muted">ไม่มีหมายเหตุให้เลือก</p>
              ) : sortedNotes.map((note) => (
                <label key={note.id} className="flex items-start gap-2 text-sm font-normal text-text">
                  <input type="checkbox" className="mt-0.5" checked={selectedNoteIds.includes(note.id)}
                    onChange={() => toggleNote(note.id)} />
                  <span>{note.text}</span>
                </label>
              ))}
            </fieldset>
          </Section>

          {partialOn ? null : <Section title="ยอดรวม">
            <TotalsBlock
              rows={[
                { label: 'จำนวนรายการ', value: options.itemCount },
                { label: 'ยอดสินค้า', value: formatMoney(options.itemsTotal) },
                { label: 'หักมัดจำ', value: formatMoney(options.depositAmount) },
                { label: 'รวมเป็นเงิน', value: formatMoney(options.netAmount), bold: true },
                { label: 'ภาษีมูลค่าเพิ่ม 7%', value: formatMoney(options.vatAmount) },
              ]}
              payable={{ label: 'ยอดชำระ', value: formatMoney(options.totalPayable) }} />
          </Section>}

          {createError ? <p className="m-0 text-sm font-bold text-danger" role="alert">{createError}</p> : null}

          {/* "สร้างร่าง" became the drawn "บันทึกร่าง": this button creates the stored DRAFT, nothing more. */}
          <DialogFooterRow>
            <Button type="button" variant="primary" className="ml-auto mobile:ml-0" disabled={!canCreate} onClick={handleCreateDraft}
              data-testid="remaining-invoice-create-draft">
              {creating ? 'กำลังบันทึกร่าง…' : outsideDepositMissing ? 'สร้างร่างโดยไม่หักมัดจำ' : 'บันทึกร่าง'}
            </Button>
          </DialogFooterRow>
        </>
      )}
    </div>
  );
}
