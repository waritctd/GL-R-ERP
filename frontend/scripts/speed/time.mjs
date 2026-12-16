#!/usr/bin/env node
// npm run speed:time [-- screen] — times each screen in a real browser against glr_speed, at wifi and phone speed
// (spec 0025). It builds the portal as production does, starts its own backend and preview server, and stops both.
// The output never shows how many rows anything has, and record numbers in addresses read {id}.

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { build } from 'vite';
import { DEMO_PASSWORD, PERSONAS } from '../../e2e-real/helpers/accounts.js';
import { SCREENS } from './screens.mjs';
import { BACKEND_URL, FRONTEND_DIR, PREVIEW_ORIGIN, SPEED_DIR, cleanEnv, psql, requireFreePort, run, safeTarget, startBackend } from './lib.mjs';

const RESULTS_DIR = join(FRONTEND_DIR, 'speed-results');
const SITE_DIR = join(RESULTS_DIR, 'site');
const RUNS = 5;
const GIVE_UP_MS = 60_000;

// Fixed, so numbers stay comparable from run to run. The delay stands in for the real path to the office server.
const SPEEDS = [
  { name: 'wifi', size: 'desktop', target: 1000, delay: 250, down: 50, up: 20, slower: 1, viewport: { width: 1440, height: 900 } },
  { name: 'phone', size: 'phone', target: 2000, delay: 350, down: 10, up: 5, slower: 4, viewport: { width: 390, height: 844 } },
];

const middle = (numbers) => [...numbers].sort((a, b) => a - b)[Math.floor(numbers.length / 2)];
const bytesPerSecond = (mbps) => (mbps * 1_000_000) / 8;

/** Runs in the page, every frame. Gives the page's own clock once the sign shows and nothing is loading. */
function readyAt({ selector, figure }) {
  const shown = (element) => element.getClientRects().length > 0;
  const signs = [...document.querySelectorAll(selector)].filter(shown);
  if (!signs.some((element) => !figure || /\d/.test(element.textContent))) return false;
  if ([...document.querySelectorAll('[aria-busy="true"], .skeleton')].some(shown)) return false;
  return performance.now();
}

async function waitReady(page, sign) {
  const handle = await page.waitForFunction(readyAt, sign, { polling: 'raf', timeout: GIVE_UP_MS });
  return handle.jsonValue();
}

async function slowDown(page, speed) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: speed.delay,
    downloadThroughput: bytesPerSecond(speed.down),
    uploadThroughput: bytesPerSecond(speed.up),
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: speed.slower });
}

/** One timed run in a fresh, signed in window. Returns the browser time and the GET addresses the screen asked for. */
async function timeOnce(browser, session, screen, speed) {
  const asked = [];
  const context = await browser.newContext({
    storageState: session,
    viewport: speed.viewport,
    isMobile: speed.size === 'phone',
    hasTouch: speed.size === 'phone',
    baseURL: PREVIEW_ORIGIN,
    locale: 'th-TH',
    timezoneId: 'Asia/Bangkok',
  });
  try {
    const sign = { selector: screen.ready[speed.size], figure: screen.figure };
    let page = await context.newPage();
    await slowDown(page, speed);
    if (screen.secondVisit) {
      await page.goto(screen.path, { waitUntil: 'commit' });
      await waitReady(page, sign);
      await page.waitForLoadState('networkidle');
      await page.close();
      page = await context.newPage();
      await slowDown(page, speed);
    }

    const listen = () =>
      page.on('request', (request) => {
        const url = new URL(request.url());
        if (request.method() === 'GET' && url.pathname.startsWith('/api/')) asked.push(url.pathname + url.search);
      });

    let started = 0;
    if (screen.click) {
      const target = screen.click[speed.size];
      await page.goto(screen.path, { waitUntil: 'commit' });
      await waitReady(page, { selector: target });
      await page.waitForLoadState('networkidle');
      await page.evaluate(() => {
        addEventListener('pointerdown', () => { window.speedStarted ??= performance.now(); }, { capture: true });
      });
      listen();
      await page.locator(target).first().click();
      started = await page.evaluate(() => window.speedStarted);
    } else {
      listen();
      await page.goto(screen.path, { waitUntil: 'commit' });
    }
    const ready = await waitReady(page, sign);
    // Anything the screen still asks for right after it looks ready belongs to it too.
    // It may take longer than the wait allows, and the measured time still counts.
    await page.waitForLoadState('networkidle').catch(() => {});
    return { ms: Math.round(ready - started), asked };
  } catch (error) {
    if (error.name !== 'TimeoutError') throw error;
    const page = context.pages().at(-1);
    await page?.screenshot({ path: join(RESULTS_DIR, `not-ready-${screen.name}-${speed.name}.png`) }).catch(() => {});
    return { ms: null, asked };
  } finally {
    await context.close();
  }
}

/** Middle server time of each kind of request: every address sent again 5 times, straight to the backend. */
async function serverTimes(browser, session, asked) {
  const groups = new Map();
  for (const address of asked) {
    const label = address.replace(/\/\d+(?=\/|\?|$)/g, '/{id}');
    const group = groups.get(label) ?? { label, sent: 0, addresses: new Set() };
    group.sent += 1;
    group.addresses.add(address);
    groups.set(label, group);
  }
  const context = await browser.newContext({ storageState: session });
  try {
    for (const group of groups.values()) {
      const times = [];
      for (const address of group.addresses) {
        for (let i = 0; i < RUNS; i += 1) {
          const from = performance.now();
          try {
            const response = await context.request.get(BACKEND_URL + address, { timeout: GIVE_UP_MS });
            await response.body();
            if (!response.ok()) group.problem = `answered ${response.status()}`;
          } catch {
            group.problem = `no answer in ${GIVE_UP_MS / 1000} s, or the connection broke`;
          }
          times.push(performance.now() - from);
          if (group.problem) break;
        }
      }
      group.ms = Math.round(middle(times));
    }
  } finally {
    await context.close();
  }
  return [...groups.values()].sort((a, b) => b.ms - a.ms);
}

