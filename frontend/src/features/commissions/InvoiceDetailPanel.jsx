import { Link } from 'react-router-dom';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { cn } from '../../utils/cn.js';
import { formatThaiDate, formatThaiMonthYearFromMonthInputValue } from '../../utils/format.js';
import { isManualKind, jobOf, monthOf } from './commissionRecord.js';
import { ReceiptChain } from './ReceiptChain.jsx';
import { WeightLines } from './WeightLines.jsx';

function Step({ state, title, sub }) {
  return (
    <li
      className={cn(
        'relative grid grid-cols-[18px_minmax(0,1fr)] gap-2 pb-2.5 last:pb-0',
        'before:absolute before:bottom-0 before:left-[8px] before:top-[18px] before:w-0.5 before:bg-border-strong last:before:hidden',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'grid h-[18px] w-[18px] place-items-center rounded-pill border-2 bg-surface text-surface',
          state === 'done' && 'border-success bg-success',
          state === 'now' && 'border-warning bg-warning-bg',
          !state && 'border-border-muted',
        )}
      >
        {state === 'done' ? <Icon name="check" size={10} /> : null}
      </span>
      <span className="min-w-0">
        <b className="block text-sm">{title}</b>
        <small className="text-sm text-text-muted">{sub}</small>
      </span>
    </li>
  );
}

const who = (name, at) => `${name || '-'} · ${formatThaiDate(at)}`;

/**
 * The ONE panel an expanded invoice opens (queue row or all-records row): (a) how the money became
 * the base, with the inline deduction editor; (b) the deal's products and weights when the pending
 * entry is known; (c) where the record is in approval, plus deal / invoice / file references.
 */
/** The งาน the line came from: customer, project and number, with a way to open it. Linking is display only, so
 * the note says the paid amount stays as it is. A receipt line with no งาน yet says so. */
function JobBlock({ record, className }) {
  const job = jobOf(record);
  return (
    <section aria-label="งาน" className={cn('grid min-w-0 content-start gap-2.5', className)}>
      <h4 className="m-0 text-sm font-extrabold text-text">งาน</h4>
      {job ? (
        <>
          <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
            <dt className="text-text-muted">ลูกค้า</dt>
            <dd className="m-0 font-bold [overflow-wrap:anywhere]">{job.customerName || '—'}</dd>
            <dt className="text-text-muted">โครงการ</dt>
            <dd className="m-0 [overflow-wrap:anywhere]">{job.projectName || '—'}</dd>
            <dt className="text-text-muted">เลขที่งาน</dt>
            <dd className="m-0 font-mono">{job.code}</dd>
          </dl>
          <Link to={`/tickets/${job.ticketId}`} className="inline-flex min-h-9 w-fit items-center gap-1 rounded-md border border-solid border-border bg-surface px-3 text-sm font-bold text-link no-underline pointer-coarse:min-h-11">
            เปิดงาน
            <Icon name="chevronRight" size={14} />
          </Link>
          <p className="m-0 text-sm text-text-muted">ผูกกับงานไว้เพื่อดูที่มาของเงินเท่านั้น ยอดค่าคอมที่จ่ายไปแล้วไม่เปลี่ยน</p>
        </>
      ) : (
        <p className="m-0 text-sm"><span className="font-bold text-warning-dark">ยังไม่ผูกงาน</span>{' '}<span className="text-text-muted">รายการนี้ยังไม่รู้ว่ามาจากงานไหน</span></p>
      )}
    </section>
  );
}

