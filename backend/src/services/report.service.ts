// Reports: salary register, department-wise cost, PF / professional tax / TDS summary and
// year-to-date earnings. Each report is built once as plain rows and columns, and the same rows
// are shown on screen and written to the CSV and PDF exports, so the three always agree.
import type { ReportColumn, ReportDto, ReportKey, ReportOptions, ReportRow, ReportStage, RunStatus } from '../api.ts';
import { cfg, today } from '../context.ts';
import { departmentRepo } from '../db/repositories/department.repo.ts';
import { employeeRepo } from '../db/repositories/employee.repo.ts';
import { reportRepo, type ReportRange } from '../db/repositories/report.repo.ts';
import { badRequest } from '../http/errors.ts';
import { CSV_BOM, toCsv } from '../lib/csv.ts';
import { addMonths, financialYearLabel, financialYearOf, periodLabel, periodOf, periodShortLabel, periodStart } from '../lib/dates.ts';
import { plainRupees } from '../lib/money.ts';
import type { ReportQuery } from '../schemas.ts';
import { getCompanyRow } from './company.service.ts';
import { toPeriod } from './mappers.ts';
import { renderReportPdf } from './pdf/report.pdf.ts';
import { STATUS_LABEL } from './run-shared.ts';

const STAGE_STATUSES: Record<ReportStage, RunStatus[]> = {
  released: ['released'],
  approved: ['approved', 'released'],
  all: ['preview', 'locked', 'approved', 'released'],
};

const STAGE_TEXT: Record<ReportStage, string> = {
  released: 'Released payroll runs only',
  approved: 'Approved and released payroll runs',
  all: 'Every calculated payroll run, including previews',
};

const COST_NOTE = 'Cost is gross pay plus reimbursements. Employer contributions are not included.';

export async function reportOptions(now: Date): Promise<ReportOptions> {
  const periods = await reportRepo.periods();
  const years = new Set(periods.map((row) => financialYearOf(toPeriod(row.period))));
  years.add(financialYearOf(periodOf(today(now))));
  const departments = await departmentRepo.list();
  const employees = await employeeRepo.options();
  return {
    periods: periods.map((row) => {
      const period = toPeriod(row.period);
      return { period, label: periodLabel(period), status: row.status };
    }),
    financialYears: [...years].sort((a, b) => b - a).map((year) => ({ year, label: financialYearLabel(year) })),
    departments: departments.map((department) => ({ id: department.id, name: department.name })),
    employees: employees.map((employee) => ({ id: employee.id, employeeCode: employee.employee_code, fullName: employee.full_name })),
  };
}

type Scope = {
  statuses: RunStatus[];
  stageText: string;
  departmentId: number | null;
  departmentName: string;
  /** Calculated payroll months that match the chosen stage, newest first, with their status. */
  months: { period: string; status: RunStatus }[];
  generatedAt: string;
  now: Date;
};

type Built = { report: ReportDto; fileTag: string };

async function scopeOf(query: ReportQuery, now: Date): Promise<Scope> {
  const statuses = STAGE_STATUSES[query.stage];
  let departmentName = 'All departments';
  if (query.departmentId !== undefined) {
    const department = await departmentRepo.findById(query.departmentId);
    if (!department) throw badRequest('This department does not exist.', { departmentId: 'This department does not exist.' });
    departmentName = department.name;
  }
  const months = (await reportRepo.periods()).filter((row) => statuses.includes(row.status)).map((row) => ({ period: toPeriod(row.period), status: row.status }));
  return { statuses, stageText: STAGE_TEXT[query.stage], departmentId: query.departmentId ?? null, departmentName, months, generatedAt: now.toISOString(), now };
}

type Range = { from: string; to: string; label: string; tag: string };

/** The months a report covers: the months asked for, or a financial year (April to March). */
function rangeOf(query: ReportQuery, scope: Scope): Range {
  if (query.from !== undefined || query.to !== undefined) {
    const to = query.to ?? query.from ?? '';
    const from = query.from ?? to;
    if (from > to) {
      const message = 'The first month cannot be after the last month.';
      throw badRequest(message, { from: message });
    }
    return { from, to, label: from === to ? periodLabel(from) : `${periodShortLabel(from)} to ${periodShortLabel(to)}`, tag: from === to ? from : `${from}_to_${to}` };
  }
  const year = query.financialYear ?? financialYearOf(scope.months[0]?.period ?? periodOf(today(scope.now)));
  const from = `${String(year).padStart(4, '0')}-04`;
  const to = addMonths(from, 11);
  return { from, to, label: `${financialYearLabel(year)} (${periodShortLabel(from)} to ${periodShortLabel(to)})`, tag: `FY${year}` };
}

