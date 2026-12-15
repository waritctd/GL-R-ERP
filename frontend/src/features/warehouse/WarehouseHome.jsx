/* Tokens only. ส่งของออก (canvas WH1-WH5, spec 0023 p1-p3): one full-width list of what waits on the warehouse and what waits
 * to be delivered, pickups included (told apart by their status). Each row's name opens the request's page; its ⋯ sets the
 * delivery status, and ตามรอบรถ opens the delivery form. The trips are the รอบการจัดส่ง tab (TripsSchedule). Every list and
 * action is the server's (DeliveryTripService, DeliveryRequestService); no money anywhere. */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { StatePanel } from '../../components/common/StatePanel.jsx';
import { OverflowMenu } from '../../components/common/OverflowMenu.jsx';
import { formatThaiDate } from '../../utils/format.js';
import { cn } from '../../utils/cn.js';
import { SHIP_TONE, ShipStatusSheet, shipStatusLabel, STATUS_CHOICES } from '../tickets/delivery/ShipStatusSheet.jsx';
import { ScheduleDeliverySheet } from './ScheduleDeliverySheet.jsx';
import { PickupSheet } from './PickupSheet.jsx';
import { RoundText, useNameModeOwner } from './tripText.jsx';

const shortDate = (iso) => formatThaiDate(iso).replace(/ \d{4}$/, '');
// The statuses that need a reason or a remark open the status sheet; the others are set at once.
const NEEDS_SHEET = new Set(['DAMAGED', 'DOC_CORRECTED', 'CANCELLED', 'OTHER']);
const BACK = { back: '/fulfilment?leg=out', backLabel: 'ส่งของออก' };
const shipBy = (r) => r.plannedShipDate ?? r.requestedDate ?? '9999';
const BTN = 'min-h-8 mobile:min-h-11';

/** Board RV5: a bordered card with a 40px title bar (title left, small hint right) over its rows. */
function Card({ title, hint, testId, children }) {
  return (
    <section className="min-w-0 rounded-md border border-border bg-surface" data-testid={testId} aria-label={title}>
      <div className="flex min-h-10 items-center justify-between gap-x-3 gap-y-1 border-0 border-b border-solid border-border-subtle px-4 py-1.5">
        <h2 className="m-0 text-phone-md font-semibold">{title}</h2>
        {hint ? <span className="text-xs text-text-muted">{hint}</span> : null}
      </div>
      {children}
    </section>
  );
}
const LIST = 'm-0 list-none divide-y divide-border-subtle p-0';
const EMPTY = 'm-0 px-4 py-3 text-sm text-text-muted';

/** `readOnly`: readers of the outbound leg who may not set a status (CEO, sales, warehouse staff who are not the manager): no
 * status menu, check or pickup buttons; the names still open the request's page.
 * Lives inside the การขนส่ง page, which owns the title, the date and the counts.
 * `userId`: whose แสดงชื่อ choice the lists follow (kept per person in this browser). */
