// Read-only aggregate queries for the reports and the dashboard.
// Every figure comes from saved payslips, so a report always agrees with the payslips it summarises.
import type { RunStatus } from '../../api.ts';
import { db } from '../pool.ts';
import { BREAKDOWN_JOIN } from './payslip.repo.ts';

export type RegisterRow = {
  payslip_id: number;
  employee_code: string;
  employee_name: string;
  department_name: string;
  designation: string;
  days_in_month: number;
  payable_days: number;
  lop_days: number;
  basic_paise: number;
  hra_paise: number;
  special_paise: number;
  gross_paise: number;
  pf_paise: number;
  pt_paise: number;
  tds_paise: number;
  deduction_paise: number;
  reimbursement_paise: number;
  net_paise: number;
};

export type DepartmentCostRow = {
  department_name: string;
  employees: number;
  payslips: number;
  gross_paise: number;
  reimbursement_paise: number;
  deduction_paise: number;
  net_paise: number;
};

export type StatutoryMonthRow = {
  period: string;
  status: RunStatus;
  employees: number;
  pf_members: number;
  pf_wages_paise: number;
  pf_paise: number;
  pt_payers: number;
  pt_paise: number;
  tds_payers: number;
  tds_paise: number;
};

export type StatutoryEmployeeRow = {
  employee_id: number;
  employee_code: string;
  employee_name: string;
  department_name: string;
  uan_last4: string | null;
  pan_last4: string | null;
  months: number;
  pf_wages_paise: number;
  pf_paise: number;
  pt_paise: number;
  tds_paise: number;
};

export type YtdRow = {
  employee_id: number;
  employee_code: string;
  employee_name: string;
  department_name: string;
  months: number;
  gross_paise: number;
  pf_paise: number;
  pt_paise: number;
  tds_paise: number;
  deduction_paise: number;
  reimbursement_paise: number;
  net_paise: number;
};

export type PeriodStatusRow = { period: string; status: RunStatus };

/** Filters shared by the reports. Periods are first days of months, 'YYYY-MM-01'. */
export type ReportRange = { from: string; to: string; statuses: RunStatus[]; departmentId: number | null };

// The latest value of a payslip column for an employee (names and departments can change over a year).
const latest = (column: string) => `(array_agg(p.${column} order by r.period desc))[1]`;