const repoRange = (range: Range, scope: Scope): ReportRange => ({ from: periodStart(range.from), to: periodStart(range.to), statuses: scope.statuses, departmentId: scope.departmentId });

/** A sentence saying which payroll months a report includes. */
function includedNote(range: Range, scope: Scope): string {
  const included = scope.months.filter((month) => month.period >= range.from && month.period <= range.to).reverse();
  if (included.length === 0) return 'No payroll run in this period matches the selected stage, so the report is empty.';
  return `Months included: ${included.map((month) => (month.status === 'released' ? periodShortLabel(month.period) : `${periodShortLabel(month.period)} (${STATUS_LABEL[month.status].toLowerCase()})`)).join(', ')}.`;
}

const sum = <T>(rows: T[], pick: (row: T) => number): number => rows.reduce((total, row) => total + pick(row), 0);
const people = (count: number): string => (count === 1 ? '1 employee' : `${count} employees`);

function baseFilters(periodText: string, scope: Scope): { label: string; value: string }[] {
  return [
    { label: 'Period', value: periodText },
    { label: 'Department', value: scope.departmentName },
    { label: 'Payroll runs', value: scope.stageText },
  ];
}

async function salaryRegister(query: ReportQuery, scope: Scope): Promise<Built> {
  const period = query.period ?? scope.months[0]?.period ?? periodOf(today(scope.now));
  const rows = await reportRepo.salaryRegister(periodStart(period), scope.statuses, scope.departmentId);
  const columns: ReportColumn[] = [
    { key: 'employeeCode', label: 'Code', type: 'text' },
    { key: 'employeeName', label: 'Employee', type: 'text' },
    { key: 'departmentName', label: 'Department', type: 'text' },
    { key: 'payableDays', label: 'Paid days', type: 'days' },
    { key: 'lopDays', label: 'LOP days', type: 'days' },
    { key: 'basicPaise', label: 'Basic', type: 'money' },
    { key: 'hraPaise', label: 'HRA', type: 'money' },
    { key: 'specialPaise', label: 'Special allowance', type: 'money' },
    { key: 'otherEarningsPaise', label: 'Other earnings', type: 'money' },
    { key: 'grossPaise', label: 'Gross', type: 'money' },
    { key: 'pfPaise', label: 'PF', type: 'money' },
    { key: 'ptPaise', label: 'Prof. tax', type: 'money' },
    { key: 'tdsPaise', label: 'TDS', type: 'money' },
    { key: 'otherDeductionsPaise', label: 'Other deductions', type: 'money' },
    { key: 'deductionPaise', label: 'Total deductions', type: 'money' },
    { key: 'reimbursementPaise', label: 'Reimbursements', type: 'money' },
    { key: 'netPaise', label: 'Net pay', type: 'money' },
  ];
  const data: ReportRow[] = rows.map((row) => ({
    employeeCode: row.employee_code,
    employeeName: row.employee_name,
    departmentName: row.department_name,
    payableDays: row.payable_days,
    lopDays: row.lop_days,
    basicPaise: row.basic_paise,
    hraPaise: row.hra_paise,
    specialPaise: row.special_paise,
    otherEarningsPaise: row.gross_paise - row.basic_paise - row.hra_paise - row.special_paise,
    grossPaise: row.gross_paise,
    pfPaise: row.pf_paise,
    ptPaise: row.pt_paise,
    tdsPaise: row.tds_paise,
    otherDeductionsPaise: row.deduction_paise - row.pf_paise - row.pt_paise - row.tds_paise,
    deductionPaise: row.deduction_paise,
    reimbursementPaise: row.reimbursement_paise,
    netPaise: row.net_paise,
  }));
  const money = (key: string): number => sum(data, (row) => Number(row[key] ?? 0));
  const totals: ReportRow | null =
    data.length === 0
      ? null
      : {
          employeeCode: 'Total',
          employeeName: people(data.length),
          departmentName: null,
          payableDays: null,
          lopDays: money('lopDays'),
          ...Object.fromEntries(columns.filter((column) => column.type === 'money').map((column) => [column.key, money(column.key)])),
        };
  const status = scope.months.find((month) => month.period === period)?.status;
  const notes = [
    data.length === 0
      ? `There is no payroll run for ${periodLabel(period)} that matches the selected stage.`
      : status && status !== 'released'
        ? `The ${periodLabel(period)} payroll run is ${STATUS_LABEL[status].toLowerCase()}, not released: these figures may still change.`
        : `The ${periodLabel(period)} payroll run is released; these figures are final.`,
    'Other earnings are every earning apart from Basic, HRA and Special allowance, including one-time earnings such as bonus and arrears. Net pay = gross - total deductions + reimbursements.',
  ];
  return {
    fileTag: period,
    report: { key: 'salary-register', title: 'Salary register', subtitle: periodLabel(period), generatedAt: scope.generatedAt, filters: baseFilters(periodLabel(period), scope), columns, rows: data, totals, notes },
  };
}

