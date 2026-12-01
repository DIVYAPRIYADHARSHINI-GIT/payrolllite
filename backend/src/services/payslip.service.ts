// Payslips: the full breakdown of one employee's pay for one month, and who may see it.
//
// HR Admin and Finance can open every payslip, including previews. Everyone else can open only
// their own payslips, and only once the run is released. A payslip somebody may not see is
// answered exactly like one that does not exist.
import type { CompanyDto, MyPayslipDto, MyPayslipsResponse, PayslipDto } from '../api.ts';
import { cfg } from '../context.ts';
import { payslipRepo, type PayslipLineRow, type PayslipRow } from '../db/repositories/payslip.repo.ts';
import { notFound } from '../http/errors.ts';
import { periodLabel } from '../lib/dates.ts';
import { amountInWords } from '../lib/words.ts';
import type { Actor } from '../types.ts';
import { getCompany } from './company.service.ts';
import { toPeriod } from './mappers.ts';
import { renderPayslipPdf } from './pdf/payslip.pdf.ts';

function canSee(actor: Actor, row: PayslipRow): boolean {
  if (actor.role === 'hr_admin' || actor.role === 'finance') return true;
  return actor.employeeId !== null && row.employee_id === actor.employeeId && row.run_status === 'released';
}

export function payslipDto(row: PayslipRow, lines: PayslipLineRow[], company: CompanyDto): PayslipDto {
  const period = toPeriod(row.period);
  return {
    id: row.id,
    runId: row.run_id,
    period,
    periodLabel: periodLabel(period),
    runStatus: row.run_status,
    isFinal: row.run_status === 'released',
    releasedAt: row.released_at,
    employeeId: row.employee_id,
    employeeCode: row.employee_code,
    employeeName: row.employee_name,
    departmentName: row.department_name,
    designation: row.designation,
    joiningDate: row.joining_date,
    bankName: row.bank_name,
    bankAccountLast4: row.bank_account_last4,
    panLast4: row.pan_last4,
    uanLast4: row.uan_last4,
    daysInMonth: row.days_in_month,
    paidLeaveDays: row.paid_leave_days,
    unpaidLeaveDays: row.unpaid_leave_days,
    absentDays: row.absent_days,
    notEmployedDays: row.not_employed_days,
    lopDays: row.lop_days,
    payableDays: row.payable_days,
    grossPaise: row.gross_paise,
    reimbursementPaise: row.reimbursement_paise,
    deductionPaise: row.deduction_paise,
    netPaise: row.net_paise,
    lopAmountPaise: row.lop_amount_paise,
    netInWords: amountInWords(row.net_paise),
    lines: lines.map((line) => ({
      kind: line.kind,
      source: line.source,
      code: line.code,
      label: line.label,
      rule: line.rule,
      statutory: line.statutory,
      fullPaise: line.full_paise,
      amountPaise: line.amount_paise,
    })),
    company,
  };
}

/** A payslip with its lines, without any permission check. For use by other services only. */
export async function loadPayslip(row: PayslipRow): Promise<PayslipDto> {
  // One after the other: inside a transaction all queries share one connection.
  const lines = await payslipRepo.linesFor([row.id]);
  const company = await getCompany();
  return payslipDto(row, lines, company);
}

export async function getPayslip(actor: Actor, id: number): Promise<PayslipDto> {
  const row = await payslipRepo.findById(id);
  if (!row || !canSee(actor, row)) throw notFound('This payslip does not exist.');
  return loadPayslip(row);
}

export async function payslipPdf(actor: Actor, id: number, now: Date): Promise<{ filename: string; pdf: Buffer }> {
  const payslip = await getPayslip(actor, id);
  const pdf = await renderPayslipPdf(payslip, now, cfg().timeZone);
  const draft = payslip.isFinal ? '' : '-preview';
  return { filename: `payslip-${payslip.period}-${payslip.employeeCode}${draft}.pdf`, pdf };
}

export function myPayslipDto(row: PayslipRow): MyPayslipDto {
  const period = toPeriod(row.period);
  return {
    id: row.id,
    period,
    periodLabel: periodLabel(period),
    payableDays: row.payable_days,
    lopDays: row.lop_days,
    grossPaise: row.gross_paise,
    reimbursementPaise: row.reimbursement_paise,
    deductionPaise: row.deduction_paise,
    netPaise: row.net_paise,
    releasedAt: row.released_at,
  };
}

/** The signed-in person's own released payslips, newest first. Empty when the login has no employee record. */
export async function myPayslips(actor: Actor): Promise<MyPayslipsResponse> {
  if (actor.employeeId === null) return { payslips: [] };
  const rows = await payslipRepo.listForEmployee(actor.employeeId, ['released']);
  return { payslips: rows.map(myPayslipDto) };
}
