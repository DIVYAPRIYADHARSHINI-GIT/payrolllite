import { fmtDate, fmtDateTime, fmtDays, inr, masked, zoneName } from '../lib/format.ts';
import type { PayslipDto, PayslipLineDto } from '../types.ts';
import { Badge, Detail, TableFrame } from './ui.tsx';

function Lines({ title, lines, total, totalLabel }: { title: string; lines: PayslipLineDto[]; total: number; totalLabel: string }) {
  return (
    <TableFrame label={title} className="rounded-lg border border-line">
      <table className="tbl tbl-compact">
        <thead>
          <tr>
            <th scope="col">{title}</th>
            <th scope="col" className="num">
              Amount
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.length === 0 ? (
            <tr>
              <td colSpan={2} className="text-subtle">
                None
              </td>
            </tr>
          ) : (
            lines.map((line, index) => (
              <tr key={`${line.code}-${index}`}>
                <td>
                  <span className="font-medium">{line.label}</span>
                  {line.rule ? <span className="block text-xs text-subtle">{line.rule}</span> : null}
                  {line.fullPaise !== null && line.fullPaise !== line.amountPaise ? <span className="block text-xs text-subtle">Full month: {inr(line.fullPaise)}</span> : null}
                </td>
                <td className="num">{inr(line.amountPaise)}</td>
              </tr>
            ))
          )}
        </tbody>
        <tfoot>
          <tr>
            <td>{totalLabel}</td>
            <td className="num">{inr(total)}</td>
          </tr>
        </tfoot>
      </table>
    </TableFrame>
  );
}

/** One payslip as it appears on screen. The PDF download carries the same figures. */
export function PayslipView({ payslip }: { payslip: PayslipDto }) {
  const earnings = payslip.lines.filter((line) => line.kind === 'earning');
  const deductions = payslip.lines.filter((line) => line.kind === 'deduction');
  const reimbursements = payslip.lines.filter((line) => line.kind === 'reimbursement');

  return (
    <article className="card overflow-hidden">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 border-b border-line px-4 py-4 sm:px-6">
        <div className="min-w-0">
          <p className="text-lg font-semibold">{payslip.company.companyName}</p>
          {payslip.company.address ? <p className="mt-0.5 max-w-xl text-[13px] whitespace-pre-line text-muted">{payslip.company.address}</p> : null}
        </div>
        <div className="sm:text-right">
          <p className="text-xs font-semibold text-subtle">Payslip</p>
          <p className="text-lg font-semibold">{payslip.periodLabel}</p>
          <div className="mt-1">{payslip.isFinal ? <Badge tone="success">Final</Badge> : <Badge tone="warning">Preview, not final</Badge>}</div>
        </div>
      </header>

      <div className="space-y-5 px-4 py-5 sm:px-6">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 md:grid-cols-4">
          <Detail label="Employee">{payslip.employeeName}</Detail>
          <Detail label="Employee code">{payslip.employeeCode}</Detail>
          <Detail label="Designation">{payslip.designation}</Detail>
          <Detail label="Department">{payslip.departmentName}</Detail>
          <Detail label="Date of joining">{fmtDate(payslip.joiningDate)}</Detail>
          <Detail label="Bank account">
            {payslip.bankName ? `${payslip.bankName} ` : ''}
            <span className="tnum">{masked(payslip.bankAccountLast4)}</span>
          </Detail>
          <Detail label="PAN">
            <span className="tnum">{masked(payslip.panLast4)}</span>
          </Detail>
          <Detail label="UAN">
            <span className="tnum">{masked(payslip.uanLast4)}</span>
          </Detail>
        </dl>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-lg bg-sunken px-4 py-3 md:grid-cols-4">
          <Detail label="Days in month">{payslip.daysInMonth}</Detail>
          <Detail label="Paid days">{fmtDays(payslip.payableDays)}</Detail>
          <Detail label="Loss-of-pay days">
            {fmtDays(payslip.lopDays)}
            {payslip.lopDays > 0 ? (
              <span className="block text-xs text-subtle">
                Unpaid leave {fmtDays(payslip.unpaidLeaveDays)}, absent {fmtDays(payslip.absentDays)}
              </span>
            ) : null}
          </Detail>
          <Detail label="Paid leave">{fmtDays(payslip.paidLeaveDays)}</Detail>
          {payslip.notEmployedDays > 0 ? <Detail label="Days not employed">{payslip.notEmployedDays}</Detail> : null}
          {payslip.lopAmountPaise > 0 ? <Detail label="Pay lost to loss of pay">{inr(payslip.lopAmountPaise)}</Detail> : null}
        </dl>

        <div className="grid items-start gap-4 lg:grid-cols-2">
          <Lines title="Earnings" lines={earnings} total={payslip.grossPaise} totalLabel="Gross earnings" />
          <Lines title="Deductions" lines={deductions} total={payslip.deductionPaise} totalLabel="Total deductions" />
        </div>
        {reimbursements.length > 0 ? <Lines title="Reimbursements (paid on top of salary)" lines={reimbursements} total={payslip.reimbursementPaise} totalLabel="Total reimbursements" /> : null}

        <div className="rounded-lg border border-accent/30 bg-accent-soft px-4 py-3.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
            <p className="text-sm font-semibold text-accent-ink">Net pay</p>
            <p className="tnum text-2xl font-semibold tracking-tight text-accent-ink">{inr(payslip.netPaise)}</p>
          </div>
          <p className="mt-1 text-[13px] text-accent-ink">{payslip.netInWords}</p>
          <p className="tnum mt-1 text-xs text-accent-ink">
            Gross {inr(payslip.grossPaise)}
            {payslip.reimbursementPaise > 0 ? ` + reimbursements ${inr(payslip.reimbursementPaise)}` : ''} − deductions {inr(payslip.deductionPaise)}
          </p>
        </div>

        <div className="space-y-1 text-xs text-subtle">
          {payslip.company.payslipNote ? <p>{payslip.company.payslipNote}</p> : null}
          <p>
            {payslip.isFinal && payslip.releasedAt
              ? `Released on ${fmtDateTime(payslip.releasedAt)} ${zoneName()}.`
              : 'This payslip belongs to a payroll run that is not released yet. The figures can still change.'}
          </p>
        </div>
      </div>
    </article>
  );
}