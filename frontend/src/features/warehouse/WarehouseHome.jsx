/* Tokens only. The warehouse manager's home (canvas WH1-WH5): what waits on them, what waits to be delivered, and their
 * trips. Every list and action is the server's (DeliveryTripService); no money anywhere. */
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { StatePanel } from '../../components/common/StatePanel.jsx';
import { OverflowMenu } from '../../components/common/OverflowMenu.jsx';
import { useIsDesktop, useIsMobile } from '../../hooks/useIsMobile.js';
import { formatThaiDate } from '../../utils/format.js';
import { TripFormSheet } from './TripFormSheet.jsx';
import { PickupSheet } from './PickupSheet.jsx';
import { TripSheet } from './TripSheet.jsx';
import { dowShort, RoundText, useNameModeOwner, weekOf, weekRangeText } from './tripText.jsx';

const shortDate = (iso) => formatThaiDate(iso).replace(/ \d{4}$/, '');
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

/** This week's trips (and any older one still open), soonest first; one row each with its own open button. */
function WeekTrips({ trips, week, onOpen }) {
  const rows = trips.filter((t) => t.status !== 'DONE' || (t.deliveryDate >= week.from && t.deliveryDate <= week.to))
    .sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate) || a.id - b.id);
  return (
    <ul className={LIST} data-testid="trip-list">
      {rows.length ? rows.map((t) => {
        const delayed = t.rounds.filter((r) => r.state === 'DELAYED').length;
        const done = t.rounds.filter((r) => r.state === 'DELIVERED').length;
        const sub = t.status === 'DONE'
          ? [`ส่งแล้ว ${done}`, delayed ? `เลื่อนส่ง ${delayed}` : null]
          : [`${t.rounds.length} ออเดอร์`, t.timeSlot || 'ยังไม่กำหนดเวลา', t.vehicle];
        return (
          <li key={t.id} className="flex min-h-9 items-center justify-between gap-3 px-4 py-2 mobile:py-2.5">
            <span className="grid min-w-0">
              <b className="text-md font-semibold [overflow-wrap:anywhere]">{dowShort(t.deliveryDate)} {shortDate(t.deliveryDate)} · {t.route}</b>
              <small className="text-xs text-text-muted">{sub.filter(Boolean).join(' · ')}</small>
            </span>
            <Button type="button" variant="secondary" className={`${BTN} shrink-0 whitespace-nowrap`} onClick={() => onOpen(t.id)}>{t.status === 'DONE' ? 'ดูรอบ' : 'เปิดรอบ'}</Button>
          </li>
        );
      }) : <li className={EMPTY}>ยังไม่มีรอบส่งสัปดาห์นี้</li>}
    </ul>
  );
}

/** `readOnly`: read-only readers of the outbound leg (CEO, sales): no trip, pickup or forward buttons.
 * Lives inside the การขนส่ง page, which owns the title, the date, the counts and the new-trip button (it calls what `registerNewTrip` was given).
 * `userId`: whose แสดงชื่อ choice the lists follow (kept per person in this browser). */
