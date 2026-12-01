// Payroll calculation engine.
//
// Pure functions only: no database, no clock, no HTTP. Everything the engine needs is passed in and
// the same input always gives the same result, which is what makes it unit-testable.
//
// The rules, in the order they are applied:
//
//   1. Days       LOP days = unpaid leave + absent days. Paid leave does not reduce pay.
//                 Payable days = days in the month - days not employed (before joining or after
//                 exit) - LOP days. Half days are allowed.
//   2. Basic      Basic is a fixed monthly amount and is always reduced for unpaid days:
//                 Basic earned = Basic x payable days / days in the month (calendar-day basis).
//   3. Earnings   A fixed earning is reduced the same way when its component is marked "prorate",
//                 otherwise it is paid in full. A percentage earning is a percentage of the Basic
//                 actually earned, so it follows loss of pay by itself.
//   4. Gross      Gross = structure earnings + one-time earnings (bonus, arrears, other earning).
//   5. Deductions Fixed (prorated or not), a percentage of Basic earned, or a percentage of gross.
//                 A percentage may have an upper limit (PF: 12% of Basic, up to 1,800).
//                 One-time deductions (loan recovery, advance recovery, other) are added as entered.
//   6. Reimbursements are paid on top of net pay and are not part of gross.
//   7. Net = gross + reimbursements - deductions. A negative net is an error, never a payslip.
//   8. No payable days in the month means no structure pay and no structure deductions.
//
// Rounding: every structure amount is rounded once, straight from the exact fraction, to the
// rounding unit (whole rupee or paise), halves up. Totals are sums of the rounded lines, so a
// payslip always adds up exactly. Amounts typed in by hand (adjustments) are used as entered.

import type { AdjustmentType, CalcType, ComponentKind, LineKind, PercentOf, RoundingMode, Statutory } from '../../api.ts';
import { floorTo, formatINR, formatPercent, isPaise, scale } from '../../lib/money.ts';

export const BASIC_CODE = 'BASIC';
/** The largest amount one structure line or adjustment may carry: ₹1,00,00,000. */
export const MAX_LINE_PAISE = 1_000_000_000;
/** An earning can be at most 500% of Basic. */
export const MAX_EARNING_PERCENT_BP = 50_000;
/** A deduction can be at most 100% of its base. */
export const MAX_DEDUCTION_PERCENT_BP = 10_000;

const UNIT: Record<RoundingMode, number> = { rupee: 100, paise: 1 };

/** What each kind of one-time adjustment does to a payslip, and the order it is listed in. */
export const ADJUSTMENT_TYPES: Record<AdjustmentType, { label: string; kind: LineKind; order: number }> = {
  bonus: { label: 'Bonus', kind: 'earning', order: 1 },
  arrears: { label: 'Arrears', kind: 'earning', order: 2 },
  other_earning: { label: 'Other earning', kind: 'earning', order: 3 },
  reimbursement: { label: 'Reimbursement', kind: 'reimbursement', order: 4 },
  loan_recovery: { label: 'Loan recovery', kind: 'deduction', order: 5 },
  advance_recovery: { label: 'Advance recovery', kind: 'deduction', order: 6 },
  other_deduction: { label: 'Other deduction', kind: 'deduction', order: 7 },
};

/** One component of an employee's salary structure, with its rule. */
export type StructureLine = {
  componentId: number;
  code: string;
  name: string;
  kind: ComponentKind;
  calcType: CalcType;
  /** Fixed rule: the monthly amount. */
  amountPaise: number | null;
  /** Percentage rule, in basis points: 4000 = 40%. */
  percentBp: number | null;
  percentOf: PercentOf | null;
  /** Percentage rule: the most this line may come to in a month. */
  capPaise: number | null;
  /** Fixed rule: reduce the amount for unpaid days. */
  prorate: boolean;
  statutory: Statutory | null;
  displayOrder: number;
};

export type Adjustment = { type: AdjustmentType; amountPaise: number; note: string };

