import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PhoneDealList } from './PhoneDealList.jsx';

globalThis.React = React;

vi.mock('../../api/index.js', async (importOriginal) => {
  const actual = await importOriginal();
  const { DEAL_STAGE_CATALOG } = await import('../../data/dealStageCatalog.js');
  return { ...actual, api: { meta: { dealStages: vi.fn().mockResolvedValue(DEAL_STAGE_CATALOG) } } };
});

const deal = (ticketId, extra) => ({
  ticketId, title: `งาน ${ticketId}`, orderCodes: [`PR-${ticketId}`], orderCount: 1, salesStage: 'LEAD_APPROACH', value: 1000, ...extra,
});

describe('PhoneDealList (M01)', () => {
  it('opens on ต้องทำ, ทั้งหมด shows every card, and งานเก่า is one row away', () => {
    const deals = [
      deal(1, { quiet: true, daysQuiet: 9, boardColumn: 3 }),
      deal(2, { boardColumn: 5 }),
      deal(3, { boardColumn: 1 }),
    ];
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter><PhoneDealList deals={deals} searchText="" onSearch={() => {}} quarter="2026-Q4" onQuarter={() => {}} olderCount={7} olderHref="/tickets?view=table&older=1" /></MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('phone-deal-1')).toBeTruthy();
    expect(screen.queryByTestId('phone-deal-2')).toBeNull();
    expect(screen.getByText('เงียบ 9 วัน')).toBeTruthy();
    expect(screen.getByRole('group', { name: 'เลือกไตรมาส' }).textContent).toContain('Q4/69');
    expect(screen.queryByRole('button', { name: /รอส่งของ/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /ทั้งหมด/ }));
    expect(screen.getByTestId('phone-deal-2')).toBeTruthy();
    expect(screen.getByTestId('phone-deal-3')).toBeTruthy();
    expect(screen.getByTestId('phone-older-deals').textContent).toContain('งานเก่า 7 งาน');
  });
});
