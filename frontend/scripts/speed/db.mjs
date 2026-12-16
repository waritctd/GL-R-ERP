#!/usr/bin/env node
// npm run speed:db — builds glr_speed, a local database of made up data at 10 times today's size (spec 0025).
// Every run starts from nothing and gives the same rows, with dates counted back from today.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkPostgres, findJar } from '../start-e2e-backend.mjs';
import { DATABASE, FRONTEND_DIR, SPEED_DIR, pgEnv, psql, readCounts, run, safeTarget, startBackend } from './lib.mjs';

// What grows with the business, at 10 times. A table that is not here stays at its real size (1 times).
const GROWS = /^(sales|customers)\.|^hr\.(notification|app_event|audit_log|attendance_|leave_|overtime_|feedback_)/;
// Settings and reference lists inside those schemas. The migrations already fill them.
const STAYS = /^sales\.(.*_config|.*_tier|.*_template|.*_override_.*|fx_rates|catalog|designer|pricing_(clearance_fee|duty_rate|freight_rate)|document_sequence|document_bundle_pref|bank_fx_.*|factory_file|treasury_reminder_sent)$|^customers\.thai_|^hr\.(attendance_(device|site)|leave_(type|policy_.*))$/;
// Never filled: the old request log, request timings, sign in sessions and the migration history.
const NEVER = /^hr\.(activity_log|request_timing|spring_session.*|flyway_schema_history)$/;

const timesFor = (table) => (GROWS.test(table) && !STAYS.test(table) ? 10 : 1);

await run('speed:db', async () => {
  const target = safeTarget();
  findJar();
  if (!(await checkPostgres(target.host, target.port))) {
    throw new Error(`Nothing listens on ${target.host}:${target.port}. Start Postgres, or set PGHOST and PGPORT.`);
  }
  const { name, counts } = readCounts();
  console.log(`[speed:db] sizes from ${name}`);

  const reset = spawnSync(process.execPath, [join(FRONTEND_DIR, 'scripts/reset-e2e-db.mjs')], {
    env: pgEnv(target),
    encoding: 'utf8',
  });
  if (reset.status !== 0) throw new Error(`Could not recreate ${DATABASE}.\n${(reset.stderr || '').trim()}`);

  console.log('[speed:db] running the migrations');
  const stop = await startBackend(target);
  await stop();

  console.log('[speed:db] filling, this takes a few minutes');
  const rows = [...counts]
    .filter(([table]) => !NEVER.test(table))
    .map(([table, count]) => `('${table}', ${count * timesFor(table)}, ${count})`);
  const prelude =
    'CREATE TEMP TABLE speed_target (tbl text PRIMARY KEY, n bigint NOT NULL, source_rows bigint NOT NULL);\n' +
    'CREATE TEMP TABLE speed_rule (tbl text PRIMARY KEY);\n' +
    `INSERT INTO speed_target VALUES ${rows.join(', ')};\n`;
  const started = Date.now();
  const fill = ['fill.sql', 'fill-rest.sql'].map((file) => readFileSync(join(SPEED_DIR, file), 'utf8')).join('\n');
  const notes = psql(target, prelude + fill, { args: ['-1'] });
  psql(target, 'ANALYZE;');
  console.log(`[speed:db] filled in ${Math.round((Date.now() - started) / 1000)} s`);

  for (const line of notes.split('\n').filter(Boolean)) {
    const [kind, table] = line.split('|');
    console.log(
      kind === 'short'
        ? `[speed:db] ${table} ended up more than 5% smaller than asked.`
        : `[speed:db] no rule for ${table}, which has more than 1,000 rows. It was left as it is.`
    );
  }
  console.log(`[speed:db] done: ${DATABASE} on ${target.host}:${target.port}`);
});