export const reportRepo = {
  salaryRegister(periodStart: string, statuses: RunStatus[], departmentId: number | null): Promise<RegisterRow[]> {
    return db.many<RegisterRow>(
      `select p.id as payslip_id, p.employee_code, p.employee_name, p.department_name, p.designation,
              p.days_in_month, p.payable_days, p.lop_days,
              s.basic_paise, s.hra_paise, s.special_paise, p.gross_paise,
              s.pf_paise, s.pt_paise, s.tds_paise, p.deduction_paise, p.reimbursement_paise, p.net_paise
         from payslips p
         join payroll_runs r on r.id = p.run_id
         ${BREAKDOWN_JOIN}
        where r.period = $1 and r.status = any($2::text[]) and ($3::bigint is null or p.department_id = $3)
        order by p.employee_code`,
      [periodStart, statuses, departmentId],
    );
  },

  departmentCost(range: ReportRange): Promise<DepartmentCostRow[]> {
    return db.many<DepartmentCostRow>(
      `select p.department_name,
              count(distinct p.employee_id) as employees,
              count(*) as payslips,
              sum(p.gross_paise) as gross_paise,
              sum(p.reimbursement_paise) as reimbursement_paise,
              sum(p.deduction_paise) as deduction_paise,
              sum(p.net_paise) as net_paise
         from payslips p
         join payroll_runs r on r.id = p.run_id
        where r.period between $1 and $2 and r.status = any($3::text[]) and ($4::bigint is null or p.department_id = $4)
        group by p.department_name
        order by sum(p.gross_paise + p.reimbursement_paise) desc, p.department_name`,
      [range.from, range.to, range.statuses, range.departmentId],
    );
  },

  statutoryByMonth(range: ReportRange): Promise<StatutoryMonthRow[]> {
    return db.many<StatutoryMonthRow>(
      `select r.period, r.status,
              count(*) as employees,
              count(*) filter (where s.pf_paise > 0) as pf_members,
              coalesce(sum(s.basic_paise) filter (where s.pf_paise > 0), 0) as pf_wages_paise,
              coalesce(sum(s.pf_paise), 0) as pf_paise,
              count(*) filter (where s.pt_paise > 0) as pt_payers,
              coalesce(sum(s.pt_paise), 0) as pt_paise,
              count(*) filter (where s.tds_paise > 0) as tds_payers,
              coalesce(sum(s.tds_paise), 0) as tds_paise
         from payslips p
         join payroll_runs r on r.id = p.run_id
         ${BREAKDOWN_JOIN}
        where r.period between $1 and $2 and r.status = any($3::text[]) and ($4::bigint is null or p.department_id = $4)
        group by r.id
        order by r.period`,
      [range.from, range.to, range.statuses, range.departmentId],
    );
  },

  statutoryByEmployee(range: ReportRange): Promise<StatutoryEmployeeRow[]> {
    return db.many<StatutoryEmployeeRow>(
      `select p.employee_id,
              ${latest('employee_code')} as employee_code,
              ${latest('employee_name')} as employee_name,
              ${latest('department_name')} as department_name,
              ${latest('uan_last4')} as uan_last4,
              ${latest('pan_last4')} as pan_last4,
              count(*) as months,
              coalesce(sum(s.basic_paise) filter (where s.pf_paise > 0), 0) as pf_wages_paise,
              coalesce(sum(s.pf_paise), 0) as pf_paise,
              coalesce(sum(s.pt_paise), 0) as pt_paise,
              coalesce(sum(s.tds_paise), 0) as tds_paise
         from payslips p
         join payroll_runs r on r.id = p.run_id
         ${BREAKDOWN_JOIN}
        where r.period between $1 and $2 and r.status = any($3::text[]) and ($4::bigint is null or p.department_id = $4)
        group by p.employee_id
        order by 2`,
      [range.from, range.to, range.statuses, range.departmentId],
    );
  },

  ytd(range: ReportRange, employeeId: number | null): Promise<YtdRow[]> {
    return db.many<YtdRow>(
      `select p.employee_id,
              ${latest('employee_code')} as employee_code,
              ${latest('employee_name')} as employee_name,
              ${latest('department_name')} as department_name,
              count(*) as months,
              sum(p.gross_paise) as gross_paise,
              coalesce(sum(s.pf_paise), 0) as pf_paise,
              coalesce(sum(s.pt_paise), 0) as pt_paise,
              coalesce(sum(s.tds_paise), 0) as tds_paise,
              sum(p.deduction_paise) as deduction_paise,
              sum(p.reimbursement_paise) as reimbursement_paise,
              sum(p.net_paise) as net_paise
         from payslips p
         join payroll_runs r on r.id = p.run_id
         ${BREAKDOWN_JOIN}
        where r.period between $1 and $2 and r.status = any($3::text[])
          and ($4::bigint is null or p.department_id = $4)
          and ($5::bigint is null or p.employee_id = $5)
        group by p.employee_id
        order by 2`,
      [range.from, range.to, range.statuses, range.departmentId, employeeId],
    );
  },

  /** Every calculated run with its status, newest first. Used to offer months and to say what a report includes. */
  periods(): Promise<PeriodStatusRow[]> {
    return db.many<PeriodStatusRow>(`select period, status from payroll_runs where status <> 'draft' order by period desc`);
  },

  /** The cost of one run split by department, largest first. */
  departmentSplit(runId: number): Promise<{ department_name: string; employees: number; cost_paise: number }[]> {
    return db.many<{ department_name: string; employees: number; cost_paise: number }>(
      `select p.department_name, count(*) as employees, sum(p.gross_paise + p.reimbursement_paise) as cost_paise
         from payslips p
        where p.run_id = $1
        group by p.department_name
        order by sum(p.gross_paise + p.reimbursement_paise) desc, p.department_name`,
      [runId],
    );
  },
};
