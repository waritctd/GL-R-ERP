import { useContext, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../api/index.js';
import { holdsAllSalesDocumentsGrant } from '../tickets/dealOwnership.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button, buttonVariants } from '../../components/common/Button.jsx';
import { DataTable } from '../../components/common/DataTable.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { PageStack } from '../../components/common/Layout.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { PhoneActionBar, PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { DealPickSheet } from '../tickets/delivery/DealPickSheet.jsx';
import { TicketCreateModal } from '../tickets/TicketCreateModal.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { downloadBlob } from '../../utils/download.js';
import { ApprovalBasisPill } from './ApprovalBasisPill.jsx';
import { cn } from '../../utils/cn.js';
import { bangkokTodayIso, formatMoney, formatThaiDate } from '../../utils/format.js';
import { canViewSalesFinance, isSalesSupport } from '../../app/permissions.js';
import { FIN_TABS, FinanceToggle, SalesFinance } from './SalesFinanceTabs.jsx';
import { partyStatusLabel } from '../tickets/dealPartyMeta.js';
import {
  canApproveDealQuotation, canCreateDealQuotationStandalone, DEAL_QUOTATION_AMOUNT_OPTIONS,
  DEAL_QUOTATION_DEFAULT_PERIOD, dealQuotationDocKey, DEAL_QUOTATION_EMAIL_OPTIONS, DEAL_QUOTATION_PERIOD_OPTIONS, DEAL_QUOTATION_STATUS_TABS, dealQuotationListSeesAll, dealQuotationRepOptions,
  dealQuotationPeriodStart, dealQuotationStatusLabel, dealQuotationStatusTab, defaultDealQuotationStatusTab,
  filterDealQuotationRows, isDealQuotationReadOnlyViewer, canEditDealQuotation, canReviseDealQuotation, closedJobLabel,
} from './quotationMeta.js';
import { readQuotationListView, writeQuotationListView } from './quotationPrefs.js';
import { chainListMark } from '../documentChain/documentChainText.js';
import {
  DealDocumentList, DocCardSkeleton, DocViewerContext, QuotationDocuments, ReadOnlyBanner, canSeeDealDocumentLists, depositNoticeListQuery,
} from './DealDocumentLists.jsx';

/**
 * The row's document chain mark (the list endpoint's per-row `chainStage`, DocumentChainService#listStages — set only
 * on an APPROVED direct quotation whose deal's documents this viewer may read). Compact-badge style; it WRAPS inside
 * the สถานะ column's measured 4.75rem floor rather than widening it (see LIST_TABLE_GRID's comment).
 */
function ChainMark({ stage }) {
  const mark = chainListMark(stage);
  if (!mark) return null;
  return (
    <span
      data-testid="quotation-chain-mark"
      className="whitespace-normal [&_.status-badge]:min-h-5 [&_.status-badge]:justify-start [&_.status-badge]:whitespace-normal [&_.status-badge]:px-2 [&_.status-badge]:py-0 [&_.status-badge]:text-left [&_.status-badge]:text-2xs [&_.status-badge]:font-bold"
    >
      <StatusBadge tone={mark.tone}>{mark.label}</StatusBadge>
    </span>
  );
}

// DataTable's `gridClassName` becomes the desktop `<tr>`'s own class (the shared `.table-head`/`.data-row` rules set
// `display:grid` with no template). Each string must stay ONE unbroken literal: Tailwind's scanner cannot see an
// arbitrary value split across a `+`, so the rule would never be emitted and the row would collapse to one track.
// Floors are FIXED lengths (never `min-content`: the head row and each data row are separate grid containers, so
// content-sized floors stagger from row to row) sized from the widest realistic value in the live typography, and the
// fallback font (system-ui renders ~14% wider than Sarabun): เลขที่ fits `QT-2026-9999-99` (cannot wrap), ยอดรวม fits
// `฿99,999,999.99`, สถานะ fits อนุมัติแล้ว. Customer / project and the document column are free text and wrap.
// Board QD1: เลขที่ / ลูกค้า·โครงการ / ยอดรวม / สถานะ / เอกสารต่อจากใบเสนอราคานี้ / actions. The roles that read other people's
// quotations (managers, CEO, account, import) get a พนักงานขาย column in front of ยอดรวม.
const LIST_TABLE_GRID = 'grid-cols-[minmax(7rem,.9fr)_minmax(0,1.9fr)_minmax(8.25rem,.9fr)_minmax(5.5rem,.7fr)_minmax(6.5rem,.7fr)_minmax(0,2fr)_minmax(13rem,1.3fr)]';
const LIST_TABLE_GRID_REP = 'grid-cols-[minmax(7rem,.9fr)_minmax(0,1.9fr)_minmax(0,1.1fr)_minmax(8.25rem,.9fr)_minmax(5.5rem,.7fr)_minmax(6.5rem,.7fr)_minmax(0,2fr)_minmax(13rem,1.3fr)]';

// The tab set is DEAL_QUOTATION_STATUS_TABS (quotationMeta.js). ร่าง and ถูกแทนที่ are deliberately
// NOT tabs: a plain untouched draft is the rep's own working copy and a superseded document is
// history. Both still render their own badge on a row reached any other way
// (dealQuotationStatusLabel knows all five).
//
// Approvers (sales_manager/ceo) lead with the "รออนุมัติ" queue, the work waiting on THEM.
// sales/import/account have no approval queue of their own, so they land on "ทั้งหมด".
// canApproveDealQuotation (quotationMeta.js) is the single source of truth, shared with the
// editor's own อนุมัติ/ไม่อนุมัติ button gate.

// ── "จัดกลุ่มตามโครงการ" (deal-party-model.md, prototype screen 1) ─────────────────────────────
// EVERY quotation sits under its deal's group row, a deal with a single quotation included, so every row
// reads the same way: the deal (and its project) on top, its quotations nested beneath. Grouping is always on. The rows
// of a group come out inside DataTable's own row mechanism (a synthetic row whose first cell spans the
// grid, the rest hidden), so search, pagination and the mobile cards all keep working. Grouping turns
// column sorting off: a sort would scatter a group's rows away from their header.
//
// Revisions of one document (the same number with a `-<n>` suffix: QT-2026-0303-1 … -5) are listed under
// the version in force (the newest approved one, else the newest). They are OPEN by default; the
// document's "ซ่อนเวอร์ชันก่อนหน้า N" button folds them away.
const LIST_VIEW_OPTIONS = [
  { value: 'flat', label: 'เรียงตามเลขที่' },
  { value: 'grouped', label: 'จัดกลุ่มตามงาน' },
];

const IN_FORCE_STATUSES = new Set(['APPROVED', 'ACCEPTED', 'ISSUED', 'SENT']);
const EMPTY_SET = new Set();

// Only a 1-2 digit tail is a revision suffix: a bare number such as QT-2026-0901 ends in a 4-digit
// running sequence and must never be folded with its neighbours (same rule as dealDocumentVersions.js).
const REVISION_SUFFIX = /-(\d{1,2})$/;

function versionOf(row) {
  const m = REVISION_SUFFIX.exec(String(row.number ?? ''));
  return m ? Number(m[1]) : null;
}

/** The versions of ONE document, newest first, the one in force (newest approved, else newest) split off. */
function splitInForce(versions) {
  const newestFirst = [...versions].sort((a, b) => (versionOf(b) ?? 0) - (versionOf(a) ?? 0) || Number(b.id) - Number(a.id));
  const inForce = newestFirst.find((v) => IN_FORCE_STATUSES.has(v.docStatus)) ?? newestFirst[0];
  return { inForce, older: newestFirst.filter((v) => v !== inForce) };
}

const KNOWN_ROLES = ['DESIGNER', 'OWNER', 'BUYER'];

// What a search for a total matches (sales request 2026-11-16): the amount exactly as the cell prints it
// ("฿5,444.80", so "5,444.80" too) and as a rep keys it on a number pad ("5444.80", and so "5444.8"). Substring
// match, like every other column: "5,444.80" therefore also finds "15,444.80".
function totalSearchText(value) {
  const amount = Number(value);
  if (value == null || value === '' || !Number.isFinite(amount)) return '';
  return `${amount.toFixed(2)} ${formatMoney(amount)}`;
}

// Totals take part in a search only when the query holds a digit. Every printed total contains "." and ","
// (and "฿"), so a query of only punctuation would otherwise match every row that has a total.
const hasDigit = (query) => /[0-9]/.test(query);

// A key that orders document numbers the way a person reads them: every digit run is zero-padded, so "-9" sorts
// before "-10". DataTable's own string comparison is not numeric, and it is the only comparison a header click gets.
function numberSortKey(number) {
  return String(number ?? '').replace(/[0-9]+/g, (digits) => digits.padStart(12, '0'));
}

// The approval instant as its Bangkok calendar day. Parsed at local noon so formatThaiDate's local getDate()
// cannot roll it to a neighbouring day in any timezone.
function approvedDateLabel(approvedAt) {
  if (!approvedAt) return null;
  const date = new Date(approvedAt);
  if (Number.isNaN(date.getTime())) return null;
  return formatThaiDate(`${bangkokTodayIso(date)}T12:00:00`);
}

function ApprovedDate({ row, className }) {
  const label = approvedDateLabel(row.approvedAt);
  return (
    <span className={cn(className, !label && 'text-text-muted')} data-testid="quotation-approved-date" title={label ? undefined : 'ยังไม่อนุมัติ'}>
      {label ?? '—'}
    </span>
  );
}

/** The phone card's date line (boards Q01, Q04): the approval, else when it was sent for approval, else the last edit. */
export function quotationDateLine(row) {
  const approved = approvedDateLabel(row.approvedAt);
  if (approved) return `อนุมัติ ${approved}`;
  if (row.docStatus === 'PENDING_APPROVAL') {
    const sent = approvedDateLabel(row.submittedAt ?? row.updatedAt);
    return sent ? `ส่งขออนุมัติ ${sent}` : null;
  }
  const edited = approvedDateLabel(row.updatedAt);
  return edited ? `แก้ไขล่าสุด ${edited}` : null;
}

/** The flat view (the default): every quotation its own row, highest number first, so a later revision
 * ("-3") sits above its earlier ones. Ties fall back to the newer row. */
export function sortQuotationRowsByNumber(rows) {
  return [...(rows ?? [])].sort((a, b) => String(b.number ?? '').localeCompare(String(a.number ?? ''), 'en', { numeric: true })
    || Number(b.id) - Number(a.id));
}

/**
 * The flat view with one row per DOCUMENT (spec 0036): revisions of one number ("-1" … "-5") fold under the LATEST
 * one, the version somebody is working on or the one in force. The older ones show only for a document key in
 * `opened`; `onToggleVersions(docKey)` is the row's button.
 */
export function foldQuotationVersions(rows, { opened = EMPTY_SET, onToggleVersions = null } = {}) {
  const docs = new Map();
  for (const row of sortQuotationRowsByNumber(rows)) {
    const key = dealQuotationDocKey(row);
    if (!docs.has(key)) docs.set(key, []);
    docs.get(key).push(row);
  }
  const out = [];
  for (const [docKey, versions] of docs) {
    // Sorted newest first already, so the first version is the latest.
    const [latest, ...older] = versions;
    const open = opened.has(docKey);
    out.push({
      ...latest, docKey, olderCount: older.length, versionsOpen: open,
      versionNo: IN_FORCE_STATUSES.has(latest.docStatus) ? versionOf(latest) : null,
      onToggleVersions: onToggleVersions ? () => onToggleVersions(docKey) : null,
    });
    if (open) for (const o of older) out.push({ ...o, docKey, isOlderVersion: true, versionNo: versionOf(o) });
  }
  return out;
}

// A row that takes part in the bid: a contractor's quotation, or one whose recipient was never recorded (every
// contractor bid from before the field existed, V205's merged sibling bids among them). Designer and owner
// quotations are not bids, so they get no number, no outcome chip and do not make a deal "รอผลประมูล".
function isBidRow(row) {
  return row.recipientType !== 'DESIGNER' && row.recipientType !== 'OWNER';
}

function countRoles(members) {
  const seen = { DESIGNER: new Set(), OWNER: new Set(), BUYER: new Set() };
  for (const m of members) {
    if (seen[m.recipientType]) seen[m.recipientType].add(m.partyId ?? m.customerName ?? m.id);
  }
  return Object.fromEntries(KNOWN_ROLES.map((r) => [r, seen[r].size]));
}

/**
 * The rows in server order, each deal's rows pulled together under a group row placed where its newest row
 * was. Member rows are copied with `inGroup: true`. Older versions are open unless their document key is in
 * `collapsed`; `onToggleVersions(docKey)` is what a row's version button calls.
 */
export function groupQuotationRows(rows, { collapsed = EMPTY_SET, opened = null, onToggleVersions = null } = {}) {
  const byTicket = new Map();
  for (const row of rows) {
    if (row.ticketId == null) continue;
    if (!byTicket.has(row.ticketId)) byTicket.set(row.ticketId, []);
    byTicket.get(row.ticketId).push(row);
  }
  const out = [];
  const emitted = new Set();
  for (const row of rows) {
    const members = byTicket.get(row.ticketId);
    if (!members) { out.push(row); continue; }
    if (emitted.has(row.ticketId)) continue;
    emitted.add(row.ticketId);
    const headline = members.find((m) => m.partyHeadline) ?? null;
    const searchText = members.map((m) => `${m.number} ${m.customerName ?? ''} ${m.projectName ?? ''} ${m.salesRepName ?? ''} ${m.docStatus ?? ''}`).join(' ');
    // Kept apart from searchText: the column accessors add it only for a query that holds a digit.
    const totalsText = members.map((m) => totalSearchText(m.grandTotal)).join(' ');
    // Numbered per contractor: one party's quotations sit together under one number, the ยอดหลัก
    // party first, the rest in server order.
    const byParty = new Map();
    for (const m of members) {
      const key = m.partyId ?? `quotation-${m.id}`;
      if (!byParty.has(key)) byParty.set(key, []);
      byParty.get(key).push(m);
    }
    const parties = [...byParty.values()].sort((a, b) => Number(b.some((m) => m.partyHeadline)) - Number(a.some((m) => m.partyHeadline)));
    const bidders = parties.filter((party) => party.some(isBidRow));
    out.push({
      isGroup: true,
      id: `group-${row.ticketId}`,
      ticketId: row.ticketId,
      ticketCode: row.ticketCode,
      projectName: members.find((m) => m.projectName)?.projectName ?? null,
      partyCount: parties.length,
      // Parties bidding (contractors, plus recipients never recorded): more than one makes the deal a bid.
      bidderCount: bidders.length,
      // Who the deal's quotations are for, by role: distinct parties per DESIGNER / OWNER / BUYER. A row whose
      // recipient was never recorded (UNSPECIFIED, every quotation from before the field existed) counts nowhere.
      roleCounts: countRoles(members),
      versionCount: members.length,
      decided: members.some((m) => m.partyStatus === 'AWARDED' || m.partyStatus === 'AWARDED_SPLIT'),
      headlineAmount: headline?.grandTotal ?? null,
      // What a search over the group header matches: any of its rows' own text, older versions included.
      searchText,
      totalsText,
    });
    const ordered = [];
    parties.forEach((party) => {
      const bidderNo = bidders.indexOf(party) + 1;
      // Documents of this contractor: rows sharing a revision-suffixed number are versions of one document.
      const docs = new Map();
      for (const m of party) {
        const base = versionOf(m) == null ? null : String(m.number).replace(REVISION_SUFFIX, '');
        const key = base == null ? `row-${m.id}` : `${m.ticketId}:${base}`;
        if (!docs.has(key)) docs.set(key, []);
        docs.get(key).push(m);
      }
      for (const [docKey, versions] of docs) {
        const { inForce, older } = splitInForce(versions);
        // `opened` (the list page): closed unless the document is in it. Without it, open unless in `collapsed`.
        const open = opened ? opened.has(docKey) : !collapsed.has(docKey);
        // Only bidders are numbered (1, 2, … in ยอดหลัก-first order); a designer or owner quotation gets no number.
        const base = { inGroup: true, groupIndex: bidderNo || null, groupContractors: bidders.length, docKey };
        ordered.push({
          ...inForce, ...base,
          olderCount: older.length, versionsOpen: open, versionNo: versionOf(inForce),
          onToggleVersions: onToggleVersions ? () => onToggleVersions(docKey) : null,
        });
        if (open) for (const o of older) ordered.push({ ...o, ...base, isOlderVersion: true, versionNo: versionOf(o) });
      }
    });
    // The header counts documents (a revision chain is one), so it can say how many quotations the deal holds.
    out[out.length - 1].documentCount = ordered.filter((m) => !m.isOlderVersion).length;
    ordered.forEach((m, i) => out.push({
      ...m, groupSize: ordered.length, groupSearchText: searchText, groupTotalsText: totalsText,
      ...(i === 0 ? { groupFirst: true } : {}), ...(i === ordered.length - 1 ? { groupLast: true } : {}),
    }));
  }
  return out;
}

// Who a quotation is for. Not every quotation goes to a contractor: a designer and the project owner are
// quoted too, each with its own colour and icon so the role reads at a glance. A quotation whose recipient
// was never recorded (UNSPECIFIED) gets no chip at all (owner ruling 2026-11-08: "just label the one you can").
const RECIPIENT_CHIP = {
  DESIGNER: { label: 'ผู้ออกแบบ', icon: 'pencil', className: 'border-warning-border bg-warning-bg-soft text-warning' },
  OWNER: { label: 'เจ้าของโครงการ', icon: 'home', className: 'border-transparent bg-phase-4-bg text-phase-4' },
  BUYER: { label: 'ผู้รับเหมา', icon: 'building', className: 'border-transparent bg-phase-3-bg text-phase-3' },
};

export function RecipientChip({ role, count = null }) {
  const chip = RECIPIENT_CHIP[role];
  if (!chip) return null;
  return (
    <span
      data-testid="quotation-recipient-chip"
      data-role={role}
      className={cn('inline-flex min-h-[18px] items-center gap-1 whitespace-nowrap rounded-full border px-1.5 text-2xs font-extrabold', chip.className)}
    >
      <Icon name={chip.icon} size={10} />
      {chip.label}
      {count != null && count > 1 ? <span className="font-bold">{`×${count}`}</span> : null}
    </span>
  );
}

/** What the deal holds, for the header's third line: how many quotations, for whom, and the bid state. */
function GroupSummary({ row }) {
  const docs = row.documentCount ?? 1;
  const counts = row.roleCounts ?? {};
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-2xs text-text-muted mobile:text-xs" data-testid="quotation-group-summary">
      <span>{`ใบเสนอราคา ${docs} ฉบับ${row.versionCount > docs ? ` · ฉบับก่อนหน้า ${row.versionCount - docs}` : ''}${(row.bidderCount ?? 0) > 1 ? ` · ผู้ซื้อ ${row.bidderCount} ราย` : ''}`}</span>
      {KNOWN_ROLES.filter((r) => counts[r]).map((r) => <RecipientChip key={r} role={r} count={counts[r]} />)}
      {(row.bidderCount ?? 0) > 1 ? (
        <span>
          {row.decided
            ? 'บันทึกผลประมูลแล้ว'
            : `รอผลประมูล${row.headlineAmount != null ? ` · ยอดหลัก ${formatMoney(row.headlineAmount)}` : ''}`}
        </span>
      ) : null}
    </span>
  );
}

// The deal is the container: its label leads ("ดีล DL-…" with the deal icon), the project is the title, and
// the third line says what sits beneath it, so on a phone the cards below read as this deal's quotations.
function GroupRowContent({ row }) {
  return (
    // Desktop: ONE line (deal · project · what it holds · เปิดดีล), so the header costs a row, not three.
    // Phone: stacked, deal label and เปิดดีล on top, the project as the card's title.
    <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 mobile:flex-col mobile:flex-nowrap mobile:items-stretch" data-testid="quotation-group-row">
      <span className="contents mobile:flex mobile:min-w-0 mobile:items-center mobile:justify-between mobile:gap-3">
        <span className="inline-flex min-w-0 shrink-0 items-center gap-1.5 text-2xs font-extrabold uppercase tracking-wide text-info" data-testid="quotation-group-deal">
          <Icon name="briefcase" size={13} />
          <span className="truncate">{`งาน ${row.ticketCode ?? `#${row.ticketId}`}`}</span>
          {row.decided ? <StatusBadge tone="neutral">ตัดสินแล้ว</StatusBadge> : null}
        </span>
        {row.ticketId != null ? (
          <Link
            to={`/tickets/${row.ticketId}`}
            aria-label={`เปิดงาน ${row.ticketCode ?? row.ticketId}`}
            className="order-last ml-auto inline-flex min-h-6 shrink-0 items-center text-xs font-bold text-info underline mobile:order-none mobile:ml-0 mobile:min-h-[44px]"
          >
            เปิดงาน →
          </Link>
        ) : null}
      </span>
      <strong className="min-w-0 text-sm font-extrabold leading-snug text-text [overflow-wrap:anywhere] mobile:text-md">
        {row.projectName ?? 'ไม่ระบุโครงการ'}
      </strong>
      <GroupSummary row={row} />
    </span>
  );
}

/** "เวอร์ชันก่อนหน้า N" on a document's in-force row, the v-tag on an opened older version. */
function VersionControls({ row }) {
  if (row.isOlderVersion) {
    return <span className="font-mono text-2xs text-text-muted">{row.versionNo != null ? `v${row.versionNo}` : ''}</span>;
  }
  if (!row.olderCount) return null;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        data-testid="quotation-versions-toggle"
        aria-expanded={row.versionsOpen}
        className={cn(
          'inline-flex min-h-6 items-center gap-1 rounded-full border px-2 text-2xs font-extrabold mobile:min-h-[44px]',
          row.versionsOpen ? 'border-primary bg-primary-bg text-info-dark' : 'border-border-strong bg-surface text-text-secondary hover:bg-surface-hover',
        )}
        onClick={(event) => { event.stopPropagation(); row.onToggleVersions?.(); }}
      >
        {row.versionsOpen ? `ซ่อนเวอร์ชันก่อนหน้า ${row.olderCount}` : `เวอร์ชันก่อนหน้า ${row.olderCount}`}
        <Icon name={row.versionsOpen ? 'chevronUp' : 'chevronDown'} size={10} />
      </button>
      {row.versionNo != null ? <span className="font-mono text-2xs text-text-muted">{`ใช้อยู่: v${row.versionNo}`}</span> : null}
    </span>
  );
}

function GroupIndexCircle({ n }) {
  return (
    <span
      data-testid="quotation-group-index"
      className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-info-bg text-2xs font-bold text-info"
    >
      {n}
    </span>
  );
}

/** "งานยกเลิกแล้ว" / "งานเสียแล้ว" under a row whose job is closed. */
function ClosedJobMark({ row }) {
  const label = closedJobLabel(row);
  return label ? <small className="text-xs font-bold text-warning">{`งาน${label}`}</small> : null;
}

/** The party outcome line a grouped row shows in place of its project name. */
function PartyChipLine({ row }) {
  const chip = partyStatusLabel(row.partyStatus);
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {!row.isOlderVersion ? <RecipientChip role={row.recipientType} /> : null}
      {row.partyStatus && !row.isOlderVersion && isBidRow(row) ? <StatusBadge tone={chip.tone}>{chip.label}</StatusBadge> : null}
      <VersionControls row={row} />
    </span>
  );
}

