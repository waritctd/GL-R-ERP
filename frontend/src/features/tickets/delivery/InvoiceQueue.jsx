import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../../api/index.js';
import { queryKeys } from '../../../api/queryKeys.js';
import { Button, buttonVariants } from '../../../components/common/Button.jsx';
import { Icon } from '../../../components/common/Icon.jsx';
import { Panel } from '../../../components/common/Layout.jsx';
import { PhoneCard, PhoneSection } from '../../../components/common/phone.jsx';
import { useIsMobile } from '../../../hooks/useIsMobile.js';
import { TabPanel, Tabs } from '../../../components/common/Tabs.jsx';
import { formatMoney, formatThaiDate } from '../../../utils/format.js';
import { paymentStateLabel, thaiDateTime } from './deliveryRound.js';
import { ReplaceInvoiceFile } from './ReplaceInvoiceFile.jsx';
import { VoidInvoiceSheet } from './VoidInvoiceSheet.jsx';

/** Read-only list of the confirmed invoices (newest 100). The cancel button shows only when the server says the round may be
 * voided (the same rule and sheet the order page uses). */
function IssuedInvoices() {
  const query = useQuery({
    queryKey: queryKeys.issuedInvoices(),
    queryFn: () => api.deliveryRequests.issued().then((r) => r.items ?? []),
    refetchOnMount: 'always',
  });
  const [voiding, setVoiding] = useState(null);
  const items = query.data ?? [];
  if (query.isError) return <p className="m-0 text-sm font-bold text-danger">โหลดไม่สำเร็จ</p>;
  if (items.length === 0) return <p className="m-0 text-sm text-text-muted" data-testid="issued-empty">ยังไม่มีใบกำกับภาษีที่ออกแล้ว</p>;
  return (
    <>
      <ul className="m-0 grid list-none divide-y divide-border p-0" data-testid="issued-invoices">
        {items.map((item) => (
          <li key={item.roundId} className="flex flex-col gap-1 py-2.5">
            <b className="[overflow-wrap:anywhere]">{item.buyerName || item.projectName || item.displayCode}</b>
            <small className="text-sm text-text-muted">
              {[item.displayCode, `รอบส่งที่ ${item.roundNo}`, `ใบกำกับ ${item.invoiceNumber}`, item.invoiceDate ? formatThaiDate(item.invoiceDate) : null].filter(Boolean).join(' · ')}
            </small>
            <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
              <b className="tabular-nums">{formatMoney(item.invoiceTotal)}</b>
              <span className="text-text-muted">{paymentStateLabel(item.paymentState) ?? 'ไม่ได้ระบุการรับเงิน'}</span>
            </span>
            <span className="flex flex-wrap items-center justify-between gap-2">
              {item.attachmentId ? (
                <a href={api.attachments.fileUrl(item.attachmentId)} target="_blank" rel="noreferrer" className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-text no-underline">
                  <Icon name="fileText" size={18} /><span className="truncate text-sm">{item.fileName}</span>
                </a>
              ) : <span className="flex-1" />}
              <Link to={`/tickets/${item.ticketId}?view=issue`} className="flex min-h-11 items-center text-sm text-primary no-underline">เปิดงาน</Link>
              {item.canVoid ? (
                <Button type="button" variant="secondary" className="min-h-11" data-testid="issued-void" onClick={() => setVoiding(item)}>ยกเลิกใบกำกับ</Button>
              ) : null}
            </span>
            {item.attachmentId ? <ReplaceInvoiceFile roundId={item.roundId} attachmentId={item.attachmentId} ticketId={item.ticketId} /> : null}
          </li>
        ))}
      </ul>
      {voiding ? (
        <VoidInvoiceSheet round={{ id: voiding.roundId, invoice: { number: voiding.invoiceNumber, recordedAmount: voiding.recordedAmount } }} ticketId={voiding.ticketId} onClose={() => setVoiding(null)} />
      ) : null}
    </>
  );
}

const TABS = [{ id: 'queue', label: 'รอออกใบกำกับ' }, { id: 'issued', label: 'ออกแล้ว' }];

/** The waiting rounds, shared by the page, the menu badge and the home link. */
export function useInvoiceQueue(enabled = true) {
  return useQuery({
    queryKey: queryKeys.invoiceQueue(),
    queryFn: () => api.deliveryRequests.awaitingInvoice().then((r) => r.items ?? []),
    refetchOnMount: 'always',
    enabled,
  });
}

