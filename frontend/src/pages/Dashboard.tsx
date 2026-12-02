import { Banknote, Clock, Users, Wallet } from 'lucide-react';
import { Link } from 'react-router';
import { chartColor, Donut, type Series, SeriesKey, StackedMoneyBars } from '../components/charts.tsx';
import { Alert, Card, EmptyState, Loadable, PageHeader, RunStatusBadge, Stat, TableFrame } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { fmtDate, fmtDateTime, inr, periodLabel, RUN_STATUS_LABEL, zoneName } from '../lib/format.ts';
import { useLoad, useTitle } from '../lib/hooks.ts';
import { useUser } from '../lib/session.tsx';
import type { DashboardResponse, Role } from '../types.ts';

const TREND: Series[] = [
  { key: 'netPaise', name: 'Net pay', color: 'var(--chart-1)' },
  { key: 'deductionPaise', name: 'Deductions', color: 'var(--chart-2)' },
];

type Headline = NonNullable<DashboardResponse['headline']>;

function changeText(headline: Headline): string | null {
  if (!headline.previous || headline.changePercent === null) return null;
  const size = Math.abs(headline.changePercent);
  if (size === 0) return `Same as ${headline.previous.label}`;
  return `${size}% ${headline.changePercent > 0 ? 'higher' : 'lower'} than ${headline.previous.label}`;
}

const people = (count: number): string => (count === 1 ? '1 employee' : `${count} employees`);

