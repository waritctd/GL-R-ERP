import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route } from 'react-router-dom';
import { api } from '../api/index.js';
import { ErrorBoundary } from '../components/common/ErrorBoundary.jsx';
import { AppRoutes } from './AppRoutes.jsx';
import { installErrorReporter, reportClientError } from './errorReporter.js';

globalThis.React = React;

vi.mock('../api/index.js', () => ({ api: { clientErrors: { report: vi.fn() } } }));

const offline = Object.assign(new Error('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้'), { status: 0 });
const sent = () => api.clientErrors.report.mock.calls.map(([payload]) => payload);

/** Each test throws its own message: the reporter remembers an error for as long as the page is loaded. */
function Crash({ message }) {
  throw new TypeError(message);
}

installErrorReporter();

describe('error reporter', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    api.clientErrors.report.mockReset().mockResolvedValue({ id: 4821 });
    window.history.replaceState(null, '', '/tickets/1284?tab=pay');
  });
  afterEach(() => vi.restoreAllMocks());

  it('a crashed page is reported once, under its route pattern, and shows the reference with a link to say more', async () => {
    const page = (
      <MemoryRouter initialEntries={['/tickets/1284']}>
        <AppRoutes>
          <Route path="/tickets/:id" element={<ErrorBoundary><Crash message="crash one" /></ErrorBoundary>} />
        </AppRoutes>
      </MemoryRouter>
    );
    render(page).unmount();
    render(page);

    expect((await screen.findByRole('status')).textContent).toContain('ส่งรายงานให้ผู้ดูแลระบบแล้วรหัสอ้างอิง ER-4821');
    expect(screen.getByRole('link', { name: 'เล่าเพิ่ม' }).getAttribute('href'))
      .toBe('/whats-new?tab=feedback&report=4821&page=%2Ftickets%2F1284');
    expect(screen.getByRole('button', { name: 'ลองใหม่' })).toBeTruthy();
    expect(sent()).toEqual([expect.objectContaining({
      level: 'ERROR', type: 'TypeError', message: 'crash one', route: '/tickets/:id', pagePath: '/tickets/1284',
    })]);
  });

  it('a report that cannot be sent says so, and goes out when the browser is back online', async () => {
    api.clientErrors.report.mockRejectedValueOnce(offline);
    render(<ErrorBoundary><Crash message="crash offline" /></ErrorBoundary>);

    expect(await screen.findByText('ยังส่งรายงานไม่ได้ จะส่งให้เมื่อเชื่อมต่อได้')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'เล่าเพิ่ม' })).toBeNull();

    act(() => { window.dispatchEvent(new Event('online')); });
    expect(await screen.findByText('ER-4821')).toBeTruthy();
    expect(sent()).toHaveLength(2);
  });

  it('makes no promise when the server refuses the report', async () => {
    api.clientErrors.report.mockRejectedValueOnce(Object.assign(new Error('อ่านอย่างเดียว'), { status: 403 }));
    await act(async () => { render(<ErrorBoundary><Crash message="crash refused" /></ErrorBoundary>); });
    expect(screen.getByText('โหลดหน้านี้ไม่สำเร็จ')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('a refused report is sent again when the error comes back, but not within a minute', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    api.clientErrors.report.mockResolvedValueOnce({ id: null });
    const error = new Error('refused, then again');
    await act(async () => { reportClientError(error); });
    reportClientError(error);
    expect(sent()).toHaveLength(1);

    now.mockReturnValue(1_060_000);
    await act(async () => { reportClientError(error); });
    expect(sent()).toHaveLength(2);
  });

  it('silent errors: each is sent once, a lost page file is a warning, and noise is left out', () => {
    const silent = new Error('silent one');
    window.dispatchEvent(new ErrorEvent('error', { error: silent, message: silent.message }));
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: silent }));
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), {
      reason: new TypeError('Failed to fetch dynamically imported module: https://glr.example/assets/Leave-A1.js'),
    }));
    window.dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop completed with undelivered notifications.' }));
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: new DOMException('cancelled', 'AbortError') }));

    expect(sent().map(({ level, type }) => [level, type])).toEqual([['ERROR', 'Error'], ['WARN', 'ChunkLoadError']]);
  });

  it('never throws, whatever was thrown', () => {
    for (const thrown of [undefined, null, 'text', Object.create(null), { message: 'x', get stack() { throw new Error('no'); } }]) {
      expect(() => reportClientError(thrown)).not.toThrow();
    }
  });
});
