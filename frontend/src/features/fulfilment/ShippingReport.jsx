/* Tokens only. Board RV5 "รายงานขนส่ง": rounds of every state in the export's twelve columns (the invoice total included, no other money), filtered by status and date. One read, the server's
 * (GET /api/delivery-requests/report), sorted by document number (spec 0023 p12); the invoice number opens the round page
 * (S4, /shipping/rounds/:rid). ดาวน์โหลด Excel exports the filtered rows in the delivery team's twelve columns. */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { DeskTag, deskTable } from '../../components/common/desk.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { PhoneKv, PhonePill, PhoneStack } from '../../components/common/phone.jsx';
import { Skeleton } from '../../components/common/Skeleton.jsx';
import { StatePanel } from '../../components/common/StatePanel.jsx';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { downloadBlob } from '../../utils/download.js';
import { bangkokTodayIso, formatMoney, formatThaiDate } from '../../utils/format.js';
import { shipStatusGroup, shipStatusLabel, useShipStatuses } from '../tickets/delivery/shipStatusCatalog.js';

const SIZE = 50;
// The label comes from the status list (her own statuses too); the tone from what the status counts as and the built-in problems.
const TONE = { BY_ROUND: 'now', PICKUP_WAREHOUSE: 'now', PICKUP_SHOWROOM: 'now', DAMAGED: 'bad', DOC_CORRECTED: 'warn', CANCELLED: 'bad' };
const PILL = { ok: 'ok', neutral: 'neutral', now: 'info', warn: 'warn', bad: 'bad' };
const statusOf = (row) => {
  const code = row.cancelled ? 'CANCELLED' : row.shipStatus ?? null;
  return { label: shipStatusLabel(code), tone: code ? TONE[code] ?? (shipStatusGroup(code) === 'DELIVERED' ? 'ok' : 'neutral') : 'neutral' };
};
const FIELD = 'min-h-9 min-w-0 mobile:min-h-12';

function Filters({ value, onChange, exporting, onExport }) {
  const statuses = useShipStatuses();
  const set = (patch) => onChange({ ...value, ...patch, page: 0 });
  return (
    <div className="flex flex-wrap items-center gap-2 px-4 py-3 mobile:grid mobile:grid-cols-2 mobile:px-0 mobile:pt-0" data-testid="report-filters">
      <select aria-label="สถานะ" className={cn(FIELD, 'w-52 mobile:col-span-2 mobile:w-full')} value={value.status} onChange={(e) => set({ status: e.target.value })}>
        <option value="">สถานะ: ทั้งหมด</option>
        <option value="UNSET">สถานะ: {shipStatusLabel(null)}</option>
        {statuses.map((s) => <option key={s.code} value={s.code}>สถานะ: {s.label}</option>)}
      </select>
      <div className="flex items-center gap-1.5 mobile:col-span-2 mobile:grid mobile:grid-cols-2">
        <ThaiDateInput aria-label="วันที่ขอ ตั้งแต่" className={FIELD} wrapperClassName="w-40 mobile:w-full" value={value.from} max={value.to || undefined} onChange={(e) => set({ from: e.target.value })} />
        <span aria-hidden="true" className="text-text-muted mobile:hidden">–</span>
        <ThaiDateInput aria-label="วันที่ขอ ถึง" className={FIELD} wrapperClassName="w-40 mobile:w-full" value={value.to} min={value.from || undefined} onChange={(e) => set({ to: e.target.value })} />
      </div>
      <input type="search" aria-label="ค้นหา" placeholder="ค้นหาเลขใบกำกับ / ลูกค้า" className={cn(FIELD, 'min-w-48 flex-1 mobile:col-span-2')} value={value.q} onChange={(e) => set({ q: e.target.value })} />
      <Button type="button" variant="secondary" className={cn(FIELD, 'gap-1.5 mobile:col-span-2')} disabled={exporting} data-testid="report-export" onClick={onExport}>
        <Icon name="download" size={16} />{exporting ? 'กำลังเตรียมไฟล์…' : 'ดาวน์โหลด Excel'}
      </Button>
    </div>
  );
}

const InvoiceLink = ({ row, className }) => (
  <Link to={`/shipping/rounds/${row.deliveryRequestId}`} className={className}>{row.invoiceNumber || row.displayCode}</Link>
);

