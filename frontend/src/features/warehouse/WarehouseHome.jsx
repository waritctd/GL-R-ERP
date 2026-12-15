/* Tokens only. ส่งของออก (canvas WH1-WH5, spec 0023 p1-p3; request #140 boards Q1A/Q1B): one list of every delivery request, in
 * four views (ต้องทำ, อยู่ในรอบรถ, ส่งแล้ว, ทั้งหมด), the to-do list first. What waits on the warehouse and what waits to be
 * delivered, pickups included (told apart by their status). Each row's name opens the request's page; its ⋯ sets the
 * delivery status, and ตามรอบรถ opens the delivery form. The trips are the รอบการจัดส่ง tab (TripsSchedule). Every list and
 * action is the server's (DeliveryTripService, DeliveryRequestService); no money anywhere. The view, search and days live in
 * the address (?view= ?q= ?from= ?to=), so back and refresh keep them. */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import { PhoneChips } from '../../components/common/phone.jsx';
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
const FIELD = 'min-h-9 min-w-0 mobile:min-h-12';
const VIEWS = ['TODO', 'ON_TRIP', 'DELIVERED', 'ALL'];
const GROUP_LABEL = { TODO: 'ต้องทำ', ON_TRIP: 'อยู่ในรอบรถ', DELIVERED: 'ส่งแล้ว' };
// The sub line of each count card (board Q1A): what the group means.
const CARD_SUB = { TODO: 'งานที่รอคลังดำเนินการ', ON_TRIP: 'จัดรอบรถแล้ว ติดตามต่อที่ รอบการจัดส่ง' };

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

/** The count cards (board Q1A/Q1B): ต้องทำ, อยู่ในรอบรถ, ส่งแล้ว, each a button that picks its view. */
function CountCards({ counts, view, onPick, delivered }) {
  const cards = [['TODO', 'ต้องทำ', counts.todo], ['ON_TRIP', 'อยู่ในรอบรถ', counts.onTrip], ['DELIVERED', 'ส่งแล้ว', counts.delivered]];
  return (
    <div className="grid grid-cols-3 gap-3 mobile:gap-2" data-testid="out-cards">
      {cards.map(([code, label, n]) => (
        <button key={code} type="button" aria-pressed={view === code} data-testid={`out-card-${code}`} onClick={() => onPick(code)}
          className={cn('min-w-0 cursor-pointer rounded-md border-2 border-solid bg-surface p-3.5 text-left font-[inherit] text-text mobile:p-2.5', view === code ? 'border-primary' : 'border-border')}>
          <span className="block text-sm text-text-muted">{label}</span>
          <b className="block text-xl-minus font-bold leading-tight">{n} <span className="text-sm font-normal mobile:hidden">รายการ</span></b>
          <span className="mt-0.5 block text-xs text-text-muted mobile:hidden">{code === 'DELIVERED' ? delivered : CARD_SUB[code]}</span>
        </button>
      ))}
    </div>
  );
}

/** `readOnly`: readers of the outbound leg who may not set a status (CEO, sales, warehouse staff who are not the manager): no
 * status menu, check or pickup buttons; the names still open the request's page, and ดูรอบรถ is a plain link.
 * Lives inside the การขนส่ง page, which owns the title, the date and the counts.
 * `userId`: whose แสดงชื่อ choice the lists follow (kept per person in this browser). */
