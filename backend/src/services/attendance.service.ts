// Attendance and leave for a payroll run: manual entry and CSV import.
//
// A missing row means full attendance. Paid leave does not reduce pay; unpaid leave and absent
// days are loss of pay. Whole and half days are accepted.
import type { AttendanceImportResponse, AttendanceImportRow, AttendanceResponse, AttendanceRowDto } from '../api.ts';
import { tx } from '../db/pool.ts';
import type { AuditChanges } from '../db/repositories/audit.repo.ts';
import { employeeRepo, type EmployeeRow } from '../db/repositories/employee.repo.ts';
import { runRepo, type AttendanceRow, type AttendanceValues, type RunRow } from '../db/repositories/run.repo.ts';
import { structureRepo } from '../db/repositories/structure.repo.ts';
import { assertNoFieldErrors, HttpError, unprocessable, type FieldErrors } from '../http/errors.ts';
import { emptyToNull, FULL_NUMBER_MESSAGE, looksLikeFullNumber } from '../http/validate.ts';
import { CSV_BOM, CsvError, detectDelimiter, parseCsv, toCsv, type CsvRow } from '../lib/csv.ts';
import { employedDaysInMonth, periodEnd, periodStart } from '../lib/dates.ts';
import type { AttendanceBody } from '../schemas.ts';
import { actorId, type Svc } from '../types.ts';
import { record } from './audit.service.ts';
import { runDto, toPeriod } from './mappers.ts';
import { assertCan, inputsChanged, lockRunRow, requireRun, runLabel } from './run-shared.ts';

export const IMPORT_MAX_ROWS = 2000;
const NOTE_MAX = 200;

type Person = { employee: EmployeeRow; employedDays: number };
type Entry = { employeeId: number; paidLeaveDays: number; unpaidLeaveDays: number; absentDays: number; note: string | null };

const who = (employee: Pick<EmployeeRow, 'employee_code' | 'full_name'>): string => `${employee.employee_code} ${employee.full_name}`;
const days = (count: number): string => (count === 1 ? '1 day' : `${count} days`);

/** Everyone employed on at least one day of the run's month, by employee id, in employee-code order. */
async function peopleOf(run: RunRow): Promise<Map<number, Person>> {
  const period = toPeriod(run.period);
  const employees = await employeeRepo.employedBetween(periodStart(period), periodEnd(period));
  return new Map(employees.map((employee) => [employee.id, { employee, employedDays: employedDaysInMonth(period, employee.joining_date, employee.exit_date) }]));
}

async function entriesOf(run: RunRow): Promise<AttendanceRowDto[]> {
  const people = await peopleOf(run);
  const withStructure = new Set((await structureRepo.effectiveOn([...people.keys()], run.period)).map((structure) => structure.employee_id));
  const stored = new Map((await runRepo.attendance(run.id)).map((row) => [row.employee_id, row]));
  return [...people.values()].map(({ employee, employedDays }) => {
    const row = stored.get(employee.id);
    return {
      employeeId: employee.id,
      employeeCode: employee.employee_code,
      employeeName: employee.full_name,
      departmentName: employee.department_name,
      joiningDate: employee.joining_date,
      exitDate: employee.exit_date,
      status: employee.status,
      employedDays,
      hasStructure: withStructure.has(employee.id),
      paidLeaveDays: row?.paid_leave_days ?? 0,
      unpaidLeaveDays: row?.unpaid_leave_days ?? 0,
      absentDays: row?.absent_days ?? 0,
      note: row?.note ?? null,
      source: row?.source ?? null,
      updatedAt: row?.updated_at ?? null,
    };
  });
}

export async function getAttendance(runId: number): Promise<AttendanceResponse> {
  const run = await requireRun(runId);
  return { run: runDto(run), entries: await entriesOf(run) };
}

/** What is wrong with the day counts of one person, or null. */
function daysProblem(entry: Pick<Entry, 'paidLeaveDays' | 'unpaidLeaveDays' | 'absentDays'>, person: Person, label: string): string | null {
  const total = entry.paidLeaveDays + entry.unpaidLeaveDays + entry.absentDays;
  if (total <= person.employedDays) return null;
  return `Leave and absent days add up to ${total}, but ${person.employee.full_name} was employed for ${days(person.employedDays)} in ${label}.`;
}

