import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
import { ExpressDocuments } from '../finance/ExpressDocuments.jsx';
import { OverflowMenu } from '../../components/common/OverflowMenu.jsx';
import { NoticeAiDialog, canActOnAi } from '../tickets/NoticeAi.jsx';
import { SlipFields, unresolvedReturns, useSlips } from '../paymentSlips/PaymentSlips.jsx';
import { DeliveryShortcutTab } from './DeliveryShortcut.jsx';
import { FIN_TABS } from './finTabs.js';

// เอกสารขาย › การเงิน (spec 0015 S8, board RV4): three read only lists under one second level. The server decides who
// may read them (SalesDocumentsService, PaymentSlipService); canViewSalesFinance only hides the toggle.

export { FIN_TABS };

const GRID_SLIPS = 'grid-cols-[minmax(0,2fr)_minmax(8rem,.8fr)_minmax(7rem,.8fr)_minmax(8rem,.8fr)_minmax(9rem,.9fr)]';
const GRID_INVOICES = 'grid-cols-[minmax(0,2fr)_minmax(11rem,1fr)_minmax(7rem,.8fr)_minmax(8rem,.8fr)_minmax(10rem,1fr)]';
const GRID_RECEIVED = 'grid-cols-[minmax(0,1.6fr)_minmax(7rem,.6fr)_minmax(7rem,.6fr)_minmax(13rem,1fr)_minmax(9rem,.8fr)_minmax(13rem,1fr)]';
const EXPRESS_CHIPS = [['pending', 'รอออก AI / IV'], ['done', 'ออกเอกสารแล้ว'], ['all', 'ทั้งหมด']];

const MONEY_STATE = {
  PAID: { label: 'รับเงินแล้ว', tone: 'success' },
  SLIP_WAITING: { label: 'สลิปรอยืนยัน', tone: 'warning' },
  SLIP_SENT: { label: 'สลิปถูกส่งกลับ', tone: 'danger' },
  PAY_AFTER_DELIVERY: { label: 'จ่ายหลังส่ง', tone: 'neutral' },
  BILLING: { label: 'วางบิล', tone: 'neutral' },
  AI_WAITING: { label: 'ออก AI แล้ว รอรับเงิน', tone: 'warning' },
};
const PURPOSE = { DEPOSIT: 'ใบแจ้งมัดจำ', BALANCE: 'ใบแจ้งหนี้ส่วนที่เหลือ' };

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
  return slip.status === 'RETURNED' && slip.returnReason ? `${slip.ticketCode} · ฝ่ายบัญชี: ${slip.returnReason}` : slip.ticketCode;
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
              <b className="tabular-nums">{formatMoney(s.amount)} บาท</b>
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

function InvoicesList({ rows, loading, error, showToast }) {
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
    { key: 'money', header: 'เงิน', render: state },
  ];
  return (
    <DataTable columns={columns} rows={rows} getRowKey={(r) => `${r.kind}-${r.number}`} gridClassName={GRID_INVOICES} loading={loading} error={error}
      hideSinglePage
      onRowSelect={download}
      mobileCard={(r) => (
        <button type="button" onClick={() => download(r)} data-testid="fin-invoice-card"
          className="grid min-h-11 w-full cursor-pointer gap-1.5 border-0 bg-transparent p-0 text-left text-text">
          <span className="flex items-start justify-between gap-2"><b className="text-sm [overflow-wrap:anywhere]">{r.customerName ?? '-'}</b>{state(r)}</span>
          <span className="text-xs text-text-muted">{`${r.kind} ${r.number} · ${sub(r)} · ${formatThaiDate(r.date)}${r.amount == null ? '' : ` · ${formatMoney(r.amount)}`}`}</span>
          {r.fileId == null ? null : <span className="inline-flex items-center gap-1 text-sm font-bold text-primary">{fileIcon(r)}{busy === r.fileId ? 'กำลังดาวน์โหลด…' : 'ดาวน์โหลด'}</span>}
        </button>
      )}
      emptyState={{ icon: 'fileText', title: 'ยังไม่มีใบกำกับภาษี' }} />
  );
}

