/* Tokens only. Spec 0015 S2: one chip with the round's delivery status and one sheet to change it (board RV2). One-line
 * choices; a reason only for แก้ไขเอกสาร and ยกเลิก; cancel is shown to everyone but only the warehouse planner may pick it. */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../api/index.js';
import { queryKeys } from '../../../api/queryKeys.js';
import { Button } from '../../../components/common/Button.jsx';
import { Modal } from '../../../components/common/Modal.jsx';
import { useIsMobile } from '../../../hooks/useIsMobile.js';
import { cn } from '../../../utils/cn.js';
import { Icon } from '../../../components/common/Icon.jsx';
import { bangkokTodayIso, formatThaiDate, thaiMonths } from '../../../utils/format.js';
import { ScheduleDeliverySheet } from '../../warehouse/ScheduleDeliverySheet.jsx';
import { ShipDateSheet } from './ForwardSheet.jsx';
import { roundQtyText } from './deliveryRound.js';
import { roundShipLabel, shipStatusGroup, shipStatusLabel, UNSET_LABEL, useShipStatuses } from './shipStatusCatalog.js';

export { shipStatusGroup, shipStatusLabel };

// The built-in choices' hints; a status the warehouse manager added has none.
const HINTS = {
  BY_ROUND: { hint: 'คลังจัดรอบรถและส่งถึงลูกค้า' },
  PICKUP_WAREHOUSE: { hint: 'ลูกค้ามารับที่คลัง' },
  PICKUP_SHOWROOM: { hint: 'ลูกค้ามารับที่โชว์รูม' },
  DELIVERED: { hint: 'บันทึกจำนวนส่งแยกต่างหาก', phoneHint: 'จำนวนส่งบันทึกแยก' },
  DAMAGED: { hint: 'ระบุในหมายเหตุ', phoneHint: '' },
  DOC_CORRECTED: { hint: 'ต้องแก้ใบกำกับหรือไฟล์ของคำขอนี้', phoneHint: 'แก้ใบกำกับหรือไฟล์', reason: true },
  CANCELLED: { hint: 'ยกเลิกคำขอส่งของนี้', phoneHint: '', reason: true },
  OTHER: { hint: 'ระบุในหมายเหตุ' },
};
// Spec 0023 p3: the warehouse's status menu and this sheet both start with ยังไม่ระบุสถานะ, which clears the status (UNSET).
export const UNSET_STATUS = { code: 'UNSET', label: UNSET_LABEL, hint: 'ล้างสถานะที่ตั้งไว้' };
/** The choices to show: ยังไม่ระบุสถานะ, then every active status (and the one the request has, even if it was stopped). */
export const statusChoices = (statuses, current = null) => [UNSET_STATUS, ...statuses.filter((s) => s.active || s.code === current).map((s) => ({ ...s, ...HINTS[s.code] }))];
// A status on the delivered side is green, whatever its name; the built-in problems keep their colours.
export const shipTone = (code) => (shipStatusGroup(code) === 'DELIVERED' ? 'bg-success-bg text-success-dark' : SHIP_TONE[code]);
export const SHIP_TONE = { DAMAGED: 'bg-danger-bg text-danger', CANCELLED: 'bg-danger-bg text-danger', DOC_CORRECTED: 'bg-warning-bg text-warning' };

// "14 ธ.ค." for a phone line (the board drops the year there).
const formatThaiDateShort = (iso) => { const m = /^\d{4}-(\d{2})-(\d{2})/.exec(iso ?? ''); return m ? `${Number(m[2])} ${thaiMonths[Number(m[1]) - 1]}` : ''; };

