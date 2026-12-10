import { describe, expect, it } from 'vitest';
import { autoDueDate, dueInfo } from './PaymentsTab.jsx';
import { dueDays, formatCellBaht, sumBaht, toBaht } from './treasury.js';

describe('factory payments helpers', () => {
  it('fills the due date as invoice date plus credit days, blank when credit is unknown', () => {
    expect(autoDueDate('2026-10-01', 60)).toBe('2026-11-30');
    expect(autoDueDate('2026-10-01', 0)).toBe('2026-10-01');
    expect(autoDueDate('2026-10-01', null)).toBe('');
  });
  it('marks overdue red, within 7 days amber, later muted, paid plain', () => {
    expect(dueInfo({ status: 'OPEN', daysToDue: -3 })).toEqual({ text: 'เกินกำหนด 3 วัน', tone: 'danger' });
    expect(dueInfo({ status: 'OPEN', daysToDue: 0 })).toEqual({ text: 'วันนี้', tone: 'warning' });
    expect(dueInfo({ status: 'OPEN', daysToDue: 5 })).toEqual({ text: 'อีก 5 วัน', tone: 'warning' });
    expect(dueInfo({ status: 'OPEN', daysToDue: 20 }).tone).toBe('muted');
    expect(dueInfo({ status: 'PAID', daysToDue: -9 }).text).toBe('');
  });
  it('estimates baht half up to the satang and leaves out a currency with no rate', () => {
    const rates = { THB: 1, USD: 34.165 };
    expect(toBaht(1.01, 'USD', rates)).toBe(34.51);
    expect([formatCellBaht(999999), formatCellBaht(1234567)]).toEqual(['999,999', '1.23M']);
    expect(toBaht(100, 'CNY', rates)).toBeNull();
    expect(sumBaht([{ amount: 100, currency: 'USD' }, { amount: 5, currency: 'CNY' }], rates)).toEqual({ baht: 3416.5, missing: 1, none: false });
  });
  it('runs the strip 15 days from three days back on a desktop and 7 from today on a phone', () => {
    const desk = dueDays('2026-12-10', false);
    expect([desk[0].iso, desk.at(-1).iso, desk.length]).toEqual(['2026-12-07', '2026-12-21', 15]);
    const phone = dueDays('2026-12-10', true);
    expect([phone[0].iso, phone.at(-1).iso, phone[0].today]).toEqual(['2026-12-10', '2026-12-16', true]);
  });
});
