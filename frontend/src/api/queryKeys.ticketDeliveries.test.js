import { describe, expect, it } from 'vitest';
import { queryKeys } from './queryKeys.js';
import { roundShipLabel } from '../features/tickets/delivery/shipStatusCatalog.js';

describe('request #141 leftovers', () => {
  // The job page reads the route's string id; the desk invalidates with the round's number. One key for both, or the history stays stale.
  it('keys the job page delivery history by number whatever the id type', () => {
    expect(queryKeys.ticketDeliveries('12')).toEqual(queryKeys.ticketDeliveries(12));
  });

  it('labels an invoiced request with nothing left to deliver the way the desk does', () => {
    const lines = (left) => [{ coveredQty: 10, deliveredQty: 10 - left }];
    expect(roundShipLabel({ status: 'INVOICED', shipStatus: null, lines: lines(0) })).toBe('ส่งมอบสินค้าเรียบร้อย');
    expect(roundShipLabel({ status: 'INVOICED', shipStatus: null, lines: lines(4) })).toBe('ยังไม่ระบุสถานะ');
    expect(roundShipLabel({ status: 'INVOICED', shipStatus: 'BY_ROUND', lines: lines(0) })).toBe('ตามรอบรถ');
  });
});
