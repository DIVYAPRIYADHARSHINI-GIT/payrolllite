// Turns everything a payroll run needs (employees, salary structures, attendance, adjustments)
// into the full set of payslips for the month.
//
// Like the calculator, this file has no database code: the inputs are plain data and the same
// inputs always produce the same payslips and the same fingerprint. The run service loads the
// inputs, calls computeRun() and saves the result inside one transaction.
import { createHash } from 'node:crypto';
import type { RoundingMode, RunWarning } from '../../api.ts';
import type { EmployeeRow } from '../../db/repositories/employee.repo.ts';
import type { PayslipInsert } from '../../db/repositories/payslip.repo.ts';
import type { AdjustmentRow, AttendanceRow } from '../../db/repositories/run.repo.ts';
import type { StructureLineRow } from '../../db/repositories/structure.repo.ts';
import { daysInMonth, employedDaysInMonth } from '../../lib/dates.ts';
import { calculatePayslip, PayrollError, type StructureLine } from './calculator.ts';

export function toStructureLine(row: StructureLineRow): StructureLine {
  return {
    componentId: row.component_id,
    code: row.code,
    name: row.name,
    kind: row.kind,
    calcType: row.calc_type,
    amountPaise: row.amount_paise,
    percentBp: row.percent_bp,
    percentOf: row.percent_of,
    capPaise: row.cap_paise,
    prorate: row.prorate,
    statutory: row.statutory,
    displayOrder: row.display_order,
  };
}

export type RunInputs = {
  /** The payroll month, 'YYYY-MM'. */
  period: string;
  rounding: RoundingMode;
  /** Everyone employed on at least one day of the month, whatever their status. */
  employees: EmployeeRow[];
  /** The salary structure in force for the month, by employee id. */
  structures: Map<number, { id: number; lines: StructureLine[] }>;
  /** Attendance by employee id. No entry means full attendance. */
  attendance: Map<number, Pick<AttendanceRow, 'paid_leave_days' | 'unpaid_leave_days' | 'absent_days'>>;
  adjustments: Pick<AdjustmentRow, 'employee_id' | 'employee_code' | 'employee_name' | 'type' | 'amount_paise' | 'note'>[];
};

export type RunTotals = {
  employeeCount: number;
  grossPaise: number;
  reimbursementPaise: number;
  deductionPaise: number;
  netPaise: number;
};

export type RunComputation = {
  payslips: PayslipInsert[];
  /** Employees who are not paid in this run, with the reason. The run can still go ahead. */
  warnings: RunWarning[];
  /** Problems that stop the run. When there is at least one, nothing may be saved. */
  errors: RunWarning[];
  totals: RunTotals;
  /** A hash of the payslips and warnings. Two computations with the same result have the same fingerprint. */
  fingerprint: string;
};

const byCode = (a: { employee_code: string }, b: { employee_code: string }) => (a.employee_code < b.employee_code ? -1 : a.employee_code > b.employee_code ? 1 : 0);

