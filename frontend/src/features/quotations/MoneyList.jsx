import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button, buttonVariants } from '../../components/common/Button.jsx';
import { DataTable } from '../../components/common/DataTable.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { OverflowMenu } from '../../components/common/OverflowMenu.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { downloadBlob, fetchDocumentBlob } from '../../utils/download.js';
import { bangkokMonthStartIso, bangkokTodayIso, formatMoney, formatThaiDate } from '../../utils/format.js';
import { dealHref } from '../finance/dealHref.js';
import { openBlobInTab } from '../../utils/openBlobInTab.js';
import { ExpressDocuments } from '../finance/ExpressDocuments.jsx';
import { NoticeAiDialog, canActOnAi } from '../tickets/NoticeAi.jsx';

// เอกสารขาย › การเงิน › การรับเงิน (request #136, boards SD21 / SD22): every money receipt plus every AI / IV recorded but not yet
// paid, in one list. The server (SalesDocumentsService#money) decides who reads it and what is overdue; a deposit AI has no due date.
// The portal never issues an AI or IV (Express does), so the wording is "บันทึกเลข".

const FIELD = 'min-h-11 rounded border border-border bg-surface px-3 text-sm';
const GRID = 'grid-cols-[minmax(8rem,.9fr)_minmax(0,1.3fr)_minmax(9rem,1fr)_minmax(5.5rem,.6fr)_minmax(11rem,1.1fr)_minmax(6.5rem,.7fr)_minmax(15rem,1.1fr)] tablet:grid-cols-[minmax(5.5rem,.8fr)_minmax(10rem,1.4fr)_minmax(6rem,1fr)_minmax(4rem,.5fr)_minmax(7rem,1fr)_minmax(4.5rem,.6fr)_minmax(max-content,1fr)]';
const DAY_MS = 86400000;

const baht = (v) => formatMoney(v).replace('฿', '');

const CHIPS = [
  ['', 'ทั้งหมด', 'all'],
  ['AWAITING_NUMBER', 'รอออก AI / IV', 'awaitingNumber'],
  ['AWAITING_MONEY', 'AI / IV รอตามเงิน', 'awaitingMoney'],
  ['COMPLETE', 'รับเงินและออกเอกสารครบแล้ว', 'complete'],
];
const TYPES = [['', 'ทั้งหมด'], ['QT', 'ใบเสนอราคา (QT)'], ['AI', 'มัดจำ (AI)'], ['IV', 'ใบกำกับภาษี (IV)']];
const DATES = [['', 'ทุกวันที่'], ['today', 'วันนี้'], ['week', '7 วันล่าสุด'], ['month', 'เดือนนี้'], ['custom', 'กำหนดเอง']];
const DOC_LABEL = { QT: 'ใบเสนอราคา', AI: 'มัดจำ', IV: 'ใบกำกับภาษี' };
const EMPTY = {
  '': 'ยังไม่มีรายการรับเงิน',
  AWAITING_NUMBER: 'ไม่มีรายการที่รอออก AI / IV',
  AWAITING_MONEY: 'ไม่มี AI / IV ที่รอตามเงิน',
  COMPLETE: 'ยังไม่มีรายการที่ครบแล้ว',
};

function addDays(iso, n) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

function daysBetween(fromIso, toIso) {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / DAY_MS);
}

function dateRange(mode, custom) {
  const today = bangkokTodayIso();
  if (mode === 'today') return { from: today, to: today };
  if (mode === 'week') return { from: addDays(today, -6), to: today };
  if (mode === 'month') return { from: bangkokMonthStartIso(), to: today };
  if (mode === 'custom') return custom;
  return { from: '', to: '' };
}

function hhmm(iso) {
  return iso ? new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit', hour12: false }) : '';
}

