import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { useAccountTickets } from './accountTickets.js';

vi.mock('../../api/index.js', () => ({ api: { tickets: { list: vi.fn() } } }));

const rows = (from, count) => Array.from({ length: count }, (_, i) => ({ id: from + i }));

// TicketController's paging: 500 a page, `total` counts every row.
const serve = (count) => api.tickets.list.mockImplementation(({ page = 0 } = {}) => Promise.resolve(
  { tickets: rows(page * 500, Math.max(0, Math.min(500, count - page * 500))), page, size: 500, total: count },
));

describe('useAccountTickets', () => {
  // Every write that moves money or closes a job invalidates ['tickets'] or ['tickets', 'list'].
  it.each([[['tickets']], [['tickets', 'list']]])('refetches every page after %j is invalidated, under the shared list keys', async (queryKey) => {
    vi.clearAllMocks();
    serve(600);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }) => React.createElement(QueryClientProvider, { client }, children);
    const { result } = renderHook(() => useAccountTickets(), { wrapper });
    await waitFor(() => expect(result.current.closedPaidQuery.data).toHaveLength(600));
    expect(result.current.scopedQuery.data).toHaveLength(600);
    expect(client.getQueryData(queryKeys.ticketList(''))).toHaveLength(600);

    serve(700);
    await client.invalidateQueries({ queryKey });
    await waitFor(() => expect(result.current.scopedQuery.data).toHaveLength(700));
    await waitFor(() => expect(result.current.closedPaidQuery.data).toHaveLength(700));
  });
});
