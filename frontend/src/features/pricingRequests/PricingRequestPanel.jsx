import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { EmptyState } from '../../components/common/EmptyState.jsx';
import { FormField } from '../../components/common/FormField.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Panel } from '../../components/common/Layout.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { formatThaiDate, pricingRequestStatusLabel } from '../../utils/format.js';
import {
  canCancelPricingRequest, canPickupPricingRequest,
  canSubmitPricingRequest, canUpdatePricingRequest, pricingRequestRecipientLabel, pricingRequestRoute,
  RECIPIENT_OPTIONS,
} from './pricingRequestMeta.js';
import { PricingRequestCreateModal } from './PricingRequestCreateModal.jsx';
import { AddOnPriceModal, PricePartyModal, WakeJobModal } from './PricingRequestPickers.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { CLOSED_PARTY_STATUSES } from '../tickets/dealPartyMeta.js';
import { nextAddOnCode } from '../tickets/orderChain.js';

/** Every action in this panel is a react-query mutation whose failure used to go NOWHERE: none of them had an
 * onError or rendered `.error`, so a rejected call left the button looking like it simply did nothing, with
 * the reason visible only in the browser console. */
function MutationError({ mutation, match }) {
  // One mutation instance serves every row, so `variables` is what says WHICH row the in-flight call belonged to
  // — without this check a failure would print under all of them at once.
  if (!mutation.isError || (match !== undefined && !match)) return null;
  return (
    <p role="alert" className="m-0 basis-full text-xs font-bold text-danger-dark col-span-full mobile:text-sm">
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
 * `parties`: the deal's parties (null while loading). `openOnMount`: คิวขอราคา sent the user here to create one.
 * `wake`: `{ lost, run }` when this viewer may resume / reopen the paused or lost job (run resolves true on success). */
// The add-on order has no product lines or parties of its own, so nothing may point at the source job's.
function forAddOn(payload) {
  return { ...payload, partyId: null, items: payload.items.map((item) => ({ ...item, sourceTicketItemId: null })) };
}

export const PricingRequestPanel = forwardRef(function PricingRequestPanel({
  ticketId, deal, ticketItems = [], parties = [], user, showToast, openOnMount = false, onOpened, wake = null,
}, ref) {
  const phone = useIsMobile();
  const navigate = useNavigate();
  // 'addon' | 'wake' while that sheet is up; `inAddOn` once the form is filling a request for a NEW add-on order.
  const [gate, setGate] = useState(null);
  const [inAddOn, setInAddOn] = useState(false);
  const [waking, setWaking] = useState(false);
  const wakingRef = useRef(false);
  const addOnTicketRef = useRef(null);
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

  const route = pricingRequestRoute(user, deal);
  const canCreate = route === 'direct' || route === 'addon' || (route === 'wake' && wake != null);
  const live = deal?.liveDirectQuotation ?? null;
  // The confirmed order's own quotation seeds a request that goes in an add-on order.
  const confirmedQuery = useQuery({
    queryKey: queryKeys.dealQuotationsByTicketWithConfirmed(ticketId),
    queryFn: () => api.dealQuotations.listForTicket(ticketId),
    enabled: inAddOn,
  });

  // Several contractors still bidding: the price is for one of them, so ask which first.
  const openParties = (parties ?? []).filter((party) => !CLOSED_PARTY_STATUSES.includes(party.status));
  const asksParty = !inAddOn && openParties.filter((party) => party.role === 'BUYER').length > 1
    && !['DESIGNER', 'OWNER'].includes(createRecipientType);
  const choosingParty = createOpen && asksParty && createParty == null;
  // The quotation whose lines seed the form: the chosen party's own, else the deal's live direct one.
  const sourceQuotationId = inAddOn ? confirmedQuery.data?.orderConfirmedQuotationId
    : createParty ? createParty.latestQuotationId : live?.id;
  const sourceQuery = useQuery({
    // Read afresh per opening: the form copies these lines once, so a cached older copy would stay in it.
    queryKey: [...queryKeys.dealQuotationDetail(sourceQuotationId), 'price-request', createOpen],
    queryFn: () => api.dealQuotations.get(sourceQuotationId).then((r) => r.quotation),
    enabled: createOpen && parties != null && !choosingParty && sourceQuotationId != null,
    retry: false,
  });
  // A quotation that cannot be read only costs the prefill: the form then starts from the deal's own lines.
  const seeding = parties == null || (inAddOn && confirmedQuery.isLoading)
    || (sourceQuotationId != null && sourceQuery.isLoading);

  function openForm(recipientType = null, addOn = false) {
    setGate(null);
    setInAddOn(addOn);
    setCreateRecipientType(recipientType);
    setCreateParty(null);
    setCreateOpen(Date.now());
  }
  // The one door: a paused job is woken first, a confirmed one asks which add-on order, else straight to the form.
  function openCreate(recipientType = null) {
    if (route === 'wake' || route === 'addon') {
      setCreateRecipientType(recipientType);
      setGate(route);
    } else openForm(recipientType);
  }
  function closeCreate() {
    setGate(null);
    setCreateOpen(false);
    setInAddOn(false);
    setCreateRecipientType(null);
    setCreateParty(null);
    // The form may have saved a DRAFT whose send then failed: re-read on close too.
    invalidate();
    // A request saved into a new add-on order lives there: go to it.
    if (addOnTicketRef.current != null) {
      const addOnTicketId = addOnTicketRef.current;
      addOnTicketRef.current = null;
      queryClient.invalidateQueries({ queryKey: ['tickets'] });
      showToast?.('success', 'เปิดออเดอร์เพิ่มและบันทึกคำขอราคาแล้ว');
      navigate(`/tickets/${addOnTicketId}?tab=quote`);
    }
  }

  // เปิดงานต่อแล้วขอราคา: once the job is ACTIVE again its own route (direct or add-on) takes over.
  async function wakeThenCreate() {
    if (wakingRef.current) return;
    setWaking(true);
    wakingRef.current = true;
    const ok = await wake.run();
    wakingRef.current = false;
    setWaking(false);
    if (!ok) setGate(null);
  }
  useEffect(() => {
    if (gate === 'wake' && route !== 'wake') {
      if (route === 'direct' || route === 'addon') openCreate(createRecipientType);
      else setGate(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gate, route]);

  useEffect(() => {
    if (!openOnMount) return;
    if (canCreate) openCreate();
    else showToast?.('error', route === 'wake' ? 'งานนี้พักหรือปิดไว้ ต้องเปิดงานต่อก่อนจึงขอราคาได้' : 'งานนี้สร้างคำขอราคาไม่ได้แล้ว');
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
    <Panel flush title="คำขอราคา" actions={phone && empty && !listQuery.isLoadingError ? null : createButton}>
      {listQuery.isLoading ? (
        <p className="m-0 px-5 py-4 text-sm text-text-muted mobile:px-4">กำลังโหลดคำขอราคา…</p>
      ) : listQuery.isLoadingError ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 mobile:px-4">
          <p className="m-0 text-sm font-bold text-danger-dark">โหลดคำขอราคาไม่สำเร็จ</p>
          <Button type="button" variant="secondary" onClick={() => listQuery.refetch()}>ลองอีกครั้ง</Button>
        </div>
      ) : empty && canCreate ? (
        <div className="grid gap-3 px-5 py-4 mobile:px-4">
          <p className="m-0 text-sm text-text-muted">
            {route === 'addon'
              ? 'ยังไม่มีคำขอราคา · ลูกค้ายืนยันคำสั่งซื้อแล้ว คำขอใหม่จะอยู่ในออเดอร์เพิ่ม ออเดอร์เดิมไม่เปลี่ยน'
              : route === 'wake'
                ? `ยังไม่มีคำขอราคา · ${wake.lost ? 'งานนี้ปิดเป็นเสียงานแล้ว เปิดงานอีกครั้งแล้วขอราคาได้' : 'งานนี้พักไว้อยู่ เปิดงานต่อแล้วขอราคาได้'}`
                : live
                  ? `ยังไม่มีคำขอราคา · ขอราคาใหม่จากฝ่ายนำเข้าได้ ใบเสนอราคา ${live.number} ยังใช้ได้ระหว่างรอ`
                  : 'ยังไม่มีคำขอราคา · ส่งรายการสินค้าให้ฝ่ายนำเข้าขอราคาได้'}
          </p>
          {phone ? createButton : null}
        </div>
      ) : empty ? (
        <EmptyState icon="fileText" title="ยังไม่มีคำขอราคา" description="ยังไม่มีคำขอราคาสำหรับงานนี้" />
      ) : (
        <div className="flex flex-col gap-2 p-4 mobile:p-3">
          {requests.map((pr) => {
            const status = pricingRequestStatusLabel(pr.status);
            const expanded = expandedId === pr.id;
            const detail = expanded ? detailQuery.data : null;
            return (
              <div key={pr.id} className="overflow-hidden rounded-md border border-border bg-surface">
                {/* Wider screens keep one wrapping line (the two groups are `contents`). On a phone they are two
                    rows: what it is and where it stands, then the details indented under the code. */}
                <button
                  type="button"
                  className="flex w-full cursor-pointer flex-wrap items-center gap-2 border-0 bg-transparent px-3 py-2.5 text-left text-text hover:bg-surface-hover focus-visible:outline-none focus-visible:shadow-[inset_var(--shadow-focus-ring)] mobile:flex-col mobile:items-stretch mobile:gap-1.5 mobile:py-3"
                  onClick={() => setExpandedId(expanded ? null : pr.id)}
                  aria-expanded={expanded}
                >
                  <span className="contents mobile:flex mobile:items-center mobile:gap-2">
                    <Icon name={expanded ? 'chevronUp' : 'chevronDown'} size={14} className="shrink-0 text-text-muted" />
                    <code className="text-xs text-text-muted mobile:text-sm">{pr.requestCode}</code>
                    <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                  </span>
                  <span className="contents text-xs text-text-muted mobile:flex mobile:flex-wrap mobile:gap-x-3 mobile:gap-y-0.5 mobile:pl-5.5 mobile:text-sm">
                    <span className="min-w-0 break-words mobile:basis-full">
                      {pricingRequestRecipientLabel(pr.recipientType)}
                      {pr.recipientLabel ? ` · ${pr.recipientLabel}` : ''}
                    </span>
                    <span>{pr.itemCount} รายการ</span>
                    {pr.requiredDate ? (
                      <span>ต้องการภายใน {formatThaiDate(pr.requiredDate)}</span>
                    ) : null}
                    <span className="ml-auto mobile:ml-0">
                      {pr.assignedImportName ? `ฝ่ายนำเข้า: ${pr.assignedImportName}` : 'ยังไม่มีผู้รับเรื่อง'}
                    </span>
                  </span>
                </button>

                {(canPickupPricingRequest(user, pr) || canUpdatePricingRequest(user, pr) || canSubmitPricingRequest(user, pr) || canCancelPricingRequest(user, pr)) ? (
                  <div className="flex flex-wrap items-center gap-2 border-t border-border px-3 py-2 mobile:grid mobile:grid-cols-2 mobile:py-3">
                    {canPickupPricingRequest(user, pr) ? (
                      <Button
                        type="button"
                        variant="primary"
                        className="mobile:col-span-2"
                        disabled={pickupMutation.isPending}
                        onClick={() => pickupMutation.mutate(pr.id)}
                        data-testid={`pcr-pickup-${pr.id}`}
                      >
                        รับเรื่อง
                      </Button>
                    ) : null}
                    {canSubmitPricingRequest(user, pr) ? (
                      <Button
                        type="button"
                        variant="primary"
                        className="mobile:col-span-2"
                        disabled={submitMutation.isPending}
                        onClick={() => submitMutation.mutate(pr.id)}
                      >
                        {submitMutation.isPending && submitMutation.variables === pr.id ? 'กำลังส่ง…' : 'ส่งให้ฝ่ายนำเข้า'}
                      </Button>
                    ) : null}
                    {canUpdatePricingRequest(user, pr) ? (
                      <Button type="button" variant="secondary" onClick={() => setEditingId(pr.id)}>
                        แก้ไขร่าง
                      </Button>
                    ) : null}
                    {canCancelPricingRequest(user, pr) ? (
                      <Button
                        type="button"
                        variant="danger"
                        onClick={() => setCancelDraft({ id: pr.id, reason: '' })}
                      >
                        ยกเลิกคำขอ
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
                      <p className="m-0 text-xs text-text-muted mobile:text-sm">กำลังโหลดรายละเอียดคำขอราคา…</p>
                    ) : detailQuery.isLoadingError ? (
                      <p role="alert" className="m-0 text-xs font-bold text-danger-dark mobile:text-sm">โหลดรายละเอียดคำขอราคาไม่สำเร็จ ปิดแล้วเปิดแถวนี้ใหม่เพื่อลองอีกครั้ง</p>
                    ) : (
                      <>
                        <div className="flex flex-col gap-1.5">
                          <span className="text-xs font-bold text-text-secondary">รายการสินค้า</span>
                          {(detail?.items ?? []).map((item) => {
                            const productName = [item.brand, item.model].filter(Boolean).join(' ');
                            return (
                              <div key={item.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs mobile:text-sm">
                                <strong>{productName || item.productDescription || 'ไม่ระบุชื่อสินค้า'}</strong>
                                {productName && item.productDescription ? (
                                  <span className="text-text-muted">{item.productDescription}</span>
                                ) : null}
                                <span className="text-text-muted">{[item.color, item.texture, item.size].filter(Boolean).join(' · ')}</span>
                                <span className="tabular-nums text-text-muted">{item.requestedQty} {item.requestedUnit}</span>
                              </div>
                            );
                          })}
                        </div>

                        <div className="mt-3 flex flex-col gap-1.5 border-t border-border-subtle pt-3">
                          <span className="text-xs font-bold text-text-secondary">ประวัติ (เฉพาะคำขอราคานี้)</span>
                          {(detail?.events ?? []).map((event) => (
                            <div key={event.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs mobile:text-sm">
                              <span className="tabular-nums text-text-muted">{formatThaiDate(event.createdAt)}</span>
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

      {gate === 'wake' && wake ? (
        <WakeJobModal lost={wake.lost} busy={waking} onClose={closeCreate} onConfirm={wakeThenCreate} />
      ) : null}
      {gate === 'addon' ? (
        <AddOnPriceModal
          deal={deal}
          onClose={closeCreate}
          onPickExisting={(order) => { setGate(null); navigate(`/tickets/${order.ticketId}?tab=quote&newPriceRequest=1`); }}
          onPickNew={() => openForm(createRecipientType, true)}
        />
      ) : null}
      {choosingParty && parties != null ? (
        <PricePartyModal parties={openParties} onClose={closeCreate} onPick={setCreateParty} />
      ) : null}
      {createOpen && !choosingParty && seeding ? (
        <Modal title="สร้างคำขอราคา" onClose={closeCreate}>
          <p className="m-0 text-sm text-text-muted">กำลังเตรียมรายการสินค้า…</p>
        </Modal>
      ) : null}
      {createOpen && !choosingParty && !seeding ? (
        <PricingRequestCreateModal
          party={createParty}
          sourceQuotation={sourceQuery.data ?? null}
          ticketItems={ticketItems}
          deal={deal}
          showToast={showToast}
          notice={inAddOn ? `คำขอนี้จะอยู่ในออเดอร์เพิ่ม ${nextAddOnCode(deal)} · ออเดอร์เดิมไม่เปลี่ยน` : null}
          initialRecipientType={createRecipientType ?? RECIPIENT_OPTIONS.find((r) => r.code === (sourceQuery.data ?? live)?.recipientType)?.code ?? null}
          onClose={closeCreate}
          onCreated={closeCreate}
          createFn={inAddOn
            ? (payload) => api.pricingRequests.createInAddOn(ticketId, forAddOn(payload)).then((created) => {
              addOnTicketRef.current = created?.pricingRequest?.summary?.ticketId ?? null;
              return created;
            })
            : (payload) => api.pricingRequests.create(ticketId, payload)}
          submitFn={(id) => api.pricingRequests.submit(id)}
          // Wired even in create mode so the modal's duplicate-draft retry guard (Fix 1) can push a retry's edits onto
          // an already-created draft via PUT instead of calling createFn a second time.
          updateFn={(id, payload) => api.pricingRequests.update(id, inAddOn ? forAddOn(payload) : payload)}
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
            <p className="m-0 text-sm text-text-muted">กำลังโหลดร่างคำขอราคา…</p>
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
          <div className="grid gap-2">
            <FormField label="เหตุผล" htmlFor="pcr-cancel-reason" required>
              <textarea
                id="pcr-cancel-reason"
                className="min-h-24"
                value={cancelDraft.reason}
                onChange={(e) => setCancelDraft((d) => ({ ...d, reason: e.target.value }))}
              />
            </FormField>
            <MutationError mutation={cancelMutation} />
          </div>
        </Modal>
      ) : null}
    </Panel>
  );
});