function Corrections({ n, Tag }) {
  return n > 0 ? <Tag tone="warn">แก้ไข {n} ครั้ง</Tag> : null;
}

// The sheet's twelve columns, with the header texts of ShippingReportExporter.HEADERS (spec 0023 p12): the screen reads the
// same `sheet` fields the Excel file is written from. Dates show in Buddhist era; the amount is right-aligned at 2 dp.
const day = (iso) => (iso ? formatThaiDate(iso) : '—');
const COLUMNS = [
  ['วันที่ออกเอกสาร', (s) => day(s.invoiceDate), 'whitespace-nowrap'],
  ['รหัสลูกค้า', (s) => s.customerCode, 'whitespace-nowrap'],
  ['ชื่อบริษัทฯ', (s) => s.customerName, '[overflow-wrap:anywhere]'],
  ['เลขที่ผู้เสียภาษี', (s) => s.taxId, 'whitespace-nowrap'],
  ['สาขา', (s) => s.branch, ''],
  ['ใบจอง', (s) => s.jobCode, 'whitespace-nowrap'],
  ['ผู้ขาย', (s) => s.ownerName, ''],
  ['วดป.ส่ง', (s) => day(s.shipDate), 'whitespace-nowrap'],
  ['ใบก/ก GL&R', null, 'whitespace-nowrap font-mono'],
  ['หน่วยงาน', (s) => s.projectName, '[overflow-wrap:anywhere]'],
  ['จำนวนเงินรวม vat', (s) => (s.amount == null ? '—' : formatMoney(s.amount)), deskTable.num],
  ['สถานที่ส่งและผู้ติดต่อ', (s) => s.placeAndContact, 'whitespace-pre-line [overflow-wrap:anywhere]'],
];
const cellOf = (get, s) => (get ? get(s) || '—' : null);

