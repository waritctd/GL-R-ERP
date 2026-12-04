import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { api } from '../../api/index.js';
import { ExpressDocuments } from './ExpressDocuments.jsx';

describe('ExpressDocuments', () => {
  it('lists usable slips, issued documents and delivery proof, and leaves out drafts and returned slips', async () => {
    vi.spyOn(api.paymentSlips, 'list').mockResolvedValue({ slips: [
      { id: 1, status: 'CONFIRMED', fileName: 'slip-ok.png' }, { id: 2, status: 'RETURNED', fileName: 'slip-bad.png' }] });
    vi.spyOn(api.attachments, 'list').mockResolvedValue({ attachments: [
      { id: 3, attachType: 'DELIVERY_PROOF', fileName: 'proof.jpg' }, { id: 4, attachType: 'OTHER', fileName: 'memo.pdf' }] });
    const documents = {
      depositNotices: [{ id: 5, status: 'ISSUED', docNumber: 'DEMO-DN', downloadPath: '/api/x' }, { id: 6, status: 'DRAFT', docNumber: 'DEMO-DRAFT' }],
      remainingInvoices: [], taxInvoices: [{ id: 7, fileName: 'tax.pdf', downloadPath: '/api/y' }], purchaseOrders: [],
    };
    render(<QueryClientProvider client={new QueryClient()}><ExpressDocuments deal={{ id: 1, documents }} /></QueryClientProvider>);
    for (const name of ['slip-ok.png', 'DEMO-DN', 'tax.pdf', 'proof.jpg']) expect(await screen.findByText(name)).toBeTruthy();
    for (const name of ['slip-bad.png', 'DEMO-DRAFT', 'memo.pdf']) expect(screen.queryByText(name)).toBeNull();
  });
});