function Content({ data, role }: { data: DashboardResponse; role: Role }) {
  const { headline, headcount } = data;
  const pending = data.pendingApprovals;
  const notFinal = data.trend.filter((month) => month.status !== 'released');
  const moved = [headcount.joinedThisMonth > 0 ? `${headcount.joinedThisMonth} joined this month` : null, headcount.exitedThisMonth > 0 ? `${headcount.exitedThisMonth} left this month` : null].filter(Boolean);

  return (
    <div className="space-y-6">
      {headline && !headline.isCurrentMonth ? (
        <Alert tone="info">
          The {periodLabel(data.currentPeriod)} payroll has not been calculated yet, so the figures below are for {headline.label}, the latest calculated month.
        </Alert>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label={headline ? (headline.isCurrentMonth ? 'Total payroll cost this month' : `Total payroll cost, ${headline.label}`) : 'Total payroll cost'}
          icon={Banknote}
          value={headline ? inr(headline.costPaise) : '—'}
          detail={
            headline ? (
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <RunStatusBadge status={headline.status} />
                {changeText(headline)}
              </span>
            ) : (
              'No payroll has been calculated yet.'
            )
          }
        />
        <Stat label={headline ? `Net pay, ${headline.label}` : 'Net pay'} icon={Wallet} value={headline ? inr(headline.netPaise) : '—'} detail={headline ? `${people(headline.employeeCount)} paid, deductions ${inr(headline.deductionPaise)}` : null} />
        <Stat
          label="Headcount"
          icon={Users}
          value={headcount.active}
          detail={
            <>
              Active employees. {headcount.inactive} inactive, {headcount.exited} exited.
              {moved.length > 0 ? <span className="block">{moved.join(', ')}.</span> : null}
            </>
          }
        />
        <Stat
          label="Pending approvals"
          icon={Clock}
          value={pending.length}
          detail={pending.length === 0 ? 'Nothing is waiting for Finance.' : pending.length === 1 ? 'One payroll run is waiting for Finance.' : `${pending.length} payroll runs are waiting for Finance.`}
        />
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card title="Cost trend" description="Total payroll cost per month: net pay plus deductions.">
          {data.trend.length === 0 ? (
            <EmptyState title="No payroll has been calculated yet">The trend appears once the first payroll run is calculated.</EmptyState>
          ) : (
            <div className="space-y-4">
              <StackedMoneyBars data={data.trend.map((month) => ({ label: month.label, netPaise: month.netPaise, deductionPaise: month.deductionPaise }))} series={TREND} label="Bar chart of the total payroll cost per month" />
              <SeriesKey series={TREND} />
              <TableFrame label="Cost trend figures" className="rounded-lg border border-line">
                <table className="tbl tbl-compact">
                  <thead>
                    <tr>
                      <th scope="col">Month</th>
                      <th scope="col" className="num">
                        Employees
                      </th>
                      <th scope="col" className="num">
                        Net pay
                      </th>
                      <th scope="col" className="num">
                        Deductions
                      </th>
                      <th scope="col" className="num">
                        Total cost
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...data.trend].reverse().map((month) => (
                      <tr key={month.period}>
                        <td className="whitespace-nowrap">
                          <span className="font-medium">{month.label}</span>
                          {month.status !== 'released' ? <span className="text-subtle"> ({RUN_STATUS_LABEL[month.status].toLowerCase()})</span> : null}
                        </td>
                        <td className="num">{month.employeeCount}</td>
                        <td className="num">{inr(month.netPaise)}</td>
                        <td className="num">{inr(month.deductionPaise)}</td>
                        <td className="num font-medium">{inr(month.costPaise)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableFrame>
              {notFinal.length > 0 ? <p className="text-xs text-subtle">Months that are not released yet can still change.</p> : null}
            </div>
          )}
        </Card>

        <Card title="Department split" description={headline ? `Share of the ${headline.label} payroll cost.` : undefined}>
          {data.departmentSplit.length === 0 ? (
            <EmptyState title="Nothing to show yet">The split appears once a payroll run is calculated.</EmptyState>
          ) : (
            <div className="space-y-4">
              <Donut data={data.departmentSplit.map((item, index) => ({ name: item.departmentName, value: item.costPaise, color: chartColor(index) }))} label="Donut chart of the payroll cost by department" />
              <ul className="space-y-2.5 text-[13px]">
                {data.departmentSplit.map((item, index) => (
                  <li key={item.departmentName} className="flex items-center gap-2">
                    <span className="size-2.5 shrink-0 rounded-sm" style={{ background: chartColor(index) }} aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{item.departmentName}</span>
                      <span className="block text-xs text-subtle">{people(item.employeeCount)}</span>
                    </span>
                    <span className="tnum whitespace-nowrap">{inr(item.costPaise)}</span>
                    <span className="tnum w-12 text-right text-subtle">{item.sharePercent}%</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-2">
        <div className="space-y-6">
          <Card title="Pending approvals" description="Locked payroll runs waiting for Finance.">
            {pending.length === 0 ? (
              <p className="text-[13px] text-muted">No payroll run is waiting for approval.</p>
            ) : (
              <ul className="divide-y divide-line">
                {pending.map((run) => (
                  <li key={run.runId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
                    <div className="min-w-0 text-[13px]">
                      <p className="text-sm font-semibold">{run.label}</p>
                      <p className="tnum text-muted">
                        {people(run.employeeCount)}, net pay {inr(run.netPaise)}
                      </p>
                      <p className="text-subtle">
                        Locked{run.lockedByName ? ` by ${run.lockedByName}` : ''}
                        {run.lockedAt ? ` on ${fmtDateTime(run.lockedAt)} ${zoneName()}` : ''}
                      </p>
                    </div>
                    <Link to={`/payroll/${run.runId}`} className={role === 'finance' ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}>
                      {role === 'finance' ? 'Review and approve' : 'Open run'}
                      <span className="sr-only">: {run.label}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="Work in progress" description="Runs that are being prepared, or approved and not yet released.">
            {data.workInProgress.length === 0 ? (
              <p className="text-[13px] text-muted">No other payroll run is in progress.</p>
            ) : (
              <ul className="space-y-2">
                {data.workInProgress.map((run) => (
                  <li key={run.runId} className="flex items-center justify-between gap-3">
                    <Link to={`/payroll/${run.runId}`} className="link text-sm">
                      {run.label}
                    </Link>
                    <RunStatusBadge status={run.status} />
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-4 border-t border-line pt-3 text-[13px] text-muted">
              {data.openRequests === 0 ? 'No correction request needs attention.' : data.openRequests === 1 ? '1 correction request from an employee needs attention.' : `${data.openRequests} correction requests from employees need attention.`}{' '}
              {role === 'hr_admin' && data.openRequests > 0 ? (
                <Link to="/requests" className="link">
                  Open requests
                </Link>
              ) : null}
            </p>
          </Card>
        </div>

        <Card
          title="Recent activity"
          actions={
            <Link to="/audit" className="link text-[13px]">
              Full audit log
            </Link>
          }
        >
          {data.recentActivity.length === 0 ? (
            <p className="text-[13px] text-muted">Nothing has been recorded yet.</p>
          ) : (
            <ul className="space-y-3.5">
              {data.recentActivity.map((entry) => (
                <li key={entry.id} className="text-[13px]">
                  <p className="break-words">{entry.summary}</p>
                  <p className="text-subtle">
                    {entry.userName} · {fmtDateTime(entry.occurredAt)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

export default function Dashboard() {
  useTitle('Dashboard');
  const user = useUser();
  const state = useLoad((signal) => api.get<DashboardResponse>('/dashboard', undefined, signal), []);
  return (
    <>
      <PageHeader title="Dashboard" description={state.data ? `Payroll at a glance on ${fmtDate(state.data.today)}.` : 'Payroll at a glance.'} />
      <Loadable state={state} rows={8}>
        {(data) => <Content data={data} role={user.role} />}
      </Loadable>
    </>
  );
}