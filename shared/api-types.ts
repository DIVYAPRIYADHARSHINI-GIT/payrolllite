// PayrollLite API contract: the JSON shapes exchanged between the web app and the API.
//
//   * Money is always a whole number of paise (1 rupee = 100 paise).
//   * Dates are 'YYYY-MM-DD'. Payroll months are 'YYYY-MM'. Timestamps are ISO 8601 strings in UTC.
//   * This file contains types only, so nothing here exists at runtime.

export type Role = 'hr_admin' | 'finance' | 'employee';
export type EmployeeStatus = 'active' | 'inactive' | 'exited';
export type Gender = 'female' | 'male' | 'other';
export type ComponentKind = 'earning' | 'deduction';
export type CalcType = 'fixed' | 'percent';
export type PercentOf = 'basic' | 'gross';
export type Statutory = 'pf' | 'pt' | 'tds';
export type RoundingMode = 'rupee' | 'paise';
export type RunStatus = 'draft' | 'preview' | 'locked' | 'approved' | 'released';
export type RunAction = 'created' | 'calculated' | 'preview_cleared' | 'locked' | 'unlocked' | 'sent_back' | 'approved' | 'reopened' | 'released';
export type AdjustmentType = 'bonus' | 'arrears' | 'other_earning' | 'reimbursement' | 'loan_recovery' | 'advance_recovery' | 'other_deduction';
export type LineKind = 'earning' | 'deduction' | 'reimbursement';
export type RequestCategory = 'attendance' | 'salary' | 'deduction' | 'tax' | 'bank' | 'personal' | 'other';
export type RequestStatus = 'open' | 'in_review' | 'resolved' | 'rejected';
export type AuditAction = 'create' | 'update' | 'delete' | 'import' | 'calculate' | 'lock' | 'unlock' | 'send_back' | 'approve' | 'reopen' | 'release' | 'reset';
/** Which payroll runs a report includes: released only, approved and released, or every calculated run. */
export type ReportStage = 'released' | 'approved' | 'all';
export type ReportKey = 'salary-register' | 'department-cost' | 'statutory-summary' | 'ytd-earnings';

// ---- errors --------------------------------------------------------------------------------

/** Every failed request answers with this body. `fields` maps a form field to its problem. */
export type ApiErrorBody = {
  error: {
    code: string;
    message: string;
    fields?: Record<string, string>;
    details?: unknown;
    requestId?: string;
  };
};

// ---- system --------------------------------------------------------------------------------

export type HealthResponse = {
  /** "starting": the server is up but still loading its start-up data. "degraded": the database cannot be reached. */
  status: 'ok' | 'starting' | 'degraded';
  database: 'ok' | 'down';
  version: string;
  uptimeSeconds: number;
  time: string;
};

/** A shared demo account, offered on the sign-in page while demo mode is on. It has no password: see POST /api/auth/demo-login. */
export type DemoLogin = { role: Role; label: string; name: string; email: string };

/** How the server sees the caller's connection. Used to check the reverse-proxy setting of a deployment. */
export type ConnectionInfo = { clientAddress: string | null; forwardedEntries: number; trustedProxyHops: number };

export type PublicConfig = {
  appName: string;
  version: string;
  companyName: string;
  demoMode: boolean;
  demoLogins: DemoLogin[];
  timeZone: string;
};

// ---- auth ----------------------------------------------------------------------------------

export type UserDto = {
  id: number;
  email: string;
  fullName: string;
  role: Role;
  employeeId: number | null;
  employeeCode: string | null;
  isDemo: boolean;
};

export type LoginResponse = { token: string; expiresAt: string; user: UserDto };
export type MeResponse = { user: UserDto };
export type TokenResponse = { token: string; expiresAt: string };

// ---- organisation --------------------------------------------------------------------------

export type DepartmentDto = {
  id: number;
  code: string;
  name: string;
  isActive: boolean;
  employeeCount: number;
  activeCount: number;
};

export type EmployeeDto = {
  id: number;
  employeeCode: string;
  fullName: string;
  workEmail: string;
  phone: string | null;
  dateOfBirth: string | null;
  gender: Gender | null;
  location: string | null;
  departmentId: number;
  departmentName: string;
  designation: string;
  joiningDate: string;
  exitDate: string | null;
  status: EmployeeStatus;
  bankName: string | null;
  bankIfsc: string | null;
  /** Only the last four digits are ever stored. */
  bankAccountLast4: string | null;
  panLast4: string | null;
  uanLast4: string | null;
  hasLogin: boolean;
  /** Full-month gross of the salary structure in force today; null when there is none. */
  monthlyGrossPaise: number | null;
  createdAt: string;
  updatedAt: string;
};

