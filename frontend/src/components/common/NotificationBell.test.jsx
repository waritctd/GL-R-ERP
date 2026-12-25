import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationBell } from './NotificationBell.jsx';
import { api } from '../../api/index.js';

globalThis.React = React;

vi.mock('../../api/index.js', () => ({
  api: {
    notifications: {
      list: vi.fn(),
      markRead: vi.fn(),
    },
  },
}));

function renderBell(onNavigate = vi.fn()) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <NotificationBell onNavigate={onNavigate} />
    </QueryClientProvider>,
  );
}

describe('NotificationBell', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.notifications.list.mockResolvedValue({
      notifications: [
        { id: 1, type: 'PRICING_REQUEST_SUBMITTED', message: 'คำขอราคาถูกอนุมัติ', read: false, createdAt: new Date().toISOString(), link: '/tickets/1' },
        { id: 2, message: 'ออกใบแจ้งยอดมัดจำแล้ว', read: true, createdAt: new Date().toISOString(), link: null },
      ],
    });
    api.notifications.markRead.mockResolvedValue({});
  });

  it('renders items and the unread badge from a mocked api.notifications.list', async () => {
    renderBell();

    fireEvent.click(await screen.findByRole('button', { name: /การแจ้งเตือน/ }));

    expect(await screen.findByText('คำขอราคาถูกอนุมัติ')).not.toBeNull();
    expect(screen.getByText('ออกใบแจ้งยอดมัดจำแล้ว')).not.toBeNull();
    // spec 0035: the number counts ต้องทำ only (an unread notice that asks for a decision).
    expect(screen.getByTestId('bell-count').textContent).toBe('1');
  });

  it('marks an item read and invalidates the shared notifications cache', async () => {
    renderBell();

    fireEvent.click(await screen.findByRole('button', { name: /การแจ้งเตือน/ }));
    const item = await screen.findByText('คำขอราคาถูกอนุมัติ');
    fireEvent.click(item);

    await waitFor(() => expect(api.notifications.markRead).toHaveBeenCalledWith(1));
    // Invalidating queryKeys.notifications() triggers a background refetch — this is the same key the bell polls
    // with refetchInterval, and the key other pages' mutations invalidate to live-update the bell.
    await waitFor(() => expect(api.notifications.list).toHaveBeenCalledTimes(2));
  });

  it('opens a bell link as it is, so the desk shows that one job and no earlier filter rides along', async () => {
    api.notifications.list.mockResolvedValue({
      notifications: [{ id: 3, message: 'ออกใบกำกับภาษี IV9903 แล้ว', read: true, createdAt: new Date().toISOString(), link: '/fulfilment?leg=out&q=IV9903' }],
    });
    const onNavigate = vi.fn();
    window.history.pushState({}, '', '/fulfilment?leg=out&view=DELIVERED&from=2026-12-01&to=2026-12-02');
    renderBell(onNavigate);
    fireEvent.click(await screen.findByRole('button', { name: /การแจ้งเตือน/ }));
    fireEvent.click(await screen.findByText('ออกใบกำกับภาษี IV9903 แล้ว'));
    expect(onNavigate).toHaveBeenCalledWith('/fulfilment?leg=out&q=IV9903');
  });
});