function describe(value: { paid: number; unpaid: number; absent: number; note: string | null } | null): string {
  if (!value || (value.paid === 0 && value.unpaid === 0 && value.absent === 0)) return value?.note ? `Full attendance (${value.note})` : 'Full attendance';
  const parts = [`paid leave ${value.paid}`, `unpaid leave ${value.unpaid}`, `absent ${value.absent}`];
  return value.note ? `${parts.join(', ')} (${value.note})` : parts.join(', ');
}

const stored = (row: AttendanceRow | undefined) => (row ? { paid: row.paid_leave_days, unpaid: row.unpaid_leave_days, absent: row.absent_days, note: row.note } : null);

/**
 * Saves checked entries, replacing what was stored for the same employees. Entries that change
 * nothing are skipped; an entry with no days and no note removes the stored row.
 * Returns how many employees changed. Must be called inside tx(...), with the run row locked.
 */
async function apply(svc: Svc, run: RunRow, entries: Entry[], people: Map<number, Person>, source: 'manual' | 'csv'): Promise<number> {
  const before = new Map((await runRepo.attendance(run.id)).map((row) => [row.employee_id, row]));
  const upserts: AttendanceValues[] = [];
  const removals: number[] = [];
  const changes: AuditChanges = {};

  for (const entry of entries) {
    const person = people.get(entry.employeeId);
    if (!person) continue;
    const old = stored(before.get(entry.employeeId));
    const next = { paid: entry.paidLeaveDays, unpaid: entry.unpaidLeaveDays, absent: entry.absentDays, note: entry.note };
    const empty = next.paid === 0 && next.unpaid === 0 && next.absent === 0 && next.note === null;
    const same = old ? old.paid === next.paid && old.unpaid === next.unpaid && old.absent === next.absent && old.note === next.note : empty;
    if (same) continue;
    if (empty) removals.push(entry.employeeId);
    else upserts.push({ employee_id: entry.employeeId, paid_leave_days: next.paid, unpaid_leave_days: next.unpaid, absent_days: next.absent, note: next.note });
    changes[who(person.employee)] = { from: describe(old), to: describe(next) };
  }

  const changed = upserts.length + removals.length;
  if (changed === 0) return 0;

  await runRepo.deleteAttendance(run.id, removals);
  await runRepo.upsertAttendance(run.id, upserts, source, actorId(svc.actor), svc.now);
  await inputsChanged(svc, run, 'Attendance was changed');
  const label = runLabel(run);
  const count = changed === 1 ? '1 employee' : `${changed} employees`;
  await record(svc, {
    action: source === 'csv' ? 'import' : 'update',
    entityType: 'payroll_run',
    entityId: run.id,
    entityLabel: `${label} payroll`,
    summary: source === 'csv' ? `Imported attendance for ${count} into the ${label} payroll run from a CSV file` : `Changed the attendance of ${count} in the ${label} payroll run`,
    changes,
  });
  return changed;
}

export async function saveAttendance(svc: Svc, runId: number, entries: AttendanceBody['entries']): Promise<AttendanceResponse> {
  return tx(async () => {
    const run = await lockRunRow(runId);
    assertCan(svc.actor, run, 'editInputs');
    const people = await peopleOf(run);
    const label = runLabel(run);

    const fields: FieldErrors = {};
    const seen = new Set<number>();
    const checked: Entry[] = [];
    entries.forEach((entry, index) => {
      const key = `entries.${index}`;
      if (seen.has(entry.employeeId)) {
        fields[key] = 'This employee is listed twice in the request.';
        return;
      }
      seen.add(entry.employeeId);
      const person = people.get(entry.employeeId);
      if (!person) {
        fields[key] = `This employee was not employed in ${label}, so attendance cannot be entered.`;
        return;
      }
      const problem = daysProblem(entry, person, label);
      if (problem) {
        fields[key] = problem;
        return;
      }
      checked.push({ employeeId: entry.employeeId, paidLeaveDays: entry.paidLeaveDays, unpaidLeaveDays: entry.unpaidLeaveDays, absentDays: entry.absentDays, note: emptyToNull(entry.note) });
    });
    assertNoFieldErrors(fields);

    await apply(svc, run, checked, people, 'manual');
    const after = await requireRun(runId);
    return { run: runDto(after), entries: await entriesOf(after) };
  });
}

