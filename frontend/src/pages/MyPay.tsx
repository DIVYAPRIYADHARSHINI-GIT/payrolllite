// The employee portal home: latest payslip, salary breakdown chart, and the tax and deduction summary.
import { FileText, Receipt, TrendingUp, Wallet } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { chartColor, Donut, Legend, type Series, SeriesKey, type Slice, StackedMoneyBars } from '../components/charts.tsx';
import { DownloadButton } from '../components/DownloadButton.tsx';
import { StructureLines } from '../components/StructureLines.tsx';
import { Alert, Card, Detail, EmptyState, Loadable, PageHeader, Stat, TableFrame } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { fmtDate, fmtDays, inr, masked, periodLabel } from '../lib/format.ts';
import { useLoad, useTitle } from '../lib/hooks.ts';
import type { MyProfileResponse, MySummaryResponse } from '../types.ts';

const MONTHLY: Series[] = [
  { key: 'takeHome', name: 'Take-home from salary', color: 'var(--chart-1)' },
  { key: 'tdsPaise', name: 'Income tax (TDS)', color: 'var(--chart-3)' },
  { key: 'pfPaise', name: 'Provident fund', color: 'var(--chart-2)' },
  { key: 'ptPaise', name: 'Professional tax', color: 'var(--chart-5)' },
  { key: 'otherDeductionPaise', name: 'Other deductions', color: 'var(--chart-4)' },
];