/**
 * What a quotation row offers (boards QD1 / Q01): เปิดดู for who may not write, แก้ไขร่าง on the owner's draft, สร้างฉบับแก้ไข
 * on an approved one the order has not been confirmed from (the server refuses a revision after that, canReviseDealQuotation),
 * and ดาวน์โหลด (the PDF). `card` is the phone card (two labelled buttons); otherwise the desktop cell (a button and an icon).
 */
function QuotationActions({ row, card = false }) {
  const { user, showToast } = useContext(DocViewerContext);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const writable = canEditDealQuotation(user, row) && !isDealQuotationReadOnlyViewer(user);
  const confirmedOrder = Boolean(row.chainStage) && row.chainStage !== 'AWAITING_ORDER';
  const mode = writable && row.docStatus === 'DRAFT' && !closedJobLabel(row) ? 'draft'
    : writable && canReviseDealQuotation(user, row, confirmedOrder ? { confirmed: true } : undefined) ? 'revise'
      : 'view';
  const grow = card ? 'flex-1' : '';
  async function revise() {
    setBusy(true);
    try {
      const res = await api.dealQuotations.createRevision(row.id, {});
      queryClient.invalidateQueries({ queryKey: ['dealQuotations'] });
      navigate(`/quotations/${res.quotation.id}`);
    } catch (error) {
      showToast?.('error', error.message || 'สร้างฉบับแก้ไขไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  }
  async function download() {
    setBusy(true);
    try {
      downloadBlob(await api.dealQuotations.downloadPdf(row.id), row.number ?? 'quotation', 'pdf');
    } catch (error) {
      showToast?.('error', error.message || 'ดาวน์โหลดไม่สำเร็จ');
    } finally {
      setBusy(false);
    }
  }
  const stop = (event) => event.stopPropagation();
  return (
    <span className={cn('flex gap-1.5', card ? 'gap-2' : 'flex-wrap justify-end')} data-testid="quotation-row-actions" onClick={stop} role="presentation">
      {mode === 'revise' ? (
        <Button variant="secondary" size="sm" className={cn(grow, 'whitespace-nowrap')} disabled={busy} onClick={revise}>
          <Icon name="pencil" size={14} />สร้างฉบับแก้ไข
        </Button>
      ) : (
        <Link to={`/quotations/${row.id}`} className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), grow, 'whitespace-nowrap no-underline')}>
          <Icon name={mode === 'draft' ? 'pencil' : 'eye'} size={14} />{mode === 'draft' ? 'แก้ไขร่าง' : 'เปิดดู'}
        </Link>
      )}
      {card ? (
        <Button variant="secondary" size="sm" className={cn(grow, 'whitespace-nowrap')} disabled={busy} onClick={download}>
          <Icon name="download" size={14} />ดาวน์โหลด
        </Button>
      ) : (
        <Button variant="secondary" size="sm" className="w-8 px-0" disabled={busy} onClick={download} aria-label={`ดาวน์โหลด ${row.number}`} title={`ดาวน์โหลด ${row.number}`}>
          <Icon name="download" size={14} />
        </Button>
      )}
    </span>
  );
}

