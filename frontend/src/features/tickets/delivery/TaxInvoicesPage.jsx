import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '../../../api/index.js';
import { queryKeys } from '../../../api/queryKeys.js';
import { Button } from '../../../components/common/Button.jsx';
import { DeskHead, DeskPanel, deskFoot, deskPage } from '../../../components/common/desk.jsx';
import { SearchField } from '../../../components/common/SearchField.jsx';
import { SkeletonText } from '../../../components/common/Skeleton.jsx';
import { StatePanel } from '../../../components/common/StatePanel.jsx';
import { PhoneHeader } from '../../../components/layout/PhoneShell.jsx';
import { useDebouncedValue } from '../../../hooks/useDebouncedValue.js';
import { useIsMobile, useMediaQuery } from '../../../hooks/useIsMobile.js';
import { cn } from '../../../utils/cn.js';
import { bangkokTodayIso } from '../../../utils/format.js';
import { InvoiceList } from './InvoiceList.jsx';

const CARDS = [
  { id: 'waiting', label: 'รอออกใบกำกับ', tone: 'bg-info-bg text-info-dark border-info-border-strong', on: 'border-info-dark' },
  { id: 'issued', label: 'ออกแล้ว', tone: 'bg-success-bg text-success-dark border-success-border', on: 'border-success-dark' },
  { id: 'cancelled', label: 'ยกเลิก', tone: 'bg-warning-bg text-warning-dark border-warning-border', on: 'border-warning-dark' },
];
const LISTS = {
  waiting: { key: queryKeys.invoiceQueue, load: (params) => api.deliveryRequests.awaitingInvoice(params) },
  issued: { key: queryKeys.issuedInvoices, load: (params) => api.deliveryRequests.issued(params) },
  cancelled: { key: queryKeys.cancelledInvoices, load: (params) => api.deliveryRequests.cancelled(params) },
};
const listOf = (key) => key.slice(0, 3).join('/');
// By the day the row shows (a trip's date can differ from the planned one the server sorts by); none last.
const bySoonest = (a, b) => (a.facts.shipDate ?? '9999').localeCompare(b.facts.shipDate ?? '9999');

/** /tax-invoices (spec 0030). Grant holders act; account (in its scope) and every warehouse person read, amounts included
 * (DeliveryRequestService#requireInvoiceReader). */
