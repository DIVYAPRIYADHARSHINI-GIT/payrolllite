-- PayrollLite schema.
--
-- Conventions
--   * Money is stored as whole paise in bigint columns (1 rupee = 100 paise). No floating point money.
--   * Payroll months are stored as the first day of the month (date). Dates carry no time zone.
--   * Bank and identity numbers: only the last four characters can be stored. CHECK constraints
--     enforce this in the database itself, so no code path can save a full number.
--   * Every foreign key column has an index.

create sequence employee_code_seq as bigint start with 1 increment by 1;

-- ---------------------------------------------------------------------------------------------
-- Organisation
-- ---------------------------------------------------------------------------------------------

create table departments (
  id          bigint generated always as identity primary key,
  code        text not null,
  name        text not null,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint departments_code_format check (code ~ '^[A-Z][A-Z0-9]{1,7}$'),
  constraint departments_name_length check (char_length(name) between 2 and 60)
);
create unique index departments_code_key on departments (code);
create unique index departments_name_key on departments (lower(name));

create table employees (
  id                  bigint generated always as identity primary key,
  employee_code       text not null,
  full_name           text not null,
  work_email          text not null,
  phone               text,
  date_of_birth       date,
  gender              text,
  location            text,
  department_id       bigint not null references departments (id),
  designation         text not null,
  joining_date        date not null,
  exit_date           date,
  status              text not null default 'active',
  bank_name           text,
  bank_ifsc           text,
  bank_account_last4  text,
  pan_last4           text,
  uan_last4           text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint employees_code_format check (employee_code ~ '^EMP[0-9]{4,}$'),
  constraint employees_name_length check (char_length(full_name) between 2 and 80),
  constraint employees_status_valid check (status in ('active', 'inactive', 'exited')),
  constraint employees_gender_valid check (gender is null or gender in ('female', 'male', 'other')),
  constraint employees_exit_after_joining check (exit_date is null or exit_date >= joining_date),
  constraint employees_exited_has_date check (status <> 'exited' or exit_date is not null),
  constraint employees_bank_last4_only check (bank_account_last4 is null or bank_account_last4 ~ '^[0-9]{4}$'),
  constraint employees_pan_last4_only check (pan_last4 is null or pan_last4 ~ '^[A-Z0-9]{4}$'),
  constraint employees_uan_last4_only check (uan_last4 is null or uan_last4 ~ '^[0-9]{4}$')
);
create unique index employees_code_key on employees (employee_code);
create unique index employees_email_key on employees (lower(work_email));
create index employees_department_idx on employees (department_id);
create index employees_status_idx on employees (status);
create index employees_joining_idx on employees (joining_date);
-- Owned by the column, so "truncate ... restart identity" (demo reset) also restarts the codes.
alter sequence employee_code_seq owned by employees.employee_code;

create table users (
  id             bigint generated always as identity primary key,
  email          text not null,
  full_name      text not null,
  password_hash  text not null,
  role           text not null,
  employee_id    bigint references employees (id),
  is_active      boolean not null default true,
  is_demo        boolean not null default false,
  -- Raised on every password change or reset; tokens issued before that stop working at once.
  token_version  integer not null default 0,
  last_login_at  timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint users_role_valid check (role in ('hr_admin', 'finance', 'employee')),
  -- An employee login only makes sense when it is linked to an employee record.
  constraint users_employee_needs_link check (role <> 'employee' or employee_id is not null)
);
create unique index users_email_key on users (lower(email));
create unique index users_employee_key on users (employee_id) where employee_id is not null;

create table company_settings (
  id            smallint primary key default 1,
  company_name  text not null,
  address       text not null default '',
  payslip_note  text not null default '',
  rounding      text not null default 'rupee',
  updated_at    timestamptz not null default now(),
  updated_by    bigint references users (id),
  constraint company_settings_single_row check (id = 1),
  constraint company_settings_rounding_valid check (rounding in ('rupee', 'paise'))
);
create index company_settings_updated_by_idx on company_settings (updated_by);

