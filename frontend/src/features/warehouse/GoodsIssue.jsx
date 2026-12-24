/* Tokens only. ใบจ่ายสินค้า (spec 0027): the warehouse manager's paper, on the same ส่งของออก screen. The type filter turns the table into
 * the history of every ใบจ่าย; a paper is made from a งาน (filled from it, every field editable) or with no งาน. It is only a document:
 * the server never lets it move goods, stage or the queue. Every amount shown on the form is a preview; the server computes the real ones. */
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { StatePanel } from '../../components/common/StatePanel.jsx';
import { formatMoney, formatThaiDate } from '../../utils/format.js';
import { downloadBlob } from '../../utils/download.js';
import { cn } from '../../utils/cn.js';

const FIELD = 'min-h-12 w-full rounded-md border border-border-input bg-surface px-3 text-base font-normal';
const LABEL = 'flex flex-col gap-1.5 text-sm font-bold text-text-secondary';
const BTN = 'min-h-8 mobile:min-h-11';
const NONE = '';
const num = (v) => (v === '' || v == null ? null : Number(v));
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const blankLine = () => ({ itemId: null, itemCode: '', description: '', boxes: '', qtyOrdered: '', qtyIssued: '0', unitPrice: '', packPrice: '', note: '' });
// The same limits as the server (GoodsIssueService): what the columns hold, and the decimals the paper prints.
const MAX_QTY = 99999.99;
const MAX_PRICE = 999999.9999;
const decimalsOf = (v) => (String(v).includes('.') ? String(v).split('.')[1].replace(/0+$/, '').length : 0);
/** The Thai reason a line's numbers cannot be saved, or null. */
export function lineNumberProblem(l, n) {
  const checks = [['จำนวนสั่ง', l.qtyOrdered, MAX_QTY, 2], ['จำนวนจ่าย', l.qtyIssued, MAX_QTY, 2], ['จำนวนกล่อง', l.boxes, MAX_QTY, 2],
    ['ราคา/หน่วย', l.unitPrice, MAX_PRICE, 4], ['ราคา/แพค', l.packPrice, MAX_PRICE, 2]];
  for (const [label, raw, max, dec] of checks) {
    if (raw === '' || raw == null) continue;
    const v = Number(raw);
    if (!Number.isFinite(v) || v < 0) return `รายการที่ ${n}: ${label}ต้องเป็นตัวเลขไม่ติดลบ`;
    if (v > max) return `รายการที่ ${n}: ${label}ต้องไม่เกิน ${max}`;
    if (decimalsOf(raw) > dec) return `รายการที่ ${n}: ${label}ใส่ทศนิยมได้ไม่เกิน ${dec} ตำแหน่ง`;
  }
  return null;
}
const TERMS = [['UNSPECIFIED', 'ไม่ระบุ'], ['CASH', 'เงินสด'], ['CREDIT', 'เครดิต']];

function Field({ label, hint, children }) {
  return <label className={LABEL}><span>{label}{hint ? <span className="font-normal text-text-muted"> {hint}</span> : null}</span>{children}</label>;
}

/** The number on the line that the total uses: จ่ายจริง, or the ordered quantity while จ่ายจริง is 0 (as the server does). */
const paidQty = (l) => (Number(l.qtyIssued) > 0 ? Number(l.qtyIssued) : Number(l.qtyOrdered) || 0);
const previewTotals = (lines) => {
  const net = lines.reduce((n, l) => n + (num(l.unitPrice) == null ? 0 : r2(Number(l.unitPrice) * paidQty(l))), 0);
  const vat = r2(net * 0.07);
  return { net: r2(net), vat, total: r2(net + vat) };
};