export function WarehouseHome({ readOnly = false, userId = null }) {
  useNameModeOwner(userId);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const view = VIEWS.includes(params.get('view')) ? params.get('view') : 'TODO';
  const q = params.get('q') ?? '';
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const [search, setSearch] = useState(q);
  const [pickupRound, setPickupRound] = useState(null);
  const [sheet, setSheet] = useState(null); // { round, status } for the status sheet
  const [deliveryRound, setDeliveryRound] = useState(null); // the round whose delivery form is open
  const [notice, setNotice] = useState(null);
  // One address, one list: ?leg= stays, the rest of the filters are replaced (back never walks through every keystroke).
  const setFilters = useCallback((patch) => setParams((cur) => {
    const next = new URLSearchParams(cur);
    Object.entries(patch).forEach(([k, v]) => { if (v && !(k === 'view' && v === 'TODO')) next.set(k, v); else next.delete(k); });
    return next;
  }, { replace: true }), [setParams]);
  useEffect(() => {
    const timer = setTimeout(() => { if (search.trim() !== q) setFilters({ q: search.trim() }); }, 300);
    return () => clearTimeout(timer);
  }, [search, q, setFilters]);
  const query = useQuery({
    queryKey: queryKeys.deliveryTripsOutbound({ view, q, from, to }),
    queryFn: () => api.deliveryTrips.outbound({ view, q, from, to }),
    placeholderData: (prev) => prev, // no skeleton flash on each keystroke
  });
  // The status shows on every page that shows it (spec 0023 p11): the job's tab, the round page and the report refetch too.
  // The outbound list sits under the home key, so this one invalidate refreshes every view and filter.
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
  const { today, counts, items, truncated } = query.data;
  const implicitRange = view === 'DELIVERED' && !from && !to; // the server's own last 30 days
  const shownFrom = from || (implicitRange ? query.data.from : '') || '';
  const shownTo = to || (implicitRange ? query.data.to : '') || '';
  const datesApply = view === 'DELIVERED' || view === 'ALL'; // the range cuts ส่งแล้ว only
  const filtered = Boolean(q || (datesApply && (from || to)));
  const openOrder = (round) => navigate(`/tickets/${round.ticketId}?tab=ship`);
  const roundPage = (round) => `/shipping/rounds/${round.roundId}`;
  const pick = (round, status) => {
    setNotice(null);
    setStatus.reset();
    if (status === 'BY_ROUND' && round.status === 'INVOICED') { setDeliveryRound(round); return; }
    if (NEEDS_SHEET.has(status)) { setSheet({ round, status }); return; }
    setStatus.mutate({ round, status });
  };
  const clearFilters = () => { setSearch(''); setFilters({ q: '', from: '', to: '' }); };
  // Changing one end of the shown 30 days keeps the other end, so the range does not collapse to a single open end.
  const setDay = (key, value) => setFilters(implicitRange ? { from: shownFrom, to: shownTo, [key]: value } : { [key]: value });

  // Each row has the one action its request waits on. A TODO row's kind is its status: SENT is checked, FORWARDED waits for the
  // invoice (the collapsed section), an invoiced pickup is handed over, the rest wait for a trip.
  const kindOf = (item) => (item.group === 'ON_TRIP' ? 'trip' : item.group === 'DELIVERED' ? 'done' : item.round.status === 'SENT' ? 'check'
    : item.round.status === 'FORWARDED' ? 'invoice' : item.round.customerPickup ? 'pickup' : 'plan');
  const rows = items.map((item) => ({ ...item, kind: kindOf(item) }));
  const invoiceRows = rows.filter((r) => r.kind === 'invoice');
  // The to-do view: soonest ship day first (planned, else requested; undated last), the invoice waits folded below.
  const listRows = view === 'TODO'
    ? rows.filter((r) => r.kind !== 'invoice').sort((a, b) => shipBy(a.round).localeCompare(shipBy(b.round)) || a.round.roundId - b.round.roundId)
    : rows;

  const listRow = ({ kind, round, group, tripId, tripDate, tripSlot, tripVehicleType, shipDay }) => {
    const groupChip = view === 'ALL' ? <span className="shrink-0 rounded-full border border-solid border-border px-2 py-0.5 text-xs text-text-secondary" data-testid={`row-group-${round.roundId}`}>{GROUP_LABEL[group]}</span> : null;
    if (kind === 'invoice') return invoiceRow(round, groupChip);
    const chip = (
      <>
        <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-xs font-bold', SHIP_TONE[round.shipStatus] ?? (round.shipStatus ? 'bg-info-bg text-info' : 'bg-surface-muted text-text-secondary'))} data-testid={`row-status-${round.roundId}`}>
          {shipStatusLabel(round.shipStatus)}
        </span>
        {kind === 'plan' && round.delayed ? <span className="shrink-0 rounded-full bg-warning-bg px-2 py-0.5 text-xs font-bold text-warning-dark">เลื่อนส่ง</span> : null}
        {groupChip}
      </>
    );
    const extra = kind === 'check' && readOnly ? 'รอคลังตรวจ' : kind === 'check' && round.sentAt ? `ส่งเรื่อง ${shortDate(round.sentAt)}`
      : kind === 'pickup' && !String(round.shipStatus ?? '').startsWith('PICKUP_') ? 'ลูกค้ามารับเอง' : null;
    // ON_TRIP and DELIVERED say where and when instead of the queue date.
    const line2 = kind === 'trip' ? `รอบรถ ${formatThaiDate(tripDate)}${[tripSlot, tripVehicleType].filter(Boolean).map((v) => ` · ${v}`).join('')}`
      : kind === 'done' ? `ส่งเมื่อ ${shipDay ? formatThaiDate(shipDay) : '—'}` : null;
    const primary = kind === 'trip'
      ? <Button type="button" variant="secondary" className={BTN} data-testid={`view-trip-${round.roundId}`} onClick={() => navigate({ search: `?leg=trips&trip=${tripId}` })}>ดูรอบรถ</Button>
      : readOnly || kind === 'done' || kind === 'plan' ? null
        : kind === 'check' ? <Button type="button" variant="primary" className={BTN} data-testid={`check-${round.roundId}`} onClick={() => openOrder(round)}>ตรวจเอกสาร</Button>
          : <Button type="button" variant="secondary" className={BTN} data-testid={`pickup-done-${round.roundId}`} onClick={() => setPickupRound(round)}>ลูกค้ารับของแล้ว</Button>;
    // Spec 0023 p3: the ⋯ is the status picker. ตามรอบรถ on an invoiced request opens the delivery form.
    const more = readOnly ? null : (
      <OverflowMenu
        label="เปลี่ยนสถานะ"
        sheetTitle={`เปลี่ยนสถานะ · ${round.customerName || round.displayCode}`}
        mobilePlacement="down"
        triggerProps={{ 'data-testid': `status-menu-${round.roundId}` }}
        items={STATUS_CHOICES.filter((s) => !(kind === 'done' && s.code === 'BY_ROUND')).map((s) => ({ // nothing left to put on a trip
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
        <RoundText compact round={round} chip={chip} extra={extra} nameTo={roundPage(round)} nameState={BACK} {...(line2 ? { dateText: null, line2 } : {})} />
        <div className="col-start-2 row-span-2 row-start-1 flex items-center gap-1.5 mobile:col-span-2 mobile:col-start-1 mobile:row-span-1 mobile:row-start-3 mobile:mt-0.5 mobile:justify-end">{more}{primary}</div>
      </li>
    );
  };

  const unconfirmed = invoiceRows.filter((r) => r.round.invoiceFileUnconfirmed).length;
  function invoiceRow(r, groupChip = null) {
    const row = <RoundText compact round={r} chip={groupChip} extra={r.forwardedAt ? `ส่งต่อแล้ว ${shortDate(r.forwardedAt)}` : null} nameTo={readOnly ? roundPage(r) : null} nameState={BACK} />;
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
  }

  const TITLE = { TODO: 'ต้องทำก่อน', ON_TRIP: 'อยู่ในรอบรถ', DELIVERED: 'ส่งแล้ว', ALL: 'ทั้งหมด' };
  const HINT = { TODO: `${listRows.length} รายการ · เรียงตามคิวส่ง`, ON_TRIP: `${items.length} รายการ · ติดตามต่อที่ รอบการจัดส่ง`,
    DELIVERED: `${items.length} รายการ · ใหม่ก่อน`, ALL: `${items.length} รายการที่ตรงกับตัวกรอง` };
  const chipItems = [['TODO', 'ต้องทำ', counts.todo], ['ON_TRIP', 'อยู่ในรอบรถ', counts.onTrip], ['DELIVERED', 'ส่งแล้ว', counts.delivered], ['ALL', 'ทั้งหมด', counts.all]]
    .map(([id, label, n]) => ({ id, label: `${label} ${n}` }));

  return (
    <div className="grid min-w-0 gap-3" data-testid="warehouse-home">
      <CountCards counts={counts} view={view} onPick={(v) => setFilters({ view: v })} delivered={from || to ? 'ตามช่วงวันที่เลือก' : '30 วันล่าสุด'} />
      <div className="grid min-w-0 gap-2.5 rounded-md border border-border bg-surface p-3" data-testid="out-filters">
        <div className="flex flex-wrap items-center gap-2 mobile:grid">
          <input type="search" aria-label="ค้นหาส่งของออก" placeholder="ค้นหาลูกค้า เลขที่ใบกำกับ เลขงาน หมายเหตุ" maxLength={100}
            className={cn(FIELD, 'min-w-48 flex-1 rounded-md border border-border-input bg-surface px-3 text-sm')} value={search} data-testid="out-search"
            onChange={(e) => setSearch(e.target.value)} />
          <PhoneChips label="มุมมองส่งของออก" value={view} onChange={(v) => setFilters({ view: v })} items={chipItems} scroll className="min-w-0 max-w-full" />
          {datesApply ? (
            <div className="flex flex-wrap items-center gap-1.5 mobile:grid mobile:grid-cols-[1fr_1fr_auto]">
              <span className="text-sm font-semibold mobile:col-span-3">วันที่ส่ง</span>
              <ThaiDateInput aria-label="วันที่ส่ง ตั้งแต่" className={FIELD} wrapperClassName="w-40 mobile:w-full" value={shownFrom} max={shownTo || undefined} onChange={(e) => setDay('from', e.target.value)} />
              <span aria-hidden="true" className="text-text-muted mobile:hidden">ถึง</span>
              <ThaiDateInput aria-label="วันที่ส่ง ถึง" className={FIELD} wrapperClassName="w-40 mobile:w-full" value={shownTo} min={shownFrom || undefined} onChange={(e) => setDay('to', e.target.value)} />
              <Button type="button" variant="text" className={BTN} data-testid="out-clear-dates" onClick={() => setFilters({ from: '', to: '' })}>ล้าง</Button>
            </div>
          ) : null}
        </div>
        {view === 'ALL' && !from && !to ? <p className="m-0 text-xs text-text-muted" data-testid="out-default-range-all">ส่งแล้วแสดง 30 วันล่าสุด</p> : null}
      </div>
      {notice || setStatus.error ? (
        <p role={setStatus.error ? 'alert' : 'status'} className={cn('m-0 rounded-md border px-3 py-2 text-sm', setStatus.error ? 'border-danger bg-danger-bg text-danger' : 'border-border bg-surface-subtle text-text')} data-testid="out-notice">
          {setStatus.error?.message ?? notice}
        </p>
      ) : null}
      <Card title={TITLE[view]} hint={HINT[view]} testId={view === 'TODO' ? 'todo' : `out-${view.toLowerCase()}`}>
        {implicitRange ? <p className="m-0 px-4 pt-2 text-xs text-text-muted" data-testid="out-default-range">แสดง 30 วันล่าสุด · เปลี่ยนช่วงวันที่เพื่อดูย้อนหลัง</p> : null}
        {listRows.length ? <ul className={LIST}>{listRows.map(listRow)}</ul> : (
          <div className="grid justify-items-center gap-2 px-4 py-4" data-testid="out-empty">
            <p className="m-0 text-sm text-text-muted">{filtered ? 'ไม่พบรายการที่ตรงกับตัวกรอง' : view === 'TODO' ? 'ไม่มีงานที่ต้องทำ' : 'ยังไม่มีรายการ'}</p>
            {filtered ? <Button type="button" variant="secondary" className={BTN} data-testid="out-clear-filters" onClick={clearFilters}>ล้างตัวกรอง</Button> : null}
          </div>
        )}
        {view === 'TODO' && invoiceRows.length ? (
          <details className="border-0 border-t border-solid border-border-subtle" data-testid="to-invoice">
            <summary className="flex min-h-9 cursor-pointer list-none items-center justify-between px-4 py-1.5 text-md font-semibold mobile:min-h-11">
              รอใบกำกับ {invoiceRows.length} รายการ{unconfirmed ? ` · แนบไฟล์แล้วยังไม่ยืนยัน ${unconfirmed}` : ''}<Icon name="chevronRight" size={16} className="text-text-muted" />
            </summary>
            <ul className={`${LIST} border-0 border-t border-solid border-border-subtle`}>{invoiceRows.map((r) => invoiceRow(r.round))}</ul>
          </details>
        ) : null}
        {truncated ? <p role="status" className="m-0 border-0 border-t border-solid border-border-subtle px-4 py-2 text-xs text-text-muted" data-testid="out-truncated">แสดงเฉพาะ 300 รายการแรก ใช้ตัวกรองให้แคบลงเพื่อดูรายการที่เหลือ</p> : null}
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
