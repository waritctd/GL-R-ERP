import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QuotationEditorPage } from './QuotationEditorPage.jsx';

globalThis.React = React;

// Phone (M23): "add item" opens a sheet; adding keeps the row as a summary line, cancelling discards it.
describe('quotation editor phone add-item sheet', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('adds through the sheet, reopens the row, and discards a cancelled one', async () => {
    vi.stubGlobal('matchMedia', (query) => ({ matches: query.includes('max-width'), addEventListener() {}, removeEventListener() {} }));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/quotations/new']}>
          <Routes>
            <Route path="/quotations/new" element={<QuotationEditorPage user={{ id: 6, name: 'เซลส์ ทดสอบ', role: 'sales' }} showToast={vi.fn()} />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const add = () => fireEvent.click(screen.getByRole('button', { name: /เพิ่มรายการในตำแหน่งนี้/ }));
    await screen.findByRole('button', { name: /เพิ่มรายการในตำแหน่งนี้/ });
    expect(screen.queryByLabelText(/^รุ่น/)).toBeNull();

    add();
    const sheet = screen.getByRole('dialog', { name: 'เพิ่มรายการสินค้า' });
    fireEvent.change(within(sheet).getByLabelText(/^รุ่น/), { target: { value: 'Forest Brown' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'เพิ่มรายการ' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Forest Brown/ }));
    expect(screen.getByRole('dialog', { name: 'แก้ไขรายการสินค้า' })).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'เสร็จสิ้น' }));

    add();
    fireEvent.click(screen.getByRole('button', { name: 'ยกเลิก' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelectorAll('[data-open-item]')).toHaveLength(1);
  });
});
