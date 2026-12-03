// End-to-end API tests: a real server on a real PostgreSQL, loaded with the demo company.
// The tests in this file run in order and build on each other.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { start, type Running } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { db } from '../src/db/pool.ts';
import { payslipRepo } from '../src/db/repositories/payslip.repo.ts';
import { setReady } from '../src/services/health.service.ts';
import { DATABASE_URL, FIXED_NOW, makeApi, newPassword, newSecret, type Api } from './helpers.ts';

let running: Running;
let api: Api;
// The secret that signs the login tokens, made for this run. The last tests restart the server
// with the same one, so a token from before the restart is still a genuine token.
const SECRET = newSecret();
const T: Record<string, string> = {}; // tokens by role
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ME: Record<string, any> = {}; // signed-in accounts by role
let novemberId = 0;
let octoberId = 0;
let demoToken = ''; // a session at the demo HR Admin login, opened before demo mode is switched off

const ok = (r: { status: number; body: unknown }, status = 200) => expect(r.status, JSON.stringify(r.body)).toBe(status);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function run(id: number, role = 'hr_admin'): Promise<any> {
  const r = await api.get(`/api/payroll-runs/${id}`, T[role]);
  ok(r);
  return r.body;
}

beforeAll(async () => {
  const config = loadConfig({
    NODE_ENV: 'test',
    PORT: '0',
    DATABASE_URL,
    JWT_SECRET: SECRET,
    DEMO_MODE: 'true',
    RATE_LIMITS: 'false',
    FAST_PASSWORD_HASH: 'true',
    LOG_REQUESTS: 'false',
    FIXED_NOW,
  });
  running = await start(config, () => undefined);
  api = makeApi(`http://127.0.0.1:${running.port}`);
});

afterAll(async () => {
  await running?.close();
});

describe('system', () => {
  it('answers the health check from a real database query', async () => {
    const r = await api.get('/api/health');
    ok(r);
    expect(r.body).toMatchObject({ status: 'ok', database: 'ok' });
    ok(await api.get('/health'));
  });

  it('describes itself: OpenAPI document and documentation page', async () => {
    const r = await api.get('/api/openapi.json');
    ok(r);
    expect(r.body.openapi).toMatch(/^3\./);
    expect(r.body.paths['/api/payroll-runs/{id}/calculate'].post.security).toEqual([{ bearerAuth: [] }]);
    expect(r.body.paths['/api/auth/login'].post.security).toEqual([]);
    const page = await api.get('/docs');
    ok(page);
    expect(page.headers.get('content-type')).toContain('text/html');
  });

  it('answers an unknown route with a clear JSON error', async () => {
    const r = await api.get('/api/no-such-thing');
    ok(r, 404);
    expect(r.body.error.code).toBe('route_not_found');
    expect(r.body.error.requestId).toBeTruthy();
  });

  it('asks callers to wait while the start-up data is still loading', async () => {
    setReady(false);
    try {
      const health = await api.get('/api/health');
      ok(health, 503);
      expect(health.body).toMatchObject({ status: 'starting', database: 'ok' });
      const other = await api.get('/api/config');
      ok(other, 503);
      expect(other.body.error.code).toBe('starting');
      expect(other.headers.get('retry-after')).toBe('5');
    } finally {
      setReady(true);
    }
    ok(await api.get('/api/config'));
  });
});

