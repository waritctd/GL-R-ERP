// Shared by speed:db and speed:time. Both may only ever touch one database: glr_speed, on this computer.

import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { backendEnv, findJar } from '../start-e2e-backend.mjs';

export const SPEED_DIR = dirname(fileURLToPath(import.meta.url));
export const FRONTEND_DIR = resolve(SPEED_DIR, '../..');
export const REPO_ROOT = resolve(FRONTEND_DIR, '..');
export const DATABASE = 'glr_speed';
export const PREVIEW_ORIGIN = 'http://127.0.0.1:4174';
const BACKEND_PORT = process.env.SPEED_BACKEND_PORT || '8097';
export const BACKEND_URL = `http://127.0.0.1:${BACKEND_PORT}`;

const THIS_COMPUTER = new Set(['127.0.0.1', 'localhost', '::1']);

export class Refused extends Error {}

/** Where Postgres is, or a Refused before anything connects. Takes the environment so a test can pass its own. */
export function safeTarget(env = process.env) {
  const host = env.PGHOST || '127.0.0.1';
  if (!THIS_COMPUTER.has(host)) {
    throw new Refused(`PGHOST is "${host}". This command only works on a Postgres on this computer.`);
  }
  if (env.PGDATABASE && env.PGDATABASE !== DATABASE) {
    throw new Refused(`PGDATABASE is "${env.PGDATABASE}". This command only works on "${DATABASE}".`);
  }
  const port = env.PGPORT || '5432';
  if (!/^\d+$/.test(port)) throw new Refused(`PGPORT is "${port}", which is not a port number.`);
  return {
    host: host === 'localhost' ? '127.0.0.1' : host,
    port,
    user: env.PGUSER || 'postgres',
    password: env.PGPASSWORD || 'postgres',
  };
}

/** The caller's environment without anything that could send a connection, a mail or a setting elsewhere.
 * PGHOSTADDR and PGSERVICE matter most, since psql obeys them even when it is told the host, and a -D in
 * JAVA_TOOL_OPTIONS beats every variable the backend is given. */
export function cleanEnv(env = process.env) {
  return Object.fromEntries(
    Object.entries(env).filter(([key]) => !/^(PG|SPRING_|APP_|SERVER_|MANAGEMENT_|DB_|BOT_|GLR_|_?JAVA_(TOOL_)?OPTIONS|JDK_JAVA_OPTIONS)/i.test(key))
  );
}

export function pgEnv(target) {
  return {
    ...cleanEnv(),
    PGHOST: target.host,
    PGPORT: target.port,
    PGUSER: target.user,
    PGPASSWORD: target.password,
    PGDATABASE: DATABASE,
    PGCLIENTENCODING: 'UTF8',
  };
}

export function psql(target, sql, { args = [] } = {}) {
  const result = spawnSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', ...args, '-f', '-'], {
    env: pgEnv(target),
    input: sql,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error?.code === 'ENOENT') throw new Error('psql is not on PATH. Install the Postgres client.');
  if (result.status !== 0) throw new Error(`psql failed:\n${(result.stderr || '').trim()}`);
  return result.stdout.trim();
}

export function datasourceUrl(target) {
  const host = target.host === '::1' ? '[::1]' : target.host;
  return `jdbc:postgresql://${host}:${target.port}/${DATABASE}`;
}

export function speedBackendEnv(target, env = process.env) {
  return {
    ...backendEnv({
      baseEnv: cleanEnv(env),
      datasourceUrl: datasourceUrl(target),
      username: target.user,
      password: target.password,
      serverPort: BACKEND_PORT,
      origins: [PREVIEW_ORIGIN],
    }),
    APP_MAIL_PROVIDER: 'log',
    // The demo password is public, so only this computer may reach the backend.
    SERVER_ADDRESS: '127.0.0.1',
  };
}

function portIsFree(port) {
  return new Promise((done) => {
    const server = createServer();
    server.once('error', () => done(false));
    server.listen(Number(port), '127.0.0.1', () => server.close(() => done(true)));
  });
}

export async function requireFreePort(port, what) {
  if (!(await portIsFree(port))) throw new Error(`Port ${port} is in use, and ${what} needs it. Stop what runs there first.`);
}

/** Starts the built backend on glr_speed and waits until it is healthy. Returns a function that stops it. */
export async function startBackend(target) {
  const jar = findJar();
  await requireFreePort(BACKEND_PORT, 'the backend (set SPEED_BACKEND_PORT for another one)');
  const logDir = join(tmpdir(), 'glr-speed');
  mkdirSync(logDir, { recursive: true });
  const logPath = join(logDir, 'backend.log');
  const child = spawn('java', ['-Duser.language=en', '-Duser.country=US', '-Duser.timezone=UTC', '-jar', jar], { env: speedBackendEnv(target), stdio: ['ignore', 'pipe', 'pipe'] });
  const log = createWriteStream(logPath);
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });

  let exited = false;
  let startError;
  const exit = new Promise((done) => {
    child.once('exit', () => { exited = true; done(); });
    child.once('error', (error) => { exited = true; startError = error; done(); });
  });
  const killNow = () => child.kill();
  process.once('exit', killNow);
  const stop = async () => {
    if (!exited) child.kill();
    await exit;
    process.removeListener('exit', killNow);
    log.end();
  };

  const giveUpAt = Date.now() + 240_000;
  while (Date.now() < giveUpAt) {
    if (exited) {
      throw new Error(`The backend stopped while starting${startError ? ` (${startError.message})` : ''}. Its log: ${logPath}`);
    }
    try {
      const response = await fetch(`${BACKEND_URL}/actuator/health`);
      if (response.ok) return stop;
    } catch {
      // Not listening yet.
    }
    await new Promise((done) => setTimeout(done, 500));
  }
  await stop();
  throw new Error(`The backend was not healthy after 4 minutes. Its log: ${logPath}`);
}

/** "schema.table|count" lines, as ops/onprem/counts.sql prints them. Blank lines and # notes are skipped. */
export function parseCounts(text) {
  const counts = new Map();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = /^([a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)?)\|(\d+)$/.exec(trimmed);
    if (!match) throw new Error('The counts file has a line that is not "schema.table|count".');
    counts.set(match[1], Number(match[2]));
  }
  return counts;
}

export function readCounts() {
  for (const name of ['counts.private.txt', 'counts.default.txt']) {
    try {
      return { name, counts: parseCounts(readFileSync(join(SPEED_DIR, name), 'utf8')) };
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  throw new Error('No counts file in frontend/scripts/speed/.');
}

/** Runs a command's main function: a refusal or a failure is one readable message, never a stack trace. */
export async function run(name, main) {
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(130));
  try {
    await main();
  } catch (error) {
    console.error(`\n[${name}] ${error instanceof Refused ? 'Refused. ' : ''}${error.message}\n`);
    process.exit(1);
  }
}
