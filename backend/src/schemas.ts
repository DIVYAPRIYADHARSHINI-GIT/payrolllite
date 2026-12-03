// Request schemas: the exact input every route accepts.
// Routes use them to validate, controllers use the inferred types, and the API documentation is
// generated from them, so all three always agree.
//
// Bodies are strict objects: a field that is not listed is rejected, which is what stops a full
// bank account or identity number from ever being sent in under another name.
import { z } from 'zod';
import {
  zBodyId,
  zDate,
  zEmail,
  zEnum,
  zHalfDays,
  zId,
  zLast4Alnum,
  zLast4Digits,
  zLine,
  zOptionalDate,
  zOptionalLine,
  zOptionalSafeText,
  zPage,
  zPageSize,
  zPaise,
  zPeriod,
  zReason,
  zSafeNote,
  zSafeText,
  zText,
} from './http/validate.ts';
import { MAX_EARNING_PERCENT_BP, MAX_LINE_PAISE } from './services/payroll/calculator.ts';

const ROLES = ['hr_admin', 'finance', 'employee'] as const;
const EMPLOYEE_STATUSES = ['active', 'inactive', 'exited'] as const;
const ADJUSTMENT_TYPES = ['bonus', 'arrears', 'other_earning', 'reimbursement', 'loan_recovery', 'advance_recovery', 'other_deduction'] as const;
const AUDIT_ACTIONS = ['create', 'update', 'delete', 'import', 'calculate', 'lock', 'unlock', 'send_back', 'approve', 'reopen', 'release', 'reset'] as const;
export const REPORT_KEYS = ['salary-register', 'department-cost', 'statutory-summary', 'ytd-earnings'] as const;

// ---- shared --------------------------------------------------------------------------------

export const idParams = z.object({ id: zId });
export const adjustmentParams = z.object({ id: zId, adjustmentId: zId });
export const structureParams = z.object({ id: zId, structureId: zId });
export type IdParams = z.output<typeof idParams>;
export type AdjustmentParams = z.output<typeof adjustmentParams>;
export type StructureParams = z.output<typeof structureParams>;

const zPassword = (label: string) => z.string({ error: `${label} is required.` }).min(1, `${label} is required.`).max(200, `${label} is too long.`);
const zVersion = z.number({ error: 'Run version is required. Reload the run and try again.' }).int('Run version is not valid.').positive('Run version is not valid.');

// ---- auth ----------------------------------------------------------------------------------

export const loginBody = z.strictObject({ email: zEmail(), password: zPassword('Password') });
export const demoLoginBody = z.strictObject({ role: zEnum('Role', ROLES) });
export const changePasswordBody = z.strictObject({ currentPassword: zPassword('Current password'), newPassword: zPassword('New password') });
export type LoginBody = z.output<typeof loginBody>;
export type DemoLoginBody = z.output<typeof demoLoginBody>;
export type ChangePasswordBody = z.output<typeof changePasswordBody>;

// ---- departments ---------------------------------------------------------------------------

const departmentFields = {
  code: z
    .string({ error: 'Code is required.' })
    .trim()
    .toUpperCase()
    .min(1, 'Code is required.')
    .regex(/^[A-Z][A-Z0-9]{1,7}$/, 'Code must be 2 to 8 capital letters or digits, starting with a letter.'),
  name: zLine('Name', 2, 60),
};
export const departmentCreateBody = z.strictObject(departmentFields);
export const departmentUpdateBody = z.strictObject({ ...departmentFields, isActive: z.boolean({ error: 'Active must be true or false.' }) }).partial();
export type DepartmentCreateBody = z.output<typeof departmentCreateBody>;
export type DepartmentUpdateBody = z.output<typeof departmentUpdateBody>;

// ---- employees -----------------------------------------------------------------------------

