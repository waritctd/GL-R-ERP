import { describe, expect, it } from 'vitest';
import { splitNotices, todoCount } from './notificationKind.js';

const NOW = Date.parse('2026-12-20T05:00:00Z');
const daysAgo = (n) => new Date(NOW - n * 86_400_000).toISOString();
const notice = (over) => ({ id: 1, type: 'PAYMENT_RECEIVED', read: false, ticketId: null, ticketCode: null, createdAt: daysAgo(1), ...over });

describe('notificationKind (spec 0035)', () => {
  const items = [
    notice({ id: 1, type: 'PRICE_PROPOSED' }),
    notice({ id: 2, type: 'DISCOUNT_APPROVAL_REQUESTED', read: true, ticketId: 7, ticketCode: 'PR-TEST-0007' }),
    notice({ id: 3, type: 'PAYMENT_RECEIVED', ticketId: 7, ticketCode: 'PR-TEST-0007' }),
    notice({ id: 4, type: 'PAYMENT_OVERDUE', createdAt: daysAgo(40) }),
    notice({ id: 5, type: 'ORDER_CONFIRMED', read: true, createdAt: daysAgo(15) }),
    notice({ id: 6, type: 'ORDER_CONFIRMED', read: false, createdAt: daysAgo(15) }),
  ];

  it('the bell counts only unread notices that ask for something', () => {
    expect(todoCount(items)).toBe(2);
  });

  it('splits ต้องทำ, แจ้งให้ทราบ grouped per งาน, and the read news older than 14 days', () => {
    const { todo, groups, filed } = splitNotices(items, NOW);
    expect(todo.map((n) => n.id)).toEqual([1, 4]);
    expect(groups.map((g) => g.items.map((n) => n.id))).toEqual([[2, 3], [6]]);
    expect(filed.map((n) => n.id)).toEqual([5]);
  });
});
