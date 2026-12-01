// The health check. It really asks the database (at most once every 10 seconds), so "healthy"
// means the API can serve requests, not only that the process is running.
import type { HealthResponse } from '../api.ts';
import { now } from '../clock.ts';
import { uptimeSeconds, VERSION } from '../context.ts';
import { db, safeDbMessage } from '../db/pool.ts';

const CACHE_MS = 10_000;
let last: { at: number; ok: boolean } = { at: 0, ok: false };

export async function checkHealth(): Promise<HealthResponse> {
  if (Date.now() - last.at > CACHE_MS) {
    try {
      await db.query('select 1');
      last = { at: Date.now(), ok: true };
    } catch (err) {
      last = { at: Date.now(), ok: false };
      console.warn(`[health] database check failed: ${safeDbMessage(err)}`);
    }
  }
  return { status: last.ok ? 'ok' : 'degraded', database: last.ok ? 'ok' : 'down', version: VERSION, uptimeSeconds: uptimeSeconds(), time: now().toISOString() };
}

/** Forgets the cached answer (used when the server starts or stops). */
export function resetHealth(): void {
  last = { at: 0, ok: false };
}