const employeeFields = {
  fullName: zLine('Full name', 2, 80),
  workEmail: zEmail('Work email'),
  phone: z
    .string({ error: 'Phone must be text.' })
    .trim()
    .regex(/^(\+?[0-9][0-9 ()-]{6,18})?$/, 'Phone can contain digits, spaces, brackets and hyphens (7 to 19 characters).')
    .nullable()
    .optional(),
  dateOfBirth: zOptionalDate('Date of birth'),
  gender: zEnum('Gender', ['female', 'male', 'other']).nullable().optional(),
  location: zOptionalLine('Location', 60),
  departmentId: zBodyId('Department'),
  designation: zLine('Designation', 2, 80),
  joiningDate: zDate('Joining date'),
  exitDate: zOptionalDate('Exit date'),
  status: zEnum('Status', EMPLOYEE_STATUSES).optional(),
  bankName: zOptionalLine('Bank name', 60),
  bankIfsc: z
    .string({ error: 'IFSC code must be text.' })
    .trim()
    .toUpperCase()
    .regex(/^([A-Z]{4}0[A-Z0-9]{6})?$/, 'IFSC code must have 11 characters, for example HDFC0001234.')
    .nullable()
    .optional(),
  // Only the last four characters can be sent. There is no field for a full number.
  bankAccountLast4: zLast4Digits('Account number'),
  panLast4: zLast4Alnum('PAN'),
  uanLast4: zLast4Digits('UAN'),
};
export const employeeCreateBody = z.strictObject(employeeFields);
export const employeeUpdateBody = z.strictObject(employeeFields).partial();
export const employeeListQuery = z.object({
  search: z.string().trim().max(80, 'Search text is too long.').optional(),
  departmentId: zId.optional(),
  status: zEnum('Status', EMPLOYEE_STATUSES).optional(),
  sort: zEnum('Sort', ['code', 'name', 'joiningDate', 'department']).default('code'),
  order: zEnum('Order', ['asc', 'desc']).default('asc'),
  page: zPage,
  pageSize: zPageSize(25, 200),
});
export type EmployeeCreateBody = z.output<typeof employeeCreateBody>;
export type EmployeeUpdateBody = z.output<typeof employeeUpdateBody>;
export type EmployeeListQuery = z.output<typeof employeeListQuery>;

// ---- salary components and structures ------------------------------------------------------

const zPercentBp = z
  .number({ error: 'Percentage is required.' })
  .int('Percentage must be given in basis points (40% is 4000, 12.5% is 1250).')
  .min(1, 'Percentage must be above 0%.')
  .max(MAX_EARNING_PERCENT_BP, 'Percentage can be at most 500%.');
const zPercentOf = zEnum('Percentage base', ['basic', 'gross']);

const componentRuleFields = {
  name: zLine('Name', 2, 60),
  calcType: zEnum('Rule type', ['fixed', 'percent']),
  percentOf: zPercentOf.nullable().optional(),
  defaultPercentBp: zPercentBp.nullable().optional(),
  defaultAmountPaise: zPaise('Default amount', 0, MAX_LINE_PAISE).nullable().optional(),
  defaultCapPaise: zPaise('Default upper limit', 0, MAX_LINE_PAISE).nullable().optional(),
  prorate: z.boolean({ error: 'Choose whether the amount is reduced for unpaid days.' }),
  displayOrder: z.number({ error: 'Display order must be a number.' }).int('Display order must be a whole number.').min(1, 'Display order starts at 1.').max(999, 'Display order can be at most 999.').optional(),
};
export const componentCreateBody = z.strictObject({
  code: z
    .string({ error: 'Code is required.' })
    .trim()
    .toUpperCase()
    .min(1, 'Code is required.')
    .regex(/^[A-Z][A-Z0-9_]{1,19}$/, 'Code must be 2 to 20 capital letters, digits or underscores, starting with a letter.'),
  kind: zEnum('Kind', ['earning', 'deduction']),
  statutory: zEnum('Statutory type', ['pf', 'pt', 'tds']).nullable().optional(),
  ...componentRuleFields,
});
export const componentUpdateBody = z.strictObject({ ...componentRuleFields, isActive: z.boolean({ error: 'Active must be true or false.' }) }).partial();
export type ComponentCreateBody = z.output<typeof componentCreateBody>;
export type ComponentUpdateBody = z.output<typeof componentUpdateBody>;

