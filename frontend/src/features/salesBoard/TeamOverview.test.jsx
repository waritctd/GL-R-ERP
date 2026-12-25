import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TeamOverview } from './TeamOverview.jsx';
import { api } from '../../api/index.js';

globalThis.React = React;

vi.mock('../../api/index.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    api: { salesBoard: { teamOverview: vi.fn(), pipelineImport: vi.fn(), pipelineImportTemplateUrl: () => '/t' } },
  };
});

const now = new Date();
const daysAgoIso = (n) => new Date(now.getTime() - n * 86_400_000).toISOString();

const stale = (over) => ({
  ticketId: 1, title: 'ดีล', customerName: 'ลูกค้า', projectName: null, ownerId: 6, ownerName: 'คุณสมหมาย ขายดี',
  salesStage: 'QUOTE_OWNER', repCode: 'S3', boardColumn: 3, value: null, designerName: null, winProbability: 40,
  expectedQuarter: null, lastTouchedAt: daysAgoIso(20), daysQuiet: 20, quiet: true, ...over,
});

const fixture = {
  quietDays: 14,
  quarterStats: {
    quarter: '2026-Q4', delivered: { count: 4, value: 2500000 }, lost: { count: 1, value: 0 },
    previousQuarter: '2026-Q3', previousDelivered: { count: 6, value: 900000 }, previousLost: { count: 2, value: 10 },
  },
  reps: [
    { employeeId: 7, name: 'คุณวิภา ใจดี', openDeals: 17, openValue: 31200000, quietDeals: 0, lastUpdateAt: now.toISOString() },
    { employeeId: 6, name: 'คุณสมหมาย ขายดี', openDeals: 14, openValue: 18600000, quietDeals: 3, lastUpdateAt: daysAgoIso(1) },
    { employeeId: 9, name: 'คุณกมล รุ่งเรือง', openDeals: 11, openValue: 0, quietDeals: 3, lastUpdateAt: daysAgoIso(6) },
  ],
  stale: [
    stale({ ticketId: 41, title: 'Etihad Lounge', ownerName: 'คุณกมล รุ่งเรือง', value: 1880000, daysQuiet: 41 }),
    stale({ ticketId: 42, title: 'สยามพารากอน', value: 1240000, daysQuiet: 27 }),
    stale({ ticketId: 43, title: 'Central Ladprao', value: null, daysQuiet: 19 }),
  ],
};

function renderTeam(props = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter><TeamOverview {...props} /></MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('TeamOverview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.salesBoard.teamOverview.mockResolvedValue(fixture);
  });

  it('heads the section ภาพรวมทีมขาย with the two tiles from the served numbers', async () => {
    renderTeam();

    expect(screen.getByRole('heading', { name: 'ภาพรวมทีมขาย' })).toBeTruthy();
    // spec 0035: the read names a quarter, and the two quarter tiles compare with the quarter before
    expect(api.salesBoard.teamOverview).toHaveBeenCalledWith({ quarter: expect.stringMatching(/^\d{4}-Q[1-4]$/) });
    const delivered = await screen.findByTestId('tile-delivered');
    expect(within(delivered).getByText('4 งาน')).toBeTruthy();
    expect(within(delivered).getByText('฿2,500,000 · Q3/69 6 งาน')).toBeTruthy();
    expect(within(screen.getByTestId('tile-lost')).getByText('Q3/69 2 งาน')).toBeTruthy();

    const held = await screen.findByTestId('tile-held');
    expect(within(held).getByText(/^งานที่ถืออยู่ Q\d\/\d\d$/)).toBeTruthy();
    expect(within(held).getByText('42 งาน')).toBeTruthy();
    expect(within(held).getByText('มูลค่า ฿49,800,000')).toBeTruthy();
    const quiet = screen.getByTestId('tile-quiet');
    expect(within(quiet).getByText('งานเงียบเกิน 14 วัน')).toBeTruthy();
    expect(within(quiet).getByText('6 งาน')).toBeTruthy();
  });

  it('has one table row per rep, with counts, th-TH baht and last update; a name opens that rep\'s deals', async () => {
    renderTeam();

    const table = await screen.findByRole('table');
    const headers = within(table).getAllByRole('columnheader').map((th) => th.textContent);
    expect(headers).toEqual(['พนักงานขาย', 'งาน', 'มูลค่า', 'งานเงียบ', 'คาดรับเดือนนี้', 'รับแล้ว', 'เข้าพบสัปดาห์นี้',
      'อัปเดตล่าสุด']);
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    const somMai = rows[1];
    expect(within(somMai).getByText('คุณสมหมาย ขายดี')).toBeTruthy();
    expect(within(somMai).getByText('14')).toBeTruthy();
    expect(within(somMai).getByText('฿18,600,000')).toBeTruthy();
    expect(within(somMai).getByText('3 งาน')).toBeTruthy();
    expect(within(somMai).getByText('เมื่อวาน')).toBeTruthy();
    expect(within(rows[0]).getByText('ไม่มี')).toBeTruthy();
    expect(within(rows[0]).getByText('วันนี้')).toBeTruthy();
    // The deal list's existing ?owner= filter (TicketListPage) — the plan assumed none existed.
    expect(within(somMai).getByRole('link', { name: 'คุณสมหมาย ขายดี' }).getAttribute('href')).toBe('/tickets?owner=6');
  });
});

describe('TeamOverview — review fixes (M1 currency, role label)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps a non-THB value out of the ฿ figures and shows it with its currency', async () => {
    api.salesBoard.teamOverview.mockResolvedValue({
      quietDays: 14,
      reps: [{ employeeId: 6, name: 'คุณสมหมาย ขายดี', role: 'sales', openDeals: 2, openValue: 2000,
        otherCurrencyValues: { USD: 1000 }, quietDeals: 1, lastUpdateAt: now.toISOString() }],
      stale: [stale({ ticketId: 71, title: 'Dubai Lounge', value: 1000, currency: 'USD', daysQuiet: 30 })],
    });
    renderTeam();

    const held = await screen.findByTestId('tile-held');
    expect(within(held).getByText('มูลค่า ฿2,000 + USD 1,000')).toBeTruthy();
    const row = within(screen.getByRole('table')).getAllByRole('row')[1];
    expect(within(row).getByText('฿2,000 + USD 1,000')).toBeTruthy();
    const item = within(screen.getByTestId('team-stale')).getAllByRole('listitem')[0];
    expect(within(item).getByText('USD 1,000')).toBeTruthy();
  });
});