export type Attendance = {
  daysInMonth: number;
  /** Days of the month before the joining date or after the exit date. */
  notEmployedDays: number;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  absentDays: number;
};

export type PayslipInput = {
  attendance: Attendance;
  lines: readonly StructureLine[];
  adjustments: readonly Adjustment[];
  rounding: RoundingMode;
};

export type ResultLine = {
  kind: LineKind;
  source: 'structure' | 'adjustment';
  componentId: number | null;
  code: string;
  label: string;
  /** The rule in words for a structure line, or the note of an adjustment. */
  rule: string | null;
  statutory: Statutory | null;
  /** The amount for a full month with no unpaid days (structure lines only). */
  fullPaise: number | null;
  amountPaise: number;
  displayOrder: number;
};

export type PayslipResult = Attendance & {
  lopDays: number;
  payableDays: number;
  lines: ResultLine[];
  grossPaise: number;
  reimbursementPaise: number;
  deductionPaise: number;
  netPaise: number;
  /** Structure earnings for a full month, before unpaid days. */
  fullGrossPaise: number;
  /** How much unpaid leave and absence reduced the earnings (days before joining or after exit are not loss of pay). */
  lopAmountPaise: number;
};

export type MonthlyFigures = { grossPaise: number; deductionPaise: number; netPaise: number };

export type PayrollErrorCode = 'invalid_structure' | 'invalid_days' | 'days_exceed_month' | 'invalid_amount' | 'negative_net';

/** A problem with the input that the person running payroll can fix. The message is safe to show. */
export class PayrollError extends Error {
  code: PayrollErrorCode;
  details: Record<string, unknown>;
  constructor(code: PayrollErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'PayrollError';
    this.code = code;
    this.details = details;
  }
}

// ---- days ----------------------------------------------------------------------------------

export type DayCount = {
  lopDays: number;
  payableDays: number;
  /** Payable days counted in half days, so the arithmetic stays in whole numbers. */
  payableHalves: number;
  monthHalves: number;
};

const isHalfStep = (value: number) => Number.isFinite(value) && value >= 0 && Number.isInteger(value * 2);

export function countDays(attendance: Attendance): DayCount {
  const { daysInMonth, notEmployedDays, paidLeaveDays, unpaidLeaveDays, absentDays } = attendance;
  if (!Number.isInteger(daysInMonth) || daysInMonth < 28 || daysInMonth > 31) {
    throw new PayrollError('invalid_days', 'Days in the month must be between 28 and 31.');
  }
  if (!Number.isInteger(notEmployedDays) || notEmployedDays < 0 || notEmployedDays > daysInMonth) {
    throw new PayrollError('invalid_days', 'Days not employed must be a whole number between 0 and the days in the month.');
  }
  const counts = [
    ['Paid leave', paidLeaveDays],
    ['Unpaid leave', unpaidLeaveDays],
    ['Absent days', absentDays],
  ] as const;
  for (const [label, value] of counts) {
    if (!isHalfStep(value)) throw new PayrollError('invalid_days', `${label} must be zero or more, in whole or half days.`);
  }
  const employedDays = daysInMonth - notEmployedDays;
  const taken = paidLeaveDays + unpaidLeaveDays + absentDays;
  if (taken > employedDays) {
    throw new PayrollError('days_exceed_month', `Leave and absent days add up to ${taken}, but only ${employedDays} days are available in this month.`, { taken, employedDays });
  }
  const lopDays = unpaidLeaveDays + absentDays;
  const payableDays = employedDays - lopDays;
  return { lopDays, payableDays, payableHalves: Math.round(payableDays * 2), monthHalves: daysInMonth * 2 };
}

// ---- structure -----------------------------------------------------------------------------

/** The rule of a structure line in words, as printed on payslips. */
export function describeRule(line: Pick<StructureLine, 'calcType' | 'percentBp' | 'percentOf' | 'capPaise' | 'prorate'>): string {
  if (line.calcType === 'fixed') return line.prorate ? 'Fixed amount, reduced for unpaid days' : 'Fixed amount';
  const base = line.percentOf === 'gross' ? 'gross earnings' : 'Basic';
  const limit = line.capPaise != null ? `, up to ${formatINR(line.capPaise)}` : '';
  return `${formatPercent(line.percentBp ?? 0)} of ${base}${limit}`;
}