describe('signing in and permissions', () => {
  it('offers one demo login per role, with no password, and signs each of them in', async () => {
    const config = await api.get('/api/config');
    ok(config);
    expect(config.body.demoMode).toBe(true);
    expect(config.body.demoLogins.map((l: { role: string }) => l.role).sort()).toEqual(['employee', 'finance', 'hr_admin']);
    // A demo account has no password that anybody knows, so none can be published.
    expect(JSON.stringify(config.body)).not.toMatch(/password/i);
    for (const login of config.body.demoLogins) {
      const r = await api.post('/api/auth/demo-login', null, { role: login.role });
      ok(r);
      expect(r.body.user).toMatchObject({ role: login.role, email: login.email, isDemo: true });
      T[login.role] = r.body.token;
      ME[login.role] = r.body.user;
    }
    const unknown = await api.post('/api/auth/demo-login', null, { role: 'owner' });
    ok(unknown, 400);
    expect(unknown.body.error.fields.role).toBe('Role must be one of: hr_admin, finance, employee.');
    ok(await api.post('/api/auth/demo-login', null, {}), 400);
    ok(await api.post('/api/auth/demo-login', null, { role: 'hr_admin', email: ME.finance.email }), 400);
  });

  it('refuses a wrong password, a missing token and a forged token', async () => {
    const wrong = await api.post('/api/auth/login', null, { email: ME.hr_admin.email, password: newPassword() });
    ok(wrong, 401);
    expect(wrong.body.error.code).toBe('invalid_credentials');
    ok(await api.get('/api/employees'), 401);
    ok(await api.get('/api/employees', `${T.hr_admin}x`), 401);
  });

  it('checks the role: spot checks by name', async () => {
    ok(await api.get('/api/employees', T.employee), 403);
    ok(await api.get('/api/payroll-runs', T.employee), 403);
    ok(await api.get('/api/audit-log', T.employee), 403);
    ok(await api.post('/api/departments', T.finance, { code: 'LAB', name: 'Research lab' }), 403);
    ok(await api.get('/api/users', T.finance), 403);
    ok(await api.get('/api/employees', T.finance));
  });

  it('refuses every protected route without a token, and with a role that is not allowed', async () => {
    const document = (await api.get('/api/openapi.json')).body;
    const open: string[] = [];
    let protectedRoutes = 0;
    let refusals = 0;
    for (const [path, operations] of Object.entries<Record<string, { 'x-roles': string | string[] }>>(document.paths)) {
      for (const [name, operation] of Object.entries(operations)) {
        // HTTP method names are case-sensitive: a request sent as "patch" is refused before it reaches the API.
        const method = name.toUpperCase();
        const label = `${method} ${path}`;
        const roles = operation['x-roles'];
        if (roles === 'public') {
          open.push(label);
          continue;
        }
        expect(Array.isArray(roles) && roles.length > 0, `${label} must name its roles`).toBe(true);
        // The role check runs before the input is read, so a refused call can never change anything.
        const address = path.replace(/\{[^}]+\}/g, '1');
        expect((await api.request(method, address)).status, `${label} without a token`).toBe(401);
        for (const role of ['hr_admin', 'finance', 'employee']) {
          if (roles.includes(role)) continue;
          const refused = await api.request(method, address, T[role]);
          expect(refused.status, `${label} as ${role}`).toBe(403);
          expect(refused.body.error.code).toBe('forbidden');
          refusals += 1;
        }
        protectedRoutes += 1;
      }
    }
    // Nothing else may ever be reachable without signing in.
    expect(open.sort()).toEqual(['GET /api/config', 'GET /api/health', 'GET /api/openapi.json', 'POST /api/auth/demo-login', 'POST /api/auth/login']);
    expect(protectedRoutes).toBe(62);
    expect(refusals).toBeGreaterThan(70);
  });

  it('documents every route: path parameters and request bodies are described', async () => {
    const document = (await api.get('/api/openapi.json')).body;
    let bodies = 0;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const [path, operations] of Object.entries<Record<string, any>>(document.paths)) {
      for (const [method, operation] of Object.entries(operations)) {
        const label = `${method.toUpperCase()} ${path}`;
        expect(operation.summary, `${label}: summary`).toBeTruthy();
        for (const [, name] of path.matchAll(/\{([^}]+)\}/g)) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const found = (operation.parameters ?? []).some((parameter: any) => parameter.in === 'path' && parameter.name === name && parameter.required === true);
          expect(found, `${label}: path parameter "${name}"`).toBe(true);
        }
        if (!operation.requestBody) continue;
        const schema = operation.requestBody.content['application/json'].schema;
        expect(schema.type, `${label}: request body`).toBe('object');
        expect(Object.keys(schema.properties ?? {}).length, `${label}: fields of the request body`).toBeGreaterThan(0);
        bodies += 1;
      }
    }
    expect(bodies).toBeGreaterThan(20);
  });

  it('never stores passwords in an answer', async () => {
    const r = await api.get('/api/users', T.hr_admin);
    ok(r);
    expect(JSON.stringify(r.body)).not.toMatch(/password|scrypt/i);
  });

  it('keeps passwords only as salted hashes', async () => {
    const rows = await db.many<{ email: string; password_hash: string }>('select email, password_hash from users order by id');
    expect(rows.length).toBeGreaterThanOrEqual(5);
    for (const row of rows) {
      expect(row.password_hash, row.email).toMatch(/^scrypt\$\d+\$\d+\$\d+\$[A-Za-z0-9_-]{16,}\$[A-Za-z0-9_-]{40,}$/);
    }
    // Every account has a salt of its own, so no two stored values are the same.
    expect(new Set(rows.map((row) => row.password_hash)).size).toBe(rows.length);
  });
});