function Summary({ profile, summary, onYear }: { profile: MyProfileResponse; summary: MySummaryResponse; onYear: (year: string) => void }) {
  const { employee, structure } = profile;
  const { latest, months, ytd } = summary;

  if (!employee) {
    return (
      <div className="card">
        <EmptyState icon={Wallet} title="This login is not linked to an employee record">
          Payslips and salary details appear here for logins that belong to an employee. Ask an HR Admin to link this login under Settings, Logins.
        </EmptyState>
      </div>
    );
  }

  const earnings: Slice[] = (latest?.lines ?? []).filter((line) => line.kind === 'earning' && line.amountPaise > 0).map((line, index) => ({ name: line.label, value: line.amountPaise, color: chartColor(index) }));
  const usedSeries = MONTHLY.filter((series) => series.key === 'takeHome' || months.some((month) => month[series.key as 'pfPaise'] > 0));

  return (
    <div className="space-y-6">
      {employee.status !== 'active' ? <Alert tone="warning">Your employee record is marked {employee.status}. Contact HR if this is not right.</Alert> : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label={latest ? `Latest net pay, ${latest.periodLabel}` : 'Latest net pay'}
          icon={Wallet}
          value={latest ? inr(latest.netPaise) : '—'}
          detail={
            latest ? (
              <Link to={`/payslips/${latest.id}`} state={{ from: 'my' }} className="link">
                View payslip
              </Link>
            ) : (
              'No payslip has been released to you yet.'
            )
          }
        />
        <Stat label={`Gross earnings, ${summary.financialYearLabel}`} icon={TrendingUp} value={inr(ytd.grossPaise)} detail={months.length === 1 ? 'Year to date, 1 month' : `Year to date, ${months.length} months`} />
        <Stat label={`Tax and deductions, ${summary.financialYearLabel}`} icon={Receipt} value={inr(ytd.deductionPaise)} detail={`Income tax (TDS) ${inr(ytd.tdsPaise)}`} />
        <Stat label={`Net pay received, ${summary.financialYearLabel}`} icon={FileText} value={inr(ytd.netPaise)} detail={ytd.reimbursementPaise > 0 ? `Includes reimbursements of ${inr(ytd.reimbursementPaise)}` : 'Year to date'} />
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Card title="Salary breakdown" description={latest ? `What made up your gross earnings in ${latest.periodLabel}.` : undefined}>
          {latest && earnings.length > 0 ? (
            <div className="grid items-center gap-5 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              <Donut data={earnings} label={`Donut chart of your earnings in ${latest.periodLabel} by component`} />
              <div>
                <Legend items={earnings} total={latest.grossPaise} />
                <dl className="tnum mt-3 space-y-1 border-t border-line pt-3 text-[13px]">
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted">Gross earnings</dt>
                    <dd className="font-semibold">{inr(latest.grossPaise)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted">Deductions</dt>
                    <dd className="font-semibold">−{inr(latest.deductionPaise)}</dd>
                  </div>
                  {latest.reimbursementPaise > 0 ? (
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted">Reimbursements</dt>
                      <dd className="font-semibold">+{inr(latest.reimbursementPaise)}</dd>
                    </div>
                  ) : null}
                  <div className="flex justify-between gap-3 border-t border-line pt-1">
                    <dt className="font-semibold">Net pay</dt>
                    <dd className="font-semibold">{inr(latest.netPaise)}</dd>
                  </div>
                </dl>
              </div>
            </div>
          ) : (
            <EmptyState title="No payslip yet">The chart appears with your first released payslip.</EmptyState>
          )}
        </Card>

        <Card title="Where your gross pay went" description={`Month by month in ${summary.financialYearLabel}.`}>
          {months.length === 0 ? (
            <EmptyState title={`No payslips in ${summary.financialYearLabel}`}>Choose another financial year below, or come back after the next payroll is released.</EmptyState>
          ) : (
            <div className="space-y-4">
              <StackedMoneyBars
                data={months.map((month) => ({
                  label: month.label,
                  takeHome: Math.max(0, month.grossPaise - month.deductionPaise),
                  tdsPaise: month.tdsPaise,
                  pfPaise: month.pfPaise,
                  ptPaise: month.ptPaise,
                  otherDeductionPaise: month.otherDeductionPaise,
                }))}
                series={usedSeries}
                label="Bar chart of your gross pay per month, split into take-home, tax and other deductions"
                height={250}
              />
              <SeriesKey series={usedSeries} />
            </div>
          )}
        </Card>
      </div>

      <Card
        title="Tax and deduction summary"
        description="From your released payslips. A financial year runs from April to March."
        actions={
          <label className="flex items-center gap-2 text-[13px] font-semibold">
            Financial year
            <select className="input input-sm w-auto" value={summary.financialYear} onChange={(event) => onYear(event.target.value)}>
              {summary.financialYears.map((year) => (
                <option key={year.year} value={year.year}>
                  {year.label}
                </option>
              ))}
            </select>
          </label>
        }
        padded={false}
      >
        {months.length === 0 ? (
          <EmptyState title={`No payslips in ${summary.financialYearLabel}`} />
        ) : (
          <TableFrame label="Tax and deduction summary by month">
            <table className="tbl">
              <thead>
                <tr>
                  <th scope="col">Month</th>
                  <th scope="col" className="num">
                    Gross earnings
                  </th>
                  <th scope="col" className="num">
                    Provident fund
                  </th>
                  <th scope="col" className="num">
                    Professional tax
                  </th>
                  <th scope="col" className="num">
                    Income tax (TDS)
                  </th>
                  <th scope="col" className="num">
                    Other deductions
                  </th>
                  <th scope="col" className="num">
                    Total deductions
                  </th>
                  <th scope="col" className="num">
                    Reimbursements
                  </th>
                  <th scope="col" className="num">
                    Net pay
                  </th>
                </tr>
              </thead>
              <tbody>
                {months.map((month) => (
                  <tr key={month.period}>
                    <td className="whitespace-nowrap">
                      <Link to={`/payslips/${month.payslipId}`} state={{ from: 'my' }} className="link">
                        {periodLabel(month.period)}
                      </Link>
                      {month.lopDays > 0 ? <span className="block text-xs text-subtle">{fmtDays(month.lopDays)} loss-of-pay days</span> : null}
                    </td>
                    <td className="num">{inr(month.grossPaise)}</td>
                    <td className="num">{inr(month.pfPaise)}</td>
                    <td className="num">{inr(month.ptPaise)}</td>
                    <td className="num">{inr(month.tdsPaise)}</td>
                    <td className="num">{inr(month.otherDeductionPaise)}</td>
                    <td className="num font-medium">{inr(month.deductionPaise)}</td>
                    <td className="num">{month.reimbursementPaise > 0 ? inr(month.reimbursementPaise) : '—'}</td>
                    <td className="num font-semibold">{inr(month.netPaise)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td>Year to date</td>
                  <td className="num">{inr(ytd.grossPaise)}</td>
                  <td className="num">{inr(ytd.pfPaise)}</td>
                  <td className="num">{inr(ytd.ptPaise)}</td>
                  <td className="num">{inr(ytd.tdsPaise)}</td>
                  <td className="num">{inr(ytd.otherDeductionPaise)}</td>
                  <td className="num">{inr(ytd.deductionPaise)}</td>
                  <td className="num">{ytd.reimbursementPaise > 0 ? inr(ytd.reimbursementPaise) : '—'}</td>
                  <td className="num">{inr(ytd.netPaise)}</td>
                </tr>
              </tfoot>
            </table>
          </TableFrame>
        )}
      </Card>

      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Card title="My salary structure" description={structure ? `In force since ${periodLabel(structure.effectiveFrom)}. Amounts are for a full month.` : undefined} padded={false}>
          {structure ? <StructureLines lines={structure.lines} monthly={structure.monthly} /> : <EmptyState title="No salary structure is in force">HR has not added a salary structure for you yet.</EmptyState>}
        </Card>

        <Card title="My details" description="Only the last 4 characters of account and identity numbers are stored.">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3.5 sm:grid-cols-2">
            <Detail label="Employee code">{employee.employeeCode}</Detail>
            <Detail label="Department">{employee.departmentName}</Detail>
            <Detail label="Designation">{employee.designation}</Detail>
            <Detail label="Joining date">{fmtDate(employee.joiningDate)}</Detail>
            <Detail label="Work email" wide>
              {employee.workEmail}
            </Detail>
            <Detail label="Bank">{employee.bankName ?? '—'}</Detail>
            <Detail label="Account number">
              <span className="tnum">{masked(employee.bankAccountLast4)}</span>
            </Detail>
            <Detail label="PAN">
              <span className="tnum">{masked(employee.panLast4)}</span>
            </Detail>
            <Detail label="UAN">
              <span className="tnum">{masked(employee.uanLast4)}</span>
            </Detail>
          </dl>
          <p className="mt-4 border-t border-line pt-3 text-[13px] text-muted">
            Is something not right?{' '}
            <Link to="/my/requests?new=1" className="link">
              Raise a correction request
            </Link>
          </p>
        </Card>
      </div>
    </div>
  );
}

export default function MyPay() {
  useTitle('My pay');
  const [params, setParams] = useSearchParams();
  const year = params.get('fy') ?? '';
  const state = useLoad(
    async (signal) => {
      const [profile, summary] = await Promise.all([api.get<MyProfileResponse>('/me/profile', undefined, signal), api.get<MySummaryResponse>('/me/summary', { financialYear: year }, signal)]);
      return { profile, summary };
    },
    [year],
  );
  const employee = state.data?.profile.employee;

  return (
    <>
      <PageHeader
        title="My pay"
        description={employee ? `${employee.fullName} · ${employee.employeeCode} · ${employee.designation}` : undefined}
        actions={state.data?.summary.latest ? <DownloadButton path={`/payslips/${state.data.summary.latest.id}/pdf`}>Latest payslip (PDF)</DownloadButton> : null}
      />
      <Loadable state={state} rows={8}>
        {(data) => <Summary profile={data.profile} summary={data.summary} onYear={(next) => setParams({ fy: next }, { replace: true })} />}
      </Loadable>
    </>
  );
}