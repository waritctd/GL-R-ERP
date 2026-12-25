import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DealHistoryPanel } from './DealHistoryPanel.jsx';
import { depositOutsidePortalOf, hasNoDeposit, PRE_PORTAL_POLICY_REASON } from '../finance/moneyMilestone.js';

globalThis.React = React;

// D5: sales.ticket_event.created_at defaults to Postgres now (transaction_timestamp), so every event written
// in the same transaction — e.g. TicketService.confirmCustomer writes CUSTOMER_CONFIRMED then STAGE_CHANGED in
// one transaction — shares one identical instant.
describe('DealHistoryPanel', () => {
  afterEach(cleanup);

  // Board WP2: with no deposit a BALANCE entry is the goods money. A DEPOSIT entry records what was typed then.
  it.each([
    ['CREDIT_CUSTOMER', [], 'BALANCE', 'ค่าสินค้า'],
    ['REQUIRED', [], 'BALANCE', 'ส่วนที่เหลือ'],
    ['WAIVED', [{ kind: 'DEPOSIT' }], 'BALANCE', 'ส่วนที่เหลือ'],
    ['CREDIT_CUSTOMER', undefined, 'BALANCE', 'ส่วนที่เหลือ'],
    ['CREDIT_CUSTOMER', [], 'DEPOSIT', 'มัดจำ'],
    ['NOT_REQUIRED', [], 'BALANCE', 'ส่วนที่เหลือ', { order: { prePortal: true } }],
    ['NOT_REQUIRED', [], 'BALANCE', 'ส่วนที่เหลือ', { order: { prePortal: false } }, `${PRE_PORTAL_POLICY_REASON} · เดิม REQUIRED`],
    ['CREDIT_CUSTOMER', [], 'BALANCE', 'ส่วนที่เหลือ', null],
  ])('a %s งาน with receipts %j words a %s entry as %s (rounds %j)', (depositPolicy, payments, kind, word, rounds = { order: { prePortal: false } }, depositPolicyReason = null) => {
    render(
      <DealHistoryPanel
        events={[{ id: 1, kind: 'PAYMENT_RECORDED', actorName: 'บัญชี', createdAt: '2026-09-01T03:00:00Z', message: `kind=${kind}, amount=1000, paid=1000, payable=2000` }]}
        noDeposit={hasNoDeposit({
          depositPolicy, payments, depositTakenOutsidePortal: depositOutsidePortalOf({ depositPolicy, depositPolicyReason }, rounds),
        })}
      />,
    );
    expect(screen.getByText(new RegExp(`^${word} ฿`))).not.toBeNull();
  });

  it('D5 regression: two events sharing one timestamp render newest-first by event id, not ticket_event query order', () => {
    const sameInstant = '2026-07-20T10:00:00.000Z';
    render(
      <DealHistoryPanel
        events={[
          // Sent in the repository's own ORDER BY created_at ASC, event_id ASC — the exact order that used to leak
          // straight through into the rendered list under the old comparator.
          { id: 10, kind: 'CUSTOMER_CONFIRMED', actorName: 'พนักงานขาย', createdAt: sameInstant },
          { id: 11, kind: 'STAGE_CHANGED', actorName: 'พนักงานขาย', createdAt: sameInstant },
        ]}
        activities={[]}
      />,
    );

    const items = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toHaveLength(2);
    // id 11 (STAGE_CHANGED) was written later in the same transaction, so it belongs first in a newest-first list
    // — even though it was passed second.
    expect(items[0]).toContain('เปลี่ยนสถานะงาน');
    expect(items[1]).toContain('ลูกค้ายืนยันคำสั่งซื้อ');
  });
});
