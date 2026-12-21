import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../../api/index.js';
import { queryKeys } from '../../../api/queryKeys.js';
import { buttonVariants } from '../../../components/common/Button.jsx';
import { DeskPanel, DeskTag, deskFoot, deskTable } from '../../../components/common/desk.jsx';
import { Icon } from '../../../components/common/Icon.jsx';
import { PhoneCard, PhonePill, PhoneSection } from '../../../components/common/phone.jsx';
import { useIsMobile } from '../../../hooks/useIsMobile.js';
import { cn } from '../../../utils/cn.js';
import { addDaysIso, bangkokTodayIso, formatThaiDate, thaiMonths } from '../../../utils/format.js';
import { thaiDateTime } from './deliveryRound.js';

/** Every waiting round the viewer may read, shared by the menu badge, the home link and the next-item card. */
export function useInvoiceQueue(enabled = true) {
  return useQuery({
    // The page's unfiltered list is the same cache entry, so it holds the whole response.
    queryKey: queryKeys.invoiceQueue({}),
    queryFn: () => api.deliveryRequests.awaitingInvoice({}),
    select: (r) => r.items ?? [],
    refetchOnMount: 'always',
    enabled,
  });
}

const nameOf = (item) => item.buyerName || item.projectName || item.displayCode;
const qtyOf = (item) => (Number(item.laterQty) > 0 ? Number(item.laterQty).toLocaleString('en-US') : null);
// The day the round is meant to leave: the warehouse's planned ship date, else the date sales asked for.
const shipBy = (item) => item.plannedShipDate ?? item.requestedDate;
// Feedback #120: once a planned date is the row's day, the date the customer asked for stays on the row (warning when past).
const wantedLine = (item, today) => (item.plannedShipDate && item.requestedDate && item.requestedDate !== item.plannedShipDate
  ? { text: `ลูกค้าต้องการ ${formatThaiDate(item.requestedDate)}`, late: item.requestedDate < today } : null);
const stampTone = { overdue: 'text-danger-dark', today: 'text-warning-dark' };

/** The queue grouped by how soon the customer wants delivery (only non-empty groups), soonest first inside a group. */
function dueGroups(items, today) {
  const tomorrow = addDaysIso(today, 1);
  const bucket = (item) => {
    const d = shipBy(item);
    if (!d) return 'none';
    if (d < today) return 'overdue';
    if (d === today) return 'today';
    return d === tomorrow ? 'tomorrow' : 'later';
  };
  const order = [['overdue', 'เลยวันส่ง'], ['today', 'วันนี้'], ['tomorrow', 'พรุ่งนี้'], ['later', 'วันถัดไป'], ['none', 'ไม่ระบุวันส่ง']];
  const sorted = [...items].sort((a, b) => (shipBy(a) ?? '9999').localeCompare(shipBy(b) ?? '9999') || (a.forwardedAt ?? '').localeCompare(b.forwardedAt ?? ''));
  return order.map(([id, label]) => ({ id, label, items: sorted.filter((i) => bucket(i) === id) })).filter((g) => g.items.length > 0);
}

/** The large day number over the month and Buddhist-era year. */
function DateStamp({ date, tone, compact = false }) {
  if (!date) {
    return compact
      ? <span className="grid w-11 justify-items-center" aria-label="ไม่ระบุวันส่ง"><b className="text-md font-bold text-text-muted">—</b></span>
      : <span className="grid w-14 justify-items-center"><b className="text-md font-bold text-text-muted">ไม่ระบุ</b></span>;
  }
  const month = thaiMonths[Number(date.slice(5, 7)) - 1];
  return (
    <span className={cn('grid flex-none justify-items-center leading-[1.1]', compact ? 'w-11' : 'w-14')} aria-label={formatThaiDate(date)}>
      <b className={cn('font-bold tabular-nums', compact ? 'text-xl-minus' : 'text-xl', tone)}>{Number(date.slice(8, 10))}</b>
      <small className="whitespace-nowrap text-xs text-text-muted">{compact ? month : `${month} ${Number(date.slice(0, 4)) + 543}`}</small>
    </span>
  );
}

const issueTo = (item) => `/tickets/${item.ticketId}?view=issue`;

/** The next-item card on a desktop: one row, no header. */
function NextItem({ item, tone }) {
  const name = nameOf(item);
  const wanted = wantedLine(item, bangkokTodayIso());
  const qty = qtyOf(item);
  return (
    <div className="flex items-center gap-4 border-0 border-t border-solid border-border-subtle px-5 py-2.5 text-sm">
      <DateStamp date={shipBy(item)} tone={tone} />
      <div className="min-w-0 flex-1">
        <b className="block text-md font-bold [overflow-wrap:anywhere]">{name}</b>
        <small className={deskTable.small}>{item.displayCode} · คำขอส่งของ ครั้งที่ {item.roundNo}</small>
        {item.plannedShipDate ? <small className={cn(deskTable.small, 'font-bold')}>คิวส่ง {formatThaiDate(item.plannedShipDate)}</small> : null}
        {wanted ? <small className={cn(deskTable.small, wanted.late && 'font-bold text-warning-dark')}>{wanted.text}</small> : null}
        <small className={deskTable.small}>ฝ่ายขาย {item.ownerName ?? '-'} · ส่งต่อมา {thaiDateTime(item.forwardedAt)}</small>
        {item.invoiceFileUnconfirmed ? <span className="mt-1 inline-flex"><DeskTag tone="warn">แนบไฟล์แล้ว ยังไม่ยืนยัน</DeskTag></span> : null}
        {qty ? <span className="mt-1 inline-flex"><DeskTag tone="warn">ส่งบางส่วน · เหลือคำขอถัดไป {qty}</DeskTag></span> : null}
      </div>
      <Link to={issueTo(item)} aria-label={`ออกใบกำกับ ${name}`} className={cn(buttonVariants({ variant: 'primary', size: 'sm' }), 'flex-none no-underline')}>ออกใบกำกับ</Link>
    </div>
  );
}

