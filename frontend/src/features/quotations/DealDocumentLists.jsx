import { createContext, useContext, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button, buttonVariants } from '../../components/common/Button.jsx';
import { DataTable } from '../../components/common/DataTable.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { isOversightReader } from '../tickets/dealOwnership.js';
import { downloadBlob } from '../../utils/download.js';
import { warnIfBundleSkipped } from '../../utils/userMessages.js';
import { depositNoticeFileName } from '../deposits/createDepositNoticeDraft.js';
import { dealDocumentsLockedReason, invalidateDealDocuments } from '../documentChain/documentChain.js';
import { DocumentDownloadSheet } from '../tickets/DocumentDownloadSheet.jsx';
import { RemainingInvoiceDialog } from '../tickets/RemainingInvoiceDialog.jsx';
import { formatMoney, formatThaiDate } from '../../utils/format.js';
import { dealQuotationListSeesAll, dealQuotationRepOptions } from './quotationMeta.js';

// เอกสารขาย's ใบแจ้งมัดจำ and ใบแจ้งหนี้ส่วนที่เหลือ tabs: every deal's notices / invoices in one list, each row naming the
// quotation, deal and customer it belongs to. Row shapes: backend DealDocumentRows. Each row edits through the existing
// editors (the notice page, RemainingInvoiceDialog) and downloads through DocumentDownloadSheet; who may write is the
// server's `viewerMayWrite`. Layout follows the canvas boards QD1-QD3 (desktop) and Q01-Q13 (phone).

/**
 * The signed-in user and the toast, for the pieces that sit deep inside the quotation tab's rows.
 * `receivedNoticeIds`: ids of the deposit notices whose money has been confirmed (from the deposit list's own rows), so a
 * quotation's notice chip can say รับเงินแล้ว. `noticeQuotationOf`: ticketId -> number of the quotation the deal's one
 * notice is for, so another quotation's row can name it.
 */
export const DocViewerContext = createContext({ user: null, showToast: undefined, receivedNoticeIds: null, noticeQuotationOf: null });

const STATUS_BADGE = {
  DRAFT: { tone: 'warning', label: 'ฉบับร่าง' },
  ISSUED: { tone: 'success', label: 'ออกแล้ว' },
  SUPERSEDED: { tone: 'neutral', label: 'ถูกแทนที่แล้ว' },
};
const NO_NUMBER = 'ยังไม่ออกเลขที่เอกสาร';
const NO_NUMBER_SHORT = 'ยังไม่ออกเลข';

export function DocStatusBadge({ status }) {
  const badge = STATUS_BADGE[status] ?? { tone: 'neutral', label: status ?? '-' };
  return <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>;
}

/** A deposit notice's money state next to ออกแล้ว: waiting is neutral, received is info (boards Q02, QD1). */
function MoneyBadge({ received }) {
  return <StatusBadge tone={received ? 'info' : 'neutral'}>{received ? 'รับเงินแล้ว' : 'รอรับเงิน'}</StatusBadge>;
}

/** The two document tabs' audience (DepositNoticeService#dealDocumentScope): import gets 403 from both lists. */
export function canSeeDealDocumentLists(user) {
  return ['sales', 'sales_manager', 'ceo', 'account'].includes(user?.role) || isOversightReader(user);
}

const noticePath = (ticketId) => `/tickets/${ticketId}/deposit`;
// ?from=docs: the notice page's back link returns to this page. ?edit=1: an issued notice opens in แก้ไขฉบับปัจจุบัน.
const noticeRowPath = (row) => `${noticePath(row.origin.ticketId)}?from=docs${row.viewerMayWrite && row.status === 'ISSUED' ? '&edit=1' : ''}`;

/** The blue ดูอย่างเดียว banner above the lists of the read-only roles (board Q12). */
export function ReadOnlyBanner({ className }) {
  return (
    <p className={cn('m-0 flex items-start gap-2 rounded-md border border-info-border bg-info-bg-alt px-3 py-2.5 text-sm text-text-secondary', className)} data-testid="doc-read-only-banner">
      <Icon name="info" size={16} className="mt-0.5 shrink-0 text-info" />
      <span><b>ดูอย่างเดียว</b> เปิดดูและดาวน์โหลดได้ทุกงาน การแก้ไขเป็นของฝ่ายขายเจ้าของงาน</span>
    </p>
  );
}

/** The info line of the boards: a muted note with a leading info icon. */
export function InfoNote({ children, className, testId }) {
  return (
    <p className={cn('m-0 flex items-start gap-2 text-xs leading-normal text-text-muted', className)} data-testid={testId}>
      <Icon name="info" size={14} className="mt-0.5 shrink-0" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </p>
  );
}

/** The boards' `.src` row: a document (icon, label over number, status badges, chevron) as one 44px tap target. */
const REF_ROW = 'flex min-h-[44px] w-full min-w-0 items-center gap-2.5 rounded-md border-0 bg-surface-muted px-3 py-2 text-left text-text no-underline';
function RefRowBody({ label, number, sub, badges }) {
  return (
    <>
      <Icon name="fileText" size={16} className="shrink-0 text-icon-muted" />
      <span className="flex min-w-0 flex-1 flex-col">
        <small className="text-xs text-text-muted">{label}</small>
        {number ? <code className="text-sm font-bold text-text">{number}</code> : null}
        {sub ? <small className="text-xs text-text-muted [overflow-wrap:anywhere]">{sub}</small> : null}
      </span>
      {badges}
      <Icon name="chevronRight" size={16} className="shrink-0 text-icon-muted" />
    </>
  );
}
function RefRow({ to, onClick, ...body }) {
  if (to) return <Link to={to} className={REF_ROW} onClick={(event) => event.stopPropagation()}><RefRowBody {...body} /></Link>;
  return <button type="button" className={cn(REF_ROW, 'cursor-pointer')} onClick={(event) => { event.stopPropagation(); onClick?.(); }}><RefRowBody {...body} /></button>;
}

