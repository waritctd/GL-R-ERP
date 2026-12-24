import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const stock = vi.hoisted(() => ({ models: vi.fn(), model: vi.fn(), movements: vi.fn() }));
vi.mock('../../api/index.js', () => ({ api: { stock } }));

const { StockPage } = await import('./StockPage.jsx');

const MODEL = { id: 1, brand: 'Aurora', code: 'TL-1', name: 'กระเบื้อง A', sizeLabel: '60x60', onHand: 52, onHandSqm: 18.7, onHandBoxes: 13, counted: false, negative: true, lastChangedAt: '2026-12-23T18:30:00Z' };
const BARE = { ...MODEL, id: 2, code: '', name: 'กระเบื้อง ไม่มีรหัส', onHand: 0, onHandSqm: null, onHandBoxes: null, negative: false, lastChangedAt: null };
const row = (id, extra) => ({ id, type: 'DELIVERY', place: 'โกดัง ก', change: -20, after: -8, occurredOn: '2026-12-24', recordedAt: '2026-12-24T04:05:00Z', who: 'พนักงาน ข', reason: null, ...extra });

function show() {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><StockPage /></MemoryRouter></QueryClientProvider>);
}

describe('StockPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    stock.models.mockImplementation(async ({ page }) => ({ items: page ? [BARE] : [MODEL], page, size: 1, total: 2 }));
    stock.model.mockResolvedValue({ model: { model: MODEL, pcsPerSqm: 2.78, pcsPerBox: 4, places: [{ name: 'โกดัง ก', kind: 'WAREHOUSE', qty: -8 }, { name: 'โกดัง ข', kind: 'WAREHOUSE', qty: 60 }] } });
    // The second row was keyed the day after it happened.
    stock.movements.mockResolvedValue({ items: [row(9), row(8, { type: 'OPENING', change: 12, after: 12, occurredOn: '2026-12-20', reason: 'file.xlsx' })], page: 0, size: 10, total: 2 });
  });

  it('opens a model to its places and history, and warns about the place below zero', async () => {
    show();
    const card = await screen.findByRole('button', { name: /เปิดรายละเอียด TL-1/ });
    expect(screen.getByText('ยังไม่นับ')).toBeTruthy();
    expect(within(card).getByText('ยอดติดลบ')).toBeTruthy();
    fireEvent.click(card);
    expect(await screen.findByText('โกดัง ก จ่ายออกมากกว่ายอดที่ระบบมี ต้องตรวจของจริง')).toBeTruthy();
    expect(screen.getByText('2.78 แผ่น/ตร.ม. · 4 แผ่น/กล่อง')).toBeTruthy();
    expect(await screen.findByText('24 ธ.ค. 2569 11:05 น. · พนักงาน ข')).toBeTruthy();
    expect(screen.getByText('20 ธ.ค. 2569 · จากไฟล์ Excel · พนักงาน ข')).toBeTruthy();
    expect(screen.getByText('เหลือ – 8')).toBeTruthy();
  });

  it('loads the next models, shows no converted number without a rate, and searches', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'แสดงเพิ่ม' }));
    const bare = await screen.findByRole('button', { name: /กระเบื้อง ไม่มีรหัส 0 แผ่น/ });
    expect(within(bare).queryByText(/ตร\.ม\.|กล่อง/)).toBeNull();
    expect(screen.getByText('แสดง 2 จาก 2 รุ่น')).toBeTruthy();
    stock.models.mockResolvedValue({ items: [], page: 0, size: 50, total: 0 });
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'xyz' } });
    expect(await screen.findByText('ไม่พบรุ่นที่ตรงกับ “xyz”')).toBeTruthy();
    await waitFor(() => expect(stock.models).toHaveBeenLastCalledWith({ q: 'xyz', page: 0 }));
  });
});
