import { Fragment, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/common/Button.jsx';
import { DeskPanel, DeskTag, deskTable } from '../../components/common/desk.jsx';
import { EmptyState } from '../../components/common/EmptyState.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { commissionStatusLabel as statusInfo, formatMoney, formatThaiDate } from '../../utils/format.js';
import { ReceiptChain } from './ReceiptChain.jsx';
import {
  MANUAL_KIND_LABELS,
  baseContribution,
  countsTowardBase,
  formatWeight,
  isManualKind,
  isUnlinkedReceipt,
  jobOf,
  jobSubline,
  kindLabel,
  recordWeight,
} from './commissionRecord.js';

const dateOf = (record) => formatThaiDate(record.invoiceDetails?.invoiceDate ?? record.createdAt);

function ExpandButton({ expanded, onToggle }) {
  return (
    <Button
      type="button"
      variant="icon"
      aria-expanded={expanded}
      title="ดูรายละเอียดการคำนวณ"
      aria-label="ดูรายละเอียดการคำนวณ"
      onClick={onToggle}
    >
      <Icon name={expanded ? 'chevronUp' : 'chevronDown'} size={14} />
    </Button>
  );
}

// The identity cell: invoice number for a receipt, the kind (and reason) for a manual entry.
function Identity({ record }) {
  if (isManualKind(record.kind)) {
    return (
      <span className="grid min-w-0 gap-0.5">
        <strong className="text-md text-text [overflow-wrap:anywhere]">{MANUAL_KIND_LABELS[record.kind] || record.kind}</strong>
        <span className="text-sm text-text-muted [overflow-wrap:anywhere]">{`${formatMoney(record.manualAmount)}${record.manualReason ? ` — ${record.manualReason}` : ''}`}</span>
      </span>
    );
  }
  return (
    <span className="grid min-w-0 gap-0.5">
      <strong className="text-md text-text [overflow-wrap:anywhere]">{record.invoiceDetails?.invoiceNumber}</strong>
      <span className="text-sm text-text-muted">{kindLabel(record.kind)}</span>
    </span>
  );
}

/** The งาน a line came from: customer (opens the งาน), then its code and project. A receipt line with no งาน yet
 * says so; a manual entry has none and shows nothing. */
export function JobCell({ record, small = 'block text-sm text-text-muted' }) {
  const job = jobOf(record);
  if (job) {
    return (
      <span className="grid min-w-0">
        <Link to={`/tickets/${job.ticketId}`} className="font-bold text-link underline underline-offset-2 [overflow-wrap:anywhere]">{job.customerName || job.code}</Link>
        <span className={cn(small, '[overflow-wrap:anywhere]')}>{jobSubline(job)}</span>
      </span>
    );
  }
  if (isUnlinkedReceipt(record)) return <span><StatusBadge tone="warning">ยังไม่ผูกงาน</StatusBadge></span>;
  return <span className="text-text-muted">—</span>;
}

function WeightChip({ record }) {
  const weight = recordWeight(record);
  if (!countsTowardBase(record) || weight === 1) return null;
  return <StatusBadge tone="info">{formatWeight(weight)}</StatusBadge>;
}

/** The rep's receipts for the month, one row each: date · number · status · ex-VAT amount · weight chip (only
 * when it is not ×1) · what it puts into the base. Desktop is a table; on a phone each receipt becomes a card
 * (identity · status · the two facts · expand) rather than a squeezed grid. */
export function ReceiptLedger({ records, loading }) {
  const isMobile = useIsMobile();
  const [expandedId, setExpandedId] = useState(null);
  const toggle = (id) => setExpandedId((current) => (current === id ? null : id));

  return (
    <section aria-labelledby="receipt-ledger-heading" className="grid min-w-0 gap-3">
      <div className="grid gap-1">
        <h2 id="receipt-ledger-heading" className="m-0 text-lg font-extrabold text-text">ที่มาของแต่ละรายการ</h2>
        <p data-testid="no-per-sale-note" className="m-0 max-w-[72ch] text-sm text-text-muted">
          ค่าคอมคิดแบบขั้นบันไดจากยอดรวมทั้งเดือน จึงไม่แสดงเป็นบาทรายใบ — แต่ละใบแสดงเฉพาะยอดที่เข้าฐาน
        </p>
        <p data-testid="receipt-rounding-note" className="m-0 max-w-[72ch] text-sm text-text-muted">
          ตัวเลขรายใบถูกปัดเศษ ผลรวมของ “ที่เข้าฐาน” จึงอาจต่างจากฐานคิดค่าคอมอยู่ไม่กี่สตางค์
        </p>
      </div>

      {loading && records.length === 0 ? (
        <p className="m-0 text-sm text-text-muted" aria-busy="true">กำลังโหลดรายการ…</p>
      ) : records.length === 0 ? (
        <EmptyState
          icon="badge"
          title={EMPTY_TITLE}
          description={EMPTY_DESCRIPTION}
        />
      ) : isMobile ? (
        <ul className="m-0 grid list-none gap-3 p-0">
          {records.map((record) => {
            const status = statusInfo(record.status);
            const manual = isManualKind(record.kind);
            const counts = countsTowardBase(record);
            return (
              <li key={record.id} data-testid={`receipt-row-${record.id}`} className="grid min-w-0 gap-3 rounded-md border border-border bg-surface p-3">
                <div className="flex min-w-0 items-start justify-between gap-3">
                  {manual ? <Identity record={record} /> : <JobCell record={record} />}
                  <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                </div>
                {manual ? (
                  <p className="m-0 text-sm text-text-muted">{dateOf(record)} · ไม่เข้าฐาน</p>
                ) : (
                  <dl className="m-0 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                    <dt className="text-text-muted">ยอดไม่รวม VAT</dt>
                    <dd className="m-0 text-right font-bold tabular-nums [overflow-wrap:anywhere]">{formatMoney(record.commissionableBase)}</dd>
                    <dt className="text-text-muted">ที่เข้าฐาน</dt>
                    <dd className="m-0 text-right font-bold tabular-nums [overflow-wrap:anywhere]">{counts ? formatMoney(baseContribution(record)) : 'ไม่เข้าฐาน'}</dd>
                    <dt className="text-text-muted">ใบกำกับ</dt>
                    <dd className="m-0 text-right font-mono [overflow-wrap:anywhere]">{record.invoiceDetails?.invoiceNumber}</dd>
                    <dt className="text-text-muted">วันที่</dt>
                    <dd className="m-0 text-right">{dateOf(record)}</dd>
                  </dl>
                )}
                <div className="flex items-center justify-between gap-2">
                  <WeightChip record={record} />
                  <span className="ml-auto"><ExpandButton expanded={expandedId === record.id} onToggle={() => toggle(record.id)} /></span>
                </div>
                {expandedId === record.id ? <ReceiptChain record={record} compact /> : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="min-w-0 overflow-x-auto rounded-md border border-border bg-surface">
          <table className="w-full min-w-[52rem] border-collapse text-left text-md">
            <thead>
              <tr className="bg-surface-muted text-2xs font-extrabold uppercase tracking-[0.04em] text-text-muted">
                <th scope="col" className="w-14 px-3 py-2.5"><span className="sr-only">ขยาย</span></th>
                <th scope="col" className="px-3 py-2.5">วันที่</th>
                <th scope="col" className="px-3 py-2.5">งาน</th>
                <th scope="col" className="px-3 py-2.5">เลขที่</th>
                <th scope="col" className="px-3 py-2.5">สถานะ</th>
                <th scope="col" className="px-3 py-2.5 text-right">ยอดไม่รวม VAT</th>
                <th scope="col" className="px-3 py-2.5">น้ำหนัก</th>
                <th scope="col" className="px-3 py-2.5 text-right">ที่เข้าฐาน</th>
              </tr>
            </thead>
            {records.map((record) => {
              const status = statusInfo(record.status);
              const manual = isManualKind(record.kind);
              const counts = countsTowardBase(record);
              const expanded = expandedId === record.id;
              return (
                <tbody key={record.id} className="border-t border-border-subtle">
                  <tr data-testid={`receipt-row-${record.id}`}>
                    <td className="px-3 py-2"><ExpandButton expanded={expanded} onToggle={() => toggle(record.id)} /></td>
                    <td className="whitespace-nowrap px-3 py-2 text-text-secondary">{dateOf(record)}</td>
                    <td className="min-w-0 px-3 py-2"><JobCell record={record} /></td>
                    <td className="min-w-0 px-3 py-2"><Identity record={record} /></td>
                    <td className="px-3 py-2"><StatusBadge tone={status.tone}>{status.label}</StatusBadge></td>
                    <td className={cn('px-3 py-2 text-right tabular-nums', manual && 'text-text-muted')}>{manual ? '—' : formatMoney(record.commissionableBase)}</td>
                    <td className="px-3 py-2"><WeightChip record={record} /></td>
                    <td className={cn('px-3 py-2 text-right font-bold tabular-nums', !counts && 'font-normal text-text-muted')}>
                      {counts ? formatMoney(baseContribution(record)) : 'ไม่เข้าฐาน'}
                    </td>
                  </tr>
                  {expanded ? (
                    <tr>
                      <td colSpan={8} className="px-3 pb-3"><ReceiptChain record={record} compact /></td>
                    </tr>
                  ) : null}
                </tbody>
              );
            })}
          </table>
        </div>
      )}
    </section>
  );
}

const DESK_TONES = { success: 'ok', warning: 'warn', info: 'now', danger: 'bad' };
const EMPTY_TITLE = 'ยังไม่มีรายการค่าคอม';
const EMPTY_DESCRIPTION = 'ค่าคอมจากใบกำกับที่บันทึกเดือนนี้จะอยู่ในรอบเดือนถัดไป — ลองกด “รอบถัดไป” หรือรอฝ่ายบัญชีบันทึกใบกำกับ';

/** The rep's receipts on desktop. Footer money is the server's month summary, never a sum of the rows. The job
 * column is the record's own `job` (server CommissionJob). */
export function DeskReceiptLedger({ records, loading, summary }) {
  const [expandedId, setExpandedId] = useState(null);
  const { th, td, num, foot, small } = deskTable;

  return (
    <DeskPanel title="ที่มาของแต่ละรายการ" meta={`${records.length} รายการ`} aria-label="ที่มาของแต่ละรายการ" className="overflow-hidden [&>div:first-child]:pb-3">
      <div className="px-5 pb-[18px]">
        <p data-testid="no-per-sale-note" className="m-0 text-xs text-text-muted">ค่าคอมคิดแบบขั้นบันไดจากยอดรวมทั้งเดือน จึงไม่แสดงเป็นบาทรายใบ</p>
      </div>

      {loading && records.length === 0 ? (
        <p className="m-0 px-5 pb-[18px] text-text-muted" aria-busy="true">กำลังโหลดรายการ…</p>
      ) : records.length === 0 ? (
        <EmptyState icon="badge" title={EMPTY_TITLE} description={EMPTY_DESCRIPTION} />
      ) : (
        <div className="overflow-x-auto">
          <table className={deskTable.table}>
            <thead>
              <tr>
                <th scope="col" className={cn(th, 'w-[26%]')}>งาน</th>
                <th scope="col" className={th}>ใบกำกับ / ใบเสร็จ</th>
                <th scope="col" className={cn(th, num)}>ยอดรับเงิน</th>
                <th scope="col" className={cn(th, num)}>ที่เข้าฐานคิดค่าคอม</th>
                <th scope="col" className={cn(th, num)}>ค่าคอม</th>
                <th scope="col" className={th}>สถานะ</th>
              </tr>
            </thead>
            <tbody>
              {records.map((record) => {
                const status = statusInfo(record.status);
                const manual = isManualKind(record.kind);
                const counts = countsTowardBase(record);
                const expanded = expandedId === record.id;
                const cell = cn(td, expanded && '!border-b-0');
                return (
                  <Fragment key={record.id}>
                    <tr data-testid={`receipt-row-${record.id}`}>
                      <td className={cell}><JobCell record={record} small={small} /></td>
                      <td className={cn(cell, !manual && 'desktop-wide:whitespace-nowrap')}>
                        <Button
                          type="button"
                          variant="text"
                          className={cn('min-h-0 text-left text-sm text-link', !manual && 'whitespace-nowrap')}
                          aria-expanded={expanded}
                          title="ดูรายละเอียดการคำนวณ"
                          onClick={() => setExpandedId(expanded ? null : record.id)}
                        >
                          {manual ? MANUAL_KIND_LABELS[record.kind] || record.kind : record.invoiceDetails?.invoiceNumber}
                        </Button>
                        <span className={small}>
                          {dateOf(record)}
                          {counts ? ` · น้ำหนัก ${formatWeight(recordWeight(record)).replace('×', 'x')}` : null}
                          {!manual && record.kind !== 'SALE' ? ` · ${kindLabel(record.kind)}` : null}
                        </span>
                        {manual ? <span className={cn(small, '[overflow-wrap:anywhere]')}>{`${formatMoney(record.manualAmount)}${record.manualReason ? ` — ${record.manualReason}` : ''}`}</span> : null}
                      </td>
                      <td className={cn(cell, num)}>{manual ? '—' : formatMoney(record.commissionableBase)}</td>
                      <td className={cn(cell, num, !counts && 'text-text-muted')}>{counts ? formatMoney(baseContribution(record)) : 'ไม่เข้าฐาน'}</td>
                      <td className={cn(cell, num)}>{counts ? <span className={small}>คิดรวมทั้งเดือน</span> : '—'}</td>
                      <td className={cell}><DeskTag tone={DESK_TONES[status.tone]}>{status.label}</DeskTag></td>
                    </tr>
                    {expanded ? (
                      <tr>
                        <td colSpan={6} className={td}><ReceiptChain record={record} compact /></td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
            {summary ? (
              <tfoot>
                <tr data-testid="receipt-totals">
                  <td colSpan={2} className={foot}>{`รวม ${records.length} รายการ`}</td>
                  <td className={cn(foot, num)}>{summary.rawCommissionableBase != null ? formatMoney(summary.rawCommissionableBase) : null}</td>
                  <td className={cn(foot, num)}>{formatMoney(summary.commissionableBase)}</td>
                  <td className={cn(foot, num)}>{formatMoney(summary.tierCommission)}</td>
                  <td className={foot} />
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      )}

      <div className="grid gap-1 border-0 border-t border-solid border-border-subtle px-5 py-2.5 text-sm text-text-muted">
        <div className="flex items-center justify-between gap-3">
          <span>ค่าคอมจากใบกำกับที่บันทึกเดือนนี้จะอยู่ในรอบเดือนถัดไป</span>
          <span>น้ำหนัก x2 / x3 = สินค้าสต็อก</span>
        </div>
        <span data-testid="receipt-rounding-note" className="text-xs">ตัวเลขรายใบถูกปัดเศษ ผลรวมของ “ที่เข้าฐาน” จึงอาจต่างจากฐานคิดค่าคอมอยู่ไม่กี่สตางค์</span>
      </div>
    </DeskPanel>
  );
}
