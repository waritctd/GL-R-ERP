import { useSyncExternalStore } from 'react';
import { matchRoutes } from 'react-router-dom';
import { api } from '../api/index.js';
import { APP_VERSION } from './version.js';

// Sends the errors of this browser tab to POST /api/client-errors (ClientErrorService), which cleans them and keeps
// them for the admin. Nothing here may throw or log: a reporter that fails must not become the next error.

const MAX_REPORTS = 50; // per page load; the server has its own limit per person
const MAX_RETRIES = 6;
const FIRST_RETRY_MS = 30_000;
const RESEND_REFUSED_MS = 60_000; // not at once: an error that repeats on every render must not become a request loop
const NOTHING = { status: 'none' };

// A page's file that is gone after a deploy, or did not load on a bad connection, in the words of each browser.
const CHUNK_FAILED = /dynamically imported module|importing a module script failed|unable to preload css|valid javascript mime type/i;

const reports = new Map(); // one entry per different error since the page was loaded
const listeners = new Set();
let routes = [];

/** The route table, so a report can name the matched pattern (/tickets/:id) instead of the address. */
export function rememberRoutes(next) {
  routes = next;
}

function matchedRoute() {
  return matchRoutes(routes, window.location.pathname)?.map(({ route }) => route.path).filter(Boolean).at(-1) ?? null;
}

function setState(report, state) {
  report.state = state;
  if (state === NOTHING) report.refusedAt = Date.now(); // the next time it happens, it may be sent again
  listeners.forEach((listener) => listener());
}

async function send(report) {
  if (report.busy) return;
  report.busy = true;
  try {
    const { id } = await api.clientErrors.report(report.payload);
    setState(report, id ? { status: 'sent', id, pagePath: report.payload.pagePath } : NOTHING);
  } catch (error) {
    // No answer or a server that is down: try again. Any other answer (signed out, view-as) will not change.
    const canRetry = error?.status === 0 || error?.status >= 500;
    setState(report, canRetry ? { status: 'waiting' } : NOTHING);
    if (canRetry && report.retries < MAX_RETRIES) {
      setTimeout(() => retry(report), FIRST_RETRY_MS * 2 ** report.retries);
      report.retries += 1;
    }
  } finally {
    report.busy = false;
  }
}

function retry(report) {
  if (report.state.status === 'waiting') send(report);
}

/** Errors nobody can act on: a cancelled request, a harmless browser notice, and code that is not ours. */
function isNoise({ type, message, stack }) {
  return type === 'AbortError'
    || message.startsWith('ResizeObserver loop')
    || (message.startsWith('Script error') && !stack)
    || (/-extension:\/\//.test(stack) && !stack.includes(window.location.origin));
}

/**
 * Reports one error, once per page load: the same error on the same page gives the first report back, unless that one
 * was refused a minute or more ago. Returns the
 * report for `useErrorReport`, or null when there is nothing to send.
 */
export function reportClientError(error) {
  try {
    const isError = typeof error?.message === 'string';
    const message = isError ? error.message : String(error);
    const stack = isError && typeof error.stack === 'string' ? error.stack : '';
    const chunkFailed = CHUNK_FAILED.test(message);
    const type = chunkFailed ? 'ChunkLoadError' : (isError && error.name) || 'NonError';
    if (isNoise({ type, message, stack })) return null;

    const pagePath = window.location.pathname;
    const key = [type, message, pagePath, stack.slice(0, 500)].join('\n');
    const known = reports.get(key);
    if (known && !(Date.now() - known.refusedAt >= RESEND_REFUSED_MS)) return known;
    if (!known && reports.size >= MAX_REPORTS) return null;

    const report = {
      payload: {
        // A refused or failed request that no screen handled is not a bug by itself, and the server logs its own errors.
        level: chunkFailed || type === 'ApiError' ? 'WARN' : 'ERROR',
        type,
        message: message.slice(0, 2000),
        stack: stack.slice(0, 10_000),
        route: matchedRoute(),
        pagePath,
        userAgent: navigator.userAgent,
        viewport: `${window.innerWidth}x${window.innerHeight}`,
        appVersion: APP_VERSION,
      },
      state: { status: 'sending' },
      busy: false,
      retries: 0,
    };
    reports.set(key, report);
    send(report);
    return report;
  } catch {
    return null;
  }
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The live state of a report: `{ status: 'sending' | 'sent' | 'waiting' | 'none', id, pagePath }`. */
export function useErrorReport(report) {
  return useSyncExternalStore(subscribe, () => report?.state ?? NOTHING);
}

/** Reports the errors that do not crash the screen, silently. Called once, from main.jsx. */
export function installErrorReporter() {
  window.addEventListener('error', (event) => {
    reportClientError(event.error ?? {
      name: 'Error', message: String(event.message), stack: event.filename ? `@${event.filename}:${event.lineno}:${event.colno}` : '',
    });
  });
  window.addEventListener('unhandledrejection', (event) => { reportClientError(event.reason); });
  window.addEventListener('online', () => reports.forEach(retry));
}
