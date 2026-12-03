import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { api } from '../../api/index.js';
import { DealWaiverCard } from './DealWaiverCard.jsx';

vi.mock('../../api/index.js', () => ({
  api: { tickets: { getDepositWaiver: vi.fn(), decideDepositWaiver: vi.fn() } },
}));

describe('DealWaiverCard', () => {
  it('a refused decision closes the dialog, so a newer request is read before it is decided', async () => {
    api.tickets.getDepositWaiver
      .mockResolvedValueOnce({ request: { id: 1, status: 'PENDING', reason: 'R1' } })
      .mockResolvedValue({ request: { id: 2, status: 'PENDING', reason: 'R2' } });
    api.tickets.decideDepositWaiver.mockRejectedValue(new Error('คำขอเปลี่ยนไปแล้ว'));
    const showToast = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DealWaiverCard ticketId={5} availableActions={[{ action: 'DECIDE_DEPOSIT_WAIVER' }]} onUpdated={vi.fn()} showToast={showToast} />
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'อนุมัติไม่เก็บมัดจำ' }));
    fireEvent.click(screen.getByRole('button', { name: 'อนุมัติ' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'อนุมัติ' })).toBeNull());
    expect(api.tickets.decideDepositWaiver).toHaveBeenCalledWith(5, expect.objectContaining({ requestId: 1 }));
    expect(showToast).toHaveBeenCalledWith('error', 'คำขอเปลี่ยนไปแล้ว');

    // The refresh now shows R2: it is on screen before it can be decided, and the retry names it.
    await screen.findByText(/R2/);
    fireEvent.click(screen.getByRole('button', { name: 'อนุมัติไม่เก็บมัดจำ' }));
    fireEvent.click(screen.getByRole('button', { name: 'อนุมัติ' }));
    await waitFor(() => expect(api.tickets.decideDepositWaiver).toHaveBeenLastCalledWith(5, expect.objectContaining({ requestId: 2 })));
  });
});
