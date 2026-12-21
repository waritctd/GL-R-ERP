import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    const onError = vi.fn();
    render(<QueryClientProvider client={new QueryClient()}><ExpressDocuments deal={{ id: 1, documents }} onError={onError} /></QueryClientProvider>);
    for (const name of ['slip-ok.png', 'DEMO-DN', 'tax.pdf', 'proof.jpg']) expect(await screen.findByText(name)).toBeTruthy();
    for (const name of ['slip-bad.png', 'DEMO-DRAFT', 'memo.pdf']) expect(screen.queryByText(name)).toBeNull();

    // ดาวน์โหลดทั้งหมด: one zip holding every listed file, each fetched from its own endpoint.
    const fetched = vi.fn(async () => ({ ok: true, blob: async () => new Blob(['x'], { type: 'application/pdf' }) }));
    vi.stubGlobal('fetch', fetched);
    let zip;
    URL.createObjectURL = vi.fn((blob) => { zip = blob; return 'blob:zip'; });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: 'ดาวน์โหลดทั้งหมด (4)' }));
    await waitFor(() => expect(zip?.type).toBe('application/zip'));
    expect(fetched).toHaveBeenCalledTimes(4);
    const text = new TextDecoder().decode(await zip.arrayBuffer());
    for (const name of ['slip-ok.pdf', 'DEMO-DN.pdf', 'tax.pdf', 'proof.pdf']) expect(text).toContain(name);

    // One refused file fails the whole set, so no incomplete zip is saved.
    URL.createObjectURL.mockClear();
    fetched.mockResolvedValue({ ok: false, json: async () => ({ message: 'ไม่มีสิทธิ์' }) });
    fireEvent.click(screen.getByRole('button', { name: 'ดาวน์โหลดทั้งหมด (4)' }));
    await waitFor(() => expect(onError).toHaveBeenLastCalledWith('ไม่มีสิทธิ์'));
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
});
