/* Tokens only. What the warehouse (and an invoice issuer whose role has no deal page) sees at /tickets/:id (the bell links here): one order's delivery round and nothing of
 * the deal (no tabs, no money, no other data). A header, then the round panel with the review actions (phone M14, M15).
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '../../../components/common/Button.jsx';
import { Icon } from '../../../components/common/Icon.jsx';
import { PHONE_PAD, PhoneCard } from '../../../components/common/phone.jsx';
import { PhoneHeader } from '../../../components/layout/PhoneShell.jsx';
import { useIsDesktop, useIsMobile } from '../../../hooks/useIsMobile.js';
import { formatThaiDate } from '../../../utils/format.js';
import { DeliveryRoundsPanel } from './DeliveryRoundsPanel.jsx';
import { NextInvoiceCard } from './InvoiceQueue.jsx';
import { deliveryRoundsQueryOptions, openRoundsOf } from './deliveryRoundsQuery.js';

export function RoundWorkView({ user, ticketId, onBack, showToast }) {
  // Same key as the panel's own read, so this costs no second request.
  const { data } = useQuery(deliveryRoundsQueryOptions(ticketId));
  const order = data?.order;
  const phone = useIsMobile();
  const desktop = useIsDesktop();
  // IR6: on desktop the panel puts its forward / send-back buttons in this header slot.
  const [actionSlot, setActionSlot] = useState(null);
  // IV2: an issuer with a round waiting for its invoice gets "ออกใบกำกับ" and one summary card instead of the steps.
  const open = data ? openRoundsOf(data) : [];
  const issuing = user.role !== 'warehouse' && open.length === 1 && open[0].viewer?.canIssue ? open[0] : null;
  // Feedback #119: the round's tax invoice name leads (the open round's, else the newest), then the project, then the code.
  const lead = open.find((r) => r.customerName) ?? data?.rounds?.find((r) => r.customerName);
  const name = lead?.customerName || (order ? order.projectName || order.customerName || order.displayCode : 'รอบส่งของ');
  const subLine = order ? [lead?.invoice?.number, order.displayCode, lead ? `รอบส่งที่ ${lead.roundNo}` : null,
    order.projectName ? `โครงการ ${order.projectName}` : 'ไม่มีชื่อโครงการ', order.ownerName ? `ฝ่ายขาย ${order.ownerName}` : null].filter(Boolean).join(' · ') : null;
  const panel = <DeliveryRoundsPanel ticketId={ticketId} showToast={showToast} warehouseUserId={user.role === 'warehouse' ? user.id : null} dealless={user.role !== 'warehouse'} hostShowsSummary={user.role !== 'warehouse'} pinInvoiceActions={phone}
    railCards={desktop} reviewActionsSlot={desktop ? actionSlot : null} />;
  const summary = issuing && order ? (
    <PhoneCard className={PHONE_PAD} data-testid="issue-summary">
      <b className="block text-lg [overflow-wrap:anywhere]">{name}</b>
      <small className="block text-sm text-text-muted">
        {[order.displayCode, `รอบส่งที่ ${issuing.roundNo}`, order.ownerName ? `ฝ่ายขาย ${order.ownerName}` : null,
          issuing.requestedDate ? `ต้องการให้ส่ง ${formatThaiDate(issuing.requestedDate)}` : null].filter(Boolean).join(' · ')}
      </small>
    </PhoneCard>
  ) : null;
  // M14: the phone's header is the shell's, with the job's name.
  if (phone) {
    return (
      <div className="flex flex-col gap-4" data-testid="round-work-view">
        <PhoneHeader title={issuing ? 'ออกใบกำกับ' : name} back={{ label: 'กลับ' }} />
        {!issuing && subLine ? <p className="m-0 px-1 text-[0.9375rem] text-text-secondary [overflow-wrap:anywhere]" data-testid="round-sub-line">{subLine}</p> : null}
        <NextInvoiceCard user={user} ticketId={ticketId} issuing={issuing} />
        {summary}
        {panel}
      </div>
    );
  }
  // ShipReview: the deal page's frame with only what the round read gives (code, names, owner). No stage, money or other tabs.
  return (
    <div className={`mx-auto flex w-full flex-col gap-4 ${desktop ? 'max-w-[75rem]' : 'max-w-4xl'}`} data-testid="round-work-view">
      <header className="flex flex-col gap-2 rounded-md border border-border bg-surface px-5 pt-4">
        <div className="flex flex-wrap items-start gap-2">
          <Button type="button" variant="icon" className="shrink-0 border-0" aria-label="กลับ" onClick={onBack}>
            <Icon name="chevronLeft" size={20} />
          </Button>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            {order ? <code className="self-start rounded-sm bg-surface-subtle px-2 py-0.5 text-xs text-text-muted">{order.displayCode}</code> : null}
            <h1 className="m-0 text-2xl [overflow-wrap:anywhere]">{name}</h1>
            {order && issuing ? <small className="text-sm text-text-muted">{[order.customerName, order.ownerName ? `ฝ่ายขาย ${order.ownerName}` : null,
              // The panel below drops the round heading while issuing.
              `รอบส่งที่ ${issuing.roundNo}`, issuing.requestedDate ? `ต้องการให้ส่ง ${formatThaiDate(issuing.requestedDate)}` : null].filter(Boolean).join(' · ')}</small> : null}
            {order && !issuing ? <small className="text-sm text-text-muted" data-testid="round-sub-line">{subLine}</small> : null}
          </div>
          {desktop ? <div ref={setActionSlot} className="flex flex-none items-center self-center" data-testid="round-header-actions" /> : null}
        </div>
        <span className="self-start border-b-[3px] border-primary px-3 py-2 text-sm font-bold text-primary">{issuing ? 'ออกใบกำกับ' : 'ส่งของ'}</span>
      </header>
      <NextInvoiceCard user={user} ticketId={ticketId} issuing={issuing} />
      <div className="rounded-md border border-border bg-surface-subtle p-4">{panel}</div>
    </div>
  );
}
