// The monthly payroll run and its workflow: Draft -> Preview -> Locked -> Approved -> Released.
//
// Every change to a run happens inside one database transaction that first takes a row lock on
// the run. A calculation therefore either replaces every payslip of the run and its totals, or
// changes nothing at all: a failure half-way leaves the run exactly as it was.
import type { AuditAction, PayslipSummaryDto, RunAction, RunDetailResponse, RunListResponse, RunPayslipsResponse, RunStatus } from '../api.ts';
import { today } from '../context.ts';
import { tx } from '../db/pool.ts';
import { employeeRepo } from '../db/repositories/employee.repo.ts';
import { payslipRepo } from '../db/repositories/payslip.repo.ts';
import { runRepo, type RunPatch, type RunRow } from '../db/repositories/run.repo.ts';
import { structureRepo } from '../db/repositories/structure.repo.ts';
import { badRequest, conflict, unprocessable, type HttpError } from '../http/errors.ts';
import { emptyToNull } from '../http/validate.ts';
import { addMonths, daysInMonth, periodEnd, periodLabel, periodOf, periodStart } from '../lib/dates.ts';
import { formatINR } from '../lib/money.ts';
import { actorId, type Actor, type Svc } from '../types.ts';
import { record } from './audit.service.ts';
import { getCompanyRow } from './company.service.ts';
import { runDto, runEventDto, toPeriod } from './mappers.ts';
import { computeRun, type RunComputation } from './payroll/builder.ts';
import { assertCan, assertVersion, lockRunRow, requireRun, runActions, runLabel, STATUS_LABEL } from './run-shared.ts';
import { linesByStructure } from './structure.service.ts';

const EARLIEST_PERIOD = '2000-01';

const entityLabel = (run: Pick<RunRow, 'period'>): string => `${runLabel(run)} payroll`;
const people = (count: number): string => (count === 1 ? '1 employee' : `${count} employees`);

export async function listRuns(): Promise<RunListResponse> {
  return { runs: (await runRepo.list()).map(runDto) };
}

async function detail(actor: Actor, id: number): Promise<RunDetailResponse> {
  const run = await requireRun(id);
  const events = await runRepo.events(id);
  return { run: runDto(run), events: events.map(runEventDto), actions: runActions(actor.role, run.status) };
}

export function getRun(actor: Actor, id: number): Promise<RunDetailResponse> {
  return detail(actor, id);
}

export async function createRun(svc: Svc, input: { period: string; notes?: string | null }): Promise<RunDetailResponse> {
  const label = periodLabel(input.period);
  const latest = addMonths(periodOf(today(svc.now)), 1);
  if (input.period > latest || input.period < EARLIEST_PERIOD) {
    const message = input.period > latest ? `A payroll run can be started for ${periodLabel(latest)} at the latest. ${label} is too far ahead.` : `${label} is too far in the past for a payroll run.`;
    throw badRequest(message, { period: message });
  }
  const id = await tx(async () => {
    if (await runRepo.findByPeriod(periodStart(input.period))) {
      throw conflict(`A payroll run for ${label} already exists. Open it from the list of payroll runs.`, 'already_exists');
    }
    const runId = await runRepo.insert({ periodStart: periodStart(input.period), daysInMonth: daysInMonth(input.period), notes: emptyToNull(input.notes), createdBy: actorId(svc.actor), now: svc.now });
    await runRepo.addEvent({ runId, action: 'created', from: null, to: 'draft', reason: null, userId: actorId(svc.actor), userName: svc.actor.name, now: svc.now });
    await record(svc, { action: 'create', entityType: 'payroll_run', entityId: runId, entityLabel: `${label} payroll`, summary: `Started the ${label} payroll run` });
    return runId;
  });
  return detail(svc.actor, id);
}

export async function updateRunNotes(svc: Svc, id: number, notes: string | null): Promise<RunDetailResponse> {
  await tx(async () => {
    const run = await lockRunRow(id);
    assertCan(svc.actor, run, 'editInputs');
    const next = emptyToNull(notes);
    if (next === run.notes) return;
    // Notes are not part of any payslip, so a preview stays valid.
    await runRepo.update(run.id, { notes: next }, svc.now);
    await record(svc, { action: 'update', entityType: 'payroll_run', entityId: run.id, entityLabel: entityLabel(run), summary: `Changed the notes of the ${runLabel(run)} payroll run`, changes: { Notes: { from: run.notes, to: next } } });
  });
  return detail(svc.actor, id);
}