/** An invoice row's open-in-place dialog, shared by the quotation rows and the invoice list. */
function InvoiceDialog({ ticketId, quotationId, scopeQuotationId, canWrite, showToast, mode, onClose }) {
  const queryClient = useQueryClient();
  return (
    // The dialog is a portal, but React still bubbles its clicks to the row's own handler: stop them here.
    <span onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()} role="presentation">
      <RemainingInvoiceDialog
        ticketId={ticketId}
        quotationId={quotationId}
        initialQuotationId={quotationId}
        scopeQuotationId={scopeQuotationId}
        canWrite={canWrite}
        showToast={showToast}
        initialAction={mode}
        onClose={() => { invalidateDealDocuments(queryClient, ticketId); onClose(); }}
      />
    </span>
  );
}

/**
 * The documents made from one quotation row (`row.documents`, see DealDocumentRows.QuotationDocuments), as links to
 * where each lives. `card` is the phone card (the boards' tappable rows under a heading); otherwise the desktop
 * column (a line per document: label, number, badges).
 */
export function QuotationDocuments({ row, card = false, heading = card }) {
  const { showToast, receivedNoticeIds, noticeQuotationOf } = useContext(DocViewerContext);
  const [openInvoice, setOpenInvoice] = useState(false);
  const docs = row.documents;
  const notice = docs?.depositNotice ?? null;
  const invoices = docs?.remainingInvoices ?? [];
  if (!notice && invoices.length === 0) {
    if (card) {
      if (row.docStatus === 'DRAFT') return null;
      return (
        <InfoNote testId="quotation-documents-empty">
          {row.docStatus === 'PENDING_APPROVAL' ? 'ยังไม่มีเอกสารต่อ ออกได้หลังใบเสนอราคาอนุมัติและยืนยันคำสั่งซื้อ' : 'ยังไม่มีเอกสารต่อ'}
        </InfoNote>
      );
    }
    return <span className="text-xs text-text-muted" data-testid="quotation-documents-empty">ยังไม่มีเอกสารต่อ</span>;
  }
  const received = notice ? receivedNoticeIds?.has(notice.id) === true : false;
  const otherNumber = notice && !notice.forThisQuotation ? noticeQuotationOf?.get(row.ticketId) ?? null : null;
  const lineClass = 'inline-flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs';
  const invoiceNumber = (invoice) => invoice.docNumber ?? (invoice.version ? `ฉบับร่าง -${invoice.version}` : null);
  const noInvoiceNote = notice && invoices.length === 0 && !received ? 'ออกได้หลังฝ่ายบัญชียืนยันรับมัดจำ' : null;

  return (
    <span className={cn('flex min-w-0 flex-col items-start', card ? 'gap-1.5' : 'gap-1')} data-testid="quotation-documents">
      {heading ? <strong className="text-xs font-extrabold text-text">เอกสารต่อจากใบเสนอราคานี้</strong> : null}
      {card ? (
        <>
          {notice && notice.forThisQuotation ? (
            <RefRow
              to={`${noticePath(row.ticketId)}?from=docs`}
              label="ใบแจ้งมัดจำ"
              number={notice.docNumber}
              sub={notice.docNumber ? null : NO_NUMBER}
              badges={<DocStatusBadge status={notice.status} />}
            />
          ) : null}
          {notice && !notice.forThisQuotation ? (
            <InfoNote>{`ใบแจ้งมัดจำของงานนี้คือ ${notice.docNumber ?? NO_NUMBER_SHORT}${otherNumber ? ` อ้างอิง ${otherNumber}` : ' อ้างอิงใบเสนอราคาอื่น'} · หนึ่งงานมีใบแจ้งมัดจำได้ฉบับเดียว`}</InfoNote>
          ) : null}
          {invoices.map((invoice) => (
            <RefRow
              key={invoice.id}
              onClick={() => setOpenInvoice(true)}
              label="ใบแจ้งหนี้ส่วนที่เหลือ"
              number={invoiceNumber(invoice)}
              sub={invoiceNumber(invoice) ? null : NO_NUMBER}
              badges={<DocStatusBadge status={invoice.status} />}
            />
          ))}
          {noInvoiceNote ? <InfoNote>{`ใบแจ้งหนี้ส่วนที่เหลือ: ${noInvoiceNote}แล้ว`}</InfoNote> : null}
        </>
      ) : (
        <>
          {notice && notice.forThisQuotation ? (
            <span className={lineClass}>
              <span className="text-2xs text-text-muted">มัดจำ</span>
              {notice.docNumber ? (
                <Link to={`${noticePath(row.ticketId)}?from=docs`} className="text-xs text-info underline" onClick={(event) => event.stopPropagation()}>
                  <code>{notice.docNumber}</code>
                </Link>
              ) : <span className="text-xs text-text-muted">{NO_NUMBER_SHORT}</span>}
              <DocStatusBadge status={notice.status} />
              {notice.status === 'ISSUED' && receivedNoticeIds ? <MoneyBadge received={received} /> : null}
            </span>
          ) : null}
          {notice && !notice.forThisQuotation ? (
            <span className="text-2xs text-text-muted">{`มัดจำ: ใช้ ${notice.docNumber ?? NO_NUMBER_SHORT}${otherNumber ? ` ของ ${otherNumber}` : ' ของใบเสนอราคาอื่น'} (หนึ่งงานมีได้ฉบับเดียว)`}</span>
          ) : null}
          {invoices.map((invoice) => (
            <span key={invoice.id} className={lineClass}>
              <span className="text-2xs text-text-muted">แจ้งหนี้ที่เหลือ</span>
              <button type="button" className="cursor-pointer border-0 bg-transparent p-0 text-xs text-info underline" onClick={(event) => { event.stopPropagation(); setOpenInvoice(true); }}>
                {invoice.docNumber ? <code>{invoice.docNumber}</code> : invoiceNumber(invoice) ?? NO_NUMBER_SHORT}
              </button>
              <DocStatusBadge status={invoice.status} />
            </span>
          ))}
          {noInvoiceNote ? <span className="text-2xs text-text-muted">{`แจ้งหนี้ที่เหลือ: ${noInvoiceNote}`}</span> : null}
        </>
      )}
      {openInvoice ? (
        <InvoiceDialog
          ticketId={row.ticketId}
          quotationId={row.id}
          canWrite={docs.viewerMayWrite === true}
          showToast={showToast}
          onClose={() => setOpenInvoice(false)}
        />
      ) : null}
    </span>
  );
}

