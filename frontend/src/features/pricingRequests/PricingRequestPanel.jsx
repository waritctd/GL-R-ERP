import { forwardRef, useEffect, useImperativeHandle, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { EmptyState } from '../../components/common/EmptyState.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Panel } from '../../components/common/Layout.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { formatThaiDate, pricingRequestStatusLabel } from '../../utils/format.js';
import {
  canCancelPricingRequest, canCreatePricingRequest, canPickupPricingRequest,
  canSubmitPricingRequest, canUpdatePricingRequest, pricingRequestRecipientLabel,
  RECIPIENT_OPTIONS,
} from './pricingRequestMeta.js';
import { PricingRequestCreateModal } from './PricingRequestCreateModal.jsx';
import { PricePartyModal } from './PricingRequestPickers.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { CLOSED_PARTY_STATUSES } from '../tickets/dealPartyMeta.js';

/** Every action in this panel is a react-query mutation whose failure used to go NOWHERE: none of them had an
 * onError or rendered `.error`, so a rejected call left the button looking like it simply did nothing, with
 * the reason visible only in the browser console. */
function MutationError({ mutation, match }) {
  // One mutation instance serves every row, so `variables` is what says WHICH row the in-flight call belonged to
  // — without this check a failure would print under all of them at once.
  if (!mutation.isError || (match !== undefined && !match)) return null;
  return (
    <p role="alert" className="basis-full text-2xs font-bold text-danger-dark">
      {mutation.error?.message || 'ทำรายการไม่สำเร็จ'}
    </p>
  );
}

// Mirrors PricingRequestEventKind — labels for this request's own event log (rendered here, per-request, NOT
// merged into the deal's main timeline).
const EVENT_LABEL = {
  PRICING_REQUEST_CREATED: 'สร้างคำขอราคา (ร่าง)',
  PRICING_REQUEST_UPDATED: 'แก้ไขคำขอราคา',
  PRICING_REQUEST_SUBMITTED: 'ส่งให้ฝ่ายนำเข้าแล้ว',
  PRICING_REQUEST_PICKED_UP: 'ฝ่ายนำเข้ารับเรื่องแล้ว',
  MORE_INFO_REQUESTED: 'ฝ่ายนำเข้าขอข้อมูลเพิ่มเติม',
  MORE_INFO_RESPONDED: 'ตอบข้อมูลเพิ่มเติมแล้ว',
  PRICING_REQUEST_CANCELLED: 'ยกเลิกคำขอราคา',
  PRICING_REQUEST_REVISED: 'คำขอราคามีรอบแก้ไขใหม่',
  PRICING_REQUEST_ITEMS_EDITED: 'ฝ่ายนำเข้าแก้ไขรายการสินค้า',
  FACTORY_RESPONSE_RECEIVED: 'ได้รับราคาโรงงานแล้ว',
  FACTORY_RESPONSE_REVISED: 'ราคาโรงงานมีฉบับแก้ไข',
  FACTORY_RESPONSE_READY_FOR_COSTING: 'ราคาโรงงานพร้อมคำนวณต้นทุน',
  FACTORY_NOT_AVAILABLE: 'โรงงานไม่สามารถเสนอราคาได้',
  PRICING_DECISION_STARTED: 'CEO เริ่มพิจารณาราคาขาย',
  PRICING_DECISION_APPROVED: 'ราคาขายได้รับการอนุมัติแล้ว',
  PRICING_DECISION_RETURNED: 'CEO ตีกลับให้แก้ไขต้นทุน',
  PRICING_DECISION_UPDATED: 'CEO แก้ไขราคาขาย',
};

/** Per-deal PricingRequest section (commit 6): the deal's own pricing requests, with per-row expansion showing
 * that request's items + its own event log. `deal` is the ticket's summary (createdById + lifecycle) — used
 * for the create gate and its live direct quotation; this component does not know about ticket status/stage.
 * `parties`: the deal's parties (null while loading). `openOnMount`: คิวขอราคา sent the user here to create one. */
export const PricingRequestPanel = forwardRef(function PricingRequestPanel({
  ticketId, deal, ticketItems = [], parties = [], user, showToast, openOnMount = false, onOpened,
}, ref) {
  const phone = useIsMobile();
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false); // false, or when it was opened
  const [createRecipientType, setCreateRecipientType] = useState(null);
  const [createParty, setCreateParty] = useState(null);
  const [expandedId, setExpandedId] = useState(null);
  const [editingId, setEditingId] = useState(null); // pricing request id being edited (Fix 2), or null
  const [cancelDraft, setCancelDraft] = useState(null); // { id, reason }

  const listQuery = useQuery({
    queryKey: queryKeys.pricingRequestsByTicket(ticketId),
    queryFn: () => api.pricingRequests.listForTicket(ticketId).then((r) => r.items ?? []),
    enabled: !!ticketId,
  });
  const requests = listQuery.data ?? [];

  const detailQuery = useQuery({
    queryKey: queryKeys.pricingRequestDetail(expandedId),
    queryFn: () => api.pricingRequests.get(expandedId).then((r) => r.pricingRequest),
    enabled: expandedId != null,
  });

  // Shares its query key with detailQuery above when expandedId === editingId (both key off
  // queryKeys.pricingRequestDetail(id)), so expanding a row and then editing it reuses the same cached fetch
  // rather than doubling up.
  const editDetailQuery = useQuery({
    queryKey: queryKeys.pricingRequestDetail(editingId),
    queryFn: () => api.pricingRequests.get(editingId).then((r) => r.pricingRequest),
    enabled: editingId != null,
  });

  function invalidate() {
    queryClient.invalidateQueries({ queryKey: queryKeys.pricingRequestsByTicket(ticketId) });
    queryClient.invalidateQueries({ queryKey: ['pricingRequests', 'detail'] });
    queryClient.invalidateQueries({ queryKey: ['pricingRequests', 'queue'] });
  }

  const submitMutation = useMutation({
    mutationFn: (id) => api.pricingRequests.submit(id),
    onSuccess: invalidate,
  });
  const cancelMutation = useMutation({
    mutationFn: ({ id, reason }) => api.pricingRequests.cancel(id, { reason }),
    onSuccess: () => { invalidate(); setCancelDraft(null); },
  });
  // Import รับเรื่อง (pickup) straight from the deal, not only from the คิวขอราคา queue — a SUBMITTED request on
  // a deal an import user is looking at had no รับเรื่อง affordance here at all.
  const pickupMutation = useMutation({
    mutationFn: (id) => api.pricingRequests.pickup(id),
    onSuccess: invalidate,
  });

  const canCreate = canCreatePricingRequest(user, deal);
  const live = deal?.liveDirectQuotation ?? null;

  // Several contractors still bidding: the price is for one of them, so ask which first.
  const openParties = (parties ?? []).filter((party) => !CLOSED_PARTY_STATUSES.includes(party.status));
  const asksParty = openParties.filter((party) => party.role === 'BUYER').length > 1
    && !['DESIGNER', 'OWNER'].includes(createRecipientType);
  const choosingParty = createOpen && asksParty && createParty == null;
  // The quotation whose lines seed the form: the chosen party's own, else the deal's live direct one.
  const sourceQuotationId = createParty ? createParty.latestQuotationId : live?.id;
  const sourceQuery = useQuery({
    // Read afresh per opening: the form copies these lines once, so a cached older copy would stay in it.
    queryKey: [...queryKeys.dealQuotationDetail(sourceQuotationId), 'price-request', createOpen],
    queryFn: () => api.dealQuotations.get(sourceQuotationId).then((r) => r.quotation),
    enabled: createOpen && parties != null && !choosingParty && sourceQuotationId != null,
    retry: false,
  });
  // A quotation that cannot be read only costs the prefill: the form then starts from the deal's own lines.
  const seeding = parties == null || (sourceQuotationId != null && sourceQuery.isLoading);

  function openCreate(recipientType = null) {
    setCreateRecipientType(recipientType);
    setCreateParty(null);
    setCreateOpen(Date.now());
  }
  function closeCreate() {
    setCreateOpen(false);
    setCreateRecipientType(null);
    setCreateParty(null);
    // The form may have saved a DRAFT whose send then failed: re-read on close too.
    invalidate();
  }

  useEffect(() => {
    if (!openOnMount) return;
    if (canCreate) openCreate();
    else showToast?.('error', 'งานนี้สร้างคำขอราคาไม่ได้แล้ว');
    onOpened?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openOnMount]);

  // Defensive re-check before acting (same convention as DealStagePanel's ref-exposed openers): a stale or
  // over-eager caller cannot force the create modal open past the real gate.
  useImperativeHandle(ref, () => ({
    openCreate: (opts) => {
      if (!canCreate) return;
      openCreate(opts?.recipientType);
    },
    // The deal page's "ส่งคำขอราคาถึง<party>": the draft's own ส่งให้ฝ่ายนำเข้า, under the same gate.
    submit: (id) => {
      const pr = requests.find((request) => request.id === id);
      if (submitMutation.isPending) return;
      if (pr && canSubmitPricingRequest(user, pr)) submitMutation.mutate(id);
      else showToast?.('error', 'ส่งคำขอราคานี้ไม่ได้ ดูคำขอราคาในแท็บใบเสนอราคา');
    },
  }));

  const empty = requests.length === 0;
  const createButton = canCreate ? (
    <Button type="button" variant="secondary" data-testid="pcr-panel-create" onClick={() => openCreate()}>
      <Icon name="plus" size={14} />
      สร้างคำขอราคา
    </Button>
  ) : null;

  return (
    <Panel flush title="คำขอราคา" actions={phone && empty ? null : createButton}>
      {empty && canCreate ? (
        <div className="grid gap-3 px-5 py-4 mobile:px-4">
          <p className="m-0 text-sm text-text-muted">
            {live
              ? `ยังไม่มีคำขอราคา · ขอราคาใหม่จากฝ่ายนำเข้าได้ ใบเสนอราคา ${live.number} ยังใช้ได้ระหว่างรอ`
              : 'ยังไม่มีคำขอราคา · ส่งรายการสินค้าให้ฝ่ายนำเข้าขอราคาได้'}
          </p>
          {phone ? createButton : null}
        </div>
      ) : empty ? (
        <EmptyState icon="fileText" title="ยังไม่มีคำขอราคา" description="ยังไม่มีคำขอราคาสำหรับงานนี้" />
      ) : (
        <div className="flex flex-col gap-2 p-4">
          {requests.map((pr) => {
            const status = pricingRequestStatusLabel(pr.status);
            const expanded = expandedId === pr.id;
            const detail = expanded ? detailQuery.data : null;
            return (
              <div key={pr.id} className="overflow-hidden rounded-lg border border-border bg-surface">
                <button
                  type="button"
                  className="flex w-full flex-wrap items-center gap-2 border-0 bg-transparent px-3 py-2.5 text-left text-text"
                  onClick={() => setExpandedId(expanded ? null : pr.id)}
                  aria-expanded={expanded}
                >
                  <Icon name={expanded ? 'chevronUp' : 'chevronDown'} size={14} className="shrink-0 text-text-muted" />
                  <code className="text-xs text-text-muted">{pr.requestCode}</code>
                  <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                  <span className="text-xs text-text-muted">
                    {pricingRequestRecipientLabel(pr.recipientType)}
                    {pr.recipientLabel ? ` · ${pr.recipientLabel}` : ''}
                  </span>
                  <span className="text-xs text-text-muted">{pr.itemCount} รายการ</span>
                  {pr.requiredDate ? (
                    <span className="text-xs text-text-muted">ต้องการภายใน {formatThaiDate(pr.requiredDate)}</span>
                  ) : null}
                  <span className="ml-auto text-xs text-text-muted">
                    {pr.assignedImportName ? `ฝ่ายนำเข้า: ${pr.assignedImportName}` : 'ยังไม่มีผู้รับเรื่อง'}
                  </span>
                </button>

                {(canPickupPricingRequest(user, pr) || canUpdatePricingRequest(user, pr) || canSubmitPricingRequest(user, pr) || canCancelPricingRequest(user, pr)) ? (
                  <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2">
                    {canPickupPricingRequest(user, pr) ? (
                      <Button
                        type="button"
                        variant="primary"
                        disabled={pickupMutation.isPending}
                        onClick={() => pickupMutation.mutate(pr.id)}
                        data-testid={`pcr-pickup-${pr.id}`}
                      >
                        รับเรื่อง
                      </Button>
                    ) : null}
                    {canUpdatePricingRequest(user, pr) ? (
                      <Button type="button" variant="secondary" onClick={() => setEditingId(pr.id)}>
                        แก้ไขร่าง
                      </Button>
                    ) : null}
                    {canSubmitPricingRequest(user, pr) ? (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={submitMutation.isPending}
                        onClick={() => submitMutation.mutate(pr.id)}
                      >
                        ส่งให้ฝ่ายนำเข้า
                      </Button>
                    ) : null}
                    {canCancelPricingRequest(user, pr) ? (
                      <Button
                        type="button"
                        variant="secondary"
                        style={{ color: 'var(--color-danger)', borderColor: 'var(--color-danger-border)' }}
                        onClick={() => setCancelDraft({ id: pr.id, reason: '' })}
                      >
                        ยกเลิก
                      </Button>
                    ) : null}
                    {/* Cancel renders its own error inside the modal that stays open on failure; submit is the only action fired
                     * straight from this row, so it is the only one that reports here. */}
                    <MutationError mutation={submitMutation} match={submitMutation.variables === pr.id} />
                    <MutationError mutation={pickupMutation} match={pickupMutation.variables === pr.id} />
                  </div>
                ) : null}

                {expanded ? (
                  <div className="border-t border-border px-3 py-3">
                    {detailQuery.isLoading ? (
                      <p className="text-xs text-text-muted">กำลังโหลดรายละเอียดคำขอราคา…</p>
                    ) : (
                      <>
                        <div className="flex flex-col gap-1.5">
                          <span className="text-2xs font-bold text-text-muted">รายการสินค้า</span>
                          {(detail?.items ?? []).map((item) => {
                            const productName = [item.brand, item.model].filter(Boolean).join(' ');
                            return (
                              <div key={item.id} className="flex flex-wrap items-center gap-2 text-xs">
                                <strong>{productName || item.productDescription || 'ไม่ระบุชื่อสินค้า'}</strong>
                                {productName && item.productDescription ? (
                                  <span className="text-text-muted">{item.productDescription}</span>
                                ) : null}
                                <span className="text-text-muted">{[item.color, item.texture, item.size].filter(Boolean).join(' · ')}</span>
                                <span className="text-text-muted">{item.requestedQty} {item.requestedUnit}</span>
                              </div>
                            );
                          })}
                        </div>

                        <div className="mt-3 flex flex-col gap-1.5 border-t border-border-subtle pt-3">
                          <span className="text-2xs font-bold text-text-muted">ประวัติ (เฉพาะคำขอราคานี้)</span>
                          {(detail?.events ?? []).map((event) => (
                            <div key={event.id} className="flex flex-wrap items-baseline gap-2 text-xs">
                              <span className="text-text-muted">{formatThaiDate(event.createdAt)}</span>
                              <strong>{EVENT_LABEL[event.eventKind] ?? 'อัปเดตคำขอราคา'}</strong>
                              <span className="text-text-muted">{event.actorName}</span>
                              {event.message ? <span className="text-text-muted">— {event.message}</span> : null}
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      {choosingParty && parties != null ? (
        <PricePartyModal parties={openParties} onClose={closeCreate} onPick={setCreateParty} />
      ) : null}
      {createOpen && !choosingParty && seeding ? (
        <Modal title="สร้างคำขอราคา" onClose={closeCreate}>
          <p className="text-xs text-text-muted">กำลังเตรียมรายการสินค้า…</p>
        </Modal>
      ) : null}
      {createOpen && !choosingParty && !seeding ? (
        <PricingRequestCreateModal
          party={createParty}
          sourceQuotation={sourceQuery.data ?? null}
          ticketItems={ticketItems}
          deal={deal}
          showToast={showToast}
          initialRecipientType={createRecipientType ?? RECIPIENT_OPTIONS.find((r) => r.code === live?.recipientType)?.code ?? null}
          onClose={closeCreate}
          onCreated={closeCreate}
          createFn={(payload) => api.pricingRequests.create(ticketId, payload)}
          submitFn={(id) => api.pricingRequests.submit(id)}
          // Wired even in create mode so the modal's duplicate-draft retry guard (Fix 1) can push a retry's edits onto
          // an already-created draft via PUT instead of calling createFn a second time.
          updateFn={(id, payload) => api.pricingRequests.update(id, payload)}
        />
      ) : null}

      {editingId != null ? (
        editDetailQuery.data ? (
          <PricingRequestCreateModal
            mode="edit"
            party={(parties ?? []).find((p) => p.id === editDetailQuery.data.summary?.partyId) ?? null}
            initialValue={editDetailQuery.data}
            showToast={showToast}
            onClose={() => setEditingId(null)}
            onCreated={() => { setEditingId(null); invalidate(); }}
            updateFn={(id, payload) => api.pricingRequests.update(id, payload)}
          />
        ) : (
          <Modal title="แก้ไขร่างคำขอราคา" onClose={() => setEditingId(null)}>
            <p className="text-xs text-text-muted">กำลังโหลดร่างคำขอราคา…</p>
          </Modal>
        )
      ) : null}

      {cancelDraft ? (
        <Modal
          title="ยกเลิกคำขอราคา"
          onClose={() => setCancelDraft(null)}
          footer={(
            <>
              <Button type="button" variant="secondary" onClick={() => setCancelDraft(null)}>ปิด</Button>
              <Button
                type="button"
                variant="primary"
                disabled={!cancelDraft.reason.trim() || cancelMutation.isPending}
                onClick={() => cancelMutation.mutate({ id: cancelDraft.id, reason: cancelDraft.reason.trim() })}
              >
                ยืนยันยกเลิก
              </Button>
            </>
          )}
        >
          <label className="flex flex-col gap-1.5 text-sm font-bold text-text-secondary">
            เหตุผล *
            <textarea
              className="min-h-24"
              value={cancelDraft.reason}
              onChange={(e) => setCancelDraft((d) => ({ ...d, reason: e.target.value }))}
            />
          </label>
          <MutationError mutation={cancelMutation} />
        </Modal>
      ) : null}
    </Panel>
  );
});
