/* Tokens only. The warehouse manager's home (canvas WH1-WH5): what waits on them, what waits to be delivered, and their
 * trips. Every list and action is the server's (DeliveryTripService); no money anywhere. */
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { StatePanel } from '../../components/common/StatePanel.jsx';
import { PHONE_BTN, PhonePill } from '../../components/common/phone.jsx';
import { PhoneActionBar, PhoneBell, PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { useIsDesktop, useIsMobile } from '../../hooks/useIsMobile.js';
import { formatThaiDate } from '../../utils/format.js';
import { TripFormSheet } from './TripFormSheet.jsx';
import { PickupSheet } from './PickupSheet.jsx';
import { TripSheet } from './TripSheet.jsx';
import { dowLong, dowShort, NameModeSwitch, RoundText, tripDayLabel, useNameModeOwner, weekOf, weekRangeText } from './tripText.jsx';

// WH1: on desktop the title sits inside its card; WH2: on a phone it sits above.
const DESK_SECTION = 'flex flex-col overflow-hidden rounded-md border border-border bg-surface [&>:not(h2)]:rounded-none [&>:not(h2)]:border-0';
function Section({ title, hint, children, testId, phone }) {
  return (
    <section className={phone ? 'flex flex-col gap-2' : DESK_SECTION} data-testid={testId} aria-label={title}>
      <h2 className={`m-0 flex flex-wrap items-baseline justify-between gap-2 text-sm font-bold text-text-secondary ${phone ? 'px-1' : 'border-0 border-b border-solid border-border-subtle px-4 py-3'}`}>
        {title}
        {hint ? <span className="font-normal text-text-muted">{hint}</span> : null}
      </h2>
      {children}
    </section>
  );
}

const CARD = 'm-0 list-none divide-y divide-border-subtle overflow-hidden rounded-md border border-border bg-surface p-0';
const EMPTY = 'm-0 rounded-md border border-border bg-surface px-4 py-3 text-sm text-text-muted';


const DAY_PILL = { 'ส่งแล้ว': 'ok', 'ค้างส่ง': 'bad', 'วันนี้': 'warn', 'พรุ่งนี้': 'info', 'วางแผนแล้ว': 'neutral' };

/** Trips grouped by day: this week's (and any older one still open), then a nudge when next week has none. */
function WeekTrips({ trips, today, week, readOnly, phone, onOpen, onCreate }) {
  // This week's trips, any older one still open, and every open trip planned further ahead.
  const rows = trips.filter((t) => t.status !== 'DONE' || (t.deliveryDate >= week.from && t.deliveryDate <= week.to))
    .sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate) || a.id - b.id);
  const nextWeek = trips.some((t) => t.deliveryDate >= week.nextFrom && t.deliveryDate <= week.nextTo);
  return (
    <div className={CARD} data-testid="trip-list">
      {rows.length ? rows.map((t) => {
        const label = tripDayLabel(t, today);
        const delayed = t.rounds.filter((r) => r.state === 'DELAYED').length;
        const done = t.rounds.filter((r) => r.state === 'DELIVERED').length;
        const sub = t.status === 'DONE'
          ? [`ส่งแล้ว ${done}`, delayed ? `เลื่อนส่ง ${delayed}` : null]
          : [`${t.rounds.length} ออเดอร์`, t.timeSlot, t.vehicle];
        return (
          <button key={t.id} type="button" className="flex min-h-14 w-full cursor-pointer items-start gap-3 border-0 border-t border-solid border-border-subtle bg-transparent px-4 py-2.5 text-left text-text first:border-t-0" onClick={() => onOpen(t.id)}>
            <span className="w-12 flex-none">
              <b className="block text-base">{dowShort(t.deliveryDate)} {Number(t.deliveryDate.slice(8))}</b>
              {!phone && label === 'พรุ่งนี้' ? <small className="block text-sm text-text-muted">{label}</small> : null}
            </span>
            <span className="min-w-0 flex-1">
              <b className="block text-base [overflow-wrap:anywhere]">{t.route}</b>
              <small className="block text-sm text-text-muted">{sub.filter(Boolean).join(' · ')}</small>
              {phone ? null : <span className="mt-1.5 inline-flex min-h-9 items-center rounded-md border border-solid border-border-input px-3 text-sm font-bold">{t.status === 'DONE' ? 'ดูรอบส่ง' : 'เปิดรอบส่ง'}</span>}
            </span>
            {phone ? <PhonePill tone={DAY_PILL[label] ?? 'neutral'}>{label}</PhonePill> : null}
            {phone ? <Icon name="chevronRight" size={16} className="mt-1 flex-none text-text-muted" /> : null}
          </button>
        );
      }) : <p className={EMPTY}>{readOnly ? 'ยังไม่มีรอบส่งสัปดาห์นี้' : 'ยังไม่มีรอบส่งสัปดาห์นี้ เลือกออเดอร์ที่รอจัดรอบส่งแล้วกดจัดรอบส่ง'}</p>}
      {!nextWeek && !readOnly ? (
        <div className="flex items-center justify-between gap-3 border-0 border-t border-solid border-border-subtle px-4 py-2.5 text-sm">
          <span className="text-text-muted">สัปดาห์หน้ายังไม่มีรอบส่ง</span>
          <button type="button" className="min-h-11 cursor-pointer border-0 bg-transparent font-[inherit] text-sm font-bold text-link" onClick={onCreate}>สร้างรอบส่งใหม่</button>
        </div>
      ) : null}
    </div>
  );
}