export type EmployeeInput = {
  fullName: string;
  workEmail: string;
  phone?: string | null;
  dateOfBirth?: string | null;
  gender?: Gender | null;
  location?: string | null;
  departmentId: number;
  designation: string;
  joiningDate: string;
  exitDate?: string | null;
  status?: EmployeeStatus;
  bankName?: string | null;
  bankIfsc?: string | null;
  bankAccountLast4?: string | null;
  panLast4?: string | null;
  uanLast4?: string | null;
};

export type EmployeeListResponse = { employees: EmployeeDto[]; total: number; page: number; pageSize: number };

// ---- salary structure ----------------------------------------------------------------------

export type SalaryComponentDto = {
  id: number;
  code: string;
  name: string;
  kind: ComponentKind;
  calcType: CalcType;
  percentOf: PercentOf | null;
  defaultPercentBp: number | null;
  defaultAmountPaise: number | null;
  defaultCapPaise: number | null;
  /** Fixed amounts only: reduced for loss-of-pay days. */
  prorate: boolean;
  statutory: Statutory | null;
  displayOrder: number;
  isSystem: boolean;
  isActive: boolean;
};

export type SalaryComponentInput = {
  code: string;
  name: string;
  kind: ComponentKind;
  calcType: CalcType;
  percentOf?: PercentOf | null;
  defaultPercentBp?: number | null;
  defaultAmountPaise?: number | null;
  defaultCapPaise?: number | null;
  prorate: boolean;
  statutory?: Statutory | null;
  displayOrder?: number;
};

/** The rule for one component of an employee's structure. Percentages are basis points: 4000 = 40%. */
export type StructureLineInput = {
  componentId: number;
  calcType: CalcType;
  amountPaise?: number | null;
  percentBp?: number | null;
  percentOf?: PercentOf | null;
  capPaise?: number | null;
};

export type StructureLineDto = {
  componentId: number;
  code: string;
  name: string;
  kind: ComponentKind;
  calcType: CalcType;
  amountPaise: number | null;
  percentBp: number | null;
  percentOf: PercentOf | null;
  capPaise: number | null;
  prorate: boolean;
  statutory: Statutory | null;
  /** The rule in words, for example "40% of Basic". */
  rule: string;
  /** The amount for a full month with no loss of pay. */
  monthlyPaise: number;
};

export type MonthlyFigures = { grossPaise: number; deductionPaise: number; netPaise: number };

export type SalaryStructureDto = {
  id: number;
  employeeId: number;
  revisionNo: number;
  /** The first payroll month this revision applies to, 'YYYY-MM'. */
  effectiveFrom: string;
  reason: string;
  createdAt: string;
  createdByName: string | null;
  lines: StructureLineDto[];
  monthly: MonthlyFigures;
  isCurrent: boolean;
  /** True for the latest revision while no locked, approved or released payslip uses it. */
  canDelete: boolean;
};

export type StructureHistoryResponse = {
  employeeId: number;
  current: SalaryStructureDto | null;
  revisions: SalaryStructureDto[];
};

export type StructureInput = { effectiveFrom: string; reason: string; lines: StructureLineInput[] };
export type StructurePreviewResponse = { lines: StructureLineDto[]; monthly: MonthlyFigures };

// ---- payroll runs --------------------------------------------------------------------------

export type RunWarning = { employeeId: number; employeeCode: string; employeeName: string; message: string };

export type RunDto = {
  id: number;
  period: string;
  periodLabel: string;
  status: RunStatus;
  /** How many times the run was reopened after approval. */
  revision: number;
  /** Changes on every edit. Send it back as `expectedVersion` when approving or releasing. */
  version: number;
  daysInMonth: number;
  employeeCount: number;
  grossPaise: number;
  reimbursementPaise: number;
  deductionPaise: number;
  netPaise: number;
  /** Gross pay plus reimbursements. Employer contributions are not modelled. */
  costPaise: number;
  notes: string | null;
  warnings: RunWarning[];
  createdAt: string;
  createdByName: string | null;
  calculatedAt: string | null;
  calculatedByName: string | null;
  lockedAt: string | null;
  lockedByName: string | null;
  approvedAt: string | null;
  approvedByName: string | null;
  releasedAt: string | null;
  releasedByName: string | null;
  updatedAt: string;
};

export type RunEventDto = {
  id: number;
  action: RunAction;
  fromStatus: RunStatus | null;
  toStatus: RunStatus;
  reason: string | null;
  userName: string;
  createdAt: string;
};