describe('employee master', () => {
  it('holds the 25 demo employees', async () => {
    const r = await api.get('/api/employees?pageSize=200', T.hr_admin);
    ok(r);
    expect(r.body.total).toBe(25);
    expect(r.body.employees[0].employeeCode).toBe('EMP0001');
    for (const employee of r.body.employees) expect(employee.bankAccountLast4).toMatch(/^\d{4}$/);
  });

  it('refuses a full bank account number, under any field name', async () => {
    const base = { fullName: 'Test Person', workEmail: 'test.person@northfield.example', departmentId: 1, designation: 'Tester', joiningDate: '2026-11-02' };
    const unknownField = await api.post('/api/employees', T.hr_admin, { ...base, bankAccountNumber: '123456789012' });
    ok(unknownField, 400);
    expect(unknownField.body.error.fields.bankAccountNumber).toMatch(/last 4 digits/);
    const tooLong = await api.post('/api/employees', T.hr_admin, { ...base, bankAccountLast4: '123456789012' });
    ok(tooLong, 400);
    expect(tooLong.body.error.fields.bankAccountLast4).toMatch(/last 4 digits/);
    const after = await api.get('/api/employees?pageSize=1', T.hr_admin);
    expect(after.body.total).toBe(25);
  });

  it('adds an employee with only the last four digits and records it in the audit log', async () => {
    const r = await api.post('/api/employees', T.hr_admin, {
      fullName: 'Test Person',
      workEmail: 'Test.Person@northfield.example',
      departmentId: 1,
      designation: 'Tester',
      joiningDate: '2026-12-01',
      bankAccountLast4: '4321',
      dateOfBirth: '',
    });
    ok(r, 201);
    expect(r.body.employee).toMatchObject({ employeeCode: 'EMP0026', workEmail: 'test.person@northfield.example', bankAccountLast4: '4321', dateOfBirth: null, status: 'active' });
    const audit = await api.get(`/api/audit-log?entityType=employee&entityId=${r.body.employee.id}`, T.hr_admin);
    ok(audit);
    expect(audit.body.entries[0]).toMatchObject({ action: 'create', userName: ME.hr_admin.fullName });
  });
});