async function departmentCost(query: ReportQuery, scope: Scope): Promise<Built> {
  const range = rangeOf(query, scope);
  const rows = await reportRepo.departmentCost(repoRange(range, scope));
  const totalCost = sum(rows, (row) => row.gross_paise + row.reimbursement_paise);
  const columns: ReportColumn[] = [
    { key: 'departmentName', label: 'Department', type: 'text' },
    { key: 'employees', label: 'Employees', type: 'number' },
    { key: 'payslips', label: 'Payslips', type: 'number' },
    { key: 'grossPaise', label: 'Gross pay', type: 'money' },
    { key: 'reimbursementPaise', label: 'Reimbursements', type: 'money' },
    { key: 'costPaise', label: 'Cost', type: 'money' },
    { key: 'sharePercent', label: 'Share of cost', type: 'percent' },
    { key: 'deductionPaise', label: 'Deductions', type: 'money' },
    { key: 'netPaise', label: 'Net pay', type: 'money' },
  ];
  const data: ReportRow[] = rows.map((row) => {
    const cost = row.gross_paise + row.reimbursement_paise;
    return {
      departmentName: row.department_name,
      employees: row.employees,
      payslips: row.payslips,
      grossPaise: row.gross_paise,
      reimbursementPaise: row.reimbursement_paise,
      costPaise: cost,
      sharePercent: totalCost > 0 ? Math.round((cost * 1000) / totalCost) / 10 : 0,
      deductionPaise: row.deduction_paise,
      netPaise: row.net_paise,
    };
  });
  const totals: ReportRow | null =
    rows.length === 0
      ? null
      : {
          departmentName: 'Total',
          employees: sum(rows, (row) => row.employees),
          payslips: sum(rows, (row) => row.payslips),
          grossPaise: sum(rows, (row) => row.gross_paise),
          reimbursementPaise: sum(rows, (row) => row.reimbursement_paise),
          costPaise: totalCost,
          sharePercent: 100,
          deductionPaise: sum(rows, (row) => row.deduction_paise),
          netPaise: sum(rows, (row) => row.net_paise),
        };
  return {
    fileTag: range.tag,
    report: {
      key: 'department-cost',
      title: 'Department-wise cost',
      subtitle: range.label,
      generatedAt: scope.generatedAt,
      filters: baseFilters(range.label, scope),
      columns,
      rows: data,
      totals,
      notes: [includedNote(range, scope), COST_NOTE, 'A payslip is counted in the department the employee belonged to when that month was calculated.'],
    },
  };
}

