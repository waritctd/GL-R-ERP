import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button, buttonVariants } from '../../components/common/Button.jsx';
import { EmptyState } from '../../components/common/EmptyState.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { PageStack, Panel } from '../../components/common/Layout.jsx';
import { SkeletonText } from '../../components/common/Skeleton.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { useIsDesktop } from '../../hooks/useIsMobile.js';
import {
  dealLifecycleLabel, dealStageLabel, formatThaiDate, fulfilmentStatusLabel,
} from '../../utils/format.js';
import { cn } from '../../utils/cn.js';
import { ImportStatusStrip } from '../importProgress/ImportStatusStrip.jsx';
import { importStepIndex } from '../importProgress/importSteps.js';
import { DealAttachmentsPanel } from '../tickets/DealAttachmentsPanel.jsx';
import { ImportRequestFactoryCard } from '../tickets/ImportRequestFactoryCard.jsx';
import { IMPORT_ACTION_LABELS, nextImportAction } from '../tickets/importActions.js';

const NOOP = () => {};
// Quietens the supporting panels' titles so the factory tracker keeps the only full-size heading.
const QUIET_TITLES = '[&_h2]:text-md [&_h2]:text-text-secondary';
const TH = 'border-b border-border-subtle bg-surface-muted px-3 py-2 text-xs font-bold text-text-muted';
const TD = 'border-b border-border-subtle px-3 py-2.5 align-top';
const NUM = 'whitespace-nowrap text-right tabular-nums';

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

/** ดีลนำเข้า — import's OWN per-deal page (`/import/deals/:ticketId`). This component therefore renders only
 * the fields it names — it never spreads a DTO — so a money field could not reach the screen even if one
 * appeared. */
export function ImportDealPage({ user, showToast }) {
  const { ticketId } = useParams();
  const queryClient = useQueryClient();
  const role = user?.role;
  const isDesktop = useIsDesktop();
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
            งานนี้ยังไม่มีใบขอซื้อรายโรงงาน — ฝ่ายขายเป็นผู้สร้างและออกเลขใบขอซื้อ แล้วฝ่ายนำเข้าจึงเลื่อนสถานะรายโรงงานได้ที่นี่
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {liveRows.map((row) => (
            <ImportRequestFactoryCard
              key={row.id}
              row={row}
              ticketId={ticketId}
              canFullWrite={isCeo}
              canFooterWrite={isCeo}
              canSetLeadTime={canAdvance}
              canEmailWrite={canEmailWrite}
              showToast={showToast}
              showInlineDownload
              showOrderEmail
            />
          ))}
        </div>
      )}
      {isDesktop ? null : <div className="mt-3 grid gap-4 empty:hidden">{legacyAction}</div>}
    </Panel>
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
      emptyDescription="ยังไม่มีไฟล์แนบสำหรับงานนี้"
    />
  );

  // Desktop only: รายการสินค้า and สถานะการส่งมอบ as one table.
  const itemsTable = (
    <Panel
      title="รายการสินค้า"
      data-testid="import-deal-items"
      className={cn('p-4', QUIET_TITLES)}
      actions={<StatusBadge tone={fulfilment.tone}>{fulfilment.label}</StatusBadge>}
    >
      {items.length === 0 ? (
        <p className="m-0 text-sm text-text-muted">ยังไม่มีรายการสินค้า</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>
                <th className={cn(TH, 'text-left')}>สินค้า</th>
                <th className={cn(TH, 'text-right')}>สั่ง</th>
                <th className={cn(TH, 'text-left')}>ส่งมอบแล้ว</th>
                <th className={cn(TH, 'text-right')}>คงเหลือ</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const { ordered, remaining, pct } = itemDelivery(item);
                return (
                  <tr key={item.id}>
                    <td className={TD}><ItemName item={item} /></td>
                    <td className={cn(TD, NUM, 'font-bold')}><OrderedQty item={item} /></td>
                    <td className={cn(TD, 'min-w-40')}>
                      <span className="mb-1.5 block text-xs font-bold tabular-nums text-text-secondary">
                        <DeliveredText item={item} ordered={ordered} />
                      </span>
                      <DeliveryBar pct={pct} />
                    </td>
                    <td className={cn(TD, NUM)}>{formatQty(remaining)} แผ่น</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );

  const facts = [
    ['เลขที่งาน', deal.code],
    ['ลูกค้า', deal.customerName],
    ['โครงการ', deal.projectName],
    ['ฝ่ายขาย', deal.createdByName],
    ['ขั้นตอน', stage.label],
    ['สถานะนำเข้า', fulfilment.label],
  ].filter(([, value]) => value);

  return (
    <PageStack className="gap-5">
      <PageHeader
        breadcrumbs={[{ label: 'การขนส่ง', to: '/fulfilment' }, { label: deal.code }]}
        actions={isDesktop ? null : fulfilmentLink}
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

      {isDesktop ? (
        <div className="grid grid-cols-[minmax(0,1fr)_340px] items-start gap-[18px]">
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-[18px]">
            {itemsTable}
            {trackingPanel}
          </div>
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-[18px]">
            <Panel title="ข้อมูลงาน" data-testid="import-deal-facts" className={cn('p-4', QUIET_TITLES)}>
              <dl className="m-0 grid gap-2.5">
                {facts.map(([label, value]) => (
                  <div key={label} className="min-w-0 border-t border-border-subtle pt-2 first:border-t-0 first:pt-0">
                    <dt className="text-xs text-text-muted">{label}</dt>
                    <dd className="m-0 text-sm font-bold [overflow-wrap:anywhere]">{value}</dd>
                  </div>
                ))}
              </dl>
            </Panel>
            {legacyAction}
            {fulfilmentLink ? (
              <Panel title="ขั้นตอนถัดไป" className={cn('grid p-4', QUIET_TITLES)}>
                {fulfilmentLink}
              </Panel>
            ) : null}
            <div className={cn('grid min-w-0 gap-[18px] [&>section]:p-4', QUIET_TITLES)} data-testid="import-deal-supporting">
              {commentsPanel}
              {attachmentsPanel}
            </div>
          </div>
        </div>
      ) : (
        <>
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
        </>
      )}
    </PageStack>
  );
}