/** The job's Express document set. The finance deal read supplies `documents` (account, ceo and read-all holders may read it). */
function ExpressDocsModal({ row, onClose }) {
  const [error, setError] = useState('');
  const deal = useQuery({ queryKey: queryKeys.financeDeal(row.ticketId), queryFn: () => api.finance.getDeal(row.ticketId), retry: false });
  return (
    <Modal title="เอกสารสำหรับ Express" subtitle={`${row.ticketCode} · ${row.customerName ?? ''}`} onClose={onClose} size="md">
      {deal.isLoading ? <p role="status" className="m-0 text-sm text-text-muted">กำลังโหลด…</p> : null}
      {deal.isError ? <p role="alert" className="m-0 text-sm text-danger">{deal.error?.message || 'โหลดเอกสารไม่สำเร็จ'}</p> : null}
      {deal.data?.deal ? <ExpressDocuments deal={deal.data.deal} onError={setError} /> : null}
      {error ? <p role="alert" className="mt-2 text-sm text-danger">{error}</p> : null}
    </Modal>
  );
}

function ReceivedList({ rows, loading, error, user, showToast, express }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState(null);
  const [recording, setRecording] = useState(null);
  const canAct = canActOnAi(user);
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['sales-documents', 'received'] });
    queryClient.invalidateQueries({ queryKey: ['sales-documents', 'tax-invoices'] });
  };
  const tick = useMutation({
    mutationFn: (r) => (r.expressDoneAt ? api.tickets.clearReceiptExpressDone(r.receiptId) : api.tickets.setReceiptExpressDone(r.receiptId)),
    onSuccess: refresh,
    onError: (err) => showToast?.('error', err.message || 'บันทึกไม่สำเร็จ'),
  });
  // Done = a number or the old "ทำใน Express แล้ว" tick. The number is the main signal; the tick is the fallback.
  const done = (r) => Boolean(r.docNumber || r.expressDoneAt);
  const status = (r) => (done(r)
    ? <StatusBadge tone="success">รับเงินแล้ว · ออกเอกสารแล้ว</StatusBadge>
    : <StatusBadge tone="warning">รับเงินแล้ว · รอออก AI/IV</StatusBadge>);
  const sub = (r) => [r.ticketCode, r.docCode, PURPOSE[r.kind] ?? r.kind].filter(Boolean).join(' · ');
  const docCell = (r) => {
    if (r.docNumber) {
      return (
        <div className="grid gap-0.5" data-testid="received-doc">
          <span className="inline-flex items-baseline gap-1.5"><span className="text-2xs text-text-muted">{r.docKind}</span><b className="font-mono text-sm">{r.docNumber}</b></span>
          {r.docDate ? <small className="text-xs text-text-muted">{formatThaiDate(r.docDate)}</small> : null}
        </div>
      );
    }
    if (r.expressDoneAt) {
      return (
        <div className="grid gap-0.5 text-xs text-text-muted" data-testid="received-doc">
          <span>ติ๊ก ทำใน Express แล้ว</span>
          <span>{r.expressDoneByName || '-'} · {formatThaiDate(r.expressDoneAt)}</span>
        </div>
      );
    }
    return <span className="text-sm text-text-muted" data-testid="received-doc">{r.noticeId != null ? 'ยังไม่มีเลข' : 'ไม่มีเอกสารให้ใส่เลข'}</span>;
  };
  const canRecord = (r) => canAct && r.noticeId != null && !r.docNumber;
  const primary = (r) => (canRecord(r)
    ? <Button type="button" variant="primary" className="min-h-11" onClick={() => setRecording(r)}>บันทึกเลข AI / IV</Button> : null);
  const menu = (r) => {
    const items = [];
    if (canAct && r.noticeId != null && r.docKind !== 'IV') {
      items.push({ key: 'record', label: r.aiNumber ? 'แก้เลข AI / IV' : 'บันทึกเลข AI / IV', onSelect: () => setRecording(r) });
    }
    items.push({ key: 'docs', label: 'เอกสารสำหรับ Express', onSelect: () => setOpen(r) });
    items.push({ key: 'deal', label: 'เปิดหน้างาน', onSelect: () => navigate(`/tickets/${r.ticketId}`) });
    if (canAct && !r.docNumber) {
      items.push(r.expressDoneAt
        ? { key: 'untick', label: 'ยกเลิกติ๊ก ทำใน Express', onSelect: () => tick.mutate(r) }
        : { key: 'tick', label: 'ติ๊ก ทำใน Express แล้ว', onSelect: () => tick.mutate(r) });
    }
    return <OverflowMenu items={items} sheetTitle={[r.customerName, formatMoney(r.amount)].filter(Boolean).join(' · ')} triggerProps={{ 'data-testid': 'received-menu', className: 'min-h-11 min-w-11' }} />;
  };
  const actions = (r) => <div className="flex items-center justify-end gap-2">{primary(r)}{menu(r)}</div>;
  const columns = [
    { key: 'customer', header: 'ลูกค้า / เอกสาร', render: (r) => <CustomerCell name={r.customerName} sub={sub(r)} /> },
    { key: 'amount', header: 'ยอดรับ', align: 'right', render: (r) => money(r.amount) },
    { key: 'date', header: 'วันที่รับ', render: (r) => <span className="text-sm">{formatThaiDate(r.receivedDate)}</span> },
    { key: 'status', header: 'สถานะ', render: status },
    { key: 'doc', header: 'เลข AI / IV', render: docCell },
    { key: 'actions', header: '', align: 'right', render: actions },
  ];
  return (
    <>
      <DataTable columns={columns} rows={rows} getRowKey={(r) => r.receiptId} gridClassName={GRID_RECEIVED} loading={loading} error={error}
        hideSinglePage
        mobileCard={(r) => (
          <div className="grid gap-2" data-testid="fin-received-card">
            <div className="flex items-start justify-between gap-2"><b className="text-sm [overflow-wrap:anywhere]">{r.customerName ?? '-'}</b>{status(r)}</div>
            <span className="text-xs text-text-muted">{`${sub(r)} · รับ ${formatThaiDate(r.receivedDate)}`}</span>
            <div className="flex items-baseline gap-2 text-xs text-text-muted"><b className="text-sm text-text">{formatMoney(r.amount)}</b>{docCell(r)}</div>
            {actions(r)}
          </div>
        )}
        emptyState={{ icon: 'fileText', title: express === 'pending' ? 'ออกเอกสารครบแล้ว' : 'ยังไม่มีรายการรับเงิน' }} />
      {open ? <ExpressDocsModal row={open} onClose={() => setOpen(null)} /> : null}
      {recording ? (
        <NoticeAiDialog kind={recording.noticeKind} ticketId={recording.ticketId} showToast={showToast} onClose={() => setRecording(null)} onSaved={refresh}
          title="บันทึกเลข AI / IV" fieldLabel="เลขที่เอกสารจาก Express"
          notice={{ id: recording.noticeId, aiNumber: recording.aiNumber, aiDate: recording.aiDate, aiAttachmentId: recording.aiAttachmentId }} />
      ) : null}
    </>
  );
}

