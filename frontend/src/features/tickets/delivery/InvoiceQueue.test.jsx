import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InvoiceQueue } from './InvoiceQueue.jsx';
import { TaxInvoicesPage } from './TaxInvoicesPage.jsx';

globalThis.React = React;

vi.mock('../../../api/index.js', async (importOriginal) => ({
  ...(await importOriginal()),
  api: {
    deliveryRequests: { awaitingInvoice: vi.fn().mockResolvedValue({ items: [] }), issued: vi.fn().mockResolvedValue({ items: [] }) },
    attachments: { fileUrl: (id) => `/f/${id}` },
  },
}));

describe('InvoiceQueue', () => {
  afterEach(cleanup);
  it('stays on screen for the issuer with a count and a plain empty state', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}><MemoryRouter><InvoiceQueue /></MemoryRouter></QueryClientProvider>,
    );
    expect((await screen.findByTestId('invoice-queue-empty')).textContent).toBe('ไม่มีคำขอออกใบกำกับภาษีที่รอดำเนินการ');
    expect(screen.getByRole('heading', { name: 'รอคุณออกใบกำกับ (0)' })).toBeTruthy();
  });

  it('read-only (account without the grant): no issued tab, nothing to act on', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}><MemoryRouter><TaxInvoicesPage user={{ role: 'account' }} /></MemoryRouter></QueryClientProvider>,
    );
    await screen.findByTestId('invoice-queue-empty');
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.getByRole('heading', { name: 'รอออกใบกำกับ (0)' })).toBeTruthy();
  });
});
