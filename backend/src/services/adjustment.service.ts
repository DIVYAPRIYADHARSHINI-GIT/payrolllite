// One-time amounts added to a payroll run: bonus, arrears, other earnings, reimbursements,
// loan or advance recovery and other deductions.
import type { AdjustmentDto, AdjustmentsResponse } from '../api.ts';
import { tx } from '../db/pool.ts';
import type { AuditChanges } from '../db/repositories/audit.repo.ts';
import { employeeRepo, type EmployeeRow } from '../db/repositories/employee.repo.ts';
import { runRepo, type AdjustmentRow, type RunRow } from '../db/repositories/run.repo.ts';
import { badRequest, notFound } from '../http/errors.ts';
import { employedDaysInMonth } from '../lib/dates.ts';
import { formatINR } from '../lib/money.ts';
import type { AdjustmentBody } from '../schemas.ts';
import { actorId, type Svc } from '../types.ts';
import { record } from './audit.service.ts';
import { adjustmentDto, runDto, toPeriod } from './mappers.ts';
import { ADJUSTMENT_TYPES } from './payroll/calculator.ts';
import { assertCan, inputsChanged, lockRunRow, requireRun, runLabel } from './run-shared.ts';

const who = (row: { employee_code: string; full_name: string }): string => `${row.employee_code} ${row.full_name}`;
const typeLabel = (type: AdjustmentRow['type']): string => ADJUSTMENT_TYPES[type].label;

export async function listAdjustments(runId: number): Promise<AdjustmentsResponse> {
  const run = await requireRun(runId);
  return { run: runDto(run), adjustments: (await runRepo.adjustments(runId)).map(adjustmentDto) };
}

/** The employee an adjustment is for. They must have been employed in the month of the run. */
async function payableEmployee(run: RunRow, employeeId: number): Promise<EmployeeRow> {
  const employee = await employeeRepo.findById(employeeId);
  if (!employee) throw badRequest('This employee does not exist.', { employeeId: 'This employee does not exist.' });
  if (employedDaysInMonth(toPeriod(run.period), employee.joining_date, employee.exit_date) === 0) {
    const message = `${who(employee)} was not employed in ${runLabel(run)}, so nothing can be added for them in this run.`;
    throw badRequest(message, { employeeId: message });
  }
  return employee;
}

async function requireAdjustment(run: RunRow, adjustmentId: number): Promise<AdjustmentRow> {
  const row = await runRepo.findAdjustment(adjustmentId);
  if (!row || row.run_id !== run.id) throw notFound('This adjustment does not exist in this payroll run.');
  return row;
}

export async function addAdjustment(svc: Svc, runId: number, input: AdjustmentBody): Promise<AdjustmentDto> {
  return tx(async () => {
    const run = await lockRunRow(runId);
    assertCan(svc.actor, run, 'editInputs');
    const employee = await payableEmployee(run, input.employeeId);
    const note = input.note ?? '';
    const id = await runRepo.insertAdjustment({ runId, employeeId: employee.id, type: input.type, amountPaise: input.amountPaise, note, createdBy: actorId(svc.actor), now: svc.now });
    await inputsChanged(svc, run, 'An adjustment was added');
    await record(svc, {
      action: 'create',
      entityType: 'payroll_adjustment',
      entityId: id,
      entityLabel: who(employee),
      summary: `Added ${typeLabel(input.type)} of ${formatINR(input.amountPaise)} for ${who(employee)} to the ${runLabel(run)} payroll run${note ? `: ${note}` : ''}`,
    });
    return adjustmentDto(await requireAdjustment(run, id));
  });
}

export async function updateAdjustment(svc: Svc, runId: number, adjustmentId: number, input: AdjustmentBody): Promise<AdjustmentDto> {
  return tx(async () => {
    const run = await lockRunRow(runId);
    assertCan(svc.actor, run, 'editInputs');
    const before = await requireAdjustment(run, adjustmentId);
    const employee = await payableEmployee(run, input.employeeId);
    const note = input.note ?? before.note;

    const changes: AuditChanges = {};
    if (before.employee_id !== employee.id) changes.Employee = { from: `${before.employee_code} ${before.employee_name}`, to: who(employee) };
    if (before.type !== input.type) changes.Type = { from: typeLabel(before.type), to: typeLabel(input.type) };
    if (before.amount_paise !== input.amountPaise) changes.Amount = { from: formatINR(before.amount_paise), to: formatINR(input.amountPaise) };
    if (before.note !== note) changes.Note = { from: before.note, to: note };
    if (Object.keys(changes).length === 0) return adjustmentDto(before);

    await runRepo.updateAdjustment(adjustmentId, { employee_id: employee.id, type: input.type, amount_paise: input.amountPaise, note }, svc.now);
    await inputsChanged(svc, run, 'An adjustment was changed');
    await record(svc, {
      action: 'update',
      entityType: 'payroll_adjustment',
      entityId: adjustmentId,
      entityLabel: who(employee),
      summary: `Changed the ${typeLabel(input.type)} for ${who(employee)} in the ${runLabel(run)} payroll run`,
      changes,
    });
    return adjustmentDto(await requireAdjustment(run, adjustmentId));
  });
}

export async function removeAdjustment(svc: Svc, runId: number, adjustmentId: number): Promise<void> {
  await tx(async () => {
    const run = await lockRunRow(runId);
    assertCan(svc.actor, run, 'editInputs');
    const row = await requireAdjustment(run, adjustmentId);
    await runRepo.deleteAdjustment(adjustmentId);
    await inputsChanged(svc, run, 'An adjustment was removed');
    await record(svc, {
      action: 'delete',
      entityType: 'payroll_adjustment',
      entityId: adjustmentId,
      entityLabel: `${row.employee_code} ${row.employee_name}`,
      summary: `Removed ${typeLabel(row.type)} of ${formatINR(row.amount_paise)} for ${row.employee_code} ${row.employee_name} from the ${runLabel(run)} payroll run`,
    });
  });
}