describe('payroll run workflow', () => {
  it('starts with three released months and November waiting for Finance', async () => {
    const r = await api.get('/api/payroll-runs', T.finance);
    ok(r);
    expect(r.body.runs.map((x: { period: string; status: string }) => `${x.period} ${x.status}`)).toEqual(['2026-11 locked', '2026-10 released', '2026-09 released', '2026-08 released']);
    novemberId = r.body.runs[0].id;
    octoberId = r.body.runs[1].id;
    const slips = await api.get(`/api/payroll-runs/${novemberId}/payslips`, T.finance);
    ok(slips);
    expect(slips.body.payslips.length).toBe(r.body.runs[0].employeeCount);
    const net = slips.body.payslips.reduce((sum: number, p: { netPaise: number }) => sum + p.netPaise, 0);
    expect(net).toBe(r.body.runs[0].netPaise);
  });

  it('does not let anyone edit a locked run', async () => {
    const attendance = await api.get(`/api/payroll-runs/${novemberId}/attendance`, T.hr_admin);
    ok(attendance);
    const someone = attendance.body.entries[0];
    const edit = await api.put(`/api/payroll-runs/${novemberId}/attendance`, T.hr_admin, { entries: [{ employeeId: someone.employeeId, paidLeaveDays: 0, unpaidLeaveDays: 1, absentDays: 0 }] });
    ok(edit, 409);
    expect(edit.body.error.code).toBe('run_locked');
    ok(await api.post(`/api/payroll-runs/${novemberId}/adjustments`, T.hr_admin, { employeeId: someone.employeeId, type: 'bonus', amountPaise: 100_000 }), 409);
    ok(await api.post(`/api/payroll-runs/${novemberId}/calculate`, T.hr_admin), 409);
    ok(await api.del(`/api/payroll-runs/${novemberId}`, T.hr_admin), 409);
  });

  it('lets only Finance approve, and only the figures Finance looked at', async () => {
    const before = await run(novemberId, 'finance');
    expect(before.actions).toMatchObject({ approve: true, sendBack: true, editInputs: false });
    ok(await api.post(`/api/payroll-runs/${novemberId}/approve`, T.hr_admin, { expectedVersion: before.run.version }), 403);
    ok(await api.post(`/api/payroll-runs/${novemberId}/approve`, T.finance, {}), 400);
    const stale = await api.post(`/api/payroll-runs/${novemberId}/approve`, T.finance, { expectedVersion: before.run.version - 1 });
    ok(stale, 409);
    expect(stale.body.error.code).toBe('version_mismatch');
    const approved = await api.post(`/api/payroll-runs/${novemberId}/approve`, T.finance, { expectedVersion: before.run.version });
    ok(approved);
    expect(approved.body.run).toMatchObject({ status: 'approved', approvedByName: ME.finance.fullName });
  });

  it('needs a reason to change anything after approval', async () => {
    ok(await api.post(`/api/payroll-runs/${novemberId}/reopen`, T.hr_admin, {}), 400);
    ok(await api.post(`/api/payroll-runs/${novemberId}/reopen`, T.hr_admin, { reason: 'no' }), 400);
    const reopened = await api.post(`/api/payroll-runs/${novemberId}/reopen`, T.hr_admin, { reason: 'One attendance entry has to be corrected.' });
    ok(reopened);
    expect(reopened.body.run).toMatchObject({ status: 'preview', revision: 1, approvedAt: null });
    expect(reopened.body.events.at(-1)).toMatchObject({ action: 'reopened', reason: 'One attendance entry has to be corrected.' });
    const audit = await api.get('/api/audit-log?action=reopen', T.finance);
    ok(audit);
    expect(audit.body.entries[0].reason).toBe('One attendance entry has to be corrected.');
  });

  it('leaves nothing half-finished when a calculation fails part-way', async () => {
    const before = await run(novemberId);
    const slipsBefore = await api.get(`/api/payroll-runs/${novemberId}/payslips`, T.hr_admin);

    // Let the real work happen (old payslips deleted, new ones inserted), then fail.
    const original = payslipRepo.replaceForRun;
    payslipRepo.replaceForRun = async (...args) => {
      await original.apply(payslipRepo, args);
      throw new Error('Simulated failure in the middle of a payroll run');
    };
    try {
      const failed = await api.post(`/api/payroll-runs/${novemberId}/calculate`, T.hr_admin);
      ok(failed, 500);
      expect(failed.body.error.code).toBe('server_error');
      expect(JSON.stringify(failed.body)).not.toContain('Simulated failure');
    } finally {
      payslipRepo.replaceForRun = original;
    }

    const after = await run(novemberId);
    expect(after.run).toEqual(before.run);
    const slipsAfter = await api.get(`/api/payroll-runs/${novemberId}/payslips`, T.hr_admin);
    expect(slipsAfter.body.payslips).toEqual(slipsBefore.body.payslips);
  });

  it('stops the whole calculation when one employee cannot be paid, and says who and why', async () => {
    const before = await run(novemberId);
    const slips = await api.get(`/api/payroll-runs/${novemberId}/payslips`, T.hr_admin);
    const someone = slips.body.payslips[0];
    const added = await api.post(`/api/payroll-runs/${novemberId}/adjustments`, T.hr_admin, { employeeId: someone.employeeId, type: 'loan_recovery', amountPaise: 900_000_000, note: 'Far more than the pay' });
    ok(added, 201);
    // Changing an input clears the preview: the run is a draft again until it is calculated.
    expect((await run(novemberId)).run).toMatchObject({ status: 'draft', employeeCount: 0, netPaise: 0 });

    const blocked = await api.post(`/api/payroll-runs/${novemberId}/calculate`, T.hr_admin);
    ok(blocked, 422);
    expect(blocked.body.error.code).toBe('calculation_blocked');
    expect(blocked.body.error.details.errors[0].employeeCode).toBe(someone.employeeCode);
    expect((await run(novemberId)).run.status).toBe('draft');

    ok(await api.del(`/api/payroll-runs/${novemberId}/adjustments/${added.body.adjustment.id}`, T.hr_admin), 204);
    const again = await api.post(`/api/payroll-runs/${novemberId}/calculate`, T.hr_admin);
    ok(again);
    expect(again.body.run).toMatchObject({ status: 'preview', netPaise: before.run.netPaise, grossPaise: before.run.grossPaise, employeeCount: before.run.employeeCount });
  });

  it('applies loss of pay for unpaid days', async () => {
    const slips = await api.get(`/api/payroll-runs/${novemberId}/payslips`, T.hr_admin);
    const someone = slips.body.payslips.find((p: { lopDays: number }) => p.lopDays === 0);
    const saved = await api.put(`/api/payroll-runs/${novemberId}/attendance`, T.hr_admin, { entries: [{ employeeId: someone.employeeId, paidLeaveDays: 0, unpaidLeaveDays: 2, absentDays: 1.5, note: 'Test entry' }] });
    ok(saved);
    const calculated = await api.post(`/api/payroll-runs/${novemberId}/calculate`, T.hr_admin);
    ok(calculated);
    const after = await api.get(`/api/payroll-runs/${novemberId}/payslips`, T.hr_admin);
    const changed = after.body.payslips.find((p: { employeeId: number }) => p.employeeId === someone.employeeId);
    expect(changed).toMatchObject({ lopDays: 3.5, payableDays: 26.5 });
    expect(changed.grossPaise).toBeLessThan(someone.grossPaise);

    const slip = await api.get(`/api/payslips/${changed.id}`, T.hr_admin);
    ok(slip);
    const p = slip.body.payslip;
    const basic = p.lines.find((line: { code: string }) => line.code === 'BASIC');
    // Basic x 26.5 / 30, rounded to the whole rupee.
    expect(basic.amountPaise).toBe(Math.round((basic.fullPaise * 26.5) / 30 / 100) * 100);
    expect(p.netPaise).toBe(p.grossPaise + p.reimbursementPaise - p.deductionPaise);
    expect(p.lopAmountPaise).toBeGreaterThan(0);
    expect(p.isFinal).toBe(false);
  });

  it('imports attendance from CSV: a dry run reports each bad row, a real import is all-or-nothing', async () => {
    const csv = ['employee_code,paid_leave_days,unpaid_leave_days,absent_days,note', 'EMP0001,1,0,0,Casual leave', 'EMP9999,0,1,0,', 'EMP0003,0,abc,0,'].join('\n');
    const dry = await api.post(`/api/payroll-runs/${novemberId}/attendance/import`, T.hr_admin, { csv, dryRun: true });
    ok(dry);
    expect(dry.body).toMatchObject({ dryRun: true, applied: false, totalRows: 3, validRows: 1, errorRows: 2 });
    expect(dry.body.rows[1].errors[0]).toMatch(/No employee has the code EMP9999/);
    expect(dry.body.rows[2].errors[0]).toMatch(/not a number of days/);

    const refused = await api.post(`/api/payroll-runs/${novemberId}/attendance/import`, T.hr_admin, { csv });
    ok(refused, 422);
    expect(refused.body.error.code).toBe('import_has_errors');
    const untouched = await api.get(`/api/payroll-runs/${novemberId}/attendance`, T.hr_admin);
    expect(untouched.body.entries.find((e: { employeeCode: string }) => e.employeeCode === 'EMP0001').paidLeaveDays).toBe(0);

    const good = await api.post(`/api/payroll-runs/${novemberId}/attendance/import`, T.hr_admin, { csv: csv.split('\n').slice(0, 2).join('\n') });
    ok(good);
    expect(good.body).toMatchObject({ applied: true, validRows: 1 });
    const imported = await api.get(`/api/payroll-runs/${novemberId}/attendance`, T.hr_admin);
    expect(imported.body.entries.find((e: { employeeCode: string }) => e.employeeCode === 'EMP0001')).toMatchObject({ paidLeaveDays: 1, source: 'csv', note: 'Casual leave' });
  });

  it('goes through lock, approval and release, and is final afterwards', async () => {
    const calculated = await api.post(`/api/payroll-runs/${novemberId}/calculate`, T.hr_admin);
    ok(calculated);
    ok(await api.post(`/api/payroll-runs/${novemberId}/release`, T.hr_admin, { expectedVersion: calculated.body.run.version }), 409);
    const locked = await api.post(`/api/payroll-runs/${novemberId}/lock`, T.hr_admin, { expectedVersion: calculated.body.run.version });
    ok(locked);
    ok(await api.post(`/api/payroll-runs/${novemberId}/lock`, T.finance, {}), 403);
    const approved = await api.post(`/api/payroll-runs/${novemberId}/approve`, T.finance, { expectedVersion: locked.body.run.version });
    ok(approved);
    ok(await api.post(`/api/payroll-runs/${novemberId}/release`, T.finance, { expectedVersion: approved.body.run.version }), 403);
    const released = await api.post(`/api/payroll-runs/${novemberId}/release`, T.hr_admin, { expectedVersion: approved.body.run.version });
    ok(released);
    expect(released.body.run.status).toBe('released');
    expect(released.body.actions).toEqual({ editInputs: false, calculate: false, lock: false, unlock: false, sendBack: false, approve: false, reopen: false, release: false, remove: false });
    const reopen = await api.post(`/api/payroll-runs/${novemberId}/reopen`, T.hr_admin, { reason: 'Trying to change a released run.' });
    ok(reopen, 409);
    expect(reopen.body.error.code).toBe('invalid_transition');
  });
});