export function InvoiceDetailPanel({
  record, entry, canEdit, canAdjust, recordSaving, onSavingChange, editor, onEdit, onAdjust, onEntryUpdate, onSaved,
}) {
  const manual = isManualKind(record.kind);
  const rejected = record.status === 'REJECTED';
  const mgrDone = record.status === 'MANAGER_APPROVED' || record.status === 'APPROVED' || Boolean(record.managerApprovedAt);
  const ceoDone = record.status === 'APPROVED';
  const invoice = record.invoiceDetails;
  const hasWeights = entry && (entry.items ?? []).length > 0;
  // A receipt line shows its งาน: its own column beside the money when there are no item weights, else at the top
  // of the approval column. On a narrow screen it comes first (order), so a phone opens on where the money came from.
  const jobColumn = !manual && !hasWeights;
  const columns = hasWeights
    ? 'grid-cols-[minmax(0,1.15fr)_minmax(0,1.25fr)_minmax(0,.9fr)] nav-drawer:grid-cols-[minmax(0,1fr)]'
    : jobColumn
      ? 'grid-cols-[minmax(0,1.15fr)_minmax(0,.9fr)_minmax(0,.9fr)] nav-drawer:grid-cols-[minmax(0,1fr)]'
      : 'grid-cols-[minmax(0,1.15fr)_minmax(0,.9fr)] nav-drawer:grid-cols-[minmax(0,1fr)]';
  const divider = 'border-l border-border nav-drawer:border-l-0 nav-drawer:border-t';
  return (
    <div data-testid={`detail-panel-${record.id}`} className="border-t border-border bg-surface-muted">
      <div className={cn('grid', columns)}>
        {jobColumn ? (
          <JobBlock record={record} className="order-2 border-l border-border p-4 mobile:p-3.5 nav-drawer:order-none nav-drawer:border-l-0" />
        ) : null}
        <section aria-label="การคำนวณ" className={cn('order-1 grid min-w-0 content-start gap-2.5 p-4 mobile:p-3.5 nav-drawer:order-none', jobColumn && 'nav-drawer:border-t nav-drawer:border-border')}>
          <h4 className="m-0 flex items-center justify-between gap-2 text-sm font-extrabold text-text">
            ยอดเงิน → ฐานค่าคอม
            {canEdit && !manual ? (
              <Button type="button" variant="secondary" size="sm" className="whitespace-nowrap pointer-coarse:min-h-11" onClick={onEdit}>
                <Icon name="pencil" size={14} />
                แก้ไขค่าหัก
              </Button>
            ) : null}
          </h4>
          <ReceiptChain record={record} compact bare />
        </section>

        {hasWeights ? (
          <div className={cn('order-2 min-w-0 nav-drawer:order-none', divider)}>
            <WeightLines entry={entry} canAdjust={canAdjust} recordSaving={recordSaving} onSavingChange={onSavingChange} onAdjust={onAdjust} onEntryUpdate={onEntryUpdate} onSaved={onSaved} />
          </div>
        ) : null}

        <section aria-label="สถานะและเอกสาร" className={cn('order-3 grid min-w-0 content-start gap-2.5 p-4 mobile:p-3.5 nav-drawer:order-none', divider)}>
          {!manual && hasWeights ? <JobBlock record={record} className="border-b border-border pb-3" /> : null}
          <h4 className="m-0 text-sm font-extrabold text-text">สถานะการอนุมัติ</h4>
          <ol className="m-0 grid list-none p-0">
            <Step state="done" title="บัญชีบันทึกใบกำกับ" sub={invoice?.invoiceDate ? formatThaiDate(invoice.invoiceDate) : formatThaiDate(record.createdAt)} />
            <Step
              state={mgrDone ? 'done' : rejected ? undefined : 'now'}
              title="ผู้จัดการฝ่ายขาย"
              sub={mgrDone ? who(record.managerApprovedByName, record.managerApprovedAt) : rejected ? 'ไม่อนุมัติ' : 'รออนุมัติ'}
            />
            <Step
              state={ceoDone ? 'done' : mgrDone && !rejected ? 'now' : undefined}
              title="CEO"
              sub={ceoDone ? who(record.ceoApprovedByName, record.ceoApprovedAt) : rejected && mgrDone ? 'ไม่อนุมัติ' : mgrDone && !rejected ? 'รออนุมัติ' : 'ยังไม่ถึงขั้นนี้'}
            />
            <Step title="จ่ายกับเงินเดือน" sub={formatThaiMonthYearFromMonthInputValue(monthOf(record))} />
          </ol>
          <div className="grid gap-1 text-sm text-text-muted">
            {invoice ? <span>{`ใบกำกับ ${invoice.invoiceNumber} · ${formatThaiDate(invoice.invoiceDate)}`}</span> : null}
            {invoice?.invoiceAttachmentFileName ? <span className="mobile:mt-2 mobile:rounded-md mobile:border mobile:border-solid mobile:border-border mobile:bg-surface mobile:p-3 mobile:font-bold mobile:text-text">{`ไฟล์ ${invoice.invoiceAttachmentFileName}`}</span> : null}
          </div>
        </section>
      </div>
      {editor ? <div className="border-t border-border p-4 mobile:p-3.5">{editor}</div> : null}
    </div>
  );
}