/** The การเงิน level: the เอกสาร / การเงิน switch, the three list tabs with counts, and the active list. */
export function SalesFinance({ user, fin, onFin, toggle, showToast }) {
  const isMobile = useIsMobile();
  const [text, setText] = useState('');
  const [expressPick, setExpress] = useState(null);
  const debounced = useDebounced(text.trim());
  const q = text.trim() === '' ? '' : debounced; // clearing the box (a tab change) must not wait out the debounce
  const sales = ['sales', 'sales_manager'].includes(user?.role);
  const canRecord = canRecordMoney(user);
  const slips = useSlips({});
  const slipRows = [...(slips.data ?? []).filter((s) => s.status === 'PENDING'), ...unresolvedReturns(slips.data ?? [])];
  // Counts come from the unfiltered lists (same cache entry as the list itself while the search box is empty).
  const invAll = useQuery({ queryKey: queryKeys.salesDocumentsTaxInvoices({}), queryFn: () => api.salesDocuments.taxInvoices({}).then((r) => r.rows ?? []), retry: false });
  const recAll = useQuery({ queryKey: queryKeys.salesDocumentsReceived({}), queryFn: () => api.salesDocuments.received({}).then((r) => r.rows ?? []), retry: false });
  const inv = useQuery({ queryKey: queryKeys.salesDocumentsTaxInvoices({ q }), queryFn: () => api.salesDocuments.taxInvoices({ q }).then((r) => r.rows ?? []), enabled: fin === 'invoices' && q !== '', retry: false });
  const searching = q !== '';
  // Counted by the server per filter: the unfiltered list is capped, so an old unticked row can be missing from it.
  const countOf = (express) => ({ queryKey: queryKeys.salesDocumentsReceived({ q: '', express }), queryFn: () => api.salesDocuments.received({ q: '', express }).then((r) => r.rows ?? []), retry: false });
  const pendingCount = useQuery(countOf('pending')).data?.length;
  const expressCounts = { pending: pendingCount, done: useQuery(countOf('done')).data?.length };
  // Zero count chips are hidden, so with nothing pending the list opens on ทั้งหมด.
  const express = expressPick ?? (pendingCount === 0 ? 'all' : 'pending');
  // The list follows the Express chip on the server (`express`); with no text and 'ทั้งหมด' it is the unfiltered list above.
  const expressParam = express === 'all' ? '' : express;
  const rec = useQuery({ queryKey: queryKeys.salesDocumentsReceived({ q, express: expressParam }), queryFn: () => api.salesDocuments.received({ q, express: expressParam }).then((r) => r.rows ?? []), enabled: fin === 'received', retry: false });
  const counts = { slips: slipRows.length, invoices: invAll.data?.length, received: recAll.data?.length };
  const searchBox = fin !== 'slips' ? (
    <input type="search" value={text} onChange={(e) => setText(e.target.value)} aria-label="ค้นหา"
      placeholder={fin === 'invoices' ? 'ค้นหาเลขที่ / ลูกค้า' : 'ค้นหาลูกค้า / เลขที่เอกสาร'}
      className="min-h-11 w-full rounded border border-border bg-surface px-3 text-sm max-w-sm" />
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
      {searchBox}
      {fin === 'slips' ? <SlipsList rows={slipRows} loading={slips.isLoading} error={slips.isError} canResend={sales} canRecord={canRecord} /> : null}
      {fin === 'invoices' ? (
        <>
          {canViewTaxInvoices(user) ? (
            <Link to="/tax-invoices" className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'justify-self-start')}>ไปหน้าใบกำกับภาษี</Link>
          ) : null}
          <InvoicesList showToast={showToast} rows={(searching ? inv : invAll).data ?? []} loading={(searching ? inv : invAll).isLoading} error={(searching ? inv : invAll).isError} />
        </>
      ) : null}
      {fin === 'received' ? (
        <>
          <div className="flex flex-wrap gap-2" role="group" aria-label="กรอง Express">
            {EXPRESS_CHIPS.filter(([key]) => key === 'all' || key === express || expressCounts[key] > 0).map(([key, label]) => (
              <button key={key} type="button" aria-pressed={express === key} data-testid={`express-chip-${key}`} onClick={() => setExpress(key)}
                className={cn('inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-full border border-solid px-3 text-sm',
                  express === key ? 'border-primary bg-primary-subtle font-bold text-primary' : 'border-border bg-surface text-text')}>
                {label}{key !== 'all' && expressCounts[key] != null ? <span className="tabular-nums">{expressCounts[key]}</span> : null}
              </button>
            ))}
          </div>
          <ReceivedList rows={rec.data ?? []} loading={rec.isLoading} error={rec.isError} user={user} showToast={showToast} express={express} />
        </>
      ) : null}
    </div>
  );
}
