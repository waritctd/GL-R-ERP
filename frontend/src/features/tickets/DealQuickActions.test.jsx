import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DealQuickActions } from './DealQuickActions.jsx';

globalThis.React = React;

vi.mock('../../api/index.js', async (importOriginal) => ({
  ...(await importOriginal()),
  api: { tickets: { addActivity: vi.fn() }, salesVisits: { create: vi.fn() } },
}));

const deal = { ticketId: 701, title: 'โครงการบ้านสวน', customerName: 'ลูกค้า', designerName: '' };

function renderActions(props) {
  const client = new QueryClient();
  return render(
    <QueryClientProvider client={client}>
      <DealQuickActions deal={deal} showToast={vi.fn()} {...props} />
    </QueryClientProvider>,
  );
}

// ส่งตัวอย่าง moved to the ⋯ menu (the page gates it by canLogCall too); the row keeps only โทรแล้ว and นัดเข้าพบ, gated as before (TicketService#addActivity's requireDealOwnership). The page-level tests could not catch a button
// shown without it, because the whole row disappears when neither gate holds; here นัดเข้าพบ keeps the row on screen.
describe('DealQuickActions — gates', () => {
  it('wrong way round: without canLogCall there is no โทรแล้ว, even while นัดเข้าพบ shows', () => {
    renderActions({ canLogCall: false, canPlanVisit: true });
    expect(screen.getByRole('button', { name: 'นัดเข้าพบ' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'โทรแล้ว' })).toBeNull();
  });

  it('with canLogCall โทรแล้ว shows and ส่งตัวอย่าง no longer does', () => {
    renderActions({ canLogCall: true, canPlanVisit: true });
    expect(screen.queryByRole('button', { name: 'ส่งตัวอย่าง' })).toBeNull();
    expect(screen.getByRole('button', { name: 'โทรแล้ว' })).toBeTruthy();
  });
});