/** The home page's one line to the queue's own page. */
export function InvoiceQueueLink() {
  const query = useInvoiceQueue();
  return (
    <Link to="/tax-invoices" data-testid="invoice-queue-link" className="flex min-h-11 items-center justify-between gap-3 rounded-md border border-border bg-surface px-4 py-2 text-sm font-bold text-text no-underline">
      <span>{query.data ? `ใบกำกับภาษีที่รอดำเนินการ ${query.data.length} รายการ` : 'ใบกำกับภาษีที่รอดำเนินการ'}</span>
      <Icon name="chevronRight" size={18} />
    </Link>
  );
}

/** The ใบกำกับภาษี page's panel: the rounds waiting for an invoice, always, even when there are none, and for grant holders a
 * second tab with the invoices already issued. `readOnly` is account without the grant: it follows the queue only. */
export function InvoiceQueue({ readOnly = false }) {
  const [tab, setTab] = useState('queue');
  const phone = useIsMobile();
  const query = useInvoiceQueue();
  // IV1 / IV3: the soonest wanted delivery first, the ones with no date last.
  const items = [...(query.data ?? [])].sort((a, b) => (a.requestedDate ?? '9999').localeCompare(b.requestedDate ?? '9999'));
  const heading = readOnly ? 'รอออกใบกำกับ' : 'รอคุณออกใบกำกับ';
  const title = query.isError ? heading : `${heading} (${items.length})`;
  const hint = 'คลังตรวจเอกสารแล้ว · เรียงตามวันที่ต้องการให้ส่ง';
  const tabs = readOnly ? null : <Tabs items={TABS} value={tab} onChange={setTab} ariaLabel="ใบกำกับภาษี" idPrefix="issuer" onSurface tabClassName="min-h-11" />;
  const rows = (
    <ul className="m-0 grid list-none divide-y divide-border p-0" data-testid="invoice-queue">
      {items.map((item) => {
        const text = (
          <span className="min-w-0 flex-1">
            <b className="block [overflow-wrap:anywhere]">{item.buyerName || item.projectName || item.displayCode}</b>
            <small className="block text-sm text-text-muted">
              {[item.displayCode, `รอบส่งที่ ${item.roundNo}`, item.ownerName ? `ฝ่ายขาย ${item.ownerName}` : null].filter(Boolean).join(' · ')}
            </small>
            <small className="block text-sm text-text-muted">
              <b className="text-text">{item.requestedDate ? `ต้องการให้ส่ง ${formatThaiDate(item.requestedDate)}` : 'ไม่ระบุวันส่ง'}</b>
              {item.forwardedAt ? ` · ส่งต่อมา ${thaiDateTime(item.forwardedAt)}` : ''}
            </small>
            {Number(item.laterQty || 0) > 0 ? <small className="block text-sm font-bold text-warning">ส่งบางส่วน · เหลือรอบหลัง {Number(item.laterQty).toLocaleString('en-US')}</small> : null}
          </span>
        );
        const to = readOnly ? `/finance/deals/${item.ticketId}` : `/tickets/${item.ticketId}?view=issue`;
        return (
          <li key={item.roundId}>
            {phone ? (
              <Link to={to} className="flex min-h-[56px] items-center gap-3 py-2.5 text-text no-underline">{text}<Icon name="chevronRight" size={18} /></Link>
            ) : (
              <div className="flex min-h-[56px] items-center gap-3 py-2.5">{text}<Link to={to} className={`${buttonVariants({ variant: readOnly ? 'secondary' : 'primary' })} no-underline`}>{readOnly ? 'เปิดงาน' : 'แนบใบกำกับ'}</Link></div>
            )}
          </li>
        );
      })}
    </ul>
  );
  const body = tab === 'issued' ? <IssuedInvoices /> : query.isError ? <p className="m-0 text-sm font-bold text-danger">โหลดไม่สำเร็จ</p> : items.length === 0 ? (
    <p className="m-0 text-sm text-text-muted" data-testid="invoice-queue-empty">ไม่มีคำขอออกใบกำกับภาษีที่รอดำเนินการ</p>
  ) : rows;
  if (phone) {
    return (
      <PhoneSection title={title} meta="เรียงตามวันที่ต้องการให้ส่ง">
        <PhoneCard className="px-4 pt-1 pb-2">
          {tabs}
          {readOnly ? body : <TabPanel id={tab} idPrefix="issuer" active>{body}</TabPanel>}
        </PhoneCard>
      </PhoneSection>
    );
  }
  return (
    <Panel title={title} actions={<span className="text-xs text-text-muted">{hint}</span>}>
      {tabs}
      {readOnly ? body : <TabPanel id={tab} idPrefix="issuer" active>{body}</TabPanel>}
    </Panel>
  );
}
