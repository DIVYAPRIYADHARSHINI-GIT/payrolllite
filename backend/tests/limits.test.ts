// Rate limits, tested on a real server with the limits switched on.
// (The other test files switch them off, so their many requests are not refused.)
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { start, type Running } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { DATABASE_URL_3, makeApi, type Api, type Reply } from './helpers.ts';

const ADMIN = { email: 'first.admin@example.com', password: 'Start@12345' };
let running: Running;
let api: Api;
let sent = 0; // every request of this file comes from one address, inside one minute

async function signIn(email: string, password: string): Promise<Reply> {
  sent += 1;
  return api.post('/api/auth/login', null, { email, password });
}

beforeAll(async () => {
  const config = loadConfig({
    NODE_ENV: 'test',
    PORT: '0',
    DATABASE_URL: DATABASE_URL_3,
    JWT_SECRET: 'test-secret-test-secret-test-secret-1234',
    DEMO_MODE: 'false',
    ADMIN_EMAIL: ADMIN.email,
    ADMIN_PASSWORD: ADMIN.password,
    RATE_LIMITS: 'true',
    FAST_PASSWORD_HASH: 'true',
    LOG_REQUESTS: 'false',
  });
  running = await start(config, () => undefined);
  api = makeApi(`http://127.0.0.1:${running.port}`);
});

afterAll(async () => {
  await running?.close();
});

describe('rate limits', () => {
  it('creates the first HR Admin from ADMIN_EMAIL and ADMIN_PASSWORD when there are no logins', async () => {
    const reply = await signIn(ADMIN.email, ADMIN.password);
    expect(reply.status, JSON.stringify(reply.body)).toBe(200);
    expect(reply.body.user).toMatchObject({ email: ADMIN.email, role: 'hr_admin', isDemo: false });
  });

  it('does not count successful sign-ins', async () => {
    for (let i = 0; i < 15; i++) expect((await signIn(ADMIN.email, ADMIN.password)).status).toBe(200);
  });

  it('refuses sign-in to an account after 10 failed attempts, even with the right password', async () => {
    for (let i = 1; i <= 10; i++) {
      // The same account, however the email is typed.
      const wrong = await signIn(i % 2 ? ADMIN.email : ` ${ADMIN.email.toUpperCase()} `, 'not-the-password-1');
      expect(wrong.status, `failed attempt ${i}`).toBe(401);
      expect(wrong.body.error.code).toBe('invalid_credentials');
    }
    const blocked = await signIn(ADMIN.email, 'not-the-password-1');
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatchObject({ code: 'rate_limited', message: 'Too many failed sign-in attempts for this account. Please wait 15 minutes and try again.' });
    expect(blocked.body.error.requestId).toBeTruthy();
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await signIn(ADMIN.email, ADMIN.password)).status).toBe(429);
  });

  it('still lets a colleague at the same address sign in to another account', async () => {
    const other = await signIn('colleague@example.com', 'not-the-password-1');
    expect(other.status).toBe(401);
    expect(other.body.error.code).toBe('invalid_credentials');
  });

  it('refuses sign-in from an address after 60 failed attempts, whatever the account', async () => {
    // 13 failed sign-ins were answered so far: 10 wrong passwords, 2 refusals and the colleague.
    let attempts = 0;
    let reply: Reply;
    do {
      attempts += 1;
      reply = await signIn(`somebody${attempts}@example.com`, 'not-the-password-1');
    } while (reply.status === 401 && attempts < 100);
    expect(reply.status).toBe(429);
    expect(reply.body.error).toMatchObject({ code: 'rate_limited', message: 'Too many failed sign-in attempts from your network. Please wait 15 minutes and try again.' });
    expect(attempts).toBe(48); // 13 + 47 allowed attempts = 60, so the 48th is the 61st
  });

  it('refuses the 601st request in a minute from one address', async () => {
    let last: Reply | null = null;
    while (sent < 600) {
      sent += 1;
      last = await api.get('/api/health');
      expect(last.status, `request ${sent}`).toBe(200);
    }
    expect(last?.headers.get('ratelimit')).toContain('r=0');
    sent += 1;
    const refused = await api.get('/api/health');
    expect(refused.status).toBe(429);
    expect(refused.body.error).toMatchObject({ code: 'rate_limited', message: 'Too many requests. Please wait a minute and try again.' });
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});