const isLineAmount = (value: unknown): value is number => isPaise(value) && value <= MAX_LINE_PAISE;

export type StructureProblem = {
  /** Position of the line in the list that was checked, or null when the problem is about the whole structure. */
  line: number | null;
  message: string;
};

/** Checks a salary structure. Returns every problem found; an empty list means it can be used. */
export function validateStructure(lines: readonly StructureLine[], rounding: RoundingMode = 'rupee'): StructureProblem[] {
  if (lines.length === 0) return [{ line: null, message: 'Add the Basic component to start a salary structure.' }];
  const problems: StructureProblem[] = [];
  const seen = new Set<number>();

  lines.forEach((line, index) => {
    if (seen.has(line.componentId)) problems.push({ line: index, message: `${line.name} is listed twice. Each component can be used once.` });
    seen.add(line.componentId);

    if (line.calcType === 'fixed') {
      if (!isLineAmount(line.amountPaise)) {
        problems.push({ line: index, message: `${line.name}: enter an amount from ${formatINR(0)} to ${formatINR(MAX_LINE_PAISE)}.` });
      }
      if (line.percentBp != null || line.percentOf != null || line.capPaise != null) {
        problems.push({ line: index, message: `${line.name}: a fixed amount cannot also have a percentage or an upper limit.` });
      }
      return;
    }

    const maxPercent = line.kind === 'earning' ? MAX_EARNING_PERCENT_BP : MAX_DEDUCTION_PERCENT_BP;
    const percent = line.percentBp;
    if (percent == null || !Number.isInteger(percent) || percent <= 0 || percent > maxPercent) {
      problems.push({ line: index, message: `${line.name}: enter a percentage above 0% and up to ${formatPercent(maxPercent)}.` });
    }
    if (line.percentOf !== 'basic' && line.percentOf !== 'gross') {
      problems.push({ line: index, message: `${line.name}: choose what the percentage is taken of.` });
    } else if (line.kind === 'earning' && line.percentOf === 'gross') {
      problems.push({ line: index, message: `${line.name}: an earning can only be a percentage of Basic.` });
    }
    if (line.amountPaise != null) problems.push({ line: index, message: `${line.name}: a percentage cannot also have a fixed amount.` });
    if (line.capPaise != null && !isLineAmount(line.capPaise)) {
      problems.push({ line: index, message: `${line.name}: the upper limit must be from ${formatINR(0)} to ${formatINR(MAX_LINE_PAISE)}.` });
    }
  });

  const basics = lines.filter((line) => line.code === BASIC_CODE);
  const basic = basics[0];
  if (basics.length !== 1 || !basic) {
    problems.push({ line: null, message: 'Every salary structure needs the Basic component.' });
  } else if (basic.kind !== 'earning' || basic.calcType !== 'fixed' || !isLineAmount(basic.amountPaise) || basic.amountPaise <= 0) {
    problems.push({ line: lines.indexOf(basic), message: 'Basic must be a fixed amount greater than zero.' });
  }

  if (problems.length === 0) {
    const monthly = computeMonthly(lines, UNIT[rounding]);
    if (monthly.deductionPaise > monthly.grossPaise) {
      problems.push({
        line: null,
        message: `Deductions (${formatINR(monthly.deductionPaise)}) are more than the gross pay (${formatINR(monthly.grossPaise)}).`,
      });
    }
  }
  return problems;
}

type Computed = {
  /** Amount per component id. */
  amounts: Map<number, number>;
  earningsPaise: number;
  deductionsPaise: number;
};

function fixedAmount(line: StructureLine, halves: number, monthHalves: number, unit: number): number {
  const amount = line.amountPaise ?? 0;
  // Basic is always reduced for unpaid days: the percentage components depend on it.
  const prorate = line.code === BASIC_CODE || line.prorate;
  return prorate ? scale(amount, halves, monthHalves, unit) : scale(amount, 1, 1, unit);
}

