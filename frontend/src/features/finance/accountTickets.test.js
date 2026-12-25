import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { listAllTickets, useAccountTickets } from './accountTickets.js';

vi.mock('../../api/index.js', () => ({ api: { tickets: { list: vi.fn() } } }));

const rows = (from, count) => Array.from({ length: count }, (_, i) => ({ id: from + i }));

// TicketController's paging: 500 a page, `total` counts every row.
const serve = (count) => api.tickets.list.mockImplementation(({ page = 0 } = {}) => Promise.resolve(
  { tickets: rows(page * 500, Math.max(0, Math.min(500, count - page * 500))), page, size: 500, total: count },
));

describe('listAllTickets', () => {
  beforeEach(() => vi.clearAllMocks());

  it('asks once for 500 rows or fewer, with the params as given', async () => {
    serve(500);
    expect(await listAllTickets({ q: 'x' })).toHaveLength(500);
    expect(api.tickets.list.mock.calls).toEqual([[{ q: 'x' }]]);
  });

  it('fetches every further page', async () => {
    serve(1201);
    expect(await listAllTickets({ salesStage: 'CLOSED_PAID' })).toHaveLength(1201);
    expect(api.tickets.list.mock.calls.map(([p]) => p.page)).toEqual([undefined, 1, 2]);
    expect(api.tickets.list).toHaveBeenLastCalledWith({ salesStage: 'CLOSED_PAID', page: 2, size: 500 });
  });

  it('keeps one copy of a row that a newly created job pushed onto the next page', async () => {
    api.tickets.list
      .mockResolvedValueOnce({ tickets: rows(0, 500), size: 500, total: 501 })
      .mockResolvedValueOnce({ tickets: rows(499, 2), size: 500, total: 502 });
    expect(await listAllTickets({})).toHaveLength(501);
    expect(api.tickets.list).toHaveBeenCalledTimes(2);
  });

  it('fails as a whole when a later page fails, or comes back empty short of the total', async () => {
    api.tickets.list
      .mockResolvedValueOnce({ tickets: rows(0, 500), size: 500, total: 900 })
      .mockRejectedValueOnce(new Error('boom'));
    await expect(listAllTickets({})).rejects.toThrow('boom');

    api.tickets.list
      .mockResolvedValueOnce({ tickets: rows(0, 500), size: 500, total: 900 })
      .mockResolvedValueOnce({ tickets: [], size: 500, total: 900 });
    await expect(listAllTickets({})).rejects.toThrow();
  });
});

describe('useAccountTickets', () => {
  // Every write that moves money or closes a job invalidates ['tickets'] or ['tickets', 'list'].
  it.each([[['tickets']], [['tickets', 'list']]])('refetches every page after %j is invalidated, under its own keys', async (queryKey) => {
    vi.clearAllMocks();
    serve(600);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }) => React.createElement(QueryClientProvider, { client }, children);
    const { result } = renderHook(() => useAccountTickets(), { wrapper });
    await waitFor(() => expect(result.current.closedPaidQuery.data).toHaveLength(600));
    expect(result.current.scopedQuery.data).toHaveLength(600);
    expect(client.getQueryData(queryKeys.ticketList(''))).toBeUndefined();

    serve(700);
    await client.invalidateQueries({ queryKey });
    await waitFor(() => expect(result.current.scopedQuery.data).toHaveLength(700));
    await waitFor(() => expect(result.current.closedPaidQuery.data).toHaveLength(700));
  });
});
