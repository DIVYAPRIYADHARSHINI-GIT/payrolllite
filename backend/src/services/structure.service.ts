// Salary structures: the pay components and rules of an employee, with the full revision history.
//
// A revision starts on the first day of a month and is never edited. A change in pay is a new
// revision, so every past payslip can always be traced to the exact structure it was calculated from.
import type { MonthlyFigures, RoundingMode, SalaryStructureDto, StructureHistoryResponse, StructureLineDto, StructurePreviewResponse } from '../api.ts';
import { today } from '../context.ts';
import { tx } from '../db/pool.ts';
import { componentRepo } from '../db/repositories/component.repo.ts';
import { employeeRepo, type EmployeeRow } from '../db/repositories/employee.repo.ts';
import { structureRepo, type StructureLineValues, type StructureRow } from '../db/repositories/structure.repo.ts';
import { assertNoFieldErrors, badRequest, conflict, notFound, type FieldErrors } from '../http/errors.ts';
import { addMonths, periodLabel, periodStart } from '../lib/dates.ts';
import { formatINR } from '../lib/money.ts';
import type { StructureBody, StructureLineBody } from '../schemas.ts';
import { actorId, type Svc } from '../types.ts';
import { record } from './audit.service.ts';
import { getCompanyRow } from './company.service.ts';
import { toPeriod } from './mappers.ts';
import { toStructureLine } from './payroll/builder.ts';
import { describeRule, monthlyAmounts, monthlyFigures, PayrollError, validateStructure, type StructureLine } from './payroll/calculator.ts';
import { FROZEN, releaseStructure } from './run-shared.ts';

const NO_FIGURES: MonthlyFigures = { grossPaise: 0, deductionPaise: 0, netPaise: 0 };

async function requireEmployee(id: number): Promise<EmployeeRow> {
  const employee = await employeeRepo.findById(id);
  if (!employee) throw notFound('This employee does not exist.');
  return employee;
}

/** The lines of several salary revisions, grouped by revision id, in the form the calculator uses. */
export async function linesByStructure(structureIds: number[]): Promise<Map<number, StructureLine[]>> {
  const map = new Map<number, StructureLine[]>();
  for (const row of await structureRepo.linesFor(structureIds)) {
    const list = map.get(row.structure_id) ?? [];
    list.push(toStructureLine(row));
    map.set(row.structure_id, list);
  }
  return map;
}

/** Full-month gross pay of the revision in force on a date, by employee id. Employees without one are left out. */
export async function monthlyGrossByEmployee(employeeIds: number[], date: string): Promise<Map<number, number>> {
  const result = new Map<number, number>();
  const structures = await structureRepo.effectiveOn(employeeIds, date);
  if (structures.length === 0) return result;
  const lines = await linesByStructure(structures.map((structure) => structure.id));
  const { rounding } = await getCompanyRow();
  for (const structure of structures) {
    try {
      result.set(structure.employee_id, monthlyFigures(lines.get(structure.id) ?? [], rounding).grossPaise);
    } catch (err) {
      if (!(err instanceof PayrollError)) throw err;
    }
  }
  return result;
}

const kindOrder = (line: StructureLine) => (line.kind === 'earning' ? 0 : 1);