function percentAmount(line: StructureLine, basePaise: number, unit: number): number {
  const amount = scale(basePaise, line.percentBp ?? 0, 10_000, unit);
  return line.capPaise != null ? Math.min(amount, floorTo(line.capPaise, unit)) : amount;
}

/**
 * Applies the structure rules for a number of payable half days.
 * `oneTimeEarningsPaise` joins the base of deductions that are a percentage of gross.
 * The lines must already have passed validateStructure().
 */
function computeStructure(lines: readonly StructureLine[], halves: number, monthHalves: number, unit: number, oneTimeEarningsPaise: number): Computed {
  const amounts = new Map<number, number>();
  if (halves === 0) {
    // Rule 8: nothing was earned this month, so nothing from the structure is paid or deducted.
    for (const line of lines) amounts.set(line.componentId, 0);
    return { amounts, earningsPaise: 0, deductionsPaise: 0 };
  }

  const basicLine = lines.find((line) => line.code === BASIC_CODE);
  if (!basicLine) throw new PayrollError('invalid_structure', 'Every salary structure needs the Basic component.');
  const basicPaise = fixedAmount(basicLine, halves, monthHalves, unit);

  let earningsPaise = 0;
  for (const line of lines) {
    if (line.kind !== 'earning') continue;
    const amount = line === basicLine ? basicPaise : line.calcType === 'fixed' ? fixedAmount(line, halves, monthHalves, unit) : percentAmount(line, basicPaise, unit);
    amounts.set(line.componentId, amount);
    earningsPaise += amount;
  }

  const grossPaise = earningsPaise + oneTimeEarningsPaise;
  let deductionsPaise = 0;
  for (const line of lines) {
    if (line.kind !== 'deduction') continue;
    const amount = line.calcType === 'fixed' ? fixedAmount(line, halves, monthHalves, unit) : percentAmount(line, line.percentOf === 'gross' ? grossPaise : basicPaise, unit);
    amounts.set(line.componentId, amount);
    deductionsPaise += amount;
  }
  return { amounts, earningsPaise, deductionsPaise };
}

function computeMonthly(lines: readonly StructureLine[], unit: number): MonthlyFigures & { amounts: Map<number, number> } {
  const full = computeStructure(lines, 2, 2, unit, 0);
  return { amounts: full.amounts, grossPaise: full.earningsPaise, deductionPaise: full.deductionsPaise, netPaise: full.earningsPaise - full.deductionsPaise };
}

function assertValid(lines: readonly StructureLine[], rounding: RoundingMode): void {
  const problems = validateStructure(lines, rounding);
  const first = problems[0];
  if (first) throw new PayrollError('invalid_structure', first.message, { problems });
}

const byDisplayOrder = (a: StructureLine, b: StructureLine) => a.displayOrder - b.displayOrder || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0);

/** Gross, deductions and net of a structure for a full month with no unpaid days and no adjustments. */
export function monthlyFigures(lines: readonly StructureLine[], rounding: RoundingMode = 'rupee'): MonthlyFigures {
  assertValid(lines, rounding);
  const { grossPaise, deductionPaise, netPaise } = computeMonthly(lines, UNIT[rounding]);
  return { grossPaise, deductionPaise, netPaise };
}

/** The full-month amount of every line of a structure, keyed by component id. */
export function monthlyAmounts(lines: readonly StructureLine[], rounding: RoundingMode = 'rupee'): Map<number, number> {
  assertValid(lines, rounding);
  return computeMonthly(lines, UNIT[rounding]).amounts;
}

// ---- payslip -------------------------------------------------------------------------------

