import { Fragment, useState } from 'react';
import { flushSync } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button, buttonVariants } from '../../components/common/Button.jsx';
import {
  DeskCrumb, DeskDl, DeskHead, DeskPanel, DeskTag, deskCols, deskFoot, deskPage, deskStack, deskTable,
} from '../../components/common/desk.jsx';
import { EmptyState } from '../../components/common/EmptyState.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { PageStack, Panel } from '../../components/common/Layout.jsx';
import { SkeletonText } from '../../components/common/Skeleton.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import {
  PHONE_BTN, PHONE_PAD, PILL_TONE, PhoneCard, PhoneKv, PhonePill, PhoneRow, PhoneSection,
} from '../../components/common/phone.jsx';
import { PhoneActionBar, PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { useIsDesktop, useIsMobile } from '../../hooks/useIsMobile.js';
import {
  dealLifecycleLabel, dealStageLabel, formatThaiDate, fulfilmentStatusLabel,
} from '../../utils/format.js';
import { cn } from '../../utils/cn.js';
import { ImportStatusStrip } from '../importProgress/ImportStatusStrip.jsx';
import { importStepIndex, importStepMeta } from '../importProgress/importSteps.js';
import { attachTypeLabel } from '../tickets/dealTrackingMeta.js';
import { DealAttachmentsPanel } from '../tickets/DealAttachmentsPanel.jsx';
import { ImportRequestFactoryCard } from '../tickets/ImportRequestFactoryCard.jsx';
import { IMPORT_ACTION_LABELS, nextImportAction } from '../tickets/importActions.js';
import { runsImportSteps } from '../../app/permissions.js';
import { CodeRequestLines } from './CodeRequestLines.jsx';

const CODE_ONLY_FILES = 'งานนี้เปิดให้ฝ่ายนำเข้าใส่รหัสสินค้าเท่านั้น ไฟล์แนบจะเปิดดูได้เมื่องานถึงขั้นนำเข้า';
const CODE_ONLY_COMMENTS = 'ส่งความคิดเห็นได้เมื่องานถึงขั้นนำเข้า';

const NOOP = () => {};
// Quietens the supporting panels' titles so the factory tracker keeps the only full-size heading.
const QUIET_TITLES = '[&_h2]:text-md [&_h2]:text-text-secondary';
// Desktop panel header with the board's tighter bottom padding.
const PH = '[&>div:first-child]:pb-3';
const LINK_BTN = 'cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-sm font-bold text-link';

/** The LEGACY deal-level transitions import performs on this page (issue IR, mark IR sent, shipping, goods
 * received). `markIrSent` is here too: /fulfilment's legacy section only links back to this page, so without
 * it a legacy deal at IR_ISSUED could not advance anywhere. */
const LEGACY_ACTIONS = {
  // A deal whose IR went out the legacy one-shot way (no per-factory rows) has nowhere else to advance from
  // IR_ISSUED: /fulfilment's legacy section only links back to this page.
  markIrSent: {
    call: (ticketId) => api.tickets.markIrSent(ticketId),
    toast: 'ส่งคำขอนำเข้าแล้ว',
  },
  markShipping: {
    call: (ticketId) => api.tickets.markShipping(ticketId),
    toast: 'สินค้าอยู่ระหว่างขนส่ง',
  },
  markGoodsReceived: {
    call: (ticketId) => api.tickets.markGoodsReceived(ticketId),
    toast: 'รับสินค้าแล้ว',
  },
};

const NO_IR_TEXT = 'งานนี้ยังไม่มีใบขอซื้อรายโรงงาน — ฝ่ายขายเป็นผู้สร้างและออกเลขใบขอซื้อ แล้วฝ่ายนำเข้าจึงเลื่อนสถานะรายโรงงานได้ที่นี่';

function formatQty(value) {
  if (value == null || value === '') return '-';
  const n = Number(value);
  return Number.isFinite(n) ? n.toLocaleString('en-US') : String(value);
}

function itemTitle(item) {
  return [item.brand, item.model].filter(Boolean).join(' ') || item.code || `รายการ ${item.id}`;
}

function itemSpec(item) {
  return [item.color, item.texture, item.size].filter(Boolean).join(' · ');
}

function itemDelivery(item) {
  const ordered = (Number(item.qty) || 0) - (Number(item.qtyNotDelivered) || 0); // less what was marked not delivered
  const delivered = Number(item.qtyDelivered) || 0;
  return {
    ordered,
    remaining: Math.max(0, ordered - delivered),
    pct: ordered > 0 ? Math.min(100, (delivered / ordered) * 100) : 0,
  };
}

function ItemName({ item }) {
  return (
    <>
      <strong className="block text-sm">{itemTitle(item)}</strong>
      <span className="block text-xs text-text-muted">
        {itemSpec(item) || '-'}
        {item.code ? <> · <code>{item.code}</code></> : null}
      </span>
    </>
  );
}

function OrderedQty({ item }) {
  return (
    <>
      {formatQty(item.qty)} แผ่น
      {item.qtySqm != null ? (
        <span className="ml-1 text-xs font-normal text-text-muted">({formatQty(item.qtySqm)} ตร.ม.)</span>
      ) : null}
    </>
  );
}

function DeliveredText({ item, ordered }) {
  return (
    <>
      ส่งแล้ว {formatQty(item.qtyDelivered ?? 0)} / {formatQty(ordered)} แผ่น{Number(item.qtyNotDelivered) > 0 ? ` · ไม่ได้รับของ ${formatQty(item.qtyNotDelivered)}` : ''}
    </>
  );
}

function DeliveryBar({ pct }) {
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-surface-subtle" aria-hidden="true">
      <div className="h-full rounded-full bg-success" style={{ width: `${Math.round(pct)}%` }} />
    </div>
  );
}