// `searchTotals`: whether a search may match the printed totals (see hasDigit). `seesRep`: the roles that read other
// people's quotations get a พนักงานขาย column (a sales rep's own list would only repeat their name). `buyerOf(row)`: "ผู้ซื้อ 1 จาก 2"
// for a deal with several buyer quotations, else null.
const makeColumns = (searchTotals, { seesRep = false, buyerOf = () => null } = {}) => [
  {
    key: 'number',
    header: 'เลขที่',
    sortable: true,
    sortAccessor: (row) => numberSortKey(row.number),
    searchAccessor: (row) => (row.isGroup ? `${row.searchText} ${searchTotals ? row.totalsText : ''}` : row.number),
    render: (row) => (row.isGroup ? <GroupRowContent row={row} /> : (
      <span className={cn('inline-flex flex-wrap items-center gap-1.5', row.isOlderVersion && 'pl-4')}>
        <Link to={`/quotations/${row.id}`} className="text-xs text-info underline">
          <code>{row.number}</code>
        </Link>
        {/* The flat view folds a document's versions here; a grouped row shows the same control on its party line. */}
        {!row.inGroup ? <VersionControls row={row} /> : null}
      </span>
    )),
  },
  {
    key: 'customer',
    header: 'ลูกค้า / โครงการ',
    searchAccessor: (row) => (row.isGroup ? `${row.searchText} ${searchTotals ? row.totalsText : ''}` : `${row.customerName ?? ''} ${row.projectName ?? ''} ${row.ticketCode ?? ''}`),
    // <span>, NOT <div>, and that is load-bearing rather than a style preference. styles.css
    // clips on the CELL — `.data-row > td` is `white-space: nowrap; text-overflow: ellipsis` — and
    // its wrap escape hatch only reaches `> strong`, `> small` and `> span`. A <div> child
    // therefore inherits the nowrap and this column cannot absorb any squeeze at all, which is
    // what made it lose 29px at 721px. `flex flex-col` still stacks the two lines: a Tailwind
    // utility beats the escape hatch's `display: block` on layer order (styles.css is
    // `layer(legacy)`), so only the wrapping changes.
    // A grouped row puts the customer and its chips on ONE line (wrapping only when the column is too narrow),
    // with compact badges, so a quotation costs one table line. Desktop only: the phone renders QuotationCard.
    render: (row) => {
      if (row.isGroup) return null;
      const sub = [row.ticketCode ? `งาน ${row.ticketCode}` : null, row.projectName, buyerOf(row)].filter(Boolean).join(' · ');
      return (
        <span className={cn('flex gap-0.5', row.inGroup ? 'flex-row flex-wrap items-center gap-x-2 [&_.status-badge]:min-h-5 [&_.status-badge]:px-2 [&_.status-badge]:py-0 [&_.status-badge]:text-2xs' : 'flex-col')}>
          <span className="flex items-center gap-2 text-sm font-bold">
            {row.inGroup && row.groupContractors > 1 && row.groupIndex && !row.isOlderVersion ? <GroupIndexCircle n={row.groupIndex} /> : null}
            {row.customerName ?? '-'}
          </span>
          {row.inGroup
            ? <PartyChipLine row={row} />
            : sub ? <span className="text-2xs text-text-muted">{sub}</span> : null}
          <ClosedJobMark row={row} />
        </span>
      );
    },
  },
  ...(seesRep ? [{
    key: 'salesRepName',
    header: 'พนักงานขาย',
    searchAccessor: (row) => (row.isGroup ? null : row.salesRepName),
    // Wrapped in a <span> for the same reason as ลูกค้า above: a bare string leaves the cell with no child
    // element, so styles.css's wrap escape hatch has nothing to match and a two-word Thai name is truncated rather
    // than broken across two lines.
    render: (row) => (row.isGroup ? null : <span className="text-xs">{row.salesRepName ?? '-'}</span>),
  }] : []),
  {
    key: 'grandTotal',
    header: 'ยอดรวม',
    align: 'right',
    sortable: true,
    // The amount, so a header click orders by the number the cell prints (a missing total sorts as the lowest).
    sortAccessor: (row) => (row.grandTotal == null || row.grandTotal === '' || !Number.isFinite(Number(row.grandTotal)) ? null : Number(row.grandTotal)),
    searchAccessor: (row) => (row.isGroup || !searchTotals ? null : totalSearchText(row.grandTotal)),
    render: (row) => (row.isGroup ? null : <span className="tabular-nums text-sm font-bold">{formatMoney(row.grandTotal)}</span>),
  },
  {
    key: 'status',
    header: 'สถานะ',
    sortable: true,
    sortAccessor: (row) => (row.isGroup ? null : dealQuotationStatusLabel(row.docStatus).label),
    searchAccessor: (row) => (row.isGroup ? null : row.docStatus),
    render: (row) => {
      if (row.isGroup) return null;
      const status = dealQuotationStatusLabel(row.docStatus);
      return (
        <span className="flex flex-col items-start gap-1 [&>.status-badge]:min-h-5 [&>.status-badge]:px-2 [&>.status-badge]:py-0 [&>.status-badge]:text-2xs">
          <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
          <ApprovalBasisPill quotation={row} />
          <ChainMark stage={row.chainStage} />
        </span>
      );
    },
  },
  {
    // Sales asked for the approval date here, not the document date (2026-11-16). A row nobody has approved
    // shows a dash; its document date is still on the quotation itself. The ช่วงเวลา filter is unchanged and
    // still reads the document date.
    key: 'approvedAt',
    header: 'วันที่อนุมัติ',
    sortable: true,
    // The approval instant itself, not the printed day: two approvals on one day keep their real order, and an
    // unapproved row (no instant) is the lowest, so those rows sit together at one end.
    sortAccessor: (row) => {
      const time = row.approvedAt ? Date.parse(row.approvedAt) : Number.NaN;
      return Number.isNaN(time) ? null : time;
    },
    render: (row) => (row.isGroup ? null : <ApprovedDate row={row} className="text-xs" />),
  },
  { key: 'documents', header: 'เอกสารต่อจากใบเสนอราคานี้', render: (row) => (row.isGroup ? null : <QuotationDocuments row={row} />) },
  { key: 'actions', header: '', align: 'right', render: (row) => (row.isGroup ? null : <QuotationActions row={row} />) },
];

