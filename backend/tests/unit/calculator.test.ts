// Unit tests for the payroll engine. Pure functions: no database, no clock.
// Every expected figure below was worked out by hand and is explained beside the check.
import { describe, expect, it } from 'vitest';
import {
  calculatePayslip,
  countDays,
  describeRule,
  monthlyAmounts,
  monthlyFigures,
  PayrollError,
  validateStructure,
  type Adjustment,
  type Attendance,
  type PayslipInput,
  type StructureLine,
} from '../../src/services/payroll/calculator.ts';

const R = (rupees: number) => Math.round(rupees * 100); // rupees -> paise, for readable test data

function fixed(componentId: number, code: string, name: string, kind: 'earning' | 'deduction', rupees: number, prorate: boolean, extra: Partial<StructureLine> = {}): StructureLine {
  return { componentId, code, name, kind, calcType: 'fixed', amountPaise: R(rupees), percentBp: null, percentOf: null, capPaise: null, prorate, statutory: null, displayOrder: componentId * 10, ...extra };
}

function percent(componentId: number, code: string, name: string, kind: 'earning' | 'deduction', bp: number, of: 'basic' | 'gross', capRupees: number | null = null, extra: Partial<StructureLine> = {}): StructureLine {
  return { componentId, code, name, kind, calcType: 'percent', amountPaise: null, percentBp: bp, percentOf: of, capPaise: capRupees === null ? null : R(capRupees), prorate: false, statutory: null, displayOrder: componentId * 10, ...extra };
}

/** Basic 50,000; HRA 40% of Basic; Special 15,000; Conveyance 1,600; PF 12% of Basic up to 1,800; PT 200; TDS 4,500. */
const STANDARD: StructureLine[] = [
  fixed(1, 'BASIC', 'Basic', 'earning', 50_000, true),
  percent(2, 'HRA', 'House rent allowance', 'earning', 4000, 'basic'),
  fixed(3, 'SPECIAL', 'Special allowance', 'earning', 15_000, true),
  fixed(4, 'CONV', 'Conveyance allowance', 'earning', 1_600, true),
  percent(5, 'PF', 'Provident fund', 'deduction', 1200, 'basic', 1_800, { statutory: 'pf' }),
  fixed(6, 'PT', 'Professional tax', 'deduction', 200, false, { statutory: 'pt' }),
  fixed(7, 'TDS', 'Income tax (TDS)', 'deduction', 4_500, false, { statutory: 'tds' }),
];

const days = (daysInMonth: number, extra: Partial<Attendance> = {}): Attendance => ({ daysInMonth, notEmployedDays: 0, paidLeaveDays: 0, unpaidLeaveDays: 0, absentDays: 0, ...extra });

function pay(attendance: Attendance, lines: StructureLine[] = STANDARD, adjustments: Adjustment[] = [], rounding: PayslipInput['rounding'] = 'rupee') {
  return calculatePayslip({ attendance, lines, adjustments, rounding });
}

const amountOf = (result: ReturnType<typeof pay>, code: string) => {
  const line = result.lines.find((l) => l.code === code);
  if (!line) throw new Error(`No line ${code}`);
  return line.amountPaise;
};

function errorOf(fn: () => unknown): PayrollError {
  try {
    fn();
  } catch (err) {
    if (err instanceof PayrollError) return err;
    throw err;
  }
  throw new Error('Expected a PayrollError, but nothing was thrown');
}

