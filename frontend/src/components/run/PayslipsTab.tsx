import { FileText } from 'lucide-react';
import { Link } from 'react-router';
import { api } from '../../lib/api.ts';
import { fmtDays, inr } from '../../lib/format.ts';
import { useLoad } from '../../lib/hooks.ts';
import type { RunDto, RunPayslipsResponse } from '../../types.ts';
import { DownloadButton } from '../DownloadButton.tsx';
import { EmptyState, Loadable, TableFrame } from '../ui.tsx';

function change(now: number, before: number | null): string {
  if (before === null) return '—';
  const difference = now - before;
  if (difference === 0) return 'Same';
  return `${difference > 0 ? '+' : '−'}${inr(Math.abs(difference))}`;
}

export function PayslipsTab({ run, stamp, canCalculate }: { run: RunDto; stamp: number; canCalculate: boolean }) {
  const state = useLoad((signal) => api.get<RunPayslipsResponse>(`/payroll-runs/${run.id}/payslips`, undefined, signal), [run.id, stamp]);

  return (
    <Loadable state={state} rows={6}>
      {(data) =>
        data.payslips.length === 0 ? (
          <div className="card">
            <EmptyState icon={FileText} title={data.run.status === 'draft' ? 'Not calculated yet' : 'Nobody is paid in this run'}>
              {data.run.status === 'draft'
                ? canCalculate
                  ? 'Enter attendance and adjustments, then choose "Calculate payroll" to see every payslip here.'
                  : 'HR is still preparing this run. The payslips appear once it is calculated.'
                : 'Check the warnings above: everybody was skipped.'}
            </EmptyState>
          </div>
        ) : (
          <div className="card">
            <TableFrame label="Payslips of this run">
              <table className="tbl">
                <thead>
                  <tr>
                    <th scope="col">Employee</th>
                    <th scope="col">Department</th>
                    <th scope="col" className="num">
                      Paid days
                    </th>
                    <th scope="col" className="num">
                      LOP days
                    </th>
                    <th scope="col" className="num">
                      Gross
                    </th>
                    <th scope="col" className="num">
                      Deductions
                    </th>
                    <th scope="col" className="num">
                      Reimb.
                    </th>
                    <th scope="col" className="num">
                      Net pay
                    </th>
                    <th scope="col" className="num">
                      Against last month
                    </th>
                    <th scope="col">
                      <span className="sr-only">Download</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.payslips.map((payslip) => (
                    <tr key={payslip.id}>
                      <td className="whitespace-nowrap">
                        <Link to={`/payslips/${payslip.id}`} className="link">
                          {payslip.employeeName}
                        </Link>
                        <span className="tnum block text-xs text-subtle">{payslip.employeeCode}</span>
                      </td>
                      <td className="whitespace-nowrap">{payslip.departmentName}</td>
                      <td className="num">
                        {fmtDays(payslip.payableDays)} / {payslip.daysInMonth}
                      </td>
                      <td className="num">{payslip.lopDays > 0 ? <span className="font-semibold text-warning">{fmtDays(payslip.lopDays)}</span> : '0'}</td>
                      <td className="num">{inr(payslip.grossPaise)}</td>
                      <td className="num">{inr(payslip.deductionPaise)}</td>
                      <td className="num">{payslip.reimbursementPaise > 0 ? inr(payslip.reimbursementPaise) : '—'}</td>
                      <td className="num font-semibold">{inr(payslip.netPaise)}</td>
                      <td className="num text-muted">{change(payslip.netPaise, payslip.previousNetPaise)}</td>
                      <td className="text-right">
                        <DownloadButton path={`/payslips/${payslip.id}/pdf`} size="sm" variant="ghost" label={`Download the payslip of ${payslip.employeeName} as PDF`}>
                          PDF
                        </DownloadButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={4}>
                      Total, {data.payslips.length} {data.payslips.length === 1 ? 'employee' : 'employees'}
                    </td>
                    <td className="num">{inr(data.run.grossPaise)}</td>
                    <td className="num">{inr(data.run.deductionPaise)}</td>
                    <td className="num">{data.run.reimbursementPaise > 0 ? inr(data.run.reimbursementPaise) : '—'}</td>
                    <td className="num">{inr(data.run.netPaise)}</td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </TableFrame>
          </div>
        )
      }
    </Loadable>
  );
}