// The health check. It really asks the database (at most once every 10 seconds), so "healthy"
// means the API can serve requests, not only that the process is running.
import type { HealthResponse } from '../api.ts';
import { now } from '../clock.ts';
import { uptimeSeconds, VERSION } from '../context.ts';
import { db, safeDbMessage } from '../db/pool.ts';

const CACHE_MS = 10_000;
let last: { at: number; ok: boolean } = { at: 0, ok: false };
let ready = false;

/** False while the server is still loading its start-up data (the first start on an empty database). */
export function isReady(): boolean {
  return ready;
}

export function setReady(value: boolean): void {
  ready = value;
}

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
  const status = !last.ok ? 'degraded' : ready ? 'ok' : 'starting';
  return { status, database: last.ok ? 'ok' : 'down', version: VERSION, uptimeSeconds: uptimeSeconds(), time: now().toISOString() };
}

/** Forgets the cached answer (used when the server starts or stops). */
export function resetHealth(): void {
  last = { at: 0, ok: false };
  ready = false;
}
