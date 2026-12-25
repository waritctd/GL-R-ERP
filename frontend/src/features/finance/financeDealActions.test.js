import { describe, expect, it } from 'vitest';
import { orderActions, recordPaymentForShortSlips } from './financeDealActions.js';

const a = (action, extra = {}) => ({ action, label: action, targetStage: null, requiredFields: [], ...extra });

describe('financeDealActions', () => {
  it('orders money actions DEPOSIT_PAID > FINAL_PAYMENT > RECORD_PAYMENT > CONFIRM_CLOSE > SET_BILLING > stage actions', () => {
    const shuffled = [
      a('UPDATE_STAGE'), a('SET_BILLING'), a('ADVANCE_STAGE', { targetStage: 'CLOSED_PAID' }),
      a('CONFIRM_CLOSE'), a('RECORD_PAYMENT'), a('FINAL_PAYMENT'), a('REVOKE_CLOSE_CONFIRM'), a('DEPOSIT_PAID'),
    ];
    expect(orderActions(shuffled).map((x) => x.action)).toEqual([
      'DEPOSIT_PAID', 'FINAL_PAYMENT', 'RECORD_PAYMENT', 'CONFIRM_CLOSE', 'SET_BILLING',
      'ADVANCE_STAGE', 'UPDATE_STAGE', 'REVOKE_CLOSE_CONFIRM',
    ]);
  });
});

describe('recordPaymentForShortSlips', () => {
  const both = [a('FINAL_PAYMENT'), a('RECORD_PAYMENT')];
  const pick = (amounts, outstanding = 100, actions = both) => (
    recordPaymentForShortSlips(actions, amounts.map((amount) => ({ amount })), outstanding)?.action ?? null
  );

  it('leads with RECORD_PAYMENT when no single slip covers the outstanding amount', () => {
    expect(pick([50, 50])).toBe('RECORD_PAYMENT');
    expect(pick([50, 100])).toBeNull();
    expect(pick([])).toBeNull();
  });

  it('allows the 1 baht the backend allows, compared in satang', () => {
    expect(pick([99])).toBeNull();
    expect(pick([98.99])).toBe('RECORD_PAYMENT');
    // 1.13 + 1 is 2.1299999999999994 as a float
    expect(pick([1.13], 2.13)).toBeNull();
  });

  it('keeps the deposit in the lead, and needs both money actions', () => {
    expect(pick([50], 100, [a('DEPOSIT_PAID'), ...both])).toBeNull();
    expect(pick([50], 100, [a('FINAL_PAYMENT')])).toBeNull();
    expect(pick([50], 100, [a('RECORD_PAYMENT')])).toBeNull();
  });
});