// In the grouped view no column sorts: a sort would tear a deal's rows out from under its header.
// Every row of a group answers a search with the whole group's text, so a match keeps the group whole.
const makeGroupedColumns = (searchTotals, options) => makeColumns(searchTotals, options).map((column) => ({
  ...column,
  sortable: false,
  searchAccessor: (row) => {
    if (row.inGroup) return column.key === 'number' ? `${row.groupSearchText} ${searchTotals ? row.groupTotalsText : ''}` : null;
    return column.searchAccessor ? column.searchAccessor(row) : null;
  },
}));

// One group = header row + member rows read as ONE box. Desktop (<tr>): the header gets a tinted 2px top edge,
// members an inset 4px info rail, the last member a 2px bottom edge. Mobile (<li> cards, gap 10px in
// .record-card-list; boards Q01 / Q04): rows are joined into one box split by hairlines by cancelling that gap with a
// negative margin. The flat list is one box; a group is its own box under a tinted deal header.
const PHONE_FLAT_BOX = 'mobile:-mt-[10px] mobile:rounded-none mobile:border-0 mobile:border-t mobile:border-border mobile:p-4 mobile:first:mt-0 mobile:first:rounded-t-md mobile:first:border-t-0 mobile:last:rounded-b-md';
export function quotationRowClassName(row) {
  if (row.isGroup) {
    return 'py-1.5 bg-info-bg-alt [&>td:first-child]:col-span-full [&>td:not(:first-child)]:hidden border-t-2 border-t-info-border mobile:mt-0 mobile:rounded-b-none mobile:border mobile:border-border mobile:bg-surface-subtle mobile:p-4';
  }
  const dim = row.partyStatus === 'NOT_AWARDED' ? 'opacity-60' : row.isOlderVersion ? 'bg-surface-muted text-text-muted' : '';
  if (!row.inGroup) return cn(dim, PHONE_FLAT_BOX);
  return cn(
    dim,
    'py-1.5 shadow-[inset_4px_0_0_var(--color-info)]',
    // A page boundary can split a group: the first card on a page drops the pull-up, the last closes its corners.
    'mobile:-mt-[10px] mobile:rounded-none mobile:border-0 mobile:border-x mobile:border-t mobile:border-border mobile:p-4 mobile:shadow-none mobile:first:mt-0',
    row.groupLast ? 'border-b-2 border-b-info-border mobile:rounded-b-md mobile:border-b' : '',
  );
}