async function statutorySummary(query: ReportQuery, scope: Scope): Promise<Built> {
  const range = rangeOf(query, scope);
  const notes = [
    includedNote(range, scope),
    'PF is the employee share deducted from pay; PF wages are the Basic salary earned by the employees who contribute. Employer contributions are not included.',
    'This is a summary for internal review. It is not a statutory return.',
  ];
  const filters = [...baseFilters(range.label, scope), { label: 'View', value: query.view === 'employee' ? 'By employee' : 'By month' }];

  if (query.view === 'employee') {
    const rows = await reportRepo.statutoryByEmployee(repoRange(range, scope));
    const columns: ReportColumn[] = [
      { key: 'employeeCode', label: 'Code', type: 'text' },
      { key: 'employeeName', label: 'Employee', type: 'text' },
      { key: 'departmentName', label: 'Department', type: 'text' },
      { key: 'uanLast4', label: 'UAN (last 4)', type: 'text' },
      { key: 'panLast4', label: 'PAN (last 4)', type: 'text' },
      { key: 'months', label: 'Months', type: 'number' },
      { key: 'pfWagesPaise', label: 'PF wages', type: 'money' },
      { key: 'pfPaise', label: 'PF (employee share)', type: 'money' },
      { key: 'ptPaise', label: 'Professional tax', type: 'money' },
      { key: 'tdsPaise', label: 'TDS', type: 'money' },
    ];
    const data: ReportRow[] = rows.map((row) => ({
      employeeCode: row.employee_code,
      employeeName: row.employee_name,
      departmentName: row.department_name,
      uanLast4: row.uan_last4,
      panLast4: row.pan_last4,
      months: row.months,
      pfWagesPaise: row.pf_wages_paise,
      pfPaise: row.pf_paise,
      ptPaise: row.pt_paise,
      tdsPaise: row.tds_paise,
    }));
    const totals: ReportRow | null =
      rows.length === 0
        ? null
        : {
            employeeCode: 'Total',
            employeeName: people(rows.length),
            departmentName: null,
            uanLast4: null,
            panLast4: null,
            months: null,
            pfWagesPaise: sum(rows, (row) => row.pf_wages_paise),
            pfPaise: sum(rows, (row) => row.pf_paise),
            ptPaise: sum(rows, (row) => row.pt_paise),
            tdsPaise: sum(rows, (row) => row.tds_paise),
          };
    return { fileTag: `${range.tag}-by-employee`, report: { key: 'statutory-summary', title: 'PF, professional tax and TDS summary', subtitle: range.label, generatedAt: scope.generatedAt, filters, columns, rows: data, totals, notes } };
  }

  const rows = await reportRepo.statutoryByMonth(repoRange(range, scope));
  const columns: ReportColumn[] = [
    { key: 'month', label: 'Month', type: 'text' },
    { key: 'stage', label: 'Stage', type: 'text' },
    { key: 'employees', label: 'Employees paid', type: 'number' },
    { key: 'pfMembers', label: 'PF members', type: 'number' },
    { key: 'pfWagesPaise', label: 'PF wages', type: 'money' },
    { key: 'pfPaise', label: 'PF (employee share)', type: 'money' },
    { key: 'ptPayers', label: 'PT payers', type: 'number' },
    { key: 'ptPaise', label: 'Professional tax', type: 'money' },
    { key: 'tdsPayers', label: 'TDS payers', type: 'number' },
    { key: 'tdsPaise', label: 'TDS', type: 'money' },
  ];
  const data: ReportRow[] = rows.map((row) => ({
    month: periodLabel(toPeriod(row.period)),
    stage: STATUS_LABEL[row.status],
    employees: row.employees,
    pfMembers: row.pf_members,
    pfWagesPaise: row.pf_wages_paise,
    pfPaise: row.pf_paise,
    ptPayers: row.pt_payers,
    ptPaise: row.pt_paise,
    tdsPayers: row.tds_payers,
    tdsPaise: row.tds_paise,
  }));
  const totals: ReportRow | null =
    rows.length === 0
      ? null
      : {
          month: 'Total',
          stage: rows.length === 1 ? '1 month' : `${rows.length} months`,
          employees: null,
          pfMembers: null,
          pfWagesPaise: sum(rows, (row) => row.pf_wages_paise),
          pfPaise: sum(rows, (row) => row.pf_paise),
          ptPayers: null,
          ptPaise: sum(rows, (row) => row.pt_paise),
          tdsPayers: null,
          tdsPaise: sum(rows, (row) => row.tds_paise),
        };
  return { fileTag: range.tag, report: { key: 'statutory-summary', title: 'PF, professional tax and TDS summary', subtitle: range.label, generatedAt: scope.generatedAt, filters, columns, rows: data, totals, notes } };
}

