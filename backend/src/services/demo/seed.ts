// Loads the demo company: about 25 fictional employees, three released payroll months and one
// month that is locked and waiting for Finance.
//
// Nothing is inserted directly. Every record goes through the same services the API uses, so the
// demo data obeys every rule (validation, the run workflow, the database guards) and arrives with
// a complete audit trail. Every id comes from the database. The months are worked out from the
// date on which the data is loaded, so the demo always looks current.
import { randomBytes } from 'node:crypto';
import type { DemoResetResponse, RequestStatus } from '../../api.ts';
import { cfg } from '../../context.ts';
import { db, tx } from '../../db/pool.ts';
import { componentRepo } from '../../db/repositories/component.repo.ts';
import { employeeRepo } from '../../db/repositories/employee.repo.ts';
import { payslipRepo } from '../../db/repositories/payslip.repo.ts';
import { runRepo } from '../../db/repositories/run.repo.ts';
import { userRepo } from '../../db/repositories/user.repo.ts';
import { forbidden } from '../../http/errors.ts';
import { addMonths, financialYearOf, periodOf, periodStart, todayIn, zonedTime } from '../../lib/dates.ts';
import type { StructureBody } from '../../schemas.ts';
import { SYSTEM_ACTOR, type Actor, type Svc } from '../../types.ts';
import { addAdjustment } from '../adjustment.service.ts';
import { saveAttendance } from '../attendance.service.ts';
import { record } from '../audit.service.ts';
import { updateCompany } from '../company.service.ts';
import { ensureStandardComponents } from '../component.service.ts';
import { createDepartment } from '../department.service.ts';
import { createEmployee, updateEmployee } from '../employee.service.ts';
import { createRequest, updateRequest } from '../request.service.ts';
import { approveRun, calculateRun, createRun, lockRun, releaseRun } from '../run.service.ts';
import { createRevision } from '../structure.service.ts';
import { createUser } from '../user.service.ts';
import {
  DEMO_BANKS,
  DEMO_COMPANY,
  DEMO_DEPARTMENTS,
  DEMO_EMPLOYEES,
  DEMO_EXIT,
  DEMO_INACTIVE,
  DEMO_MONTHS,
  DEMO_RAISES,
  DEMO_REQUESTS,
  demoEmail,
  type DemoEmployee,
  type DemoRequest,
} from './data.ts';

/** Held while demo data is loaded, so two servers starting together cannot both load it. */
const SEED_LOCK = 728_302;
const MINUTE = 60_000;
const HOUR = 3_600_000;

export type DemoCounts = { employees: number; runs: number; payslips: number };

type MonthIndex = 0 | 1 | 2 | 3;
type Pay = Pick<DemoEmployee, 'basic' | 'hraPercent' | 'special' | 'medical' | 'tds'>;
type StepTimes = { created: Date; attendance: Date; adjustments: Date; calculated: Date; locked: Date; approved: Date; released: Date };

const pad = (value: number): string => String(value).padStart(2, '0');
const rupees = (amount: number): number => amount * 100;

/**
 * The password of a demo account: random, used once to create the account and then forgotten.
 * Nobody can sign in to a demo account with a password; the demo sign-in is the only way in.
 * (The ending makes sure the password rule, a letter and a number, is always met.)
 */
const unknownPassword = (): string => `${randomBytes(24).toString('base64url')}a1`;

/**
 * The four demo months, oldest first. The last one is the month whose payroll would be with
 * Finance right now: this month from the 25th onwards, otherwise last month.
 */
export function demoPeriods(now: Date, timeZone: string): [string, string, string, string] {
  const day = todayIn(timeZone, now);
  const current = periodOf(day);
  const latest = Number(day.slice(8, 10)) >= 25 ? current : addMonths(current, -1);
  return [addMonths(latest, -3), addMonths(latest, -2), addMonths(latest, -1), latest];
}

