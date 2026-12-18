import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button, buttonVariants } from '../../components/common/Button.jsx';
import { DataTable } from '../../components/common/DataTable.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { downloadBlob, fetchDocumentBlob } from '../../utils/download.js';
import { formatMoney, formatThaiDate } from '../../utils/format.js';
import { canRecordMoney, canViewTaxInvoices } from '../../app/permissions.js';
import { SlipFields, unresolvedReturns, useSlips } from '../paymentSlips/PaymentSlips.jsx';
import { DeliveryShortcutTab } from './DeliveryShortcut.jsx';
import { FIN_TABS } from './finTabs.js';
import { MoneyList } from './MoneyList.jsx';
import { dealQuotationRepOptions } from './quotationMeta.js';

// เอกสารขาย › การเงิน (spec 0015 S8, board RV4): three read only lists under one second level. The server decides who
// may read them (SalesDocumentsService, PaymentSlipService); canViewSalesFinance only hides the toggle.

export { FIN_TABS };

const GRID_SLIPS = 'grid-cols-[minmax(0,2fr)_minmax(8rem,.8fr)_minmax(7rem,.8fr)_minmax(8rem,.8fr)_minmax(9rem,.9fr)]';
// With the เงิน column (6 columns) and without it, on the รับเงินแล้ว chip (every row would say the same).
const GRID_INVOICES = 'grid-cols-[minmax(0,2fr)_minmax(11rem,1fr)_minmax(7rem,.8fr)_minmax(8rem,.8fr)_minmax(10rem,1fr)_minmax(8rem,.8fr)]';
const GRID_INVOICES_PAID = 'grid-cols-[minmax(0,2fr)_minmax(11rem,1fr)_minmax(7rem,.8fr)_minmax(8rem,.8fr)_minmax(8rem,.8fr)]';
const MONEY_CHIPS = [['', 'ทั้งหมด'], ['WAITING', 'รอรับเงิน'], ['PAID', 'รับเงินแล้ว']];

const MONEY_STATE = {
  PAID: { label: 'รับเงินแล้ว', tone: 'success' },
  SLIP_WAITING: { label: 'สลิปรอยืนยัน', tone: 'warning' },
  SLIP_SENT: { label: 'สลิปถูกส่งกลับ', tone: 'danger' },
  PAY_AFTER_DELIVERY: { label: 'จ่ายหลังส่ง', tone: 'neutral' },
  BILLING: { label: 'วางบิล', tone: 'neutral' },
  AI_WAITING: { label: 'ออก AI แล้ว รอรับเงิน', tone: 'warning' },
};

/** The เอกสาร / การเงิน switch. Desktop: a segmented control. Phone: a two segment tab bar (board RV4). */
export function FinanceToggle({ view, onChange }) {
  const isMobile = useIsMobile();
  const items = [{ key: 'docs', label: 'เอกสาร' }, { key: 'finance', label: 'การเงิน' }];
  return (
    <div role="tablist" aria-label="เอกสารหรือการเงิน"
      className={cn(isMobile ? 'grid grid-cols-2 border-b border-border' : 'inline-flex gap-0.5 rounded-md bg-surface-subtle p-0.5')}>
      {items.map((item) => {
        const active = view === item.key;
        return (
          <button key={item.key} type="button" role="tab" aria-selected={active} data-testid={`view-${item.key}`}
            onClick={() => onChange(item.key)}
            className={isMobile
              ? cn('-mb-px min-h-11 cursor-pointer border-0 border-b-2 border-solid bg-transparent text-[15px] font-bold', active ? 'border-b-primary text-primary' : 'border-b-transparent text-text-muted')
              : cn('min-h-8 cursor-pointer rounded border-0 px-3 text-sm font-bold', active ? 'bg-surface text-primary shadow-sm' : 'bg-transparent text-text-muted hover:text-text')}>
            {item.label}
          </button>
        );
      })}
    </div>
  );
}

function CustomerCell({ name, sub, subTone }) {
  return (
    <div className="grid min-w-0 gap-0.5">
      <b className="text-sm [overflow-wrap:anywhere]">{name ?? '-'}</b>
      <small className={cn('text-xs [overflow-wrap:anywhere]', subTone === 'danger' ? 'text-danger' : 'text-text-muted')}>{sub}</small>
    </div>
  );
}