/** The next-item card on a phone: the whole row is the link. */
function QueueRow({ item, tone, trailing }) {
  const qty = qtyOf(item);
  const wanted = wantedLine(item, bangkokTodayIso());
  return (
    <Link to={issueTo(item)} aria-label={`ออกใบกำกับ ${nameOf(item)}`}
      className="flex min-h-14 items-center gap-3 border-0 border-t border-solid border-border-subtle px-4 py-2.5 text-text no-underline first:border-t-0">
      <DateStamp compact date={shipBy(item)} tone={tone} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <b className="text-lg font-bold [overflow-wrap:anywhere]">{nameOf(item)}</b>
        <small className="text-sm text-text-muted">{item.displayCode} · คำขอส่งของ ครั้งที่ {item.roundNo}</small>
        {item.plannedShipDate ? <small className="text-sm font-bold text-text-muted">คิวส่ง {formatThaiDate(item.plannedShipDate)}</small> : null}
        {wanted ? <small className={cn('text-sm text-text-muted', wanted.late && 'font-bold text-warning-dark')}>{wanted.text}</small> : null}
        {item.ownerName ? <small className="text-sm text-text-muted">ฝ่ายขาย {item.ownerName}</small> : null}
        {item.invoiceFileUnconfirmed ? <span><PhonePill tone="warn">แนบไฟล์แล้ว ยังไม่ยืนยัน</PhonePill></span> : null}
        {qty ? <span><PhonePill tone="warn">ส่งบางส่วน · เหลือคำขอถัดไป {qty}</PhonePill></span> : null}
      </span>
      {trailing}
    </Link>
  );
}

/** The home page's one line to the queue's own page. */
export function InvoiceQueueLink() {
  const query = useInvoiceQueue();
  const n = query.data?.length ?? 0;
  const groups = dueGroups(query.data ?? [], bangkokTodayIso());
  const count = (id) => groups.find((g) => g.id === id)?.items.length ?? 0;
  const sub = [count('today') ? `ส่งวันนี้ ${count('today')}` : null, count('overdue') ? `เลยวันส่ง ${count('overdue')}` : null].filter(Boolean).join(' · ');
  const title = !query.data ? 'ใบกำกับภาษี' : n === 0 ? 'ไม่มีใบกำกับภาษีรอออก' : `ใบกำกับภาษีรอออก ${n} รายการ`;
  return (
    <Link to="/tax-invoices" data-testid="invoice-queue-link" className="flex min-h-14 items-center gap-3 rounded-md border border-solid border-border bg-surface px-4 py-2.5 text-text no-underline">
      <span aria-hidden="true" className={cn('grid size-9 flex-none place-items-center rounded-md', n > 0 ? 'bg-primary-bg text-primary' : 'bg-surface-subtle text-icon-muted')}><Icon name="fileText" size={18} /></span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5"><b className="text-phone-md font-bold">{title}</b>{sub ? <small className="text-sm text-text-muted">{sub}</small> : null}</span>
      <Icon name="chevronRight" size={18} className="flex-none text-text-muted" />
    </Link>
  );
}

/** Round page: after issuing, the next waiting item, so the issuer never goes back to the list between invoices. */
export function NextInvoiceCard({ user, ticketId, issuing }) {
  const holder = Boolean(user.canIssueTaxInvoice) && user.role !== 'import';
  const phone = useIsMobile();
  const query = useInvoiceQueue(holder && !issuing);
  if (!holder || issuing) return null;
  const rest = dueGroups(query.data ?? [], bangkokTodayIso()).map((g) => ({ ...g, items: g.items.filter((i) => String(i.ticketId) !== String(ticketId)) })).filter((g) => g.items.length > 0);
  const next = rest[0]?.items[0];
  if (!next) return null;
  const count = rest.reduce((sum, g) => sum + g.items.length, 0);
  const meta = `อีก ${count} รายการ`;
  const all = 'ดูทั้งหมดในใบกำกับภาษี';
  if (phone) {
    return (
      <PhoneSection title="ถัดไปที่รอออกใบกำกับ" meta={meta}>
        <PhoneCard data-testid="next-invoice">
          <QueueRow item={next} tone={stampTone[rest[0].id]} trailing={<span className={buttonVariants({ variant: 'primary', size: 'sm' })} aria-hidden="true">ออกใบกำกับ</span>} />
          <Link to="/tax-invoices" className="flex min-h-12 items-center justify-center border-0 border-t border-solid border-border-subtle text-phone-md font-bold text-link no-underline">{all}</Link>
        </PhoneCard>
      </PhoneSection>
    );
  }
  return (
    <DeskPanel title="ถัดไปที่รอออกใบกำกับ" meta={meta} data-testid="next-invoice">
      <NextItem item={next} tone={stampTone[rest[0].id]} />
      <div className={deskFoot}><Link to="/tax-invoices" className="text-sm font-bold text-link no-underline">{all}</Link></div>
    </DeskPanel>
  );
}