// DataTable's gridClassName must be ONE unbroken literal (Tailwind's scanner cannot see a concatenation; see
// QuotationListPage's LIST_TABLE_GRID). Boards QD2 / QD3, with a พนักงานขาย column in front of the amount for the roles
// that read other people's documents.
// เลขที่ / ลูกค้า·โครงการ / ใบเสนอราคาที่อ้างอิง / มัดจำ % / ยอดที่ต้องชำระ / สถานะ / วันที่ออก / actions
const GRID_DEPOSIT = 'grid-cols-[minmax(7rem,.8fr)_minmax(0,1.8fr)_minmax(9rem,1fr)_minmax(4rem,.5fr)_minmax(8.25rem,.9fr)_minmax(9rem,1fr)_minmax(6.5rem,.7fr)_minmax(11rem,1.1fr)]';
const GRID_DEPOSIT_REP = 'grid-cols-[minmax(7rem,.8fr)_minmax(0,1.8fr)_minmax(9rem,1fr)_minmax(0,1fr)_minmax(4rem,.5fr)_minmax(8.25rem,.9fr)_minmax(9rem,1fr)_minmax(6.5rem,.7fr)_minmax(11rem,1.1fr)]';
// เลขที่ / ลูกค้า·โครงการ / ใบเสนอราคาที่อ้างอิง / ยอดชำระ / สถานะ / วันที่ / actions
const GRID_INVOICE = 'grid-cols-[minmax(7.5rem,.8fr)_minmax(0,1.8fr)_minmax(9rem,1fr)_minmax(8.25rem,.9fr)_minmax(7rem,.8fr)_minmax(6.5rem,.7fr)_minmax(19rem,1.6fr)]';
const GRID_INVOICE_REP = 'grid-cols-[minmax(7.5rem,.8fr)_minmax(0,1.8fr)_minmax(9rem,1fr)_minmax(0,1fr)_minmax(8.25rem,.9fr)_minmax(7rem,.8fr)_minmax(6.5rem,.7fr)_minmax(19rem,1.6fr)]';
const GRIDS = { deposit: [GRID_DEPOSIT, GRID_DEPOSIT_REP], remaining: [GRID_INVOICE, GRID_INVOICE_REP] };

const KINDS = {
  deposit: {
    listKey: 'depositNotices',
    queryKey: queryKeys.depositNoticeList,
    countsKey: queryKeys.depositNoticeCounts,
    fetchList: () => api.depositNotices.listAll(),
    fetchCounts: () => api.depositNotices.counts(),
    amount: (row) => row.totalPayable,
    // deposit_percent is stored as a fraction (0.5 = 50%), as DepositNoticePage reads it.
    amountLabel: (row) => `มัดจำ ${Math.round(Number(row.depositPercent) * 100)}% รวม VAT`,
    amountHeader: 'ยอดที่ต้องชำระ',
    dateHeader: 'วันที่ออก',
    dateOf: (row) => (row.status === 'DRAFT' ? row.updatedAt : row.issueDate ?? row.updatedAt),
    dateLabel: (row) => (row.status === 'DRAFT' ? 'บันทึกล่าสุด' : 'ออก'),
    emptyTitle: 'ยังไม่มีใบแจ้งยอดเงินรับมัดจำ',
    emptyHint: 'ใบแจ้งมัดจำออกจากหน้างานของแต่ละใบเสนอราคาที่อนุมัติแล้ว',
    footNote: 'ข้อมูลลูกค้าในใบแจ้งมัดจำมาจากใบเสนอราคาที่อ้างอิง · แก้ไขฉบับที่ออกแล้วใช้เลขที่เดิมและเก็บประวัติ · ลดยอดต่ำกว่าเงินที่รับแล้วไม่ได้',
  },
  remaining: {
    listKey: 'remainingInvoices',
    queryKey: queryKeys.remainingInvoiceList,
    countsKey: queryKeys.remainingInvoiceCounts,
    fetchList: () => api.storedRemainingInvoices.listAll(),
    fetchCounts: () => api.storedRemainingInvoices.counts(),
    amount: (row) => row.grandTotal,
    amountLabel: () => 'ยอดชำระ',
    amountHeader: 'ยอดชำระ',
    dateHeader: 'วันที่',
    dateOf: (row) => (row.status === 'DRAFT' ? row.updatedAt : row.docDate ?? row.updatedAt),
    dateLabel: (row) => (row.status === 'DRAFT' ? 'บันทึกล่าสุด' : 'ออก'),
    emptyTitle: 'ยังไม่มีใบแจ้งหนี้ส่วนที่เหลือ',
    emptyHint: 'ออกได้จากใบเสนอราคาที่ยืนยันคำสั่งซื้อแล้ว (งานที่มีมัดจำ ออกได้หลังฝ่ายบัญชียืนยันรับมัดจำ) เอกสารที่ออกจะมาอยู่ที่นี่พร้อมใบเสนอราคาที่อ้างอิง',
    footNote: 'แก้ไขฉบับปัจจุบัน ใช้เลขที่เดิมและเก็บประวัติ · ออกฉบับใหม่ เปิดร่างเลขถัดไป (-2, -3) เมื่อออกแล้วฉบับเดิมจะถูกแทนที่',
  },
};