export function WarehouseHome({ readOnly = false, userId = null, registerNewTrip = null }) {
  useNameModeOwner(userId);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const phone = useIsMobile();
  const desktop = useIsDesktop();
  const [params, setParams] = useSearchParams();
  const [form, setForm] = useState(null); // { trip, ids } to edit, { trip: null, ids } to create
  // The open trip lives in the address (?trip=), so the phone's back gesture closes it.
  const openId = Number(params.get('trip')) || null;
  const setOpenId = (id) => setParams((cur) => { const next = new URLSearchParams(cur); if (id) next.set('trip', String(id)); else next.delete('trip'); return next; });
  const [pickupRound, setPickupRound] = useState(null);
  const [justDone, setJustDone] = useState(null); // an old trip leaves the list once done; its result must stay on screen
  const query = useQuery({ queryKey: queryKeys.deliveryTripsHome(), queryFn: () => api.deliveryTrips.home() });
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.deliveryTripsHome() });
  const switchPickup = useMutation({
    mutationFn: ({ roundId, pickup }) => api.deliveryRequests.setPickup(roundId, pickup),
    onSettled: refresh,
  });
  const save = useMutation({
    mutationFn: ({ id, body }) => (id ? api.deliveryTrips.update(id, body) : api.deliveryTrips.create(body)),
    onSuccess: () => setForm(null),
    onSettled: refresh,
  });
  const resetSave = save.reset;
  useEffect(() => {
    registerNewTrip?.(() => { resetSave(); setForm({ trip: null, ids: [] }); });
    return () => registerNewTrip?.(null);
  }, [registerNewTrip, resetSave]);

  if (query.isLoading) return <Skeleton height={256} />;
  if (query.isError) {
    return <StatePanel title="โหลดข้อมูลงานคลังไม่สำเร็จ" description={query.error.message} action={<Button type="button" variant="secondary" onClick={() => query.refetch()}>ลองอีกครั้ง</Button>} />;
  }
  const { today, toCheck, toInvoice, waiting, pickups, trips, routes } = query.data;
  const openTrip = trips.find((t) => t.id === openId) ?? (justDone?.id === openId ? justDone : null);
  const openForm = (trip, ids = []) => { save.reset(); setForm({ trip, ids }); };
  const openOrder = (round) => navigate(`/tickets/${round.ticketId}?tab=ship`);
  const week = weekOf(today);
  // IR8: on desktop one trip is a page in place of the lists; a tablet or phone keeps the sheet.
  const deskPage = desktop && openTrip && !form;

  // One list, soonest ship day first (planned, else requested; undated last). Each row has the one action its round waits on.
  const todo = [
    ...toCheck.map((round) => ({ kind: 'check', round })),
    ...waiting.map((round) => ({ kind: 'plan', round })),
    ...pickups.map((round) => ({ kind: 'pickup', round })),
  ].sort((a, b) => shipBy(a.round).localeCompare(shipBy(b.round)) || a.round.roundId - b.round.roundId);

  const todoRow = ({ kind, round }) => {
    const chip = kind !== 'plan' || !round.delayed ? null : <span className="shrink-0 rounded-full bg-warning-bg px-2 py-0.5 text-xs font-bold text-warning-dark">เลื่อนส่ง</span>;
    const extra = kind === 'check' && readOnly ? 'รอคลังตรวจ' : kind === 'check' && round.sentAt ? `ส่งเรื่อง ${shortDate(round.sentAt)}` : null;
    const primary = readOnly ? null
      : kind === 'check' ? <Button type="button" variant="primary" className={BTN} data-testid={`check-${round.roundId}`} onClick={() => openOrder(round)}>ตรวจเอกสาร</Button>
        : kind === 'plan' ? <Button type="button" variant="primary" className={BTN} data-testid={`plan-${round.roundId}`} onClick={() => openForm(null, [round.roundId])}>จัดรอบส่ง</Button>
          : <Button type="button" variant="secondary" className={BTN} data-testid={`pickup-done-${round.roundId}`} onClick={() => setPickupRound(round)}>ลูกค้ารับของแล้ว</Button>;
    // Switching between delivery and customer pickup is rare: it sits in the row's ⋯ menu, not beside the main button.
    const more = readOnly || kind === 'check' ? null : (
      <OverflowMenu
        label="เปลี่ยนวิธีรับของ"
        mobilePlacement="down"
        items={[{ key: 'pickup', label: kind === 'plan' ? 'เปลี่ยนเป็นลูกค้ามารับเอง' : 'เปลี่ยนเป็นส่งให้ลูกค้า', disabled: switchPickup.isPending, onSelect: () => switchPickup.mutate({ roundId: round.roundId, pickup: kind === 'plan' }) }]}
      />
    );
    return (
      <li key={`${kind}-${round.roundId}`} className="grid min-h-12 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-4 py-2 mobile:px-3.5 mobile:py-3">
        <RoundText compact round={round} chip={chip} extra={extra} />
        <div className="col-start-2 row-span-2 row-start-1 flex items-center gap-1.5 mobile:col-span-2 mobile:col-start-1 mobile:row-span-1 mobile:row-start-3 mobile:mt-0.5 mobile:justify-end">{more}{primary}</div>
      </li>
    );
  };

  const invoiceRow = (r) => {
    const row = <RoundText compact round={r} extra={r.forwardedAt ? `ส่งต่อแล้ว ${shortDate(r.forwardedAt)}` : null} />;
    const grid = 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-4 py-2';
    return (
      <li key={r.roundId}>
        {readOnly ? <div className={grid}>{row}</div> : (
          // Feedback #120: open to see the items early. While the invoice is pending the round view reads and attaches files; it has no status action.
          <button type="button" className={`${grid} min-h-11 w-full cursor-pointer border-0 bg-transparent text-left font-[inherit] text-text`} data-testid={`to-invoice-open-${r.roundId}`} onClick={() => openOrder(r)}>
            {row}<Icon name="chevronRight" size={16} className="col-start-2 row-span-2 row-start-1 text-text-muted" />
          </button>
        )}
      </li>
    );
  };

  return (
    <div className={deskPage ? '' : 'grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_340px]'} data-testid="warehouse-home">
      {deskPage ? null : <>
      <Card title="ต้องทำก่อน" hint={`${todo.length} รายการ · เรียงตามคิวส่ง`} testId="todo">
        {todo.length ? <ul className={LIST}>{todo.map(todoRow)}</ul> : <p className={EMPTY}>ไม่มีงานที่ต้องทำ</p>}
        {toInvoice.length ? (
          <details className="border-0 border-t border-solid border-border-subtle" data-testid="to-invoice">
            <summary className="flex min-h-9 cursor-pointer list-none items-center justify-between px-4 py-1.5 text-md font-semibold mobile:min-h-11">
              รอใบกำกับ {toInvoice.length} รายการ<Icon name="chevronRight" size={16} className="text-text-muted" />
            </summary>
            <ul className={`${LIST} border-0 border-t border-solid border-border-subtle`}>{toInvoice.map(invoiceRow)}</ul>
          </details>
        ) : null}
        {switchPickup.error ? <p role="alert" className="m-0 px-4 py-2 text-sm text-danger">{switchPickup.error.message}</p> : null}
      </Card>
      <div className="grid min-w-0 content-start gap-3">
        <Card title="รอบส่งสัปดาห์นี้" hint={weekRangeText(week)} testId="trips">
          <WeekTrips trips={trips} week={week} onOpen={setOpenId} />
        </Card>
        {!phone && pickups.length ? (
          <Card title="ลูกค้ามารับเอง" hint={`${pickups.length} ออเดอร์`} testId="pickups">
            <ul className={LIST}>
              {pickups.map((r) => (
                <li key={r.roundId} className="flex min-h-9 items-center justify-between gap-3 px-4 py-2">
                  <span className="grid min-w-0">
                    <b className="text-md font-semibold [overflow-wrap:anywhere]">{r.customerName || r.projectName || r.displayCode}</b>
                    <small className="text-xs text-text-muted">{[r.invoiceNumber, Number(r.remaining) > 0 ? `${Number(r.remaining).toLocaleString('en-US')} แผ่น` : null].filter(Boolean).join(' · ')}</small>
                  </span>
                  <span className="shrink-0 rounded-full bg-primary-bg px-2 py-0.5 text-xs font-bold text-primary">รอรับ</span>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
      </div>
      </>}

      {pickupRound ? (
        <PickupSheet round={pickupRound} onClose={() => setPickupRound(null)} onDone={() => { setPickupRound(null); refresh(); }} />
      ) : null}
      {openTrip && !form ? (
        <TripSheet readOnly={readOnly} trip={openTrip} today={today} onClose={() => setOpenId(null)} onEdit={() => openForm(openTrip)} onChanged={refresh} onDelivered={setJustDone} onOpenOrder={openOrder} />
      ) : null}
      {form ? (
        <TripFormSheet
          trip={form.trip}
          today={today}
          routes={routes}
          waiting={waiting}
          initialIds={form.trip ? form.trip.rounds.filter((r) => r.state === 'PLANNED').map((r) => r.roundId) : form.ids}
          pending={save.isPending}
          error={save.error?.message}
          onSubmit={(body) => save.mutate({ id: form.trip?.id, body })}
          onClose={() => setForm(null)}
        />
      ) : null}
    </div>
  );
}