export function computeRun(inputs: RunInputs): RunComputation {
  const length = daysInMonth(inputs.period);
  const payslips: PayslipInsert[] = [];
  const warnings: RunWarning[] = [];
  const errors: RunWarning[] = [];

  const adjustmentsByEmployee = new Map<number, RunInputs['adjustments']>();
  for (const adjustment of inputs.adjustments) {
    const list = adjustmentsByEmployee.get(adjustment.employee_id) ?? [];
    list.push(adjustment);
    adjustmentsByEmployee.set(adjustment.employee_id, list);
  }

  const seen = new Set<number>();
  for (const employee of [...inputs.employees].sort(byCode)) {
    seen.add(employee.id);
    const who = { employeeId: employee.id, employeeCode: employee.employee_code, employeeName: employee.full_name };
    const employedDays = employedDaysInMonth(inputs.period, employee.joining_date, employee.exit_date);
    const structure = inputs.structures.get(employee.id);
    const adjustments = adjustmentsByEmployee.get(employee.id) ?? [];

    let skip: string | null = null;
    if (employedDays === 0) skip = 'Not employed in this month.';
    else if (employee.status === 'inactive') skip = 'Marked inactive, so not paid in this run.';
    else if (!structure) skip = 'No salary structure for this month. Add one, then calculate again.';

    if (skip !== null || !structure) {
      if (adjustments.length > 0) {
        // An adjustment must never be dropped silently.
        const count = adjustments.length === 1 ? '1 adjustment' : `${adjustments.length} adjustments`;
        errors.push({ ...who, message: `Has ${count} in this run but cannot be paid: ${skip ?? ''} Remove the adjustment or fix the employee record.` });
      } else if (employedDays > 0) {
        warnings.push({ ...who, message: skip ?? '' });
      }
      continue;
    }

    const attendance = inputs.attendance.get(employee.id);
    try {
      const result = calculatePayslip({
        attendance: {
          daysInMonth: length,
          notEmployedDays: length - employedDays,
          paidLeaveDays: attendance?.paid_leave_days ?? 0,
          unpaidLeaveDays: attendance?.unpaid_leave_days ?? 0,
          absentDays: attendance?.absent_days ?? 0,
        },
        lines: structure.lines,
        adjustments: adjustments.map((a) => ({ type: a.type, amountPaise: a.amount_paise, note: a.note })),
        rounding: inputs.rounding,
      });
      payslips.push({
        employee_id: employee.id,
        structure_id: structure.id,
        employee_code: employee.employee_code,
        employee_name: employee.full_name,
        department_id: employee.department_id,
        department_name: employee.department_name,
        designation: employee.designation,
        joining_date: employee.joining_date,
        bank_name: employee.bank_name,
        bank_account_last4: employee.bank_account_last4,
        pan_last4: employee.pan_last4,
        uan_last4: employee.uan_last4,
        days_in_month: result.daysInMonth,
        paid_leave_days: result.paidLeaveDays,
        unpaid_leave_days: result.unpaidLeaveDays,
        absent_days: result.absentDays,
        not_employed_days: result.notEmployedDays,
        lop_days: result.lopDays,
        payable_days: result.payableDays,
        gross_paise: result.grossPaise,
        reimbursement_paise: result.reimbursementPaise,
        deduction_paise: result.deductionPaise,
        net_paise: result.netPaise,
        lop_amount_paise: result.lopAmountPaise,
        lines: result.lines.map((line) => ({
          kind: line.kind,
          source: line.source,
          component_id: line.componentId,
          code: line.code,
          label: line.label,
          rule: line.rule,
          statutory: line.statutory,
          full_paise: line.fullPaise,
          amount_paise: line.amountPaise,
          display_order: line.displayOrder,
        })),
      });
    } catch (err) {
      if (!(err instanceof PayrollError)) throw err;
      errors.push({ ...who, message: err.message });
    }
  }

  // Adjustments for people who were not employed on any day of the month.
  const reported = new Set<number>();
  for (const adjustment of inputs.adjustments) {
    if (seen.has(adjustment.employee_id) || reported.has(adjustment.employee_id)) continue;
    reported.add(adjustment.employee_id);
    errors.push({
      employeeId: adjustment.employee_id,
      employeeCode: adjustment.employee_code,
      employeeName: adjustment.employee_name,
      message: 'Has an adjustment in this run but was not employed in this month. Remove the adjustment.',
    });
  }

  const totals: RunTotals = {
    employeeCount: payslips.length,
    grossPaise: payslips.reduce((sum, p) => sum + p.gross_paise, 0),
    reimbursementPaise: payslips.reduce((sum, p) => sum + p.reimbursement_paise, 0),
    deductionPaise: payslips.reduce((sum, p) => sum + p.deduction_paise, 0),
    netPaise: payslips.reduce((sum, p) => sum + p.net_paise, 0),
  };

  const fingerprint = createHash('sha256').update(JSON.stringify({ period: inputs.period, rounding: inputs.rounding, payslips, warnings })).digest('hex');
  return { payslips, warnings, errors, totals, fingerprint };
}