describe('payslips and the employee portal', () => {
  it('shows an employee only their own released payslips', async () => {
    const mine = await api.get('/api/me/payslips', T.employee);
    ok(mine);
    expect(mine.body.payslips.map((p: { period: string }) => p.period)).toEqual(['2026-11', '2026-10', '2026-09', '2026-08']);
    ok(await api.get(`/api/payslips/${mine.body.payslips[0].id}`, T.employee));

    const october = await api.get(`/api/payroll-runs/${octoberId}/payslips`, T.hr_admin);
    const someoneElse = october.body.payslips.find((p: { employeeId: number }) => p.employeeId !== ME.employee.employeeId);
    ok(await api.get(`/api/payslips/${someoneElse.id}`, T.employee), 404);
    ok(await api.get(`/api/payslips/${someoneElse.id}/pdf`, T.employee), 404);
    ok(await api.get(`/api/payslips/${someoneElse.id}`, T.finance));
  });

  it('produces a payslip PDF with the amount in words', async () => {
    const mine = await api.get('/api/me/payslips', T.employee);
    const id = mine.body.payslips[1].id;
    const slip = await api.get(`/api/payslips/${id}`, T.employee);
    ok(slip);
    expect(slip.body.payslip.netInWords).toMatch(/^Rupees .+ Only$/);
    expect(slip.body.payslip.company.companyName).toBe('Northfield Systems Pvt. Ltd.');
    const pdf = await api.get(`/api/payslips/${id}/pdf`, T.employee);
    ok(pdf);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    expect(pdf.headers.get('content-disposition')).toMatch(/attachment; filename="payslip-2026-10-EMP\d{4}\.pdf"/);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    expect((pdf.body as Buffer).length).toBeGreaterThan(1500);
  });

  it('adds up the year to date and takes a correction request', async () => {
    const summary = await api.get('/api/me/summary', T.employee);
    ok(summary);
    expect(summary.body.financialYearLabel).toBe('FY 2026-27');
    expect(summary.body.months.length).toBe(4);
    const gross = summary.body.months.reduce((sum: number, m: { grossPaise: number }) => sum + m.grossPaise, 0);
    expect(summary.body.ytd.grossPaise).toBe(gross);
    for (const month of summary.body.months) expect(month.deductionPaise).toBe(month.pfPaise + month.ptPaise + month.tdsPaise + month.otherDeductionPaise);

    const withNumber = await api.post('/api/me/requests', T.employee, { category: 'bank', subject: 'New bank account', details: 'Please change my account to 123456789012 from next month.' });
    ok(withNumber, 400);
    expect(withNumber.body.error.fields.details).toMatch(/never stores full bank account/);
    const raised = await api.post('/api/me/requests', T.employee, { category: 'bank', period: '2026-11', subject: 'New bank account', details: 'Please change my salary account. The new one ends with 4417.' });
    ok(raised, 201);
    expect(raised.body.request).toMatchObject({ status: 'open', period: '2026-11' });
    ok(await api.patch(`/api/requests/${raised.body.request.id}`, T.employee, { status: 'resolved', response: 'Done.' }), 403);
    ok(await api.patch(`/api/requests/${raised.body.request.id}`, T.hr_admin, { status: 'resolved' }), 400);
    const closed = await api.patch(`/api/requests/${raised.body.request.id}`, T.hr_admin, { status: 'resolved', response: 'Updated for the December payroll.' });
    ok(closed);
    expect(closed.body.request.handledByName).toBe(ME.hr_admin.fullName);
  });
});

