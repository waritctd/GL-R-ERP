/* Tokens only. What the ใบยืม and ใบรับคืน screens share (spec 0032, boards DD8, DD9 and DD13): fields, the three-way choice, the search
 * window, the box that says what the system will do, the stock warning, the small dialog and the file buttons. */
import { useEffect, useRef, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../api/queryKeys.js';
import { api } from '../../api/index.js';
import { Button } from '../../components/common/Button.jsx';
import { DeskTag } from '../../components/common/desk.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { PhonePill } from '../../components/common/phone.jsx';
import { SearchField } from '../../components/common/SearchField.jsx';
import { SkeletonText } from '../../components/common/Skeleton.jsx';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.js';
import { cn } from '../../utils/cn.js';
import { downloadBlob } from '../../utils/download.js';
import { bangkokTodayIso, formatThaiDate } from '../../utils/format.js';

export const FIELD = 'min-h-10 w-full min-w-0 rounded-md border border-solid border-border-input bg-surface px-3 text-md font-normal text-text mobile:min-h-12 mobile:text-lg';
export const LABEL = 'grid min-w-0 content-start gap-1.5 text-sm font-bold text-text-secondary';
export const LABEL_SM = 'grid min-w-0 gap-1 text-sm font-bold text-text-secondary';
export const MAX_QTY = 99999.99;
export const BACK = { back: '/fulfilment?leg=out', backLabel: 'ส่งของออก' };

export const qtyText = (value) => `${value < 0 ? '−' : ''}${Math.abs(Number(value)).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
export const signed = (value) => (value > 0 ? `+${qtyText(value)}` : qtyText(value));
/** Typed numbers add up in hundredths, so 0.1 + 0.2 stays 0.3. */
export const sumQty = (values) => values.reduce((n, v) => n + Math.round(Number(v || 0) * 100), 0) / 100;
export const joined = (...parts) => parts.filter(Boolean).join(' · ');
export const dayOf = (instant) => formatThaiDate(bangkokTodayIso(new Date(instant)));
export const shortDay = (iso) => formatThaiDate(iso).replace(/ \d{4}$/, '');
export const holderOf = (loan) => loan.holderName || (loan.holderKind === 'INTERNAL' ? 'ใช้ภายใน' : '—');
export const itemName = (line) => line.itemCode || line.description;
const decimals = (text) => (String(text).split('.')[1] ?? '').replace(/0+$/, '').length;
/** Why a typed quantity cannot be saved, or null. The same limits as WarehousePapers#checkNumber. */
export function qtyProblem(label, value, max = MAX_QTY, places = 2) {
  if (value === '' || value == null) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return `${label}ต้องเป็นตัวเลขไม่ติดลบ`;
  if (n > max) return `${label}ต้องไม่เกิน ${max}`;
  return decimals(value) > places ? `${label}ใส่ทศนิยมได้ไม่เกิน ${places} ตำแหน่ง` : null;
}

/** One key a form, made when it opens: pressing twice or sending again after a lost line makes one paper. */
export function useClientKey() {
  return useState(() => crypto.randomUUID())[0];
}

/** Every write moves loans, returns and stock together. */
export function useRefreshPapers() {
  const queryClient = useQueryClient();
  return () => Promise.all([['goods-loans'], ['goods-returns'], ['stock']].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}

export function Field({ label, hint, children, className }) {
  return <label className={cn(LABEL, className)}><span>{label}{hint ? <span className="font-normal text-text-muted"> {hint}</span> : null}</span>{children}</label>;
}

export function TextField({ label, hint, value, onChange, className, ...props }) {
  return <Field label={label} hint={hint} className={className}><input className={FIELD} autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} {...props} /></Field>;
}

export function NumberInput({ className, onChange, ...props }) {
  return <input type="number" inputMode="decimal" min="0" step="any" className={cn(FIELD, 'px-2 text-right font-bold tabular-nums placeholder:font-normal', className)} onChange={(e) => onChange(e.target.value)} {...props} />;
}

/** ของไปอยู่กับ, รับคืนจาก, ทำไมไม่ได้คืน: one of three. */
export function Choice({ label, items, value, onChange }) {
  return (
    <div className={LABEL} role="group" aria-label={label}>
      <span>{label}</span>
      <div className="grid grid-cols-3 gap-2">
        {items.map(([id, text]) => (
          <button key={id} type="button" aria-pressed={id === value} onClick={() => onChange(id)}
            className={cn('min-h-10 cursor-pointer rounded-md border-[1.5px] border-solid px-2 font-[inherit] text-md font-bold mobile:min-h-12',
              id === value ? 'border-primary bg-primary-bg text-primary' : 'border-border-input bg-surface text-text-secondary')}>{text}</button>
        ))}
      </div>
    </div>
  );
}

/** A thing picked from a search window: its name, a line under it and เปลี่ยน. Empty, the whole box opens the window. */
export function Picked({ label, hint, title, sub, empty, onPick, onClear, testId }) {
  return (
    <div className={LABEL}>
      <span>{label}{hint ? <span className="font-normal text-text-muted"> {hint}</span> : null}</span>
      {title ? (
        <div className="flex min-h-12 items-center justify-between gap-3 rounded-md border border-solid border-border-input bg-surface py-1.5 pl-3.5 pr-1.5">
          <span className="grid min-w-0 text-md text-text [overflow-wrap:anywhere]"><b>{title}</b>{sub ? <small className="text-sm font-normal text-text-muted">{sub}</small> : null}</span>
          <span className="flex flex-none items-center gap-1">
            {onClear ? <Button type="button" variant="text" className="min-h-9 px-2 mobile:min-h-11" onClick={onClear}>เอาออก</Button> : null}
            <Button type="button" variant="secondary" size="sm" className="mobile:min-h-11" data-testid={testId} onClick={onPick}>เปลี่ยน</Button>
          </span>
        </div>
      ) : (
        <button type="button" className={cn(FIELD, 'flex cursor-pointer items-center justify-between gap-2 text-left font-[inherit]')} data-testid={testId} onClick={onPick}>
          <span className="font-normal text-text-muted">{empty}</span><Icon name="search" size={16} className="flex-none text-icon-muted" />
        </button>
      )}
    </div>
  );
}

/** The search window (DD13 5), the same for สินค้า, งาน, ผู้ยืม and ใบยืม. `load(term)` gives the rows, `row(item)` how one reads. */
export function PickDialog({ title, subtitle, placeholder, what, scope = null, load, row, onPick, onClose, onTyped }) {
  const [text, setText] = useState('');
  const term = useDebouncedValue(text.trim(), 300);
  const input = useRef(null);
  const list = useQuery({ queryKey: queryKeys.goodsLoanPick(what, { term, scope }), queryFn: () => load(term), placeholderData: keepPreviousData, staleTime: 0 });
  const rows = list.data ?? [];
  return (
    <Modal title={title} subtitle={subtitle} onClose={onClose} testId="pick-dialog" initialFocusRef={input} closeLabel="ปิด"
      footer={<>{onTyped ? <Button type="button" variant="secondary" data-testid="pick-typed" onClick={() => onTyped(text.trim())}>ไม่มีในสต็อก พิมพ์ชื่อสินค้าเอง</Button> : null}<Button type="button" variant="secondary" onClick={onClose}>ปิด</Button></>}>
      <div className="grid gap-4">
        <SearchField value={text} onChange={setText} onClear={() => setText('')} placeholder={placeholder} ariaLabel={placeholder} className="max-w-none" inputProps={{ ref: input, maxLength: 100, 'data-testid': 'pick-search' }} />
        {list.isError ? <p role="alert" className="m-0 text-sm text-danger">{list.error.message}</p> : null}
        {list.isLoading ? <SkeletonText lines={4} /> : null}
        {list.data && !rows.length ? <p className="m-0 text-sm text-text-muted">ไม่พบรายการที่ตรงกับคำค้น</p> : null}
        {rows.length ? (
          <ul className={cn('m-0 list-none divide-y divide-border-subtle rounded-md border border-solid border-border p-0', list.isPlaceholderData && 'opacity-60')}>
            {rows.map((item) => {
              const { key, title: name, sub, right } = row(item);
              return (
                <li key={key}>
                  <button type="button" data-testid={`pick-${key}`} onClick={() => onPick(item)}
                    className="flex min-h-13 w-full cursor-pointer items-center justify-between gap-3 border-0 bg-transparent px-3.5 py-2 text-left font-[inherit] text-md text-text hover:bg-surface-subtle">
                    <span className="grid min-w-0 [overflow-wrap:anywhere]"><b>{name}</b>{sub ? <small className="text-sm text-text-muted">{sub}</small> : null}</span>
                    {right ? <b className="flex-none tabular-nums">{right}</b> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </Modal>
  );
}

/** เพิ่มสินค้า: the models with what stands at the paper's place. */
export function ModelPicker({ place, onPick, onTyped, onClose }) {
  return (
    <PickDialog title="เพิ่มสินค้า" subtitle={`จำนวนที่เห็นคือของใน${place.name}`} placeholder="ค้นหารหัส ชื่อสินค้า หรือยี่ห้อ" what="models" scope={place.id}
      load={(q) => api.goodsLoans.models({ q, placeId: place.id }).then((r) => r.models)}
      row={(m) => ({ key: m.id, title: m.code || m.name, sub: joined(m.code ? m.name : null, m.sizeLabel), right: `${qtyText(m.qtyAtPlace)} แผ่น` })}
      onPick={onPick} onTyped={onTyped} onClose={onClose} />
  );
}

/** งาน: customer, code, quotation and project. `use`: a returned item may belong to a lost งาน, a loan may not. */
export function JobPicker({ use, onPick, onClose }) {
  return (
    <PickDialog title="เลือกงาน" placeholder="ค้นหาลูกค้า เลขที่งาน QT หรือโครงการ" what="jobs" scope={use}
      load={(q) => api.goodsLoans.jobs({ q, use }).then((r) => r.jobs)}
      row={(j) => ({ key: j.ticketId, title: j.customerName || j.projectName || j.ticketCode, sub: joined(j.ticketCode, use === 'return' && j.invoiceNumber ? `ใบกำกับ ${j.invoiceNumber}` : j.qtNumber, j.projectName) })}
      onPick={onPick} onClose={onClose} />
  );
}

const DETAILS = [['customerCode', 'รหัสลูกค้า', 255], ['contactName', 'ผู้ติดต่อ', 255], ['address', 'ที่อยู่', 500, 'col-span-full'], ['qtNumber', 'เลขที่ QT', 255], ['reference', 'อ้างอิง', 255]];
/** What the paper prints about the customer: what was typed, else what `from` (the งาน) gives. An emptied field stays empty. */
export const customerDetails = (typed, from) => Object.fromEntries(DETAILS.map(([key]) => [key, typed[key] ?? from?.[key] ?? '']));

/** รายละเอียดลูกค้าในใบ (DD13 7): optional, closed until tapped, filled in from the งาน. `fields`: the ones this paper prints. */
export function CustomerDetails({ values, fields, fromJob, onChange }) {
  const [open, setOpen] = useState(false);
  const shown = DETAILS.filter(([key]) => fields.includes(key));
  const filled = joined(...shown.map(([key]) => values[key].trim()));
  return (
    <section className="grid gap-3 rounded-md border border-solid border-border px-4 py-3.5" aria-label="รายละเอียดลูกค้าในใบ" data-testid="customer-details">
      <div className="flex items-center justify-between gap-3">
        <span className="grid min-w-0 text-md [overflow-wrap:anywhere]"><b>รายละเอียดลูกค้าในใบ</b><small className="text-sm text-text-muted">{open || !filled ? 'ไม่บังคับ เว้นว่างได้ทุกช่อง' : `${fromJob ? 'จากงาน: ' : ''}${filled}`}</small></span>
        <Button type="button" variant="secondary" size="sm" className="flex-none mobile:min-h-11" aria-expanded={open} data-testid="customer-details-toggle" onClick={() => setOpen(!open)}>{open ? 'ซ่อน' : filled ? 'แก้' : 'เพิ่ม'}</Button>
      </div>
      {open ? (
        <div className="grid grid-cols-2 gap-x-4 gap-y-3 mobile:grid-cols-1">
          {shown.map(([key, label, maxLength, className]) => <TextField key={key} label={label} className={className} maxLength={maxLength} value={values[key]} data-testid={`details-${key}`} onChange={(v) => onChange({ [key]: v })} />)}
        </div>
      ) : null}
    </section>
  );
}

export function PlaceSelect({ label, value, places, onChange }) {
  return (
    <Field label={label}>
      <select className={FIELD} value={value ?? ''} data-testid="paper-place" onChange={(e) => onChange(Number(e.target.value))}>
        {value == null ? <option value="">เลือกโกดัง</option> : null}
        {places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
    </Field>
  );
}

/** ระบบจะทำต่อเอง: what pressing the button does, said before it is pressed. */
export function SystemBox({ items }) {
  return (
    <div className="grid gap-1.5 rounded-md border border-solid border-border-subtle bg-surface-muted px-3.5 py-3 text-md mobile:text-lg" data-testid="system-box">
      <b className="text-sm text-text-secondary">ระบบจะทำต่อเอง</b>
      <ul className="m-0 grid list-none gap-1.5 p-0">
        {items.filter(Boolean).map((item, i) => (
          <li key={i} className="flex gap-2.5"><Icon name="check" size={16} className="mt-0.5 flex-none text-success" /><span className="min-w-0 [overflow-wrap:anywhere]">{item}</span></li>
        ))}
      </ul>
    </div>
  );
}

/** Short stock: said, never refused. */
export function StockAlert({ children, testId = 'stock-alert' }) {
  return (
    <div role="status" data-testid={testId} className="flex gap-2.5 rounded-md border border-solid border-warning-border bg-warning-bg px-3.5 py-3 text-md font-bold text-warning-dark">
      <Icon name="triangleAlert" size={18} className="mt-0.5 flex-none" /><div className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]">{children}</div>
    </div>
  );
}

/** After a save: which models stand below zero now, from the server's answer. */
export function SavedWarnings({ warnings, done }) {
  if (!warnings?.length) return null;
  return (
    <StockAlert testId="saved-warnings">
      {warnings.map((w, i) => <span key={w.stockModelId}>{i === 0 ? `${done} · ` : ''}{w.itemCode || w.name} ที่{w.placeName} ติดลบ {qtyText(Math.abs(w.onHand))} แผ่น</span>)}
      <span>ตรวจนับของจริง แล้วปรับสต็อกให้ตรง</span>
    </StockAlert>
  );
}

/** The reason a form could not be sent, brought into view: the button sits below a long form on a phone. */
export function FormError({ children }) {
  const ref = useRef(null);
  useEffect(() => { if (children) ref.current?.scrollIntoView?.({ block: 'nearest' }); }, [children]);
  return children ? <p ref={ref} role="alert" className="m-0 rounded-md border border-solid border-danger-border bg-danger-bg px-3.5 py-2.5 text-md text-danger-dark" data-testid="paper-error">{children}</p> : null;
}

/** ต่อเวลา, ปิดยอด, เปิดยอดกลับ and ยกเลิก: a few fields, what the system will do, and one button. */
export function PaperDialog({ title, sub, children, items, confirm, dismiss = 'ยกเลิก', ready, action, danger = false, onClose }) {
  const close = action.isPending ? undefined : onClose;
  return (
    <Modal title={title} subtitle={sub} onClose={close} closeLabel={dismiss} testId="paper-dialog" footer={(
      <>
        <Button type="button" variant="secondary" disabled={action.isPending} onClick={close}>{dismiss}</Button>
        <Button type="button" variant={danger ? 'danger' : 'primary'} className="mobile:min-h-12" disabled={!ready || action.isPending} data-testid="paper-confirm" onClick={() => action.mutate()}>{action.isPending ? 'กำลังบันทึก…' : confirm}</Button>
      </>
    )}>
      <div className="grid gap-4">
        {children}
        <SystemBox items={items} />
        <FormError>{action.error?.message}</FormError>
      </div>
    </Modal>
  );
}

export const MIN_REASON = 5;
export function ReasonField({ label, value, onChange }) {
  return <TextField label={label} hint={`อย่างน้อย ${MIN_REASON} ตัวอักษร`} value={value} maxLength={300} data-testid="paper-reason" onChange={onChange} />;
}

export function FileButton({ format, load, name, className }) {
  const file = useMutation({ mutationFn: () => load(format).then(({ blob }) => downloadBlob(blob, name, format)) });
  return (
    <Button type="button" variant="secondary" className={className} disabled={file.isPending} title={file.error?.message} data-testid={`paper-${format}`} onClick={() => file.mutate()}>
      <Icon name="download" size={16} />{file.isPending ? 'กำลังสร้าง…' : file.isError ? 'ลองอีกครั้ง' : format === 'pdf' ? 'PDF' : 'Excel'}
    </Button>
  );
}

export function StateTag({ tone, phone, children }) {
  return phone ? <PhonePill tone={tone === 'now' ? 'info' : tone}>{children}</PhonePill> : <DeskTag tone={tone}>{children}</DeskTag>;
}

/** The big numbers under a paper's title. `items` = [[label, value, bad?]]. */
export function Stats({ items }) {
  return (
    <dl className={cn('m-0 grid divide-x divide-border-subtle rounded-md border border-solid border-border bg-surface', items.length === 4 ? 'grid-cols-4' : 'grid-cols-3')} data-testid="paper-stats">
      {items.map(([label, value, bad]) => (
        <div key={label} className="grid min-w-0 content-start gap-0.5 px-5 py-3 mobile:px-3.5">
          <dt className="text-sm text-text-muted">{label}</dt>
          <dd className={cn('m-0 text-xl font-bold tabular-nums [overflow-wrap:anywhere]', bad && 'text-danger-dark')}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** ประวัติ, newest first. `rows` = [{ key, title, date, sub }]. */
export function PaperHistory({ rows, phone }) {
  return (
    <ol className="m-0 list-none divide-y divide-border-subtle p-0" data-testid="paper-history">
      {rows.map((r) => (
        <li key={r.key} className="grid gap-0.5 px-5 py-3 mobile:px-4">
          <span className="flex items-baseline justify-between gap-3"><b className="min-w-0 [overflow-wrap:anywhere] mobile:text-lg">{r.title}</b>{phone ? null : <small className="flex-none text-xs text-text-muted">{r.date}</small>}</span>
          <small className="text-sm text-text-muted [overflow-wrap:anywhere]">{phone ? <>{r.date} · </> : null}{r.sub}</small>
        </li>
      ))}
    </ol>
  );
}