// ---- CSV import ----------------------------------------------------------------------------

const TEMPLATE_HEADER = ['employee_code', 'employee_name', 'paid_leave_days', 'unpaid_leave_days', 'absent_days', 'note'];
const EXPECTED = 'employee_code, paid_leave_days, unpaid_leave_days, absent_days, note';

// Column names are matched without regard to case, spaces or punctuation.
const ALIASES = {
  code: ['employeecode', 'empcode', 'code', 'employeeid', 'empid', 'employeeno', 'employeenumber'],
  name: ['employeename', 'name', 'fullname'],
  paid: ['paidleavedays', 'paidleave', 'paidleaves', 'pl'],
  unpaid: ['unpaidleavedays', 'unpaidleave', 'unpaidleaves', 'lwp', 'leavewithoutpay', 'lop', 'lopdays', 'lossofpay'],
  absent: ['absentdays', 'absent', 'absence', 'daysabsent'],
  note: ['note', 'notes', 'remark', 'remarks', 'comment', 'comments'],
} as const;

type ColumnKey = keyof typeof ALIASES;

const invalidCsv = (message: string) => new HttpError(400, 'invalid_csv', message);

function findColumns(header: CsvRow): Partial<Record<ColumnKey, number>> {
  const names = header.cells.map((cell) => cell.toLowerCase().replace(/[^a-z]/g, ''));
  const columns: Partial<Record<ColumnKey, number>> = {};
  for (const key of Object.keys(ALIASES) as ColumnKey[]) {
    const index = names.findIndex((name) => (ALIASES[key] as readonly string[]).includes(name));
    if (index >= 0) columns[key] = index;
  }
  return columns;
}

/** Reads a number of days. Blank means 0. Returns null when the text is not whole or half days. */
function readDays(text: string, decimalComma: boolean): number | null {
  if (text === '') return 0;
  const normal = decimalComma ? text.replace(',', '.') : text;
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(normal)) return null;
  const value = Number(normal);
  return Number.isInteger(value * 2) && value <= 31 ? value : null;
}

/**
 * Reads an attendance CSV. With `dryRun` the rows are only checked, so the file can be reviewed
 * first. Without it the import is all-or-nothing: one bad row and nothing is saved.
 */