export function TaxInvoicesPage({ user }) {
  const holder = Boolean(user.canIssueTaxInvoice) && user.role !== 'import';
  const phone = useIsMobile();
  const wide = !useMediaQuery('(max-width: 1040px)');
  const [kind, setKind] = useState('waiting');
  const [text, setText] = useState('');
  const [repId, setRepId] = useState('');
  const [page, setPage] = useState(0);
  const typed = text.trim();
  // Clearing the box shows everything again at once; typing waits for a pause.
  const paused = useDebouncedValue(typed, 300);
  const q = typed ? paused : '';
  const filters = { ...(q ? { q } : {}), ...(repId ? { repId } : {}) };
  const params = kind === 'waiting' ? filters : { ...filters, page };
  const queryKey = LISTS[kind].key(params);

  const counts = useQuery({
    queryKey: queryKeys.invoiceCounts(filters),
    queryFn: () => api.deliveryRequests.invoiceCounts(filters),
    refetchOnMount: 'always',
    placeholderData: keepPreviousData,
  });
  const query = useQuery({
    queryKey,
    queryFn: () => LISTS[kind].load(params),
    refetchOnMount: 'always',
    // While searching or paging the rows stay until the new ones land; another card's rows never stand in for this one's.
    placeholderData: (previous, from) => (from && listOf(from.queryKey) === listOf(queryKey) ? previous : undefined),
  });
  const items = query.data?.items ?? [];
  const rows = kind === 'waiting' ? [...items].sort(bySoonest) : items;
  const total = kind === 'waiting' ? items.length : query.data?.total ?? 0;
  const size = query.data?.size ?? 50;
  const lastPage = Math.max(0, Math.ceil(total / size) - 1);

  const pick = (id) => { setKind(id); setPage(0); };
  const search = (value) => { setText(value); setPage(0); };

  const cards = (
    <div className="grid grid-cols-3 gap-5 nav-drawer:gap-3 mobile:gap-2" role="group" aria-label="สถานะใบกำกับภาษี">
      {CARDS.map((card) => {
        const on = card.id === kind;
        return (
          <button key={card.id} type="button" aria-pressed={on} onClick={() => pick(card.id)} data-testid={`invoice-card-${card.id}`}
            className={cn('flex min-h-[104px] min-w-0 cursor-pointer flex-col justify-center gap-1.5 rounded-md border-solid text-left font-[inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary mobile:min-h-[76px] mobile:gap-0.5', card.tone,
              on ? cn('border-[3px] px-[17px] mobile:px-[8px]', card.on) : 'border px-[19px] mobile:px-[10px]')}>
            <span className="text-xl font-bold leading-[1.2] mobile:text-sm">{card.label}</span>
            <span className="flex flex-wrap items-baseline gap-x-2 mobile:gap-x-1">
              <span className="text-4xl font-bold leading-none tabular-nums mobile:text-2xl">{counts.data ? counts.data[card.id] : '–'}</span>
              <span className="text-md font-bold mobile:text-xs">รายการ</span>
              <span className="ml-auto text-xs font-bold mobile:hidden">{on ? 'กำลังดูรายการนี้' : 'กดเพื่อดูรายการ'}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
  const searchBox = (
    <SearchField value={text} onChange={search} onClear={() => search('')} ariaLabel="ค้นหาใบกำกับ" placeholder="ค้นหาลูกค้า / เลขที่ QT / DL / IR / ฝ่ายขาย" className="max-w-[460px] nav-drawer:max-w-none" />
  );
  const repFilter = (
    <select aria-label="กรองตามฝ่ายขาย" value={repId} onChange={(e) => { setRepId(e.target.value); setPage(0); }}
      className={cn('w-full min-w-0 rounded-md border border-solid border-border-input bg-surface font-[inherit] text-text', wide ? 'min-h-[30px] px-1 text-xs' : 'min-h-11 px-2.5 text-base')}>
      {/* In the table the column's own heading says ฝ่ายขาย right above, and the full text does not fit there. */}
      <option value="">{wide ? 'ทั้งหมด' : 'ฝ่ายขายทั้งหมด'}</option>
      {(counts.data?.reps ?? []).map((rep) => <option key={rep.id} value={rep.id}>{rep.name}</option>)}
    </select>
  );

  let body;
  if (query.isError && !query.data) {
    body = <StatePanel state="error" title="โหลดรายการไม่สำเร็จ" description="ตรวจสอบการเชื่อมต่อ แล้วลองอีกครั้ง" action={<Button variant="secondary" onClick={() => query.refetch()}>ลองอีกครั้ง</Button>} />;
  } else if (!query.data) {
    body = <div className="grid gap-5 p-5" aria-busy="true">{[0, 1, 2].map((i) => <SkeletonText key={i} lines={2} />)}</div>;
  } else {
    body = (
      <>
        {/* The table stays with no rows while a rep is picked: the picker is in its header. */}
        {rows.length > 0 || (wide && repId) ? <InvoiceList kind={kind} items={rows} user={user} holder={holder} term={q} today={bangkokTodayIso()} wide={wide} repFilter={repFilter} /> : null}
        {rows.length === 0 ? (
          <div data-testid="invoices-empty">
            <StatePanel state={q ? 'filtered' : 'empty'} icon={q ? undefined : 'fileText'} title={q ? `ไม่พบรายการที่ตรงกับ “${q}”` : 'ไม่มีรายการในหมวดนี้'}
              action={page > lastPage ? <Button variant="secondary" onClick={() => setPage(lastPage)}>กลับไปหน้าที่มีรายการ</Button> : undefined} />
          </div>
        ) : null}
        {rows.length > 0 && total > size ? (
          <div className={cn(deskFoot, 'justify-between nav-drawer:rounded-md nav-drawer:border')}>
            <span className="text-sm text-text-muted">{page * size + 1} ถึง {page * size + rows.length} จาก {total} รายการ</span>
            <span className="flex gap-2">
              <Button variant="secondary" className="nav-drawer:min-h-11" disabled={page === 0} onClick={() => setPage(page - 1)}>ก่อนหน้า</Button>
              <Button variant="secondary" className="nav-drawer:min-h-11" disabled={page >= lastPage} onClick={() => setPage(page + 1)}>ถัดไป</Button>
            </span>
          </div>
        ) : null}
      </>
    );
  }
  const shown = <small role="status" className="text-xs text-text-muted">{query.data ? `แสดง ${total} รายการ` : ''}</small>;
  const content = wide ? (
    <>
      {cards}
      <DeskPanel>
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">{searchBox}{shown}</div>
        {body}
      </DeskPanel>
    </>
  ) : <div className="grid min-w-0 gap-3">{cards}{searchBox}{repFilter}{shown}{body}</div>;

  if (phone) return <><PhoneHeader title="ใบกำกับภาษี" back={{ label: 'กลับ' }} />{content}</>;
  return (
    <div className={deskPage}>
      <DeskHead title="ใบกำกับภาษี" sub="คำขอส่งของที่คลังตรวจเอกสารแล้ว และใบกำกับที่ออกหรือยกเลิกแล้ว" />
      {content}
    </div>
  );
}