function QuotationCard({ row, seesRep = false }) {
  if (row.isGroup) return <GroupRowContent row={row} />;
  const status = dealQuotationStatusLabel(row.docStatus);
  const sub = [row.ticketCode ? `งาน ${row.ticketCode}` : null, row.projectName].filter(Boolean).join(' · ');
  const dateLine = [quotationDateLine(row), seesRep ? row.salesRepName : null].filter(Boolean).join(' · ');
  const body = (
    <>
      <div className="flex min-w-0 items-start justify-between gap-3">
        <Link to={`/quotations/${row.id}`} className="min-w-0 truncate text-sm font-bold text-text no-underline" onClick={(event) => event.stopPropagation()}>
          <code>{row.number}</code>
        </Link>
        <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
          <ApprovalBasisPill quotation={row} />
          <ChainMark stage={row.chainStage} />
        </span>
      </div>
      <strong className="min-w-0 text-md leading-snug font-extrabold text-text [overflow-wrap:anywhere]">
        {row.customerName ?? '-'}
      </strong>
      {row.inGroup
        ? <PartyChipLine row={row} />
        : sub ? <small className="min-w-0 text-xs text-text-muted [overflow-wrap:anywhere]">{sub}</small> : null}
      <ClosedJobMark row={row} />
      {!row.inGroup ? <VersionControls row={row} /> : null}
      {dateLine ? <small className="min-w-0 text-xs text-text-muted" data-testid="quotation-date-line">{dateLine}</small> : null}
      <span className="flex items-baseline justify-between gap-3">
        <span className="text-sm text-text-muted">ยอดรวม</span>
        <span className="tabular-nums text-md font-extrabold text-text">{formatMoney(row.grandTotal)}</span>
      </span>
      <QuotationDocuments row={row} card />
      <QuotationActions row={row} card />
    </>
  );
  if (!row.inGroup) return <div className="flex min-w-0 flex-col gap-2">{body}</div>;
  return (
    <div className="flex min-w-0 gap-3">
      {row.groupContractors > 1 && row.groupIndex && !row.isOlderVersion ? <GroupIndexCircle n={row.groupIndex} /> : null}
      <div className="flex min-w-0 flex-1 flex-col gap-2">{body}</div>
    </div>
  );
}

const DOC_TABS = [
  { key: 'quotation', label: 'ใบเสนอราคา' },
  { key: 'deposit', label: 'ใบแจ้งมัดจำ' },
  { key: 'remaining', label: 'ใบแจ้งหนี้ส่วนที่เหลือ', phoneLabel: 'ใบแจ้งหนี้ที่เหลือ' },
];

/** "ผู้ซื้อ 1 จาก 2": where a bidder quotation sits among its deal's buyers, for a deal with more than one (board QD1). */
function buyerPositionOf(rows) {
  const byTicket = new Map();
  for (const row of rows) {
    if (row.ticketId == null || !isBidRow(row)) continue;
    const key = row.partyId ?? `quotation-${row.id}`;
    if (!byTicket.has(row.ticketId)) byTicket.set(row.ticketId, new Map());
    const parties = byTicket.get(row.ticketId);
    parties.set(key, parties.get(key) === true || row.partyHeadline === true);
  }
  return (row) => {
    const parties = byTicket.get(row.ticketId);
    if (!parties || parties.size < 2 || !isBidRow(row)) return null;
    // ยอดหลัก party first, then in the order the server sent them (as the grouped view numbers them)
    const order = [...parties.entries()].sort((a, b) => Number(b[1]) - Number(a[1])).map(([key]) => key);
    return `ผู้ซื้อ ${order.indexOf(row.partyId ?? `quotation-${row.id}`) + 1} จาก ${order.length}`;
  };
}

