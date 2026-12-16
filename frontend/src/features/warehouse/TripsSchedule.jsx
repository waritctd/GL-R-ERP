/* Tokens only. Spec 0023 p6: รอบการจัดส่ง, the trips as one table: one row per job on a trip, soonest first, with its
 * invoice numbers, เอกสารอื่น ๆ (any warehouse person types it), the place with its map, and เปิดดู for the trip dialog.
 * The warehouse manager creates and edits trips from here; everyone else reads (the server decides, DeliveryTripService). */
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { StatePanel } from '../../components/common/StatePanel.jsx';
import { formatThaiDate } from '../../utils/format.js';
import { cn } from '../../utils/cn.js';
import { TripFormSheet } from './TripFormSheet.jsx';
import { TripSheet } from './TripSheet.jsx';
import { dowShort, mapHref, useNameModeOwner } from './tripText.jsx';
import { shipStatusGroup, shipStatusLabel, useShipStatuses } from '../tickets/delivery/shipStatusCatalog.js';

const GRID = 'md:grid md:grid-cols-[9rem_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,1.3fr)_5rem] md:items-start md:gap-3';
const HEAD = ['วันที่ส่งสินค้า', 'ชื่อที่ออกใบกำกับ', 'เลขที่ใบกำกับ', 'เอกสารอื่น ๆ', 'สถานที่ส่ง', ''];

// The ranges of the trips tab (spec 0023 p6). The server picks and orders the trips: this week and next week soonest first, all newest first.
const RANGES = [['THIS_WEEK', 'สัปดาห์นี้'], ['NEXT_WEEK', 'สัปดาห์หน้า'], ['ALL', 'ทั้งหมด']];

/** One row per (trip, job), in the server's order: the trip's rounds of one job share a name, a place and เอกสารอื่น ๆ; their invoice numbers add up. */
export function scheduleRows(trips) {
  return trips
    .flatMap((trip) => {
      const byJob = new Map();
      trip.rounds.forEach((r) => byJob.set(r.ticketId, [...(byJob.get(r.ticketId) ?? []), r]));
      return [...byJob.entries()].map(([ticketId, rounds]) => {
        const first = rounds[0];
        const invoiceNames = [...new Set(rounds.map((r) => r.customerName).filter(Boolean))];
        return {
          key: `${trip.id}-${ticketId}`, trip, ticketId, rounds,
          // Every distinct invoice name of the job's rounds on this trip, in round order; the first round's fallback when none has one.
          names: invoiceNames.length ? invoiceNames : [first.projectName || first.displayCode],
          invoices: [...new Set(rounds.map((r) => r.invoiceNumber).filter(Boolean))],
          otherDocs: rounds.find((r) => r.otherDocs)?.otherDocs ?? '',
          // Every distinct address of the job on this trip, each with its own map: the driver must not miss one.
          places: [...new Map(rounds.filter((r) => !r.customerPickup && (r.deliveryAddress || r.deliveryMapUrl))
            .map((r) => [`${r.deliveryAddress ?? ''}|${r.deliveryMapUrl ?? ''}`, { address: r.deliveryAddress ?? null, map: mapHref(r) }])).values()],
          pickup: rounds.every((r) => r.customerPickup),
          // The delivery status shows on every row (p11): delivered by the trip or on the job's page, delayed, or the status the request carries.
          state: rounds.every((r) => r.state === 'DELIVERED' || shipStatusGroup(r.shipStatus) === 'DELIVERED') ? 'ส่งแล้ว' : rounds.every((r) => r.state === 'DELAYED') ? 'เลื่อนส่ง'
            : (['DAMAGED', 'DOC_CORRECTED', 'OTHER'].includes(first.shipStatus) || String(first.shipStatus ?? '').startsWith('OWN_')) ? shipStatusLabel(first.shipStatus) : null,
        };
      });
    });
}

/** เอกสารอื่น ๆ: a plain line for readers; an input with its own บันทึก for the warehouse, saved per trip and job. */
function OtherDocs({ row, editable }) {
  const queryClient = useQueryClient();
  const [text, setText] = useState(row.otherDocs);
  useEffect(() => setText(row.otherDocs), [row.otherDocs]);
  const save = useMutation({
    mutationFn: () => api.deliveryTrips.setOtherDocs(row.trip.id, row.ticketId, text.trim()),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.deliveryTripsHome() }),
  });
  if (!editable) return <span className="text-sm [overflow-wrap:anywhere]">{row.otherDocs || '—'}</span>;
  const dirty = text.trim() !== (row.otherDocs ?? '');
  return (
    <span className="flex flex-col gap-1">
      <span className="flex flex-wrap items-center gap-1.5">
        <input
          className="min-h-11 w-full min-w-32 flex-1 rounded-md border border-border-input bg-surface px-2.5 text-sm md:min-h-8"
          value={text}
          maxLength={500}
          placeholder="เช่น ใบส่งของ ใบรับประกัน"
          aria-label={`เอกสารอื่น ๆ ของ ${row.names.join(', ')}`}
          data-testid={`other-docs-${row.key}`}
          onChange={(e) => { save.reset(); setText(e.target.value); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && dirty) { e.preventDefault(); save.mutate(); } }}
        />
        {dirty ? (
          <Button type="button" variant="secondary" size="sm" className="min-h-11 shrink-0 md:min-h-8" disabled={save.isPending} data-testid={`other-docs-save-${row.key}`} onClick={() => save.mutate()}>
            {save.isPending ? 'กำลังบันทึก…' : 'บันทึก'}
          </Button>
        ) : null}
      </span>
      {save.isSuccess && !dirty ? <small role="status" className="text-xs text-success-dark">บันทึกแล้ว</small> : null}
      {save.error ? <small role="alert" className="text-xs text-danger">{save.error.message}</small> : null}
    </span>
  );
}

