// Database layer: one small connection pool, typed query helpers and transactions.
//
// Transactions are scoped with AsyncLocalStorage: every query made anywhere inside tx(...) runs on
// that transaction's connection, without the connection being passed from function to function.
// So a service can wrap several repository calls in tx(...) and they are all-or-nothing by construction.
import { AsyncLocalStorage } from 'node:async_hooks';
import pg from 'pg';
import type { Pool as PgPool, PoolClient, QueryResult, QueryResultRow } from 'pg';

const { Pool, types } = pg;

// bigint (ids, counts, paise) -> JavaScript number. Safe here: every value stays far below 2^53.
types.setTypeParser(types.builtins.INT8, (v: string) => Number(v));
// numeric (day counts such as 1.5) -> number.
types.setTypeParser(types.builtins.NUMERIC, (v: string) => Number(v));
// date -> 'YYYY-MM-DD' text. The driver's default turns it into a Date in the computer's time zone,
// which can move a date to the day before.
types.setTypeParser(types.builtins.DATE, (v: string) => v);
// timestamptz -> ISO 8601 text in UTC, the form the API sends.
const parseTimestamp = types.getTypeParser(types.builtins.TIMESTAMPTZ) as (v: string) => Date;
types.setTypeParser(types.builtins.TIMESTAMPTZ, (v: string) => parseTimestamp(v).toISOString());

export type Row = QueryResultRow;

let pool: PgPool | null = null;
const scope = new AsyncLocalStorage<PoolClient>();

/** Builds the pool. TLS is always verified for remote databases (Neon); local databases use no TLS. */
export function initDb(databaseUrl: string): PgPool {
  const url = new URL(databaseUrl);
  const local = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(url.hostname) || url.searchParams.get('sslmode') === 'disable';
  // TLS is configured explicitly below. node-postgres lets URL parameters override that setting,
  // so the TLS-related ones are removed from the URL first.
  for (const key of ['sslmode', 'channel_binding', 'sslrootcert', 'sslcert', 'sslkey']) url.searchParams.delete(key);

  pool = new Pool({
    connectionString: url.toString(),
    ssl: local ? false : { rejectUnauthorized: true },
    max: 8,
    idleTimeoutMillis: 30_000, // release idle connections so a serverless database can go to sleep
    connectionTimeoutMillis: 20_000, // a sleeping Neon database needs a moment to wake
    query_timeout: 30_000,
    keepAlive: true,
    application_name: 'payrolllite',
  });
  // An idle connection can be dropped by the server (for example when Neon suspends). Never crash on that.
  pool.on('error', (err) => console.warn(`[db] idle connection closed: ${err.message}`));
  return pool;
}

export function getPool(): PgPool {
  if (!pool) throw new Error('Database is not initialised');
  return pool;
}

export async function closeDb(): Promise<void> {
  const p = pool;
  pool = null;
  if (p) await p.end();
}

const TRANSIENT_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT', '57P01', '57P02', '57P03', '08000', '08001', '08003', '08004', '08006']);

