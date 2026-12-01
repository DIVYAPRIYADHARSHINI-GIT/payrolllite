// The employee portal: a person's own profile, salary breakdown and year-to-date summary.
// Everything here reads only the signed-in person's own record, and only released payslips.
import type { MyMonthDto, MyProfileResponse, MySummaryResponse, MyTotals } from '../api.ts';
import { today } from '../context.ts';
import { payslipRepo } from '../db/repositories/payslip.repo.ts';
import { userRepo } from '../db/repositories/user.repo.ts';
import { unauthorized } from '../http/errors.ts';
import { financialYearLabel, financialYearOf, periodOf, periodShortLabel } from '../lib/dates.ts';
import type { Actor } from '../types.ts';
import { getEmployee } from './employee.service.ts';
import { toPeriod, userDto } from './mappers.ts';
import { loadPayslip } from './payslip.service.ts';
import { currentStructure } from './structure.service.ts';

export async function myProfile(actor: Actor, now: Date): Promise<MyProfileResponse> {
  const user = await userRepo.findById(actor.id);
  if (!user) throw unauthorized();
  if (actor.employeeId === null) return { user: userDto(user), employee: null, structure: null };
  const employee = await getEmployee(actor.employeeId, now);
  const structure = await currentStructure(actor.employeeId, now);
  return { user: userDto(user), employee, structure };
}

const NOTHING: MyTotals = { lopDays: 0, grossPaise: 0, pfPaise: 0, ptPaise: 0, tdsPaise: 0, otherDeductionPaise: 0, deductionPaise: 0, reimbursementPaise: 0, netPaise: 0 };

/** Month-by-month earnings, tax and deductions of a financial year (April to March), with the year-to-date totals. */
export async function mySummary(actor: Actor, financialYear: number | undefined, now: Date): Promise<MySummaryResponse> {
  const rows = actor.employeeId === null ? [] : await payslipRepo.listForEmployee(actor.employeeId, ['released']); // newest first
  const yearOf = (periodDate: string) => financialYearOf(toPeriod(periodDate));
  const years = new Set(rows.map((row) => yearOf(row.period)));
  const latestRow = rows[0];
  const year = financialYear ?? (latestRow ? yearOf(latestRow.period) : financialYearOf(periodOf(today(now))));
  years.add(year);

  const inYear = rows.filter((row) => yearOf(row.period) === year).reverse(); // April first
  const breakdown = new Map((await payslipRepo.breakdownFor(inYear.map((row) => row.id))).map((item) => [item.payslip_id, item]));
  const months: MyMonthDto[] = inYear.map((row) => {
    const parts = breakdown.get(row.id);
    const pfPaise = parts?.pf_paise ?? 0;
    const ptPaise = parts?.pt_paise ?? 0;
    const tdsPaise = parts?.tds_paise ?? 0;
    const period = toPeriod(row.period);
    return {
      payslipId: row.id,
      period,
      label: periodShortLabel(period),
      lopDays: row.lop_days,
      grossPaise: row.gross_paise,
      pfPaise,
      ptPaise,
      tdsPaise,
      otherDeductionPaise: row.deduction_paise - pfPaise - ptPaise - tdsPaise,
      deductionPaise: row.deduction_paise,
      reimbursementPaise: row.reimbursement_paise,
      netPaise: row.net_paise,
    };
  });
  const ytd = months.reduce<MyTotals>(
    (sum, month) => ({
      lopDays: sum.lopDays + month.lopDays,
      grossPaise: sum.grossPaise + month.grossPaise,
      pfPaise: sum.pfPaise + month.pfPaise,
      ptPaise: sum.ptPaise + month.ptPaise,
      tdsPaise: sum.tdsPaise + month.tdsPaise,
      otherDeductionPaise: sum.otherDeductionPaise + month.otherDeductionPaise,
      deductionPaise: sum.deductionPaise + month.deductionPaise,
      reimbursementPaise: sum.reimbursementPaise + month.reimbursementPaise,
      netPaise: sum.netPaise + month.netPaise,
    }),
    NOTHING,
  );

  return {
    financialYear: year,
    financialYearLabel: financialYearLabel(year),
    financialYears: [...years].sort((a, b) => b - a).map((value) => ({ year: value, label: financialYearLabel(value) })),
    months,
    ytd,
    latest: latestRow ? await loadPayslip(latestRow) : null,
  };
}
