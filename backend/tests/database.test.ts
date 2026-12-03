// Tests of the database itself: the migrations, and the rules PostgreSQL enforces on its own
// whatever the application code does. They use plain SQL on a second, empty database.
import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyPassword } from '../src/auth/password.ts';
import { migrate } from '../src/db/migrate.ts';
import { closeDb, db, initDb } from '../src/db/pool.ts';
import { DATABASE_URL_2, newPassword } from './helpers.ts';

async function id(sql: string, params: unknown[] = []): Promise<number> {
  const row = await db.one<{ id: number }>(sql, params);
  if (!row) throw new Error('No row was returned');
  return row.id;
}

async function count(table: string, column: string, value: number): Promise<number> {
  const row = await db.one<{ n: number }>(`select count(*) as n from ${table} where ${column} = $1`, [value]);
  return row?.n ?? -1;
}

const refuses = (statement: Promise<unknown>, code: string) => expect(statement).rejects.toMatchObject({ code });

beforeAll(() => {
  initDb(DATABASE_URL_2);
});

afterAll(async () => {
  await closeDb();
});

describe('migrations', () => {
  it("refuse a database that holds another application's tables, and change nothing", async () => {
    await db.query('create table users (id integer primary key, handle text)');
    await expect(migrate()).rejects.toThrow(/belong to another application/);
    const tables = await db.many<{ table_name: string }>("select table_name from information_schema.tables where table_schema = 'public' order by table_name");
    expect(tables.map((t) => t.table_name)).toEqual(['users']);
    await db.query('drop table users');
  });

  it('apply once, and are safe to run again', async () => {
    expect((await migrate()).applied).toEqual(['001_init.sql', '002_workflow_guards.sql', '003_retire_demo_passwords.sql']);
    expect(await migrate()).toEqual({ applied: [], total: 3 });
  });
});