export function WarehouseHome({ readOnly = false, userId = null }) {
  useNameModeOwner(userId);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [pickupRound, setPickupRound] = useState(null);
  const [sheet, setSheet] = useState(null); // { round, status } for the status sheet
  const [deliveryRound, setDeliveryRound] = useState(null); // the round whose delivery form is open
  const [notice, setNotice] = useState(null);
  const query = useQuery({ queryKey: queryKeys.deliveryTripsHome(), queryFn: () => api.deliveryTrips.home() });
  // The status shows on every page that shows it (spec 0023 p11): the job's tab, the round page and the report refetch too.
  const refresh = (ticketId = null) => Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.deliveryTripsHome() }),
    queryClient.invalidateQueries({ queryKey: ['delivery-rounds'] }),
    ...(ticketId ? [queryClient.invalidateQueries({ queryKey: queryKeys.deliveryRequests(ticketId) }), queryClient.invalidateQueries({ queryKey: queryKeys.ticketDetail(ticketId) })] : []),
  ]);
  const setStatus = useMutation({
    mutationFn: ({ round, status }) => api.deliveryRequests.setShipStatus(round.roundId, {
      shipStatus: status,
      // A damage description or an "other" reason is not a driver note: it does not carry over to another status (as the server does).
      remark: ['DAMAGED', 'OTHER'].includes(round.shipStatus) ? null : round.shipRemark ?? null,
    }),
    onSuccess: (_res, { round, status }) => setNotice(`${round.customerName || round.displayCode}: ${shipStatusLabel(status === 'UNSET' ? null : status)}`),
    onSettled: (_res, _err, { round }) => refresh(round.ticketId),
  });

  if (query.isLoading) return <Skeleton height={256} />;
  if (query.isError) {
    return <StatePanel title="โหลดข้อมูลงานคลังไม่สำเร็จ" description={query.error.message} action={<Button type="button" variant="secondary" onClick={() => query.refetch()}>ลองอีกครั้ง</Button>} />;
  }
  const { today, toCheck, toInvoice, waiting, pickups } = query.data;
  const openOrder = (round) => navigate(`/tickets/${round.ticketId}?tab=ship`);
  const roundPage = (round) => `/shipping/rounds/${round.roundId}`;
  const pick = (round, status) => {
    setNotice(null);
    setStatus.reset();
    if (status === 'BY_ROUND' && round.status === 'INVOICED') { setDeliveryRound(round); return; }
    if (NEEDS_SHEET.has(status)) { setSheet({ round, status }); return; }
    setStatus.mutate({ round, status });
  };

  // One list, soonest ship day first (planned, else requested; undated last). Each row has the one action its round waits on.
  const todo = [
    ...toCheck.map((round) => ({ kind: 'check', round })),
    ...waiting.map((round) => ({ kind: 'plan', round })),
    ...pickups.map((round) => ({ kind: 'pickup', round })),
  ].sort((a, b) => shipBy(a.round).localeCompare(shipBy(b.round)) || a.round.roundId - b.round.roundId);

  const todoRow = ({ kind, round }) => {
    const chip = (
      <>
        <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-xs font-bold', SHIP_TONE[round.shipStatus] ?? (round.shipStatus ? 'bg-info-bg text-info' : 'bg-surface-muted text-text-secondary'))} data-testid={`row-status-${round.roundId}`}>
          {shipStatusLabel(round.shipStatus)}
        </span>
        {kind === 'plan' && round.delayed ? <span className="shrink-0 rounded-full bg-warning-bg px-2 py-0.5 text-xs font-bold text-warning-dark">เลื่อนส่ง</span> : null}
      </>
    );
    const extra = kind === 'check' && readOnly ? 'รอคลังตรวจ' : kind === 'check' && round.sentAt ? `ส่งเรื่อง ${shortDate(round.sentAt)}`
      : kind === 'pickup' && !String(round.shipStatus ?? '').startsWith('PICKUP_') ? 'ลูกค้ามารับเอง' : null;
    const primary = readOnly ? null
      : kind === 'check' ? <Button type="button" variant="primary" className={BTN} data-testid={`check-${round.roundId}`} onClick={() => openOrder(round)}>ตรวจเอกสาร</Button>
        : kind === 'plan' ? null
          : <Button type="button" variant="secondary" className={BTN} data-testid={`pickup-done-${round.roundId}`} onClick={() => setPickupRound(round)}>ลูกค้ารับของแล้ว</Button>;
    // Spec 0023 p3: the ⋯ is the status picker. ตามรอบรถ on an invoiced request opens the delivery form.
    const more = readOnly ? null : (
      <OverflowMenu
        label="เปลี่ยนสถานะ"
        sheetTitle={`เปลี่ยนสถานะ · ${round.customerName || round.displayCode}`}
        mobilePlacement="down"
        triggerProps={{ 'data-testid': `status-menu-${round.roundId}` }}
        items={STATUS_CHOICES.map((s) => ({
          key: s.code,
          label: `${s.label}${(round.shipStatus ?? 'UNSET') === s.code ? ' ✓' : ''}`,
          tone: s.code === 'CANCELLED' ? 'danger' : undefined,
          disabled: setStatus.isPending,
          onSelect: () => pick(round, s.code),
        }))}
      />
    );
    return (
      <li key={`${kind}-${round.roundId}`} className="grid min-h-12 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-4 py-2 mobile:px-3.5 mobile:py-3">
        <RoundText compact round={round} chip={chip} extra={extra} nameTo={roundPage(round)} nameState={BACK} />
        <div className="col-start-2 row-span-2 row-start-1 flex items-center gap-1.5 mobile:col-span-2 mobile:col-start-1 mobile:row-span-1 mobile:row-start-3 mobile:mt-0.5 mobile:justify-end">{more}{primary}</div>
      </li>
    );
  };

  const unconfirmed = toInvoice.filter((r) => r.invoiceFileUnconfirmed).length;
  const invoiceRow = (r) => {
    const row = <RoundText compact round={r} extra={r.forwardedAt ? `ส่งต่อแล้ว ${shortDate(r.forwardedAt)}` : null} nameTo={readOnly ? roundPage(r) : null} nameState={BACK} />;
    const hint = r.invoiceFileUnconfirmed
      ? <span className="col-span-2 w-fit rounded-full bg-warning-bg px-2 py-0.5 text-xs font-bold text-warning-dark" data-testid={`unconfirmed-${r.roundId}`}>แนบไฟล์แล้ว ยังไม่ยืนยัน</span> : null;
    const grid = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-4 py-2';
    return (
      <li key={r.roundId}>
        {readOnly ? <div className={grid}>{row}{hint}</div> : (
          // Feedback #120: open to see the items early. While the invoice is pending the round view reads and attaches files; it has no status action.
          <button type="button" className={`${grid} min-h-11 w-full cursor-pointer border-0 bg-transparent text-left font-[inherit] text-text`} data-testid={`to-invoice-open-${r.roundId}`} onClick={() => openOrder(r)}>
            {row}<Icon name="chevronRight" size={16} className="col-start-2 row-span-2 row-start-1 text-text-muted" />{hint}
          </button>
        )}
      </li>
    );
  };

  return (
    <div className="grid min-w-0 gap-3" data-testid="warehouse-home">
      {notice || setStatus.error ? (
        <p role={setStatus.error ? 'alert' : 'status'} className={cn('m-0 rounded-md border px-3 py-2 text-sm', setStatus.error ? 'border-danger bg-danger-bg text-danger' : 'border-border bg-surface-subtle text-text')} data-testid="out-notice">
          {setStatus.error?.message ?? notice}
        </p>
      ) : null}
      <Card title="ต้องทำก่อน" hint={`${todo.length} รายการ · เรียงตามคิวส่ง`} testId="todo">
        {todo.length ? <ul className={LIST}>{todo.map(todoRow)}</ul> : <p className={EMPTY}>ไม่มีงานที่ต้องทำ</p>}
        {toInvoice.length ? (
          <details className="border-0 border-t border-solid border-border-subtle" data-testid="to-invoice">
            <summary className="flex min-h-9 cursor-pointer list-none items-center justify-between px-4 py-1.5 text-md font-semibold mobile:min-h-11">
              รอใบกำกับ {toInvoice.length} รายการ{unconfirmed ? ` · แนบไฟล์แล้วยังไม่ยืนยัน ${unconfirmed}` : ''}<Icon name="chevronRight" size={16} className="text-text-muted" />
            </summary>
            <ul className={`${LIST} border-0 border-t border-solid border-border-subtle`}>{toInvoice.map(invoiceRow)}</ul>
          </details>
        ) : null}
      </Card>

      {pickupRound ? (
        <PickupSheet round={pickupRound} onClose={() => setPickupRound(null)} onDone={() => { setPickupRound(null); refresh(pickupRound.ticketId); }} />
      ) : null}
      {sheet ? (
        <ShipStatusSheet
          round={{
            id: sheet.round.roundId, status: sheet.round.status, shipStatus: sheet.round.shipStatus, shipRemark: sheet.round.shipRemark,
            invoice: { number: sheet.round.invoiceNumber }, canCancelShip: !readOnly, scheduleItem: sheet.round, today,
          }}
          ticketId={sheet.round.ticketId}
          place={sheet.round.customerName || sheet.round.displayCode}
          initialStatus={sheet.status}
          onClose={() => setSheet(null)}
        />
      ) : null}
      {deliveryRound ? (
        <ScheduleDeliverySheet round={deliveryRound} today={today} onClose={() => setDeliveryRound(null)}
          onDone={(trip) => {
            setNotice(`บันทึกข้อมูลการจัดส่งแล้ว · ${[formatThaiDate(trip.deliveryDate), trip.timeSlot, trip.vehicleType].filter(Boolean).join(' · ')} · ดูที่แท็บ รอบการจัดส่ง`);
            setDeliveryRound(null);
          }} />
      ) : null}
    </div>
  );
}