/** Loads everything a run needs and calculates every payslip. Nothing is saved here. */
async function compute(run: RunRow): Promise<RunComputation> {
  const period = toPeriod(run.period);
  const firstDay = periodStart(period);
  const employees = await employeeRepo.employedBetween(firstDay, periodEnd(period));
  // Revisions start on the first of a month, so the one in force on the first day covers the whole month.
  const structureRows = await structureRepo.effectiveOn(
    employees.map((employee) => employee.id),
    firstDay,
  );
  const lines = await linesByStructure(structureRows.map((structure) => structure.id));
  const structures = new Map(structureRows.map((structure) => [structure.employee_id, { id: structure.id, lines: lines.get(structure.id) ?? [] }]));
  const attendance = new Map((await runRepo.attendance(run.id)).map((row) => [row.employee_id, row]));
  const adjustments = await runRepo.adjustments(run.id);
  const { rounding } = await getCompanyRow();
  return computeRun({ period, rounding, employees, structures, attendance, adjustments });
}

function blocked(computation: RunComputation, label: string): HttpError {
  const first = computation.errors[0];
  const more = computation.errors.length - 1;
  const lead = first ? `${first.employeeCode} ${first.employeeName}: ${first.message}` : 'A problem was found.';
  const rest = more > 0 ? ` (${more} more ${more === 1 ? 'problem' : 'problems'}.)` : '';
  return unprocessable(`The ${label} payroll was not calculated and nothing was changed. ${lead}${rest}`, 'calculation_blocked', { errors: computation.errors });
}

/**
 * Calculates gross, deductions and net pay for every employee of the run.
 * All-or-nothing: the old payslips are replaced and the totals updated in one transaction.
 */
export async function calculateRun(svc: Svc, id: number): Promise<RunDetailResponse> {
  await tx(async () => {
    const run = await lockRunRow(id);
    assertCan(svc.actor, run, 'calculate');
    const label = runLabel(run);
    const computation = await compute(run);
    if (computation.errors.length > 0) throw blocked(computation, label);

    await payslipRepo.replaceForRun(run.id, computation.payslips, svc.now);
    const { totals, warnings } = computation;
    await runRepo.update(
      run.id,
      {
        status: 'preview',
        employee_count: totals.employeeCount,
        gross_paise: totals.grossPaise,
        reimbursement_paise: totals.reimbursementPaise,
        deduction_paise: totals.deductionPaise,
        net_paise: totals.netPaise,
        warnings: JSON.stringify(warnings),
        fingerprint: computation.fingerprint,
        calculated_by: actorId(svc.actor),
        calculated_at: svc.now,
      },
      svc.now,
    );
    await runRepo.addEvent({ runId: run.id, action: 'calculated', from: run.status, to: 'preview', reason: null, userId: actorId(svc.actor), userName: svc.actor.name, now: svc.now });
    const skipped = warnings.length > 0 ? `; ${people(warnings.length)} not paid, see the warnings` : '';
    await record(svc, {
      action: 'calculate',
      entityType: 'payroll_run',
      entityId: run.id,
      entityLabel: entityLabel(run),
      summary: `Calculated the ${label} payroll: ${people(totals.employeeCount)}, gross ${formatINR(totals.grossPaise)}, deductions ${formatINR(totals.deductionPaise)}, net pay ${formatINR(totals.netPaise)}${skipped}`,
    });
  });
  return detail(svc.actor, id);
}

/** Moves a run to another stage and writes the workflow history and the audit entry with it. */
async function move(svc: Svc, run: RunRow, to: RunStatus, patch: RunPatch, step: { event: RunAction; audit: AuditAction; summary: string; reason?: string }): Promise<void> {
  await runRepo.update(run.id, { ...patch, status: to }, svc.now);
  await runRepo.addEvent({ runId: run.id, action: step.event, from: run.status, to, reason: step.reason ?? null, userId: actorId(svc.actor), userName: svc.actor.name, now: svc.now });
  await record(svc, {
    action: step.audit,
    entityType: 'payroll_run',
    entityId: run.id,
    entityLabel: entityLabel(run),
    summary: step.summary,
    reason: step.reason ?? null,
    changes: { Stage: { from: STATUS_LABEL[run.status], to: STATUS_LABEL[to] } },
  });
}

const figures = (run: RunRow): string => `${people(run.employee_count)}, net pay ${formatINR(run.net_paise)}`;

/** Freezes a preview so Finance can approve exactly what was reviewed. */
export async function lockRun(svc: Svc, id: number, expectedVersion?: number): Promise<RunDetailResponse> {
  await tx(async () => {
    const run = await lockRunRow(id);
    assertCan(svc.actor, run, 'lock');
    assertVersion(run, expectedVersion);
    const label = runLabel(run);
    if (run.employee_count === 0) {
      throw unprocessable(`Nobody is paid in the ${label} payroll run, so there is nothing to lock. Check the warnings on the run, then calculate again.`, 'empty_run');
    }
    // The preview must still match the data it was calculated from: calculate again without
    // saving, and compare with what the preview stored.
    const computation = await compute(run);
    if (computation.errors.length > 0 || computation.fingerprint !== run.fingerprint) {
      throw conflict(
        `Employee, salary, attendance or company details changed after the ${label} preview was calculated. Calculate again and check the figures before locking.`,
        'preview_outdated',
        computation.errors.length > 0 ? { errors: computation.errors } : undefined,
      );
    }
    await move(svc, run, 'locked', { locked_by: actorId(svc.actor), locked_at: svc.now }, { event: 'locked', audit: 'lock', summary: `Locked the ${label} payroll for Finance approval: ${figures(run)}` });
  });
  return detail(svc.actor, id);
}