/** The board's one row per round (RV2): place first, the invoice number as the second line, one chip, and the two actions. */
/** `flat`: a row inside a card (no border of its own). `toggle` ({ open, onToggle, id }): the chevron that opens the round's details. */
export function ShipStatusRow({ round, ticketId, orderLabel = '', editableDate = false, flat = false, toggle = null }) {
  useShipStatuses();
  const [open, setOpen] = useState(false);
  const [dateOpen, setDateOpen] = useState(false);
  const [dateError, setDateError] = useState(null);
  const isPhone = useIsMobile();
  const queryClient = useQueryClient();
  const saveDate = useMutation({
    mutationFn: (date) => api.deliveryRequests.setPlannedShipDate(round.id, date),
    onSuccess: () => {
      setDateOpen(false);
      queryClient.invalidateQueries({ queryKey: queryKeys.deliveryRequests(ticketId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.invoiceQueue() });
      queryClient.invalidateQueries({ queryKey: queryKeys.deliveryTripsHome() });
    },
    onError: (e) => setDateError(e?.message || 'บันทึกไม่สำเร็จ'),
  });
  const draft = round.status === 'DRAFT' || round.status === 'RETURNED';
  const place = (round.deliveryAddress ?? '').split('\n')[0].trim() || 'ยังไม่ระบุที่ส่ง';
  const dateEditable = editableDate && round.status === 'FORWARDED';
  const queue = round.plannedShipDate ? `คิวส่ง ${isPhone ? formatThaiDateShort(round.plannedShipDate) : formatThaiDate(round.plannedShipDate)}` : (isPhone ? null : 'คิวส่งยังไม่ระบุ');
  const corrections = round.correctionCount > 0 ? `แก้ไข ${round.correctionCount} ครั้ง` : null;
  const sub = [
    round.invoice?.number ?? (round.status === 'INVOICED' ? null : 'ยังไม่ออกใบกำกับ'),
    `คำขอส่งของ ครั้งที่ ${round.roundNo}`, roundQtyText(round), queue, round.shipRemark, isPhone ? corrections : null,
  ].filter(Boolean);
  const chip = (
    <span className={cn('wrap-normal rounded-full px-2.5 py-0.5 text-xs font-bold', shipTone(round.shipStatus) ?? (round.shipStatus ? 'bg-info-bg text-info' : roundShipLabel(round) !== UNSET_LABEL ? 'bg-success-bg text-success-dark' : 'bg-surface-muted text-text-secondary'))} data-testid="ship-status-chip">
      {roundShipLabel(round)}
    </span>
  );
  const actions = (
    <div className={cn('flex items-center', isPhone ? 'justify-end gap-1' : 'gap-1.5')}>
      {dateEditable ? (
        <Button type="button" variant={isPhone ? 'text' : 'secondary'} size="sm" className="min-h-11 md:min-h-8" data-testid="ship-date-edit"
          onClick={() => { setDateError(null); setDateOpen(true); }}>
          {isPhone ? null : <Icon name="pencil" size={14} />}
          {round.plannedShipDate || !isPhone ? 'แก้วันที่' : 'ระบุวันที่'}
        </Button>
      ) : null}
      {round.canSetShipStatus ? (
        <Button type="button" variant="secondary" size="sm" className="min-h-11 md:min-h-8" data-testid="ship-status-edit" onClick={() => setOpen(true)}>เปลี่ยนสถานะ</Button>
      ) : null}
      {toggle ? (
        <Button type="button" variant={isPhone ? 'text' : 'icon'} size="sm" className="mobile:min-h-11 min-h-11 md:min-h-8" aria-expanded={toggle.open} aria-controls={toggle.id}
          aria-label={toggle.open ? 'ซ่อนรายละเอียดคำขอนี้' : 'ดูรายละเอียดคำขอนี้'} data-testid={`round-toggle-${round.roundNo}`} onClick={toggle.onToggle}>
          {isPhone ? (toggle.open ? 'ซ่อน' : 'รายละเอียด') : null}
          <Icon name={toggle.open ? 'chevronUp' : 'chevronDown'} size={16} />
        </Button>
      ) : null}
    </div>
  );
  return (
    <div className={cn('grid gap-x-3 gap-y-0.5 bg-surface px-4 py-2', !flat && 'rounded-md border border-border', isPhone ? 'grid-cols-1' : 'grid-cols-[minmax(0,1fr)_auto] items-center')} data-testid="ship-status-row">
      <div className={cn('flex min-w-0 items-center gap-2', isPhone && 'justify-between')}>
        <b className={cn('min-w-0 [overflow-wrap:anywhere]', isPhone ? 'text-[0.9375rem]' : 'text-sm font-semibold')}>{orderLabel}{place}</b>
        {draft ? null : chip}
        {!isPhone && corrections ? <span className="shrink-0 rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-bold text-text-secondary" data-testid="ship-corrections">{corrections}</span> : null}
      </div>
      <small className={cn('text-text-muted', isPhone ? 'text-[0.8125rem]' : 'text-xs')} data-testid="ship-status-sub">{sub.join(' · ')}</small>
      {isPhone ? actions : <div className="col-start-2 row-span-2 row-start-1">{actions}</div>}
      {open ? <ShipStatusSheet round={round} ticketId={ticketId} place={place} onClose={() => setOpen(false)} /> : null}
      {dateOpen ? <ShipDateSheet round={round} pending={saveDate.isPending} error={dateError} onSave={(date) => saveDate.mutate(date)} onClose={() => setDateOpen(false)} /> : null}
    </div>
  );
}

export function ShipStatusSheet({ round, ticketId, place = '', initialStatus = null, onClose }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const isPhone = useIsMobile();
  const choices = statusChoices(useShipStatuses(), round.shipStatus);
  const [status, setStatus] = useState(initialStatus ?? round.shipStatus ?? null);
  const [reason, setReason] = useState('');
  const [remark, setRemark] = useState(round.shipRemark ?? '');
  const [error, setError] = useState(null);
  const [form, setForm] = useState(false);
  const number = round.invoice?.number;
  const needsReason = Boolean(status && HINTS[status]?.reason);
  // Spec 0023 p3-4: for the warehouse planner, ตามรอบรถ on an invoiced request is the delivery form, from every page that has this sheet.
  const toForm = status === 'BY_ROUND' && round.status === 'INVOICED' && Boolean(round.canCancelShip);
  // A delivered-side status says the goods left: the server refuses it while goods are still to deliver, so the manager is sent
  // to the ส่งของออก desk (the one place a delivery is recorded) instead of meeting a 409.
  const goodsLeft = (round.lines ?? []).some((l) => Number(l.coveredQty || 0) - Number(l.deliveredQty || 0) > 0);
  const toDesk = Boolean(status) && shipStatusGroup(status) === 'DELIVERED' && round.status === 'INVOICED' && goodsLeft && Boolean(round.viewer?.canRecordDelivery);
  const deskPath = `/fulfilment?leg=out${number ? `&q=${encodeURIComponent(number)}` : ''}`;
  const reasonOk = !needsReason || (reason.trim().length >= 5 && reason.trim().length <= 1000);
  const save = useMutation({
    mutationFn: () => api.deliveryRequests.setShipStatus(round.id, {
      shipStatus: status, ...(needsReason ? { reason: reason.trim() } : {}), remark: remark.trim() || null,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.deliveryRequests(ticketId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.deliveryTripsHome() });
      queryClient.invalidateQueries({ queryKey: queryKeys.ticketDetail(ticketId) });
      queryClient.invalidateQueries({ queryKey: ['delivery-rounds'] }); // the round page and the report
      onClose();
    },
    onError: (e) => setError(e?.message || 'บันทึกไม่สำเร็จ'),
  });
  if (form) {
    const item = round.scheduleItem ?? {
      roundId: round.id, ticketId, invoiceNumber: number ?? null, customerName: round.customerName ?? null, projectName: null, displayCode: number ?? '',
      plannedShipDate: round.plannedShipDate ?? null, deliveryContacts: round.deliveryContacts ?? [], deliveryAddress: round.deliveryAddress ?? null,
      deliveryMapUrl: round.deliveryMapUrl ?? null, note: round.note ?? null,
    };
    const planned = round.trip?.state === 'PLANNED' ? round.trip : null;
    return <ScheduleDeliverySheet round={item} trip={planned} today={round.today ?? bangkokTodayIso()} onDone={onClose} onClose={() => setForm(false)} />;
  }
  const field = 'w-full rounded-md border-[1.5px] border-border-input bg-surface px-3 text-[0.9375rem] font-normal text-text';
  return (
    <Modal
      title={isPhone ? `เปลี่ยนสถานะ${number ? ` · ${number}` : ''}` : 'เปลี่ยนสถานะการส่ง'}
      subtitle={isPhone ? undefined : [place, number].filter(Boolean).join(' · ')}
      size="sm"
      onClose={save.isPending ? () => {} : onClose}
      testId="ship-status-sheet"
      closeLabel="ปิด"
      footer={(
        <div className="flex w-full flex-col gap-1 md:flex-row md:justify-end md:gap-2">
          {error ? <p role="alert" className="m-0 text-center text-sm text-danger md:mr-auto md:self-center" data-testid="ship-status-error">{error}</p> : null}
          <Button type="button" variant="secondary" className="min-h-11" disabled={save.isPending} onClick={onClose}>ปิด</Button>
          <Button type="button" variant="primary" className="min-h-11" disabled={!status || !reasonOk || save.isPending} data-testid="ship-status-save"
            onClick={() => { setError(null); if (toDesk) { onClose(); navigate(deskPath); } else if (toForm) setForm(true); else save.mutate(); }}>
            {save.isPending ? 'กำลังบันทึก…' : toDesk ? 'ไปบันทึกที่ส่งของออก' : toForm ? 'ถัดไป: ข้อมูลการจัดส่ง' : 'บันทึกสถานะ'}
          </Button>
        </div>
      )}
    >
      <div className="-mx-2 flex flex-col md:-mx-3 md:-my-3">
        <div role="radiogroup" aria-label="สถานะการส่ง" className="flex flex-col">
          {choices.filter((s) => s.code !== 'UNSET' || round.shipStatus).map((s) => {
            const locked = false;
            return (
              <label
                key={s.code}
                className={cn('flex min-h-11 items-center gap-2.5 rounded-md px-2 md:min-h-9', status === s.code && 'bg-primary-bg', locked ? 'cursor-not-allowed text-text-muted' : 'cursor-pointer')}
                data-testid={`ship-status-option-${s.code}`}
              >
                <input type="radio" name="ship-status" className="peer sr-only" checked={status === s.code} disabled={locked || save.isPending} onChange={() => {
                  // One remark field, two meanings: a driver note must not turn into the damage description, nor back.
                  if ((s.code === 'DAMAGED') !== (status === 'DAMAGED')) setRemark((s.code === 'DAMAGED') === (round.shipStatus === 'DAMAGED') ? round.shipRemark ?? '' : '');
                  setStatus(s.code);
                }} />
                <span aria-hidden="true" className={cn('size-5 flex-none rounded-full border-2 border-border-muted bg-surface md:size-4', status === s.code && 'border-[6px] border-primary md:border-[5px]')} />
                <b className="whitespace-nowrap text-[0.9375rem] md:text-sm md:font-semibold">{s.label}</b>
                <small className="min-w-0 truncate text-[0.8125rem] font-normal text-text-muted md:text-xs">{isPhone ? s.phoneHint ?? s.hint : s.hint}</small>
              </label>
            );
          })}
        </div>
        {toDesk ? <p role="status" className="m-0 mt-2 px-2 text-sm text-text-secondary" data-testid="ship-status-to-desk">ยังมีสินค้าค้างส่ง ต้องบันทึกการส่งสินค้าที่หน้า ส่งของออกก่อน แล้วจึงตั้งสถานะนี้</p> : null}
        {needsReason ? (
          <label className="mt-2 flex flex-col gap-1 px-2 text-[0.8125rem] font-bold text-text-secondary">
            <span>เหตุผล <span className="font-normal text-text-muted">(จำเป็นสำหรับ แก้ไขเอกสาร และ ยกเลิก)</span></span>
            <textarea className={cn(field, 'min-h-20 py-2')} value={reason} maxLength={1000} data-testid="ship-status-reason" onChange={(e) => setReason(e.target.value)} />
          </label>
        ) : null}
        <label className="mt-2 flex flex-col gap-1 px-2 text-[0.8125rem] font-bold text-text-secondary">
          <span>หมายเหตุ <span className="font-normal text-text-muted">(ไม่บังคับ · ถึงคนขับ หรือรายการที่ชำรุด)</span></span>
          <input className={cn(field, 'min-h-11')} value={remark} maxLength={500} data-testid="ship-status-remark" onChange={(e) => setRemark(e.target.value)} />
        </label>
      </div>
    </Modal>
  );
}