/** What the date cell says: a receipt's day and time, or an unpaid document's due state (red only when the server says overdue). */
function dueInfo(r) {
  if (r.rowType === 'RECEIPT') return { head: formatThaiDate(r.date), sub: `รับเงิน ${hhmm(r.receivedAt)}`, short: `รับเงิน ${formatThaiDate(r.date)} ${hhmm(r.receivedAt)}` };
  if (!r.dueDate) return { head: `ออก ${r.docType} ${formatThaiDate(r.date)}`, sub: 'ไม่มีวันครบกำหนด', short: 'ไม่มีวันครบกำหนด', plain: `ออก ${r.docType} ${formatThaiDate(r.date)}` };
  const left = daysBetween(bangkokTodayIso(), r.dueDate);
  const head = `ครบกำหนด ${formatThaiDate(r.dueDate)}`;
  if (r.overdue) {
    const late = `เกินกำหนด ${Math.max(1, -left)} วัน`;
    return { head, sub: late, short: late, danger: true, plain: head };
  }
  const sub = left > 0 ? `อีก ${left} วัน` : left === 0 ? 'ครบกำหนดวันนี้' : '';
  return { head, sub, short: sub || 'ครบกำหนดแล้ว', plain: head };
}

/** The status badge: warning while a received sum waits for its number, success when filed, red only for a real overdue. */
function statusInfo(r) {
  if (r.status === 'AWAITING_NUMBER') return { tone: 'warning', label: 'รับเงินแล้ว · รอออก AI/IV', short: 'รอออก AI/IV' };
  if (r.status === 'COMPLETE' && r.outsidePortal) return { tone: 'success', label: 'รับเงินแล้ว · มัดจำรับนอกระบบ', short: 'มัดจำรับนอกระบบ' };
  if (r.status === 'COMPLETE') return { tone: 'success', label: 'รับเงินแล้ว · ออกเอกสารแล้ว', short: 'ออกเอกสารแล้ว' };
  if (r.moneyState === 'SLIP_WAITING') return { tone: 'warning', label: 'ออก IV แล้ว · สลิปรอยืนยัน', short: 'สลิปรอยืนยัน' };
  return { tone: r.overdue ? 'danger' : 'neutral', label: `ออก ${r.docType} แล้ว · ยังไม่จ่าย`, short: dueInfo(r).short };
}

function sourceLabel(r) {
  // A payment with no notice (spec 0037) says so, whether or not it holds a number yet.
  if (r.rowType === 'RECEIPT' && r.noticeId == null && r.docType !== 'IV') {
    const part = r.receiptKind === 'BALANCE' ? 'ส่วนที่เหลือ' : r.docType === 'AI' ? DOC_LABEL.AI : null;
    return [part, 'ไม่มีใบแจ้งยอด'].filter(Boolean).join(' · ');
  }
  if (r.docType === 'QT') return `${DOC_LABEL.QT}${r.receiptKind === 'BALANCE' ? ' · ส่วนที่เหลือ' : ''}`;
  return r.docType === 'AI' && (r.noticeKind === 'remaining' || r.receiptKind === 'BALANCE') ? 'ส่วนที่เหลือ' : DOC_LABEL[r.docType];
}

function irText(r) {
  return r.irNumber ? `${r.irNumber}${r.irCount > 1 ? ` และอีก ${r.irCount - 1} ใบ` : ''}` : null;
}

/** A receipt holds an AI / IV number when its docType is not the quotation fallback (QT). */
const hasNumber = (r) => r.docType !== 'QT';
const tickedOnly = (r) => !hasNumber(r) && Boolean(r.expressDoneAt);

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

function CountCard({ title, value, sub, active, onClick, testId, tone }) {
  return (
    <button type="button" aria-pressed={active} data-testid={testId} onClick={onClick}
      className={cn('grid min-h-11 cursor-pointer content-start gap-0.5 rounded-md border-2 border-solid bg-surface p-3 text-left text-text mobile:p-2.5',
        active ? 'border-primary' : 'border-border')}>
      <small className="text-xs text-text-muted">{title}</small>
      <b className={cn('text-xl tabular-nums mobile:text-lg', tone === 'danger' ? 'text-danger' : tone === 'primary' ? 'text-primary' : '')}>{value}</b>
      {sub ? <small className="text-xs text-text-muted mobile:hidden">{sub}</small> : null}
    </button>
  );
}