/** What the signed-in user may do with a run right now. The server enforces the same rules. */
export type RunActions = {
  editInputs: boolean;
  calculate: boolean;
  lock: boolean;
  unlock: boolean;
  sendBack: boolean;
  approve: boolean;
  reopen: boolean;
  release: boolean;
  remove: boolean;
};

export type RunListResponse = { runs: RunDto[] };
export type RunDetailResponse = { run: RunDto; events: RunEventDto[]; actions: RunActions };

export type AttendanceRowDto = {
  employeeId: number;
  employeeCode: string;
  employeeName: string;
  departmentName: string;
  joiningDate: string;
  exitDate: string | null;
  /** An inactive employee is listed but is not paid when the run is calculated. */
  status: EmployeeStatus;
  /** Days of the month on which the person was employed. */
  employedDays: number;
  hasStructure: boolean;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  absentDays: number;
  note: string | null;
  source: 'manual' | 'csv' | null;
  updatedAt: string | null;
};

export type AttendanceEntryInput = {
  employeeId: number;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  absentDays: number;
  note?: string | null;
};

export type AttendanceResponse = { run: RunDto; entries: AttendanceRowDto[] };

export type AttendanceImportRow = {
  line: number;
  employeeCode: string;
  employeeName: string | null;
  paidLeaveDays: number | null;
  unpaidLeaveDays: number | null;
  absentDays: number | null;
  note: string | null;
  errors: string[];
};

export type AttendanceImportResponse = {
  dryRun: boolean;
  applied: boolean;
  totalRows: number;
  validRows: number;
  errorRows: number;
  rows: AttendanceImportRow[];
  run: RunDto | null;
};

