import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../../api/index.js';
import { queryKeys } from '../../../api/queryKeys.js';
import { Button, buttonVariants } from '../../../components/common/Button.jsx';
import { DeskPanel, DeskTag, deskFoot, deskTable } from '../../../components/common/desk.jsx';
import { Icon } from '../../../components/common/Icon.jsx';
import { Modal } from '../../../components/common/Modal.jsx';
import { OverflowMenu } from '../../../components/common/OverflowMenu.jsx';
import { PhoneCard, PhonePill, PhoneSection, PhoneStack } from '../../../components/common/phone.jsx';
import { Skeleton, SkeletonCard, SkeletonText } from '../../../components/common/Skeleton.jsx';
import { StatePanel } from '../../../components/common/StatePanel.jsx';
import { useIsMobile } from '../../../hooks/useIsMobile.js';
import { cn } from '../../../utils/cn.js';
import { addDaysIso, bangkokTodayIso, formatMoney, formatThaiDate, thaiMonths } from '../../../utils/format.js';
import { AttachInvoiceFile } from './AttachInvoiceFile.jsx';
import { MAX_UPLOAD_BYTES, paymentStateLabel, slipTexts, thaiDateTime } from './deliveryRound.js';
import { ReplaceInvoiceFile } from './ReplaceInvoiceFile.jsx';
import { VoidInvoiceSheet } from './VoidInvoiceSheet.jsx';