const structureLine = z.strictObject({
  componentId: zBodyId('Component'),
  calcType: zEnum('Rule type', ['fixed', 'percent']),
  amountPaise: zPaise('Amount', 0, MAX_LINE_PAISE).nullable().optional(),
  percentBp: zPercentBp.nullable().optional(),
  percentOf: zPercentOf.nullable().optional(),
  capPaise: zPaise('Upper limit', 0, MAX_LINE_PAISE).nullable().optional(),
});
const structureLines = z.array(structureLine, { error: 'Lines are required.' }).min(1, 'Add at least one component.').max(30, 'A salary structure can have at most 30 components.');
export const structureBody = z.strictObject({ effectiveFrom: zPeriod('Effective month'), reason: zText('Reason', 2, 200), lines: structureLines });
export const structurePreviewBody = z.strictObject({ lines: structureLines });
export type StructureBody = z.output<typeof structureBody>;
export type StructurePreviewBody = z.output<typeof structurePreviewBody>;
export type StructureLineBody = z.output<typeof structureLine>;

// ---- payroll runs --------------------------------------------------------------------------

export const runCreateBody = z.strictObject({ period: zPeriod(), notes: zSafeNote('Notes', 500).nullable().optional() });
export const runPatchBody = z.strictObject({ notes: zSafeNote('Notes', 500).nullable() });
export const attendanceBody = z.strictObject({
  entries: z
    .array(
      z.strictObject({
        employeeId: zBodyId('Employee'),
        paidLeaveDays: zHalfDays('Paid leave'),
        unpaidLeaveDays: zHalfDays('Unpaid leave'),
        absentDays: zHalfDays('Absent days'),
        note: zSafeNote('Note', 200).nullable().optional(),
      }),
      { error: 'Entries are required.' },
    )
    .min(1, 'Send at least one attendance entry.')
    .max(2000, 'Too many entries in one request.'),
});
export const attendanceImportBody = z.strictObject({
  csv: z.string({ error: 'CSV text is required.' }).min(1, 'The CSV is empty.').max(200_000, 'The CSV is too large. It can be at most 200 KB.'),
  dryRun: z.boolean({ error: 'Dry run must be true or false.' }).optional(),
});
export const adjustmentBody = z.strictObject({
  employeeId: zBodyId('Employee'),
  type: zEnum('Type', ADJUSTMENT_TYPES),
  amountPaise: zPaise('Amount', 1, MAX_LINE_PAISE),
  note: zSafeNote('Note', 200).optional(),
});
export const reasonBody = z.strictObject({ reason: zReason });
export const versionBody = z.strictObject({ expectedVersion: zVersion });
export const lockBody = z.strictObject({ expectedVersion: zVersion.optional() });
export type RunCreateBody = z.output<typeof runCreateBody>;
export type RunPatchBody = z.output<typeof runPatchBody>;
export type AttendanceBody = z.output<typeof attendanceBody>;
export type AttendanceImportBody = z.output<typeof attendanceImportBody>;
export type AdjustmentBody = z.output<typeof adjustmentBody>;
export type ReasonBody = z.output<typeof reasonBody>;
export type VersionBody = z.output<typeof versionBody>;
export type LockBody = z.output<typeof lockBody>;

// ---- reports -------------------------------------------------------------------------------

export const reportParams = z.object({ key: zEnum('Report', REPORT_KEYS) });
export const reportQuery = z.object({
  period: zPeriod().optional(),
  from: zPeriod('From month').optional(),
  to: zPeriod('To month').optional(),
  financialYear: z.coerce.number({ error: 'Financial year must be a year, for example 2026.' }).int('Financial year must be a year.').min(2000, 'Financial year is too early.').max(2100, 'Financial year is too late.').optional(),
  departmentId: zId.optional(),
  employeeId: zId.optional(),
  stage: zEnum('Stage', ['released', 'approved', 'all']).default('released'),
  view: zEnum('View', ['month', 'employee']).default('month'),
});
export const reportExportQuery = reportQuery.extend({ format: zEnum('Format', ['csv', 'pdf']) });
export type ReportParams = z.output<typeof reportParams>;
export type ReportQuery = z.output<typeof reportQuery>;
export type ReportExportQuery = z.output<typeof reportExportQuery>;