// Status chips. The money chips (request #84) are for the people who follow the money (account, managers, CEO): the
// sales boards (QD2) carry ทั้งหมด / ฉบับร่าง / ออกแล้ว only, and the read-only account board (Q12) leads with ออกแล้ว.
const STATUS_CHIPS = [
  { key: 'all', label: 'ทั้งหมด', countKey: 'all' },
  { key: 'DRAFT', label: 'ฉบับร่าง', countKey: 'draft' },
  { key: 'ISSUED', label: 'ออกแล้ว', countKey: 'issued' },
  { key: 'AWAITING', label: 'รอรับเงิน', depositOnly: true, match: (r) => r.status === 'ISSUED' && !r.moneyReceived },
  { key: 'RECEIVED', label: 'รับเงินแล้ว', depositOnly: true, match: (r) => r.moneyReceived === true },
];

/** The deposit list's query (one cache entry for the ใบแจ้งมัดจำ tab and for the quotation rows' money chips). */
export const depositNoticeListQuery = {
  queryKey: KINDS.deposit.queryKey(),
  queryFn: () => KINDS.deposit.fetchList().then((r) => ({ rows: r?.depositNotices ?? [], total: r?.total ?? null })),
};

function searchText(row) {
  const o = row.origin;
  return [row.docNumber, o.quotationNumber, o.ticketCode, o.projectName, o.customerName, o.ownerName].filter(Boolean).join(' ');
}

/** The "from quotation" cell: the quotation's number as a link, and the deal under it. */
function QuotationRef({ origin }) {
  return (
    <span className="flex min-w-0 flex-col gap-0.5" data-testid="doc-origin">
      {origin.quotationNumber ? (
        origin.quotationId != null ? (
          <Link to={`/quotations/${origin.quotationId}`} className="text-xs text-info underline"><code>{origin.quotationNumber}</code></Link>
        ) : <code className="text-xs">{origin.quotationNumber}</code>
      ) : <span className="text-xs text-text-muted">-</span>}
      <span className="text-2xs text-text-muted [overflow-wrap:anywhere]">
        {'งาน '}
        <Link to={`/tickets/${origin.ticketId}`} className="text-info underline">{origin.ticketCode ?? `#${origin.ticketId}`}</Link>
      </span>
    </span>
  );
}

/** The phone card's reference row: จากใบเสนอราคา / number / deal · project (the board's `.src`). */
function QuotationRefRow({ origin }) {
  const sub = [origin.ticketCode ? `งาน ${origin.ticketCode}` : `งาน #${origin.ticketId}`, origin.projectName].filter(Boolean).join(' · ');
  const body = { label: 'จากใบเสนอราคา', number: origin.quotationNumber ?? '-', sub };
  return origin.quotationId != null ? <RefRow to={`/quotations/${origin.quotationId}`} {...body} /> : (
    <span className={REF_ROW} data-testid="doc-origin"><RefRowBody {...body} /></span>
  );
}

function isOwnDeal(row, user) {
  return user?.id != null && row.origin.ownerId != null && Number(row.origin.ownerId) === Number(user.id);
}

/**
 * What a row offers: แก้ไข / แก้ไขร่าง for who may write (`viewerMayWrite`), เปิดดู for everyone else, and ดาวน์โหลด. A
 * notice opens its page; an invoice opens RemainingInvoiceDialog in place. An issued invoice a writer owns offers the
 * two edits as separate buttons on desktop (QD3) and one แก้ไข that opens the choice sheet (Q05) on a phone.
 * `card` = the phone card (two side-by-side buttons with a label) instead of the compact desktop cell (small buttons,
 * download as an icon).
 */