function useDebounced(value, ms = 300) {
  const [out, setOut] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setOut(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return out;
}

// What the source number opens: the IV / AI file, or the quotation PDF. No id, no link.
const docBlob = (r) => {
  if (r.docType === 'QT') {
    if (r.quotationId == null) return null;
    return r.quotationLegacy ? () => api.pricingRequests.downloadCustomerQuotationPdf(r.quotationId) : () => api.dealQuotations.downloadPdf(r.quotationId);
  }
  const id = r.docType === 'AI' ? (r.fileId ?? r.aiAttachmentId) : r.fileId;
  return id != null ? () => fetchDocumentBlob(api.attachments.fileUrl(id)) : null;
};

export function MoneyList({ user, showToast }) {
  const phone = useIsMobile();
  const queryClient = useQueryClient();
  const [text, setText] = useState('');
  const [status, setStatus] = useState('');
  const [docType, setDocType] = useState('');
  const [dateMode, setDateMode] = useState('');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [open, setOpen] = useState(null);
  const [recording, setRecording] = useState(null);
  const navigate = useNavigate();
  const canAct = canActOnAi(user);
  const opening = useRef(false); // a second tap while the document is still coming must not open it twice
  const openDoc = async (r) => {
    if (opening.current) return;
    opening.current = true;
    try {
      if ((await openBlobInTab(docBlob(r))) !== 'ok') showToast?.('error', 'เปิดเอกสารไม่สำเร็จ');
    } finally {
      opening.current = false;
    }
  };
  const docLink = (r, className) => (
    <button type="button" data-testid="money-doc-link" aria-label={`เปิดดู ${r.docNumber}`} onClick={() => openDoc(r)}
      className={cn('inline-flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-left font-mono text-sm font-bold text-primary underline [overflow-wrap:anywhere]', className)}>
      <Icon name="fileText" size={16} className="shrink-0" />{r.docNumber}
    </button>
  );
  const [exporting, setExporting] = useState(false);
  const exportBusy = useRef(false); // a second tap while the file is still coming must not save it twice
  const debounced = useDebounced(text.trim());
  const q = text.trim() === '' ? '' : debounced;
  const { from, to } = dateRange(dateMode, custom);
  const filters = { from, to, q, docType, status };
  const list = useQuery({ queryKey: queryKeys.salesDocumentsMoney(filters), queryFn: () => api.salesDocuments.money(filters), placeholderData: (prev) => prev, retry: false });
  const counts = list.data?.counts;
  const rows = list.data?.rows ?? [];
  const total = counts?.[CHIPS.find(([key]) => key === status)[2]] ?? 0; // the server caps rows; counts hold the true total

  const exportFile = async () => {
    if (exportBusy.current) return;
    exportBusy.current = true;
    setExporting(true);
    try {
      const { blob } = await api.salesDocuments.exportMoney(filters);
      downloadBlob(blob, `การรับเงิน-${bangkokTodayIso()}`, 'xlsx');
    } catch (err) {
      showToast?.('error', err.message || 'ส่งออกไม่สำเร็จ');
    } finally {
      exportBusy.current = false;
      setExporting(false);
    }
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['sales-documents'] });
  const tick = useMutation({
    mutationFn: (r) => (r.expressDoneAt ? api.tickets.clearReceiptExpressDone(r.receiptId) : api.tickets.setReceiptExpressDone(r.receiptId)),
    onSuccess: refresh,
    onError: (err) => showToast?.('error', err.message || 'บันทึกไม่สำเร็จ'),
  });
  // Q4: the primary button records the number; the ⋯ menu holds the rest (edit the number, Express documents, open the job, the tick).
  const menu = (r) => {
    const items = [];
    if (canAct && r.noticeKind != null && r.docType !== 'IV') {
      items.push({ key: 'record', label: r.aiNumber ? 'แก้เลข AI / IV' : 'บันทึกเลข AI / IV', onSelect: () => setRecording(r) });
    }
    items.push({ key: 'docs', label: 'เอกสารสำหรับ Express', onSelect: () => setOpen(r) });
    items.push({ key: 'deal', label: 'เปิดหน้างาน', onSelect: () => navigate(`/tickets/${r.ticketId}`) });
    if (canAct && !hasNumber(r)) {
      items.push(r.expressDoneAt
        ? { key: 'untick', label: 'ยกเลิกติ๊ก ทำใน Express', onSelect: () => tick.mutate(r) }
        : { key: 'tick', label: 'ติ๊ก ทำใน Express แล้ว', onSelect: () => tick.mutate(r) });
    }
    return <OverflowMenu items={items} sheetTitle={[r.customerName, formatMoney(r.amount)].filter(Boolean).join(' · ')} triggerProps={{ 'data-testid': 'received-menu', className: 'min-h-11 min-w-11' }} />;
  };
  const action = (r) => (r.rowType === 'RECEIPT' ? (
    <div className="flex items-center justify-end gap-2">
      {canAct && r.noticeKind != null && !hasNumber(r) && !r.outsidePortal
        ? <Button type="button" variant="primary" className="min-h-11" onClick={() => setRecording(r)}>บันทึกเลข AI / IV</Button> : null}
      {menu(r)}
    </div>
  ) : (
    <Link to={dealHref(user?.role, r.ticketId)} className={cn(buttonVariants({ variant: 'secondary' }), 'min-h-11')}>เปิดงาน</Link>
  ));
  const sourceCell = (r) => (
    <div className="grid gap-0.5 whitespace-normal" data-testid={r.rowType === 'RECEIPT' ? 'received-doc' : undefined}>
      <span className="inline-flex items-baseline gap-1.5">
        {hasNumber(r) ? <span className="text-2xs text-text-muted">{r.docType}</span> : null}
        {r.docNumber && docBlob(r) ? docLink(r) : <b className="font-mono text-sm [overflow-wrap:anywhere]">{r.docNumber ?? '—'}</b>}
      </span>
      {tickedOnly(r)
        ? <small className="text-xs text-text-muted">ติ๊ก ทำใน Express แล้ว · {r.expressDoneByName || '-'} · {formatThaiDate(r.expressDoneAt)}</small>
        : <small className="text-xs text-text-muted">{sourceLabel(r)}</small>}
    </div>
  );

  const columns = [
    { key: 'date', header: 'วันที่รับเงิน / ครบกำหนด', render: (r) => {
      const d = dueInfo(r);
      return (
        <div className="grid gap-0.5 whitespace-normal">
          <b className={cn('text-sm', d.danger && 'text-danger')}>{d.head}</b>
          <small className={cn('text-xs', d.danger ? 'text-danger' : 'text-text-muted')}>{d.sub}</small>
        </div>
      );
    } },
    { key: 'customer', header: 'ลูกค้า', render: (r) => (
      <div className="grid min-w-0 whitespace-normal gap-0.5">
        <b className="text-sm [overflow-wrap:anywhere]">{r.customerName ?? '-'}</b>
        <small className="text-xs text-text-muted">{r.ticketCode}</small>
      </div>
    ) },
    { key: 'source', header: 'เอกสารต้นทาง', render: sourceCell },
    { key: 'ir', header: 'เลขที่ IR', render: (r) => (
      <div className="grid gap-0.5"><span className="text-sm">{r.irNumber ?? '—'}</span>{r.irCount > 1 ? <small className="text-xs text-text-muted">และอีก {r.irCount - 1} ใบ</small> : null}</div>
    ) },
    { key: 'status', header: 'สถานะเอกสารและการเงิน', render: (r) => { const s = statusInfo(r); return <StatusBadge tone={s.tone}>{s.label}</StatusBadge>; } },
    { key: 'amount', header: 'ยอดรวม VAT', align: 'right', render: (r) => <span className="tabular-nums text-sm font-bold">{baht(r.amount)}</span> },
    { key: 'actions', header: '', align: 'right', render: action },
  ];
  const rowKey = (r) => (r.receiptId != null ? `r${r.receiptId}` : `${r.ticketId}-${r.docType}-${r.docNumber}`);
  const card = (r) => {
    const s = statusInfo(r);
    const d = dueInfo(r);
    return (
      <div className="grid gap-2" data-testid="money-card">
        <div className="flex items-start justify-between gap-2">
          <b className="text-sm [overflow-wrap:anywhere]">{r.customerName ?? '-'}</b>
          <StatusBadge tone={s.tone}>{r.rowType === 'RECEIPT' ? s.short : d.short}</StatusBadge>
        </div>
        {r.docNumber && docBlob(r) ? docLink(r, 'min-h-11 justify-self-start') : null}
        <span className="text-xs text-text-muted">{[r.docNumber && docBlob(r) ? null : r.docNumber, sourceLabel(r), irText(r), r.ticketCode].filter(Boolean).join(' · ')}</span>
        {tickedOnly(r) ? <span className="text-xs text-text-muted">ติ๊ก ทำใน Express แล้ว · {r.expressDoneByName || '-'} · {formatThaiDate(r.expressDoneAt)}</span> : null}
        <span className={cn('text-xs', d.danger ? 'text-danger' : 'text-text-muted')}>
          {r.rowType === 'RECEIPT' ? d.short : d.plain}{` · `}<b className="text-text">{baht(r.amount)} บาท</b>
        </span>
        {action(r)}
      </div>
    );
  };

  const pick = (next) => setStatus(status === next ? '' : next);
  const todayOn = dateMode === 'today';
  const controls = (
    <>
      {phone ? (
        <select aria-label="ประเภทเอกสาร" className={cn(FIELD, 'min-w-0 flex-1')} value={docType} onChange={(e) => setDocType(e.target.value)}>
          {TYPES.map(([key, label]) => <option key={key} value={key}>ประเภท: {label}</option>)}
        </select>
      ) : (
        <div role="group" aria-label="ประเภทเอกสาร" className="inline-flex items-center gap-2">
          <span className="text-sm font-bold text-text-muted">ประเภทเอกสาร</span>
          <span className="inline-flex gap-0.5 rounded-md bg-surface-subtle p-0.5">
            {TYPES.map(([key, label]) => (
              <button key={key} type="button" aria-pressed={docType === key} data-testid={`money-type-${key || 'all'}`} onClick={() => setDocType(key)}
                className={cn('min-h-8 cursor-pointer rounded border-0 px-3 text-sm font-bold', docType === key ? 'bg-surface text-primary shadow-sm' : 'bg-transparent text-text-muted hover:text-text')}>
                {label}
              </button>
            ))}
          </span>
        </div>
      )}
      <select aria-label="วันที่" className={cn(FIELD, phone ? 'min-w-0 flex-1' : 'w-auto')} value={dateMode} onChange={(e) => setDateMode(e.target.value)}>
        {DATES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      {dateMode === 'custom' ? (
        <span className="inline-flex items-center gap-1.5">
          <ThaiDateInput aria-label="วันที่ ตั้งแต่" className={FIELD} wrapperClassName="w-40" value={custom.from} max={custom.to || undefined} onChange={(e) => setCustom({ ...custom, from: e.target.value })} />
          <span aria-hidden="true" className="text-text-muted">–</span>
          <ThaiDateInput aria-label="วันที่ ถึง" className={FIELD} wrapperClassName="w-40" value={custom.to} min={custom.from || undefined} onChange={(e) => setCustom({ ...custom, to: e.target.value })} />
        </span>
      ) : null}
      {phone ? (
        <Button type="button" variant="icon" aria-label="ส่งออก Excel" disabled={exporting} data-testid="money-export" onClick={exportFile}><Icon name="download" size={18} /></Button>
      ) : (
        <Button type="button" variant="secondary" className="ml-auto gap-1.5" disabled={exporting} data-testid="money-export" onClick={exportFile}>
          <Icon name="download" size={16} />{exporting ? 'กำลังเตรียมไฟล์…' : 'ส่งออก Excel'}
        </Button>
      )}
    </>
  );

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3" data-testid="money-list">
      <div className="grid grid-cols-3 gap-3 mobile:gap-2">
        <CountCard testId="money-card-today" title="ยอดเงินเข้าวันนี้" active={todayOn} onClick={() => setDateMode(todayOn ? '' : 'today')}
          value={counts ? (phone ? counts.todayCount : `${counts.todayCount} ยอด · ${baht(counts.todayTotal)} บาท`) : '–'} sub="ยอดที่รับเงินแล้ววันนี้" tone="primary" />
        <CountCard testId="money-card-awaiting-number" title="รับเงินแล้ว รอออก AI / IV" active={status === 'AWAITING_NUMBER'} onClick={() => pick('AWAITING_NUMBER')}
          value={counts ? (phone ? counts.awaitingNumber : `${counts.awaitingNumber} รายการ`) : '–'} sub="มียอดเงินเข้าแล้ว ยังไม่ได้บันทึกเลขเอกสารจาก Express" tone="primary" />
        <CountCard testId="money-card-awaiting-money" title="AI / IV รอตามเงิน" active={status === 'AWAITING_MONEY'} onClick={() => pick('AWAITING_MONEY')}
          value={counts ? (phone ? counts.awaitingMoney : `${counts.awaitingMoney} รายการ`) : '–'} tone="danger"
          sub={counts ? `เกินกำหนด ${counts.overdue} · ยังไม่ถึงกำหนด ${counts.notDue} · ไม่มีวันครบกำหนด ${counts.noDueDate}` : null} />
      </div>
      <input type="search" value={text} onChange={(e) => setText(e.target.value)} aria-label="ค้นหา" placeholder="ค้นหาลูกค้า เลขที่เอกสาร เลขที่ IR"
        className={cn(FIELD, 'w-full max-w-sm mobile:max-w-none')} />
      <div className="flex gap-2 overflow-x-auto" role="group" aria-label="กรองสถานะ">
        {CHIPS.map(([key, label, countKey]) => (
          <button key={key} type="button" aria-pressed={status === key} data-testid={`money-chip-${key || 'all'}`} onClick={() => setStatus(key)}
            className={cn('inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-solid px-3 text-sm',
              status === key ? 'border-primary bg-primary-subtle font-bold text-primary' : 'border-border bg-surface text-text')}>
            {label}{counts ? <span className="tabular-nums">{counts[countKey]}</span> : null}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">{controls}</div>
      {rows.length < total ? (
        <p data-testid="money-capped" className="m-0 text-sm text-text-muted">
          แสดง {rows.length.toLocaleString('th-TH')} รายการแรก จากทั้งหมด {total.toLocaleString('th-TH')} รายการ ใช้ตัวกรองหรือค้นหาเพื่อดูรายการที่เหลือ
        </p>
      ) : null}
      <DataTable columns={columns} rows={rows} getRowKey={rowKey} gridClassName={GRID} loading={list.isLoading} error={list.isError}
        hideSinglePage rowClassName={(r) => (r.status === 'AWAITING_NUMBER' ? 'bg-warning-bg-soft' : '')} mobileCard={card}
        emptyState={{ icon: 'fileText', title: EMPTY[status] }} />
      {open ? <ExpressDocsModal row={open} onClose={() => setOpen(null)} /> : null}
      {recording ? (
        <NoticeAiDialog kind={recording.noticeKind} ticketId={recording.ticketId} receiptId={recording.receiptId} showToast={showToast} onClose={() => setRecording(null)} onSaved={refresh}
          title="บันทึกเลข AI / IV" fieldLabel="เลขที่เอกสารจาก Express"
          notice={{ id: recording.noticeKind === 'receipt' ? recording.receiptId : recording.noticeId, aiNumber: recording.aiNumber, aiDate: recording.aiDate, aiAttachmentId: recording.aiAttachmentId }} />
      ) : null}
    </div>
  );
}