const money = (v) => <span className="tabular-nums text-sm font-bold">{formatMoney(v)}</span>;

function useDebounced(value, ms = 300) {
  const [out, setOut] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setOut(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return out;
}

/** The slip a sales person may send again: attach a new one for the same job, in a sheet (the existing แนบสลิป fields). */
function ResendSlip({ slip }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" className="min-h-11" onClick={() => setOpen(true)}>แนบสลิปใหม่</Button>
      {open ? (
        <Modal title={`แนบสลิป ${slip.ticketCode}`} subtitle={slip.customerName} onClose={() => setOpen(false)}>
          <SlipFields ticketId={slip.ticketId} amountDue={slip.amount} onSent={() => setOpen(false)} />
        </Modal>
      ) : null}
    </>
  );
}

function slipSub(slip) {
  return slip.status === 'RETURNED' && slip.returnReason ? `${slip.ticketCode} · ส่งกลับ: ${slip.returnReason}` : slip.ticketCode;
}

// The finance deal page opens the leading money action with this slip chosen (FinanceDealPage reads ?slip=).
const recordHref = (slip) => `/finance/deals/${slip.ticketId}?slip=${slip.id}`;

/** บันทึกการรับเงิน from the header: pick one waiting slip, then confirm on the job's finance page. The slip is the proof. */
function RecordMoneyModal({ slips, onClose }) {
  const navigate = useNavigate();
  const [pick, setPick] = useState(slips[0]?.id ?? null);
  const chosen = slips.find((s) => s.id === pick);
  return (
    <Modal title="บันทึกการรับเงิน" subtitle="เลือกสลิปที่รอยืนยัน" onClose={onClose} size="sm"
      footer={(
        <>
          <Button type="button" variant="secondary" onClick={onClose}>ยกเลิก</Button>
          {chosen ? <Button type="button" onClick={() => navigate(recordHref(chosen))}>ไปยืนยันรับเงิน</Button> : null}
        </>
      )}>
      {slips.length === 0 ? (
        <p className="m-0 text-sm text-text-muted">ยังไม่มีสลิปที่รอยืนยัน ต้องให้ฝ่ายขายแนบสลิปก่อน</p>
      ) : (
        <div role="radiogroup" aria-label="สลิปที่รอยืนยัน" className="grid gap-2">
          {slips.map((s) => (
            <label key={s.id} className={cn('grid min-h-11 cursor-pointer grid-cols-[auto_1fr] items-start gap-x-2 rounded border border-solid p-2 text-sm',
              pick === s.id ? 'border-primary bg-primary-subtle' : 'border-border')}>
              <input type="radio" name="record-slip" checked={pick === s.id} onChange={() => setPick(s.id)} className="row-span-2 mt-1" />
              <b className="tabular-nums">{formatMoney(s.amount)}</b>
              <span className="text-xs text-text-muted [overflow-wrap:anywhere]">
                {`${s.customerName ?? '-'} · ${s.ticketCode} · โอน ${formatThaiDate(s.transferDate)}`}
              </span>
            </label>
          ))}
        </div>
      )}
    </Modal>
  );
}

