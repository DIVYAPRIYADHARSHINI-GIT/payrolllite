// Applies the SQL files in backend/migrations once each, in name order.
// Everything runs in one transaction behind a transaction-level advisory lock, so two servers starting
// at the same time cannot both apply a migration, and a failed migration leaves nothing half-done.
// (A transaction-level lock also works through a connection pooler such as Neon's.)
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { db, tx } from './pool.ts';

const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations/', import.meta.url));
const LOCK_KEY = 728_301;
// Named after the application, so the bookkeeping of another application in the same database
// can never be mistaken for ours.
const TABLE = 'payrolllite_migrations';
// Some of the tables the first migration creates.
const OWN_TABLES = ['employees', 'users', 'departments', 'payroll_runs', 'payslips', 'audit_log'];

export async function migrate(): Promise<{ applied: string[]; total: number }> {
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d+_.+\.sql$/.test(f))
    .sort();
  if (files.length === 0) throw new Error(`No migration files found in ${MIGRATIONS_DIR}`);

  return tx(async () => {
    await db.query('select pg_advisory_xact_lock($1)', [LOCK_KEY]);
    await db.query(`create table if not exists ${TABLE} (version text primary key, applied_at timestamptz not null default now())`);
    const done = new Set((await db.many<{ version: string }>(`select version from ${TABLE}`)).map((r) => r.version));

    if (done.size === 0) {
      // Nothing of ours has been applied yet, so none of these tables can be ours. If one exists,
      // the connection string points at the database of another application.
      const taken = await db.many<{ table_name: string }>(
        `select table_name from information_schema.tables
          where table_schema = current_schema() and table_name = any($1::text[])
          order by table_name`,
        [OWN_TABLES],
      );
      const first = taken[0];
      if (first) {
        throw new Error(
          `This database already has a table named "${first.table_name}" that PayrollLite did not create, so it seems to belong to another application. Nothing was changed. Create a new, empty database (on Neon: a new project) and set DATABASE_URL to it.`,
        );
      }
    }

    const applied: string[] = [];
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = fs.readFileSync(MIGRATIONS_DIR + file, 'utf8');
      await db.query(sql);
      await db.query(`insert into ${TABLE} (version) values ($1)`, [file]);
      applied.push(file);
    }
    return { applied, total: files.length };
  });
}
