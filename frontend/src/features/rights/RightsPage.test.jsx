import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RightsPage } from './RightsPage.jsx';
import { historyLines } from './rightsModel.js';
import { api } from '../../api/index.js';

globalThis.React = React;
vi.mock('../../hooks/useIsMobile.js', () => ({ useIsMobile: () => false }));

const cap = (capability, active) => ({ capability, active, grantedAt: active ? '2026-12-01T03:05:00Z' : null, grantedByName: active ? 'ผู้ดูแล' : null, note: null });
const detail = (held) => ({
  employeeId: 7, name: 'คนทดสอบ', position: 'เซลล์',
  capabilities: ['CREATE_QUOTATION', 'MANAGE_ALL_SALES_DOCUMENTS', 'READ_ALL_SALES', 'ISSUE_TAX_INVOICE', 'ISSUE_BILLING_NOTE', 'SEE_SHOWROOM_ORDERS'].map((c) => cap(c, held.includes(c))),
  history: [],
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/settings/rights/7']}>
        <Routes><Route path="/settings/rights/:employeeId" element={<RightsPage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('RightsPage', () => {
  beforeEach(() => {
    api.adminGrants = {
      people: vi.fn().mockResolvedValue([{ employeeId: 7, name: 'คนทดสอบ', position: 'เซลล์', capabilities: ['CREATE_QUOTATION'] }]),
      detail: vi.fn().mockResolvedValue(detail(['CREATE_QUOTATION'])),
      grant: vi.fn().mockResolvedValue(detail(['CREATE_QUOTATION', 'READ_ALL_SALES'])),
      revoke: vi.fn().mockResolvedValue(detail([])),
    };
  });

  it('a switch on gives the right with the note, a switch off removes it', async () => {
    renderPage();
    fireEvent.change(await screen.findByLabelText(/หมายเหตุ/), { target: { value: 'ทำแทนเซลล์' } });
    fireEvent.click(screen.getByRole('switch', { name: 'ดูงานขายทั้งหมด' }));
    await waitFor(() => expect(api.adminGrants.grant).toHaveBeenCalledWith(7, { capabilities: ['READ_ALL_SALES'], note: 'ทำแทนเซลล์' }));
    fireEvent.click(screen.getByRole('switch', { name: 'สร้างใบเสนอราคา' }));
    await waitFor(() => expect(api.adminGrants.revoke).toHaveBeenCalledWith(7, 'CREATE_QUOTATION'));
  });

  it('shows the refusal from the server (own rights)', async () => {
    api.adminGrants.grant.mockRejectedValue(Object.assign(new Error('แก้สิทธิ์ของตัวเองไม่ได้'), { status: 403 }));
    renderPage();
    fireEvent.click(await screen.findByRole('switch', { name: 'ดูงานขายทั้งหมด' }));
    expect((await screen.findByRole('alert')).textContent).toBe('แก้สิทธิ์ของตัวเองไม่ได้');
  });

  it('folds one give of the set into one history line', () => {
    const at = '2026-12-01T03:05:00Z';
    const rows = ['MANAGE_ALL_SALES_DOCUMENTS', 'READ_ALL_SALES', 'ISSUE_TAX_INVOICE', 'ISSUE_BILLING_NOTE']
      .map((capability) => ({ capability, action: 'GRANTED', at, byName: 'ผู้ดูแล', note: null }));
    const lines = historyLines([...rows, { capability: 'CREATE_QUOTATION', action: 'REVOKED', at: '2026-11-20T09:12:00Z', byName: 'ผู้ดูแล', note: null }]);
    expect(lines.map((l) => l.title)).toEqual(['ให้ชุด ดูแลงานขายทั้งหมด', 'ถอนสิทธิ์ สร้างใบเสนอราคา']);
  });
});
