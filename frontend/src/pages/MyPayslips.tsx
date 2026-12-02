import { FileText } from 'lucide-react';
import { Link } from 'react-router';
import { DownloadButton } from '../components/DownloadButton.tsx';
import { EmptyState, Loadable, PageHeader, TableFrame } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { fmtDate, fmtDays, inr } from '../lib/format.ts';
import { useLoad, useTitle } from '../lib/hooks.ts';
import { useUser } from '../lib/session.tsx';
import type { MyPayslipsResponse } from '../types.ts';

export default function MyPayslips() {
  useTitle('My payslips');
  const user = useUser();
  const state = useLoad((signal) => api.get<MyPayslipsResponse>('/me/payslips', undefined, signal), []);

  return (
    <>
      <PageHeader title="My payslips" description="Your payslips, newest first. A payslip appears here once the payroll of that month is released." />
      <Loadable state={state} rows={6}>
        {(data) => (
          <div className="card">
            {data.payslips.length === 0 ? (
              <EmptyState icon={FileText} title="No payslips yet">
                {user.employeeId === null ? 'This login is not linked to an employee record, so it has no payslips.' : 'Your first payslip appears here when HR releases the payroll.'}
              </EmptyState>
            ) : (
              <TableFrame label="My payslips">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th scope="col">Month</th>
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
                        Reimbursements
                      </th>
                      <th scope="col" className="num">
                        Net pay
                      </th>
                      <th scope="col">Released</th>
                      <th scope="col">
                        <span className="sr-only">Download</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.payslips.map((payslip) => (
                      <tr key={payslip.id}>
                        <td className="whitespace-nowrap">
                          <Link to={`/payslips/${payslip.id}`} state={{ from: 'my' }} className="link">
                            {payslip.periodLabel}
                          </Link>
                        </td>
                        <td className="num">{fmtDays(payslip.payableDays)}</td>
                        <td className="num">{fmtDays(payslip.lopDays)}</td>
                        <td className="num">{inr(payslip.grossPaise)}</td>
                        <td className="num">{inr(payslip.deductionPaise)}</td>
                        <td className="num">{payslip.reimbursementPaise > 0 ? inr(payslip.reimbursementPaise) : '—'}</td>
                        <td className="num font-semibold">{inr(payslip.netPaise)}</td>
                        <td className="tnum whitespace-nowrap text-muted">{fmtDate(payslip.releasedAt)}</td>
                        <td className="text-right">
                          <DownloadButton path={`/payslips/${payslip.id}/pdf`} size="sm" label={`Download the ${payslip.periodLabel} payslip as PDF`}>
                            PDF
                          </DownloadButton>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableFrame>
            )}
          </div>
        )}
      </Loadable>
    </>
  );
}