function RowActions({ row, kind, card, lockReason, onOpenInvoice, onRevise, onDownload }) {
  const writable = row.viewerMayWrite === true;
  const draft = row.status === 'DRAFT';
  const issuedInvoiceWriter = kind === 'remaining' && writable && !draft && !row.pendingRevision;
  const label = !writable ? 'เปิดดู'
    : row.pendingRevision ? `แก้ไขร่าง -${row.pendingRevision.nextVersion}`
      : draft ? 'แก้ไขร่าง' : 'แก้ไข';
  // The invoice dialog has nothing to show a reader who cannot write for a draft (it waits for sales), so no เปิดดู there.
  const canOpen = kind === 'deposit' || writable || !draft;
  const size = 'sm';
  const grow = card ? 'flex-1' : '';
  const icon = <Icon name={!writable ? 'eye' : 'pencil'} size={14} />;
  const downloadLabel = draft ? 'ตัวอย่าง PDF' : 'ดาวน์โหลด';
  const downloadTitle = draft ? 'ดาวน์โหลดตัวอย่าง' : `ดาวน์โหลด ${row.docNumber}`;
  const buttons = [];
  if (canOpen && !(issuedInvoiceWriter && !card)) {
    buttons.push(kind === 'deposit' ? (
      <Link key="open" to={noticeRowPath(row)} className={cn(buttonVariants({ variant: 'secondary', size }), grow, 'whitespace-nowrap no-underline')}>{icon}{label}</Link>
    ) : (
      <Button key="open" variant="secondary" size={size} className={cn(grow, 'whitespace-nowrap')} onClick={() => onOpenInvoice(row, writable && !draft ? 'choice' : undefined)}>{icon}{label}</Button>
    ));
  }
  if (issuedInvoiceWriter && !card) {
    buttons.push(
      <Button key="edit" variant="secondary" size={size} className="whitespace-nowrap" onClick={() => onOpenInvoice(row, 'edit')}>แก้ไขฉบับปัจจุบัน</Button>,
      <Button key="revise" variant="secondary" size={size} className="whitespace-nowrap" onClick={() => onRevise(row)}>ออกฉบับใหม่</Button>,
    );
  }
  buttons.push(card ? (
    <Button key="dl" variant="secondary" size={size} className={cn(grow, 'whitespace-nowrap')} onClick={() => onDownload(row)}>
      <Icon name="download" size={14} />{downloadLabel}
    </Button>
  ) : (
    <Button key="dl" variant="secondary" size={size} className="w-8 px-0" aria-label={downloadTitle} title={downloadTitle} onClick={() => onDownload(row)}>
      <Icon name="download" size={14} />
    </Button>
  ));
  return (
    <span className={cn('flex min-w-0 gap-1.5', card ? 'flex-col' : 'flex-wrap justify-end')} data-testid="doc-row-actions">
      <span className={cn('flex gap-2', !card && 'flex-wrap justify-end gap-1.5')}>{buttons}</span>
      {lockReason && !card ? <span className="text-right text-2xs text-text-muted" data-testid="doc-lock-note">{lockReason}</span> : null}
    </span>
  );
}

/** The phone card's "ซ่อนฉบับก่อนหน้า N" and the dashed history rows under it (board Q03), open by default. */
function CardHistory({ row, open, onToggle, onDownloadVersion }) {
  const older = row.olderVersions ?? [];
  if (older.length === 0) return null;
  return (
    <span className="flex flex-col gap-1.5">
      <button
        type="button"
        data-testid="older-versions-toggle"
        aria-expanded={open}
        onClick={onToggle}
        className="inline-flex min-h-[44px] items-center gap-1 border-0 bg-transparent p-0 text-sm font-bold text-info"
      >
        {`${open ? 'ซ่อน' : 'ดู'}ฉบับก่อนหน้า ${older.length}`}
        <Icon name={open ? 'chevronUp' : 'chevronDown'} size={12} />
      </button>
      {open ? older.map((v) => (
        <span key={v.id} className="flex items-center gap-2 rounded-md border border-dashed border-border-muted px-3 py-2">
          <span className="flex min-w-0 flex-1 flex-col">
            <code className="text-sm font-bold text-text">{v.docNumber}</code>
            <small className="text-xs text-text-muted">{`ออก ${formatThaiDate(v.docDate)} · ${formatMoney(v.grandTotal)}`}</small>
          </span>
          <StatusBadge tone="neutral">ถูกแทนที่แล้ว</StatusBadge>
          <Button variant="icon" size="sm" aria-label={`ดาวน์โหลด ${v.docNumber}`} title={`ดาวน์โหลด ${v.docNumber}`} onClick={() => onDownloadVersion(v)}>
            <Icon name="download" size={14} />
          </Button>
        </span>
      )) : null}
    </span>
  );
}

export function DocCardSkeleton() {
  return (
    <div className="flex flex-col gap-2.5" data-testid="doc-card-skeleton">
      <span className="flex items-center justify-between"><Skeleton width={120} height={14} /><Skeleton width={72} height={24} /></span>
      <Skeleton width="70%" height={18} />
      <Skeleton width="50%" height={14} />
      <Skeleton height={44} />
      <span className="grid grid-cols-2 gap-2"><Skeleton height={44} /><Skeleton height={44} /></span>
    </div>
  );
}

/** Rows on a phone read as one box split by hairlines (the boards' `ul.card`), not as separate cards. */
const CARD_ROW_CLASS = 'mobile:-mt-[10px] mobile:rounded-none mobile:border-0 mobile:border-t mobile:p-4 mobile:first:mt-0 mobile:first:rounded-t-md mobile:first:border-t-0 mobile:last:rounded-b-md';

