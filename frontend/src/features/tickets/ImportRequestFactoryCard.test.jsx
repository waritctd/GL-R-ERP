import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ImportRequestFactoryCard } from './ImportRequestFactoryCard.jsx';

globalThis.React = React;

const correctCode = vi.hoisted(() => vi.fn());
vi.mock('../../api/index.js', () => ({ api: { storedImportRequests: { correctCode }, catalog: { codes: () => Promise.resolve({ items: [] }) } } }));

const issued = {
  id: 41, ticketId: 701, factoryName: 'Equipe', status: 'ISSUED', version: 1, docNumber: 'IR-2026-0041',
  importStep: 'IN_TRANSIT', importStepAt: '2026-11-06T00:00:00Z', items: [], lines: [],
};

function renderCard(props) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ImportRequestFactoryCard
        ticketId={701} canFullWrite={false} canFooterWrite={false} canSetLeadTime={false} canEmailWrite={false}
        showToast={vi.fn()} {...props}
      />
    </QueryClientProvider>,
  );
}

// Fix round 1 (rulings 7 and 9): the card is shared with import's own ImportDealPage, which is not in the deal-page
// slice. Its wording there stays as it was, and the "ดูอย่างเดียว" chip is the deal page's opt-in, shown only on a
// card that offers this viewer nothing to edit.
describe('ImportRequestFactoryCard — what the deal page changed stays on the deal page', () => {
  it('the deal page: ดูอย่างเดียว on an issued card that offers this viewer no edit', () => {
    renderCard({ row: issued, showReadOnlyChip: true });
    expect(screen.getByText('ดูอย่างเดียว')).toBeTruthy();
  });

  it('an IR line on no deal line says so on a RECEIVED IR: import gets the link button, the rep only the notice', () => {
    const row = { ...issued, importStep: 'RECEIVED', items: [{ id: 5, code: 'LOOSE', size: '20x20', qty: 10, unit: 'แผ่น', ticketItemId: null }] };
    const { unmount } = renderCard({ row, canSetLeadTime: true });
    expect(screen.getByTestId('ir-link-5')).toBeTruthy();
    expect(screen.queryByTestId('ir-close-out-5')).toBeNull(); // closing out is not switched on
    unmount();
    renderCard({ row });
    expect(screen.queryByTestId('ir-link-5')).toBeNull();
    expect(screen.getByTestId('ir-unlinked-5').textContent).toContain('ติดต่อฝ่ายนำเข้าหรือผู้ดูแลระบบ');
  });

  it('KC1: import types the missing code in place and is told when a hand-edited email still has the old one; the rep only reads', async () => {
    const row = { ...issued, importStep: 'RECEIVED', emailSentAt: null, items: [
      { id: 5, code: 'รุ่น A', codeMissing: true, brand: 'แบรนด์', model: 'รุ่น A', qty: 10, unit: 'แผ่น', ticketItemId: 1 },
      { id: 6, color: 'เทา', texture: 'ด้าน', size: '60x60', note: 'ลายต่อเนื่อง', code: 'NEW-6', previousCode: 'OLD-6', codeChangedByName: 'นำเข้า ทดสอบ', codeChangedAt: '2026-12-21T03:42:00Z', qty: 1, ticketItemId: 2 },
    ] };
    const { unmount } = renderCard({ row });
    expect(screen.getByTestId('ir-code-cell-5').textContent).toContain('ในใบพิมพ์ชื่อรุ่นแทน: รุ่น A');
    expect(screen.getByTestId('ir-code-cell-6').textContent).toContain('แก้จาก OLD-6 · นำเข้า ทดสอบ · 21 ธ.ค. 2569 10:42');
    expect(screen.getByText('เทา · ด้าน · 60x60 · ลายต่อเนื่อง')).not.toBeNull();
    expect(screen.queryByTestId('ir-code-edit-5')).toBeNull();
    unmount();

    const showToast = vi.fn();
    correctCode.mockResolvedValue({ emailUpdated: false });
    renderCard({ row, canSetLeadTime: true, showToast });
    fireEvent.click(screen.getByTestId('ir-code-edit-5'));
    expect(screen.getByTestId('edit-ir-code-input').value).toBe('');
    fireEvent.change(screen.getByTestId('edit-ir-code-input'), { target: { value: ' TST-A ' } });
    fireEvent.click(screen.getByTestId('edit-ir-code-save'));
    await waitFor(() => expect(correctCode).toHaveBeenCalledWith(5, 'TST-A'));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('error', expect.stringContaining('ร่างอีเมลสั่งซื้อเคยถูกแก้เอง')));
  });
});