/** The jobs the picker offers: its own search, whatever page or filter the desk behind it is on; delivered requests included. */
function JobPicker({ value, onPick }) {
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => { const t = setTimeout(() => setTerm(text.trim()), 300); return () => clearTimeout(t); }, [text]);
  const jobs = useQuery({ queryKey: queryKeys.goodsIssueJobs(term), queryFn: () => api.goodsIssues.jobs(term), placeholderData: (p) => p });
  const list = jobs.data?.jobs ?? [];
  return (
    <div className="mb-3 grid gap-1.5" data-testid="gi-picker">
      <Field label="งาน" hint="ค้นหาจากลูกค้า เลขที่งาน เลขที่ใบกำกับ หรือโครงการ">
        <input type="search" className={FIELD} value={text} maxLength={100} placeholder="พิมพ์เพื่อค้นหางาน" data-testid="gi-job-search" onChange={(e) => setText(e.target.value)} />
      </Field>
      <select className={FIELD} aria-label="เลือกงาน" value={value ?? NONE} data-testid="gi-job" onChange={(e) => onPick(e.target.value ? Number(e.target.value) : null)}>
        <option value={NONE}>ไม่มีงาน กรอกเอง</option>
        {value != null && !list.some((j) => j.requestId === value) ? <option value={value}>งานที่เลือกไว้</option> : null}
        {list.map((j) => (
          <option key={j.requestId} value={j.requestId}>{[`${j.ticketCode}-${j.roundNo}`, j.customerName, j.invoiceNumber, j.projectName].filter(Boolean).join(' · ')}</option>
        ))}
      </select>
      {jobs.isError ? <p role="alert" className="m-0 text-sm text-danger">{jobs.error.message}</p> : null}
      {!jobs.isLoading && !list.length && !jobs.isError ? <p className="m-0 text-sm text-text-muted" data-testid="gi-job-none">ไม่พบงานที่ตรงกับคำค้น</p> : null}
    </div>
  );
}