/** The waiting rounds, shared by the page, the menu badge, the home link and the next-item card. */
export function useInvoiceQueue(enabled = true) {
  return useQuery({
    queryKey: queryKeys.invoiceQueue(),
    queryFn: () => api.deliveryRequests.awaitingInvoice().then((r) => r.items ?? []),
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
export function dueGroups(items, today) {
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
export function DateStamp({ date, tone, compact = false }) {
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

const rowTo = (item, readOnly) => (readOnly ? `/finance/deals/${item.ticketId}` : `/tickets/${item.ticketId}?view=issue`);

/** Loading, empty or error of the queue; null when there are rows to show. */
function QueueState({ query, phone, readOnly }) {
  const frame = (node) => (phone ? node : <div className="p-5">{node}</div>);
  if (query.isError) return frame(<StatePanel state="error" title="โหลดรายการไม่สำเร็จ" description="ตรวจสอบการเชื่อมต่อ แล้วลองอีกครั้ง" action={<Button variant="secondary" onClick={() => query.refetch()}>ลองอีกครั้ง</Button>} />);
  if (!query.data) {
    return phone ? <PhoneStack><SkeletonCard lines={2} /><SkeletonCard lines={2} /></PhoneStack> : (
      <div className="grid gap-[18px] p-5" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center gap-4"><Skeleton width={44} height={40} /><SkeletonText lines={2} className="flex-1" /></div>
        ))}
      </div>
    );
  }
  if (query.data.length > 0) return null;
  return frame(
    <div data-testid="invoice-queue-empty">
      <StatePanel state="empty" icon="check" title="ไม่มีรายการรอออกใบกำกับ" description={readOnly ? undefined : 'เมื่อคลังตรวจเอกสารของคำขอส่งของแล้ว รายการจะขึ้นที่นี่ และคุณจะได้รับแจ้งเตือน'} />
    </div>,
  );
}

function QueueCells({ item, tone, readOnly }) {
  const name = nameOf(item);
  const wanted = wantedLine(item, bangkokTodayIso());
  const qty = qtyOf(item);
  return (
    <>
      <td className={cn(deskTable.td, 'align-middle')}><DateStamp date={shipBy(item)} tone={tone} /></td>
      <td className={cn(deskTable.td, 'align-middle')}>
        <b className="block text-md font-bold [overflow-wrap:anywhere]">{name}</b>
        <small className={deskTable.small}>{item.displayCode} · คำขอส่งของ ครั้งที่ {item.roundNo}</small>
        {item.plannedShipDate ? <small className={cn(deskTable.small, 'font-bold')} data-testid="queue-ship-date">คิวส่ง {formatThaiDate(item.plannedShipDate)}</small> : null}
        {wanted ? <small className={cn(deskTable.small, wanted.late && 'font-bold text-warning-dark')} data-testid="queue-wanted-date">{wanted.text}</small> : null}
        <small className={cn(deskTable.small, 'hidden nav-drawer:block')}>ฝ่ายขาย {item.ownerName ?? '-'} · ส่งต่อมา {thaiDateTime(item.forwardedAt)}</small>
        {item.invoiceFileUnconfirmed ? <span className="mt-1 inline-flex"><DeskTag tone="warn"><span data-testid="queue-unconfirmed">แนบไฟล์แล้ว ยังไม่ยืนยัน</span></DeskTag></span> : null}
        {qty ? <span className="mt-1 inline-flex"><DeskTag tone="warn">ส่งบางส่วน · เหลือคำขอถัดไป {qty}</DeskTag></span> : null}
      </td>
      <td className={cn(deskTable.td, 'align-middle nav-drawer:hidden')}>{item.ownerName ?? '-'}</td>
      <td className={cn(deskTable.td, 'whitespace-nowrap align-middle nav-drawer:hidden')}>{thaiDateTime(item.forwardedAt)}</td>
      <td className={cn(deskTable.td, 'whitespace-nowrap text-right align-middle')}>
        <Link to={rowTo(item, readOnly)} aria-label={`${readOnly ? 'เปิดงาน' : 'ออกใบกำกับ'} ${name}`} className={cn(buttonVariants({ variant: readOnly ? 'secondary' : 'primary', size: 'sm' }), 'no-underline')}>
          {readOnly ? 'เปิดงาน' : 'ออกใบกำกับ'}
        </Link>
      </td>
    </>
  );
}

/** Desktop and tablet. `bare` is the next-item card: rows only, no header or group rows. */
export function QueueTable({ groups, readOnly = false, bare = false }) {
  return (
    <table className={deskTable.table} data-testid="invoice-queue">
      {bare ? null : (
        <thead>
          <tr>
            <th className={deskTable.th}>วันส่ง</th>
            <th className={deskTable.th}>ผู้ซื้อ</th>
            <th className={cn(deskTable.th, 'nav-drawer:hidden')}>ฝ่ายขาย</th>
            <th className={cn(deskTable.th, 'nav-drawer:hidden')}>ส่งต่อมา</th>
            <th className={deskTable.th}><span className="sr-only">ดำเนินการ</span></th>
          </tr>
        </thead>
      )}
      {groups.map((group) => (
        <tbody key={group.id}>
          {bare ? null : (
            <tr>
              <th colSpan={5} scope="colgroup" className="border-0 px-5 pt-4 pb-1.5 text-left text-sm font-bold text-text-secondary">
                {group.label} <span className="font-normal text-text-muted">{group.items.length} รายการ</span>
              </th>
            </tr>
          )}
          {group.items.map((item) => (
            <tr key={item.roundId} data-testid="invoice-queue-row"><QueueCells item={item} tone={stampTone[group.id]} readOnly={readOnly} /></tr>
          ))}
        </tbody>
      ))}
    </table>
  );
}

/** One phone row: the whole row is the link. `trailing` replaces the chevron (next-item card). */
function QueueRow({ item, tone, readOnly, trailing }) {
  const qty = qtyOf(item);
  const wanted = wantedLine(item, bangkokTodayIso());
  return (
    <Link to={rowTo(item, readOnly)} aria-label={trailing ? `ออกใบกำกับ ${nameOf(item)}` : undefined} data-testid="invoice-queue-row"
      className="flex min-h-14 items-center gap-3 border-0 border-t border-solid border-border-subtle px-4 py-2.5 text-text no-underline first:border-t-0">
      <DateStamp compact date={shipBy(item)} tone={tone} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <b className="text-lg font-bold [overflow-wrap:anywhere]">{nameOf(item)}</b>
        <small className="text-sm text-text-muted">{item.displayCode} · คำขอส่งของ ครั้งที่ {item.roundNo}</small>
        {item.plannedShipDate ? <small className="text-sm font-bold text-text-muted" data-testid="queue-ship-date">คิวส่ง {formatThaiDate(item.plannedShipDate)}</small> : null}
        {wanted ? <small className={cn('text-sm text-text-muted', wanted.late && 'font-bold text-warning-dark')} data-testid="queue-wanted-date">{wanted.text}</small> : null}
        {item.ownerName ? <small className="text-sm text-text-muted">ฝ่ายขาย {item.ownerName}</small> : null}
        {item.invoiceFileUnconfirmed ? <span><PhonePill tone="warn"><span data-testid="queue-unconfirmed">แนบไฟล์แล้ว ยังไม่ยืนยัน</span></PhonePill></span> : null}
        {qty ? <span><PhonePill tone="warn">ส่งบางส่วน · เหลือคำขอถัดไป {qty}</PhonePill></span> : null}
      </span>
      {trailing ?? <Icon name="chevronRight" size={18} className="flex-none text-text-muted" />}
    </Link>
  );
}

export function QueueList({ groups, readOnly = false }) {
  return (
    <PhoneStack>
      <div data-testid="invoice-queue" className="grid gap-4">
        {groups.map((group) => (
          <PhoneSection key={group.id} title={group.label} meta={`${group.items.length} รายการ`}>
            <PhoneCard>{group.items.map((item) => <QueueRow key={item.roundId} item={item} tone={stampTone[group.id]} readOnly={readOnly} />)}</PhoneCard>
          </PhoneSection>
        ))}
      </div>
    </PhoneStack>
  );
}

/** Queue body for the page: state, else the table or list. */
export function QueuePanel({ query, groups, phone, readOnly }) {
  return QueueState({ query, phone, readOnly }) ?? (phone ? <QueueList groups={groups} readOnly={readOnly} /> : <QueueTable groups={groups} readOnly={readOnly} />);
}

const linkBtn = 'inline-flex min-h-11 items-center px-2 text-phone-md font-bold text-link no-underline';

/** Attaches the payment slip of an invoice confirmed without one; account gets it as a waiting slip. */
function AttachSlip({ item, className, message, setMessage }) {
  const queryClient = useQueryClient();
  const picker = useRef(null);
  const attach = useMutation({
    mutationFn: (file) => api.deliveryRequests.attachPaymentProof(item.roundId, file, item.invoiceIssuance),
    onSuccess: (res) => setMessage({ text: slipTexts[res.slip] ?? slipTexts.NONE }),
    onError: (e) => setMessage({ text: e?.message || 'อัปโหลดไม่สำเร็จ', error: true }),
    // a stale `invoiceIssuance` reloads, so the next try carries the current one
    onSettled: () => Promise.all([queryKeys.issuedInvoices(), queryKeys.deliveryRequests(item.ticketId), queryKeys.ticketAttachments(item.ticketId)]
      .map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  });
  const pick = (file) => {
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES) { setMessage({ text: 'ไฟล์มีขนาดใหญ่เกินไป (สูงสุด 10 MB)', error: true }); return; }
    setMessage(null);
    attach.mutate(file);
  };
  return (
    <>
      <input ref={picker} type="file" accept="image/*,application/pdf" hidden data-testid="attach-slip-input"
        onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
      {item.hasPaymentProof ? null : <Button variant="text" className={className} disabled={attach.isPending} onClick={() => picker.current?.click()}>{attach.isPending ? 'กำลังแนบ…' : 'แนบสลิป'}</Button>}
      {message ? <small role="status" className={cn('text-sm', message.error ? 'text-danger-dark' : 'text-text-muted')}>{message.text}</small> : null}
    </>
  );
}

/** Issued tab (grant holders): the newest 100 confirmed invoices. The two rare actions sit in a ⋯ menu. */
export function IssuedInvoices({ phone }) {
  const query = useQuery({
    queryKey: queryKeys.issuedInvoices(),
    queryFn: () => api.deliveryRequests.issued().then((r) => r.items ?? []),
    refetchOnMount: 'always',
  });
  const [q, setQ] = useState('');
  // Only the round id: the file id changes after each replacement, so the row is read from the latest list.
  const [replacingRoundId, setReplacingRoundId] = useState(null);
  const replacing = (query.data ?? []).find((i) => i.roundId === replacingRoundId);
  const [voiding, setVoiding] = useState(null);
  // the outcome stays on the row after the slip lands (the button itself goes once the round has one)
  const [slipNotes, setSlipNotes] = useState({});
  const slip = (item, className) => (item.hasPaymentProof && !slipNotes[item.roundId] ? null
    : <AttachSlip item={item} className={className} message={slipNotes[item.roundId]} setMessage={(m) => setSlipNotes((n) => ({ ...n, [item.roundId]: m }))} />);
  const frame = (node) => (phone ? node : <div className="p-5">{node}</div>);
  const needle = q.trim().toLowerCase();
  const items = (query.data ?? []).filter((i) => !needle || [i.invoiceNumber, i.buyerName, i.projectName, i.displayCode].some((v) => v?.toLowerCase().includes(needle)));

  const search = (
    <label className={cn('flex items-center gap-2 rounded-md border border-solid border-border-input bg-surface px-3 focus-within:shadow-[var(--shadow-focus-ring)]', phone ? 'min-h-12 w-full text-base' : 'min-h-10 w-[360px] max-w-full')}>
      <Icon name="search" size={18} className="text-text-muted" />
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="ค้นหาใบกำกับ" placeholder="ค้นหาเลขที่ใบกำกับ ผู้ซื้อ หรือเลขที่งาน" className="min-w-0 flex-1 border-0 bg-transparent text-md outline-none" />
    </label>
  );
  const menu = (item) => (
    <OverflowMenu label={`การดำเนินการเพิ่มเติม ${item.invoiceNumber}`} sheetTitle={item.invoiceNumber} items={[
      ...(item.attachmentId ? [{ key: 'replace', label: 'เปลี่ยนไฟล์ใบกำกับ', icon: 'upload', onSelect: () => setReplacingRoundId(item.roundId) }] : []),
      ...(item.canVoid ? [{ key: 'void', label: 'ยกเลิกใบกำกับ', icon: 'ban', tone: 'danger', testId: 'issued-void', onSelect: () => setVoiding(item) }] : []),
    ]} />
  );
  const paid = (item) => (paymentStateLabel(item.paymentState) ?? 'ไม่ได้ระบุ');
  const tone = (item) => (item.paymentState === 'PAID' ? 'ok' : 'neutral');
  const attach = (item, cls) => (
    <AttachInvoiceFile roundId={item.roundId} ticketId={item.ticketId} className={cls} invoice={{ number: item.invoiceNumber, date: item.invoiceDate, total: item.invoiceTotal }} />
  );
  const file = (item, cls, text) => <a href={api.attachments.fileUrl(item.attachmentId)} target="_blank" rel="noreferrer" className={cls}>{text}</a>;

  let body;
  if (query.isError) body = frame(<StatePanel state="error" title="โหลดรายการไม่สำเร็จ" description="ตรวจสอบการเชื่อมต่อ แล้วลองอีกครั้ง" action={<Button variant="secondary" onClick={() => query.refetch()}>ลองอีกครั้ง</Button>} />);
  else if (!query.data) body = phone ? <SkeletonCard lines={2} /> : <div className="grid gap-[18px] p-5" aria-busy="true">{[0, 1, 2].map((i) => <SkeletonText key={i} lines={2} />)}</div>;
  else if (query.data.length === 0) body = frame(<div data-testid="issued-empty"><StatePanel state="empty" icon="fileText" title="ยังไม่มีใบกำกับภาษีที่ออกแล้ว" /></div>);
  else if (items.length === 0) body = <StatePanel state="filtered" compact title={`ไม่พบใบกำกับที่ตรงกับ “${q.trim()}”`} />;
  else if (phone) {
    body = (
      <PhoneSection title="100 ใบล่าสุด" meta="ใหม่สุดก่อน">
        <PhoneCard data-testid="issued-invoices">
          {items.map((item) => (
            <div key={item.roundId} className="grid gap-1.5 border-0 border-t border-solid border-border-subtle px-4 py-3 first:border-t-0">
              <div className="flex items-baseline justify-between gap-3"><b className="text-lg">{item.invoiceNumber}</b><b className="text-phone-md tabular-nums">{formatMoney(item.invoiceTotal)}</b></div>
              <small className="text-sm text-text-muted">{nameOf(item)}</small>
              <small className="text-sm text-text-muted">{item.displayCode} · คำขอส่งของ ครั้งที่ {item.roundNo} · {formatThaiDate(item.invoiceDate)}</small>
              <span className="flex flex-wrap gap-1.5"><PhonePill tone={tone(item)}>{paid(item)}</PhonePill>{item.attachmentId ? null : <PhonePill tone="warn">ยังไม่มีไฟล์</PhonePill>}</span>
              <div className="-mx-2 -mb-1.5 flex flex-wrap items-center gap-1 whitespace-nowrap">
                {item.attachmentId ? file(item, linkBtn, 'เปิดไฟล์') : attach(item, 'min-h-11 px-2 mobile:min-h-11')}
                {slip(item, 'min-h-11 px-2')}
                <Link to={`/tickets/${item.ticketId}?view=issue`} className={linkBtn}>เปิดงาน</Link>
                <span className="flex-1" />
                {menu(item)}
              </div>
            </div>
          ))}
        </PhoneCard>
      </PhoneSection>
    );
  } else {
    body = (
      <table className={deskTable.table} data-testid="issued-invoices">
        <thead>
          <tr>
            <th className={cn(deskTable.th, 'nav-drawer:hidden')}>วันที่ใบกำกับ</th>
            <th className={deskTable.th}>เลขที่ใบกำกับ</th>
            <th className={deskTable.th}>ผู้ซื้อ</th>
            <th className={cn(deskTable.th, deskTable.num)}>ยอดรวม</th>
            <th className={deskTable.th}>การรับเงิน</th>
            <th className={deskTable.th} colSpan={2}><span className="sr-only">ดำเนินการ</span></th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.roundId}>
              <td className={cn(deskTable.td, 'whitespace-nowrap align-middle nav-drawer:hidden')}>{formatThaiDate(item.invoiceDate)}</td>
              <td className={cn(deskTable.td, 'align-middle')}>
                <b className="block text-md font-bold">{item.invoiceNumber}</b>
                {item.attachmentId ? <a href={api.attachments.fileUrl(item.attachmentId)} target="_blank" rel="noreferrer" className="mt-0.5 inline-flex items-center gap-1 text-xs text-link no-underline"><Icon name="fileText" size={14} />{item.fileName}</a> : (
                  <span className="mt-0.5 flex flex-wrap items-center gap-1"><DeskTag tone="warn">ยังไม่มีไฟล์</DeskTag>{attach(item, 'px-2')}</span>
                )}
              </td>
              <td className={cn(deskTable.td, 'align-middle')}>
                <b className="block text-md font-bold [overflow-wrap:anywhere]">{nameOf(item)}</b>
                <small className={deskTable.small}>{item.displayCode} · คำขอส่งของ ครั้งที่ {item.roundNo}<span className="hidden nav-drawer:inline"> · {formatThaiDate(item.invoiceDate)}</span></small>
              </td>
              <td className={cn(deskTable.td, deskTable.num, 'align-middle')}><b>{formatMoney(item.invoiceTotal)}</b></td>
              <td className={cn(deskTable.td, 'align-middle')}><DeskTag tone={tone(item)}>{paid(item)}</DeskTag></td>
              <td className={cn(deskTable.td, 'whitespace-nowrap text-right align-middle')}>
                {slip(item, 'px-2')}
                <Link to={`/tickets/${item.ticketId}?view=issue`} className={cn(buttonVariants({ variant: 'text' }), 'px-2 no-underline')}>เปิดงาน</Link>
              </td>
              <td className={cn(deskTable.td, 'w-0 pl-0 align-middle')}>{menu(item)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }

  return (
    <>
      {phone ? <PhoneStack>{search}{body}</PhoneStack> : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">{search}<small className="text-xs text-text-muted">แสดง 100 ใบล่าสุด</small></div>
          {body}
        </>
      )}
      {replacing ? (
        <Modal title={`เปลี่ยนไฟล์ใบกำกับ ${replacing.invoiceNumber}`} onClose={() => setReplacingRoundId(null)}>
          <ReplaceInvoiceFile roundId={replacing.roundId} attachmentId={replacing.attachmentId} ticketId={replacing.ticketId} />
        </Modal>
      ) : null}
      {voiding ? (
        <VoidInvoiceSheet round={{ id: voiding.roundId, invoice: { number: voiding.invoiceNumber, recordedAmount: voiding.recordedAmount } }} ticketId={voiding.ticketId} onClose={() => setVoiding(null)} />
      ) : null}
    </>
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
      <QueueTable bare groups={[{ ...rest[0], items: [next] }]} />
      <div className={deskFoot}><Link to="/tax-invoices" className="text-sm font-bold text-link no-underline">{all}</Link></div>
    </DeskPanel>
  );
}
