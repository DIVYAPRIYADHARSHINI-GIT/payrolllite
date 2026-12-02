// Test helpers: a small HTTP client for the API under test.

/** The throwaway database started by tests/global-setup.ts. */
export const DATABASE_URL = 'postgresql://payrolllite:payrolllite@localhost:54340/payrolllite_test';
/** A second, empty database for the tests that work on the schema itself. */
export const DATABASE_URL_2 = 'postgresql://payrolllite:payrolllite@localhost:54340/payrolllite_test2';
/** A third, empty database for the rate-limit tests, which run a server without demo data. */
export const DATABASE_URL_3 = 'postgresql://payrolllite:payrolllite@localhost:54340/payrolllite_test3';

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