/** The salary structure of a demo employee, as the structure editor would send it. */
function structureLines(pay: Pay, component: (code: string) => number): StructureBody['lines'] {
  const lines: StructureBody['lines'] = [
    { componentId: component('BASIC'), calcType: 'fixed', amountPaise: rupees(pay.basic) },
    { componentId: component('HRA'), calcType: 'percent', percentBp: pay.hraPercent * 100, percentOf: 'basic' },
    { componentId: component('SPECIAL'), calcType: 'fixed', amountPaise: rupees(pay.special) },
    { componentId: component('CONV'), calcType: 'fixed', amountPaise: rupees(1_600) },
  ];
  if (pay.medical) lines.push({ componentId: component('MEDICAL'), calcType: 'fixed', amountPaise: rupees(1_250) });
  lines.push({ componentId: component('PF'), calcType: 'percent', percentBp: 1_200, percentOf: 'basic', capPaise: rupees(1_800) });
  lines.push({ componentId: component('PT'), calcType: 'fixed', amountPaise: rupees(200) });
  if (pay.tds > 0) lines.push({ componentId: component('TDS'), calcType: 'fixed', amountPaise: rupees(pay.tds) });
  return lines;
}

/** Loads the whole demo company. Must run inside tx(...), on a database with no employees and no logins. */
async function loadDemo(now: Date): Promise<DemoCounts> {
  const timeZone = cfg().timeZone;
  const periods = demoPeriods(now, timeZone);
  const at = (month: MonthIndex, day: number, hour: number, minute: number): Date => zonedTime(`${periods[month]}-${pad(day)}`, hour, minute, timeZone);
  const ago = (hours: number): Date => new Date(now.getTime() - hours * HOUR);
  const system = (when: Date): Svc => ({ actor: SYSTEM_ACTOR, now: when });

  // ---- opening data, loaded by the system on the first day of the first demo month ------------
  const setupAt = at(0, 1, 9, 30);
  let tick = 0;
  const setup = (): Svc => system(new Date(setupAt.getTime() + tick++ * MINUTE));

  await ensureStandardComponents(setupAt);
  await updateCompany(setup(), DEMO_COMPANY);

  const departmentIds = new Map<string, number>();
  for (const department of DEMO_DEPARTMENTS) {
    departmentIds.set(department.code, (await createDepartment(setup(), { code: department.code, name: department.name })).id);
  }
  const componentIds = new Map((await componentRepo.list()).map((row) => [row.code, row.id]));
  const component = (code: string): number => {
    const id = componentIds.get(code);
    if (id === undefined) throw new Error(`The salary component ${code} is missing`);
    return id;
  };

  const employeeIds = new Map<string, number>();
  const idOf = (key: string): number => {
    const id = employeeIds.get(key);
    if (id === undefined) throw new Error(`The demo data has no employee "${key}"`);
    return id;
  };
  const person = (key: string): DemoEmployee => {
    const found = DEMO_EMPLOYEES.find((employee) => employee.key === key);
    if (!found) throw new Error(`The demo data has no employee "${key}"`);
    return found;
  };

  const addEmployee = async (svc: Svc, employee: DemoEmployee, index: number): Promise<number> => {
    const joiningDate = typeof employee.joining === 'string' ? employee.joining : `${periods[employee.joining.month]}-${pad(employee.joining.day)}`;
    const bank = DEMO_BANKS[index % DEMO_BANKS.length] ?? DEMO_BANKS[0];
    const departmentId = departmentIds.get(employee.department);
    if (departmentId === undefined) throw new Error(`The demo data has no department ${employee.department}`);
    const created = await createEmployee(svc, {
      fullName: employee.name,
      workEmail: demoEmail(employee.name),
      // Not a real number: Indian mobile numbers never start with 0.
      phone: `+91 00000 000${pad(index + 1)}`,
      dateOfBirth: `${Number(joiningDate.slice(0, 4)) - 24 - ((index * 5) % 14)}-${pad(((index * 3) % 12) + 1)}-${pad(((index * 7) % 28) + 1)}`,
      gender: employee.gender,
      location: employee.location,
      departmentId,
      designation: employee.designation,
      joiningDate,
      bankName: bank.name,
      bankIfsc: bank.ifsc,
      // Made-up endings. A full account or identity number does not exist anywhere in the demo.
      bankAccountLast4: String(1000 + (((index + 1) * 2371) % 9000)),
      panLast4: `${100 + ((index * 37) % 900)}${'ABCDEFGHJKLMNPQRSTUVWXYZ'[index % 24] ?? 'A'}`,
      uanLast4: String(1000 + (((index + 3) * 1487) % 9000)),
    });
    employeeIds.set(employee.key, created.id);
    return created.id;
  };

  const openingMonth = `${financialYearOf(periods[0])}-04`;
  for (const [index, employee] of DEMO_EMPLOYEES.entries()) {
    if (typeof employee.joining !== 'string') continue; // joins during the demo months, added below
    const id = await addEmployee(setup(), employee, index);
    await createRevision(setup(), id, { effectiveFrom: openingMonth, reason: 'Opening salary structure for the financial year', lines: structureLines(employee, component) });
  }

  const actors = new Map<string, Actor>();
  for (const employee of DEMO_EMPLOYEES) {
    if (!employee.login || typeof employee.joining !== 'string') continue;
    const user = await createUser(setup(), { email: demoEmail(employee.name), fullName: employee.name, role: employee.login, employeeId: idOf(employee.key), password: unknownPassword(), isDemo: true });
    actors.set(employee.key, { id: user.id, email: user.email, name: user.fullName, role: user.role, employeeId: user.employeeId, employeeCode: user.employeeCode, isDemo: user.isDemo });
  }
  const actorWith = (role: Actor['role']): Actor => {
    const found = [...actors.values()].find((actor) => actor.role === role);
    if (!found) throw new Error(`The demo data has no ${role} login`);
    return found;
  };
  const hrActor = actorWith('hr_admin');
  const financeActor = actorWith('finance');
  const hr = (when: Date): Svc => ({ actor: hrActor, now: when });

  await updateEmployee(setup(), idOf(DEMO_INACTIVE), { status: 'inactive' });

  // ---- the months, in the order things would really have happened -----------------------------

  /** Walks one payroll run through the workflow, with the same service calls the screens make. */
  const walkRun = async (month: MonthIndex, times: StepTimes, upTo: 'locked' | 'released'): Promise<void> => {
    const data = DEMO_MONTHS[month];
    if (!data) throw new Error(`The demo data has no month ${month}`);
    let detail = await createRun(hr(times.created), { period: periods[month], notes: data.notes });
    const runId = detail.run.id;

    await saveAttendance(
      hr(times.attendance),
      runId,
      data.attendance.map((entry) => ({ employeeId: idOf(entry.key), paidLeaveDays: entry.paid ?? 0, unpaidLeaveDays: entry.unpaid ?? 0, absentDays: entry.absent ?? 0, note: entry.note ?? null })),
    );

    let added = 0;
    for (const adjustment of data.adjustments) {
      let amountPaise = rupees(adjustment.rupees) + (adjustment.paise ?? 0);
      if (adjustment.lopRefundOf !== undefined) {
        // Pays back exactly what loss of pay took away in the earlier month.
        const earlier = await payslipRepo.findForEmployeeAndPeriod(idOf(adjustment.key), periodStart(periods[adjustment.lopRefundOf]));
        amountPaise = earlier?.lop_amount_paise ?? 0;
      }
      if (amountPaise <= 0) continue;
      await addAdjustment(hr(new Date(times.adjustments.getTime() + added * 2 * MINUTE)), runId, { employeeId: idOf(adjustment.key), type: adjustment.type, amountPaise, note: adjustment.note });
      added += 1;
    }

    detail = await calculateRun(hr(times.calculated), runId);
    detail = await lockRun(hr(times.locked), runId, detail.run.version);
    if (upTo === 'locked') return;
    detail = await approveRun({ actor: financeActor, now: times.approved }, runId, detail.run.version);
    await releaseRun(hr(times.released), runId, detail.run.version);
  };

  const calendarTimes = (month: MonthIndex): StepTimes => ({
    created: at(month, 24, 10, 5),
    attendance: at(month, 26, 11, 20),
    adjustments: at(month, 26, 11, 45),
    calculated: at(month, 27, 15, 10),
    locked: at(month, 27, 16, 30),
    approved: at(month, 28, 11, 15),
    released: at(month, 28, 17, 40),
  });

  const raiseRequest = async (request: DemoRequest, raisedAt: Date, answeredAt: Date): Promise<void> => {
    const actor = actors.get(request.key);
    if (!actor) throw new Error(`The demo employee "${request.key}" has no login to raise a request with`);
    const created = await createRequest({ actor, now: raisedAt }, { category: request.category, period: request.about === null ? null : periods[request.about], subject: request.subject, details: request.details });
    const status: RequestStatus = request.status;
    if (status !== 'open') await updateRequest(hr(answeredAt), created.id, { status, response: request.response });
  };
  const requestsRaisedIn = async (month: MonthIndex): Promise<void> => {
    for (const request of DEMO_REQUESTS) {
      if (!('month' in request.when) || request.when.month !== month) continue;
      await raiseRequest(request, at(month, request.when.day, 9, 40), at(month, request.when.day + 1, 11, 5));
    }
  };

  // First demo month.
  await walkRun(0, calendarTimes(0), 'released');

  // Second demo month: someone joins part-way through.
  for (const [index, employee] of DEMO_EMPLOYEES.entries()) {
    if (typeof employee.joining === 'string') continue;
    const month = employee.joining.month;
    const day = Math.max(1, employee.joining.day - 2);
    const id = await addEmployee(hr(at(month, day, 10, 15)), employee, index);
    await createRevision(hr(at(month, day, 10, 25)), id, { effectiveFrom: periods[month], reason: 'Salary on joining', lines: structureLines(employee, component) });
  }
  await requestsRaisedIn(1);
  await walkRun(1, calendarTimes(1), 'released');

  // Third demo month: appraisal revisions and one exit.
  await requestsRaisedIn(2);
  for (const [index, raise] of DEMO_RAISES.entries()) {
    const employee = person(raise.key);
    const when = at(2, 5, 12, index * 6);
    await createRevision(hr(when), idOf(raise.key), { effectiveFrom: periods[2], reason: raise.reason, lines: structureLines({ ...employee, basic: raise.basic, special: raise.special, tds: raise.tds }, component) });
    if (raise.designation) await updateEmployee(hr(new Date(when.getTime() + 2 * MINUTE)), idOf(raise.key), { designation: raise.designation });
  }
  await updateEmployee(hr(at(DEMO_EXIT.month, DEMO_EXIT.day, 17, 30)), idOf(DEMO_EXIT.key), { exitDate: `${periods[DEMO_EXIT.month]}-${pad(DEMO_EXIT.day)}`, status: 'exited' });
  await walkRun(2, calendarTimes(2), 'released');

  // Latest month: prepared and locked by HR, waiting for Finance to approve.
  await walkRun(3, { created: ago(26), attendance: ago(25), adjustments: ago(24.5), calculated: ago(3), locked: ago(2), approved: now, released: now }, 'locked');

  // Requests raised in the last day or two.
  for (const request of DEMO_REQUESTS) {
    if (!('hoursAgo' in request.when)) continue;
    await raiseRequest(request, ago(request.when.hoursAgo), ago(Math.max(0.5, request.when.hoursAgo - 1)));
  }

  return { employees: await employeeRepo.count(), runs: await runRepo.count(), payslips: await payslipRepo.count() };
}

