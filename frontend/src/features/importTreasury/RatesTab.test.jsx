import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RatesTab } from './RatesTab.jsx';
import { api } from '../../api/index.js';
import { addDaysIso, bangkokTodayIso } from '../../utils/format.js';

globalThis.React = React;

vi.mock('../../api/index.js', async (importOriginal) => ({
  ...(await importOriginal()),
  api: { importTreasury: { fxRates: vi.fn(), saveFxRate: vi.fn(), readFxRatesNow: vi.fn() } },
}));

// Dates follow the Bangkok day: RatesTab marks any rate older than today as stale.
const today = bangkokTodayIso();
const yesterday = addDaysIso(today, -1);

const data = {
  today: [{ bank: 'UOB', currency: 'USD', rateDate: today, buyingTt: 33.9, sellingTt: 34.2, source: 'WEB', readAt: `${today}T02:05:00Z`, previousSellingTt: 34.3, change: -0.1 }],
  series: [
    { bank: 'UOB', currency: 'USD', points: [{ date: yesterday, sellingTt: 34.3 }, { date: today, sellingTt: 34.2 }] },
    { bank: 'KBANK', currency: 'USD', points: [] },
  ],
  lastFailure: { KBANK: null, UOB: null },
  autoBanks: ['UOB'],
};

function show(canWrite) {
  api.importTreasury.fxRates.mockResolvedValue(data);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><RatesTab canWrite={canWrite} showToast={vi.fn()} /></QueryClientProvider>);
}

describe('RatesTab', () => {
  afterEach(cleanup);

  it('shows today, the KBank manual note and a chart line for two points; import gets the form', async () => {
    show(true);
    expect((await screen.findByTestId('fx-selling-UOB-USD')).textContent).toBe('34.2000');
    expect(screen.getByTestId('fx-change-UOB-USD').textContent).toContain('▼');
    expect(screen.getByTestId('fx-manual-KBANK').textContent).toContain('ต้องกรอกเอง');
    expect(screen.queryByTestId('fx-manual-UOB')).toBeNull();
    expect(screen.getByTestId('fx-line-USD-UOB').getAttribute('d')).toMatch(/^M.*L/);
    expect(screen.getByTestId('fx-chart-empty-EUR')).toBeTruthy();
    expect(screen.queryByTestId('fx-form')).toBeNull();
    fireEvent.click(screen.getByTestId('fx-type'));
    expect(screen.getByTestId('fx-form')).toBeTruthy();
  });

  it('hides the form and read-now from a read-only user', async () => {
    show(false);
    await screen.findByTestId('fx-selling-UOB-USD');
    expect(screen.queryByTestId('fx-type')).toBeNull();
    expect(screen.queryByTestId('fx-read-now')).toBeNull();
  });
});