async function ytdEarnings(query: ReportQuery, scope: Scope): Promise<Built> {
  const range = rangeOf(query, scope);
  const filters = baseFilters(range.label, scope);
  if (query.employeeId !== undefined) {
    const employee = await employeeRepo.findById(query.employeeId);
    if (!employee) throw badRequest('This employee does not exist.', { employeeId: 'This employee does not exist.' });
    filters.push({ label: 'Employee', value: `${employee.employee_code} ${employee.full_name}` });
  }
  const rows = await reportRepo.ytd(repoRange(range, scope), query.employeeId ?? null);
  const columns: ReportColumn[] = [
    { key: 'employeeCode', label: 'Code', type: 'text' },
    { key: 'employeeName', label: 'Employee', type: 'text' },
    { key: 'departmentName', label: 'Department', type: 'text' },
    { key: 'months', label: 'Months paid', type: 'number' },
    { key: 'grossPaise', label: 'Gross earnings', type: 'money' },
    { key: 'pfPaise', label: 'PF', type: 'money' },
    { key: 'ptPaise', label: 'Prof. tax', type: 'money' },
    { key: 'tdsPaise', label: 'TDS', type: 'money' },
    { key: 'otherDeductionsPaise', label: 'Other deductions', type: 'money' },
    { key: 'deductionPaise', label: 'Total deductions', type: 'money' },
    { key: 'reimbursementPaise', label: 'Reimbursements', type: 'money' },
    { key: 'netPaise', label: 'Net pay', type: 'money' },
  ];
  const data: ReportRow[] = rows.map((row) => ({
    employeeCode: row.employee_code,
    employeeName: row.employee_name,
    departmentName: row.department_name,
    months: row.months,
    grossPaise: row.gross_paise,
    pfPaise: row.pf_paise,
    ptPaise: row.pt_paise,
    tdsPaise: row.tds_paise,
    otherDeductionsPaise: row.deduction_paise - row.pf_paise - row.pt_paise - row.tds_paise,
    deductionPaise: row.deduction_paise,
    reimbursementPaise: row.reimbursement_paise,
    netPaise: row.net_paise,
  }));
  const totals: ReportRow | null =
    rows.length === 0
      ? null
      : {
          employeeCode: 'Total',
          employeeName: people(rows.length),
          departmentName: null,
          months: null,
          grossPaise: sum(rows, (row) => row.gross_paise),
          pfPaise: sum(rows, (row) => row.pf_paise),
          ptPaise: sum(rows, (row) => row.pt_paise),
          tdsPaise: sum(rows, (row) => row.tds_paise),
          otherDeductionsPaise: sum(rows, (row) => row.deduction_paise - row.pf_paise - row.pt_paise - row.tds_paise),
          deductionPaise: sum(rows, (row) => row.deduction_paise),
          reimbursementPaise: sum(rows, (row) => row.reimbursement_paise),
          netPaise: sum(rows, (row) => row.net_paise),
        };
  return {
    fileTag: range.tag,
    report: {
      key: 'ytd-earnings',
      title: 'Year-to-date earnings',
      subtitle: range.label,
      generatedAt: scope.generatedAt,
      filters,
      columns,
      rows: data,
      totals,
      notes: [includedNote(range, scope), 'Name and department are shown as they were in the latest month included.'],
    },
  };
}

async function build(key: ReportKey, query: ReportQuery, now: Date): Promise<Built> {
  const scope = await scopeOf(query, now);
  switch (key) {
    case 'salary-register':
      return salaryRegister(query, scope);
    case 'department-cost':
      return departmentCost(query, scope);
    case 'statutory-summary':
      return statutorySummary(query, scope);
    case 'ytd-earnings':
      return ytdEarnings(query, scope);
  }
}

export async function getReport(key: ReportKey, query: ReportQuery, now: Date): Promise<ReportDto> {
  return (await build(key, query, now)).report;
}

/** The report as CSV text. Amounts are plain rupee numbers (12345.67), so a spreadsheet can add them up. */
export function reportCsv(report: ReportDto): string {
  const header = report.columns.map((column) => (column.type === 'money' ? `${column.label} (INR)` : column.type === 'percent' ? `${column.label} (%)` : column.label));
  const line = (row: ReportRow) =>
    report.columns.map((column) => {
      const value = row[column.key];
      if (value === null || value === undefined) return '';
      return column.type === 'money' && typeof value === 'number' ? plainRupees(value) : value;
    });
  const lines = [header, ...report.rows.map(line)];
  if (report.totals) lines.push(line(report.totals));
  return CSV_BOM + toCsv(lines);
}

export async function exportReport(key: ReportKey, query: ReportQuery, format: 'csv' | 'pdf', now: Date): Promise<{ filename: string; body: string | Buffer }> {
  const { report, fileTag } = await build(key, query, now);
  const base = `${key}-${fileTag}`;
  if (format === 'csv') return { filename: `${base}.csv`, body: reportCsv(report) };
  const company = await getCompanyRow();
  return { filename: `${base}.pdf`, body: await renderReportPdf(report, company.company_name, now, cfg().timeZone) };
}
