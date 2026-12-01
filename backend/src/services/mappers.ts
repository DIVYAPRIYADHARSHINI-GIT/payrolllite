// Turns database rows into the JSON shapes of the API contract (shared/api-types.ts).
import type {
  AdjustmentDto,
  AuditEntryDto,
  CompanyDto,
  CorrectionRequestDto,
  DepartmentDto,
  EmployeeDto,
  RunDto,
  RunEventDto,
  SalaryComponentDto,
  UserAdminDto,
  UserDto,
} from '../api.ts';
import type { AuditRow } from '../db/repositories/audit.repo.ts';
import type { CompanyRow } from '../db/repositories/company.repo.ts';
import type { ComponentRow } from '../db/repositories/component.repo.ts';
import type { DepartmentRow } from '../db/repositories/department.repo.ts';
import type { EmployeeRow } from '../db/repositories/employee.repo.ts';
import type { RequestRow } from '../db/repositories/request.repo.ts';
import type { AdjustmentRow, RunEventRow, RunRow } from '../db/repositories/run.repo.ts';
import type { UserRow } from '../db/repositories/user.repo.ts';
import { periodLabel } from '../lib/dates.ts';

/** A month stored as its first day ('2026-11-01') as a payroll month ('2026-11'). */
export const toPeriod = (dateText: string): string => dateText.slice(0, 7);

export function userDto(row: UserRow): UserDto {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    employeeId: row.employee_id,
    employeeCode: row.employee_code,
    isDemo: row.is_demo,
  };
}

export function userAdminDto(row: UserRow): UserAdminDto {
  return { ...userDto(row), employeeName: row.employee_name, isActive: row.is_active, lastLoginAt: row.last_login_at, createdAt: row.created_at };
}

export function departmentDto(row: DepartmentRow): DepartmentDto {
  return { id: row.id, code: row.code, name: row.name, isActive: row.is_active, employeeCount: row.employee_count, activeCount: row.active_count };
}

export function employeeDto(row: EmployeeRow, monthlyGrossPaise: number | null): EmployeeDto {
  return {
    id: row.id,
    employeeCode: row.employee_code,
    fullName: row.full_name,
    workEmail: row.work_email,
    phone: row.phone,
    dateOfBirth: row.date_of_birth,
    gender: row.gender,
    location: row.location,
    departmentId: row.department_id,
    departmentName: row.department_name,
    designation: row.designation,
    joiningDate: row.joining_date,
    exitDate: row.exit_date,
    status: row.status,
    bankName: row.bank_name,
    bankIfsc: row.bank_ifsc,
    bankAccountLast4: row.bank_account_last4,
    panLast4: row.pan_last4,
    uanLast4: row.uan_last4,
    hasLogin: row.has_login,
    monthlyGrossPaise,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function componentDto(row: ComponentRow): SalaryComponentDto {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    kind: row.kind,
    calcType: row.calc_type,
    percentOf: row.percent_of,
    defaultPercentBp: row.default_percent_bp,
    defaultAmountPaise: row.default_amount_paise,
    defaultCapPaise: row.default_cap_paise,
    prorate: row.prorate,
    statutory: row.statutory,
    displayOrder: row.display_order,
    isSystem: row.is_system,
    isActive: row.is_active,
  };
}

export function runDto(row: RunRow): RunDto {
  const period = toPeriod(row.period);
  return {
    id: row.id,
    period,
    periodLabel: periodLabel(period),
    status: row.status,
    revision: row.revision,
    version: row.version,
    daysInMonth: row.days_in_month,
    employeeCount: row.employee_count,
    grossPaise: row.gross_paise,
    reimbursementPaise: row.reimbursement_paise,
    deductionPaise: row.deduction_paise,
    netPaise: row.net_paise,
    costPaise: row.gross_paise + row.reimbursement_paise,
    notes: row.notes,
    warnings: Array.isArray(row.warnings) ? row.warnings : [],
    createdAt: row.created_at,
    createdByName: row.created_by_name,
    calculatedAt: row.calculated_at,
    calculatedByName: row.calculated_by_name,
    lockedAt: row.locked_at,
    lockedByName: row.locked_by_name,
    approvedAt: row.approved_at,
    approvedByName: row.approved_by_name,
    releasedAt: row.released_at,
    releasedByName: row.released_by_name,
    updatedAt: row.updated_at,
  };
}

export function runEventDto(row: RunEventRow): RunEventDto {
  return { id: row.id, action: row.action, fromStatus: row.from_status, toStatus: row.to_status, reason: row.reason, userName: row.user_name, createdAt: row.created_at };
}

export function adjustmentDto(row: AdjustmentRow): AdjustmentDto {
  return {
    id: row.id,
    runId: row.run_id,
    employeeId: row.employee_id,
    employeeCode: row.employee_code,
    employeeName: row.employee_name,
    type: row.type,
    amountPaise: row.amount_paise,
    note: row.note,
    createdByName: row.created_by_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function auditDto(row: AuditRow): AuditEntryDto {
  return {
    id: row.id,
    occurredAt: row.occurred_at,
    userId: row.user_id,
    userName: row.user_name,
    userRole: row.user_role,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    entityLabel: row.entity_label,
    summary: row.summary,
    reason: row.reason,
    changes: row.changes,
  };
}

export function requestDto(row: RequestRow): CorrectionRequestDto {
  const period = row.period ? toPeriod(row.period) : null;
  return {
    id: row.id,
    employeeId: row.employee_id,
    employeeCode: row.employee_code,
    employeeName: row.employee_name,
    payslipId: row.payslip_id,
    period,
    periodLabel: period ? periodLabel(period) : null,
    category: row.category,
    subject: row.subject,
    details: row.details,
    status: row.status,
    response: row.response,
    handledByName: row.handled_by_name,
    handledAt: row.handled_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function companyDto(row: CompanyRow): CompanyDto {
  return { companyName: row.company_name, address: row.address, payslipNote: row.payslip_note, rounding: row.rounding, updatedAt: row.updated_at };
}