/** Calculates one employee's pay for one month. Throws a PayrollError when the input cannot be paid. */
export function calculatePayslip(input: PayslipInput): PayslipResult {
  assertValid(input.lines, input.rounding);
  const days = countDays(input.attendance);
  for (const adjustment of input.adjustments) {
    if (!(adjustment.type in ADJUSTMENT_TYPES)) throw new PayrollError('invalid_amount', `"${String(adjustment.type)}" is not a kind of adjustment.`);
    if (!isLineAmount(adjustment.amountPaise) || adjustment.amountPaise === 0) {
      throw new PayrollError('invalid_amount', `${ADJUSTMENT_TYPES[adjustment.type].label}: the amount must be above ${formatINR(0)} and up to ${formatINR(MAX_LINE_PAISE)}.`);
    }
  }

  const unit = UNIT[input.rounding];
  const structure = [...input.lines].sort(byDisplayOrder);
  const adjustments = [...input.adjustments].sort((a, b) => ADJUSTMENT_TYPES[a.type].order - ADJUSTMENT_TYPES[b.type].order);
  const oneTimeEarningsPaise = adjustments.filter((a) => ADJUSTMENT_TYPES[a.type].kind === 'earning').reduce((sum, a) => sum + a.amountPaise, 0);

  const actual = computeStructure(structure, days.payableHalves, days.monthHalves, unit, oneTimeEarningsPaise);
  // "Full" answers: what would each line come to this month with no unpaid days? One-time earnings
  // stay in, so a deduction that is a percentage of gross is compared like with like.
  const full = computeStructure(structure, days.monthHalves, days.monthHalves, unit, oneTimeEarningsPaise);
  // What the days actually employed would have paid with no unpaid leave and no absence.
  const employedHalves = (input.attendance.daysInMonth - input.attendance.notEmployedDays) * 2;
  const withoutLop = days.lopDays === 0 ? actual : computeStructure(structure, employedHalves, days.monthHalves, unit, oneTimeEarningsPaise);

  const lines: ResultLine[] = [];
  const add = (line: Omit<ResultLine, 'displayOrder'>) => lines.push({ ...line, displayOrder: lines.length + 1 });
  const addStructure = (kind: ComponentKind) => {
    for (const line of structure) {
      if (line.kind !== kind) continue;
      add({
        kind,
        source: 'structure',
        componentId: line.componentId,
        code: line.code,
        label: line.name,
        rule: describeRule(line),
        statutory: line.statutory,
        fullPaise: full.amounts.get(line.componentId) ?? 0,
        amountPaise: actual.amounts.get(line.componentId) ?? 0,
      });
    }
  };
  const addAdjustments = (kind: LineKind) => {
    for (const adjustment of adjustments) {
      const type = ADJUSTMENT_TYPES[adjustment.type];
      if (type.kind !== kind) continue;
      add({
        kind,
        source: 'adjustment',
        componentId: null,
        code: adjustment.type.toUpperCase(),
        label: type.label,
        rule: adjustment.note.trim() || null,
        statutory: null,
        fullPaise: null,
        amountPaise: adjustment.amountPaise,
      });
    }
  };

  addStructure('earning');
  addAdjustments('earning');
  addStructure('deduction');
  addAdjustments('deduction');
  addAdjustments('reimbursement');

  const total = (kind: LineKind) => lines.filter((line) => line.kind === kind).reduce((sum, line) => sum + line.amountPaise, 0);
  const grossPaise = total('earning');
  const deductionPaise = total('deduction');
  const reimbursementPaise = total('reimbursement');
  const netPaise = grossPaise + reimbursementPaise - deductionPaise;

  if (netPaise < 0) {
    throw new PayrollError(
      'negative_net',
      `Deductions (${formatINR(deductionPaise)}) are ${formatINR(-netPaise)} more than the pay for this month (${formatINR(grossPaise + reimbursementPaise)}). Reduce the recoveries or correct the attendance.`,
      { grossPaise, reimbursementPaise, deductionPaise, shortfallPaise: -netPaise },
    );
  }

  return {
    ...input.attendance,
    lopDays: days.lopDays,
    payableDays: days.payableDays,
    lines,
    grossPaise,
    reimbursementPaise,
    deductionPaise,
    netPaise,
    fullGrossPaise: full.earningsPaise,
    lopAmountPaise: withoutLop.earningsPaise - actual.earningsPaise,
  };
}