-- ---------------------------------------------------------------------------------------------
-- Salary structure
-- ---------------------------------------------------------------------------------------------

-- The catalogue of pay components. Each employee's structure picks components from here.
create table salary_components (
  id                    bigint generated always as identity primary key,
  code                  text not null,
  name                  text not null,
  kind                  text not null,
  -- Defaults offered when a component is added to a structure. The actual rule lives on the structure line.
  calc_type             text not null,
  percent_of            text,
  default_percent_bp    integer,
  default_amount_paise  bigint,
  default_cap_paise     bigint,
  -- Fixed amounts only: reduce the amount for loss-of-pay days.
  prorate               boolean not null,
  -- Tags a deduction for the statutory reports.
  statutory             text,
  display_order         integer not null default 100,
  is_system             boolean not null default false,
  is_active             boolean not null default true,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint salary_components_code_format check (code ~ '^[A-Z][A-Z0-9_]{1,19}$'),
  constraint salary_components_name_length check (char_length(name) between 2 and 60),
  constraint salary_components_kind_valid check (kind in ('earning', 'deduction')),
  constraint salary_components_calc_valid check (calc_type in ('fixed', 'percent')),
  constraint salary_components_percent_of_valid check (percent_of is null or percent_of in ('basic', 'gross')),
  constraint salary_components_statutory_valid check (statutory is null or statutory in ('pf', 'pt', 'tds')),
  constraint salary_components_statutory_is_deduction check (statutory is null or kind = 'deduction'),
  constraint salary_components_percent_range check (default_percent_bp is null or default_percent_bp between 0 and 50000),
  constraint salary_components_amount_range check (default_amount_paise is null or default_amount_paise >= 0),
  constraint salary_components_cap_range check (default_cap_paise is null or default_cap_paise >= 0)
);
create unique index salary_components_code_key on salary_components (code);
create unique index salary_components_name_key on salary_components (lower(name));

-- One row per revision of an employee's salary. Revisions are never edited: a change is a new revision.
create table salary_structures (
  id              bigint generated always as identity primary key,
  employee_id     bigint not null references employees (id),
  effective_from  date not null,
  revision_no     integer not null,
  reason          text not null,
  created_by      bigint references users (id),
  created_at      timestamptz not null default now(),
  -- A revision always starts on the first day of a month, so every payroll month has exactly one structure.
  constraint salary_structures_month_start check (extract(day from effective_from) = 1),
  constraint salary_structures_revision_positive check (revision_no >= 1),
  constraint salary_structures_reason_length check (char_length(reason) between 2 and 200)
);
create unique index salary_structures_employee_month_key on salary_structures (employee_id, effective_from);
create unique index salary_structures_employee_revision_key on salary_structures (employee_id, revision_no);
create index salary_structures_created_by_idx on salary_structures (created_by);

create table salary_structure_lines (
  id            bigint generated always as identity primary key,
  structure_id  bigint not null references salary_structures (id) on delete cascade,
  component_id  bigint not null references salary_components (id),
  calc_type     text not null,
  amount_paise  bigint,
  -- Percentage in basis points: 4000 = 40%, 1250 = 12.5%.
  percent_bp    integer,
  percent_of    text,
  cap_paise     bigint,
  constraint salary_structure_lines_calc_valid check (calc_type in ('fixed', 'percent')),
  constraint salary_structure_lines_rule_shape check (
    (calc_type = 'fixed' and amount_paise is not null and amount_paise >= 0
       and percent_bp is null and percent_of is null and cap_paise is null)
    or
    (calc_type = 'percent' and percent_bp is not null and percent_bp between 0 and 50000
       and percent_of in ('basic', 'gross') and amount_paise is null
       and (cap_paise is null or cap_paise >= 0))
  )
);
create unique index salary_structure_lines_component_key on salary_structure_lines (structure_id, component_id);
create index salary_structure_lines_component_idx on salary_structure_lines (component_id);

-- ---------------------------------------------------------------------------------------------
-- Payroll runs
-- ---------------------------------------------------------------------------------------------

