// Test helpers: the addresses of the test databases, values made for one test run, and a small
// HTTP client for the API under test.
import { randomBytes } from 'node:crypto';
import { inject } from 'vitest';

// Nothing secret is written in the tests: the database password is made by tests/global-setup.ts
// for each run, and so are the token secret and the passwords the tests sign in with.
const database = (name: string): string => `postgresql://payrolllite:${inject('testDbPassword')}@localhost:54340/${name}`;

/** The throwaway database started by tests/global-setup.ts. */
export const DATABASE_URL = database('payrolllite_test');
/** A second, empty database for the tests that work on the schema itself. */
export const DATABASE_URL_2 = database('payrolllite_test2');
/** A third, empty database for the rate-limit tests, which run a server without demo data. */
export const DATABASE_URL_3 = database('payrolllite_test3');

/** A secret for signing login tokens, different in every test run. */
export const newSecret = (): string => randomBytes(32).toString('hex');
/** A password that meets the password rule (a letter and a number), different every time. */
export const newPassword = (): string => `${randomBytes(12).toString('base64url')}a1`;

/** The moment the tests treat as "now": 30 November 2026, 10:30 in India. */
export const FIXED_NOW = '2026-11-30T05:00:00Z';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Reply = { status: number; body: any; headers: Headers };

export function makeApi(base: string) {
  async function call(method: string, path: string, token?: string | null, body?: unknown): Promise<Reply> {
    const headers: Record<string, string> = {};
    if (token) headers.authorization = `Bearer ${token}`;
    let payload: string | undefined;
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetch(`${base}${path}`, { method, headers, body: payload });
    const type = res.headers.get('content-type') ?? '';
    const parsed = res.status === 204 || res.status === 304 ? null : type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, body: parsed, headers: res.headers };
  }
  return {
    base,
    request: call,
    get: (path: string, token?: string | null) => call('GET', path, token),
    post: (path: string, token?: string | null, body?: unknown) => call('POST', path, token, body),
    put: (path: string, token?: string | null, body?: unknown) => call('PUT', path, token, body),
    patch: (path: string, token?: string | null, body?: unknown) => call('PATCH', path, token, body),
    del: (path: string, token?: string | null) => call('DELETE', path, token),
  };
}
export type Api = ReturnType<typeof makeApi>;