export async function importAttendance(svc: Svc, runId: number, csv: string, dryRun: boolean): Promise<AttendanceImportResponse> {
  const delimiter = detectDelimiter(csv);
  let parsed: CsvRow[];
  try {
    parsed = parseCsv(csv, delimiter);
  } catch (err) {
    if (err instanceof CsvError) throw invalidCsv(`${err.message} Nothing was imported.`);
    throw err;
  }
  const header = parsed[0];
  if (!header) throw invalidCsv(`The file is empty. The first line must name the columns: ${EXPECTED}.`);
  const columns = findColumns(header);
  if (columns.code === undefined) throw invalidCsv(`The first line must name the columns, and the column "employee_code" is missing. Expected columns: ${EXPECTED}.`);
  if (columns.paid === undefined && columns.unpaid === undefined && columns.absent === undefined) {
    throw invalidCsv(`The file has no column for leave or absent days. Expected columns: ${EXPECTED}.`);
  }
  const dataRows = parsed.slice(1);
  if (dataRows.length === 0) throw invalidCsv('The file has a header line but no attendance rows.');
  if (dataRows.length > IMPORT_MAX_ROWS) throw invalidCsv(`The file has ${dataRows.length} rows. At most ${IMPORT_MAX_ROWS} rows can be imported at once.`);

  return tx(async () => {
    const run = await lockRunRow(runId);
    assertCan(svc.actor, run, 'editInputs');
    const label = runLabel(run);
    const people = await peopleOf(run);
    const byCode = new Map([...people.values()].map((person) => [person.employee.employee_code, person]));
    const everyone = new Map((await employeeRepo.options()).map((row) => [row.employee_code, row.full_name]));

    const cell = (row: CsvRow, index: number | undefined): string => (index === undefined ? '' : (row.cells[index] ?? ''));
    const firstLine = new Map<string, number>();
    const entries: Entry[] = [];

    const rows: AttendanceImportRow[] = dataRows.map((row) => {
      const errors: string[] = [];
      const code = cell(row, columns.code).toUpperCase();
      let person: Person | undefined;
      if (!code) {
        errors.push('The employee code is missing.');
      } else {
        person = byCode.get(code);
        if (!person) errors.push(everyone.has(code) ? `${code} ${everyone.get(code) ?? ''} was not employed in ${label}.` : `No employee has the code ${code}.`);
        const first = firstLine.get(code);
        if (first !== undefined) errors.push(`${code} is already on line ${first}. Each employee can appear once.`);
        else firstLine.set(code, row.line);
      }

      const read = (index: number | undefined, name: string): number | null => {
        const text = cell(row, index);
        const value = readDays(text, delimiter !== ',');
        if (value === null) errors.push(`${name}: "${text}" is not a number of days. Use whole or half days, for example 1 or 1.5.`);
        return value;
      };
      const paid = read(columns.paid, 'Paid leave');
      const unpaid = read(columns.unpaid, 'Unpaid leave');
      const absent = read(columns.absent, 'Absent days');

      const note = emptyToNull(cell(row, columns.note).replace(/\s+/g, ' '));
      if (note && note.length > NOTE_MAX) errors.push(`The note is longer than ${NOTE_MAX} characters.`);
      else if (note && looksLikeFullNumber(note)) errors.push(`Note: ${FULL_NUMBER_MESSAGE}`);

      if (person && paid !== null && unpaid !== null && absent !== null) {
        const problem = daysProblem({ paidLeaveDays: paid, unpaidLeaveDays: unpaid, absentDays: absent }, person, label);
        if (problem) errors.push(problem);
        else if (errors.length === 0) entries.push({ employeeId: person.employee.id, paidLeaveDays: paid, unpaidLeaveDays: unpaid, absentDays: absent, note });
      }

      return {
        line: row.line,
        employeeCode: code,
        employeeName: person?.employee.full_name ?? everyone.get(code) ?? null,
        paidLeaveDays: paid,
        unpaidLeaveDays: unpaid,
        absentDays: absent,
        note,
        errors,
      };
    });

    const errorRows = rows.filter((row) => row.errors.length > 0).length;
    const summary = { totalRows: rows.length, validRows: rows.length - errorRows, errorRows, rows };
    if (dryRun) return { dryRun: true, applied: false, ...summary, run: null };

    if (errorRows > 0) {
      const count = errorRows === 1 ? '1 row has' : `${errorRows} rows have`;
      throw unprocessable(`${count} a problem, so nothing was imported. Correct the file and import it again.`, 'import_has_errors', {
        rows: rows.filter((row) => row.errors.length > 0),
      });
    }
    await apply(svc, run, entries, people, 'csv');
    return { dryRun: false, applied: true, ...summary, run: runDto(await requireRun(runId)) };
  });
}

/** A CSV with one line per employee of the run and what is stored now: fill it in and import it. */
export async function attendanceTemplate(runId: number): Promise<{ filename: string; csv: string }> {
  const run = await requireRun(runId);
  const entries = await entriesOf(run);
  const rows = [TEMPLATE_HEADER, ...entries.map((entry) => [entry.employeeCode, entry.employeeName, entry.paidLeaveDays, entry.unpaidLeaveDays, entry.absentDays, entry.note ?? ''])];
  return { filename: `attendance-${toPeriod(run.period)}.csv`, csv: CSV_BOM + toCsv(rows) };
}
