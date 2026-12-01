// The employee master: personal, job and bank details.
// Only the last four characters of an account or identity number exist anywhere in this file.
import type { EmployeeDto, EmployeeListResponse } from '../api.ts';
import { today } from '../context.ts';
import { tx } from '../db/pool.ts';
import { departmentRepo } from '../db/repositories/department.repo.ts';
import { employeeRepo, type EmployeeRow, type EmployeeValues } from '../db/repositories/employee.repo.ts';
import { assertNoFieldErrors, notFound, type FieldErrors } from '../http/errors.ts';
import { emptyToNull } from '../http/validate.ts';
import { formatDate } from '../lib/dates.ts';
import type { EmployeeCreateBody, EmployeeListQuery, EmployeeUpdateBody } from '../schemas.ts';
import type { Svc } from '../types.ts';
import { diff, record } from './audit.service.ts';
import { employeeDto } from './mappers.ts';
import { monthlyGrossByEmployee } from './structure.service.ts';

export async function requireEmployee(id: number): Promise<EmployeeRow> {
  const employee = await employeeRepo.findById(id);
  if (!employee) throw notFound('This employee does not exist.');
  return employee;
}

export const employeeLabel = (row: Pick<EmployeeRow, 'employee_code' | 'full_name'>): string => `${row.employee_code} ${row.full_name}`;

export async function listEmployees(query: EmployeeListQuery, now: Date): Promise<EmployeeListResponse> {
  const { rows, total } = await employeeRepo.list({
    search: query.search || undefined,
    departmentId: query.departmentId,
    status: query.status,
    sort: query.sort,
    order: query.order,
    limit: query.pageSize,
    offset: (query.page - 1) * query.pageSize,
  });
  const gross = await monthlyGrossByEmployee(
    rows.map((row) => row.id),
    today(now),
  );
  return { employees: rows.map((row) => employeeDto(row, gross.get(row.id) ?? null)), total, page: query.page, pageSize: query.pageSize };
}

export async function getEmployee(id: number, now: Date): Promise<EmployeeDto> {
  const row = await requireEmployee(id);
  const gross = await monthlyGrossByEmployee([id], today(now));
  return employeeDto(row, gross.get(id) ?? null);
}

/** Code and name of every employee, for pickers. */
export async function employeeOptions(): Promise<{ id: number; employeeCode: string; fullName: string }[]> {
  return (await employeeRepo.options()).map((row) => ({ id: row.id, employeeCode: row.employee_code, fullName: row.full_name }));
}

/** Rules that involve more than one field or another record. `id` is null for a new employee. */
async function checkRules(values: EmployeeValues, id: number | null, departmentChanged: boolean): Promise<void> {
  const fields: FieldErrors = {};

  if (departmentChanged) {
    const department = await departmentRepo.findById(values.department_id);
    if (!department) fields.departmentId = 'This department does not exist.';
    else if (!department.is_active) fields.departmentId = `${department.name} is switched off. Choose a department that is in use.`;
  }

  const sameEmail = await employeeRepo.findByEmail(values.work_email);
  if (sameEmail && sameEmail.id !== id) fields.workEmail = `${employeeLabel(sameEmail)} already uses this work email.`;

  if (values.date_of_birth && values.date_of_birth >= values.joining_date) fields.dateOfBirth = 'The date of birth must be before the joining date.';
  if (values.exit_date && values.exit_date < values.joining_date) fields.exitDate = 'The exit date cannot be before the joining date.';
  else if (values.status === 'exited' && !values.exit_date) fields.exitDate = 'Enter the exit date of an employee marked as exited.';

  assertNoFieldErrors(fields);
}

export async function createEmployee(svc: Svc, input: EmployeeCreateBody): Promise<EmployeeDto> {
  const values: EmployeeValues = {
    full_name: input.fullName,
    work_email: input.workEmail,
    phone: emptyToNull(input.phone),
    date_of_birth: emptyToNull(input.dateOfBirth),
    gender: input.gender ?? null,
    location: emptyToNull(input.location),
    department_id: input.departmentId,
    designation: input.designation,
    joining_date: input.joiningDate,
    exit_date: emptyToNull(input.exitDate),
    status: input.status ?? 'active',
    bank_name: emptyToNull(input.bankName),
    bank_ifsc: emptyToNull(input.bankIfsc),
    bank_account_last4: emptyToNull(input.bankAccountLast4),
    pan_last4: emptyToNull(input.panLast4),
    uan_last4: emptyToNull(input.uanLast4),
  };
  return tx(async () => {
    await checkRules(values, null, true);
    const id = await employeeRepo.insert(values, svc.now);
    const row = await requireEmployee(id);
    await record(svc, {
      action: 'create',
      entityType: 'employee',
      entityId: id,
      entityLabel: employeeLabel(row),
      summary: `Added employee ${employeeLabel(row)} (${row.designation}, ${row.department_name}), joining ${formatDate(row.joining_date)}`,
    });
    return employeeDto(row, null);
  });
}

