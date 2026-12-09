import { describe, expect, it } from 'vitest';
import { autoDueDate, dueInfo } from './PaymentsTab.jsx';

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
});