/** HR takes a locked run back to Preview to correct something. A reason is required. */
export async function unlockRun(svc: Svc, id: number, reason: string): Promise<RunDetailResponse> {
  await tx(async () => {
    const run = await lockRunRow(id);
    assertCan(svc.actor, run, 'unlock');
    await move(svc, run, 'preview', { locked_by: null, locked_at: null }, { event: 'unlocked', audit: 'unlock', reason, summary: `Unlocked the ${runLabel(run)} payroll for changes` });
  });
  return detail(svc.actor, id);
}

/** Finance returns a locked run to HR instead of approving it. A reason is required. */
export async function sendBackRun(svc: Svc, id: number, reason: string): Promise<RunDetailResponse> {
  await tx(async () => {
    const run = await lockRunRow(id);
    assertCan(svc.actor, run, 'sendBack');
    await move(svc, run, 'preview', { locked_by: null, locked_at: null }, { event: 'sent_back', audit: 'send_back', reason, summary: `Sent the ${runLabel(run)} payroll back to HR without approving it` });
  });
  return detail(svc.actor, id);
}

/** Finance approves the locked figures. `expectedVersion` proves which figures the approver saw. */
export async function approveRun(svc: Svc, id: number, expectedVersion: number): Promise<RunDetailResponse> {
  await tx(async () => {
    const run = await lockRunRow(id);
    assertCan(svc.actor, run, 'approve');
    assertVersion(run, expectedVersion);
    await move(svc, run, 'approved', { approved_by: actorId(svc.actor), approved_at: svc.now }, { event: 'approved', audit: 'approve', summary: `Approved the ${runLabel(run)} payroll: ${figures(run)}` });
  });
  return detail(svc.actor, id);
}

/**
 * Any change after approval starts here: the run goes back to Preview with a written reason, and
 * must then be locked and approved again before it can be released.
 */
export async function reopenRun(svc: Svc, id: number, reason: string): Promise<RunDetailResponse> {
  await tx(async () => {
    const run = await lockRunRow(id);
    assertCan(svc.actor, run, 'reopen');
    await move(
      svc,
      run,
      'preview',
      { revision: run.revision + 1, approved_by: null, approved_at: null, locked_by: null, locked_at: null },
      { event: 'reopened', audit: 'reopen', reason, summary: `Reopened the approved ${runLabel(run)} payroll for changes; it needs to be locked and approved again` },
    );
  });
  return detail(svc.actor, id);
}

/** Makes the payslips of an approved run visible to employees. This is final. */
export async function releaseRun(svc: Svc, id: number, expectedVersion: number): Promise<RunDetailResponse> {
  await tx(async () => {
    const run = await lockRunRow(id);
    assertCan(svc.actor, run, 'release');
    assertVersion(run, expectedVersion);
    await move(svc, run, 'released', { released_by: actorId(svc.actor), released_at: svc.now }, { event: 'released', audit: 'release', summary: `Released the ${runLabel(run)} payslips to ${people(run.employee_count)}` });
  });
  return detail(svc.actor, id);
}

export async function deleteRun(svc: Svc, id: number): Promise<void> {
  await tx(async () => {
    const run = await lockRunRow(id);
    assertCan(svc.actor, run, 'remove');
    await runRepo.remove(run.id);
    await record(svc, { action: 'delete', entityType: 'payroll_run', entityId: run.id, entityLabel: entityLabel(run), summary: `Deleted the ${runLabel(run)} payroll run while it was a ${STATUS_LABEL[run.status].toLowerCase()}` });
  });
}

/** The payslips of a run, one row per employee, each with last month's net pay for comparison. */
export async function runPayslips(id: number): Promise<RunPayslipsResponse> {
  const run = await requireRun(id);
  const rows = await payslipRepo.listForRun(id);
  const previousPeriod = addMonths(toPeriod(run.period), -1);
  const previous = new Map((await payslipRepo.netByEmployee(periodStart(previousPeriod))).map((row) => [row.employee_id, row.net_paise]));
  const payslips: PayslipSummaryDto[] = rows.map((row) => ({
    id: row.id,
    employeeId: row.employee_id,
    employeeCode: row.employee_code,
    employeeName: row.employee_name,
    departmentName: row.department_name,
    designation: row.designation,
    daysInMonth: row.days_in_month,
    payableDays: row.payable_days,
    lopDays: row.lop_days,
    grossPaise: row.gross_paise,
    reimbursementPaise: row.reimbursement_paise,
    deductionPaise: row.deduction_paise,
    netPaise: row.net_paise,
    previousNetPaise: previous.get(row.employee_id) ?? null,
  }));
  return { run: runDto(run), payslips };
}