describe('reports, dashboard and audit log', () => {
  it('builds every report, and the salary register agrees with the run', async () => {
    const october = await run(octoberId, 'finance');
    const register = await api.get('/api/reports/salary-register?period=2026-10', T.finance);
    ok(register);
    expect(register.body.report.rows.length).toBe(october.run.employeeCount);
    expect(register.body.report.totals).toMatchObject({ netPaise: october.run.netPaise, grossPaise: october.run.grossPaise, deductionPaise: october.run.deductionPaise });
    for (const key of ['department-cost', 'statutory-summary', 'ytd-earnings']) {
      const r = await api.get(`/api/reports/${key}?financialYear=2026`, T.hr_admin);
      ok(r);
      expect(r.body.report.rows.length).toBeGreaterThan(0);
      expect(r.body.report.totals).toBeTruthy();
    }
    const filtered = await api.get('/api/reports/salary-register?period=2026-10&departmentId=1', T.finance);
    ok(filtered);
    expect(filtered.body.report.rows.length).toBeLessThan(register.body.report.rows.length);
    ok(await api.get('/api/reports/no-such-report', T.finance), 400);
  });

  it('exports a report as CSV and as PDF', async () => {
    const csv = await api.get('/api/reports/salary-register/export?period=2026-10&format=csv', T.finance);
    ok(csv);
    expect(csv.headers.get('content-type')).toContain('text/csv');
    const text = (csv.body as Buffer).toString('utf8');
    expect(text).toContain('Net pay (INR)');
    expect(text.trim().split('\r\n').length).toBeGreaterThan(20);
    const pdf = await api.get('/api/reports/department-cost/export?financialYear=2026&format=pdf', T.finance);
    ok(pdf);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('fills the dashboard', async () => {
    const r = await api.get('/api/dashboard', T.finance);
    ok(r);
    expect(r.body.currentPeriod).toBe('2026-11');
    expect(r.body.headline).toMatchObject({ period: '2026-11', isCurrentMonth: true, status: 'released' });
    expect(r.body.headline.costPaise).toBe(r.body.headline.grossPaise + r.body.headline.reimbursementPaise);
    expect(r.body.trend.map((t: { period: string }) => t.period)).toEqual(['2026-08', '2026-09', '2026-10', '2026-11']);
    expect(r.body.departmentSplit.length).toBeGreaterThan(3);
    expect(r.body.pendingApprovals).toEqual([]);
    expect(r.body.headcount.total).toBe(26);
  });

  it('keeps an audit trail that cannot be rewritten', async () => {
    const r = await api.get('/api/audit-log?pageSize=100', T.hr_admin);
    ok(r);
    expect(r.body.total).toBeGreaterThan(100);
    for (const action of ['calculate', 'lock', 'approve', 'release', 'import']) {
      const found = await api.get(`/api/audit-log?action=${action}&pageSize=1`, T.hr_admin);
      expect(found.body.total, action).toBeGreaterThan(0);
      expect(found.body.entries[0].userName).toBeTruthy();
      expect(found.body.entries[0].occurredAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    }
    const csv = await api.get('/api/audit-log/export?action=approve', T.hr_admin);
    ok(csv);
    expect((csv.body as Buffer).toString('utf8')).toContain('Approved the November 2026 payroll');
  });
});

describe('correction requests', () => {
  it('names an empty subject, and empty details, as required', async () => {
    const r = await api.post('/api/me/requests', T.employee, { category: 'salary', subject: '', details: '' });
    ok(r, 400);
    expect(r.body.error.fields).toMatchObject({ subject: 'Subject is required.', details: 'Details is required.' });
    const short = await api.post('/api/me/requests', T.employee, { category: 'salary', subject: 'ab', details: 'Long enough details.' });
    ok(short, 400);
    expect(short.body.error.fields.subject).toBe('Subject must be at least 3 characters.');
  });

  it('lets HR put a request in review without a response, but not close it without one', async () => {
    const list = await api.get('/api/requests?status=open', T.hr_admin);
    ok(list);
    const request = list.body.requests[0];
    expect(request).toBeTruthy();
    const review = await api.patch(`/api/requests/${request.id}`, T.hr_admin, { status: 'in_review', response: '' });
    ok(review);
    expect(review.body.request).toMatchObject({ status: 'in_review', response: null });
    const close = await api.patch(`/api/requests/${request.id}`, T.hr_admin, { status: 'resolved', response: '' });
    ok(close, 400);
    expect(close.body.error.fields.response).toBe('Write a short response for the employee before closing the request.');
    const number = await api.patch(`/api/requests/${request.id}`, T.hr_admin, { status: 'resolved', response: 'Paid into account 123456789012.' });
    ok(number, 400);
    expect(number.body.error.fields.response).toMatch(/never stores full bank account/);
    const closed = await api.patch(`/api/requests/${request.id}`, T.hr_admin, { status: 'resolved', response: 'Corrected in the next payroll.' });
    ok(closed);
    expect(closed.body.request).toMatchObject({ status: 'resolved', response: 'Corrected in the next payroll.' });
    const again = await api.patch(`/api/requests/${request.id}`, T.hr_admin, { status: 'rejected', response: 'Changed my mind' });
    ok(again, 409);
    expect(again.body.error.code).toBe('request_closed');
  });

  it('names an empty department code as required', async () => {
    const r = await api.post('/api/departments', T.hr_admin, { code: '', name: '' });
    ok(r, 400);
    expect(r.body.error.fields).toMatchObject({ code: 'Code is required.', name: 'Name is required.' });
  });
});

describe('demo reset', () => {
  it('puts the demo company back, keeps the people at the demo logins signed in, and removes logins added by hand', async () => {
    // As in a database that was upgraded from an earlier version: the session counter of its demo
    // accounts is higher than that of a newly created account.
    await db.query('update users set token_version = token_version + 3 where is_demo');
    ok(await api.get('/api/auth/me', T.hr_admin), 401);
    const hr = await api.post('/api/auth/demo-login', null, { role: 'hr_admin' });
    ok(hr);
    const finance = await api.post('/api/auth/demo-login', null, { role: 'finance' });
    ok(finance);
    const own = { email: 'own.login@example.com', password: newPassword() };
    ok(await api.post('/api/users', hr.body.token, { email: own.email, fullName: 'Own Login', role: 'finance', password: own.password }), 201);
    const ownSession = await api.post('/api/auth/login', null, own);
    ok(ownSession);

    const reset = await api.post('/api/demo/reset', hr.body.token, {});
    ok(reset);
    expect(reset.body).toMatchObject({ ok: true, employees: 25, runs: 4 });

    // The person who asked for the reset, and a colleague at another demo login, are still signed in as themselves.
    const me = await api.get('/api/auth/me', hr.body.token);
    ok(me);
    expect(me.body.user).toMatchObject({ email: ME.hr_admin.email, role: 'hr_admin', isDemo: true });
    const runs = await api.get('/api/payroll-runs', finance.body.token);
    ok(runs);
    expect(runs.body.runs.map((x: { period: string; status: string }) => `${x.period} ${x.status}`)).toEqual(['2026-11 locked', '2026-10 released', '2026-09 released', '2026-08 released']);
    // The login that was added by hand went with the data, and so did its session.
    ok(await api.get('/api/auth/me', ownSession.body.token), 401);
    ok(await api.post('/api/auth/login', null, own), 401);
    const audit = await api.get('/api/audit-log?action=reset', hr.body.token);
    ok(audit);
    expect(audit.body.entries[0].summary).toBe(`Reset the demo data to its starting state (asked for by ${ME.hr_admin.fullName})`);
    demoToken = hr.body.token;
  });
});

// Last in this file: it restarts the server with other settings on the same database.
describe('demo mode switched off on a database that holds the demo company', () => {
  it('closes the demo sign-in, and creates an HR Admin login from the environment so that somebody can still get in', async () => {
    ok(await api.get('/api/auth/me', demoToken));
    await running.close();
    const admin = { email: 'owner@example.com', password: newPassword() };
    const lines: string[] = [];
    const config = loadConfig({
      NODE_ENV: 'test',
      PORT: '0',
      DATABASE_URL,
      JWT_SECRET: SECRET,
      DEMO_MODE: 'false',
      ADMIN_EMAIL: admin.email,
      ADMIN_PASSWORD: admin.password,
      RATE_LIMITS: 'false',
      FAST_PASSWORD_HASH: 'true',
      LOG_REQUESTS: 'false',
      FIXED_NOW,
    });
    running = await start(config, (line) => lines.push(line));
    api = makeApi(`http://127.0.0.1:${running.port}`);

    const shown = await api.get('/api/config');
    ok(shown);
    expect(shown.body).toMatchObject({ demoMode: false, demoLogins: [] });
    const demo = await api.post('/api/auth/demo-login', null, { role: 'hr_admin' });
    ok(demo, 403);
    expect(demo.body.error.code).toBe('demo_off');
    // A session that was opened at a demo login while demo mode was on ends too, although its token is genuine.
    const earlier = await api.get('/api/employees', demoToken);
    ok(earlier, 401);
    expect(earlier.body.error).toMatchObject({ code: 'unauthorized', message: 'The demo logins are switched off. Please sign in with your own login.' });

    // The demo accounts have no password that anybody knows, so without this nobody could sign in.
    expect(lines).toContain(`[setup] created the first HR Admin login for ${admin.email}`);
    const signedIn = await api.post('/api/auth/login', null, { email: admin.email, password: admin.password });
    ok(signedIn);
    expect(signedIn.body.user).toMatchObject({ role: 'hr_admin', isDemo: false });
    const employees = await api.get('/api/employees?pageSize=1', signedIn.body.token);
    ok(employees);
    expect(employees.body.total).toBe(25);
  });

  it('does not create the login a second time', async () => {
    await running.close();
    const lines: string[] = [];
    const config = loadConfig({ NODE_ENV: 'test', PORT: '0', DATABASE_URL, JWT_SECRET: newSecret(), DEMO_MODE: 'false', ADMIN_EMAIL: 'second.owner@example.com', ADMIN_PASSWORD: newPassword(), RATE_LIMITS: 'false', FAST_PASSWORD_HASH: 'true', LOG_REQUESTS: 'false', FIXED_NOW });
    running = await start(config, (line) => lines.push(line));
    expect(lines.filter((line) => line.startsWith('[setup]'))).toEqual([]);
    const admins = await db.one<{ n: number }>("select count(*) as n from users where role = 'hr_admin' and not is_demo");
    expect(admins?.n).toBe(1);
  });
});
