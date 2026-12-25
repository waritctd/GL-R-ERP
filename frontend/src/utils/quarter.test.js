import { describe, expect, it } from 'vitest';
import {
  currentQuarter, finishedAgainst, groupByFinishedQuarter, quarterLabel, quarterMonths, quarterOf, quarterRange,
  shiftQuarter,
} from './quarter.js';

describe('quarter', () => {
  it('reads the quarter on the Bangkok clock, not UTC', () => {
    // 31 Dec 2026 18:00 UTC is already 1 Jan 2027 in Bangkok.
    expect(currentQuarter(new Date('2026-12-31T18:00:00Z'))).toBe('2027-Q1');
    expect(currentQuarter(new Date('2026-12-31T16:00:00Z'))).toBe('2026-Q4');
  });

  it('labels a quarter the way the reps write it', () => {
    expect(quarterLabel('2026-Q4')).toBe('Q4/69');
    expect(quarterMonths('2026-Q4')).toBe('ต.ค. – ธ.ค. 2569');
    expect(quarterMonths('2026-Q1', { withYear: false })).toBe('ม.ค. – มี.ค.');
    expect(quarterLabel('ไม่ใช่')).toBeNull();
  });

  it('steps across a year and knows the days of a quarter', () => {
    expect(shiftQuarter('2026-Q4', 1)).toBe('2027-Q1');
    expect(shiftQuarter('2026-Q1', -1)).toBe('2025-Q4');
    expect(quarterRange('2026-Q1')).toEqual({ from: '2026-01-01', to: '2026-03-31' });
    expect(quarterRange('2026-Q4')).toEqual({ from: '2026-10-01', to: '2026-12-31' });
  });

  it('keeps unfinished work in every quarter and sorts finished work by its own quarter', () => {
    expect(finishedAgainst(null, '2026-Q4')).toBe('in');
    expect(finishedAgainst('2026-10-01', '2026-Q4')).toBe('in');
    expect(finishedAgainst('2026-09-30', '2026-Q4')).toBe('before');
    expect(finishedAgainst('2027-01-02', '2026-Q4')).toBe('after');
    expect(quarterOf('2026-09-30')).toBe('2026-Q3');
    const groups = groupByFinishedQuarter([
      { id: 1, finishedOn: '2026-05-01' }, { id: 2, finishedOn: '2026-08-08' }, { id: 3, finishedOn: null },
      { id: 4, finishedOn: '2026-04-02' },
    ]);
    expect(groups.map((g) => [g.quarter, g.rows.map((r) => r.id)])).toEqual([['2026-Q3', [2]], ['2026-Q2', [1, 4]]]);
  });
});