function RecordMoneyButton({ slips, isMobile }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" data-testid="record-money" className={cn(isMobile && 'min-h-11 w-full')} onClick={() => setOpen(true)}>
        <Icon name="plus" size={16} />บันทึกการรับเงิน
      </Button>
      {open ? <RecordMoneyModal slips={slips} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function SlipsList({ rows, loading, error, canResend, canRecord }) {
  const status = (s) => (s.status === 'RETURNED'
    ? <StatusBadge tone="danger">ส่งสลิปกลับ</StatusBadge> : <StatusBadge tone="warning">สลิปรอยืนยัน</StatusBadge>);
  const action = (s) => {
    if (s.status === 'RETURNED') return canResend ? <ResendSlip slip={s} /> : null;
    return canRecord ? (
      <Link to={recordHref(s)} className={cn(buttonVariants({ variant: 'primary' }), 'min-h-11')}>บันทึกการรับเงิน</Link>
    ) : null;
  };
  const columns = [
    { key: 'customer', header: 'ลูกค้า / งาน', render: (s) => <CustomerCell name={s.customerName} sub={slipSub(s)} subTone={s.status === 'RETURNED' ? 'danger' : undefined} /> },
    { key: 'amount', header: 'ยอด', align: 'right', render: (s) => money(s.amount) },
    { key: 'sent', header: 'ส่งเมื่อ', render: (s) => <span className="text-sm">{formatThaiDate(s.submittedAt)}</span> },
    { key: 'status', header: 'สถานะ', render: status },
    { key: 'actions', header: '', align: 'right', render: action },
  ];
  return (
    <DataTable columns={columns} rows={rows} getRowKey={(s) => s.id} gridClassName={GRID_SLIPS} loading={loading} error={error}
      hideSinglePage
      mobileCard={(s) => (
        <div className="grid gap-2" data-testid="fin-slip-card">
          <div className="flex items-start justify-between gap-2"><b className="text-sm [overflow-wrap:anywhere]">{s.customerName ?? '-'}</b>{status(s)}</div>
          <span className={cn('text-xs', s.status === 'RETURNED' ? 'text-danger' : 'text-text-muted')}>
            {`${slipSub(s)} · ${formatMoney(s.amount)} · ส่งเมื่อ ${formatThaiDate(s.submittedAt)}`}
          </span>
          {action(s)}
        </div>
      )}
      emptyState={{ icon: 'fileText', title: 'ไม่มีสลิปที่รอยืนยัน' }} />
  );
}

function InvoicesList({ rows, loading, error, showToast, hideMoney, filtered }) {
  // A row click saves the file the issuer attached (IV) or the AI document; the attachment endpoint decides access.
  const inFlight = useRef(new Set()); // a second tap while the file is still coming must not save it twice
  const [busy, setBusy] = useState(null);
  const download = async (r) => {
    if (r.fileId == null) {
      showToast?.('error', `${r.number} ยังไม่มีไฟล์แนบ`);
      return;
    }
    if (inFlight.current.has(r.fileId)) return;
    inFlight.current.add(r.fileId);
    setBusy(r.fileId);
    try {
      downloadBlob(await fetchDocumentBlob(api.attachments.fileUrl(r.fileId)), r.number, 'pdf');
    } catch (err) {
      showToast?.('error', err.message || 'ดาวน์โหลดไม่สำเร็จ');
    } finally {
      inFlight.current.delete(r.fileId);
      setBusy(null);
    }
  };
  const fileIcon = (r) => (r.fileId == null ? null : <Icon name="download" size={16} className={cn('self-center text-primary', busy === r.fileId && 'animate-pulse')} />);
  const state = (r) => {
    const m = MONEY_STATE[r.moneyState];
    return m ? <StatusBadge tone={m.tone}>{m.label}</StatusBadge> : <span className="text-sm text-text-muted">-</span>;
  };
  // kind is IV (a delivery round) or AI (an issued notice's Express document, S9).
  const number = (r) => (
    <span className="inline-flex items-baseline gap-1.5"><span className="text-2xs text-text-muted">{r.kind}</span><span className="font-mono text-sm">{r.number}</span>{fileIcon(r)}</span>
  );
  const sub = (r) => (r.roundNo != null ? `${r.ticketCode} · รอบ ${r.roundNo}` : r.ticketCode);
  const columns = [
    { key: 'customer', header: 'ลูกค้า / งาน', render: (r) => <CustomerCell name={r.customerName} sub={sub(r)} /> },
    { key: 'number', header: 'เลข', render: number },
    { key: 'date', header: 'วันที่', render: (r) => <span className="text-sm">{formatThaiDate(r.date)}</span> },
    { key: 'amount', header: 'ยอด', align: 'right', render: (r) => (r.amount == null ? <span className="text-sm text-text-muted">-</span> : money(r.amount)) },
    ...(hideMoney ? [] : [{ key: 'money', header: 'เงิน', render: state }]),
    { key: 'rep', header: 'พนักงานขาย', render: (r) => <span className="text-xs">{r.ownerName ?? '-'}</span> },
  ];
  return (
    <DataTable columns={columns} rows={rows} getRowKey={(r) => `${r.kind}-${r.number}-${r.ticketId}-${r.roundNo ?? ''}`} gridClassName={hideMoney ? GRID_INVOICES_PAID : GRID_INVOICES} loading={loading} error={error}
      hideSinglePage
      onRowSelect={download}
      mobileCard={(r) => (
        <button type="button" onClick={() => download(r)} data-testid="fin-invoice-card"
          className="grid min-h-11 w-full cursor-pointer gap-1.5 border-0 bg-transparent p-0 text-left text-text">
          <span className="flex items-start justify-between gap-2"><b className="text-sm [overflow-wrap:anywhere]">{r.customerName ?? '-'}</b>{state(r)}</span>
          <span className="text-xs text-text-muted">{`${r.kind} ${r.number} · ${sub(r)} · ${formatThaiDate(r.date)}${r.amount == null ? '' : ` · ${formatMoney(r.amount)}`}${r.ownerName ? ` · ${r.ownerName}` : ''}`}</span>
          {r.fileId == null ? null : <span className="inline-flex items-center gap-1 text-sm font-bold text-primary">{fileIcon(r)}{busy === r.fileId ? 'กำลังดาวน์โหลด…' : 'ดาวน์โหลด'}</span>}
        </button>
      )}
      emptyState={{ icon: 'fileText', title: filtered ? 'ไม่มีใบกำกับในเงื่อนไขนี้' : 'ยังไม่มีใบกำกับภาษี' }} />
  );
}

// Mirrors SalesDocumentsRepository.LIMIT: the server returns at most this many invoices.
const INVOICE_LIST_CAP = 500;

/** The การเงิน level: the เอกสาร / การเงิน switch, the three list tabs with counts, and the active list. */
export function SalesFinance({ user, fin, onFin, toggle, showToast }) {
  const isMobile = useIsMobile();
  const [text, setText] = useState('');
  const debounced = useDebounced(text.trim());
  const q = text.trim() === '' ? '' : debounced; // clearing the box (a tab change) must not wait out the debounce
  const sales = ['sales', 'sales_manager'].includes(user?.role);
  const canRecord = canRecordMoney(user);
  const slips = useSlips({});
  const slipRows = [...(slips.data ?? []).filter((s) => s.status === 'PENDING'), ...unresolvedReturns(slips.data ?? [])];
  // Counts come from the unfiltered lists (same cache entry as the list itself while the search box is empty).
  const invAll = useQuery({ queryKey: queryKeys.salesDocumentsTaxInvoices({}), queryFn: () => api.salesDocuments.taxInvoices({}).then((r) => r.rows ?? []), retry: false });
  const recAll = useQuery({ queryKey: queryKeys.salesDocumentsMoney({}), queryFn: () => api.salesDocuments.money({}), retry: false });
  const inv = useQuery({ queryKey: queryKeys.salesDocumentsTaxInvoices({ q }), queryFn: () => api.salesDocuments.taxInvoices({ q }).then((r) => r.rows ?? []), enabled: fin === 'invoices' && q !== '', retry: false });
  const searching = q !== '';
  const [moneyChip, setMoneyChip] = useState('');
  const [repFilter, setRepFilter] = useState('');
  const invRows = (searching ? inv : invAll).data ?? [];
  const repOptions = dealQuotationRepOptions(invRows.map((r) => ({ salesRepId: r.ownerId, salesRepName: r.ownerName })));
  const effectiveRep = repOptions.some((o) => o.id === repFilter) ? repFilter : '';
  const chipCount = (key) => invRows.filter((r) => (key === '' ? true : (r.moneyState === 'PAID') === (key === 'PAID'))).length;
  const shownInv = invRows.filter((r) => (moneyChip === '' || (r.moneyState === 'PAID') === (moneyChip === 'PAID')) && (effectiveRep === '' || String(r.ownerId) === effectiveRep));
  const counts = { slips: slipRows.length, invoices: invAll.data?.length, received: recAll.data?.counts?.all };
  const searchBox = fin === 'invoices' ? (
    <input type="search" value={text} onChange={(e) => setText(e.target.value)} aria-label="ค้นหา"
      placeholder="ค้นหาเลขที่ / ลูกค้า"
      className="min-h-11 w-full rounded border border-border bg-surface px-3 text-sm max-w-sm" />
  ) : null;
  const invoiceFilters = fin === 'invoices' ? (
    <div className="flex flex-wrap items-center gap-2 mobile:flex-col mobile:items-stretch">
      {searchBox}
      <div className="flex gap-2 overflow-x-auto" role="group" aria-label="กรองสถานะเงิน">
        {MONEY_CHIPS.map(([key, label]) => (
          <button key={key} type="button" aria-pressed={moneyChip === key} data-testid={`fin-invoice-chip-${key || 'all'}`} onClick={() => setMoneyChip(key)}
            className={cn('inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-solid px-3 text-sm',
              moneyChip === key ? 'border-primary bg-primary-subtle font-bold text-primary' : 'border-border bg-surface text-text')}>
            {label}<span className="tabular-nums">{chipCount(key)}</span>
          </button>
        ))}
      </div>
      {invRows.length >= INVOICE_LIST_CAP ? <small className="text-xs text-text-muted" data-testid="fin-invoice-cap">แสดง 500 ใบล่าสุด ค้นหาเพื่อดูใบที่เก่ากว่า</small> : null}
      {repOptions.length > 0 ? (
        <label className="flex flex-col gap-1">
          <span className="text-2xs font-extrabold uppercase tracking-wide text-text-muted">พนักงานขาย</span>
          <select value={effectiveRep} onChange={(e) => setRepFilter(e.target.value)} aria-label="กรองตามพนักงานขาย"
            className="h-8 w-auto rounded border border-border bg-surface px-2 text-xs text-text mobile:min-h-[44px] mobile:w-full mobile:text-sm">
            <option value="">ทั้งหมด</option>
            {repOptions.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </label>
      ) : null}
    </div>
  ) : null;

  const pendingSlips = slipRows.filter((s) => s.status === 'PENDING');
  const recordButton = canRecord ? <RecordMoneyButton slips={pendingSlips} isMobile={isMobile} /> : null;

  const tabs = FIN_TABS.map((tab) => {
    const active = fin === tab.key;
    const count = counts[tab.key];
    return isMobile ? (
      <button key={tab.key} type="button" aria-pressed={active} data-testid={`fin-${tab.key}`}
        onClick={() => { setText(''); onFin(tab.key); }}
        className={cn('inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-solid px-3 text-sm',
          active ? 'border-primary bg-primary-subtle font-bold text-primary' : 'border-border bg-surface text-text')}>
        {tab.label}{Number.isFinite(count) ? <span className="tabular-nums">{count}</span> : null}
      </button>
    ) : (
      <button key={tab.key} type="button" role="tab" aria-selected={active} data-testid={`fin-${tab.key}`}
        onClick={() => { setText(''); onFin(tab.key); }}
        className={cn('-mb-px inline-flex min-h-11 cursor-pointer items-center gap-2 border-0 border-b-[3px] border-solid bg-transparent px-4 text-[15px] font-bold',
          active ? 'border-b-primary text-primary' : 'border-b-transparent text-text-muted hover:text-text')}>
        {tab.label}
        {Number.isFinite(count) ? <span className="tabular-nums rounded-full bg-surface-subtle px-1.5 text-2xs text-text-muted">{count}</span> : null}
      </button>
    );
  });

  return (
    <div className="grid gap-3" data-testid="sales-finance">
      {isMobile ? (
        <>
          {toggle}
          {recordButton}
          <div className="flex gap-2 overflow-x-auto px-1">{tabs}<DeliveryShortcutTab user={user} /></div>
        </>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border">
          <div className="flex flex-wrap items-center gap-3">{toggle}{recordButton}</div>
          <div className="flex gap-1">
            <div role="tablist" aria-label="รายการการเงิน" className="flex gap-1">{tabs}</div>
            <DeliveryShortcutTab user={user} />
          </div>
        </div>
      )}
      {invoiceFilters}
      {fin === 'slips' ? <SlipsList rows={slipRows} loading={slips.isLoading} error={slips.isError} canResend={sales} canRecord={canRecord} /> : null}
      {fin === 'invoices' ? (
        <>
          {canViewTaxInvoices(user) ? (
            <Link to="/tax-invoices" className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'justify-self-start')}>ไปหน้าใบกำกับภาษี</Link>
          ) : null}
          <InvoicesList showToast={showToast} rows={shownInv} hideMoney={moneyChip === 'PAID'} filtered={invRows.length > 0} loading={(searching ? inv : invAll).isLoading} error={(searching ? inv : invAll).isError} />
        </>
      ) : null}
      {fin === 'received' ? <MoneyList user={user} showToast={showToast} /> : null}
    </div>
  );
}