function arrivalWindow(row) {
  const { expectedArrivalFrom: from, expectedArrivalTo: to } = row;
  if (!from || !to) return null;
  return from === to ? formatThaiDate(from) : `${formatThaiDate(from)} – ${formatThaiDate(to)}`;
}

const missingCodeCount = (row) => (row.items ?? []).filter((it) => it.codeMissing).length;

function factoryProgress(row) {
  if (row.status === 'DRAFT') return 'ร่าง';
  if (row.importStep !== 'RECEIVED') {
    if (arrivalWindow(row)) return `ETA ${arrivalWindow(row)}`;
    if (row.leadTimeMinDays != null && row.leadTimeMaxDays != null) {
      return `ETA ~${row.leadTimeMinDays}–${row.leadTimeMaxDays} วันหลังออกเลข`;
    }
  }
  return row.importStepAt ? `อัปเดต ${formatThaiDate(row.importStepAt)}` : '-';
}

/** Desktop ใบขอซื้อ table. Each row opens the shared factory card underneath, which keeps every action it has;
 * an opened card stays mounted (hidden) so its unsaved drafts survive closing it. */
function FactoryTable({ rows, canWrite, canIssue, cardProps }) {
  const [open, setOpen] = useState({});
  const factoryCount = new Set(rows.map((r) => r.factoryName)).size;
  const drafts = rows.filter((r) => r.status === 'DRAFT');
  const draft = drafts[0];
  // With exactly one draft the footer holds its ออกเลข: it presses the card's own button (same confirm, same
  // mutation), and the card's copy is hidden so the control shows once.
  const footIssue = canIssue && drafts.length === 1;
  const issueFromFoot = () => {
    flushSync(() => setOpen((o) => ({ ...o, [draft.id]: true })));
    document.querySelector(`[data-testid="ir-issue-${draft.id}"]`)?.click();
  };

  return (
    <DeskPanel
      title="ใบขอซื้อจากโรงงาน (IR)"
      meta={rows.length ? `${factoryCount} โรงงาน${canWrite ? '' : ' · ดูอย่างเดียว'}` : null}
      className={PH}
      data-testid="import-deal-tracking"
    >
      {rows.length === 0 ? (
        <p className="m-0 px-5 pb-[18px] text-sm text-text-muted" data-testid="import-deal-no-ir">{NO_IR_TEXT}</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className={deskTable.table}>
              <thead>
                <tr>
                  {['โรงงาน', 'เลขที่ IR', 'ความคืบหน้า', 'สถานะ'].map((h) => <th key={h} className={deskTable.th}>{h}</th>)}
                  <th className={deskTable.th} aria-label="เปิดดู" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const isDraft = row.status === 'DRAFT';
                  const isOpen = !!open[row.id];
                  const toggle = () => setOpen((o) => ({ ...o, [row.id]: !o[row.id] }));
                  const unlinked = !isDraft && (row.items ?? []).some((it) => it.ticketItemId == null);
                  return (
                    <Fragment key={row.id}>
                      <tr>
                        <td className={cn(deskTable.td, 'font-bold')}>
                          {row.factoryName}
                          {missingCodeCount(row) > 0 ? <small className="block text-xs font-normal text-warning-dark">{missingCodeCount(row)} รายการยังไม่มีรหัส</small> : null}
                          {unlinked ? <small className="block text-xs font-normal text-warning-dark">มีรายการที่ยังไม่อยู่ในรายการของงาน</small> : null}
                        </td>
                        <td className={cn(deskTable.td, 'whitespace-nowrap')}>
                          {row.docNumber
                            ? <button type="button" className={LINK_BTN} onClick={toggle}>{row.docNumber}</button>
                            : 'ยังไม่ออกเลข'}
                          {row.docNumber || row.version > 1 ? (
                            <small className={deskTable.small}>
                              {isDraft ? 'ร่าง' : 'ออกเลขแล้ว'}{row.version > 1 ? ` · v${row.version}` : ''}
                            </small>
                          ) : null}
                        </td>
                        <td className={deskTable.td}>{factoryProgress(row)}</td>
                        <td className={deskTable.td}>
                          {isDraft ? <DeskTag>ร่าง</DeskTag> : (
                            <DeskTag tone={row.importStep === 'RECEIVED' ? 'ok' : 'now'}>
                              {importStepMeta(row.importStep)?.label ?? row.importStep ?? '—'}
                            </DeskTag>
                          )}
                        </td>
                        <td className={cn(deskTable.td, deskTable.num)}>
                          <button type="button" className={LINK_BTN} aria-expanded={isOpen} onClick={toggle} data-testid={`import-deal-ir-open-${row.id}`}>
                            {isOpen ? 'ปิด' : isDraft ? 'เปิดร่าง' : 'เปิดดู'}
                          </button>
                        </td>
                      </tr>
                      {row.id in open ? (
                        <tr hidden={!isOpen}>
                          <td colSpan={5} className={cn(deskTable.td, 'bg-surface-muted pr-5', footIssue && '[&_[data-testid^=ir-issue-]]:hidden')}>
                            <ImportRequestFactoryCard row={row} {...cardProps} />
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          {drafts.some((r) => r.version === 1) ? (
            <div className={cn('mx-5 mt-3.5 flex gap-2.5 rounded-md border border-solid border-border-subtle bg-surface-subtle px-3 py-2.5 text-sm', draft ? 'mb-1' : 'mb-3.5')}>
              <Icon name="info" size={16} className="mt-0.5 shrink-0" />
              <span>ร่างยังไม่มีขั้นนำเข้าให้เลื่อน เมื่อออกเลขแล้วฝ่ายนำเข้าจะติดตามขั้นตอนได้</span>
            </div>
          ) : null}
          {draft ? (
            <div className={deskFoot}>
              <span className="min-w-0 flex-1 text-sm text-text-muted">
                {[
                  'ออกเลขแล้วย้อนกลับไม่ได้',
                  // one draft's version and lead time must not read as covering several
                  drafts.length === 1 ? `ร่าง v${draft.version} ของ ${draft.factoryName}${draft.leadTimeMinDays != null && draft.leadTimeMaxDays != null ? ` ระยะนำเข้า ${draft.leadTimeMinDays}–${draft.leadTimeMaxDays} วัน` : ''}${arrivalWindow(draft) ? ` คาดถึง ${arrivalWindow(draft)}` : ''}` : `ร่าง ${drafts.length} โรงงาน`,
                ].join(' · ')}
              </span>
              {footIssue ? (
                <Button type="button" size="sm" variant="primary" className="whitespace-nowrap" onClick={issueFromFoot}>ออกเลขใบขอซื้อ</Button>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </DeskPanel>
  );
}

/** ดีลนำเข้า — import's OWN per-deal page (`/import/deals/:ticketId`). This component therefore renders only
 * the fields it names — it never spreads a DTO — so a money field could not reach the screen even if one
 * appeared. */
export function ImportDealPage({ user, showToast }) {
  const { ticketId } = useParams();
  const queryClient = useQueryClient();
  const role = user?.role;
  const isDesktop = useIsDesktop();
  const phone = useIsMobile();
  const [commentText, setCommentText] = useState('');

  const dealQuery = useQuery({
    queryKey: queryKeys.importDeal(ticketId),
    queryFn: () => api.importDeals.get(ticketId).then((r) => r.deal),
    enabled: !!ticketId,
    // A 403/404 is an answer, not a blip — retrying it only delays the message.
    retry: false,
  });
  const deal = dealQuery.data;

  // Documents: import may now READ every type on an in-scope deal (TicketAccessPolicy). Fetched only once the
  // deal itself resolved, so an out-of-scope deal never fires a second 403.
  const attachmentsQuery = useQuery({
    queryKey: queryKeys.ticketAttachments(ticketId),
    queryFn: () => api.attachments.list(ticketId).then((r) => r.attachments ?? []),
    enabled: !!ticketId && dealQuery.isSuccess,
  });
  // A deal opened early, only for a code sales asked for: its files and comments are still closed to import (403).
  const codeOnly = attachmentsQuery.error?.status === 403;
  const noFilesText = codeOnly ? CODE_ONLY_FILES : 'ยังไม่มีไฟล์แนบสำหรับงานนี้';

  // The product codes sales asked for (V293): the same read the deal tab's code step uses.
  const codesQuery = useQuery({
    queryKey: [...queryKeys.storedImportRequests(ticketId), 'coverage', 'codes'],
    queryFn: () => api.storedImportRequests.coverage(ticketId),
    enabled: !!ticketId && dealQuery.isSuccess && runsImportSteps(user),
  });
  const codeRequests = (codesQuery.data?.lineCodes ?? []).filter((l) => l.missing && l.askedAt);

  const commentMutation = useMutation({
    mutationFn: (message) => api.tickets.comment(ticketId, { message }),
    onSuccess: () => {
      showToast?.('success', 'เพิ่มความคิดเห็นแล้ว');
      setCommentText('');
      queryClient.invalidateQueries({ queryKey: queryKeys.importDeal(ticketId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.ticketDetail(ticketId) });
    },
    onError: (err) => showToast?.('error', err.message || 'ดำเนินการไม่สำเร็จ'),
  });

  // Legacy deal-level transition (issue IR / shipping / goods received). Same cache set as the per-factory
  // card's invalidate() so the deal tab, /fulfilment and the worklist all move together.
  const legacyMutation = useMutation({
    mutationFn: (code) => LEGACY_ACTIONS[code].call(ticketId),
    onSuccess: (_data, code) => {
      showToast?.('success', LEGACY_ACTIONS[code].toast);
      queryClient.invalidateQueries({ queryKey: queryKeys.importDeal(ticketId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.ticketDetail(ticketId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.ticketActions(ticketId) });
      queryClient.invalidateQueries({ queryKey: ['tickets', 'list'] });
      queryClient.invalidateQueries({ queryKey: queryKeys.dashboardSummary() });
      queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
    },
    onError: (err) => showToast?.('error', err.message || 'ดำเนินการไม่สำเร็จ'),
  });

  function submitComment() {
    const message = commentText.trim();
    if (!message) return;
    commentMutation.mutate(message);
  }

  if (dealQuery.isLoading) {
    return (
      <PageStack>
        <Panel aria-busy="true" aria-label="กำลังโหลดงาน">
          <SkeletonText lines={6} />
        </Panel>
      </PageStack>
    );
  }

  if (dealQuery.isError) {
    const status = dealQuery.error?.status;
    return (
      <PageStack>
        <Panel data-testid={status === 403 ? 'import-deal-forbidden' : status === 404 ? 'import-deal-not-found' : 'import-deal-error'}>
          <EmptyState
            icon="search"
            title={status === 403 ? 'งานนี้ไม่อยู่ในขอบเขตของฝ่ายนำเข้า'
              : status === 404 ? 'ไม่พบงานนี้'
                : 'โหลดงานไม่สำเร็จ'}
            description={status === 403 ? 'งานที่ยังไม่ถึงขั้นจัดซื้อและนำเข้าจะยังไม่ปรากฏในรายการงานนำเข้า — กลับไปเลือกจากรายการนั้น'
              : status === 404 ? 'ตรวจสอบลิงก์อีกครั้ง หรือกลับไปเลือกจากรายการงานนำเข้า'
                : (dealQuery.error?.message || 'ลองใหม่อีกครั้ง')}
          />
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            {/* A real button-shaped link (not a bare underlined anchor) so it clears the 44px touch floor. */}
            <Link to="/fulfilment" className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'no-underline')}>กลับไปหน้า การขนส่ง</Link>
            {status !== 403 && status !== 404 ? (
              <Button type="button" size="sm" variant="secondary" onClick={() => dealQuery.refetch()}>ลองใหม่</Button>
            ) : null}
          </div>
        </Panel>
      </PageStack>
    );
  }

  // ── per-factory tracking (same derivation as DealFulfilmentPanel's) ───────────────────────────
  const liveRows = (deal.importRequests ?? [])
    .filter((r) => r.status !== 'SUPERSEDED')
    .sort((a, b) => (a.factoryName ?? '').localeCompare(b.factoryName ?? '', 'th') || a.version - b.version);
  // N = issued rows (they carry an importStep); X = those at AWAITING_CUSTOMS (S16) or later.
  const issuedRows = liveRows.filter((r) => r.importStep != null);
  const arrivedCount = issuedRows
    .filter((r) => importStepIndex(r.importStep) >= importStepIndex('AWAITING_CUSTOMS')).length;

  const isCeo = role === 'ceo';
  const canAdvance = role === 'import' || isCeo;
  const canEmailWrite = isCeo || role === 'import';

  // Legacy = no LIVE per-factory row (DRAFT or ISSUED — the backend refuses on both, W3-04) AND the
  // deal-level chain has a step import performs here. Only a pre-V184 deal already in flight
  // qualifies; nothing starts a legacy track any more.
  const nextAction = nextImportAction(deal);
  const legacyCode = canAdvance && liveRows.length === 0 && nextAction && LEGACY_ACTIONS[nextAction.code]
    ? nextAction.code
    : null;

  const stage = dealStageLabel(deal.salesStage);
  const lifecycle = dealLifecycleLabel(deal.lifecycle ?? 'ACTIVE');
  const fulfilment = fulfilmentStatusLabel(deal.fulfillmentStatus);
  const items = deal.items ?? [];
  const comments = deal.comments ?? [];
  const attachments = attachmentsQuery.data ?? [];

  // Overall delivery = the mean of the per-item bars below (each item's delivered/ordered, capped at 100%).
  // Deliberately NOT a sum of quantities: lines are in different units (ตร.ม. / กล่อง).
  const deliveryPct = items.length > 0
    ? Math.round(items.reduce((sum, item) => sum + itemDelivery(item).pct, 0) / items.length)
    : null;

  // one set of factory-card permissions for both layouts
  const cardProps = {
    ticketId,
    canFullWrite: isCeo,
    canFooterWrite: isCeo,
    canSetLeadTime: canAdvance,
    canEmailWrite,
    showToast,
    showInlineDownload: true,
    showOrderEmail: true,
  };

  // Spec §7.11 item 3: the factory trackers are read-only here; a step is advanced on /fulfilment only.
  const fulfilmentLink = canAdvance && liveRows.length > 0 ? (
    <Link to="/fulfilment" className={cn(buttonVariants({ variant: 'primary', size: 'sm' }), 'no-underline')}>ไปหน้า การขนส่ง →</Link>
  ) : null;

  const legacyAction = legacyCode ? (
    <div
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-md border border-dashed border-border-muted bg-surface-muted p-4"
      data-testid="import-deal-legacy-action"
    >
      <div className="min-w-0 flex-1 basis-56">
        <h3 className="m-0 text-sm font-bold text-text">ดำเนินการนำเข้า (งานรูปแบบเดิม)</h3>
        <p className="m-0 mt-1 text-xs text-text-muted">
          งานนี้ยังไม่ใช้ใบขอซื้อรายโรงงาน — เลื่อนสถานะทั้งงานทีละขั้นด้วยปุ่มนี้
        </p>
      </div>
      <Button
        type="button"
        variant="primary"
        className="whitespace-nowrap"
        loading={legacyMutation.isPending}
        onClick={() => legacyMutation.mutate(legacyCode)}
        data-testid="import-deal-legacy-action-btn"
      >
        {IMPORT_ACTION_LABELS[legacyCode]}
      </Button>
    </div>
  ) : null;

  const codeRequestLines = codeRequests.length > 0 ? <CodeRequestLines ticketId={ticketId} lines={codeRequests} showToast={showToast} /> : null;
  const codeRequestCount = `รอใส่รหัส ${codeRequests.length} รายการ`;

  // The focal section: per-factory tracking. Same padding as the supporting panels, but a stronger rule and the
  // full-size title (theirs are quieted), so the eye lands here first.
  const trackingPanel = (
    <Panel
      title="ใบขอซื้อรายโรงงาน"
      data-testid="import-deal-tracking"
      className="border-border-strong p-4 mobile:p-3"
    >
      {liveRows.length === 0 ? (
        <div className="grid gap-4">
          <p className="m-0 text-sm text-text-muted" data-testid="import-deal-no-ir">
            {NO_IR_TEXT}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {liveRows.map((row) => (
            <ImportRequestFactoryCard key={row.id} row={row} {...cardProps} />
          ))}
        </div>
      )}
      <div className="mt-3 grid gap-4 empty:hidden">{legacyAction}</div>
    </Panel>
  );

  const commentForm = codeOnly ? <p className="m-0 text-sm text-text-muted">{CODE_ONLY_COMMENTS}</p> : (
    <>
      <label className="grid gap-1.5 text-xs font-bold text-text-secondary">
        เพิ่มความคิดเห็น
        <textarea
          className="form-input min-h-20 text-sm font-normal"
          value={commentText}
          onChange={(e) => setCommentText(e.target.value)}
          data-testid="import-deal-comment-input"
        />
      </label>
      <div className="mt-2 flex justify-end">
        <Button
          type="button"
          variant="primary"
          disabled={commentMutation.isPending || !commentText.trim()}
          onClick={submitComment}
          data-testid="import-deal-comment-submit"
        >
          ส่งความคิดเห็น
        </Button>
      </div>
    </>
  );

  const commentsPanel = (
    <Panel title="ความคิดเห็น" data-testid="import-deal-comments" className="p-4 mobile:p-3">
      {comments.length === 0 ? (
        <p className="m-0 mb-3 text-sm text-text-muted">ยังไม่มีความคิดเห็น</p>
      ) : (
        <ul className="m-0 mb-3 grid list-none gap-2 p-0">
          {comments.map((c) => (
            <li key={c.id} className="rounded-md bg-surface-subtle p-3">
              <div className="flex flex-wrap items-baseline gap-x-2 text-2xs text-text-muted">
                <strong className="text-xs text-text">{c.actorName}</strong>
                <span>{formatThaiDate(c.createdAt)}</span>
              </div>
              <p className="m-0 mt-1 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{c.message}</p>
            </li>
          ))}
        </ul>
      )}
      {commentForm}
    </Panel>
  );

  // Read-only: import lists and downloads; upload/delete stay with the deal's participants.
  const attachmentsPanel = (
    <DealAttachmentsPanel
      attachments={attachments}
      attachLoading={attachmentsQuery.isLoading}
      canManageDocuments={false}
      uploadingFile={false}
      onUploadAttachment={NOOP}
      onDeleteAttachment={NOOP}
      canUpload={false}
      notTerminal={false}
      user={user}
      emptyDescription={noFilesText}
    />
  );

  if (phone) {
    return (
      <ImportDealPhone
        deal={deal} stage={stage} fulfilment={fulfilment} liveRows={liveRows} issuedCount={issuedRows.length} arrivedCount={arrivedCount}
        items={items} comments={comments} attachments={attachments} attachmentsLoading={attachmentsQuery.isLoading}
        deliveryPct={deliveryPct} cardProps={cardProps} legacyAction={legacyAction} codeRequestLines={codeRequestLines} codeRequestCount={codeRequestCount}
        showGoToShipping={canAdvance && liveRows.length > 0}
        commentText={commentText} onCommentText={setCommentText} onSubmitComment={submitComment} commentBusy={commentMutation.isPending} codeOnly={codeOnly} noFilesText={noFilesText}
      />
    );
  }

  if (isDesktop) {
    const rollup = issuedRows.length > 0 ? `ถึงไทย ${arrivedCount}/${issuedRows.length} โรงงาน` : null;
    const fulfilmentText = deal.fulfillmentStatus ? fulfilment.label : null;
    const statusText = [fulfilmentText, rollup].filter(Boolean).join(' · ');
    const toHaulage = canAdvance && liveRows.length > 0 ? (
      <Link to="/fulfilment" className={cn(buttonVariants({ variant: 'primary', size: 'sm' }), 'no-underline')}>ไปหน้า การขนส่ง</Link>
    ) : null;
    const hasNext = Boolean(toHaulage || legacyAction);
    return (
      <div className={deskPage}>
        <DeskCrumb items={[{ label: 'การขนส่ง', to: '/fulfilment' }, { label: deal.code }]} />
        <DeskHead
          title={<><span className="font-mono text-xs font-normal text-text-muted">{deal.code}</span> · {deal.customerName || deal.title}</>}
          sub={(
            <div className="mt-0.5 flex flex-wrap gap-2">
              <DeskTag tone="now">{stage.label}</DeskTag>
              {statusText ? (
                <DeskTag tone={fulfilment.tone === 'success' ? 'ok' : 'warn'}>{statusText}</DeskTag>
              ) : null}
              {deal.lifecycle && deal.lifecycle !== 'ACTIVE' ? <DeskTag>{lifecycle.label}</DeskTag> : null}
            </div>
          )}
        >
          {toHaulage}
        </DeskHead>

        <div className={deskCols}>
          <div className={deskStack}>
            {codeRequestLines ? <DeskPanel title="เซลล์ขอรหัสสินค้า" meta={<DeskTag tone="warn">{codeRequestCount}</DeskTag>} className={PH}>{codeRequestLines}</DeskPanel> : null}
            <DeskPanel
              title="รายการสินค้า"
              meta={`ไม่แสดงราคา${deliveryPct != null ? ` · ส่งแล้ว ${deliveryPct}%` : ''}`}
              className={PH}
              data-testid="import-deal-items"
            >
              {items.length === 0 ? (
                <p className="m-0 px-5 pb-[18px] text-sm text-text-muted">ยังไม่มีรายการสินค้า</p>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className={deskTable.table}>
                      <thead>
                        <tr>
                          <th className={deskTable.th}>สินค้า</th>
                          <th className={cn(deskTable.th, deskTable.num)}>สั่ง</th>
                          <th className={deskTable.th}>ส่งมอบแล้ว</th>
                          <th className={cn(deskTable.th, deskTable.num)}>คงเหลือ</th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((item) => {
                          const { ordered, remaining, pct } = itemDelivery(item);
                          return (
                            <tr key={item.id}>
                              <td className={deskTable.td}><ItemName item={item} /></td>
                              <td className={cn(deskTable.td, deskTable.num)}>
                                {formatQty(item.qty)} แผ่น
                                {item.qtySqm != null ? <small className={deskTable.small}>({formatQty(item.qtySqm)} ตร.ม.)</small> : null}
                              </td>
                              <td className={cn(deskTable.td, 'min-w-[150px]')}>
                                <span className="block whitespace-nowrap tabular-nums">
                                  {formatQty(item.qtyDelivered ?? 0)} / {formatQty(ordered)} แผ่น
                                </span>
                                {Number(item.qtyNotDelivered) > 0 ? (
                                  <small className={deskTable.small}>ไม่ได้รับของ {formatQty(item.qtyNotDelivered)}</small>
                                ) : null}
                                <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-surface-subtle" aria-hidden="true">
                                  <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.round(pct)}%` }} />
                                </span>
                              </td>
                              <td className={cn(deskTable.td, deskTable.num)}>{formatQty(remaining)} แผ่น</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex items-center justify-between gap-3 border-0 border-t border-solid border-border-subtle px-5 py-2.5 text-sm text-text-muted">
                    <span>การส่งมอบเป็นของฝ่ายขาย — ฝ่ายนำเข้าดูสถานะเท่านั้น</span>
                    <span className="whitespace-nowrap">{items.length} รายการ</span>
                  </div>
                </>
              )}
            </DeskPanel>
            <FactoryTable rows={liveRows} canWrite={canAdvance} canIssue={isCeo} cardProps={cardProps} />
          </div>

          <div className={deskStack}>
            <DeskPanel title="ข้อมูลงาน" className="[&>div:first-child]:pb-1" data-testid="import-deal-facts">
              <DeskDl rows={[
                ['เลขที่งาน', deal.code],
                ['ลูกค้า', deal.customerName],
                ['โครงการ', deal.projectName],
                ['ฝ่ายขาย', deal.createdByName],
                ['ขั้นตอน', stage.label],
                ['สถานะนำเข้า', rollup ?? fulfilmentText],
              ]}
              />
              <div className="border-0 border-t border-solid border-border-subtle px-5 pb-[18px] pt-3.5" data-testid="import-deal-comments">
                <h3 className="m-0 mb-2 text-sm font-bold">ความคิดเห็น{comments.length ? ` · ${comments.length} รายการ` : ''}</h3>
                {comments.length === 0 ? (
                  <p className="m-0 mb-3 text-sm text-text-muted">ยังไม่มีความคิดเห็น</p>
                ) : (
                  <ul className="m-0 mb-3 list-none p-0 text-sm">
                    {comments.map((c) => (
                      <li key={c.id} className="border-0 border-t border-solid border-border-subtle py-[9px] first:border-t-0 first:pt-0">
                        <strong className="block text-md">{c.actorName}</strong>
                        <span className="block whitespace-pre-wrap text-text-muted [overflow-wrap:anywhere]">{c.message} · {formatThaiDate(c.createdAt)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {commentForm}
              </div>
            </DeskPanel>

            <DeskPanel title={hasNext ? 'ขั้นตอนถัดไป' : null} data-testid="import-deal-supporting">
              {hasNext ? (
                <div className="grid gap-3 px-5 pb-[18px]">
                  {toHaulage ? (
                    <>
                      <span className="text-xs text-text-muted">ฝ่ายนำเข้าเลื่อนขั้นตอนที่หน้า การขนส่ง เท่านั้น หน้านี้แสดงผลให้เห็น</span>
                      {toHaulage}
                    </>
                  ) : null}
                  {legacyAction}
                </div>
              ) : null}
              <div className={cn('grid gap-2 px-5 pb-[18px] pt-3.5', hasNext && 'border-0 border-t border-solid border-border-subtle')}>
                <h3 className="m-0 text-sm font-bold">ไฟล์แนบ · ดูและดาวน์โหลดเท่านั้น</h3>
                {attachmentsQuery.isLoading ? (
                  <SkeletonText lines={2} />
                ) : attachments.length === 0 ? (
                  <p className="m-0 text-sm text-text-muted">{noFilesText}</p>
                ) : attachments.map((att) => (
                  <a key={att.id} href={api.attachments.fileUrl(att.id)} target="_blank" rel="noreferrer" className="font-bold text-link no-underline [overflow-wrap:anywhere]">
                    {att.fileName}
                    <small className="block text-xs font-normal text-text-muted">
                      {attachTypeLabel(att.attachType)}{att.uploadedAt ? ` · ${formatThaiDate(att.uploadedAt)}` : ''}
                    </small>
                  </a>
                ))}
              </div>
            </DeskPanel>
          </div>
        </div>
      </div>
    );
  }

  return (
    <PageStack className="gap-5">
      <PageHeader
        breadcrumbs={[{ label: 'การขนส่ง', to: '/fulfilment' }, { label: deal.code }]}
        actions={fulfilmentLink}
        eyebrow={deal.code}
        title={deal.customerName || deal.title}
        subtitle={deal.projectName || deal.title}
        context={(
          <>
            <StatusBadge tone={stage.tone}>{stage.label}</StatusBadge>
            {deal.lifecycle && deal.lifecycle !== 'ACTIVE' ? (
              <StatusBadge tone={lifecycle.tone}>{lifecycle.label}</StatusBadge>
            ) : null}
            {deal.createdByName ? (
              <span className="self-center text-xs text-text-muted">ฝ่ายขาย: {deal.createdByName}</span>
            ) : null}
          </>
        )}
      />

      {/* At-a-glance: the SAME strip the deal tab's Step-1 header shows (fulfilment status → ถึงไทย X/N โรงงาน →
       * ส่งมอบ N%) — shared so the two surfaces read as one system. */}
      <ImportStatusStrip
        className="-mt-1"
        testIdPrefix="import-deal"
        fulfilment={fulfilment}
        arrivedCount={arrivedCount}
        issuedCount={issuedRows.length}
        deliveryPct={deliveryPct}
      />

      {codeRequestLines ? <Panel title="เซลล์ขอรหัสสินค้า" actions={<StatusBadge tone="warning">{codeRequestCount}</StatusBadge>} className="p-4 mobile:p-3">{codeRequestLines}</Panel> : null}

      {trackingPanel}

      {/* Supporting sections: one wrapper so every panel title — including DealAttachmentsPanel's, which this
       * page does not own — steps down to the same quiet size. */}
      <div className={cn('grid min-w-0 gap-5 [&>section]:p-4 mobile:[&>section]:p-3', QUIET_TITLES)} data-testid="import-deal-supporting">
        <Panel
          title="สถานะการส่งมอบ"
          data-testid="import-deal-delivery"
          className="p-4 mobile:p-3"
          actions={<StatusBadge tone={fulfilment.tone}>{fulfilment.label}</StatusBadge>}
        >
          {items.length === 0 ? (
            <p className="m-0 text-sm text-text-muted">ยังไม่มีรายการสินค้า</p>
          ) : (
            <ul className="m-0 grid list-none gap-2 p-0">
              {items.map((item) => {
                const { ordered, pct } = itemDelivery(item);
                return (
                  <li
                    key={item.id}
                    className="grid gap-1.5 rounded-md border border-border-subtle p-3"
                    data-testid={`import-deal-delivery-item-${item.id}`}
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                      <strong className="min-w-0 text-sm">{itemTitle(item)}</strong>
                      <span className="text-xs font-bold tabular-nums text-text-secondary">
                        <DeliveredText item={item} ordered={ordered} />
                      </span>
                    </div>
                    <DeliveryBar pct={pct} />
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        <Panel title="รายการสินค้า" data-testid="import-deal-items" className="p-4 mobile:p-3">
          {items.length === 0 ? (
            <p className="m-0 text-sm text-text-muted">ยังไม่มีรายการสินค้า</p>
          ) : (
            <ul className="m-0 grid list-none gap-2 p-0">
              {items.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-t border-border-subtle pt-2 first:border-t-0 first:pt-0"
                >
                  <span className="min-w-0">
                    <ItemName item={item} />
                  </span>
                  <span className="text-sm font-bold tabular-nums">
                    <OrderedQty item={item} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        {commentsPanel}
        {attachmentsPanel}
      </div>
    </PageStack>
  );
}

// ── phone (≤720px), board M66: hero, IRs by factory (each opens its card in a sheet), delivery, items, comments, files ──
const HERO_BLEED = 'mobile:-mt-[var(--deal-scroll-pad-y)] mobile:-mr-[var(--deal-scroll-pad-x)] mobile:-ml-[var(--deal-scroll-pad-left)]';

function irLine(row) {
  if (row.status === 'DRAFT') return 'ร่าง · ยังไม่ออกเลข';
  const when = row.importStep === 'RECEIVED' || !arrivalWindow(row) ? (row.importStepAt ? `อัปเดต ${formatThaiDate(row.importStepAt)}` : null) : `ETA ${arrivalWindow(row)}`;
  return [row.docNumber, row.importStep === 'RECEIVED' ? 'ออกเลขแล้ว' : null, when].filter(Boolean).join(' · ');
}

function ImportDealPhone({
  deal, stage, fulfilment, liveRows, issuedCount, arrivedCount, items, comments, attachments, attachmentsLoading, deliveryPct,
  cardProps, legacyAction, codeRequestLines, codeRequestCount, showGoToShipping, commentText, onCommentText, onSubmitComment, commentBusy, codeOnly, noFilesText,
}) {
  const [openId, setOpenId] = useState(null);
  const open = liveRows.find((r) => r.id === openId);
  return (
    <div className="grid min-w-0 gap-4" data-testid="import-deal-phone">
      <PhoneHeader back={{ to: '/fulfilment', label: 'การขนส่ง' }} title={deal.code} />
      <header className={cn('grid gap-2 bg-surface px-4 pt-3 pb-3.5', HERO_BLEED)}>
        <h2 className="m-0 text-xl font-bold leading-tight [overflow-wrap:anywhere]">{deal.customerName || deal.title}</h2>
        <p className="m-0 text-md text-text-muted">{[deal.projectName || deal.title, deal.createdByName ? `ฝ่ายขาย: ${deal.createdByName}` : null].filter(Boolean).join(' · ')}</p>
        <div className="flex flex-wrap gap-2">
          <PhonePill tone={PILL_TONE[stage.tone]}>{stage.label}</PhonePill>
          {deal.fulfillmentStatus || issuedCount > 0 ? (
            <PhonePill tone={PILL_TONE[fulfilment.tone]}>{[deal.fulfillmentStatus ? fulfilment.label : null, issuedCount > 0 ? `ถึงไทย ${arrivedCount}/${issuedCount} โรงงาน` : null].filter(Boolean).join(' · ')}</PhonePill>
          ) : null}
        </div>
      </header>

      {codeRequestLines ? <PhoneSection title="เซลล์ขอรหัสสินค้า" meta={codeRequestCount}><PhoneCard>{codeRequestLines}</PhoneCard></PhoneSection> : null}

      <PhoneSection title="ใบขอซื้อรายโรงงาน" meta={liveRows.length > 0 ? `${liveRows.length} โรงงาน` : null}>
        {liveRows.length === 0 ? (
          <p className="m-0 px-1 text-md text-text-muted" data-testid="import-deal-no-ir">{NO_IR_TEXT}</p>
        ) : (
          <PhoneCard data-testid="import-deal-tracking">
            {liveRows.map((row) => (
              <PhoneRow key={row.id} onClick={() => setOpenId(row.id)} data-testid={`import-deal-ir-open-${row.id}`}
                title={row.factoryName} lines={[irLine(row), missingCodeCount(row) > 0 ? <span key="codes" className="font-bold text-warning-dark">{missingCodeCount(row)} รายการยังไม่มีรหัส</span> : null].filter(Boolean)}
                trailing={<PhonePill tone={row.status === 'DRAFT' ? 'neutral' : row.importStep === 'RECEIVED' ? 'ok' : 'info'}>
                  {row.status === 'DRAFT' ? 'ร่าง' : row.importStep === 'RECEIVED' ? 'ถึงโกดัง ✓' : (importStepMeta(row.importStep)?.label ?? 'ออกเลขแล้ว')}
                </PhonePill>} />
            ))}
          </PhoneCard>
        )}
        {liveRows.length > 0 ? <p className="m-0 px-1 text-md text-text-muted">ฝ่ายนำเข้าเลื่อนขั้นตอนที่หน้า การขนส่ง เท่านั้น หน้านี้แสดงผลให้เห็น</p> : null}
        {legacyAction}
      </PhoneSection>

      <PhoneSection title="สถานะการส่งมอบ" meta={deliveryPct != null ? `ส่งแล้ว ${deliveryPct}%` : null}>
        <PhoneCard className={PHONE_PAD} data-testid="import-deal-delivery">
          {items.length === 0 ? <p className="m-0 text-md text-text-muted">ยังไม่มีรายการสินค้า</p> : items.map((item) => {
            const { ordered, pct } = itemDelivery(item);
            return (
              <div key={item.id} className="grid gap-1.5" data-testid={`import-deal-delivery-item-${item.id}`}>
                <PhoneKv label={<b className="text-text">{itemTitle(item)}</b>}><span className="font-normal text-text-muted"><DeliveredText item={item} ordered={ordered} /></span></PhoneKv>
                <DeliveryBar pct={pct} />
              </div>
            );
          })}
        </PhoneCard>
        <p className="m-0 px-1 text-md text-text-muted">การส่งมอบเป็นของฝ่ายขาย — ฝ่ายนำเข้าดูสถานะเท่านั้น</p>
      </PhoneSection>

      <PhoneSection title="รายการสินค้า" meta="ไม่แสดงราคา">
        <PhoneCard data-testid="import-deal-items">
          {items.length === 0 ? <PhoneRow title="ยังไม่มีรายการสินค้า" /> : items.map((item) => (
            <PhoneRow key={item.id} title={itemTitle(item)}
              lines={[<>{itemSpec(item) || '-'}{item.code ? <> · <code className="font-mono">{item.code}</code></> : null}</>]}
              trailing={<span className="text-right text-lg font-bold tabular-nums"><OrderedQty item={item} /></span>} />
          ))}
        </PhoneCard>
      </PhoneSection>

      <PhoneSection title="ความคิดเห็น" meta={comments.length ? `${comments.length} รายการ` : null}>
        <PhoneCard data-testid="import-deal-comments">
          {comments.length === 0 ? <PhoneRow title="ยังไม่มีความคิดเห็น" /> : comments.map((c) => (
            <PhoneRow key={c.id} title={c.actorName} lines={[`${c.message} · ${formatThaiDate(c.createdAt)}`]} />
          ))}
        </PhoneCard>
        {codeOnly ? <p className="m-0 px-1 text-md text-text-muted">{CODE_ONLY_COMMENTS}</p> : <>
        <label className="grid gap-1.5 text-md font-bold text-text-secondary">
          เพิ่มความคิดเห็น
          <textarea className="form-input min-h-21 text-lg font-normal" placeholder="พิมพ์ข้อความถึงฝ่ายขาย" value={commentText}
            onChange={(e) => onCommentText(e.target.value)} data-testid="import-deal-comment-input" />
        </label>
        <Button type="button" variant="secondary" className={PHONE_BTN} disabled={commentBusy || !commentText.trim()} onClick={onSubmitComment} data-testid="import-deal-comment-submit">
          ส่งความคิดเห็น
        </Button>
        </>}
      </PhoneSection>

      <PhoneSection title="ไฟล์แนบ" meta="ดูและดาวน์โหลดเท่านั้น">
        <PhoneCard data-testid="import-deal-attachments">
          {attachmentsLoading ? <PhoneRow title="กำลังโหลด…" /> : attachments.length === 0 ? <PhoneRow title={noFilesText} /> : attachments.map((att) => (
            <a key={att.id} href={api.attachments.fileUrl(att.id)} target="_blank" rel="noreferrer"
              className="flex min-h-14 items-center gap-3 border-0 border-t border-solid border-border-subtle px-4 py-2 text-text no-underline first:border-t-0">
              <span className="grid size-9 flex-none place-items-center rounded-md bg-surface-subtle text-icon-muted"><Icon name="fileText" size={20} /></span>
              <span className="flex min-w-0 flex-1 flex-col">
                <b className="text-phone-md [overflow-wrap:anywhere]">{att.fileName}</b>
                <small className="text-sm text-text-muted">{attachTypeLabel(att.attachType)}{att.uploadedAt ? ` · ${formatThaiDate(att.uploadedAt)}` : ''}</small>
              </span>
              <Icon name="chevronRight" size={18} className="flex-none text-text-muted" />
            </a>
          ))}
        </PhoneCard>
      </PhoneSection>

      {showGoToShipping ? (
        <PhoneActionBar>
          <Link to="/fulfilment" className={cn(buttonVariants({ variant: 'primary' }), PHONE_BTN, 'no-underline')}>ไปหน้า การขนส่ง</Link>
        </PhoneActionBar>
      ) : null}

      {open ? (
        <Modal title="ใบขอซื้อรายโรงงาน" onClose={() => setOpenId(null)} testId="import-deal-ir-sheet">
          <ImportRequestFactoryCard row={open} {...cardProps} />
        </Modal>
      ) : null}
    </div>
  );
}
