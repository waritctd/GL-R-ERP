import { describe, it, expect } from 'vitest';
import { api } from './mockApi.js';

// GLA-118 review fix 2: "Mock tests must pin the gates. Per CLAUDE.md, this is NOT authz evidence on its own —
// the mock's authorization is never authoritative — it only proves the mock's plumbing matches the rules it
// claims to mirror.
const NOTICE_ISSUED_TICKET_ID = 19;
const NOTICE_ISSUED_TICKET_ID_2 = 20;


async function loginRole(role) {
  await api.auth.login({ role });
}

describe('mockApi.tickets.confirmDepositPaid — GLA-118 account only', () => {
  it('refuses ceo with 403 and leaves the payment track unchanged', async () => {
    await loginRole('ceo');
    const { ticket: before } = await api.tickets.get(NOTICE_ISSUED_TICKET_ID);
    expect(before.summary.paymentStatus).toBe('DEPOSIT_NOTICE_ISSUED');

    await expect(api.tickets.confirmDepositPaid(NOTICE_ISSUED_TICKET_ID))
      .rejects.toMatchObject({ status: 403 });

    await loginRole('ceo'); // H1 lockdown: read it back as the ceo (account reads the finance view instead)
    const { ticket: after } = await api.tickets.get(NOTICE_ISSUED_TICKET_ID);
    expect(after.summary.paymentStatus).toBe('DEPOSIT_NOTICE_ISSUED');
  });

  it('lets account confirm the deposit and advance the payment track', async () => {
    await loginRole('account');
    // H1 lockdown: the call now goes to the finance route and answers with the finance view ({ deal }).
    const { deal } = await api.tickets.confirmDepositPaid(NOTICE_ISSUED_TICKET_ID);
    expect(deal.money.paymentStatus).toBe('DEPOSIT_PAID');
  });
});

describe('mockApi.tickets.recordPayment — GLA-118 owner ruling 2026-09-20, part A', () => {
  it.each(['DEPOSIT', 'BALANCE'])('refuses ceo, the owning sales rep, and import for a %s receipt, and records nothing', async (kind) => {
    await loginRole('account');
    const before = (await api.finance.getDeal(NOTICE_ISSUED_TICKET_ID_2)).deal.money.payments;

    await loginRole('ceo');
    await expect(api.tickets.recordPayment(NOTICE_ISSUED_TICKET_ID_2,
      { kind, amount: 100, note: 'ลองบันทึก' })).rejects.toMatchObject({ status: 403 });

    await loginRole('sales');
    await expect(api.tickets.recordPayment(NOTICE_ISSUED_TICKET_ID_2,
      { kind, amount: 100, note: 'ลองบันทึก' })).rejects.toMatchObject({ status: 403 });

    await loginRole('import');
    await expect(api.tickets.recordPayment(NOTICE_ISSUED_TICKET_ID_2,
      { kind, amount: 100, note: 'ลองบันทึก' })).rejects.toMatchObject({ status: 403 });

    await loginRole('account');
    const after = (await api.finance.getDeal(NOTICE_ISSUED_TICKET_ID_2)).deal.money.payments;
    expect(after.length).toBe(before.length);
  });

  it('lets account record a DEPOSIT receipt, and the row is actually written', async () => {
    await loginRole('account');
    const before = (await api.finance.getDeal(NOTICE_ISSUED_TICKET_ID_2)).deal.money.payments;

    await api.tickets.recordPayment(NOTICE_ISSUED_TICKET_ID_2,
      { kind: 'DEPOSIT', amount: 5000, note: 'บันทึกมัดจำบางส่วน' });

    const after = (await api.finance.getDeal(NOTICE_ISSUED_TICKET_ID_2)).deal.money.payments;
    expect(after.length).toBe(before.length + 1);
    expect(after.at(-1)).toMatchObject({ kind: 'DEPOSIT', amount: 5000 });
  });
});
