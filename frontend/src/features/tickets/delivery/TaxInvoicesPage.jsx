import { useState } from 'react';
import { DeskHead, DeskPanel, DeskTag, deskPage } from '../../../components/common/desk.jsx';
import { PhoneSegmented, PhoneStack } from '../../../components/common/phone.jsx';
import { TabPanel, Tabs } from '../../../components/common/Tabs.jsx';
import { PhoneHeader } from '../../../components/layout/PhoneShell.jsx';
import { useIsMobile } from '../../../hooks/useIsMobile.js';
import { bangkokTodayIso } from '../../../utils/format.js';
import { IssuedInvoices, QueuePanel, dueGroups, useInvoiceQueue } from './InvoiceQueue.jsx';

/** /tax-invoices. Grant holders act on the queue; account without the grant reads it (DeliveryRequestService#invoiceQueue). */
export function TaxInvoicesPage({ user }) {
  const holder = Boolean(user.canIssueTaxInvoice) && user.role !== 'import';
  const readOnly = !holder;
  const phone = useIsMobile();
  const [picked, setTab] = useState('queue');
  const tab = readOnly ? 'queue' : picked;
  const query = useInvoiceQueue();
  const groups = dueGroups(query.data ?? [], bangkokTodayIso());
  const total = query.data?.length;
  const count = (id) => groups.find((g) => g.id === id)?.items.length ?? 0;
  const body = tab === 'issued' ? <IssuedInvoices phone={phone} /> : <QueuePanel query={query} groups={groups} phone={phone} readOnly={readOnly} />;

  if (phone) {
    return (
      <>
        <PhoneHeader title="ใบกำกับภาษี" back={{ label: 'กลับ' }} />
        <PhoneStack>
          {readOnly ? null : (
            <PhoneSegmented label="ใบกำกับภาษี" idPrefix="tax-invoices" value={tab} onChange={setTab}
              items={[{ id: 'queue', label: total != null ? `รอออกใบกำกับ (${total})` : 'รอออกใบกำกับ' }, { id: 'issued', label: 'ออกแล้ว' }]} />
          )}
          <div role="tabpanel" id={`tax-invoices-panel-${tab}`} aria-labelledby={`tax-invoices-tab-${tab}`}>{body}</div>
        </PhoneStack>
      </>
    );
  }
  return (
    <div className={deskPage}>
      <DeskHead title="ใบกำกับภาษี" sub={readOnly ? 'รอบส่งที่รอผู้ออกใบกำกับ ฝ่ายบัญชีดูได้อย่างเดียว' : 'รอบส่งที่คลังตรวจเอกสารแล้ว เรียงตามวันที่คลังจะส่ง (ถ้าไม่ระบุ ใช้วันที่ลูกค้าต้องการ)'}>
        {count('overdue') ? <DeskTag tone="bad">เลยวันที่ต้องการให้ส่ง {count('overdue')}</DeskTag> : null}
        {count('today') ? <DeskTag tone="warn">ต้องส่งวันนี้ {count('today')}</DeskTag> : null}
      </DeskHead>
      <DeskPanel>
        {readOnly ? (
          <div className="flex flex-wrap items-baseline justify-between gap-3 px-5 pt-4 pb-3">
            <h2 className="m-0 text-lg font-bold">{query.isError || total == null ? 'รอออกใบกำกับ' : `รอออกใบกำกับ ${total} รายการ`}</h2>
            <span className="text-xs text-text-muted">ผู้ออกใบกำกับเป็นผู้แนบใบกำกับและแจ้งคลัง</span>
          </div>
        ) : (
          <div className="px-5 border-0 border-b border-solid border-border-subtle">
            <Tabs items={[{ id: 'queue', label: 'รอออกใบกำกับ', badge: total }, { id: 'issued', label: 'ออกแล้ว' }]} value={tab} onChange={setTab} ariaLabel="ใบกำกับภาษี" idPrefix="tax-invoices" onSurface tabClassName="min-h-11" />
          </div>
        )}
        {readOnly ? body : <TabPanel id={tab} idPrefix="tax-invoices" active>{body}</TabPanel>}
      </DeskPanel>
    </div>
  );
}
