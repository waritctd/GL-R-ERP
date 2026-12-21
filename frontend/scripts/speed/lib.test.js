// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { PREVIEW_ORIGIN, Refused, parseCounts, safeTarget, speedBackendEnv } from './lib.mjs';

describe('speed:db and speed:time only touch glr_speed on this computer', () => {
  it.each([
    ['a remote host', { PGHOST: '10.0.0.5' }],
    ['a name that starts like this computer', { PGHOST: 'localhost.example.com' }],
    ['another database', { PGDATABASE: 'hris' }],
    ['a port that carries a second host', { PGPORT: '5432,10.0.0.5' }],
  ])('refuses %s', (_, env) => {
    expect(() => safeTarget(env)).toThrow(Refused);
  });

  it('ignores every leftover setting that could send the backend elsewhere', () => {
    const leftover = {
      PATH: '/bin',
      PGHOSTADDR: '203.0.113.9',
      PGSERVICE: 'production',
      SPRING_DATASOURCE_URL: 'jdbc:postgresql://203.0.113.9/hris',
      spring_flyway_url: 'jdbc:postgresql://203.0.113.9/hris',
      JAVA_TOOL_OPTIONS: '-Dspring.datasource.url=jdbc:postgresql://203.0.113.9/hris',
      APP_MAIL_PROVIDER: 'resend',
      BOT_FX_API_TOKEN: 'a-token',
    };
    const env = speedBackendEnv(safeTarget(leftover), leftover);

    expect(env.SPRING_DATASOURCE_URL).toBe('jdbc:postgresql://127.0.0.1:5432/glr_speed');
    expect(env.APP_MAIL_PROVIDER).toBe('log');
    expect(env.SERVER_ADDRESS).toBe('127.0.0.1');
    expect(env.APP_CORS_ALLOWED_ORIGINS).toBe(PREVIEW_ORIGIN);
    expect(env.BOT_FX_API_TOKEN).toBeUndefined();
    expect(env.PATH).toBe('/bin');
    expect(JSON.stringify(env)).not.toContain('203.0.113.9');
  });
});

describe('the counts file', () => {
  it('reads table and number, and skips notes', () => {
    expect([...parseCounts('# made up\nsales.ticket|500\n\nhr.backup_20260101_note|5\n')]).toEqual([['sales.ticket', 500], ['hr.backup_20260101_note', 5]]);
  });
});