/** The form. requestId null = no งาน (the picker may choose one). The prefill comes from the job; nothing is saved until ออกใบจ่าย. */
export function GoodsIssueForm({ requestId = null, onClose, onIssued }) {
  const fromRow = requestId != null; // opened from a job's own row: the job is fixed
  const [jobId, setJobId] = useState(requestId);
  const prefill = useQuery({
    queryKey: queryKeys.goodsIssuePrefill(jobId),
    queryFn: () => api.goodsIssues.prefill(jobId),
    enabled: jobId != null,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  return (
    <Modal title="ออกใบจ่ายสินค้า" subtitle="เอกสารประกอบการจ่ายสินค้า ไม่เปลี่ยนจำนวนที่ส่งหรือสถานะของงาน" size="lg" onClose={onClose} testId="gi-form">
      {fromRow ? null : <JobPicker value={jobId} onPick={setJobId} />}
      {prefill.isLoading ? <Skeleton height={160} /> : null}
      {prefill.error ? <p role="alert" className="m-0 text-sm text-danger" data-testid="gi-prefill-error">{prefill.error.message}</p> : null}
      {jobId == null || prefill.data ? <GoodsIssueFields key={jobId ?? 'none'} jobId={jobId} start={prefill.data ?? null} onClose={onClose} onIssued={onIssued} /> : null}
    </Modal>
  );
}

function GoodsIssueFields({ jobId, start, onClose, onIssued }) {
  const [d, setD] = useState(() => ({
    customerName: start?.customerName ?? '', customerTaxId: start?.customerTaxId ?? '', customerAddress: start?.customerAddress ?? '', contactName: start?.contactName ?? '',
    projectRef: start?.projectRef ?? '', qtNumber: start?.qtNumber ?? '', salespersonName: start?.salespersonName ?? '', invoiceNumber: start?.invoiceNumber ?? '',
    paymentTerms: start?.paymentTerms ?? 'UNSPECIFIED', creditDays: start?.creditDays ?? '', note: start?.note ?? '',
    lines: start?.lines?.length ? start.lines.map((l) => ({ ...blankLine(), ...Object.fromEntries(Object.entries(l).map(([k, v]) => [k, v ?? ''])) })) : [blankLine()],
  }));
  const queryClient = useQueryClient();
  const [error, setError] = useState(null);
  const set = (patch) => setD((cur) => ({ ...cur, ...patch }));
  const setLine = (i, patch) => setD((cur) => ({ ...cur, lines: cur.lines.map((l, x) => (x === i ? { ...l, ...patch } : l)) }));
  const priced = d.lines.filter((l) => num(l.unitPrice) != null).length;
  const totals = previewTotals(d.lines);
  const blocked = (jobId != null && !d.customerName.trim()) ? 'ใส่ชื่อลูกค้า'
    : d.lines.some((l) => !l.description.trim() || !(Number(l.qtyOrdered) > 0)) ? 'ทุกรายการต้องมีรายละเอียดและจำนวนสั่ง'
      : d.lines.some((l) => Number(l.qtyIssued || 0) > Number(l.qtyOrdered)) ? 'จ่ายจริงต้องไม่เกินจำนวนสั่ง'
        : priced !== 0 && priced !== d.lines.length ? 'ใส่ราคา/หน่วยให้ครบทุกรายการ หรือเว้นว่างทั้งหมด'
          : d.lines.map((l, i) => lineNumberProblem(l, i + 1)).find(Boolean) ? d.lines.map((l, i) => lineNumberProblem(l, i + 1)).find(Boolean)
          : d.paymentTerms === 'CREDIT' && !(Number(d.creditDays) >= 1) ? 'ใส่จำนวนวันเครดิต' : null;
  const issue = useMutation({
    mutationFn: () => api.goodsIssues.issue({
      deliveryRequestId: jobId, ...Object.fromEntries(['customerName', 'customerTaxId', 'customerAddress', 'contactName', 'projectRef', 'qtNumber', 'salespersonName', 'invoiceNumber', 'note'].map((k) => [k, d[k].trim() || null])),
      paymentTerms: d.paymentTerms, creditDays: d.paymentTerms === 'CREDIT' ? Number(d.creditDays) : null,
      lines: d.lines.map((l) => ({ itemId: l.itemId || null, itemCode: l.itemCode.trim() || null, description: l.description.trim(), boxes: num(l.boxes), qtyOrdered: Number(l.qtyOrdered),
        qtyIssued: Number(l.qtyIssued || 0), unitPrice: num(l.unitPrice), packPrice: num(l.packPrice), note: l.note.trim() || null })),
    }),
    onSuccess: ({ goodsIssue }) => { queryClient.invalidateQueries({ queryKey: ['goods-issues'] }); onIssued(goodsIssue); },
    onError: (e) => setError(e?.message || 'ออกใบจ่ายไม่สำเร็จ'),
  });
  const text = (key, label, props = {}) => (
    <Field label={label}><input className={FIELD} value={d[key]} maxLength={255} autoComplete="off" data-testid={`gi-${key}`} onChange={(e) => set({ [key]: e.target.value })} {...props} /></Field>
  );
  return (
    <div className="grid gap-4" data-testid="gi-fields">
      <div className="grid gap-3 mobile:grid-cols-1 tablet:grid-cols-2">
        {text('customerName', jobId != null ? 'ชื่อลูกค้า *' : 'ชื่อลูกค้า (ไม่บังคับ)')}
        {text('customerTaxId', 'เลขประจำตัวผู้เสียภาษี')}
        <div className="tablet:col-span-2"><Field label="ที่อยู่"><textarea className={cn(FIELD, 'py-2')} rows={2} maxLength={500} value={d.customerAddress} data-testid="gi-customerAddress" onChange={(e) => set({ customerAddress: e.target.value })} /></Field></div>
        {text('contactName', 'ผู้ติดต่อ')}
        {text('projectRef', 'งานหรือโครงการอ้างอิง')}
        {text('salespersonName', 'พนักงานขาย')}
        {text('invoiceNumber', 'เลขที่ใบส่งสินค้า Inv. No', { placeholder: 'ยังไม่ออกใบกำกับ เว้นว่างได้' })}
        {text('qtNumber', 'เลขที่ใบสั่งซื้อ Po. No. / QT. No.')}
      </div>
      <div className="grid gap-1.5">
        <span className="text-sm font-bold text-text-secondary">เงื่อนไขการชำระเงิน</span>
        <div className="flex flex-wrap items-center gap-2">
          {TERMS.map(([code, label]) => (
            <Button key={code} type="button" variant={d.paymentTerms === code ? 'primary' : 'secondary'} className={BTN} aria-pressed={d.paymentTerms === code} data-testid={`gi-terms-${code}`} onClick={() => set({ paymentTerms: code })}>{label}</Button>
          ))}
          {d.paymentTerms === 'CREDIT' ? <input className={cn(FIELD, 'w-28')} type="number" inputMode="numeric" min="1" max="365" aria-label="เครดิต (วัน)" placeholder="วัน" value={d.creditDays} data-testid="gi-creditDays" onChange={(e) => set({ creditDays: e.target.value })} /> : null}
        </div>
      </div>
      <div className="grid gap-2">
        <b className="text-base">สินค้า</b>
        <p className="m-0 text-sm text-text-muted">{jobId != null ? 'ราคาที่ขายจากงานเติมให้แล้ว แก้ได้ทุกช่อง · ' : ''}จ่ายจริงเว้น 0 แล้วเขียนมือบนใบพิมพ์ได้ · ราคาเว้นว่างทั้งหมดจะพิมพ์เป็น 0.00</p>
        {d.lines.map((l, i) => (
          <div key={i} className="grid gap-2 rounded-md border border-border bg-surface p-3" data-testid={`gi-line-${i}`}>
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] items-end gap-2 mobile:grid-cols-1">
              <Field label="รหัสสินค้า"><input className={FIELD} value={l.itemCode} maxLength={80} onChange={(e) => setLine(i, { itemCode: e.target.value })} /></Field>
              <Field label="รายละเอียด *"><input className={FIELD} value={l.description} maxLength={255} data-testid={`gi-desc-${i}`} onChange={(e) => setLine(i, { description: e.target.value })} /></Field>
              {d.lines.length > 1 ? <Button type="button" variant="text" className={BTN} aria-label={`ลบรายการที่ ${i + 1}`} onClick={() => setD((cur) => ({ ...cur, lines: cur.lines.filter((_, x) => x !== i) }))}><Icon name="close" size={16} /></Button> : <span />}
            </div>
            <div className="grid grid-cols-5 gap-2 mobile:grid-cols-2">
              {[['qtyOrdered', 'สั่ง *'], ['qtyIssued', 'จ่ายจริง'], ['boxes', 'กล่อง'], ['unitPrice', 'ราคา/หน่วย'], ['packPrice', 'ราคา/แพค']].map(([key, label]) => (
                <Field key={key} label={label}><input className={cn(FIELD, 'text-right')} type="number" inputMode="decimal" min="0" step="any" value={l[key]} data-testid={`gi-${key}-${i}`} onChange={(e) => setLine(i, { [key]: e.target.value })} /></Field>
              ))}
            </div>
            <Field label="หมายเหตุ"><input className={FIELD} value={l.note} maxLength={255} onChange={(e) => setLine(i, { note: e.target.value })} /></Field>
          </div>
        ))}
        <div><Button type="button" variant="secondary" className={BTN} data-testid="gi-add-line" onClick={() => set({ lines: [...d.lines, blankLine()] })}>+ เพิ่มสินค้า</Button></div>
      </div>
      <Field label="หมายเหตุท้ายใบ"><input className={FIELD} value={d.note} maxLength={500} data-testid="gi-note" onChange={(e) => set({ note: e.target.value })} /></Field>
      <div className="grid justify-items-end gap-0.5 text-sm" data-testid="gi-totals">
        <span>มูลค่ารวม {formatMoney(totals.net)}</span><span>ภาษีมูลค่าเพิ่ม 7% {formatMoney(totals.vat)}</span><b>สุทธิ {formatMoney(totals.total)}</b>
        <small className="text-text-muted">ตัวอย่างจากที่กรอก ยอดจริงคิดที่ระบบตอนออกใบ</small>
      </div>
      {error ? <p role="alert" className="m-0 text-sm text-danger" data-testid="gi-error">{error}</p> : null}
      {blocked ? <p role="status" className="m-0 text-sm text-text-secondary">{blocked}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="text" className={BTN} disabled={issue.isPending} onClick={onClose}>ยกเลิก</Button>
        <Button type="button" variant="primary" className={BTN} disabled={Boolean(blocked) || issue.isPending} data-testid="gi-issue" onClick={() => { setError(null); issue.mutate(); }}>{issue.isPending ? 'กำลังออกใบจ่าย…' : 'ออกใบจ่าย'}</Button>
      </div>
    </div>
  );
}

// The history table: fixed shares like the main desk, so every row lines up. `tablet:` and `mobile:` are max-width variants, so the
// columns are the default and the phone stacks them (the old `tablet:grid-cols-` put the columns on small screens only).
const GI_GRID = 'grid-cols-[minmax(0,14fr)_minmax(0,26fr)_minmax(0,16fr)_minmax(0,14fr)_minmax(0,12fr)_minmax(0,18fr)] mobile:grid-cols-1';
const GI_COLUMNS = ['เลขที่ใบจ่าย', 'ลูกค้า', 'เลขที่ใบกำกับ', 'ยอดรวม', 'สถานะ', 'การทำงานต่อ'];

const statusChip = (g) => (g.status === 'CANCELLED'
  ? <span className="inline-block rounded-full bg-danger-bg px-2.5 py-0.5 text-xs font-bold text-danger">ยกเลิก</span>
  : <span className="inline-block rounded-full bg-success-bg px-2.5 py-0.5 text-xs font-bold text-success">ออกแล้ว</span>);

/** One paper, read-only, with the PDF and the Excel; the manager may cancel it with a reason. */
export function GoodsIssueView({ id, canCancel = false, onClose }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState(null);
  const one = useQuery({ queryKey: queryKeys.goodsIssue(id), queryFn: () => api.goodsIssues.get(id), staleTime: 0 });
  const file = useMutation({ mutationFn: (format) => api.goodsIssues.file(id, format).then(({ blob }) => downloadBlob(blob, one.data.goodsIssue.docNumber, format)) });
  const cancel = useMutation({
    mutationFn: () => api.goodsIssues.cancel(id, reason),
    onSuccess: () => { setReason(null); queryClient.invalidateQueries({ queryKey: ['goods-issues'] }); },
  });
  const g = one.data?.goodsIssue;
  return (
    <Modal title={g ? `ใบจ่ายสินค้า ${g.docNumber}` : 'ใบจ่ายสินค้า'} size="lg" onClose={onClose} testId="gi-view">
      {one.isLoading ? <Skeleton height={160} /> : null}
      {one.error ? <StatePanel title="เปิดใบจ่ายไม่สำเร็จ" description={one.error.message} /> : null}
      {g ? (
        <div className="grid gap-3 text-sm" data-testid="gi-detail">
          <div className="flex flex-wrap items-center gap-2">{statusChip(g)}<span>วันที่ {formatThaiDate(g.issuedOn)} · ออกโดย {g.issuedByName ?? '-'}</span></div>
          {g.status === 'CANCELLED' ? <p className="m-0 rounded-md border border-danger bg-danger-bg px-3 py-2 text-danger" data-testid="gi-cancelled">ยกเลิกแล้ว: {g.cancelReason}</p> : null}
          <dl className="m-0 grid gap-x-4 gap-y-1 tablet:grid-cols-2">
            {[['ลูกค้า', g.customerName], ['เลขประจำตัวผู้เสียภาษี', g.customerTaxId], ['ที่อยู่', g.customerAddress], ['ผู้ติดต่อ', g.contactName], ['งาน', g.ticketCode ?? 'ไม่มีงาน'],
              ['เลขที่ใบส่งสินค้า', g.invoiceNumber], ['QT / PO', g.qtNumber], ['พนักงานขาย', g.salespersonName],
              ['เงื่อนไขชำระเงิน', g.paymentTerms === 'CASH' ? 'เงินสด' : g.paymentTerms === 'CREDIT' ? `เครดิต ${g.creditDays} วัน` : 'ไม่ระบุ']].map(([k, v]) => (
              <div key={k} className="min-w-0"><dt className="text-xs font-bold text-text-secondary">{k}</dt><dd className="m-0 [overflow-wrap:anywhere]">{v || '—'}</dd></div>
            ))}
          </dl>
          <ul className="m-0 grid list-none gap-1.5 p-0">
            {g.lines.map((l) => (
              <li key={l.lineNo} className="rounded-md border border-border-subtle px-3 py-2" data-testid={`gi-view-line-${l.lineNo}`}>
                <b className="block [overflow-wrap:anywhere]">{l.lineNo}. {[l.itemCode, l.description].filter(Boolean).join(' · ')}</b>
                <span className="text-text-secondary">สั่ง {Number(l.qtyOrdered)} · จ่าย {Number(l.qtyIssued)}{l.boxes != null ? ` · ${Number(l.boxes)} กล่อง` : ''} · {l.unitPrice == null ? 'ไม่ระบุราคา' : `${formatMoney(l.unitPrice)}/หน่วย`} · รวม {formatMoney(l.amount)}</span>
                {l.note ? <small className="block text-text-muted">{l.note}</small> : null}
              </li>
            ))}
          </ul>
          <div className="grid justify-items-end gap-0.5"><span>มูลค่ารวม {formatMoney(g.netAmount)}</span><span>ภาษีมูลค่าเพิ่ม {formatMoney(g.vatAmount)}</span><b>สุทธิ {formatMoney(g.totalAmount)}</b></div>
          {g.note ? <p className="m-0 text-text-secondary">หมายเหตุ: {g.note}</p> : null}
          {file.error || cancel.error ? <p role="alert" className="m-0 text-danger">{(file.error ?? cancel.error).message}</p> : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="secondary" className={BTN} disabled={file.isPending} data-testid="gi-pdf" onClick={() => file.mutate('pdf')}><Icon name="download" size={16} />ดาวน์โหลด PDF</Button>
            <Button type="button" variant="secondary" className={BTN} disabled={file.isPending} data-testid="gi-xlsx" onClick={() => file.mutate('xlsx')}><Icon name="download" size={16} />ดาวน์โหลด Excel</Button>
            {canCancel && g.status === 'ISSUED' && reason == null ? <Button type="button" variant="danger" className={BTN} data-testid="gi-cancel" onClick={() => setReason('')}>ยกเลิกใบจ่าย</Button> : null}
          </div>
          {reason != null ? (
            <div className="grid gap-2 rounded-md border border-danger bg-danger-bg p-3" data-testid="gi-cancel-box">
              <Field label="เหตุผลที่ยกเลิก" hint="อย่างน้อย 5 ตัวอักษร"><input className={FIELD} value={reason} maxLength={300} data-testid="gi-cancel-reason" onChange={(e) => setReason(e.target.value)} /></Field>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="text" className={BTN} onClick={() => setReason(null)}>ไม่ยกเลิก</Button>
                <Button type="button" variant="danger" className={BTN} disabled={reason.trim().length < 5 || cancel.isPending} data-testid="gi-cancel-confirm" onClick={() => cancel.mutate()}>ยืนยันยกเลิกใบจ่าย</Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}

export const HISTORY_SIZE = 50;

/** The history: every ใบจ่าย the reader may open, cancelled ones included, with or without a งาน. The dates cut on the issue date. */
export function GoodsIssueHistory({ q = '', from = '', to = '', page = 0, onPage, onOpen, canSetNumber = false }) {
  const params = { q, from, to, page, size: HISTORY_SIZE };
  const list = useQuery({ queryKey: queryKeys.goodsIssues(params), queryFn: () => api.goodsIssues.list(params), placeholderData: (p) => p });
  if (list.isLoading) return <Skeleton height={160} />;
  if (list.isError) return <StatePanel title="โหลดใบจ่ายสินค้าไม่สำเร็จ" description={list.error.message} />;
  const { items, total } = list.data;
  const pages = Math.max(1, Math.ceil(total / HISTORY_SIZE));
  return (
    <section className="min-w-0 rounded-md border border-border bg-surface" data-testid="gi-history" aria-label="ใบจ่ายสินค้า">
      {canSetNumber ? <NextNumber /> : null}
      {items.length ? (
        <>
        <div className={cn('grid items-center gap-x-3 border-0 border-b border-solid border-border-subtle px-4 py-2 text-xs font-bold text-text-secondary mobile:hidden', GI_GRID)} aria-hidden="true">
          {GI_COLUMNS.map((label) => <span key={label} className={label === 'การทำงานต่อ' ? 'text-right' : undefined}>{label}</span>)}
        </div>
        <ul className="m-0 list-none divide-y divide-border-subtle p-0">
          {items.map((g) => (
            <li key={g.id} className={cn('grid min-h-12 items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm', GI_GRID)} data-testid={`gi-row-${g.id}`} data-status={g.status}>
              <b className="font-mono">{g.docNumber}</b>
              <span className="min-w-0 [overflow-wrap:anywhere]">{g.customerName || '—'}<small className="block text-text-muted">{g.ticketCode ?? 'ไม่มีงาน'} · {formatThaiDate(g.issuedOn)}</small></span>
              <span className="font-mono">{g.invoiceNumber || <span className="text-text-muted">ยังไม่มีใบกำกับ</span>}</span>
              <span>{formatMoney(g.totalAmount)}</span>
              <span>{statusChip(g)}</span>
              <span className="flex justify-end"><Button type="button" variant="secondary" className={BTN} data-testid={`gi-open-${g.id}`} onClick={() => onOpen(g.id)}>ดูเอกสาร</Button></span>
            </li>
          ))}
        </ul>
        </>
      ) : <p className="m-0 px-4 py-4 text-sm text-text-muted" data-testid="gi-empty">{q || from || to ? 'ไม่พบใบจ่ายที่ตรงกับที่ค้นหา' : 'ยังไม่มีใบจ่ายสินค้า'}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2 border-0 border-t border-solid border-border-subtle px-4 py-2 text-xs text-text-muted">
        <span data-testid="gi-total">แสดง {items.length} จาก {total} รายการ</span>
        {pages > 1 ? (
          <span className="flex items-center gap-1.5">
            <Button type="button" variant="secondary" className={BTN} disabled={page <= 0} data-testid="gi-prev" onClick={() => onPage(page - 1)}>ก่อนหน้า</Button>
            <span>หน้า {page + 1} / {pages}</span>
            <Button type="button" variant="secondary" className={BTN} disabled={page + 1 >= pages} data-testid="gi-next-page" onClick={() => onPage(page + 1)}>ถัดไป</Button>
          </span>
        ) : null}
      </div>
    </section>
  );
}

/** The manager may move the month's next number up (for a paper already used by hand); never down. */
export function NextNumber({ prefix = 'GI' }) {
  const queryClient = useQueryClient();
  const issue = prefix === 'GI'; // ใบยืม (GB) and ใบรับคืน (GT) keep theirs with the loans
  const key = issue ? ['goods-issues', 'next'] : queryKeys.goodsLoanNext(prefix);
  const one = useQuery({ queryKey: key, queryFn: () => (issue ? api.goodsIssues.nextNumber() : api.goodsLoans.nextNumber(prefix)) });
  const [value, setValue] = useState(null);
  const save = useMutation({
    mutationFn: () => (issue ? api.goodsIssues.setNextNumber(Number(value)) : api.goodsLoans.setNextNumber(prefix, Number(value))),
    onSuccess: () => { setValue(null); queryClient.invalidateQueries({ queryKey: key }); },
  });
  if (!one.data) return null;
  const { yearMonth, next } = one.data;
  return (
    <div className="flex flex-wrap items-center gap-2 border-0 border-b border-solid border-border-subtle px-4 py-2 text-sm" data-testid="gi-next">
      <span>เลขใบถัดไป <b className="font-mono">{prefix}-{yearMonth}-{String(next).padStart(4, '0')}</b></span>
      {value == null ? <Button type="button" variant="text" className={BTN} data-testid="gi-next-edit" onClick={() => setValue(String(next))}>ตั้งเลขถัดไป</Button> : (
        <>
          <input className={cn(FIELD, 'w-28')} type="number" min={next} inputMode="numeric" aria-label="เลขถัดไป" value={value} data-testid="gi-next-input" onChange={(e) => setValue(e.target.value)} />
          <Button type="button" variant="primary" className={BTN} disabled={save.isPending || !(Number(value) >= next)} data-testid="gi-next-save" onClick={() => save.mutate()}>บันทึก</Button>
          <Button type="button" variant="text" className={BTN} onClick={() => setValue(null)}>ยกเลิก</Button>
        </>
      )}
      {save.error ? <span role="alert" className="text-danger">{save.error.message}</span> : null}
    </div>
  );
}