/** Structure lines as the API shows them: earnings first, each with its rule in words and its full-month amount. */
export function describeLines(lines: StructureLine[], rounding: RoundingMode): { lines: StructureLineDto[]; monthly: MonthlyFigures } {
  let amounts = new Map<number, number>();
  let monthly = NO_FIGURES;
  try {
    amounts = monthlyAmounts(lines, rounding);
    monthly = monthlyFigures(lines, rounding);
  } catch (err) {
    // A revision is always valid when it is saved. Should a later settings change make it invalid,
    // it is still listed (without amounts) instead of breaking the page.
    if (!(err instanceof PayrollError)) throw err;
  }
  const sorted = [...lines].sort((a, b) => kindOrder(a) - kindOrder(b) || a.displayOrder - b.displayOrder || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  return {
    monthly,
    lines: sorted.map((line) => ({
      componentId: line.componentId,
      code: line.code,
      name: line.name,
      kind: line.kind,
      calcType: line.calcType,
      amountPaise: line.amountPaise,
      percentBp: line.percentBp,
      percentOf: line.percentOf,
      capPaise: line.capPaise,
      prorate: line.prorate,
      statutory: line.statutory,
      rule: describeRule(line),
      monthlyPaise: amounts.get(line.componentId) ?? 0,
    })),
  };
}

function structureDto(row: StructureRow, lines: StructureLine[], rounding: RoundingMode, flags: { isCurrent: boolean; canDelete: boolean }): SalaryStructureDto {
  const described = describeLines(lines, rounding);
  return {
    id: row.id,
    employeeId: row.employee_id,
    revisionNo: row.revision_no,
    effectiveFrom: toPeriod(row.effective_from),
    reason: row.reason,
    createdAt: row.created_at,
    createdByName: row.created_by_name,
    lines: described.lines,
    monthly: described.monthly,
    isCurrent: flags.isCurrent,
    canDelete: flags.canDelete,
  };
}

async function history(employeeId: number, now: Date): Promise<StructureHistoryResponse> {
  const rows = await structureRepo.listForEmployee(employeeId); // newest first
  const lines = await linesByStructure(rows.map((row) => row.id));
  const { rounding } = await getCompanyRow();
  const day = today(now);
  // Newest first, so the first revision that has already started is the one in force today.
  const current = rows.find((row) => row.effective_from <= day);
  const latest = rows[0];
  const latestIsUsed = latest ? (await structureRepo.runsUsing(latest.id)).some((run) => FROZEN.includes(run.status)) : false;
  const revisions = rows.map((row) => structureDto(row, lines.get(row.id) ?? [], rounding, { isCurrent: row.id === current?.id, canDelete: row.id === latest?.id && !latestIsUsed }));
  return { employeeId, current: revisions.find((revision) => revision.isCurrent) ?? null, revisions };
}

export async function getHistory(employeeId: number, now: Date): Promise<StructureHistoryResponse> {
  await requireEmployee(employeeId);
  return history(employeeId, now);
}

/** The revision in force today for one employee, or null. */
export async function currentStructure(employeeId: number, now: Date): Promise<SalaryStructureDto | null> {
  return (await history(employeeId, now)).current;
}

/**
 * Checks the lines sent for a structure against the component catalogue and the payroll rules.
 * Problems are reported per line ("lines.2"), so the form can show each one beside its row.
 */
async function resolveLines(input: StructureLineBody[]): Promise<{ lines: StructureLine[]; values: StructureLineValues[]; rounding: RoundingMode }> {
  const components = new Map((await componentRepo.findByIds(input.map((line) => line.componentId))).map((component) => [component.id, component]));
  const fields: FieldErrors = {};
  const lines: StructureLine[] = [];
  const values: StructureLineValues[] = [];

  input.forEach((line, index) => {
    const key = `lines.${index}`;
    const component = components.get(line.componentId);
    if (!component) {
      fields[key] = 'This salary component does not exist.';
      return;
    }
    if (!component.is_active) {
      fields[key] = `${component.name} is switched off and cannot be used in a new revision.`;
      return;
    }
    const value: StructureLineValues =
      line.calcType === 'fixed'
        ? { component_id: component.id, calc_type: 'fixed', amount_paise: line.amountPaise ?? null, percent_bp: null, percent_of: null, cap_paise: null }
        : { component_id: component.id, calc_type: 'percent', amount_paise: null, percent_bp: line.percentBp ?? null, percent_of: line.percentOf ?? null, cap_paise: line.capPaise ?? null };
    if (value.calc_type === 'fixed' && value.amount_paise === null) fields[key] = `${component.name}: enter the monthly amount.`;
    else if (value.calc_type === 'percent' && value.percent_bp === null) fields[key] = `${component.name}: enter the percentage.`;
    else if (value.calc_type === 'percent' && value.percent_of === null) fields[key] = `${component.name}: choose what the percentage is taken of.`;
    values.push(value);
    lines.push({
      componentId: component.id,
      code: component.code,
      name: component.name,
      kind: component.kind,
      calcType: value.calc_type,
      amountPaise: value.amount_paise,
      percentBp: value.percent_bp,
      percentOf: value.percent_of,
      capPaise: value.cap_paise,
      prorate: component.prorate,
      statutory: component.statutory,
      displayOrder: component.display_order,
    });
  });
  assertNoFieldErrors(fields);

  const { rounding } = await getCompanyRow();
  for (const problem of validateStructure(lines, rounding)) fields[problem.line === null ? 'lines' : `lines.${problem.line}`] ??= problem.message;
  assertNoFieldErrors(fields);
  return { lines, values, rounding };
}

/** What a structure would pay in a full month, without saving anything. Used by the editor as the person types. */
export async function previewStructure(input: StructureLineBody[]): Promise<StructurePreviewResponse> {
  const { lines, rounding } = await resolveLines(input);
  return describeLines(lines, rounding);
}

export async function createRevision(svc: Svc, employeeId: number, input: StructureBody): Promise<SalaryStructureDto> {
  const { values } = await resolveLines(input.lines);
  const effectiveFrom = periodStart(input.effectiveFrom);
  const label = periodLabel(input.effectiveFrom);

  return tx(async () => {
    const employee = await requireEmployee(employeeId);
    const who = `${employee.employee_code} ${employee.full_name}`;
    const before = await history(employeeId, svc.now);
    const latest = await structureRepo.latestForEmployee(employeeId);

    if (latest && effectiveFrom <= latest.effective_from) {
      const latestLabel = periodLabel(toPeriod(latest.effective_from));
      const message =
        effectiveFrom === latest.effective_from
          ? `${employee.full_name} already has a revision starting in ${label}. Choose a later month, or delete that revision first.`
          : `A new revision must start after the latest one, which starts in ${latestLabel}.`;
      throw badRequest(message, { effectiveFrom: message });
    }
    // Pay that is already locked must stay traceable to the structure it was calculated from.
    const frozen = await structureRepo.latestFrozenPeriod(employeeId);
    if (frozen && effectiveFrom <= frozen) {
      const frozenPeriod = toPeriod(frozen);
      const message = `The ${periodLabel(frozenPeriod)} payroll is already locked for ${employee.full_name}, so a revision cannot start in or before that month. The earliest month is ${periodLabel(addMonths(frozenPeriod, 1))}. For back pay, add an Arrears adjustment to a payroll run.`;
      throw badRequest(message, { effectiveFrom: message });
    }

    const revisionNo = (latest?.revision_no ?? 0) + 1;
    const id = await structureRepo.insert({ employeeId, effectiveFrom, revisionNo, reason: input.reason, createdBy: actorId(svc.actor), now: svc.now, lines: values });
    const after = await history(employeeId, svc.now);
    const created = after.revisions.find((revision) => revision.id === id);
    if (!created) throw new Error('The salary revision was not saved');

    const previous = before.revisions[0];
    await record(svc, {
      action: 'create',
      entityType: 'salary_structure',
      entityId: id,
      entityLabel: who,
      summary: `Added salary revision ${revisionNo} for ${who}, effective ${label}: gross ${formatINR(created.monthly.grossPaise)} a month`,
      reason: input.reason,
      changes: previous
        ? {
            'Monthly gross': { from: formatINR(previous.monthly.grossPaise), to: formatINR(created.monthly.grossPaise) },
            'Monthly deductions': { from: formatINR(previous.monthly.deductionPaise), to: formatINR(created.monthly.deductionPaise) },
            'Monthly net pay': { from: formatINR(previous.monthly.netPaise), to: formatINR(created.monthly.netPaise) },
          }
        : null,
    });
    return created;
  });
}

/** Deletes the latest revision of an employee. Refused once a locked, approved or released payslip uses it. */
export async function deleteRevision(svc: Svc, employeeId: number, structureId: number): Promise<void> {
  await tx(async () => {
    const employee = await requireEmployee(employeeId);
    const who = `${employee.employee_code} ${employee.full_name}`;
    const row = await structureRepo.findById(structureId);
    if (!row || row.employee_id !== employeeId) throw notFound('This salary revision does not exist.');
    const latest = await structureRepo.latestForEmployee(employeeId);
    if (latest?.id !== row.id) throw conflict('Only the latest revision can be deleted. Earlier revisions are part of the salary history.', 'not_latest');

    const label = periodLabel(toPeriod(row.effective_from));
    // Refuses when locked pay depends on it; clears any preview that was calculated from it.
    await releaseStructure(svc, row.id, `Salary revision ${row.revision_no} of ${who} was deleted`);
    await structureRepo.remove(row.id);
    await record(svc, { action: 'delete', entityType: 'salary_structure', entityId: row.id, entityLabel: who, summary: `Deleted salary revision ${row.revision_no} of ${who} (effective ${label})` });
  });
}