describe('full month', () => {
  it('pays every component in full when there is no leave or absence', () => {
    const r = pay(days(30));
    expect(amountOf(r, 'BASIC')).toBe(R(50_000));
    expect(amountOf(r, 'HRA')).toBe(R(20_000)); // 40% of 50,000
    expect(amountOf(r, 'SPECIAL')).toBe(R(15_000));
    expect(amountOf(r, 'CONV')).toBe(R(1_600));
    expect(r.grossPaise).toBe(R(86_600));
    expect(amountOf(r, 'PF')).toBe(R(1_800)); // 12% of 50,000 = 6,000, limited to 1,800
    expect(amountOf(r, 'PT')).toBe(R(200));
    expect(amountOf(r, 'TDS')).toBe(R(4_500));
    expect(r.deductionPaise).toBe(R(6_500));
    expect(r.netPaise).toBe(R(80_100));
    expect(r.lopDays).toBe(0);
    expect(r.payableDays).toBe(30);
    expect(r.lopAmountPaise).toBe(0);
    expect(r.fullGrossPaise).toBe(R(86_600));
  });

  it('gives the same pay for a full month whatever the length of the month', () => {
    for (const length of [28, 29, 30, 31]) {
      expect(pay(days(length)).netPaise, `${length}-day month`).toBe(R(80_100));
    }
  });

  it('matches the monthly figures shown on the salary structure', () => {
    expect(monthlyFigures(STANDARD)).toEqual({ grossPaise: R(86_600), deductionPaise: R(6_500), netPaise: R(80_100) });
    const amounts = monthlyAmounts(STANDARD);
    expect(amounts.get(2)).toBe(R(20_000));
    expect(amounts.get(5)).toBe(R(1_800));
  });

  it('lists earnings first, then deductions, in display order', () => {
    const r = pay(days(30));
    expect(r.lines.map((l) => l.code)).toEqual(['BASIC', 'HRA', 'SPECIAL', 'CONV', 'PF', 'PT', 'TDS']);
    expect(r.lines.map((l) => l.displayOrder)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});

describe('loss of pay', () => {
  it('reduces pay for absent days on a calendar-day basis', () => {
    // 2 absent days in a 30-day month: 28 of 30 days are paid.
    const r = pay(days(30, { absentDays: 2 }));
    expect(r.lopDays).toBe(2);
    expect(r.payableDays).toBe(28);
    expect(amountOf(r, 'BASIC')).toBe(R(46_667)); // 50,000 x 28/30 = 46,666.67
    expect(amountOf(r, 'HRA')).toBe(R(18_667)); // 40% of 46,667 = 18,666.80
    expect(amountOf(r, 'SPECIAL')).toBe(R(14_000)); // 15,000 x 28/30
    expect(amountOf(r, 'CONV')).toBe(R(1_493)); // 1,600 x 28/30 = 1,493.33
    expect(r.grossPaise).toBe(R(80_827));
    expect(amountOf(r, 'PF')).toBe(R(1_800)); // 12% of 46,667 = 5,600.04, limited to 1,800
    expect(r.deductionPaise).toBe(R(6_500));
    expect(r.netPaise).toBe(R(74_327));
    expect(r.lopAmountPaise).toBe(R(5_773)); // 86,600 - 80,827
  });

  it('treats unpaid leave exactly like absence', () => {
    const absent = pay(days(30, { absentDays: 2 }));
    const unpaid = pay(days(30, { unpaidLeaveDays: 2 }));
    const mixed = pay(days(30, { absentDays: 1, unpaidLeaveDays: 1 }));
    expect(unpaid.netPaise).toBe(absent.netPaise);
    expect(mixed.netPaise).toBe(absent.netPaise);
    expect(mixed.lopDays).toBe(2);
  });

  it('does not reduce pay for paid leave', () => {
    const r = pay(days(30, { paidLeaveDays: 5 }));
    expect(r.lopDays).toBe(0);
    expect(r.payableDays).toBe(30);
    expect(r.netPaise).toBe(R(80_100));
  });

  it('accepts half days', () => {
    // Half a day absent in a 30-day month: 29.5 of 30 days are paid.
    const r = pay(days(30, { absentDays: 0.5 }));
    expect(r.payableDays).toBe(29.5);
    expect(amountOf(r, 'BASIC')).toBe(R(49_167)); // 50,000 x 59/60 = 49,166.67
  });

  it('uses the real length of the month, so one absent day costs more in February', () => {
    expect(amountOf(pay(days(28, { absentDays: 1 })), 'BASIC')).toBe(R(48_214)); // 50,000 x 27/28 = 48,214.29
    expect(amountOf(pay(days(31, { absentDays: 1 })), 'BASIC')).toBe(R(48_387)); // 50,000 x 30/31 = 48,387.10
  });

  it('does not pay for days before the joining date', () => {
    // Joined on the 17th of a 30-day month: 16 days not employed, 14 days paid.
    const r = pay(days(30, { notEmployedDays: 16 }));
    expect(r.payableDays).toBe(14);
    expect(r.lopDays).toBe(0); // not being employed yet is not loss of pay
    expect(r.lopAmountPaise).toBe(0);
    expect(amountOf(r, 'BASIC')).toBe(R(23_333)); // 50,000 x 14/30 = 23,333.33
    expect(amountOf(r, 'HRA')).toBe(R(9_333)); // 40% of 23,333 = 9,333.20
  });

  it('reports the cost of absence separately from days not employed', () => {
    // Joined on the 17th (14 days employed) and then 2 days absent: 12 days are paid.
    const r = pay(days(30, { notEmployedDays: 16, absentDays: 2 }));
    expect(r.payableDays).toBe(12);
    expect(r.grossPaise).toBe(R(34_640)); // 20,000 + 8,000 + 6,000 + 640
    // The 14 employed days would have paid 23,333 + 9,333 + 7,000 + 747 = 40,413.
    expect(r.lopAmountPaise).toBe(R(5_773));
    expect(r.fullGrossPaise).toBe(R(86_600));
  });

  it('keeps a fixed amount whole when its component is not reduced for unpaid days', () => {
    const lines = [fixed(1, 'BASIC', 'Basic', 'earning', 30_000, true), fixed(2, 'MEAL', 'Meal allowance', 'earning', 2_200, false)];
    const r = pay(days(30, { absentDays: 10 }), lines);
    expect(amountOf(r, 'BASIC')).toBe(R(20_000));
    expect(amountOf(r, 'MEAL')).toBe(R(2_200));
  });

  it('always reduces Basic, even if the component is marked "not reduced"', () => {
    const lines = [fixed(1, 'BASIC', 'Basic', 'earning', 30_000, false)];
    expect(amountOf(pay(days(30, { absentDays: 15 }), lines), 'BASIC')).toBe(R(15_000));
  });

  it('pays nothing from the structure, and deducts nothing, when no day is payable', () => {
    const r = pay(days(30, { absentDays: 30 }));
    expect(r.payableDays).toBe(0);
    expect(r.grossPaise).toBe(0);
    expect(r.deductionPaise).toBe(0); // PT and TDS are not taken from a month with no pay
    expect(r.netPaise).toBe(0);
    expect(r.lopAmountPaise).toBe(R(86_600));
    expect(r.lines.every((l) => l.amountPaise === 0)).toBe(true);
  });

  it('never pays more when more days are lost', () => {
    let previous = Number.POSITIVE_INFINITY;
    for (let halves = 0; halves <= 62; halves++) {
      const r = pay(days(31, { absentDays: halves / 2 }), STANDARD.filter((l) => l.kind === 'earning'));
      expect(r.grossPaise, `${halves / 2} absent days`).toBeLessThanOrEqual(previous);
      previous = r.grossPaise;
    }
    expect(previous).toBe(0);
  });
});

describe('percentage components', () => {
  it('takes a percentage of the Basic actually earned, not of the full Basic', () => {
    const lines = [fixed(1, 'BASIC', 'Basic', 'earning', 40_000, true), percent(2, 'HRA', 'House rent allowance', 'earning', 5000, 'basic')];
    const r = pay(days(30, { absentDays: 3 }), lines);
    expect(amountOf(r, 'BASIC')).toBe(R(36_000)); // 40,000 x 27/30
    expect(amountOf(r, 'HRA')).toBe(R(18_000)); // 50% of 36,000, not of 40,000
  });

  it('handles percentages with decimals (basis points)', () => {
    const lines = [fixed(1, 'BASIC', 'Basic', 'earning', 46_667, true), percent(2, 'LTA', 'Leave travel allowance', 'earning', 1250, 'basic')];
    expect(amountOf(pay(days(30), lines), 'LTA')).toBe(R(5_833)); // 12.5% of 46,667 = 5,833.375
  });

  it('applies the upper limit of a percentage', () => {
    const below = [fixed(1, 'BASIC', 'Basic', 'earning', 12_000, true), percent(5, 'PF', 'Provident fund', 'deduction', 1200, 'basic', 1_800)];
    expect(amountOf(pay(days(30), below), 'PF')).toBe(R(1_440)); // 12% of 12,000 is under the limit

    const exact = [fixed(1, 'BASIC', 'Basic', 'earning', 15_000, true), percent(5, 'PF', 'Provident fund', 'deduction', 1200, 'basic', 1_800)];
    expect(amountOf(pay(days(30), exact), 'PF')).toBe(R(1_800)); // 12% of 15,000 is exactly the limit

    const above = [fixed(1, 'BASIC', 'Basic', 'earning', 15_001, true), percent(5, 'PF', 'Provident fund', 'deduction', 1200, 'basic', 1_800)];
    expect(amountOf(pay(days(30), above), 'PF')).toBe(R(1_800)); // 1,800.12 is limited to 1,800
  });

  it('lets PF fall below the limit when loss of pay lowers Basic', () => {
    const lines = [fixed(1, 'BASIC', 'Basic', 'earning', 12_000, true), percent(5, 'PF', 'Provident fund', 'deduction', 1200, 'basic', 1_800)];
    // 1.5 absent days in a 31-day month: 59 of 62 half days are paid.
    const r = pay(days(31, { absentDays: 1.5 }), lines);
    expect(amountOf(r, 'BASIC')).toBe(R(11_419)); // 12,000 x 59/62 = 11,419.35
    expect(amountOf(r, 'PF')).toBe(R(1_370)); // 12% of 11,419 = 1,370.28
  });

  it('takes a percentage of gross from structure earnings plus one-time earnings', () => {
    const lines = [...STANDARD.filter((l) => l.kind === 'earning'), percent(8, 'WELFARE', 'Welfare fund', 'deduction', 100, 'gross')];
    expect(amountOf(pay(days(30), lines), 'WELFARE')).toBe(R(866)); // 1% of 86,600
    const withBonus = pay(days(30), lines, [{ type: 'bonus', amountPaise: R(10_000), note: 'Diwali bonus' }]);
    expect(amountOf(withBonus, 'WELFARE')).toBe(R(966)); // 1% of 96,600

    // The "full month" figure keeps the bonus in, so it can be compared with the amount charged.
    // 3 absent days of 30: earnings 45,000 + 18,000 + 13,500 + 1,440 = 77,940, plus the bonus = 87,940.
    const withLoss = pay(days(30, { absentDays: 3 }), lines, [{ type: 'bonus', amountPaise: R(10_000), note: 'Diwali bonus' }]);
    expect(withLoss.lines.find((l) => l.code === 'WELFARE')).toMatchObject({ fullPaise: R(966), amountPaise: R(879) }); // 1% of 87,940 = 879.40
  });

  it('does not count reimbursements as gross', () => {
    const lines = [...STANDARD.filter((l) => l.kind === 'earning'), percent(8, 'WELFARE', 'Welfare fund', 'deduction', 100, 'gross')];
    const r = pay(days(30), lines, [{ type: 'reimbursement', amountPaise: R(5_000), note: 'Travel claim' }]);
    expect(amountOf(r, 'WELFARE')).toBe(R(866));
    expect(r.grossPaise).toBe(R(86_600));
    expect(r.reimbursementPaise).toBe(R(5_000));
  });

  it('describes each rule in words', () => {
    expect(describeRule(STANDARD[1]!)).toBe('40% of Basic');
    expect(describeRule(STANDARD[4]!)).toBe('12% of Basic, up to \u20B91,800.00');
    expect(describeRule(STANDARD[2]!)).toBe('Fixed amount, reduced for unpaid days');
    expect(describeRule(STANDARD[5]!)).toBe('Fixed amount');
    expect(describeRule(percent(9, 'X', 'X', 'deduction', 833, 'gross'))).toBe('8.33% of gross earnings');
  });
});

describe('rounding', () => {
  it('rounds to the nearest rupee, with exact halves going up', () => {
    // 8.33% of 15,000 is exactly 1,249.50.
    const lines = [fixed(1, 'BASIC', 'Basic', 'earning', 15_000, true), percent(2, 'BONUSPCT', 'Statutory bonus', 'earning', 833, 'basic')];
    expect(amountOf(pay(days(30), lines), 'BONUSPCT')).toBe(R(1_250));
  });

  it('rounds down just below a half and up just above', () => {
    const one = (rupees: number) => amountOf(pay(days(30, { absentDays: 15 }), [fixed(1, 'BASIC', 'Basic', 'earning', rupees, true)]), 'BASIC');
    expect(one(20_000.98)).toBe(R(10_000)); // half of 20,000.98 is 10,000.49
    expect(one(20_001)).toBe(R(10_001)); // half of 20,001 is exactly 10,000.50 -> up
    expect(one(20_001.02)).toBe(R(10_001)); // half of 20,001.02 is 10,000.51
  });

  it('rounds once, straight to the rupee (no rounding to paise first)', () => {
    // 30,018.10 x 29/30 = 29,017.49666...  A single rounding gives 29,017.
    // Rounding to paise first (29,017.50) and then to rupees would wrongly give 29,018.
    const r = pay(days(30, { absentDays: 1 }), [fixed(1, 'BASIC', 'Basic', 'earning', 30_018.1, true)]);
    expect(amountOf(r, 'BASIC')).toBe(R(29_017));
  });

  it('can keep paise instead, when the company rounds to paise', () => {
    const r = pay(days(30, { absentDays: 2 }), STANDARD, [], 'paise');
    expect(amountOf(r, 'BASIC')).toBe(4_666_667); // 46,666.67
    expect(amountOf(r, 'HRA')).toBe(1_866_667); // 40% of 46,666.67 = 18,666.668
    expect(amountOf(r, 'CONV')).toBe(149_333); // 1,493.33
    expect(r.grossPaise).toBe(4_666_667 + 1_866_667 + 1_400_000 + 149_333);
  });

  it('makes every structure amount a whole rupee under rupee rounding', () => {
    for (const absentDays of [0, 0.5, 1, 2.5, 7, 13.5, 29]) {
      const r = pay(days(31, { absentDays }));
      for (const line of r.lines) expect(line.amountPaise % 100, `${line.code} with ${absentDays} absent days`).toBe(0);
    }
  });

  it('never lets a limit push an amount off the rounding unit', () => {
    // A limit of 1,800.50 under rupee rounding becomes 1,800: the limit must not be exceeded.
    const lines = [fixed(1, 'BASIC', 'Basic', 'earning', 50_000, true), percent(5, 'PF', 'Provident fund', 'deduction', 1200, 'basic', 1_800.5)];
    expect(amountOf(pay(days(30), lines), 'PF')).toBe(R(1_800));
  });

  it('uses adjustment amounts exactly as entered', () => {
    const r = pay(days(30), STANDARD, [{ type: 'reimbursement', amountPaise: 123_456, note: 'Internet bill' }]);
    expect(r.reimbursementPaise).toBe(123_456);
    expect(r.netPaise).toBe(R(80_100) + 123_456);
  });

  it('always adds up: net = gross + reimbursements - deductions, and totals equal the sum of the lines', () => {
    // A fixed-seed generator, so the same 400 cases run every time.
    let seed = 20261130;
    const next = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const whole = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));

    for (let i = 0; i < 400; i++) {
      const length = whole(28, 31);
      const notEmployedDays = next() < 0.2 ? whole(0, 10) : 0;
      const available = length - notEmployedDays;
      const absentDays = Math.min(available, whole(0, 12) / 2);
      const lines = [
        fixed(1, 'BASIC', 'Basic', 'earning', whole(8_000, 250_000) + whole(0, 99) / 100, true),
        percent(2, 'HRA', 'House rent allowance', 'earning', whole(1, 6000), 'basic'),
        fixed(3, 'SPECIAL', 'Special allowance', 'earning', whole(0, 90_000), next() < 0.7),
        percent(5, 'PF', 'Provident fund', 'deduction', 1200, 'basic', next() < 0.5 ? 1_800 : null),
        percent(8, 'WELFARE', 'Welfare fund', 'deduction', whole(1, 300), 'gross'),
      ];
      const adjustments: Adjustment[] = next() < 0.5 ? [{ type: 'bonus', amountPaise: whole(1, 5_000_000), note: '' }, { type: 'reimbursement', amountPaise: whole(1, 900_000), note: '' }] : [];
      for (const rounding of ['rupee', 'paise'] as const) {
        const r = calculatePayslip({ attendance: days(length, { notEmployedDays, absentDays }), lines, adjustments, rounding });
        const sum = (kind: string) => r.lines.filter((l) => l.kind === kind).reduce((total, l) => total + l.amountPaise, 0);
        expect(r.grossPaise).toBe(sum('earning'));
        expect(r.deductionPaise).toBe(sum('deduction'));
        expect(r.reimbursementPaise).toBe(sum('reimbursement'));
        expect(r.netPaise).toBe(r.grossPaise + r.reimbursementPaise - r.deductionPaise);
        expect(r.payableDays + r.lopDays + r.notEmployedDays).toBe(length);
        for (const line of r.lines) {
          expect(Number.isSafeInteger(line.amountPaise) && line.amountPaise >= 0).toBe(true);
          if (line.source === 'structure') {
            expect(line.amountPaise).toBeLessThanOrEqual(line.fullPaise ?? 0); // unpaid days never raise an amount
            if (rounding === 'rupee') expect(line.amountPaise % 100).toBe(0);
          }
        }
      }
    }
  });
});

describe('adjustments', () => {
  const all: Adjustment[] = [
    { type: 'loan_recovery', amountPaise: R(5_000), note: 'Laptop loan, instalment 3 of 12' },
    { type: 'reimbursement', amountPaise: R(2_350), note: 'Client visit travel' },
    { type: 'bonus', amountPaise: R(10_000), note: 'Festival bonus' },
    { type: 'advance_recovery', amountPaise: R(3_000), note: '' },
    { type: 'arrears', amountPaise: R(4_000), note: 'October revision' },
  ];

  it('adds bonus and arrears to gross, recoveries to deductions and reimbursements on top of net', () => {
    const r = pay(days(30), STANDARD, all);
    expect(r.grossPaise).toBe(R(86_600 + 10_000 + 4_000));
    expect(r.deductionPaise).toBe(R(6_500 + 5_000 + 3_000));
    expect(r.reimbursementPaise).toBe(R(2_350));
    expect(r.netPaise).toBe(R(100_600 + 2_350 - 14_500));
  });

  it('lists them after the structure lines of the same kind, with the note as the description', () => {
    const r = pay(days(30), STANDARD, all);
    expect(r.lines.map((l) => l.code)).toEqual(['BASIC', 'HRA', 'SPECIAL', 'CONV', 'BONUS', 'ARREARS', 'PF', 'PT', 'TDS', 'LOAN_RECOVERY', 'ADVANCE_RECOVERY', 'REIMBURSEMENT']);
    const bonus = r.lines.find((l) => l.code === 'BONUS');
    expect(bonus).toMatchObject({ kind: 'earning', source: 'adjustment', label: 'Bonus', rule: 'Festival bonus', fullPaise: null, componentId: null });
    expect(r.lines.find((l) => l.code === 'ADVANCE_RECOVERY')?.rule).toBeNull();
  });

  it('are not reduced by loss of pay', () => {
    const r = pay(days(30, { absentDays: 10 }), STANDARD, [{ type: 'bonus', amountPaise: R(10_000), note: '' }]);
    expect(amountOf(r, 'BONUS')).toBe(R(10_000));
  });

  it('are still paid in a month with no payable days', () => {
    const r = pay(days(30, { absentDays: 30 }), STANDARD, [
      { type: 'arrears', amountPaise: R(6_000), note: '' },
      { type: 'loan_recovery', amountPaise: R(1_000), note: '' },
    ]);
    expect(r.grossPaise).toBe(R(6_000));
    expect(r.deductionPaise).toBe(R(1_000));
    expect(r.netPaise).toBe(R(5_000));
  });

  it('rejects an amount of zero, a negative amount and a fractional paise', () => {
    for (const amountPaise of [0, -100, 10.5, Number.NaN]) {
      const err = errorOf(() => pay(days(30), STANDARD, [{ type: 'bonus', amountPaise, note: '' }]));
      expect(err.code, String(amountPaise)).toBe('invalid_amount');
    }
  });
});

describe('errors', () => {
  it('refuses a payslip whose net pay would be negative, and says by how much', () => {
    const err = errorOf(() => pay(days(30, { absentDays: 29 }), STANDARD));
    // 1 payable day: Basic 1,667 + HRA 667 + Special 500 + Conveyance 53 = 2,887.
    // PF 12% of 1,667 = 200, PT 200, TDS 4,500 = 4,900.  Short by 2,013.
    expect(err.code).toBe('negative_net');
    expect(err.details).toMatchObject({ grossPaise: R(2_887), deductionPaise: R(4_900), shortfallPaise: R(2_013) });
    expect(err.message).toContain('\u20B92,013.00');
  });

  it('refuses a recovery larger than the pay', () => {
    const err = errorOf(() => pay(days(30), STANDARD, [{ type: 'loan_recovery', amountPaise: R(90_000), note: '' }]));
    expect(err.code).toBe('negative_net');
  });

  it('refuses leave and absence that add up to more than the month', () => {
    const err = errorOf(() => pay(days(30, { paidLeaveDays: 10, absentDays: 21 })));
    expect(err.code).toBe('days_exceed_month');
    expect(err.message).toContain('31');
    // For someone who joined on the 17th only 14 days are available.
    expect(errorOf(() => pay(days(30, { notEmployedDays: 16, absentDays: 15 }))).code).toBe('days_exceed_month');
  });

  it('refuses day counts that are negative or not in half-day steps', () => {
    expect(errorOf(() => countDays(days(30, { absentDays: -1 }))).code).toBe('invalid_days');
    expect(errorOf(() => countDays(days(30, { absentDays: 1.25 }))).code).toBe('invalid_days');
    expect(errorOf(() => countDays(days(27))).code).toBe('invalid_days');
    expect(errorOf(() => countDays(days(30, { notEmployedDays: 31 }))).code).toBe('invalid_days');
  });

  it('counts days correctly', () => {
    expect(countDays(days(31, { paidLeaveDays: 2, unpaidLeaveDays: 1.5, absentDays: 1, notEmployedDays: 4 }))).toEqual({ lopDays: 2.5, payableDays: 24.5, payableHalves: 49, monthHalves: 62 });
  });
});

describe('structure validation', () => {
  const messages = (lines: StructureLine[]) => validateStructure(lines).map((p) => p.message);

  it('accepts the standard structure', () => {
    expect(validateStructure(STANDARD)).toEqual([]);
  });

  it('needs the Basic component, as a fixed amount above zero', () => {
    expect(messages([])).toEqual(['Add the Basic component to start a salary structure.']);
    expect(messages(STANDARD.slice(1))).toContain('Every salary structure needs the Basic component.');
    expect(messages([fixed(1, 'BASIC', 'Basic', 'earning', 0, true)])).toContain('Basic must be a fixed amount greater than zero.');
    expect(messages([percent(1, 'BASIC', 'Basic', 'earning', 4000, 'basic')])).toContain('Basic must be a fixed amount greater than zero.');
  });

  it('rejects a component used twice', () => {
    const problems = validateStructure([...STANDARD, STANDARD[1]!]);
    expect(problems).toContainEqual({ line: 7, message: 'House rent allowance is listed twice. Each component can be used once.' });
  });

  it('rejects percentages outside the allowed range', () => {
    const basic = fixed(1, 'BASIC', 'Basic', 'earning', 50_000, true);
    expect(messages([basic, percent(2, 'HRA', 'HRA', 'earning', 0, 'basic')])[0]).toContain('above 0% and up to 500%');
    expect(messages([basic, percent(2, 'HRA', 'HRA', 'earning', 50_001, 'basic')])[0]).toContain('above 0% and up to 500%');
    expect(messages([basic, percent(5, 'PF', 'PF', 'deduction', 10_001, 'basic')])[0]).toContain('above 0% and up to 100%');
    expect(messages([basic, percent(5, 'PF', 'PF', 'deduction', 12.5, 'basic')])[0]).toContain('above 0% and up to 100%');
  });

  it('rejects an earning that is a percentage of gross', () => {
    const lines = [fixed(1, 'BASIC', 'Basic', 'earning', 50_000, true), percent(2, 'HRA', 'HRA', 'earning', 4000, 'gross')];
    expect(messages(lines)).toEqual(['HRA: an earning can only be a percentage of Basic.']);
  });

  it('rejects a rule that mixes a fixed amount with a percentage', () => {
    const basic = fixed(1, 'BASIC', 'Basic', 'earning', 50_000, true);
    expect(messages([basic, fixed(3, 'SPECIAL', 'Special', 'earning', 100, true, { percentBp: 1000 })])[0]).toContain('cannot also have a percentage');
    expect(messages([basic, percent(2, 'HRA', 'HRA', 'earning', 4000, 'basic', null, { amountPaise: 100 })])[0]).toContain('cannot also have a fixed amount');
  });

  it('rejects amounts that are negative, fractional or too large', () => {
    const basic = fixed(1, 'BASIC', 'Basic', 'earning', 50_000, true);
    for (const amountPaise of [-1, 100.5, 1_000_000_001]) {
      expect(messages([basic, fixed(3, 'SPECIAL', 'Special', 'earning', 0, true, { amountPaise })])[0], String(amountPaise)).toContain('enter an amount from');
    }
  });

  it('rejects a structure whose deductions are more than its gross pay', () => {
    const lines = [fixed(1, 'BASIC', 'Basic', 'earning', 10_000, true), fixed(7, 'TDS', 'TDS', 'deduction', 12_000, false)];
    expect(messages(lines)).toEqual(['Deductions (\u20B912,000.00) are more than the gross pay (\u20B910,000.00).']);
  });

  it('makes the calculator refuse an invalid structure', () => {
    const err = errorOf(() => pay(days(30), STANDARD.slice(1)));
    expect(err.code).toBe('invalid_structure');
    expect(errorOf(() => monthlyFigures([])).code).toBe('invalid_structure');
  });
});