async function signIn(browser, role) {
  const context = await browser.newContext();
  const response = await context.request.post(`${BACKEND_URL}/api/auth/login`, {
    data: { email: PERSONAS[role].email, password: DEMO_PASSWORD },
  });
  if (!response.ok()) throw new Error(`Sign in failed for ${role} (${response.status()}).`);
  const session = await context.storageState();
  await context.close();
  return session;
}

async function startPreview() {
  await requireFreePort(4174, 'the preview server');
  process.env.VITE_SELF_SERVICE_ONLY = 'false';
  process.env.VITE_USE_MOCKS = 'false';
  process.env.VITE_API_BASE_URL = '';
  await build({ root: FRONTEND_DIR, logLevel: 'error', build: { outDir: SITE_DIR, emptyOutDir: true } });
  // Its own process: the timing loop and the server must not wait for each other.
  const child = spawn(
    process.execPath,
    [join(FRONTEND_DIR, 'node_modules/vite/bin/vite.js'), 'preview', '--config', join(SPEED_DIR, 'vite.preview.config.js')],
    { cwd: FRONTEND_DIR, env: { ...cleanEnv(), SPEED_SITE_DIR: SITE_DIR, SPEED_BACKEND_URL: BACKEND_URL }, stdio: ['ignore', 'ignore', 'inherit'] }
  );
  const kill = () => child.kill();
  process.once('exit', kill);
  for (let i = 0; i < 100; i += 1) {
    if (child.exitCode !== null) break;
    if ((await fetch(PREVIEW_ORIGIN).catch(() => null))?.ok) return kill;
    await new Promise((done) => setTimeout(done, 200));
  }
  kill();
  throw new Error('The preview server did not start.');
}

// One request per row would give the number of rows away, so a large number only reads "many".
const times = (sent) => (sent === 1 ? '' : `  sent ${sent > 5 ? 'many' : sent} times`);
const cell = (ms, target) => (ms === null ? `not ready in ${GIVE_UP_MS / 1000} s` : `${ms} ms, ${ms <= target ? 'met' : 'missed'}`);

await run('speed:time', async () => {
  const wanted = process.argv[2];
  const screens = SCREENS.filter((screen) => !wanted || screen.name === wanted || screen.name.startsWith(`${wanted}-`));
  if (screens.length === 0) throw new Error(`No screen "${wanted}". Choose from: ${SCREENS.map((s) => s.name).join(', ')}`);

  const target = safeTarget();
  let filled;
  try {
    filled = psql(target, "SELECT 1 FROM sales.ticket WHERE code LIKE 'SPD-%' LIMIT 1;") === '1';
  } catch {
    filled = false;
  }
  if (!filled) throw new Error('glr_speed is missing or empty. Run npm run speed:db first.');

  mkdirSync(RESULTS_DIR, { recursive: true });
  const lines = [];
  const say = (line = '') => { console.log(line); lines.push(line); };
  let stopBackend;
  let stopPreview;
  let browser;
  try {
    console.log('[speed:time] building the portal and starting the backend');
    stopPreview = await startPreview();
    stopBackend = await startBackend(target);
    browser = await chromium.launch();
    const sessions = {};
    say(`Middle of ${RUNS} runs. Wifi target ${SPEEDS[0].target} ms, phone target ${SPEEDS[1].target} ms.`);
    for (const screen of screens) {
      sessions[screen.role] ??= await signIn(browser, screen.role);
      const session = sessions[screen.role];
      const opened = { ...screen, path: typeof screen.path === 'function' ? screen.path((sql) => psql(target, sql)) : screen.path };
      const asked = [];
      const shown = [];
      for (const speed of SPEEDS) {
        const warmUp = await timeOnce(browser, session, opened, speed);
        asked.push(...(speed.name === 'wifi' ? warmUp.asked : warmUp.asked.filter((address) => !asked.includes(address))));
        const runs = [];
        for (let i = 0; warmUp.ms !== null && i < RUNS; i += 1) runs.push((await timeOnce(browser, session, opened, speed)).ms);
        const ms = runs.length === 0 || runs.includes(null) ? null : middle(runs);
        shown.push(`${speed.name} ${cell(ms, speed.target)}`);
      }
      say();
      say(`${screen.title} (${screen.role}) [${screen.name}]: ${shown.join(' | ')}`);
      for (const request of await serverTimes(browser, session, asked)) {
        say(`    ${String(request.ms).padStart(6)} ms server  ${request.label}${times(request.sent)}${request.problem ? `  ${request.problem}` : ''}`);
      }
    }
  } finally {
    await browser?.close();
    stopPreview?.();
    await stopBackend?.();
    // Saved here, so a run that stops halfway keeps the screens it finished.
    if (lines.length > 0) {
      const file = join(RESULTS_DIR, `${new Date().toISOString().slice(0, 16).replaceAll(':', '')}.txt`);
      writeFileSync(file, `${lines.join('\n')}\n`);
      console.log(`\n[speed:time] saved to ${file}`);
    }
  }
});
