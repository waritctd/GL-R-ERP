import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../api/index.js';
import { WarehouseHome } from './WarehouseHome.jsx';

globalThis.React = React;

vi.mock('../../api/index.js', async (importOriginal) => ({
  ...(await importOriginal()),
  api: {
    deliveryTrips: { outbound: vi.fn() },
    deliveryRequests: { shipStatuses: vi.fn().mockResolvedValue({ statuses: [] }) },
  },
}));

// A bell link opened while the screen is already showing: the address changes from outside.
function BellLink() {
  const navigate = useNavigate();
  return <button type="button" onClick={() => navigate('/fulfilment?leg=out&q=IV2612-0001')}>bell</button>;
}

afterEach(cleanup);

describe('WarehouseHome', () => {
  it('follows ?q= when the address changes from outside, and keeps the filter past the search debounce', async () => {
    api.deliveryTrips.outbound.mockResolvedValue({ items: [], total: 0, counts: { all: 0, queue: 0, delivered: 0 } });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/fulfilment?leg=out']}><WarehouseHome readOnly /><BellLink /></MemoryRouter>
      </QueryClientProvider>,
    );
    const box = await screen.findByRole('searchbox');
    expect(box.value).toBe('');
    fireEvent.click(screen.getByText('bell'));
    await waitFor(() => expect(screen.getByRole('searchbox').value).toBe('IV2612-0001'));
    await new Promise((r) => setTimeout(r, 450)); // past the 300 ms debounce: the old empty box must not wipe the filter
    expect(screen.getByRole('searchbox').value).toBe('IV2612-0001');
    expect(api.deliveryTrips.outbound).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'IV2612-0001' }));
  });
});