function Kpi({ label, value, unit, sub }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 border-0 border-l border-solid border-border-subtle px-4 py-3 first:border-l-0">
      <small className="text-xs text-text-muted">{label}</small>
      <b className="text-xl tabular-nums">{value} <span className="text-base">{unit}</span></b>
      <small className="text-xs text-text-muted">{sub}</small>
    </div>
  );
}

/** `readOnly`: read-only readers of the outbound leg (CEO, sales) (no checkboxes, no trip or pickup buttons). `embedded`: inside the การขนส่ง page, which owns the h1. */
/** `userId`: whose แสดงชื่อ choice the lists follow (kept per person in this browser). */
export function WarehouseHome({ readOnly = false, embedded = false, userId = null }) {
  useNameModeOwner(userId);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const phone = useIsMobile();
  const desktop = useIsDesktop();
  const [params, setParams] = useSearchParams();
  const [picked, setPicked] = useState([]);
  const [form, setForm] = useState(null); // { trip } to edit, { trip: null } to create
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
    onSuccess: () => { setForm(null); setPicked([]); },
    onSettled: refresh,
  });

  if (query.isLoading) return <Skeleton height={256} />;
  if (query.isError) {
    return <StatePanel title="โหลดข้อมูลงานคลังไม่สำเร็จ" description={query.error.message} action={<Button type="button" variant="secondary" onClick={() => query.refetch()}>ลองอีกครั้ง</Button>} />;
  }
  const { today, toCheck, toInvoice, waiting, pickups, trips, routes } = query.data;
  const selected = picked.filter((id) => waiting.some((r) => r.roundId === id));
  const openTrip = trips.find((t) => t.id === openId) ?? (justDone?.id === openId ? justDone : null);
  const toggle = (id) => setPicked((now) => (now.includes(id) ? now.filter((x) => x !== id) : [...now, id]));
  const openForm = (trip) => { save.reset(); setForm({ trip }); };
  const checkWho = readOnly ? 'รอคลังตรวจ' : 'รอคุณตรวจ';
  const openOrder = (round) => navigate(`/tickets/${round.ticketId}?tab=ship`);

  const week = weekOf(today);
  const weekTrips = trips.filter((t) => t.deliveryDate >= week.from && t.deliveryDate <= week.to);
  const nextTrip = trips.filter((t) => t.status !== 'DONE' && t.deliveryDate >= today).sort((x, y) => x.deliveryDate.localeCompare(y.deliveryDate))[0];
  const delayedCount = waiting.filter((r) => r.delayed).length;
  const oldest = (list, key) => list.map((r) => r[key]).filter(Boolean).sort()[0];
  const onPage = phone && !embedded && openTrip && !form; // WH4: one trip fills the phone, in place of the home
  // IR8: on desktop the trip's page stands in place of the home; embedded in another page it stays a sheet.
  const deskPage = desktop && !embedded && openTrip && !form;

  const checkSection = (
    <Section phone={phone} title={`ขอออกใบกำกับแล้ว · ${checkWho}`} hint={`${toCheck.length} รายการ`} testId="to-check">
      {toCheck.length ? (
        <ul className={CARD}>
          {toCheck.map((r) => (
            <li key={r.roundId}>
              {readOnly ? (
                <div className="flex min-h-14 items-center gap-3 px-4 py-2"><RoundText round={r} handover extra={r.sentAt ? `ส่งเรื่อง ${formatThaiDate(r.sentAt)}` : null} /></div>
              ) : (
                <button type="button" className="flex min-h-14 w-full cursor-pointer items-center gap-3 border-0 bg-transparent px-4 py-2 text-left text-text" onClick={() => openOrder(r)}>
                  <RoundText round={r} handover extra={r.sentAt ? `ส่งเรื่อง ${formatThaiDate(r.sentAt)}` : null} />
                  {phone ? <PhonePill tone="info">ถึงคิวคุณ</PhonePill> : <span className="inline-flex min-h-11 flex-none items-center rounded-md border border-solid border-border-input px-4 text-sm font-bold">ตรวจเอกสาร</span>}
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : <p className={EMPTY}>ไม่มีคำขอที่รอตรวจ</p>}
    </Section>
  );
  const invoiceSection = toInvoice.length ? (
    <Section phone={phone} title="รอออกใบกำกับ" hint={`${toInvoice.length} รายการ`} testId="to-invoice">
      <ul className={CARD}>
        {toInvoice.map((r) => (
          <li key={r.roundId}>
            {readOnly ? (
              <div className="flex items-center gap-3 px-4 py-2">
                <RoundText round={r} handover extra={[r.forwardedAt ? `ส่งต่อแล้ว ${formatThaiDate(r.forwardedAt)}` : null, r.plannedShipDate ? `คิวส่ง ${formatThaiDate(r.plannedShipDate)}` : null].filter(Boolean).join(' · ') || null} />
                {phone ? <PhonePill tone="info">รอผู้ออกใบกำกับ</PhonePill> : null}
              </div>
            ) : (
              // Feedback #120: open to see the items early. While the invoice is pending the round view reads and attaches files; it has no status action.
              <button type="button" className="flex min-h-14 w-full cursor-pointer items-center gap-3 border-0 bg-transparent px-4 py-2 text-left text-text" data-testid={`to-invoice-open-${r.roundId}`} onClick={() => openOrder(r)}>
                <RoundText round={r} handover extra={[r.forwardedAt ? `ส่งต่อแล้ว ${formatThaiDate(r.forwardedAt)}` : null, r.plannedShipDate ? `คิวส่ง ${formatThaiDate(r.plannedShipDate)}` : null].filter(Boolean).join(' · ') || null} />
                {phone ? <PhonePill tone="info">รอผู้ออกใบกำกับ</PhonePill> : null}
                <Icon name="chevronRight" size={16} className="flex-none text-text-muted" />
              </button>
            )}
          </li>
        ))}
      </ul>
    </Section>
  ) : null;
  const pickupSection = (
    <Section phone={phone} title="ลูกค้ามารับเอง" hint={`${pickups.length} ออเดอร์`} testId="pickups">
      {pickups.length ? (
        <ul className={CARD}>
          {pickups.map((r) => (
            <li key={r.roundId} className="flex flex-col gap-1 px-4 py-2">
              {phone && !readOnly ? (
                // Board PK2: the whole row records the handover.
                <button type="button" className="flex min-h-14 w-full cursor-pointer items-center gap-3 border-0 bg-transparent p-0 text-left font-[inherit] text-text" data-testid={`pickup-done-${r.roundId}`} onClick={() => setPickupRound(r)}>
                  <RoundText round={r} />
                  <PhonePill tone="neutral">มารับเอง</PhonePill>
                  <Icon name="chevronRight" size={16} className="flex-none text-text-muted" />
                </button>
              ) : <RoundText round={r} />}
              {readOnly ? null : <div className="flex flex-wrap items-center gap-2">
                {phone ? null : <Button type="button" variant="primary" className="min-h-12" data-testid={`pickup-done-${r.roundId}`} onClick={() => setPickupRound(r)}>ลูกค้ารับของแล้ว</Button>}
                <Button type="button" variant="text" className="min-h-12" disabled={switchPickup.isPending} onClick={() => switchPickup.mutate({ roundId: r.roundId, pickup: false })}>เปลี่ยนเป็นส่งให้ลูกค้า</Button>
              </div>}
            </li>
          ))}
        </ul>
      ) : <p className={EMPTY}>ไม่มีออเดอร์ที่รอลูกค้ามารับ</p>}
      {phone && !readOnly && pickups.length ? <p className="m-0 px-1 text-sm text-text-muted">ลูกค้ามาถึงแล้ว แตะรายการเพื่อบันทึกการรับของ</p> : null}
      {switchPickup.error ? <p role="alert" className="m-0 px-1 text-sm text-danger">{switchPickup.error.message}</p> : null}
    </Section>
  );
  const planButton = !readOnly && selected.length ? (
    <Button type="button" variant="primary" className={phone ? PHONE_BTN : 'min-h-11'} onClick={() => openForm(null)} data-testid="plan-trip">
      จัดรอบส่ง {selected.length} ออเดอร์ที่เลือก
    </Button>
  ) : null;
  const waitingSection = (
    <Section phone={phone} title="ได้ใบกำกับแล้ว · รอจัดรอบส่ง" hint={phone ? (selected.length ? `เลือกแล้ว ${selected.length} จาก ${waiting.length}` : `${waiting.length} ออเดอร์`) : 'เลือกออเดอร์ที่ส่งด้วยกัน แล้วกดจัดรอบส่ง'} testId="waiting">
      {waiting.length ? (
        <div className={CARD}>
          <ul className="m-0 list-none divide-y divide-border-subtle p-0">
            {waiting.map((r) => (
              <li key={r.roundId}>
                <label className={`flex min-h-14 items-start gap-3 px-4 py-2 ${readOnly ? '' : 'cursor-pointer'}`}>
                  {readOnly ? null : <input type="checkbox" className="mt-1 size-5 shrink-0 accent-primary" checked={selected.includes(r.roundId)} onChange={() => toggle(r.roundId)} />}
                  <RoundText round={r} />
                  {r.delayed ? <span className="shrink-0 rounded-full bg-warning-bg px-2 py-0.5 text-xs font-bold text-warning-dark">เลื่อนส่ง</span> : null}
                </label>
                {readOnly ? null : <Button type="button" variant="text" className="mb-1 ml-11 min-h-12" disabled={switchPickup.isPending} onClick={() => switchPickup.mutate({ roundId: r.roundId, pickup: true })}>เปลี่ยนเป็นลูกค้ามารับเอง</Button>}
              </li>
            ))}
          </ul>
          {!phone && !readOnly ? (
            <div className="flex items-center justify-between gap-3 border-0 border-t border-solid border-border-subtle px-4 py-2.5">
              <small className="text-sm text-text-muted">{selected.length ? `เลือกแล้ว ${selected.length} ออเดอร์` : 'ยังไม่ได้เลือกออเดอร์'}</small>
              {planButton}
            </div>
          ) : null}
        </div>
      ) : <p className={EMPTY}>ไม่มีออเดอร์ที่รอจัดรอบส่ง</p>}
      {phone && pickups.length ? <p className="m-0 px-1 text-sm text-text-muted">รายการลูกค้ามารับเองไม่อยู่ในส่วนนี้ จึงไม่ถูกจัดขึ้นรถโดยไม่ตั้งใจ</p> : null}
      {phone && planButton ? <PhoneActionBar>{planButton}</PhoneActionBar> : null}
    </Section>
  );
  const tripsSection = (
    <Section phone={phone} title="รอบส่งสัปดาห์นี้" hint={weekRangeText(week)} testId="trips">
      <WeekTrips trips={trips} today={today} week={week} readOnly={readOnly} phone={phone} onOpen={setOpenId} onCreate={() => openForm(null)} />
    </Section>
  );

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5" data-testid="warehouse-home">
      {phone && !embedded && !onPage ? <PhoneHeader title="หน้าหลัก" action={<PhoneBell />} /> : null}
      {onPage || deskPage ? null : (
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            {embedded || phone ? null : <h1 className="m-0">งานคลัง</h1>}
            <p className="m-0 text-sm text-text-muted">
              {dowLong(today)} {formatThaiDate(today)} · {checkWho} {toCheck.length} · รอจัดรอบส่ง {waiting.length} · รอบส่งสัปดาห์นี้ {weekTrips.length}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3.5">
            {/* IR5: on desktop the switch is a segmented control beside the header's button. */}
            {desktop ? <NameModeSwitch segmented /> : null}
            {readOnly || phone ? null : <Button type="button" variant="primary" onClick={() => openForm(null)} data-testid="new-trip"><Icon name="plus" size={18} />สร้างรอบส่งใหม่</Button>}
          </div>
        </header>
      )}

      {onPage || deskPage || desktop ? null : <NameModeSwitch />}
      {onPage || deskPage ? null : phone ? (
        <div className="flex min-w-0 flex-col gap-5">
          {checkSection}
          {pickupSection}
          {invoiceSection}
          {waitingSection}
          {tripsSection}
          {readOnly ? null : <Button type="button" variant="secondary" className={PHONE_BTN} onClick={() => openForm(null)} data-testid="new-trip"><Icon name="plus" size={18} />สร้างรอบส่งใหม่</Button>}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 overflow-hidden rounded-md border border-border bg-surface min-[1041px]:grid-cols-4" data-testid="warehouse-kpis">
            <Kpi label={`ขอออกใบกำกับแล้ว · ${checkWho}`} value={toCheck.length} unit="รายการ" sub={oldest(toCheck, 'sentAt') ? `เก่าสุดส่ง ${formatThaiDate(oldest(toCheck, 'sentAt'))}` : 'ไม่มีค้างตรวจ'} />
            <Kpi label="รอออกใบกำกับ" value={toInvoice.length} unit="รายการ" sub={oldest(toInvoice, 'forwardedAt') ? `ส่งต่อแล้ว ${formatThaiDate(oldest(toInvoice, 'forwardedAt'))}` : 'ไม่มีค้างออก'} />
            <Kpi label="ได้ใบกำกับแล้ว · รอจัดรอบส่ง" value={waiting.length} unit="ออเดอร์" sub={`เลื่อนส่ง ${delayedCount}`} />
            <Kpi label="รอบส่งสัปดาห์นี้" value={weekTrips.length} unit="รอบ" sub={nextTrip ? `ถัดไป ${dowShort(nextTrip.deliveryDate)} ${formatThaiDate(nextTrip.deliveryDate).replace(/ \d{4}$/, '')}` : 'ยังไม่มีรอบถัดไป'} />
          </div>
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-5">
              {waitingSection}
              {checkSection}
              {pickupSection}
            </div>
            <div className="flex min-w-0 flex-col gap-5">
              {tripsSection}
              {invoiceSection}
            </div>
          </div>
        </>
      )}

      {pickupRound ? (
        <PickupSheet round={pickupRound} onClose={() => setPickupRound(null)} onDone={() => { setPickupRound(null); refresh(); }} />
      ) : null}
      {openTrip && !form ? (
        <TripSheet asPage={onPage} desk={Boolean(deskPage)} readOnly={readOnly} trip={openTrip} today={today} onClose={() => setOpenId(null)} onEdit={() => openForm(openTrip)} onChanged={refresh} onDelivered={setJustDone} onOpenOrder={openOrder} />
      ) : null}
      {form ? (
        <TripFormSheet
          trip={form.trip}
          today={today}
          routes={routes}
          waiting={waiting}
          initialIds={form.trip ? form.trip.rounds.filter((r) => r.state === 'PLANNED').map((r) => r.roundId) : selected}
          pending={save.isPending}
          error={save.error?.message}
          onSubmit={(body) => save.mutate({ id: form.trip?.id, body })}
          onClose={() => setForm(null)}
        />
      ) : null}
    </div>
  );
}