/** Loads the demo company when the database has no employees and no logins yet. Returns null when it was left alone. */
export async function seedDemoIfEmpty(now: Date): Promise<DemoCounts | null> {
  return tx(async () => {
    await db.query('select pg_advisory_xact_lock($1)', [SEED_LOCK]);
    if ((await userRepo.count()) > 0 || (await employeeRepo.count()) > 0) return null;
    return loadDemo(now);
  });
}

/**
 * Puts the demo back to its starting state. Everything is removed and loaded again in one
 * transaction, so a failed reset leaves the data exactly as it was.
 */
export async function resetDemo(svc: Svc): Promise<DemoResetResponse> {
  if (!cfg().demoMode) throw forbidden('The data can only be reset while demo mode is on.');
  return tx(async () => {
    await db.query('select pg_advisory_xact_lock($1)', [SEED_LOCK]);
    // The demo logins are the same people before and after, so whoever is signed in to one stays
    // signed in: the session counter of each demo account is carried over. (Without this, the
    // person who asked for the reset was signed out whenever that counter was not zero.)
    const sessions = await db.many<{ email: string; token_version: number }>('select lower(email) as email, token_version from users where is_demo');
    // TRUNCATE is the one way past the guards on locked runs and on the audit log, and it is used
    // nowhere else. "restart identity" also restarts the employee codes.
    await db.query(
      `truncate table audit_log, correction_requests, payslip_lines, payslips, payroll_adjustments, payroll_attendance,
                      payroll_run_events, payroll_runs, salary_structure_lines, salary_structures, salary_components,
                      company_settings, users, employees, departments
       restart identity cascade`,
    );
    const counts = await loadDemo(svc.now);
    for (const session of sessions) {
      await db.run('update users set token_version = $2 where is_demo and lower(email) = $1', [session.email, session.token_version]);
    }
    // The person's own login may not exist any more, so the entry is written by the system.
    await record({ actor: SYSTEM_ACTOR, now: svc.now }, { action: 'reset', entityType: 'demo_data', entityLabel: 'Demo data', summary: `Reset the demo data to its starting state (asked for by ${svc.actor.name})` });
    const done: DemoResetResponse = { ok: true, ...counts };
    return done;
  });
}