describe('rules enforced by the database', () => {
  let employee = 0;
  let user = 0;
  let structure = 0;
  let run = 0;
  let payslip = 0;

  /** A run in Preview with one attendance row, one adjustment and one payslip with one line. */
  async function previewRun(period: string, days: number): Promise<{ run: number; payslip: number }> {
    const runId = await id('insert into payroll_runs (period, days_in_month) values ($1, $2) returning id', [period, days]);
    await db.query('insert into payroll_attendance (run_id, employee_id, absent_days) values ($1, $2, 1)', [runId, employee]);
    await db.query("insert into payroll_adjustments (run_id, employee_id, type, amount_paise) values ($1, $2, 'bonus', 100)", [runId, employee]);
    await db.query("update payroll_runs set status = 'preview' where id = $1", [runId]);
    const payslipId = await id(
      `insert into payslips (run_id, employee_id, structure_id, employee_code, employee_name, department_name, designation, joining_date,
                             days_in_month, absent_days, lop_days, payable_days, gross_paise, reimbursement_paise, deduction_paise, net_paise)
       values ($1, $2, $3, 'EMP0001', 'Test Person', 'Engineering', 'Tester', '2026-01-01', $4::int, 1, 1, $4::int - 1, 100000, 0, 20000, 80000)
       returning id`,
      [runId, employee, structure, days],
    );
    await db.query("insert into payslip_lines (payslip_id, kind, source, code, label, amount_paise, display_order) values ($1, 'earning', 'structure', 'BASIC', 'Basic', 100000, 1)", [payslipId]);
    return { run: runId, payslip: payslipId };
  }

  beforeAll(async () => {
    const department = await id("insert into departments (code, name) values ('ENG', 'Engineering') returning id");
    employee = await id("insert into employees (employee_code, full_name, work_email, department_id, designation, joining_date) values ('EMP0001', 'Test Person', 'test@example.com', $1, 'Tester', '2026-01-01') returning id", [department]);
    user = await id("insert into users (email, full_name, password_hash, role) values ('hr@example.com', 'HR Person', 'x', 'hr_admin') returning id");
    structure = await id("insert into salary_structures (employee_id, effective_from, revision_no, reason) values ($1, '2026-01-01', 1, 'Joining') returning id", [employee]);
    ({ run, payslip } = await previewRun('2026-11-01', 30));
  });

  it('store only the last four characters of bank and identity numbers', async () => {
    await refuses(db.query("update employees set bank_account_last4 = '123456789012' where id = $1", [employee]), '23514');
    await refuses(db.query("update employees set pan_last4 = 'ABCDE1234F' where id = $1", [employee]), '23514');
    await refuses(db.query("update employees set uan_last4 = '100200300400' where id = $1", [employee]), '23514');
    await refuses(db.query("update payslips set bank_account_last4 = '123456789012' where id = $1", [payslip]), '23514');
    await db.query("update employees set bank_account_last4 = '9012', pan_last4 = '234F', uan_last4 = '0400' where id = $1", [employee]);
  });

  it('refuse a payslip whose totals do not add up', async () => {
    await refuses(db.query('update payslips set net_paise = 90000 where id = $1', [payslip]), '23514');
  });

  it('let a run move only along the workflow', async () => {
    // A run cannot start in a later stage, or skip one.
    await refuses(db.query("insert into payroll_runs (period, days_in_month, status, locked_at, locked_by) values ('2026-12-01', 31, 'locked', now(), $1)", [user]), 'PL003');
    await refuses(
      db.query("update payroll_runs set status = 'released', locked_at = now(), locked_by = $2, approved_at = now(), approved_by = $2, released_at = now(), released_by = $2 where id = $1", [run, user]),
      'PL003',
    );
    await refuses(db.query("update payroll_runs set status = 'approved', locked_at = now(), locked_by = $2, approved_at = now(), approved_by = $2 where id = $1", [run, user]), 'PL003');
    // It cannot be locked without saying who locked it and when.
    await refuses(db.query("update payroll_runs set status = 'locked' where id = $1", [run]), '23514');
    await db.query("update payroll_runs set status = 'locked', locked_at = now(), locked_by = $2 where id = $1", [run, user]);
    // One month has one run.
    await refuses(db.query("insert into payroll_runs (period, days_in_month) values ('2026-11-01', 30)"), '23505');
  });

  it('refuse every edit to a locked run and to what is inside it', async () => {
    await refuses(db.query('update payroll_attendance set absent_days = 2 where run_id = $1', [run]), 'PL001');
    await refuses(db.query('delete from payroll_attendance where run_id = $1', [run]), 'PL001');
    await refuses(db.query("insert into payroll_adjustments (run_id, employee_id, type, amount_paise) values ($1, $2, 'bonus', 100)", [run, employee]), 'PL001');
    await refuses(db.query('update payroll_adjustments set amount_paise = 999 where run_id = $1', [run]), 'PL001');
    await refuses(db.query('update payslips set gross_paise = 200000, net_paise = 180000 where id = $1', [payslip]), 'PL001');
    await refuses(db.query('delete from payslips where id = $1', [payslip]), 'PL001');
    await refuses(db.query('update payslip_lines set amount_paise = 5 where payslip_id = $1', [payslip]), 'PL001');
    await refuses(db.query('delete from payslip_lines where payslip_id = $1', [payslip]), 'PL001');
    await refuses(db.query('update payroll_runs set net_paise = 5 where id = $1', [run]), 'PL001');
    await refuses(db.query('delete from payroll_runs where id = $1', [run]), 'PL001');

    const row = await db.one<{ absent_days: number; gross_paise: number; amount_paise: number }>(
      `select a.absent_days, p.gross_paise, l.amount_paise
         from payroll_attendance a
         join payslips p on p.run_id = a.run_id
         join payslip_lines l on l.payslip_id = p.id
        where a.run_id = $1`,
      [run],
    );
    expect(row).toEqual({ absent_days: 1, gross_paise: 100000, amount_paise: 100000 });
  });

  it('remove a run that is not locked together with everything inside it', async () => {
    const other = await previewRun('2026-12-01', 31);
    await db.query('delete from payroll_runs where id = $1', [other.run]);
    expect(await count('payroll_attendance', 'run_id', other.run)).toBe(0);
    expect(await count('payroll_adjustments', 'run_id', other.run)).toBe(0);
    expect(await count('payslips', 'run_id', other.run)).toBe(0);
    expect(await count('payslip_lines', 'payslip_id', other.payslip)).toBe(0);
    // The locked run next to it is untouched.
    expect(await count('payslips', 'run_id', run)).toBe(1);
  });

  it('keep the audit log append-only', async () => {
    await db.query("insert into audit_log (user_name, user_role, action, entity_type, summary) values ('HR Person', 'HR Admin', 'create', 'employee', 'Added employee EMP0001')");
    await refuses(db.query("update audit_log set summary = 'Rewritten'"), 'PL002');
    await refuses(db.query('delete from audit_log'), 'PL002');
    const row = await db.one<{ summary: string }>('select summary from audit_log');
    expect(row?.summary).toBe('Added employee EMP0001');
  });

  it('retire the published demo passwords: a demo account is left with no password, other accounts are untouched', async () => {
    // A demo account as an earlier version stored it, in a database that the migration then reaches.
    const demo = await id("insert into users (email, full_name, password_hash, role, is_demo) values ('demo@example.com', 'Demo Person', 'stored-by-an-earlier-version', 'finance', true) returning id");
    await db.query(fs.readFileSync(new URL('../migrations/003_retire_demo_passwords.sql', import.meta.url), 'utf8'));

    const rows = await db.many<{ id: number; password_hash: string; token_version: number }>('select id, password_hash, token_version from users order by id');
    const changed = rows.find((row) => row.id === demo);
    // A well-formed value made of random bytes: the sign-in code reads it like any other, and refuses.
    expect(changed?.password_hash).toMatch(/^scrypt\$32768\$8\$1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{86}$/);
    expect(await verifyPassword(newPassword(), changed?.password_hash ?? '')).toBe(false);
    // Sessions that were opened with the old password end.
    expect(changed?.token_version).toBe(1);
    expect(rows.find((row) => row.id === user)).toMatchObject({ password_hash: 'x', token_version: 0 });
    const noted = await db.one<{ n: number }>("select count(*) as n from audit_log where summary = 'Replaced the published passwords of the demo logins (1) with passwords that nobody knows'");
    expect(noted?.n).toBe(1);
  });
});