/** True when the database could not be reached or dropped the connection (as opposed to rejecting the statement). */
export function isTransientDbError(err: unknown): boolean {
  const e = err as { code?: string; message?: string };
  if (e?.code && TRANSIENT_CODES.has(e.code)) return true;
  return /Connection terminated|timeout exceeded when trying to connect|connection timeout|Client has encountered a connection error|Query read timeout/i.test(e?.message ?? '');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs one statement: inside the current transaction when there is one, otherwise on the pool.
 * Outside a transaction a read is retried once if the connection dropped (a database waking from
 * sleep). Writes are never retried automatically.
 */
export async function query<T extends Row = Row>(text: string, params: unknown[] = []): Promise<QueryResult<T>> {
  const client = scope.getStore();
  if (client) return client.query<T>(text, params);
  const p = getPool();
  try {
    return await p.query<T>(text, params);
  } catch (err) {
    if (/^\s*(select|with)\b/i.test(text) && !/\bfor\s+update\b/i.test(text) && isTransientDbError(err)) {
      await sleep(250);
      return await p.query<T>(text, params);
    }
    throw err;
  }
}

async function many<T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> {
  return (await query<T>(text, params)).rows;
}

async function one<T extends Row = Row>(text: string, params: unknown[] = []): Promise<T | undefined> {
  return (await query<T>(text, params)).rows[0];
}

/** Runs a statement that changes rows and returns how many were affected. */
async function run(text: string, params: unknown[] = []): Promise<number> {
  return (await query(text, params)).rowCount ?? 0;
}

/** Query helpers used by the repositories. They join the current transaction automatically. */
export const db = { query, many, one, run };

/** True while the calling code is running inside tx(...). */
export function inTransaction(): boolean {
  return scope.getStore() !== undefined;
}

/**
 * Runs `fn` in a database transaction: commits when it returns, rolls back when it throws.
 * Every query made inside `fn`, at any depth, uses the same connection.
 *
 * Calling tx() inside tx() joins the outer transaction (there is no savepoint), so the whole
 * outer unit still succeeds or fails as one.
 */
export async function tx<R>(fn: () => Promise<R>): Promise<R> {
  if (scope.getStore()) return fn();
  const client = await getPool().connect();
  let broken = false;
  try {
    await client.query('begin');
    const result = await scope.run(client, fn);
    await client.query('commit');
    return result;
  } catch (err) {
    try {
      await client.query('rollback');
    } catch {
      broken = true; // the connection itself is gone; do not put it back in the pool
    }
    throw err;
  } finally {
    client.release(broken);
  }
}

/** Waits for the database to answer, retrying while it wakes up. Returns the server version text. */
export async function waitForDb(attempts = 6): Promise<string> {
  let last: unknown;
  for (let i = 1; i <= attempts; i++) {
    try {
      const row = await one<{ v: string }>('select version() as v');
      return row?.v ?? 'PostgreSQL';
    } catch (err) {
      last = err;
      const e = err as { code?: string };
      console.warn(`[db] connection attempt ${i} of ${attempts} failed (${e.code ?? 'error'}: ${safeDbMessage(err)})`);
      if (i < attempts) await sleep(Math.min(1000 * 2 ** (i - 1), 8000));
    }
  }
  throw last;
}

/** Error text that is safe to log: never includes the connection string or password. */
export function safeDbMessage(err: unknown): string {
  const msg = String((err as { message?: string })?.message ?? err);
  return msg.replace(/postgres(ql)?:\/\/[^\s"']+/gi, 'postgres://***').slice(0, 400);
}

export type PgError = { code?: string; constraint?: string; message?: string; detail?: string; table?: string };

/** The PostgreSQL error code of an error, or '' when it is not a database error. */
export function pgCode(err: unknown): string {
  const code = (err as PgError | null)?.code;
  return typeof code === 'string' ? code : '';
}

export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const e = err as PgError | null;
  return e?.code === '23505' && (!constraint || e.constraint === constraint);
}

/**
 * Builds the SET part of an UPDATE from an object of column values, skipping undefined ones.
 * Column names come from the code, never from a request.
 */
export function setClause(values: Record<string, unknown>, firstIndex = 1): { sql: string; params: unknown[] } {
  const parts: string[] = [];
  const params: unknown[] = [];
  for (const [column, value] of Object.entries(values)) {
    if (value === undefined) continue;
    if (!/^[a-z_][a-z0-9_]*$/.test(column)) throw new Error(`Invalid column name: ${column}`);
    params.push(value);
    parts.push(`${column} = $${firstIndex + params.length - 1}`);
  }
  return { sql: parts.join(', '), params };
}

/** Escapes text for use inside an ILIKE pattern and wraps it in wildcards. */
export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, '\\$&')}%`;
}