export type AdjustmentDto = {
  id: number;
  runId: number;
  employeeId: number;
  employeeCode: string;
  employeeName: string;
  type: AdjustmentType;
  amountPaise: number;
  note: string;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AdjustmentInput = { employeeId: number; type: AdjustmentType; amountPaise: number; note?: string };
export type AdjustmentsResponse = { run: RunDto; adjustments: AdjustmentDto[] };

export type PayslipSummaryDto = {
  id: number;
  employeeId: number;
  employeeCode: string;
  employeeName: string;
  departmentName: string;
  designation: string;
  daysInMonth: number;
  payableDays: number;
  lopDays: number;
  grossPaise: number;
  reimbursementPaise: number;
  deductionPaise: number;
  netPaise: number;
  /** Net pay in the run of the month before, when there is one. */
  previousNetPaise: number | null;
};

export type RunPayslipsResponse = { run: RunDto; payslips: PayslipSummaryDto[] };

// ---- payslips ------------------------------------------------------------------------------

export type CompanyDto = {
  companyName: string;
  address: string;
  payslipNote: string;
  rounding: RoundingMode;
  updatedAt: string | null;
};

export type PayslipLineDto = {
  kind: LineKind;
  source: 'structure' | 'adjustment';
  code: string;
  label: string;
  rule: string | null;
  statutory: Statutory | null;
  /** The full-month amount before loss of pay (structure lines only). */
  fullPaise: number | null;
  amountPaise: number;
};

export type PayslipDto = {
  id: number;
  runId: number;
  period: string;
  periodLabel: string;
  runStatus: RunStatus;
  /** True once the run is released. Anything else is a preview and may still change. */
  isFinal: boolean;
  releasedAt: string | null;
  employeeId: number;
  employeeCode: string;
  employeeName: string;
  departmentName: string;
  designation: string;
  joiningDate: string;
  bankName: string | null;
  bankAccountLast4: string | null;
  panLast4: string | null;
  uanLast4: string | null;
  daysInMonth: number;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  absentDays: number;
  notEmployedDays: number;
  lopDays: number;
  payableDays: number;
  grossPaise: number;
  reimbursementPaise: number;
  deductionPaise: number;
  netPaise: number;
  /** How much the loss-of-pay days reduced the earnings. */
  lopAmountPaise: number;
  netInWords: string;
  lines: PayslipLineDto[];
  company: CompanyDto;
};

export type MyPayslipDto = {
  id: number;
  period: string;
  periodLabel: string;
  payableDays: number;
  lopDays: number;
  grossPaise: number;
  reimbursementPaise: number;
  deductionPaise: number;
  netPaise: number;
  releasedAt: string | null;
};

export type MyPayslipsResponse = { payslips: MyPayslipDto[] };

// ---- reports -------------------------------------------------------------------------------

export type ReportColumn = {
  key: string;
  label: string;
  type: 'text' | 'money' | 'number' | 'days' | 'percent';
};

export type ReportRow = Record<string, string | number | null>;

export type ReportDto = {
  key: ReportKey;
  title: string;
  subtitle: string;
  generatedAt: string;
  filters: { label: string; value: string }[];
  columns: ReportColumn[];
  rows: ReportRow[];
  totals: ReportRow | null;
  notes: string[];
};

export type ReportOptions = {
  periods: { period: string; label: string; status: RunStatus }[];
  financialYears: { year: number; label: string }[];
  departments: { id: number; name: string }[];
  employees: { id: number; employeeCode: string; fullName: string }[];
};

// ---- employee portal -----------------------------------------------------------------------

export type MyProfileResponse = {
  user: UserDto;
  employee: EmployeeDto | null;
  structure: SalaryStructureDto | null;
};

export type MyMonthDto = {
  payslipId: number;
  period: string;
  label: string;
  lopDays: number;
  grossPaise: number;
  pfPaise: number;
  ptPaise: number;
  tdsPaise: number;
  otherDeductionPaise: number;
  deductionPaise: number;
  reimbursementPaise: number;
  netPaise: number;
};

export type MyTotals = Omit<MyMonthDto, 'payslipId' | 'period' | 'label'>;

export type MySummaryResponse = {
  financialYear: number;
  financialYearLabel: string;
  financialYears: { year: number; label: string }[];
  months: MyMonthDto[];
  ytd: MyTotals;
  /** The most recent released payslip, in any financial year. */
  latest: PayslipDto | null;
};

export type CorrectionRequestDto = {
  id: number;
  employeeId: number;
  employeeCode: string;
  employeeName: string;
  payslipId: number | null;
  period: string | null;
  periodLabel: string | null;
  category: RequestCategory;
  subject: string;
  details: string;
  status: RequestStatus;
  response: string | null;
  handledByName: string | null;
  handledAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CorrectionRequestInput = {
  category: RequestCategory;
  period?: string | null;
  subject: string;
  details: string;
};

export type CorrectionRequestsResponse = { requests: CorrectionRequestDto[]; openCount: number };

// ---- audit log -----------------------------------------------------------------------------

export type AuditEntryDto = {
  id: number;
  occurredAt: string;
  userId: number | null;
  userName: string;
  userRole: string;
  action: AuditAction;
  entityType: string;
  entityId: number | null;
  entityLabel: string;
  summary: string;
  reason: string | null;
  changes: Record<string, { from: unknown; to: unknown }> | null;
};

export type AuditListResponse = {
  entries: AuditEntryDto[];
  total: number;
  page: number;
  pageSize: number;
  entityTypes: string[];
  users: { id: number; name: string }[];
};

// ---- dashboard -----------------------------------------------------------------------------

export type DashboardResponse = {
  today: string;
  currentPeriod: string;
  /** The run for the current month when it is calculated, otherwise the latest calculated run. */
  headline: {
    runId: number;
    period: string;
    label: string;
    status: RunStatus;
    isCurrentMonth: boolean;
    employeeCount: number;
    grossPaise: number;
    deductionPaise: number;
    reimbursementPaise: number;
    netPaise: number;
    costPaise: number;
    previous: { period: string; label: string; costPaise: number } | null;
    /** Cost change against the month before, in percent with one decimal. */
    changePercent: number | null;
  } | null;
  headcount: {
    active: number;
    inactive: number;
    exited: number;
    total: number;
    joinedThisMonth: number;
    exitedThisMonth: number;
  };
  trend: {
    period: string;
    label: string;
    status: RunStatus;
    employeeCount: number;
    grossPaise: number;
    deductionPaise: number;
    netPaise: number;
    costPaise: number;
  }[];
  departmentSplit: { departmentName: string; employeeCount: number; costPaise: number; sharePercent: number }[];
  pendingApprovals: {
    runId: number;
    period: string;
    label: string;
    employeeCount: number;
    netPaise: number;
    costPaise: number;
    lockedAt: string | null;
    lockedByName: string | null;
  }[];
  workInProgress: { runId: number; period: string; label: string; status: RunStatus }[];
  openRequests: number;
  recentActivity: AuditEntryDto[];
};

// ---- administration ------------------------------------------------------------------------

export type UserAdminDto = UserDto & {
  employeeName: string | null;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
};

export type UserListResponse = { users: UserAdminDto[] };
export type UserCreateInput = { email: string; fullName: string; role: Role; employeeId?: number | null; password: string };
export type CompanyInput = { companyName: string; address: string; payslipNote: string; rounding: RoundingMode };
export type DemoResetResponse = { ok: true; employees: number; runs: number; payslips: number };