/** The fields that were sent, as column values. A field that was not sent is left out and stays as it is. */
function sentValues(patch: EmployeeUpdateBody): Partial<EmployeeValues> {
  const out: Partial<EmployeeValues> = {};
  if (patch.fullName !== undefined) out.full_name = patch.fullName;
  if (patch.workEmail !== undefined) out.work_email = patch.workEmail;
  if (patch.phone !== undefined) out.phone = emptyToNull(patch.phone);
  if (patch.dateOfBirth !== undefined) out.date_of_birth = emptyToNull(patch.dateOfBirth);
  if (patch.gender !== undefined) out.gender = patch.gender;
  if (patch.location !== undefined) out.location = emptyToNull(patch.location);
  if (patch.departmentId !== undefined) out.department_id = patch.departmentId;
  if (patch.designation !== undefined) out.designation = patch.designation;
  if (patch.joiningDate !== undefined) out.joining_date = patch.joiningDate;
  if (patch.exitDate !== undefined) out.exit_date = emptyToNull(patch.exitDate);
  if (patch.status !== undefined) out.status = patch.status;
  if (patch.bankName !== undefined) out.bank_name = emptyToNull(patch.bankName);
  if (patch.bankIfsc !== undefined) out.bank_ifsc = emptyToNull(patch.bankIfsc);
  if (patch.bankAccountLast4 !== undefined) out.bank_account_last4 = emptyToNull(patch.bankAccountLast4);
  if (patch.panLast4 !== undefined) out.pan_last4 = emptyToNull(patch.panLast4);
  if (patch.uanLast4 !== undefined) out.uan_last4 = emptyToNull(patch.uanLast4);
  return out;
}

export async function updateEmployee(svc: Svc, id: number, patch: EmployeeUpdateBody): Promise<EmployeeDto> {
  const sent = sentValues(patch);
  return tx(async () => {
    const before = await requireEmployee(id);
    const merged: EmployeeValues = {
      full_name: before.full_name,
      work_email: before.work_email,
      phone: before.phone,
      date_of_birth: before.date_of_birth,
      gender: before.gender,
      location: before.location,
      department_id: before.department_id,
      designation: before.designation,
      joining_date: before.joining_date,
      exit_date: before.exit_date,
      status: before.status,
      bank_name: before.bank_name,
      bank_ifsc: before.bank_ifsc,
      bank_account_last4: before.bank_account_last4,
      pan_last4: before.pan_last4,
      uan_last4: before.uan_last4,
      ...sent,
    };
    await checkRules(merged, id, merged.department_id !== before.department_id);
    if (Object.keys(sent).length > 0) await employeeRepo.update(id, sent, svc.now);
    const after = await requireEmployee(id);

    // Only these fields are compared, so nothing else can reach the audit log.
    const changes = diff(before, after, {
      full_name: 'Full name',
      work_email: 'Work email',
      phone: 'Phone',
      date_of_birth: 'Date of birth',
      gender: 'Gender',
      location: 'Location',
      department_name: 'Department',
      designation: 'Designation',
      joining_date: 'Joining date',
      exit_date: 'Exit date',
      status: 'Status',
      bank_name: 'Bank',
      bank_ifsc: 'IFSC code',
      bank_account_last4: 'Account number (last 4 digits)',
      pan_last4: 'PAN (last 4 characters)',
      uan_last4: 'UAN (last 4 digits)',
    });
    if (Object.keys(changes).length > 0) {
      await record(svc, { action: 'update', entityType: 'employee', entityId: id, entityLabel: employeeLabel(after), summary: `Updated employee ${employeeLabel(after)}`, changes });
    }
    const gross = await monthlyGrossByEmployee([id], today(svc.now));
    return employeeDto(after, gross.get(id) ?? null);
  });
}
