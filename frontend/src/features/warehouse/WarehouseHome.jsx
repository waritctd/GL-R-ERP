/* Tokens only. ส่งของออก, the delivery desk (request #141, spec 0026): one paged list of every request sales sent to the warehouse, in the
 * warehouse manager's own words. Two groups: รอออกใบกำกับภาษี / อยู่ในคิวรอส่ง (every request not yet delivered) and ส่งสินค้าแล้ว (what she
 * recorded, or what was delivered before this list). Opens on ทั้งหมด, newest day first. The status menu sits in each row (hers too);
 * a status on the delivered side opens the record dialog and saves both together. Only she records deliveries and sets statuses;
 * everyone else reads. Every list and rule is the server's (DeliveryTripService#outbound, DeliveryRequestService); no money anywhere.
 * The view, search, days, sort and page live in the address (?view= ?q= ?from= ?to= ?sort= ?dir= ?page=), so back and refresh keep them. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import { PhoneChips } from '../../components/common/phone.jsx';
import { QuarterStepper } from '../../components/common/QuarterStepper.jsx';
import { currentQuarter, quarterOf, quarterRange } from '../../utils/quarter.js';
import { StatePanel } from '../../components/common/StatePanel.jsx';
import { OverflowMenu } from '../../components/common/OverflowMenu.jsx';
import { bangkokTodayIso, formatThaiDate } from '../../utils/format.js';
import { downloadBlob } from '../../utils/download.js';
import { cn } from '../../utils/cn.js';
import { RecordDeliverySheet } from '../tickets/delivery/RecordDeliverySheet.jsx';
import { ShipStatusSheet, shipTone, UNSET_STATUS } from '../tickets/delivery/ShipStatusSheet.jsx';
import { shipStatusLabel, useShipStatuses } from '../tickets/delivery/shipStatusCatalog.js';
import { ScheduleDeliverySheet } from './ScheduleDeliverySheet.jsx';
import { PickupSheet } from './PickupSheet.jsx';
import { ShipStatusManager } from './ShipStatusManager.jsx';
import { useNameModeOwner } from './tripText.jsx';
import { GoodsIssueForm, GoodsIssueHistory, GoodsIssueView } from './GoodsIssue.jsx';

const SIZE = 50;
const BACK = { back: '/fulfilment?leg=out', backLabel: 'ส่งของออก' };
const BTN = 'min-h-8 mobile:min-h-11';
const FIELD = 'min-h-9 min-w-0 mobile:min-h-12';
const VIEWS = ['ALL', 'QUEUE', 'DELIVERED'];
const SORTS = ['date', 'customer', 'doc', 'status'];
// The statuses that need a reason or a remark open the status sheet; the others are set at once.
const NEEDS_SHEET = new Set(['DAMAGED', 'DOC_CORRECTED', 'CANCELLED', 'OTHER']);
const COLUMNS = [['date', 'วันที่ส่งสินค้า'], ['customer', 'ชื่อลูกค้าที่ออกใบกำกับภาษี'], ['doc', 'เลขที่ใบกำกับ / เอกสารอื่นๆ'], ['status', 'สถานะของงาน'], [null, 'หมายเหตุ'], [null, 'การทำงานต่อ']];
// DD3's column widths (15 / 19 / 15 / 19 / 16 / 16), with หมายเหตุ (mostly "–") giving 4 points to the actions so two buttons sit side by side. Fixed shares, never `auto`: every row is its own grid, so an `auto` actions column
// sized itself to each row's buttons and moved every column after it (rows with no button, imported rows).
const GRID = 'grid-cols-[minmax(0,15fr)_minmax(0,19fr)_minmax(0,14fr)_minmax(0,19fr)_minmax(0,12fr)_minmax(0,21fr)]';
const shortDate = (iso) => formatThaiDate(iso).replace(/ \d{4}$/, '');
// spec 0035: the desk opens on what is not delivered, in these groups; delivered rows are one line, opened by quarter.
const QUEUE_GROUPS = [['LATE', 'เลยคิวส่ง'], ['WEEK', 'สัปดาห์นี้'], ['NEXT', 'ถัดไป'], ['NO_INVOICE', 'รอใบกำกับ']];
/** The Sunday that ends the Monday to Sunday week of an ISO day. */
function weekEnd(iso) {
  const day = new Date(`${iso}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + ((7 - day.getUTCDay()) % 7));
  return day.toISOString().slice(0, 10);
}
export function queueGroupOf(item, today) {
  if (!item.round.invoiceNumber) return 'NO_INVOICE';
  if (!item.day) return 'NEXT';
  if (item.day < today) return 'LATE';
  return item.day <= weekEnd(today) ? 'WEEK' : 'NEXT';
}
const NO_INVOICE = 'รอออกเอกสาร - ใบกำกับภาษี';

/** What a row says under its day: where the goods are in the queue, or how a delivery was recorded. */
function daySub(item) {
  if (item.group === 'DELIVERED') return null;
  const r = item.round;
  if (item.tripId) return `รอบ ${shortDate(item.tripDate)}${[item.tripSlot].filter(Boolean).map((v) => ` ${v}`).join('')}`;
  if (r.delayed) return 'เลื่อนส่ง รอจัดรอบใหม่';
  if (r.customerPickup) return 'ลูกค้ามารับเอง';
  if (r.shipStatus === 'BY_ROUND') return 'ยังไม่ได้จัดรอบรถ';
  return null;
}
function recordedText(item) {
  if (item.group !== 'DELIVERED') return null;
  if (item.recordedSource === 'RECORDED') return `บันทึกโดย ${item.recordedByName ?? 'ผู้จัดการคลัง'}`;
  if (item.recordedSource === 'IMPORTED') return 'นำเข้าจากข้อมูลเดิม';
  return item.recordedByName ? `ตั้งสถานะโดย ${item.recordedByName}` : 'ตั้งสถานะส่งสินค้าแล้ว';
}

/** A note after delivery (damaged goods, a document correction) on an invoiced request with nothing left to deliver: the server
 * keeps the row in ส่งแล้ว, so it is not a move back to the queue and asks no confirmation. Any other queue status moves it back. */
const staysDelivered = (item, status) => ['DAMAGED', 'DOC_CORRECTED'].includes(status) && (item.round.status === 'INVOICED' || item.hasRecord);

/** The count cards: every request, the queue, delivered. Each picks its view. */
function CountCards({ counts, view, onPick }) {
  // Label, tag (tone), count and the one-line sub text of DD1/DD3. The tag and sub text hide on a phone (DD2).
  const cards = [
    ['ALL', 'งานทั้งหมดที่ฝ่ายขายร้องขอ', 'ทั้งหมด', 'bg-surface-subtle text-text-secondary', counts.all, 'รวมคำขอจัดส่งและเอกสารทุกประเภทจากฝ่ายขาย'],
    ['QUEUE', 'รอออกใบกำกับภาษี / อยู่ในคิวรอส่ง', 'รอดำเนินการ', 'bg-warning-bg text-warning-dark', counts.queue, 'รอเอกสาร รอจัดรอบรถ หรือรอลูกค้ามารับ'],
    ['DELIVERED', 'ส่งสินค้าแล้ว', 'จัดส่งเรียบร้อย', 'bg-success-bg text-success-dark', counts.delivered, 'ส่งสินค้าตามรอบ / ลูกค้ารับเอง / นำเข้าจากข้อมูลเดิม'],
  ];
  return (
    <div className="grid grid-cols-3 gap-3 mobile:grid-cols-1 mobile:gap-2" data-testid="out-cards">
      {cards.map(([code, label, tag, tone, n, sub]) => (
        <button key={code} type="button" aria-pressed={view === code} data-testid={`out-card-${code}`} onClick={() => onPick(code)}
          className={cn('min-h-11 min-w-0 cursor-pointer rounded-md border-2 border-solid bg-surface p-3.5 text-left font-[inherit] text-text mobile:flex mobile:items-center mobile:justify-between mobile:p-2.5', view === code ? 'border-primary' : 'border-border')}>
          <span className="flex items-start justify-between gap-2 text-sm font-semibold text-text-secondary">{label}
            <span className={cn('inline-block whitespace-nowrap rounded-full px-2 py-px text-xs font-bold mobile:hidden', tone)}>{tag}</span></span>
          <b className="block text-xl-minus font-bold leading-tight">{n} รายการ</b>
          <small className="block text-xs text-text-muted mobile:hidden">{sub}</small>
        </button>
      ))}
    </div>
  );
}

/** "บันทึกการส่งสินค้า": pick one waiting job to record against. */
function RecordPicker({ onPick, onClose }) {
  const [q, setQ] = useState('');
  const query = useQuery({ queryKey: queryKeys.deliveryTripsOutbound({ view: 'QUEUE', q, size: 20, picker: true }), queryFn: () => api.deliveryTrips.outbound({ view: 'QUEUE', q, size: 20 }), placeholderData: (p) => p });
  const items = query.data?.items ?? [];
  return (
    <Modal title="บันทึกการส่งสินค้า" subtitle="เลือกงานที่ส่งแล้ว" size="sm" onClose={onClose} testId="record-picker" closeLabel="ปิด">
      <div className="grid gap-2">
        <input type="search" aria-label="ค้นหางานที่จะบันทึก" placeholder="ค้นหาลูกค้า / เลขที่ใบกำกับ" maxLength={100} className={cn(FIELD, 'w-full rounded-md border border-border-input bg-surface px-3 text-sm')}
          value={q} data-testid="record-picker-search" onChange={(e) => setQ(e.target.value)} />
        {query.isLoading ? <Skeleton height={96} /> : items.length ? (
          <ul className="m-0 list-none divide-y divide-border-subtle p-0">
            {items.map((i) => (
              <li key={i.round.roundId}>
                <button type="button" className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 border-0 bg-transparent px-1 py-2 text-left font-[inherit] text-text" data-testid={`record-pick-${i.round.roundId}`} onClick={() => onPick(i)}>
                  <span className="min-w-0"><b className="block text-sm [overflow-wrap:anywhere]">{i.round.customerName || i.round.displayCode}</b>
                    <small className="text-text-muted">{i.round.invoiceNumber ?? NO_INVOICE}</small></span>
                  <Icon name="chevronRight" size={16} className="shrink-0 text-text-muted" />
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="m-0 text-sm text-text-muted">ไม่พบงานที่รอส่ง</p>}
      </div>
    </Modal>
  );
}

/** `readOnly`: readers who may not set a status (CEO, sales, warehouse staff who are not the manager). `canIssue`: who may issue the tax
 * invoice (the grant holders and the manager): their no-invoice rows offer ออกเอกสาร. `userId`: whose แสดงชื่อ choice the lists follow. */
export function WarehouseHome({ readOnly = false, canIssue = false, userId = null }) {
  useNameModeOwner(userId);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const statuses = useShipStatuses();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  // No view in the address: the queue (what is not delivered). A search with no view reads every row.
  const view = VIEWS.includes(params.get('view')) ? params.get('view') : q ? 'ALL' : 'QUEUE';
  const sort = SORTS.includes(params.get('sort')) ? params.get('sort') : 'date';
  const dir = params.get('dir') === 'asc' ? 'asc' : 'desc';
  const page = Math.max(0, Number(params.get('page')) || 0);
  const docType = params.get('type') === 'GI' ? 'GI' : 'ALL'; // เอกสาร filter: ใบจ่ายสินค้า turns the table into the history of every ใบจ่าย
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const [search, setSearch] = useState(q);
  const [pickupRound, setPickupRound] = useState(null);
  const [sheet, setSheet] = useState(null); // { item, status } for the status sheet (a reason or a remark)
  const [deliveryRound, setDeliveryRound] = useState(null); // the round whose delivery form is open
  const [record, setRecord] = useState(null); // { item, status, data } the record dialog
  const [picker, setPicker] = useState(false);
  const [manage, setManage] = useState(false);
  const [back, setBack] = useState(null); // { item, status }: a delivered job asked to go back to the queue
  const [undo, setUndo] = useState(null); // the item whose newest delivery record the manager is taking back
  const [whole, setWhole] = useState(null); // { item, status }: a request with no item lines, recorded as delivered in full
  const [notice, setNotice] = useState(null);
  const [giForm, setGiForm] = useState(null); // { requestId } the ใบจ่ายสินค้า form is open (requestId null = no งาน)
  const [giView, setGiView] = useState(null); // the id of the ใบจ่ายสินค้า being read
  const setFilters = useCallback((patch) => setParams((cur) => {
    const next = new URLSearchParams(cur);
    Object.entries(patch).forEach(([k, v]) => { if (v && !(k === 'type' && v === 'ALL') && !(k === 'sort' && v === 'date') && !(k === 'dir' && v === 'desc') && !(k === 'page' && !Number(v))) next.set(k, v); else next.delete(k); });
    return next;
  }, { replace: true }), [setParams]);
  // The box follows the address when it changes from outside (a bell link opened while already on this screen); what the box
  // itself pushed is not an outside change.
  const pushedQ = useRef(q);
  useEffect(() => {
    if (q !== pushedQ.current) { pushedQ.current = q; setSearch(q); }
  }, [q]);
  useEffect(() => {
    const timer = setTimeout(() => { if (search.trim() !== q) { pushedQ.current = search.trim(); setFilters({ q: search.trim(), page: '' }); } }, 300);
    return () => clearTimeout(timer);
  }, [search, q, setFilters]);
  // A search in ส่งสินค้าแล้ว reads every period, so the quarter's dates are left out while there is one.
  const searchingDelivered = view === 'DELIVERED' && Boolean(q);
  const filters = { view, q, from: searchingDelivered ? '' : from, to: searchingDelivered ? '' : to, sort, dir, page, size: SIZE };
  const query = useQuery({
    queryKey: queryKeys.deliveryTripsOutbound(filters),
    queryFn: () => api.deliveryTrips.outbound(filters),
    placeholderData: (prev) => prev, // no skeleton flash on each keystroke
  });
  // The outbound list sits under the home key, so this one invalidate refreshes every view and filter; the job's own pages refetch too.
  const refresh = (ticketId = null) => Promise.all([
    queryClient.invalidateQueries({ queryKey: queryKeys.deliveryTripsHome() }),
    queryClient.invalidateQueries({ queryKey: ['delivery-rounds'] }),
    ...(ticketId ? [queryClient.invalidateQueries({ queryKey: queryKeys.deliveryRequests(ticketId) }), queryClient.invalidateQueries({ queryKey: queryKeys.ticketDetail(ticketId) }), queryClient.invalidateQueries({ queryKey: queryKeys.ticketDeliveries(ticketId) })] : []),
  ]);
  const setStatus = useMutation({
    mutationFn: ({ item, status }) => api.deliveryRequests.setShipStatus(item.round.roundId, {
      shipStatus: status,
      // A damage description or an "other" reason is not a driver note: it does not carry over to another status (as the server does).
      remark: ['DAMAGED', 'OTHER'].includes(item.round.shipStatus) ? null : item.round.shipRemark ?? null,
    }),
    onSuccess: (_res, { item, status }) => setNotice(`${item.round.customerName || item.round.displayCode}: ${shipStatusLabel(status === 'UNSET' ? null : status)}`),
    onSettled: (_res, _err, { item }) => refresh(item.round.ticketId),
  });
  const finishWhole = useMutation({
    mutationFn: ({ item, status }) => api.deliveryRequests.recordDelivery(item.round.roundId, { complete: true, ...(status ? { shipStatus: status } : {}) }),
    onSuccess: (_res, { item }) => { setNotice(`${item.round.customerName || item.round.displayCode}: บันทึกการส่งสินค้าแล้ว`); setWhole(null); },
    onSettled: (_res, _err, { item }) => refresh(item.round.ticketId),
  });
  // Request #141: the manager takes back the newest delivery record; the dialog says which one (day, pieces, who recorded it).
  const latest = useQuery({
    queryKey: ['delivery-requests', 'latest-delivery', undo?.round.roundId],
    queryFn: () => api.deliveryRequests.latestDelivery(undo.round.roundId),
    enabled: Boolean(undo),
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const undoMutation = useMutation({
    mutationFn: (item) => api.deliveryRequests.undoDelivery(item.round.roundId),
    onSuccess: (_res, item) => { setNotice(`${item.round.customerName || item.round.displayCode}: ยกเลิกการบันทึกส่งสินค้าแล้ว กลับไปคิวรอส่ง`); setUndo(null); },
    onSettled: (_res, _err, item) => refresh(item.round.ticketId),
  });
  const exportFile = useMutation({
    mutationFn: () => api.deliveryTrips.exportOutbound({ view, q, from, to, sort, dir }),
    onSuccess: ({ blob }) => downloadBlob(blob, `ส่งของออก-${bangkokTodayIso()}`, 'xlsx'),
  });
  const opening = useMutation({
    mutationFn: ({ item }) => queryClient.fetchQuery({ queryKey: queryKeys.roundDetail(item.round.roundId), queryFn: () => api.deliveryRequests.detail(item.round.roundId), staleTime: 0 }),
    onSuccess: (data, { item, status }) => {
      if (item.round.status === 'INVOICED' && !(data.round.lines ?? []).length) setWhole({ item, status });
      else setRecord({ item, status, data });
    },
  });

  if (query.isLoading) return <Skeleton height={256} />;
  if (query.isError) {
    return <StatePanel title="โหลดข้อมูลงานคลังไม่สำเร็จ" description={query.error.message} action={<Button type="button" variant="secondary" onClick={() => query.refetch()}>ลองอีกครั้ง</Button>} />;
  }
  const { today, counts, items, total } = query.data;
  const filtered = Boolean(q || from || to);
  const pages = Math.max(1, Math.ceil(total / SIZE));
  const openOrder = (round) => navigate(`/tickets/${round.ticketId}?tab=ship`);
  const roundPage = (round) => `/shipping/rounds/${round.roundId}`;
  const startRecord = (item, status = null) => { setNotice(null); opening.reset(); opening.mutate({ item, status }); };
  const proceed = (item, status) => {
    if (status === 'BY_ROUND' && item.round.status === 'INVOICED') { setDeliveryRound(item.round); return; }
    if (NEEDS_SHEET.has(status)) { setSheet({ item, status }); return; }
    setStatus.mutate({ item, status });
  };
  const pick = (item, status) => {
    setNotice(null);
    setStatus.reset();
    const deliveredSide = statuses.find((s) => s.code === status)?.group === 'DELIVERED';
    if (deliveredSide) { if (item.group === 'DELIVERED') setStatus.mutate({ item, status }); else startRecord(item, status); return; }
    if (item.group === 'DELIVERED' && status !== 'UNSET' && !staysDelivered(item, status)) { setBack({ item, status }); return; }
    proceed(item, status);
  };
  const clearFilters = () => { setSearch(''); setFilters({ q: '', from: '', to: '', page: '' }); };
  const sortBy = (key) => setFilters({ sort: key, dir: sort === key && dir === 'desc' ? 'asc' : 'desc', page: '' });
  const recorded = (item) => !readOnly && item.group === 'QUEUE' && item.round.status !== 'DRAFT' && !item.round.customerPickup;

  const statusCell = (item) => {
    const { round } = item;
    const code = round.shipStatus;
    const waits = !round.invoiceNumber && item.group === 'QUEUE' && !code; // waiting for its invoice with no status of its own: the chip says so (DD3)
    const chip = (
      <span className={cn('inline-block min-w-0 rounded-full px-2.5 py-0.5 text-xs font-bold', waits ? 'bg-warning-bg text-warning-dark' : shipTone(code) ?? (code ? 'bg-info-bg text-info' : item.group === 'DELIVERED' ? 'bg-success-bg text-success-dark' : 'bg-surface-muted text-text-secondary'))} data-testid={`row-status-${round.roundId}`}>
        {waits ? NO_INVOICE : item.statusLabel}
      </span>
    );
    const more = readOnly ? null : (
      <OverflowMenu
        label="เปลี่ยนสถานะ"
        sheetTitle={`เปลี่ยนสถานะ · ${round.customerName || round.displayCode}`}
        mobilePlacement="down"
        triggerProps={{ 'data-testid': `status-menu-${round.roundId}` }}
        items={[
          ...[UNSET_STATUS, ...statuses.filter((s) => s.active || s.code === code)].map((s) => ({
            key: s.code,
            label: `${s.label}${(code ?? 'UNSET') === s.code ? ' ✓' : ''}`,
            tone: s.code === 'CANCELLED' ? 'danger' : undefined,
            disabled: setStatus.isPending || opening.isPending,
            onSelect: () => pick(item, s.code),
          })),
          // A delivered row goes back to the queue; a partly delivered one takes back its newest record. Both undo the same newest record.
          ...(item.hasRecord ? [{ key: 'undo', label: item.group === 'DELIVERED' ? 'ย้ายกลับไปคิวรอส่ง' : 'ยกเลิกการบันทึกล่าสุด', tone: 'danger', disabled: undoMutation.isPending,
            onSelect: () => { setNotice(null); undoMutation.reset(); setUndo(item); } }]
            : item.group === 'DELIVERED' ? [{ key: 'back', label: 'ย้ายกลับไปคิวรอส่ง', tone: 'danger', onSelect: () => setBack({ item, status: 'UNSET' }) }] : []),
          ...(!['DRAFT', 'RETURNED'].includes(round.status) && item.group !== 'CANCELLED' ? [{ key: 'gi', label: 'ออกใบจ่ายสินค้า', onSelect: () => { setNotice(null); setGiForm({ requestId: round.roundId }); } }] : []),
          { key: 'manage', label: 'จัดการสถานะ', icon: 'pencil', onSelect: () => setManage(true) },
        ]}
      />
    );
    return <div className="flex min-w-0 items-center gap-1.5">{chip}{more ? <span className="shrink-0">{more}</span> : null}</div>;
  };

  const row = (item) => {
    const { round } = item;
    const noInvoice = !round.invoiceNumber;
    const sub = daySub(item);
    const how = recordedText(item) ?? sub; // the small second line of the status cell: who recorded it, or where it waits
    const late = sub && /ยังไม่ได้จัดรอบรถ|เลื่อนส่ง/.test(sub);
    const act = [];
    if (noInvoice && canIssue && ['SENT', 'FORWARDED'].includes(round.status)) {
      act.push(<Button key="issue" type="button" variant="primary" className={BTN} data-testid={`issue-${round.roundId}`} onClick={() => openOrder(round)}>ออกเอกสาร</Button>);
    }
    if (item.tripId) act.push(<Button key="trip" type="button" variant="secondary" className={BTN} data-testid={`view-trip-${round.roundId}`} onClick={() => navigate({ search: `?leg=trips&trip=${item.tripId}` })}>ดูรอบรถ</Button>);
    if (recorded(item)) act.push(<Button key="rec" type="button" variant="secondary" className={BTN} disabled={opening.isPending} data-testid={`record-${round.roundId}`} onClick={() => startRecord(item)}>บันทึกการส่ง</Button>);
    if (!readOnly && item.group === 'QUEUE' && round.customerPickup && round.status === 'INVOICED') {
      act.push(<Button key="pick" type="button" variant="secondary" className={BTN} data-testid={`pickup-done-${round.roundId}`} onClick={() => setPickupRound(round)}>ลูกค้ารับของแล้ว</Button>);
    }
    if (round.canOpen !== false && !noInvoice) {
      act.push(<Button key="doc" type="button" variant="secondary" className={BTN} data-testid={`view-doc-${round.roundId}`} onClick={() => navigate(roundPage(round), { state: BACK })}>ดูเอกสาร</Button>);
    }
    // request #142: QT and DL under the buyer, so the warehouse can name the job to its owner (the DL is the link text when no buyer)
    const refs = [item.quotationNumber, round.customerName && round.displayCode].filter(Boolean).join(' · ');
    const name = round.canOpen !== false ? (
      <a href={roundPage(round)} className="text-primary underline-offset-2 hover:underline mobile:inline-flex mobile:min-h-11 mobile:items-center" data-testid={`round-link-${round.roundId}`}
        onClick={(e) => { e.preventDefault(); navigate(roundPage(round), { state: BACK }); }}>{round.customerName || round.displayCode}</a>
    ) : (round.customerName || round.displayCode);
    return (
      <li key={round.roundId} data-testid={`desk-row-${round.roundId}`} data-group={item.group}
        className={cn('grid min-h-12 items-start gap-x-3 gap-y-1 px-4 py-2.5 text-sm mobile:grid-cols-1 mobile:px-3.5 mobile:py-3', GRID, noInvoice && 'bg-warning-bg')}>
        <div className="min-w-0">
          <b className="block">{item.day ? shortDate(item.day) : '—'}</b>
          {item.tripSlot && item.group !== 'DELIVERED' ? <small className="block text-text-muted">{item.tripSlot}</small> : null}
        </div>
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <b className="block font-semibold">{name}</b>
          {refs ? <small className="block font-mono text-text-muted" data-testid={`row-refs-${round.roundId}`}>{refs}</small> : null}
          {round.projectName ? <small className="block text-text-muted">โครงการ {round.projectName}</small> : null}
        </div>
        <div className={cn('min-w-0 [overflow-wrap:anywhere]', noInvoice && 'mobile:hidden')}>
          <b className="block font-mono font-semibold">{round.invoiceNumber || '–'}</b>
          <small className="block text-text-muted">(ใบกำกับภาษี)</small>
          {round.otherDocs ? <small className="block text-text-muted">{round.otherDocs}</small> : null}
        </div>
        <div className="min-w-0">
          {statusCell(item)}
          {how ? <small className={cn('mt-0.5 block', late ? 'font-semibold text-warning-dark' : 'text-text-muted')} data-testid={`row-how-${round.roundId}`}>{how}</small> : null}
        </div>
        <div className="min-w-0 text-text-secondary [overflow-wrap:anywhere]">{[round.note, round.shipRemark, item.correctionReason ? `แก้ไขเอกสาร: ${item.correctionReason}` : null].filter(Boolean).join(' · ') || <span className="text-text-muted">—</span>}</div>
        <div className="flex flex-wrap items-start justify-end gap-1.5">{act}</div>
      </li>
    );
  };

  const chipItems = [['QUEUE', 'รอออกใบกำกับภาษี / อยู่ในคิวรอส่ง', counts.queue], ['DELIVERED', 'ส่งสินค้าแล้ว', counts.delivered], ['ALL', 'ทั้งหมด', counts.all]].map(([id, label, n]) => ({ id, label: `${label} ${n}` }));
  const setDay = (key, value) => setFilters({ [key]: value, page: '' });
  // ส่งสินค้าแล้ว is read one quarter at a time: the stepper writes the same from / to the date boxes hold.
  const setQuarter = (quarter) => { const r = quarterRange(quarter); setFilters({ view: 'DELIVERED', from: r.from, to: r.to, page: '' }); };
  const deliveredQuarter = from && to && quarterRange(quarterOf(from))?.from === from && quarterRange(quarterOf(from))?.to === to ? quarterOf(from) : null;
  // Opening ส่งสินค้าแล้ว with no dates starts on this quarter; leaving it drops the quarter's dates again.
  const pickView = (v) => {
    if (v === 'DELIVERED' && !from && !to) setQuarter(currentQuarter());
    else setFilters({ view: v, type: '', page: '', ...(v !== 'DELIVERED' && deliveredQuarter ? { from: '', to: '' } : {}) });
  };
  // The queue in its groups, when it is in its own order (by day) and not a search result.
  const grouped = view === 'QUEUE' && sort === 'date' && !q;
  const listed = grouped
    ? QUEUE_GROUPS.flatMap(([key, label]) => {
      const rows = items.filter((item) => queueGroupOf(item, today) === key);
      return rows.length ? [{ header: key, label, count: rows.length }, ...rows] : [];
    })
    : items;
  const groupHeader = (g) => (
    <li key={`group-${g.header}`} data-testid={`queue-group-${g.header}`}
      className={cn('flex items-center gap-2 bg-surface-subtle px-4 py-1.5 text-xs font-extrabold mobile:px-3.5', g.header === 'LATE' ? 'text-danger' : 'text-text-secondary')}>
      <span>{g.label}</span><span className="font-bold tabular-nums text-text-muted">{g.count}</span>
    </li>
  );

  return (
    <div className="grid min-w-0 gap-3" data-testid="warehouse-home">
      {docType === 'GI' ? null : <CountCards counts={counts} view={view} onPick={pickView} />}
      <div className="grid min-w-0 gap-2.5 rounded-md border border-border bg-surface p-3" data-testid="out-filters">
        <div className="flex flex-wrap items-center gap-2 mobile:grid">
          <input type="search" aria-label="ค้นหาส่งของออก" placeholder="ค้นหาลูกค้า / เลขที่ใบกำกับ / เลขที่เอกสาร / หมายเหตุ" maxLength={100}
            className={cn(FIELD, 'min-w-48 flex-1 rounded-md border border-border-input bg-surface px-3 text-sm')} value={search} data-testid="out-search"
            onChange={(e) => setSearch(e.target.value)} />
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5 mobile:w-full">
            <span className="text-sm font-semibold text-text-muted">ประเภทเอกสาร:</span>
            <PhoneChips label="ประเภทเอกสาร" value={docType} onChange={(v) => setFilters({ type: v, page: '' })} items={[{ id: 'ALL', label: 'ทุกประเภท' }, { id: 'GI', label: 'ใบจ่ายสินค้า' }]} scroll className="min-w-0 max-w-full" />
          </div>
          {docType === 'GI' ? null : <PhoneChips label="มุมมองส่งของออก" value={view} onChange={pickView} items={chipItems} scroll className="min-w-0 max-w-full" />}
          <div className="flex flex-wrap items-center gap-1.5 mobile:grid mobile:grid-cols-[1fr_1fr_auto]">
            <span className="text-sm font-semibold mobile:col-span-3">{docType === 'GI' ? 'วันที่ออกใบ' : 'วันที่ส่ง'}</span>
            <ThaiDateInput aria-label={docType === 'GI' ? 'วันที่ออกใบ ตั้งแต่' : 'วันที่ส่ง ตั้งแต่'} className={FIELD} wrapperClassName="w-40 mobile:w-full" value={from} max={to || undefined} onChange={(e) => setDay('from', e.target.value)} />
            <span aria-hidden="true" className="text-text-muted mobile:hidden">ถึง</span>
            <ThaiDateInput aria-label={docType === 'GI' ? 'วันที่ออกใบ ถึง' : 'วันที่ส่ง ถึง'} className={FIELD} wrapperClassName="w-40 mobile:w-full" value={to} min={from || undefined} onChange={(e) => setDay('to', e.target.value)} />
            <Button type="button" variant="text" className={BTN} data-testid="out-clear-dates" onClick={() => setFilters({ from: '', to: '', page: '' })}>ล้าง</Button>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2 mobile:ml-0 mobile:grid mobile:grid-cols-2">
            {docType === 'GI' ? null : <Button type="button" variant="secondary" className={BTN} disabled={exportFile.isPending} data-testid="out-export" onClick={() => exportFile.mutate()}>
              <Icon name="download" size={16} />{exportFile.isPending ? 'กำลังสร้างไฟล์…' : 'ส่งออก Excel'}
            </Button>}
            {readOnly ? null : <Button type="button" variant="secondary" className={BTN} data-testid="out-issue-gi" onClick={() => { setNotice(null); setGiForm({ requestId: null }); }}>+ ออกใบจ่าย</Button>}
            {readOnly ? null : <Button type="button" variant="primary" className={cn(BTN, 'mobile:col-span-2')} data-testid="out-record" onClick={() => setPicker(true)}>บันทึกการส่งสินค้า</Button>}
          </div>
        </div>
      </div>
      {notice || setStatus.error || opening.error || finishWhole.error || exportFile.error ? (
        <p role={setStatus.error || opening.error || finishWhole.error || exportFile.error ? 'alert' : 'status'}
          className={cn('m-0 rounded-md border px-3 py-2 text-sm', setStatus.error || opening.error || finishWhole.error || exportFile.error ? 'border-danger bg-danger-bg text-danger' : 'border-border bg-surface-subtle text-text')} data-testid="out-notice">
          {(setStatus.error ?? opening.error ?? finishWhole.error ?? exportFile.error)?.message ?? notice}
        </p>
      ) : null}
      {docType === 'GI' ? <GoodsIssueHistory q={q} from={from} to={to} page={page} onPage={(n) => setFilters({ page: String(n) })} onOpen={setGiView} canSetNumber={!readOnly} /> : (
      <section className="min-w-0 rounded-md border border-border bg-surface" data-testid="out-desk" aria-label="ส่งของออก">
        <div className={cn('grid items-center gap-x-3 border-0 border-b border-solid border-border-subtle px-4 py-2 text-xs font-bold text-text-secondary mobile:hidden', GRID)} role="row">
          {COLUMNS.map(([key, label]) => key ? (
            <button key={key} type="button" className="flex min-h-8 min-w-0 cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-left font-[inherit] text-inherit" data-testid={`sort-${key}`}
              aria-label={`เรียงตาม ${label}`} aria-pressed={sort === key} onClick={() => sortBy(key)}>
              {label}{sort === key ? <Icon name={dir === 'asc' ? 'chevronUp' : 'chevronDown'} size={14} /> : null}
            </button>
          ) : <span key={label} className={label === 'การทำงานต่อ' ? 'text-right' : undefined}>{label}</span>)}
        </div>
        {view === 'DELIVERED' ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-0 border-b border-solid border-border-subtle px-4 py-2 mobile:px-3.5" data-testid="out-delivered-quarter">
            <QuarterStepper value={deliveredQuarter ?? currentQuarter()} onChange={setQuarter} max={currentQuarter()} />
            <small className="text-text-muted">{q ? 'กำลังค้นหาทุกช่วงเวลา' : deliveredQuarter ? 'ส่งสินค้าแล้วในไตรมาสนี้' : 'กำลังดูตามวันที่ที่เลือก'}</small>
          </div>
        ) : null}
        {items.length ? <ul className="m-0 list-none divide-y divide-border-subtle p-0">{listed.map((entry) => (entry.header ? groupHeader(entry) : row(entry)))}</ul> : (
          <div className="grid justify-items-center gap-2 px-4 py-4" data-testid="out-empty">
            <p className="m-0 text-sm text-text-muted">{filtered ? 'ไม่พบรายการที่ตรงกับตัวกรอง' : 'ยังไม่มีรายการ'}</p>
            {filtered ? <Button type="button" variant="secondary" className={BTN} data-testid="out-clear-filters" onClick={clearFilters}>ล้างตัวกรอง</Button> : null}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-0 border-t border-solid border-border-subtle px-4 py-2 text-xs text-text-muted">
          <span data-testid="out-total">แสดง {items.length} จาก {total} รายการ</span>
          {pages > 1 ? (
            <span className="flex items-center gap-1.5">
              <Button type="button" variant="secondary" className={BTN} disabled={page <= 0} data-testid="out-prev" onClick={() => setFilters({ page: String(page - 1) })}>ก่อนหน้า</Button>
              <span>หน้า {page + 1} / {pages}</span>
              <Button type="button" variant="secondary" className={BTN} disabled={page + 1 >= pages} data-testid="out-next" onClick={() => setFilters({ page: String(page + 1) })}>ถัดไป</Button>
            </span>
          ) : null}
        </div>
        {view === 'QUEUE' && counts.delivered > 0 ? (
          <button type="button" data-testid="out-delivered-line" onClick={() => setQuarter(currentQuarter())}
            className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 border-0 border-t border-dashed border-border bg-transparent px-4 text-left font-[inherit] text-sm font-bold text-text-secondary hover:bg-surface-hover mobile:px-3.5">
            <span>{`ส่งสินค้าแล้ว ${counts.delivered} รายการ · เปิดดูตามไตรมาส`}</span>
            <Icon name="chevronRight" size={14} />
          </button>
        ) : null}
      </section>
      )}

      {giForm ? <GoodsIssueForm requestId={giForm.requestId} onClose={() => setGiForm(null)}
        onIssued={(g) => { setGiForm(null); setNotice(`ออกใบจ่ายสินค้า ${g.docNumber} แล้ว`); setFilters({ type: 'GI', page: '' }); setGiView(g.id); }} /> : null}
      {giView ? <GoodsIssueView id={giView} canCancel={!readOnly} onClose={() => setGiView(null)} /> : null}
      {picker ? <RecordPicker onClose={() => setPicker(false)} onPick={(item) => { setPicker(false); startRecord(item); }} /> : null}
      {manage ? <ShipStatusManager onClose={() => setManage(false)} /> : null}
      {pickupRound ? (
        <PickupSheet round={pickupRound} onClose={() => setPickupRound(null)} onDone={() => { setPickupRound(null); refresh(pickupRound.ticketId); }} />
      ) : null}
      {record ? (
        <RecordDeliverySheet
          round={record.item.round.status === 'INVOICED' ? record.data.round : null}
          uninvoicedRound={record.item.round.status === 'INVOICED' ? null : record.data.round}
          order={record.data.order}
          ticketId={record.item.round.ticketId}
          shipStatus={record.status}
          onClose={() => setRecord(null)}
          onDone={() => { const { item } = record; setRecord(null); setNotice(`${item.round.customerName || item.round.displayCode}: บันทึกการส่งสินค้าแล้ว`); refresh(item.round.ticketId); }}
        />
      ) : null}
      {sheet ? (
        <ShipStatusSheet
          round={{
            id: sheet.item.round.roundId, status: sheet.item.round.status, shipStatus: sheet.item.round.shipStatus, shipRemark: sheet.item.round.shipRemark,
            invoice: { number: sheet.item.round.invoiceNumber }, canCancelShip: !readOnly, scheduleItem: sheet.item.round, today,
          }}
          ticketId={sheet.item.round.ticketId}
          place={sheet.item.round.customerName || sheet.item.round.displayCode}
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
      {/* Where the row really goes: a recorded delivery is taken back first (the server refuses a status change over it). */}
      <ConfirmDialog
        open={Boolean(back)}
        title={back?.item.hasRecord ? 'ยกเลิกการบันทึกส่งสินค้าก่อน' : 'ย้ายกลับไปคิวรอส่ง'}
        message={back?.item.hasRecord
          ? `งานนี้บันทึกการส่งสินค้าไว้แล้ว ต้องยกเลิกการบันทึกล่าสุดและย้ายกลับไปคิวรอส่งก่อน จึงเปลี่ยนเป็น ${shipStatusLabel(back?.status)} ได้`
          : `งานนี้อยู่ในส่งสินค้าแล้ว ต้องการย้ายกลับไปคิวรอส่งและเปลี่ยนสถานะเป็น ${shipStatusLabel(back?.status === 'UNSET' ? null : back?.status)} ใช่หรือไม่`}
        confirmLabel={back?.item.hasRecord ? 'ไปยกเลิกการบันทึก' : 'ย้ายกลับไปคิวรอส่ง'}
        onConfirm={() => { const b = back; setBack(null); if (b.item.hasRecord) { setNotice(null); undoMutation.reset(); setUndo(b.item); } else proceed(b.item, b.status); }}
        onCancel={() => setBack(null)}
      />
      <ConfirmDialog
        open={Boolean(undo)}
        title={undo?.group === 'DELIVERED' ? 'ย้ายกลับไปคิวรอส่ง' : 'ยกเลิกการบันทึกล่าสุด'}
        message={(
          <div className="grid gap-2 text-sm text-text-secondary" data-testid="undo-dialog-body">
            {latest.isLoading ? <p className="m-0">กำลังโหลดรายการที่บันทึกล่าสุด…</p> : null}
            {latest.error ? (
              <p className="m-0 flex flex-wrap items-center gap-2 text-danger" role="alert">{latest.error.message}
                <Button type="button" variant="secondary" className={BTN} data-testid="undo-retry" onClick={() => latest.refetch()}>ลองอีกครั้ง</Button></p>
            ) : null}
            {latest.data ? (
              <>
                <p className="m-0">จะยกเลิกการบันทึกส่งสินค้าครั้งล่าสุดของงานนี้ สินค้าที่บันทึกไว้จะกลับมาเป็นของที่ยังไม่ได้ส่ง</p>
                <p className="m-0 font-semibold text-text-primary">
                  วันที่ {formatThaiDate(latest.data.deliveredOn)} · {Number(latest.data.qty).toLocaleString('en-US')} แผ่น · บันทึกโดย {latest.data.recordedBy ?? '-'}
                  {latest.data.recipientName ? ` · ผู้รับ ${latest.data.recipientName}` : ''}
                </p>
                <p className="m-0">ใบกำกับภาษีไม่ถูกแก้ไข ฝ่ายขายเจ้าของงานจะได้รับแจ้ง{!latest.data.onlyRecord ? ' · ยกเลิกได้ทีละครั้ง ครั้งก่อนหน้ายังอยู่' : ''}</p>
              </>
            ) : null}
            {undoMutation.error ? <p className="m-0 text-danger" role="alert" data-testid="undo-error">{undoMutation.error.message}</p> : null}
          </div>
        )}
        confirmLabel={undo?.group === 'DELIVERED' ? 'ย้ายกลับไปคิวรอส่ง' : 'ยกเลิกการบันทึกล่าสุด'}
        busy={undoMutation.isPending}
        confirmDisabled={!latest.data}
        onConfirm={() => { if (latest.data) undoMutation.mutate(undo); }}
        onCancel={() => setUndo(null)}
      />
      <ConfirmDialog
        open={Boolean(whole)}
        title="บันทึกการส่งสินค้า"
        message="งานนี้ไม่มีรายการสินค้าในระบบ บันทึกเป็นส่งครบทั้งใบ"
        confirmLabel="บันทึกส่งครบทั้งใบ"
        busy={finishWhole.isPending}
        onConfirm={() => finishWhole.mutate(whole)}
        onCancel={() => setWhole(null)}
      />
    </div>
  );
}