// ---- employee portal and correction requests -----------------------------------------------

export const mySummaryQuery = z.object({
  financialYear: z.coerce.number({ error: 'Financial year must be a year, for example 2026.' }).int('Financial year must be a year.').min(2000, 'Financial year is too early.').max(2100, 'Financial year is too late.').optional(),
});
export const requestCreateBody = z.strictObject({
  category: zEnum('Category', ['attendance', 'salary', 'deduction', 'tax', 'bank', 'personal', 'other']),
  period: zPeriod().nullable().optional(),
  subject: zSafeNote('Subject', 120).min(1, 'Subject is required.').min(3, 'Subject must be at least 3 characters.'),
  details: zSafeText('Details', 10, 2000),
});
export const requestListQuery = z.object({ status: zEnum('Status', ['open', 'in_review', 'resolved', 'rejected']).optional() });
export const requestUpdateBody = z.strictObject({
  status: zEnum('Status', ['open', 'in_review', 'resolved', 'rejected']),
  // May be empty while a request is in review. The service asks for one when a request is closed.
  response: zOptionalSafeText('Response', 1000).nullable().optional(),
});
export type MySummaryQuery = z.output<typeof mySummaryQuery>;
export type RequestCreateBody = z.output<typeof requestCreateBody>;
export type RequestListQuery = z.output<typeof requestListQuery>;
export type RequestUpdateBody = z.output<typeof requestUpdateBody>;

// ---- audit log -----------------------------------------------------------------------------

export const auditFilterQuery = z.object({
  action: zEnum('Action', AUDIT_ACTIONS).optional(),
  entityType: z.string().trim().regex(/^[a-z_]{1,40}$/, 'Record type is not valid.').optional(),
  entityId: zId.optional(),
  userId: zId.optional(),
  from: zDate('From date').optional(),
  to: zDate('To date').optional(),
  search: z.string().trim().max(80, 'Search text is too long.').optional(),
});
export const auditListQuery = auditFilterQuery.extend({ page: zPage, pageSize: zPageSize(25, 100) });
export type AuditFilterQuery = z.output<typeof auditFilterQuery>;
export type AuditListQuery = z.output<typeof auditListQuery>;

// ---- administration ------------------------------------------------------------------------

export const userCreateBody = z.strictObject({
  email: zEmail(),
  fullName: zLine('Full name', 2, 80),
  role: zEnum('Role', ROLES),
  employeeId: zBodyId('Employee').nullable().optional(),
  password: zPassword('Password'),
});
export const userUpdateBody = z
  .strictObject({
    fullName: zLine('Full name', 2, 80),
    role: zEnum('Role', ROLES),
    employeeId: zBodyId('Employee').nullable(),
    isActive: z.boolean({ error: 'Active must be true or false.' }),
  })
  .partial();
export const resetPasswordBody = z.strictObject({ newPassword: zPassword('New password') });
export const companyBody = z.strictObject({
  companyName: zLine('Company name', 2, 80),
  address: z.string({ error: 'Address must be text.' }).trim().max(300, 'Address must be at most 300 characters.'),
  payslipNote: z.string({ error: 'Payslip note must be text.' }).trim().max(300, 'Payslip note must be at most 300 characters.'),
  rounding: zEnum('Rounding', ['rupee', 'paise']),
});
export type UserCreateBody = z.output<typeof userCreateBody>;
export type UserUpdateBody = z.output<typeof userUpdateBody>;
export type ResetPasswordBody = z.output<typeof resetPasswordBody>;
export type CompanyBody = z.output<typeof companyBody>;