/** The ใบเสนอราคา tab: the status tabs, filters and the list. */
function QuotationsTab({ user }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const isMobile = useIsMobile();
  const docViewer = useContext(DocViewerContext);
  // The active tab lives in the URL (`?status=`), not in component state, so a tab is linkable,
  // survives a refresh and a back button, and an approver can paste "the รออนุมัติ queue" to a
  // colleague. An ABSENT param means "this role's default tab"; an unrecognised one falls back to
  // the same, rather than rendering an empty list for a typo'd or retired key.
  const requestedKey = searchParams.get('status');
  const activeTab = dealQuotationStatusTab(requestedKey)
    ?? dealQuotationStatusTab(defaultDealQuotationStatusTab(user))
    ?? DEAL_QUOTATION_STATUS_TABS[0];

  function selectTab(key) {
    // ALWAYS writes the key, ทั้งหมด included. Clearing the param instead would mean "the role default" — so an
    // approver clicking ทั้งหมด would silently bounce straight back to รออนุมัติ, making that tab unreachable for
    // exactly the role that has a default other than it.
    setSearchParams({ status: key }, { replace: true });
  }

  const listQuery = useQuery({
    queryKey: queryKeys.dealQuotationsList(activeTab.params),
    queryFn: () => api.dealQuotations.list(activeTab.params).then((r) => r.items ?? []),
  });
  const rows = useMemo(() => listQuery.data ?? [], [listQuery.data]);

  // Rep filter: only sales_manager/ceo see every deal on this list, so only they get a "filter by
  // พนักงานขาย" control; everyone else's rows are already scoped to their own deals server-side.
  // Options are derived from the CURRENT rows (quotationMeta.js's doc explains why), so switching
  // status tabs can shrink the option set out from under a previously-picked value; the
  // `repOptions.some(...)` fallback below keeps a stale repFilter from silently hiding every row.
  // The อีเมลลูกค้า filter is not a scope question, so EVERY role gets it.
  const seesAll = dealQuotationListSeesAll(user);
  const repOptions = useMemo(() => (seesAll ? dealQuotationRepOptions(rows) : []), [seesAll, rows]);
  const [repFilter, setRepFilter] = useState('');
  const [amountFilter, setAmountFilter] = useState('');
  const [emailFilter, setEmailFilter] = useState('');
  // Opens on this quarter (spec 0036); a search reads every period.
  const [periodFilter, setPeriodFilter] = useState(DEAL_QUOTATION_DEFAULT_PERIOD);
  // The extra filters fold behind one button at every width, so the list opens on the document tabs, chips and search (RV4).
  const [showFilters, setShowFilters] = useState(false);
  // The search text lives here (DataTable's controlled search) so the columns can tell whether it holds a digit.
  const [searchText, setSearchText] = useState('');
  const searching = searchText.trim() !== '';
  const effectivePeriod = searching ? '' : periodFilter;
  // On ทั้งหมด the cancelled documents leave the list for one line under it; a search still finds them.
  const foldCancelled = activeTab.key === 'all' && !searching;
  const effectiveRepFilter = seesAll && repOptions.some((option) => option.id === repFilter) ? repFilter : '';
  const effectiveAmountFilter = seesAll ? amountFilter : '';
  const filteredRows = useMemo(
    () => filterDealQuotationRows(rows, { repId: effectiveRepFilter, amount: effectiveAmountFilter, email: emailFilter, period: effectivePeriod }),
    [rows, effectiveRepFilter, effectiveAmountFilter, emailFilter, effectivePeriod],
  );
  // By DOCUMENT: one whose latest version is cancelled leaves with all its versions, so an older version never
  // stands in as the row of a cancelled document.
  const cancelledDocs = useMemo(() => {
    const latest = new Map();
    for (const row of sortQuotationRowsByNumber(filteredRows)) {
      const key = dealQuotationDocKey(row);
      if (!latest.has(key)) latest.set(key, row.docStatus);
    }
    return new Set([...latest].filter(([, status]) => status === 'CANCELLED').map(([key]) => key));
  }, [filteredRows]);
  const listedRows = useMemo(
    () => (foldCancelled ? filteredRows.filter((row) => !cancelledDocs.has(dealQuotationDocKey(row))) : filteredRows),
    [foldCancelled, filteredRows, cancelledDocs],
  );
  const cancelledCount = foldCancelled ? cancelledDocs.size : 0;
  // What the quarter default leaves out (finished before this quarter): one line under the list opens every period.
  const earlierCount = useMemo(
    () => (effectivePeriod === DEAL_QUOTATION_DEFAULT_PERIOD
      ? filterDealQuotationRows(rows, { repId: effectiveRepFilter, amount: effectiveAmountFilter, email: emailFilter }).length - filteredRows.length
      : 0),
    [rows, effectiveRepFilter, effectiveAmountFilter, emailFilter, effectivePeriod, filteredRows],
  );

  // The filters sit in a plain row ABOVE DataTable's own search input (see the JSX below, shared by
  // every breakpoint), so column headers stay plain text at every width and `columns` does not
  // diverge by role.
  // One row per document: older versions are folded (spec 0036); this Set holds the documents the rep opened.
  const [openedVersions, setOpenedVersions] = useState(() => new Set());
  const toggleVersions = (docKey) => setOpenedVersions((current) => {
    const next = new Set(current);
    if (!next.delete(docKey)) next.add(docKey);
    return next;
  });
  // Flat by number is the default (sales request 2026-11-16); the grouped view is the user's own remembered choice.
  const [view, setView] = useState(() => readQuotationListView(user?.id));
  const grouped = view === 'grouped';
  function chooseView(next) {
    setView(next);
    writeQuotationListView(user?.id, next);
  }
  const searchTotals = hasDigit(searchText);
  const buyerOf = useMemo(() => buyerPositionOf(rows), [rows]);
  const columns = useMemo(
    () => (grouped ? makeGroupedColumns(searchTotals, { seesRep: seesAll, buyerOf }) : makeColumns(searchTotals, { seesRep: seesAll, buyerOf })),
    [grouped, searchTotals, seesAll, buyerOf],
  );
  const tableRows = useMemo(
    () => (grouped
      ? groupQuotationRows(listedRows, { opened: openedVersions, onToggleVersions: toggleVersions })
      : foldQuotationVersions(listedRows, { opened: openedVersions, onToggleVersions: toggleVersions })),
    [grouped, listedRows, openedVersions],
  );
  // The footer's "(กรองจาก M)" denominator: the same grouping and the same folded versions, unfiltered, so
  // folding a document's versions does not read as a filter.
  const unfilteredTotal = useMemo(
    () => (grouped
      ? groupQuotationRows(rows, { opened: openedVersions }).length
      : foldQuotationVersions(rows, { opened: openedVersions }).length),
    [grouped, rows, openedVersions],
  );
  // A deal has ONE deposit notice, for one of its quotations: the other quotations' rows name which.
  const noticeQuotationOf = useMemo(() => {
    const map = new Map();
    for (const row of rows) if (row.documents?.depositNotice?.forThisQuotation) map.set(row.ticketId, row.number);
    return map;
  }, [rows]);
  const docViewerWithNotice = useMemo(() => ({ ...docViewer, noticeQuotationOf }), [docViewer, noticeQuotationOf]);

  // One request for all five tab counts, scoped server-side exactly like the list itself. Counts are advisory
  // chrome: a failed or in-flight counts call renders the tabs with NO number rather than blocking the list or
  // showing a zero that would read as "nothing here".
  // The quarter default keeps every quotation still being worked on, which a date cut on the server would drop, so
  // its counts stay whole (all periods); the other periods are a plain date cut and count the same way.
  const periodFrom = periodFilter && periodFilter !== DEAL_QUOTATION_DEFAULT_PERIOD
    ? dealQuotationPeriodStart(periodFilter, bangkokTodayIso()) : '';
  const countsQuery = useQuery({
    queryKey: queryKeys.dealQuotationCounts(periodFrom || undefined),
    // The BARE DealQuotationCountsDto: DealQuotationController#counts returns the record with no
    // envelope. No `r?.counts ?? r` tolerance, so a disagreement between the controller, hrApi's
    // comment and the mock surfaces in the contract test and the mock shape test.
    queryFn: () => api.dealQuotations.counts(periodFrom ? { from: periodFrom } : undefined).then((r) => r ?? null),
  });
  const counts = countsQuery.data ?? null;

  const viewToggle = (
    <div className="ml-auto flex flex-col gap-1 mobile:ml-0 mobile:w-full" role="group" aria-label="มุมมองรายการ">
      <span className="text-2xs font-extrabold uppercase tracking-wide text-text-muted mobile:hidden">มุมมอง</span>
      <div className="inline-flex overflow-hidden rounded border border-border mobile:gap-2 mobile:overflow-visible mobile:border-0">
        {LIST_VIEW_OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={view === option.value}
            onClick={() => chooseView(option.value)}
            className={cn(
              'h-8 mobile:min-h-[44px] mobile:flex-1 mobile:rounded-md mobile:border mobile:border-border cursor-pointer border-l border-border px-3 text-xs font-bold first:border-l-0 mobile:first:border-l focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary mobile:text-sm',
              view === option.value ? 'bg-primary/10 text-primary mobile:border-primary' : 'bg-surface text-text hover:bg-surface-hover',
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );

  // `role="tablist"` rather than a bare row of buttons: these ARE tabs over one list, and arrow-key semantics plus
  // aria-selected is what a screen reader needs to say so. A chip with no documents is left out (RV4); the active one
  // and ทั้งหมด stay. On a desktop they share the search row (at most two control rows above the first document).
  const activeFilterCount = [effectiveRepFilter, effectiveAmountFilter, emailFilter,
    periodFilter !== DEAL_QUOTATION_DEFAULT_PERIOD ? periodFilter || 'all' : ''].filter(Boolean).length;
  const statusChips = (
    <>
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="สถานะใบเสนอราคา">
        {DEAL_QUOTATION_STATUS_TABS.map((tab) => {
          const active = activeTab.key === tab.key;
          // On the quarter default the server's all-period number is true only for the two queues of work to do.
          const wholeCount = periodFilter !== DEAL_QUOTATION_DEFAULT_PERIOD || tab.key === 'PENDING_APPROVAL' || tab.key === 'NEEDS_REWORK';
          // The open tab counts its own documents instead.
          const count = wholeCount ? counts?.[tab.countKey]
            : active && !listQuery.isLoading ? tableRows.filter((r) => !r.isGroup && !r.isOlderVersion).length : undefined;
          if (!active && tab.key !== 'all' && counts?.[tab.countKey] === 0) return null;
          // ยกเลิก is reached from the line under the list (spec 0036), so it is a chip only while it is open.
          if (!active && tab.key === 'CANCELLED') return null;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls="quotation-list-panel"
              className={cn(
                'inline-flex min-h-8 mobile:min-h-[44px] items-center gap-1.5 rounded-full border px-3 text-xs mobile:text-sm font-bold',
                active ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-surface hover:bg-surface-hover',
              )}
              onClick={() => selectTab(tab.key)}
            >
              {tab.label}
              {Number.isFinite(count) ? (
                <span className={`tabular-nums rounded-full px-1.5 text-2xs mobile:bg-transparent mobile:px-0 mobile:text-sm ${active ? 'bg-primary/15' : 'bg-surface-subtle text-text-muted mobile:text-inherit'}`}>
                  {count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        aria-expanded={showFilters}
        onClick={() => setShowFilters((open) => !open)}
        className="inline-flex min-h-8 mobile:min-h-[44px] cursor-pointer items-center gap-1 rounded-full border border-border bg-surface px-3 text-xs mobile:text-sm font-bold"
      >
        {activeFilterCount ? `ตัวกรอง (${activeFilterCount})` : 'ตัวกรอง'}
        <Icon name={showFilters ? 'chevronUp' : 'chevronDown'} size={12} />
      </button>
    </>
  );

  return (
    <DocViewerContext.Provider value={docViewerWithNotice}>
      {isMobile ? <div className="flex flex-wrap items-center gap-2">{statusChips}</div> : null}
      <div id="quotation-list-panel" role="tabpanel">
        {/* Filter row: พนักงานขาย/ยอดรวม for see-all roles (sales_manager/ceo), อีเมลลูกค้า for everyone -- moved OUT of the
            column headers and rendered here, above DataTable's own
            search input (which renders inside `data-table-toolbar`), at every breakpoint. Not
            via DataTable's `toolbarExtra`: that prop renders INLINE alongside the search field in
            the same flex-wrap row, so on a narrow viewport it wraps BELOW the search box only
            because it comes second in DOM order, not clearly above it the way this block is.
            Compact, content-sized selects (not full-width) — this is a filter chip row, not a
            form — wrapping onto a second line on a narrow screen instead of stretching full width.
            44px touch target restored under `mobile:` even though the box itself stays small. */}
        <div className={cn('mb-3 flex flex-wrap items-end gap-3', !showFilters && 'hidden')}>
          {seesAll ? (
            <>
              {repOptions.length > 0 ? (
                <label className="flex flex-col gap-1">
                  <span className="text-2xs font-extrabold uppercase tracking-wide text-text-muted">พนักงานขาย</span>
                  <select
                    value={effectiveRepFilter}
                    onChange={(event) => setRepFilter(event.target.value)}
                    aria-label="กรองตามพนักงานขาย"
                    className="h-8 mobile:min-h-[44px] w-auto rounded border border-border bg-surface px-2 text-xs text-text"
                  >
                    <option value="">ทั้งหมด</option>
                    {repOptions.map((option) => (
                      <option key={option.id} value={option.id}>{option.name}</option>
                    ))}
                  </select>
                </label>
              ) : null}
              <label className="flex flex-col gap-1">
                <span className="text-2xs font-extrabold uppercase tracking-wide text-text-muted">ยอดรวม</span>
                <select
                  value={effectiveAmountFilter}
                  onChange={(event) => setAmountFilter(event.target.value)}
                  aria-label="กรองตามยอดรวม"
                  className="h-8 mobile:min-h-[44px] w-auto rounded border border-border bg-surface px-2 text-xs text-text"
                >
                  <option value="">ทั้งหมด</option>
                  {DEAL_QUOTATION_AMOUNT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>
            </>
          ) : null}
          <label className="flex flex-col gap-1">
            <span className="text-2xs font-extrabold uppercase tracking-wide text-text-muted">อีเมลลูกค้า</span>
            <select
              value={emailFilter}
              onChange={(event) => setEmailFilter(event.target.value)}
              aria-label="กรองตามอีเมลลูกค้า"
              className="h-8 mobile:min-h-[44px] w-auto rounded border border-border bg-surface px-2 text-xs text-text"
            >
              <option value="">ทั้งหมด</option>
              {DEAL_QUOTATION_EMAIL_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-2xs font-extrabold uppercase tracking-wide text-text-muted">ช่วงเวลา</span>
            <select
              value={periodFilter}
              onChange={(event) => setPeriodFilter(event.target.value)}
              aria-label="กรองตามช่วงเวลา"
              className="h-8 mobile:min-h-[44px] w-auto rounded border border-border bg-surface px-2 text-xs text-text"
            >
              {DEAL_QUOTATION_PERIOD_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          {/* Pushed to the row's end on a wide screen; on a phone it moves under the search box (board Q01). */}
          {isMobile ? null : viewToggle}
        </div>
        {isReadOnlyViewer(user) ? <ReadOnlyBanner className="mb-3" /> : null}

        <DataTable
          columns={columns}
          searchValue={searchText}
          onSearchChange={setSearchText}
          rows={tableRows}
          // Group rows count as rows in the footer, so the "(กรองจาก M)" denominator counts them too.
          unfilteredTotal={unfilteredTotal}
          getRowKey={(row) => row.id}
          gridClassName={seesAll ? LIST_TABLE_GRID_REP : LIST_TABLE_GRID}
          rowClassName={quotationRowClassName}
          mobileCard={(row) => <QuotationCard row={row} seesRep={seesAll} />}
          mobileSkeleton={<DocCardSkeleton />}
          toolbarExtra={isMobile ? viewToggle : <div className="flex flex-wrap items-center gap-2">{statusChips}</div>}
          searchable
          searchPlaceholder="ค้นหาลูกค้า / โครงการ / เลขที่เอกสาร"
          // The filters render outside DataTable and are always visible regardless of this flag, as
          // is DataTable's own search box. What this keeps is the COLUMN HEADER ROW when a filter
          // narrows the list to zero rows, so the table keeps its shape under the empty-state line.
          // See-all roles always; everyone else only while their email filter is set, so a rep with
          // genuinely no quotations still gets the plain empty-state panel.
          retainHeaderWhenEmpty={seesAll || emailFilter !== '' || periodFilter !== ''}
          loading={listQuery.isLoading}
          hideSinglePage={isMobile}
          // `?page=` keeps the page across opening a quotation and pressing back; a tab change drops it.
          page={Math.floor(Number(searchParams.get('page'))) || 1}
          onPageChange={(next) => setSearchParams((prev) => {
            const params = new URLSearchParams(prev);
            if (next > 1) params.set('page', String(next)); else params.delete('page');
            return params;
          }, { replace: true })}
          emptyState={{ icon: 'fileText', title: 'ไม่มีใบเสนอราคาในเงื่อนไขนี้' }}
        />
        {earlierCount > 0 ? (
          <button
            type="button"
            data-testid="quotation-earlier-line"
            onClick={() => setPeriodFilter('')}
            className="mt-3 flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 rounded-md border border-dashed border-border bg-surface px-4 text-left text-sm font-bold text-text-secondary hover:bg-surface-hover"
          >
            <span>{`จบก่อนไตรมาสนี้ ${earlierCount} ใบ · ดูทุกช่วงเวลา`}</span>
            <Icon name="chevronRight" size={14} />
          </button>
        ) : null}
        {cancelledCount > 0 ? (
          <button
            type="button"
            data-testid="quotation-cancelled-line"
            onClick={() => selectTab('CANCELLED')}
            className="mt-3 flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 rounded-md border border-dashed border-border bg-surface px-4 text-left text-sm font-bold text-text-secondary hover:bg-surface-hover"
          >
            <span>{`ยกเลิกแล้ว ${cancelledCount} ใบ`}</span>
            <Icon name="chevronRight" size={14} />
          </button>
        ) : null}
      </div>
    </DocViewerContext.Provider>
  );
}

const isReadOnlyViewer = (user) => isDealQuotationReadOnlyViewer(user);

/**
 * เอกสารขาย (the /quotations route): the quotation list and, beside it, the deposit notices and remaining invoices made
 * from quotations. Route-guarded by ROLE_PERMISSIONS.canViewDealQuotations; see
 * app/permissions.js PATH_GUARDS for '/quotations'. `sales` receives only its own deals'
 * quotations already scoped server-side (see dealQuotations.list's doc comment) -- this page adds
 * no client-side ownership filter.
 */
export function QuotationListPage({ user, showToast }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // ขอออกใบกำกับ / ส่งของ: pick a deal (a sheet), or make a new one for work ordered before the portal.
  const [picking, setPicking] = useState(false);
  const [creating, setCreating] = useState(false);
  // The step 11 write rule (TicketService.canWriteDeliveryRounds), so the button never leads to a 403.
  const canRequestInvoice = user?.role === 'sales' || holdsAllSalesDocumentsGrant(user);
  const createDeal = useMutation({
    mutationFn: (payload) => api.tickets.create(payload),
    onSuccess: (response) => {
      queryClient.invalidateQueries({ queryKey: ['tickets'] });
      const id = response?.ticket?.summary?.id;
      if (id != null) navigate(`/tickets/${id}?tab=ship&request=open`);
    },
  });
  const isApprover = canApproveDealQuotation(user);

  const [searchParams, setSearchParams] = useSearchParams();
  const hasLists = canSeeDealDocumentLists(user);
  // ?doc= picks the document tab; absent or unknown = ใบเสนอราคา. The quotation tab keeps its own ?status=.
  const requestedDoc = searchParams.get('doc');
  const doc = hasLists && DOC_TABS.some((tab) => tab.key === requestedDoc) ? requestedDoc : 'quotation';
  function selectDoc(key) {
    setSearchParams(key === 'quotation' ? {} : { doc: key }, { replace: true });
  }
  // ?view=finance&fin= opens the การเงิน level (account, CEO, Sales Support); anyone else always gets the documents.
  const canFinance = hasLists && canViewSalesFinance(user);
  const view = canFinance && searchParams.get('view') === 'finance' ? 'finance' : 'docs';
  const requestedFin = searchParams.get('fin');
  const fin = FIN_TABS.some((tab) => tab.key === requestedFin) ? requestedFin : 'slips';
  const selectView = (next) => setSearchParams(next === 'finance' ? { view: 'finance' } : {}, { replace: true });
  const selectFin = (key) => setSearchParams({ view: 'finance', fin: key }, { replace: true });
  const viewToggle = canFinance ? <FinanceToggle view={view} onChange={selectView} /> : null;
  // Advisory counts for the tab labels (a failed call just leaves the number off). The quotation count shares its
  // cache entry with QuotationsTab's own counts call when no period filter is set.
  const quotationCounts = useQuery({ queryKey: queryKeys.dealQuotationCounts(undefined), queryFn: () => api.dealQuotations.counts().then((r) => r ?? null) }).data;
  const quotationCount = quotationCounts?.all;
  const depositCount = useQuery({ queryKey: queryKeys.depositNoticeCounts(), queryFn: () => api.depositNotices.counts(), enabled: hasLists }).data?.all;
  const remainingCount = useQuery({ queryKey: queryKeys.remainingInvoiceCounts(), queryFn: () => api.storedRemainingInvoices.counts(), enabled: hasLists }).data?.all;
  const docCounts = { quotation: quotationCount, deposit: depositCount, remaining: remainingCount };
  // The deposit list shares its cache entry with the ใบแจ้งมัดจำ tab; here it only says which notices have their money in.
  const depositList = useQuery({ ...depositNoticeListQuery, enabled: hasLists && doc === 'quotation' }).data;
  const receivedNoticeIds = useMemo(
    () => (depositList ? new Set(depositList.rows.filter((r) => r.moneyReceived === true).map((r) => r.id)) : null),
    [depositList],
  );
  const docViewer = useMemo(() => ({ user, showToast, receivedNoticeIds, noticeQuotationOf: null }), [user, showToast, receivedNoticeIds]);
  const pendingApproval = quotationCounts?.pendingApproval;
  // รีเฟรช reloads whichever tab is showing, and its count.
  function refresh() {
    const keys = {
      quotation: [['dealQuotations']],
      deposit: [['depositNotices', 'list'], ['depositNotices', 'counts']],
      remaining: [['remainingInvoices']],
    }[doc];
    keys.forEach((queryKey) => queryClient.invalidateQueries({ queryKey }));
  }

  // Phone (boards Q01-Q13, M03): the header bar is the title, with one + ; ขอออกใบกำกับ is pinned above the tabs.
  const isMobile = useIsMobile();
  const canCreate = canCreateDealQuotationStandalone(user);
  const requestInvoice = canRequestInvoice ? (
    <Button type="button" variant="secondary" size={isMobile ? undefined : 'sm'} data-testid="request-invoice-button" onClick={() => setPicking(true)}>
      {isMobile ? <Icon name="truck" size={18} /> : null}
      ขอออกใบกำกับ / ส่งของ
    </Button>
  ) : null;
  // Slips left the top menu for Sales Support and the manager (RV7), so เอกสารขาย links to them on every width.
  const slipsLink = isSalesSupport(user) || user?.role === 'sales_manager' ? (
    <Link to="/payment-slips" className={cn(buttonVariants({ variant: 'secondary', size: isMobile ? undefined : 'sm' }))}>แนบสลิป</Link>
  ) : null;

  return (
    <PageStack>
      {isMobile ? (
        <>
          <PhoneHeader
            title="เอกสารขาย"
            // เอกสารขาย is the rep's own tab; every other role opens it from เมนู (board Q13).
            back={user?.role === 'sales' ? undefined : { to: '/menu', label: 'เมนู' }}
            action={canCreate ? (
              <Link to="/quotations/new" aria-label="สร้างใบเสนอราคา" className={buttonVariants({ variant: 'icon' })}>
                <Icon name="plus" size={22} />
              </Link>
            ) : undefined}
          />
          {requestInvoice || slipsLink ? <PhoneActionBar>{requestInvoice}{slipsLink}</PhoneActionBar> : null}
        </>
      ) : (
      <PageHeader
        title="เอกสารขาย"
        // "ของคุณ" is only true for the rep whose own rows these are. import/account are read-only
        // viewers of OTHER people's quotations (isDealQuotationReadOnlyViewer), so the possessive
        // would be wrong for them: a third branch rather than a reworded second one, because the
        // approver line is right as it stands.
        subtitle={isApprover
          ? 'เอกสารที่รออนุมัติ และเอกสารทั้งหมด'
          : isDealQuotationReadOnlyViewer(user)
            ? 'เอกสารขายทั้งหมด (ดูอย่างเดียว)'
            : 'ใบเสนอราคา ใบแจ้งมัดจำ และใบแจ้งหนี้ส่วนที่เหลือของคุณ แก้ไขได้ทุกฉบับจากหน้านี้'}
        actions={(
          <>
            {requestInvoice}
            {slipsLink}
            {canCreate ? (
              // The entry point into /quotations/new with no ?ticket=: the same role-only gate the
              // editor page checks before rendering DealCustomerCard for that URL, so this link and
              // the page it leads to never disagree about who may land there.
              <Link to="/quotations/new" className={cn(buttonVariants({ variant: 'primary', size: 'sm' }))}>
                <Icon name="plus" size={14} />
                สร้างใบเสนอราคา
              </Link>
            ) : null}
            <Button
              type="button"
              variant="icon"
              onClick={refresh}
              title="รีเฟรช"
              aria-label="รีเฟรช"
            >
              <Icon name="refresh" />
            </Button>
          </>
        )}
      />
      )}

      {view === 'finance' ? <SalesFinance user={user} fin={fin} onFin={selectFin} toggle={viewToggle} showToast={showToast} /> : null}
      {hasLists && view === 'docs' ? (
        <div className={cn(canFinance && !isMobile && 'flex flex-wrap items-center justify-between gap-3 border-b border-border', canFinance && isMobile && 'grid gap-2')}>
        {canFinance && isMobile ? viewToggle : null}
        <div role="tablist" aria-label="ประเภทเอกสาร" className={cn('flex gap-1 mobile:grid mobile:grid-flow-col mobile:auto-cols-fr mobile:gap-0', !(canFinance && !isMobile) && 'border-b border-border')}>
          {DOC_TABS.filter((tab) => tab.key === 'quotation' || tab.key === doc || docCounts[tab.key] !== 0).map((tab) => {
            const active = doc === tab.key;
            const count = docCounts[tab.key];
            // Approvers' ใบเสนอราคา tab carries the queue waiting on them instead of the total (board Q13).
            const queue = tab.key === 'quotation' && isApprover && pendingApproval > 0;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                id={`doc-tab-${tab.key}`}
                aria-selected={active}
                aria-controls="sales-docs-panel"
                aria-label={Number.isFinite(count) ? `${tab.label} ${count}` : tab.label}
                className={cn(
                  '-mb-px inline-flex min-h-11 cursor-pointer items-center gap-2 border-0 border-b-[3px] border-solid bg-transparent px-4 text-[15px] font-bold',
                  'mobile:flex mobile:flex-col mobile:justify-center mobile:gap-0.5 mobile:border-b-2 mobile:px-1 mobile:text-sm',
                  active ? 'border-b-primary text-primary' : 'border-b-transparent text-text-muted hover:text-text',
                )}
                onClick={() => selectDoc(tab.key)}
              >
                {tab.phoneLabel ? (
                  <>
                    <span className="mobile:hidden">{tab.label}</span>
                    <span aria-hidden="true" className="hidden mobile:inline">{tab.phoneLabel}</span>
                  </>
                ) : <span>{tab.label}</span>}
                {queue ? (
                  <StatusBadge tone="warning">{`รออนุมัติ ${pendingApproval}`}</StatusBadge>
                ) : Number.isFinite(count) ? (
                  <span className="tabular-nums rounded-full bg-surface-subtle px-1.5 text-2xs text-text-muted mobile:bg-transparent mobile:px-0 mobile:text-xs mobile:font-normal">{count}</span>
                ) : null}
              </button>
            );
          })}
        </div>
        {canFinance && !isMobile ? viewToggle : null}
        </div>
      ) : null}
      {view === 'docs' ? (
      <div id="sales-docs-panel" role="tabpanel" aria-labelledby={hasLists ? `doc-tab-${doc}` : undefined}>
        <DocViewerContext.Provider value={docViewer}>
          {doc === 'quotation' ? <QuotationsTab user={user} /> : <DealDocumentList key={doc} kind={doc} user={user} onGoToQuotations={() => selectDoc('quotation')} />}
        </DocViewerContext.Provider>
      </div>
      ) : null}
      {picking ? (
        <DealPickSheet onClose={() => setPicking(false)} onCreateNew={() => { setPicking(false); setCreating(true); }} />
      ) : null}
      {creating ? (
        <TicketCreateModal
          user={user}
          initialStartStage="PROCUREMENT"
          onClose={() => setCreating(false)}
          onSubmit={(payload) => createDeal.mutateAsync(payload)}
        />
      ) : null}
    </PageStack>
  );
}