create table payroll_runs (
  id                   bigint generated always as identity primary key,
  period               date not null,
  status               text not null default 'draft',
  -- Counts how many times an approved run was reopened.
  revision             integer not null default 0,
  -- Raised on every change to the run. An approval names the version the approver looked at,
  -- so nobody can approve figures that changed after they opened the page.
  version              integer not null default 1,
  days_in_month        smallint not null,
  employee_count       integer not null default 0,
  gross_paise          bigint not null default 0,
  reimbursement_paise  bigint not null default 0,
  deduction_paise      bigint not null default 0,
  net_paise            bigint not null default 0,
  notes                text,
  -- Employees skipped by the last calculation, with the reason: [{ employeeId, employeeCode, employeeName, message }]
  warnings             jsonb not null default '[]'::jsonb,
  -- A hash of everything the last calculation produced. Locking recalculates and compares, so a
  -- preview that no longer matches the employee, salary or company data cannot be locked.
  fingerprint          text,
  created_by           bigint references users (id),
  created_at           timestamptz not null default now(),
  calculated_by        bigint references users (id),
  calculated_at        timestamptz,
  locked_by            bigint references users (id),
  locked_at            timestamptz,
  approved_by          bigint references users (id),
  approved_at          timestamptz,
  released_by          bigint references users (id),
  released_at          timestamptz,
  updated_at           timestamptz not null default now(),
  constraint payroll_runs_status_valid check (status in ('draft', 'preview', 'locked', 'approved', 'released')),
  constraint payroll_runs_month_start check (extract(day from period) = 1),
  constraint payroll_runs_days_valid check (days_in_month between 28 and 31),
  constraint payroll_runs_revision_valid check (revision >= 0),
  -- A run cannot be in a later stage without the stamp of the step that put it there.
  constraint payroll_runs_locked_stamp check (
    status not in ('locked', 'approved', 'released') or (locked_at is not null and locked_by is not null)),
  constraint payroll_runs_approved_stamp check (
    status not in ('approved', 'released') or (approved_at is not null and approved_by is not null)),
  constraint payroll_runs_released_stamp check (
    status <> 'released' or (released_at is not null and released_by is not null))
);
create unique index payroll_runs_period_key on payroll_runs (period);
create index payroll_runs_status_idx on payroll_runs (status);
create index payroll_runs_created_by_idx on payroll_runs (created_by);
create index payroll_runs_calculated_by_idx on payroll_runs (calculated_by);
create index payroll_runs_locked_by_idx on payroll_runs (locked_by);
create index payroll_runs_approved_by_idx on payroll_runs (approved_by);
create index payroll_runs_released_by_idx on payroll_runs (released_by);

-- The workflow history of a run: who moved it between stages, when and why.
create table payroll_run_events (
  id           bigint generated always as identity primary key,
  run_id       bigint not null references payroll_runs (id) on delete cascade,
  action       text not null,
  from_status  text,
  to_status    text not null,
  reason       text,
  user_id      bigint references users (id),
  user_name    text not null,
  created_at   timestamptz not null default now(),
  constraint payroll_run_events_action_valid check (action in (
    'created', 'calculated', 'preview_cleared', 'locked', 'unlocked', 'sent_back', 'approved', 'reopened', 'released'))
);
create index payroll_run_events_run_idx on payroll_run_events (run_id, id);
create index payroll_run_events_user_idx on payroll_run_events (user_id);

-- Attendance for a run. A missing row means full attendance (no leave, no absence).
create table payroll_attendance (
  run_id             bigint not null references payroll_runs (id) on delete cascade,
  employee_id        bigint not null references employees (id),
  paid_leave_days    numeric(4, 1) not null default 0,
  unpaid_leave_days  numeric(4, 1) not null default 0,
  absent_days        numeric(4, 1) not null default 0,
  note               text,
  source             text not null default 'manual',
  updated_by         bigint references users (id),
  updated_at         timestamptz not null default now(),
  primary key (run_id, employee_id),
  constraint payroll_attendance_source_valid check (source in ('manual', 'csv')),
  constraint payroll_attendance_not_negative check (paid_leave_days >= 0 and unpaid_leave_days >= 0 and absent_days >= 0),
  constraint payroll_attendance_half_days check (
    paid_leave_days * 2 = trunc(paid_leave_days * 2)
    and unpaid_leave_days * 2 = trunc(unpaid_leave_days * 2)
    and absent_days * 2 = trunc(absent_days * 2)),
  constraint payroll_attendance_fits_month check (paid_leave_days + unpaid_leave_days + absent_days <= 31)
);
create index payroll_attendance_employee_idx on payroll_attendance (employee_id);
create index payroll_attendance_updated_by_idx on payroll_attendance (updated_by);