/** `planner`: the warehouse manager (create, edit, cancel, deliver). `warehouse`: any warehouse person (เลื่อนส่ง, เอกสารอื่น ๆ). */
export function TripsSchedule({ planner = false, warehouse = false, userId = null, registerNewTrip = null }) {
  useNameModeOwner(userId);
  useShipStatuses();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [form, setForm] = useState(null); // { trip } to edit, { trip: null } to create
  const [justDone, setJustDone] = useState(null); // an old trip leaves the list once done; its result must stay on screen
  // The open trip lives in the address (?trip=), so the phone's back gesture closes it and a notice can link to it.
  const openId = Number(params.get('trip')) || null;
  const setOpenId = (id) => setParams((cur) => { const next = new URLSearchParams(cur); if (id) next.set('trip', String(id)); else next.delete('trip'); return next; });
  const [range, setRange] = useState('THIS_WEEK');
  const [search, setSearch] = useState('');
  const q = search.trim();
  // `home` still gives the requests waiting for a trip and the recent routes (the trip form); `list` is the tab's own, bounded and searchable.
  const query = useQuery({ queryKey: queryKeys.deliveryTripsHome(), queryFn: () => api.deliveryTrips.home() });
  const list = useQuery({ queryKey: queryKeys.deliveryTripsList(range, q), queryFn: () => api.deliveryTrips.list({ range, q }), placeholderData: (prev) => prev });
  const shown = list.data?.trips ?? [];
  const wanted = !openId || shown.some((t) => t.id === openId) || query.data?.trips.some((t) => t.id === openId);
  // A link to a trip outside the range on screen (a driver's notice) widens the range to ทั้งหมด.
  useEffect(() => {
    if (list.data && !wanted && range !== 'ALL' && !list.isPlaceholderData) setRange('ALL');
  }, [list.data, list.isPlaceholderData, wanted, range]);
  // A trip step moves its requests' status and dates: the report, the round pages and the jobs' delivery tabs refetch too (p11).
  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.deliveryTripsHome() }),
    queryClient.invalidateQueries({ queryKey: ['delivery-rounds'] }),
    queryClient.invalidateQueries({ queryKey: queryKeys.deliveryRequests(null).slice(0, 2) }),
  ]);
  const save = useMutation({
    mutationFn: ({ id, body }) => (id ? api.deliveryTrips.update(id, body) : api.deliveryTrips.create(body)),
    onSuccess: () => setForm(null),
    onSettled: refresh,
  });
  const resetSave = save.reset;
  useEffect(() => {
    if (!planner) return undefined;
    registerNewTrip?.(() => { resetSave(); setForm({ trip: null }); });
    return () => registerNewTrip?.(null);
  }, [planner, registerNewTrip, resetSave]);

  if (query.isLoading) return <Skeleton height={256} />;
  if (query.isError) {
    return <StatePanel title="โหลดรอบการจัดส่งไม่สำเร็จ" description={query.error.message} action={<Button type="button" variant="secondary" onClick={() => query.refetch()}>ลองอีกครั้ง</Button>} />;
  }
  const { today, waiting, trips, routes } = query.data;
  const rows = scheduleRows(shown);
  const openTrip = shown.find((t) => t.id === openId) ?? trips.find((t) => t.id === openId) ?? (justDone?.id === openId ? justDone : null);
  const openOrder = warehouse ? (round) => navigate(`/tickets/${round.ticketId}?tab=ship`) : null;

  return (
    <section className="min-w-0 rounded-md border border-border bg-surface" aria-label="รอบการจัดส่ง" data-testid="trips-schedule">
      <div className="flex flex-wrap items-center gap-2 border-0 border-b border-solid border-border-subtle px-4 py-2" data-testid="trips-filters">
        <div className="flex gap-1" role="group" aria-label="ช่วงเวลา">
          {RANGES.map(([code, label]) => (
            <Button key={code} type="button" size="sm" variant={range === code ? 'primary' : 'secondary'} className="min-h-11 md:min-h-8" aria-pressed={range === code}
              data-testid={`trips-range-${code}`} onClick={() => setRange(code)}>{label}</Button>
          ))}
        </div>
        <input type="search" aria-label="ค้นหารอบการจัดส่ง" placeholder="ค้นหาเลขใบกำกับ ลูกค้า โครงการ เอกสารอื่น ๆ คนขับ" maxLength={100}
          className="min-h-11 min-w-48 flex-1 rounded-md border border-border-input bg-surface px-3 text-sm md:min-h-8" value={search} data-testid="trips-search"
          onChange={(e) => setSearch(e.target.value)} />
      </div>
      <div className={cn(GRID, 'hidden border-0 border-b border-solid border-border-subtle px-4 py-2 text-xs font-bold text-text-muted md:grid')} aria-hidden="true">
        {HEAD.map((h, i) => <span key={h || i}>{h}</span>)}
      </div>
      {rows.length ? (
        <ul className="m-0 list-none divide-y divide-border-subtle p-0">
          {rows.map((row) => (
            <li key={row.key} className={cn(GRID, 'flex flex-col gap-1.5 px-4 py-3 md:py-2.5')} data-testid="trip-row">
              <span className="grid">
                <b className="text-sm font-semibold">{dowShort(row.trip.deliveryDate)} {formatThaiDate(row.trip.deliveryDate)}</b>
                <small className="text-xs text-text-muted">{[row.trip.timeSlot, row.trip.vehicleType ?? row.trip.route, row.state].filter(Boolean).join(' · ')}</small>
              </span>
              <b className="text-md font-semibold [overflow-wrap:anywhere] md:text-sm">{row.names.map((n) => <span key={n} className="block">{n}</span>)}</b>
              <span className="text-sm [overflow-wrap:anywhere]"><span className="text-text-muted md:hidden">ใบกำกับ </span>{row.invoices.length ? row.invoices.join(', ') : '—'}</span>
              <span className="flex flex-col gap-0.5"><span className="text-xs text-text-muted md:hidden">เอกสารอื่น ๆ</span><OtherDocs row={row} editable={warehouse && row.trip.status === 'OPEN'} /></span>
              <span className="flex flex-col gap-1 text-sm">
                {row.pickup || !row.places.length ? <span className="[overflow-wrap:anywhere]">{row.pickup ? 'ลูกค้ามารับเอง' : 'ยังไม่ระบุที่ส่ง'}</span> : row.places.map((p, i) => (
                  <span key={i} className="flex flex-col gap-1">
                    <span className="[overflow-wrap:anywhere] whitespace-pre-line">{p.address || 'ยังไม่ระบุที่ส่ง'}</span>
                    {p.map ? (
                      <a href={p.map} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1 text-primary md:min-h-0" data-testid="trip-row-map">
                        <Icon name="mapPin" size={14} />เปิดแผนที่
                      </a>
                    ) : null}
                  </span>
                ))}
              </span>
              <Button type="button" variant="secondary" size="sm" className="min-h-11 self-start md:min-h-8" data-testid={`trip-open-${row.trip.id}`} onClick={() => setOpenId(row.trip.id)}>เปิดดู</Button>
            </li>
          ))}
        </ul>
      ) : <p className="m-0 px-4 py-3 text-sm text-text-muted" data-testid="trips-empty">{q || range !== 'THIS_WEEK' ? 'ไม่พบรอบการจัดส่งตามที่เลือก' : 'ยังไม่มีรอบการจัดส่ง เลือก ตามรอบรถ ที่ปุ่ม ⋯ ของคำขอในแท็บ ส่งของออก'}</p>}
      {list.data?.truncated ? <p role="status" className="m-0 border-0 border-t border-solid border-border-subtle px-4 py-2 text-xs text-text-muted" data-testid="trips-truncated">แสดงเฉพาะรอบล่าสุด 300 รอบ ใช้ช่องค้นหาเพื่อหารอบที่เก่ากว่า</p> : null}
      {list.isError ? <p role="alert" className="m-0 px-4 py-2 text-sm text-danger">โหลดรายการไม่สำเร็จ {list.error.message}</p> : null}

      {openTrip && !form ? (
        <TripSheet canEdit={planner} canDelay={warehouse} trip={openTrip} today={today} onClose={() => setOpenId(null)}
          onEdit={() => { save.reset(); setForm({ trip: openTrip }); }} onChanged={refresh} onDelivered={setJustDone} onOpenOrder={openOrder} />
      ) : null}
      {form ? (
        <TripFormSheet
          trip={form.trip}
          today={today}
          routes={routes}
          waiting={waiting}
          initialIds={form.trip ? form.trip.rounds.filter((r) => r.state === 'PLANNED').map((r) => r.roundId) : []}
          pending={save.isPending}
          error={save.error?.message}
          onSubmit={(body) => save.mutate({ id: form.trip?.id, body })}
          onClose={() => setForm(null)}
        />
      ) : null}
    </section>
  );
}