/** Quotation-less deals have no number to link, so a row with `quotationId == null` prints it plain (see QuotationRef). */
export function DealDocumentList({ kind, user, onGoToQuotations }) {
  const cfg = KINDS[kind];
  const isMobile = useIsMobile();
  // These two lists span every deal for account as well, so account gets the rep filter and owner column here too.
  const seesAll = dealQuotationListSeesAll(user) || user?.role === 'account';
  // account and ceo never receive drafts, so a ฉบับร่าง chip would only ever read 0.
  const seesDrafts = user?.role !== 'account' && user?.role !== 'ceo';
  const isAccount = user?.role === 'account';
  // Money chips follow the money: everyone but a plain rep; a canManageAllSalesDocuments holder works every deal (#89).
  const showMoneyChips = kind === 'deposit' && (user?.role !== 'sales' || user?.canManageAllSalesDocuments === true);
  const chips = STATUS_CHIPS.filter((chip) => (chip.key !== 'DRAFT' || seesDrafts)
    && (!chip.depositOnly || showMoneyChips)
    // account's board (Q12) starts at ออกแล้ว: with no drafts, ทั้งหมด would read the same
    && (chip.key !== 'all' || seesDrafts));
  const [status, setStatus] = useState(() => chips[0]?.key ?? 'all');
  const [repFilter, setRepFilter] = useState('');
  const [openOlder, setOpenOlder] = useState(() => new Set());
  const { showToast } = useContext(DocViewerContext);
  const queryClient = useQueryClient();
  const [sheetRow, setSheetRow] = useState(null); // the row (or older version) whose ดาวน์โหลด sheet is open
  const [dialog, setDialog] = useState(null); // { row, mode }: the invoice row open in RemainingInvoiceDialog

  // The server returns the newest 500 (`total` is how many match); the table pages those client-side.
  const listQuery = useQuery({
    queryKey: cfg.queryKey(),
    queryFn: () => cfg.fetchList().then((r) => ({ rows: r?.[cfg.listKey] ?? [], total: r?.total ?? null })),
  });
  const countsQuery = useQuery({ queryKey: cfg.countsKey(), queryFn: () => cfg.fetchCounts().then((r) => r ?? null) });
  const rows = useMemo(() => listQuery.data?.rows ?? [], [listQuery.data]);
  const total = listQuery.data?.total;
  const counts = countsQuery.data ?? null;

  const repOptions = useMemo(
    () => (seesAll ? dealQuotationRepOptions(rows.map((r) => ({ salesRepId: r.origin.ownerId, salesRepName: r.origin.ownerName }))) : []),
    [seesAll, rows],
  );
  const effectiveRep = repOptions.some((o) => o.id === repFilter) ? repFilter : '';
  const shown = useMemo(
    () => rows.filter((r) => (status === 'all' || (STATUS_CHIPS.find((c) => c.key === status)?.match?.(r) ?? r.status === status)) && (!effectiveRep || String(r.origin.ownerId) === effectiveRep)),
    [rows, status, effectiveRep],
  );
  // Desktop: an invoice's older versions sit under it as their own rows (board QD3); a phone folds them into the card.
  const tableRows = useMemo(() => {
    if (kind !== 'remaining' || isMobile) return shown;
    return shown.flatMap((row) => [row, ...(row.olderVersions ?? []).map((v) => ({
      ...v, id: `v-${v.id}`, versionId: v.id, isHistory: true, parent: row, status: 'SUPERSEDED', origin: row.origin,
    }))]);
  }, [kind, isMobile, shown]);
  const toggleOlder = (id) => setOpenOlder((cur) => {
    const next = new Set(cur);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  // Older versions are open by default on a phone: the set holds the ones the rep folded away.
  const olderOpen = (id) => !openOlder.has(id);

  async function reviseInvoice(row) {
    try {
      await api.storedRemainingInvoices.revise(row.id);
      invalidateDealDocuments(queryClient, row.origin.ticketId);
      setDialog({ row, mode: undefined });
    } catch (err) {
      showToast?.('error', err.message || 'ออกฉบับใหม่ไม่สำเร็จ');
    }
  }
  const openInvoice = (row, mode) => setDialog({ row, mode });
  const ownerLine = (row) => {
    if (!seesAll) return row.status === 'DRAFT' ? null : row.origin.ownerName ? `จัดทำโดย ${row.origin.ownerName}` : null;
    if (isOwnDeal(row, user)) return 'งานของคุณ';
    return row.origin.ownerName ? `ฝ่ายขาย ${row.origin.ownerName}` : null;
  };
  // A pill for the managers and CEO who read other people's documents; account has the banner above the list instead.
  const readOnlyTag = (row) => seesAll && !isAccount && row.viewerMayWrite !== true;
  const lockNote = (row) => {
    if (row.viewerMayWrite === true) return null;
    const locked = dealDocumentsLockedReason(row.origin.lifecycle);
    if (locked) return locked;
    return isAccount ? null : `แก้ไขได้เฉพาะเจ้าของงาน${row.origin.ownerName ? ` ${row.origin.ownerName}` : ''}`;
  };

  const columns = useMemo(() => [
    {
      key: 'doc',
      header: 'เลขที่',
      searchAccessor: (row) => (row.isHistory ? row.docNumber : searchText(row)),
      render: (row) => (
        <span className={cn('flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5', row.isHistory && 'pl-4')}>
          {row.docNumber ? (
            row.isHistory ? <code className="text-xs text-info">{row.docNumber}</code>
              : kind === 'deposit' ? <Link to={noticeRowPath(row)} className="text-xs text-info underline"><code>{row.docNumber}</code></Link>
                : <button type="button" className="cursor-pointer border-0 bg-transparent p-0 text-xs text-info underline" onClick={() => openInvoice(row, undefined)}><code>{row.docNumber}</code></button>
          ) : <span className="text-2xs text-text-muted">{NO_NUMBER_SHORT}</span>}
          {kind === 'remaining' && !row.isHistory && row.version > 1 ? <StatusBadge tone="neutral">{`ฉบับที่ ${row.version}`}</StatusBadge> : null}
          {row.pendingRevision ? <span className="text-2xs font-bold text-warning">{`มีฉบับร่าง -${row.pendingRevision.nextVersion} รอออก`}</span> : null}
        </span>
      ),
    },
    {
      key: 'customer',
      header: 'ลูกค้า / โครงการ',
      render: (row) => (row.isHistory ? (
        <span className="text-2xs text-text-muted">{`ฉบับก่อนหน้าของ ${row.parent.docNumber} · ดาวน์โหลดได้ แก้ไขไม่ได้`}</span>
      ) : (
        <span className="flex flex-col gap-0.5">
          <span className="text-sm font-bold">{row.origin.customerName ?? '-'}</span>
          {row.origin.projectName ? <span className="text-2xs text-text-muted">{row.origin.projectName}</span> : null}
        </span>
      )),
    },
    { key: 'origin', header: 'ใบเสนอราคาที่อ้างอิง', render: (row) => (row.isHistory ? null : <QuotationRef origin={row.origin} />) },
    ...(seesAll ? [{ key: 'owner', header: 'พนักงานขาย', render: (row) => (row.isHistory ? null : <span className="text-xs">{row.origin.ownerName ?? '-'}</span>) }] : []),
    ...(kind === 'deposit' ? [{
      key: 'percent', header: 'มัดจำ', align: 'right',
      render: (row) => <span className="tabular-nums text-sm">{`${Math.round(Number(row.depositPercent) * 100)}%`}</span>,
    }] : []),
    {
      key: 'amount',
      header: cfg.amountHeader,
      align: 'right',
      render: (row) => <span className="tabular-nums text-sm font-bold">{formatMoney(cfg.amount(row))}</span>,
    },
    {
      key: 'status',
      header: 'สถานะ',
      render: (row) => (
        <span className="flex flex-wrap items-center gap-1">
          <DocStatusBadge status={row.status} />
          {kind === 'deposit' && row.status === 'ISSUED' ? <MoneyBadge received={row.moneyReceived === true} /> : null}
          {readOnlyTag(row) ? <StatusBadge tone="neutral">ดูอย่างเดียว</StatusBadge> : null}
        </span>
      ),
    },
    {
      key: 'date',
      header: cfg.dateHeader,
      render: (row) => (row.status === 'DRAFT'
        ? <span className="text-2xs text-text-muted">ยังไม่ออก</span>
        : <span className="text-2xs">{formatThaiDate(cfg.dateOf(row))}</span>),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (row) => (row.isHistory ? (
        <span className="flex justify-end">
          <Button variant="secondary" size="sm" className="w-8 px-0" aria-label={`ดาวน์โหลด ${row.docNumber}`} title={`ดาวน์โหลด ${row.docNumber}`}
            onClick={() => setSheetRow({ ...row, id: row.versionId })}>
            <Icon name="download" size={14} />
          </Button>
        </span>
      ) : <RowActions row={row} kind={kind} lockReason={row.viewerMayWrite === true ? null : dealDocumentsLockedReason(row.origin.lifecycle)} onOpenInvoice={openInvoice} onRevise={reviseInvoice} onDownload={setSheetRow} />),
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [cfg, kind, seesAll, isAccount, user]);

  // The sheet saves the file choice and then calls this, which downloads; it shows any error itself.
  async function downloadSheetRow() {
    const row = sheetRow;
    const blob = kind === 'deposit'
      ? await api.depositNotices.downloadPdf(row.id)
      : await api.storedRemainingInvoices.download(row.id);
    const name = kind === 'deposit'
      ? depositNoticeFileName({ docNumber: row.docNumber, reference: row.origin.quotationNumber }, row.origin.ticketId)
      : row.docNumber || `draft-${row.id}`;
    downloadBlob(blob, name, 'pdf');
    warnIfBundleSkipped(blob, showToast);
  }

  async function downloadSheetExcel() {
    const row = sheetRow;
    downloadBlob(await api.depositNotices.downloadXlsx(row.id), depositNoticeFileName({ docNumber: row.docNumber, reference: row.origin.quotationNumber }, row.origin.ticketId), 'xlsx');
  }

  // Phone, nothing at all yet (board Q10): the empty card stands alone, with no chips or search above it.
  const bare = isMobile && !listQuery.isLoading && !listQuery.isError && rows.length === 0;

  function renderCard(row) {
    const lock = lockNote(row);
    const owner = ownerLine(row);
    return (
      <div className="flex min-w-0 flex-col gap-2" data-testid="doc-card">
        <div className="flex min-w-0 items-start justify-between gap-3">
          {row.docNumber ? (
            kind === 'deposit' ? <Link to={noticeRowPath(row)} className="min-w-0 truncate text-sm font-bold text-text no-underline"><code>{row.docNumber}</code></Link>
              : <button type="button" className="min-w-0 cursor-pointer truncate border-0 bg-transparent p-0 text-left text-sm font-bold text-text" onClick={() => openInvoice(row, undefined)}><code>{row.docNumber}</code></button>
          ) : <small className="text-xs text-text-muted">{NO_NUMBER}</small>}
          <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
            <DocStatusBadge status={row.status} />
            {kind === 'deposit' && row.status === 'ISSUED' ? <MoneyBadge received={row.moneyReceived === true} /> : null}
            {kind === 'remaining' && row.version > 1 ? <StatusBadge tone="neutral">{`ฉบับที่ ${row.version}`}</StatusBadge> : null}
            {readOnlyTag(row) ? <StatusBadge tone="neutral">ดูอย่างเดียว</StatusBadge> : null}
          </span>
        </div>
        <strong className="min-w-0 text-md font-extrabold leading-snug text-text [overflow-wrap:anywhere]">{row.origin.customerName ?? '-'}</strong>
        <small className="text-xs text-text-muted">
          {`${cfg.dateLabel(row)} ${formatThaiDate(cfg.dateOf(row))}`}{owner ? ` · ${owner}` : ''}
        </small>
        {row.pendingRevision ? <span className="text-xs font-bold text-warning">{`มีฉบับร่าง -${row.pendingRevision.nextVersion} รอออก`}</span> : null}
        <span className="flex items-baseline justify-between gap-3">
          <span className="text-sm text-text-muted">{cfg.amountLabel(row)}</span>
          <span className="tabular-nums text-md font-extrabold text-text">{formatMoney(cfg.amount(row))}</span>
        </span>
        <QuotationRefRow origin={row.origin} />
        {kind === 'remaining' ? (
          <CardHistory row={row} open={olderOpen(row.id)} onToggle={() => toggleOlder(row.id)}
            onDownloadVersion={(v) => setSheetRow({ ...row, id: v.id, docNumber: v.docNumber, status: 'SUPERSEDED' })} />
        ) : null}
        {lock ? <InfoNote testId="doc-lock-note">{lock}</InfoNote> : null}
        <RowActions row={row} kind={kind} card onOpenInvoice={openInvoice} onRevise={reviseInvoice} onDownload={setSheetRow} />
      </div>
    );
  }

  return (
    <div data-testid={`doc-list-${kind}`}>
      {sheetRow ? (
        <DocumentDownloadSheet
          kind={kind}
          documentId={sheetRow.id}
          docNumber={sheetRow.docNumber}
          ticketId={sheetRow.origin.ticketId}
          reference={sheetRow.origin.quotationNumber}
          canSave={sheetRow.viewerMayWrite === true}
          onClose={() => setSheetRow(null)}
          onDownload={downloadSheetRow}
          onDownloadExcel={kind === 'deposit' ? downloadSheetExcel : undefined}
        />
      ) : null}
      {dialog ? (
        <InvoiceDialog
          ticketId={dialog.row.origin.ticketId}
          quotationId={dialog.row.origin.quotationId}
          scopeQuotationId={dialog.row.customerQuotationId ?? null}
          canWrite={dialog.row.viewerMayWrite === true}
          showToast={showToast}
          mode={dialog.mode}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {/* Desktop: the chips sit in a card under a สถานะ label (boards QD2 / QD3, as QD1). */}
      <div className={cn('mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface p-3 mobile:border-0 mobile:bg-transparent mobile:p-0', bare && 'hidden')}>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="กรองตามสถานะเอกสาร">
          <span className="text-2xs font-extrabold uppercase tracking-wide text-text-muted mobile:hidden">สถานะ</span>
          {chips.map((chip) => {
            const active = status === chip.key;
            const count = chip.match ? rows.filter(chip.match).length : counts?.[chip.countKey];
            return (
              <button
                key={chip.key}
                type="button"
                aria-pressed={active}
                onClick={() => setStatus(chip.key)}
                className={cn(
                  'inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-bold mobile:min-h-[44px] mobile:text-sm',
                  active ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-surface hover:bg-surface-hover',
                )}
              >
                {chip.label}
                {Number.isFinite(count) ? <span className="tabular-nums rounded-full bg-surface-subtle px-1.5 text-2xs text-text-muted mobile:bg-transparent mobile:px-0 mobile:text-sm mobile:text-inherit">{count}</span> : null}
              </button>
            );
          })}
        </div>
      </div>
      {isAccount ? <ReadOnlyBanner className="mb-3" /> : null}
      {Number.isFinite(total) && total > rows.length ? (
        <p className="mb-2 mt-0 text-xs text-text-muted" data-testid="doc-list-truncated">{`แสดง ${rows.length} รายการล่าสุด จากทั้งหมด ${total}`}</p>
      ) : null}
      <DataTable
        columns={columns}
        rows={tableRows}
        unfilteredTotal={rows.length}
        getRowKey={(row) => row.id}
        gridClassName={GRIDS[kind][seesAll ? 1 : 0]}
        rowClassName={(row) => cn(CARD_ROW_CLASS, row.isHistory && 'border-dashed bg-surface-muted')}
        mobileCard={renderCard}
        mobileSkeleton={<DocCardSkeleton />}
        searchable={!bare}
        hideSinglePage={isMobile}
        searchPlaceholder="ค้นหาลูกค้า / เลขที่เอกสาร / เลขใบเสนอราคา"
        // The rep filter is not in the boards' sales view; managers and account get it (they read everyone's documents).
        toolbarExtra={repOptions.length > 0 ? (
          <label className="flex w-full flex-col gap-1">
            <span className="text-2xs font-extrabold uppercase tracking-wide text-text-muted">พนักงานขาย</span>
            <select
              value={effectiveRep}
              onChange={(event) => setRepFilter(event.target.value)}
              aria-label="กรองตามพนักงานขาย"
              className="h-8 w-auto rounded border border-border bg-surface px-2 text-xs text-text mobile:min-h-[44px] mobile:w-full mobile:text-sm"
            >
              <option value="">ทั้งหมด</option>
              {repOptions.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
            </select>
          </label>
        ) : null}
        loading={listQuery.isLoading}
        error={listQuery.isError}
        onRetry={() => listQuery.refetch()}
        emptyState={{
          icon: 'fileText',
          title: rows.length === 0 ? cfg.emptyTitle : 'ไม่มีเอกสารในเงื่อนไขนี้',
          description: rows.length === 0 ? cfg.emptyHint : undefined,
          action: rows.length === 0 && onGoToQuotations ? (
            <Button variant="secondary" className="mt-2 w-full max-w-xs" onClick={onGoToQuotations}>ไปที่ใบเสนอราคา</Button>
          ) : undefined,
        }}
      />
      {!isMobile ? <InfoNote className="mt-3" testId="doc-foot-note">{cfg.footNote}</InfoNote> : null}
    </div>
  );
}