-- One-time amounts added to a run: bonus, arrears, reimbursement, loan or advance recovery.
create table payroll_adjustments (
  id            bigint generated always as identity primary key,
  run_id        bigint not null references payroll_runs (id) on delete cascade,
  employee_id   bigint not null references employees (id),
  type          text not null,
  amount_paise  bigint not null,
  note          text not null default '',
  created_by    bigint references users (id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint payroll_adjustments_type_valid check (type in (
    'bonus', 'arrears', 'other_earning', 'reimbursement', 'loan_recovery', 'advance_recovery', 'other_deduction')),
  constraint payroll_adjustments_amount_positive check (amount_paise > 0),
  constraint payroll_adjustments_note_length check (char_length(note) <= 200)
);
create index payroll_adjustments_run_idx on payroll_adjustments (run_id, employee_id);
create index payroll_adjustments_employee_idx on payroll_adjustments (employee_id);
create index payroll_adjustments_created_by_idx on payroll_adjustments (created_by);

-- The calculated pay of one employee in one run. Employee details are copied in at calculation
-- time, so a payslip never changes when the employee record is edited later.
create table payslips (
  id                   bigint generated always as identity primary key,
  run_id               bigint not null references payroll_runs (id) on delete cascade,
  employee_id          bigint not null references employees (id),
  structure_id         bigint not null references salary_structures (id),
  employee_code        text not null,
  employee_name        text not null,
  department_id        bigint references departments (id),
  department_name      text not null,
  designation          text not null,
  joining_date         date not null,
  bank_name            text,
  bank_account_last4   text,
  pan_last4            text,
  uan_last4            text,
  days_in_month        smallint not null,
  paid_leave_days      numeric(4, 1) not null default 0,
  unpaid_leave_days    numeric(4, 1) not null default 0,
  absent_days          numeric(4, 1) not null default 0,
  -- Days before the joining date or after the exit date inside this month.
  not_employed_days    smallint not null default 0,
  lop_days             numeric(4, 1) not null,
  payable_days         numeric(4, 1) not null,
  gross_paise          bigint not null,
  reimbursement_paise  bigint not null,
  deduction_paise      bigint not null,
  net_paise            bigint not null,
  -- How much unpaid leave and absence reduced the earnings.
  lop_amount_paise     bigint not null default 0,
  created_at           timestamptz not null default now(),
  constraint payslips_bank_last4_only check (bank_account_last4 is null or bank_account_last4 ~ '^[0-9]{4}$'),
  constraint payslips_pan_last4_only check (pan_last4 is null or pan_last4 ~ '^[A-Z0-9]{4}$'),
  constraint payslips_uan_last4_only check (uan_last4 is null or uan_last4 ~ '^[0-9]{4}$'),
  constraint payslips_days_consistent check (payable_days = days_in_month - not_employed_days - lop_days),
  constraint payslips_lop_consistent check (lop_days = unpaid_leave_days + absent_days),
  constraint payslips_payable_range check (payable_days >= 0),
  constraint payslips_amounts_not_negative check (
    gross_paise >= 0 and reimbursement_paise >= 0 and deduction_paise >= 0 and lop_amount_paise >= 0),
  -- The totals must always add up.
  constraint payslips_net_adds_up check (net_paise = gross_paise + reimbursement_paise - deduction_paise)
);
create unique index payslips_run_employee_key on payslips (run_id, employee_id);
create index payslips_employee_idx on payslips (employee_id, run_id);
create index payslips_department_idx on payslips (department_id);
create index payslips_structure_idx on payslips (structure_id);

create table payslip_lines (
  id             bigint generated always as identity primary key,
  payslip_id     bigint not null references payslips (id) on delete cascade,
  kind           text not null,
  source         text not null,
  component_id   bigint references salary_components (id),
  code           text not null,
  label          text not null,
  -- The rule in words, for example "40% of Basic" or "12% of Basic, up to ₹1,800.00".
  rule           text,
  statutory      text,
  -- The full-month amount before loss of pay (structure lines only).
  full_paise     bigint,
  amount_paise   bigint not null,
  display_order  integer not null,
  constraint payslip_lines_kind_valid check (kind in ('earning', 'deduction', 'reimbursement')),
  constraint payslip_lines_source_valid check (source in ('structure', 'adjustment')),
  constraint payslip_lines_statutory_valid check (statutory is null or statutory in ('pf', 'pt', 'tds')),
  constraint payslip_lines_amount_not_negative check (amount_paise >= 0)
);
create index payslip_lines_payslip_idx on payslip_lines (payslip_id, display_order);
create index payslip_lines_component_idx on payslip_lines (component_id);
create index payslip_lines_statutory_idx on payslip_lines (statutory) where statutory is not null;

-- ---------------------------------------------------------------------------------------------
-- Employee portal
-- ---------------------------------------------------------------------------------------------

create table correction_requests (
  id            bigint generated always as identity primary key,
  employee_id   bigint not null references employees (id),
  payslip_id    bigint references payslips (id) on delete set null,
  -- The payroll month the request is about (kept even if the payslip row is replaced by a recalculation).
  period        date,
  category      text not null,
  subject       text not null,
  details       text not null,
  status        text not null default 'open',
  response      text,
  handled_by    bigint references users (id),
  handled_at    timestamptz,
  created_by    bigint not null references users (id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint correction_requests_category_valid check (category in (
    'attendance', 'salary', 'deduction', 'tax', 'bank', 'personal', 'other')),
  constraint correction_requests_status_valid check (status in ('open', 'in_review', 'resolved', 'rejected')),
  constraint correction_requests_subject_length check (char_length(subject) between 3 and 120),
  constraint correction_requests_details_length check (char_length(details) between 10 and 2000),
  -- A closed request always says what was decided.
  constraint correction_requests_closed_has_response check (
    status not in ('resolved', 'rejected') or (response is not null and char_length(response) >= 3))
);
create index correction_requests_employee_idx on correction_requests (employee_id, created_at desc);
create index correction_requests_status_idx on correction_requests (status, created_at desc);
create index correction_requests_payslip_idx on correction_requests (payslip_id);
create index correction_requests_handled_by_idx on correction_requests (handled_by);
create index correction_requests_created_by_idx on correction_requests (created_by);

-- ---------------------------------------------------------------------------------------------
-- Audit log
-- ---------------------------------------------------------------------------------------------

-- Written in the same transaction as the change it describes, so the two can never disagree.
create table audit_log (
  id            bigint generated always as identity primary key,
  occurred_at   timestamptz not null default now(),
  user_id       bigint references users (id),
  -- Name and role are copied in, so the entry still reads correctly after the account changes.
  user_name     text not null,
  user_role     text not null,
  action        text not null,
  entity_type   text not null,
  entity_id     bigint,
  entity_label  text not null default '',
  summary       text not null,
  reason        text,
  -- For updates: { field: { from, to } }. Never contains passwords or full account numbers.
  changes       jsonb,
  constraint audit_log_action_valid check (action in (
    'create', 'update', 'delete', 'import', 'calculate', 'lock', 'unlock', 'send_back', 'approve', 'reopen', 'release', 'reset'))
);
create index audit_log_time_idx on audit_log (occurred_at desc, id desc);
create index audit_log_entity_idx on audit_log (entity_type, entity_id);
create index audit_log_user_idx on audit_log (user_id);
create index audit_log_action_idx on audit_log (action);