function DesktopTable({ items }) {
  return (
    <div className="overflow-x-auto" data-testid="report-scroll">
      <table className={cn(deskTable.table, 'w-max min-w-full')} data-testid="report-table">
        <thead>
          <tr>{[...COLUMNS.map(([h]) => h), 'สถานะ'].map((h) => <th key={h} className={cn(deskTable.th, h === 'จำนวนเงินรวม vat' && 'text-right')}>{h}</th>)}</tr>
        </thead>
        <tbody>
          {items.map((r) => {
            const s = statusOf(r);
            return (
              <tr key={r.deliveryRequestId} data-testid={`report-row-${r.deliveryRequestId}`}>
                {COLUMNS.map(([h, get, cls]) => (
                  <td key={h} className={cn(deskTable.td, cls)}>
                    {get ? cellOf(get, r.sheet ?? {}) : <InvoiceLink row={r} className="text-text no-underline hover:underline" />}
                  </td>
                ))}
                <td className={deskTable.td}>
                  <span className="flex flex-wrap items-center gap-1.5"><DeskTag tone={s.tone}>{s.label}</DeskTag><Corrections n={r.correctionCount} Tag={DeskTag} /></span>
                  {r.shipRemark ? <small className="block text-xs text-text-muted [overflow-wrap:anywhere]">{r.shipRemark}</small> : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function PhoneList({ items }) {
  return (
    <ul className="m-0 grid list-none gap-2 p-0" data-testid="report-list">
      {items.map((r) => {
        const s = statusOf(r);
        const note = [r.shipRemark, r.correctionCount > 0 ? `แก้ไข ${r.correctionCount} ครั้ง` : null].filter(Boolean).join(' · ');
        return (
          <li key={r.deliveryRequestId} className="grid gap-1.5 rounded-md border border-solid border-border bg-surface px-3.5 py-2.5" data-testid={`report-row-${r.deliveryRequestId}`}>
            <span className="flex items-center justify-between gap-2">
              <InvoiceLink row={r} className="flex min-h-11 items-center text-lg font-bold text-link [overflow-wrap:anywhere]" />
              <PhonePill tone={PILL[s.tone]}>{s.label}</PhonePill>
            </span>
            {note ? <small className="text-sm text-text-muted">{note}</small> : null}
            {COLUMNS.filter(([, get]) => get).map(([h, get]) => <PhoneKv key={h} label={h}><span className="whitespace-pre-line font-normal [overflow-wrap:anywhere]">{cellOf(get, r.sheet ?? {})}</span></PhoneKv>)}
          </li>
        );
      })}
    </ul>
  );
}

/** The report tab of การขนส่ง. Filters live in this component, not the address: it is a read-only list. */
export function ShippingReport() {
  useShipStatuses();
  const phone = useIsMobile();
  const [filters, setFilters] = useState({ status: '', from: '', to: '', q: '', page: 0 });
  const params = { status: filters.status, from: filters.from, to: filters.to, q: filters.q.trim(), page: filters.page, size: SIZE };
  const query = useQuery({ queryKey: queryKeys.shippingReport(params), queryFn: () => api.deliveryRequests.report(params), placeholderData: (prev) => prev });
  const data = query.data;
  const first = data ? data.page * data.size : 0;
  // The same filters, every row (the server caps it at 5,000), as the delivery team's xlsx.
  const exportFile = useMutation({
    mutationFn: () => api.deliveryRequests.exportReport({ status: params.status, from: params.from, to: params.to, q: params.q }),
    onSuccess: ({ blob }) => downloadBlob(blob, `รายงานขนส่ง-${bangkokTodayIso()}`, 'xlsx'),
  });

  let body;
  if (query.isError && !data) {
    body = <StatePanel title="โหลดรายงานขนส่งไม่สำเร็จ" description={query.error.message} action={<Button type="button" variant="secondary" onClick={() => query.refetch()}>ลองอีกครั้ง</Button>} />;
  } else if (!data) {
    body = <Skeleton height={192} />;
  } else if (!data.items.length) {
    body = <p className="m-0 px-4 py-6 text-center text-sm text-text-muted" data-testid="report-empty">ไม่พบรายการตามที่กรอง</p>;
  } else {
    body = phone ? <PhoneList items={data.items} /> : <DesktopTable items={data.items} />;
  }
  const foot = data?.items.length ? (
    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-1.5 text-xs text-text-muted mobile:px-0">
      <span>แสดง {first + 1}–{first + data.items.length} จาก {data.total} รายการ · เรียงตามเลขที่เอกสาร ไม่มีเลขไว้ท้ายสุด</span>
      {data.total > data.size ? (
        <span className="flex gap-2">
          <Button type="button" variant="secondary" className="min-h-8 mobile:min-h-11" disabled={data.page === 0} onClick={() => setFilters({ ...filters, page: data.page - 1 })}>ก่อนหน้า</Button>
          <Button type="button" variant="secondary" className="min-h-8 mobile:min-h-11" disabled={first + data.items.length >= data.total} onClick={() => setFilters({ ...filters, page: data.page + 1 })}>ถัดไป</Button>
        </span>
      ) : <span className="mobile:hidden">เลขใบกำกับเปิดหน้าคำขอส่งของ</span>}
    </div>
  ) : null;

  const content = (
    <>
      <Filters value={filters} onChange={setFilters} exporting={exportFile.isPending} onExport={() => { exportFile.reset(); exportFile.mutate(); }} />
      {exportFile.data?.truncated ? (
        <p role="status" className="m-0 px-4 pb-2 text-sm text-danger" data-testid="report-export-truncated">
          ไฟล์ที่ดาวน์โหลดมีเพียง {exportFile.data.rows.toLocaleString('en-US')} แถวแรก แต่รายการที่กรองมีมากกว่านั้น กรุณาแคบช่วงวันที่หรือสถานะแล้วดาวน์โหลดใหม่
        </p>
      ) : null}
      {exportFile.error ? <p role="alert" className="m-0 px-4 pb-2 text-sm text-danger" data-testid="report-export-error">{exportFile.error.message}</p> : null}
      {query.isError && data ? <p role="alert" className="m-0 px-4 pb-2 text-sm text-danger">โหลดรายงานไม่สำเร็จ แสดงข้อมูลก่อนหน้า</p> : null}
      {body}
      {foot}
    </>
  );
  return phone
    ? <PhoneStack><div data-testid="shipping-report">{content}</div></PhoneStack>
    : <section className="min-w-0 rounded-md border border-border bg-surface" data-testid="shipping-report" aria-label="รายงานขนส่ง">{content}</section>;
}
