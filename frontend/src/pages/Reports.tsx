import { FileSpreadsheet, FileText } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { DownloadButton } from '../components/DownloadButton.tsx';
import { Alert, cx, EmptyState, Loadable, PageHeader, TableFrame } from '../components/ui.tsx';
import { api, type Query } from '../lib/api.ts';
import { fmtDateTime, fmtDays, inr, monthRange, periodLabel, RUN_STATUS_LABEL, zoneName } from '../lib/format.ts';
import { useLoad, useTitle } from '../lib/hooks.ts';
import type { ReportColumn, ReportDto, ReportKey, ReportOptions, ReportRow, ReportStage } from '../types.ts';

const REPORTS: readonly { key: ReportKey; label: string; description: string }[] = [
  { key: 'salary-register', label: 'Salary register', description: 'Everyone paid in one month, with earnings, deductions and net pay.' },
  { key: 'department-cost', label: 'Department-wise cost', description: 'Payroll cost of each department over a period.' },
  { key: 'statutory-summary', label: 'PF and professional tax summary', description: 'Provident fund, professional tax and TDS, by month or by employee.' },
  { key: 'ytd-earnings', label: 'Year-to-date earnings', description: 'Earnings and deductions of each employee over a period.' },
];

const STAGES: readonly { value: ReportStage; label: string }[] = [
  { value: 'released', label: 'Released runs only' },
  { value: 'approved', label: 'Approved and released runs' },
  { value: 'all', label: 'Every calculated run, including previews' },
];

function cell(value: string | number | null | undefined, column: ReportColumn) {
  if (value === null || value === undefined || value === '') return <span className="text-subtle">—</span>;
  if (typeof value !== 'number') return value;
  switch (column.type) {
    case 'money':
      return inr(value);
    case 'days':
      return fmtDays(value);
    case 'percent':
      return (
        <span className="inline-flex items-center justify-end gap-2">
          <span className="hidden h-1.5 w-20 overflow-hidden rounded-full bg-sunken sm:block" aria-hidden>
            <span className="block h-full rounded-full bg-accent-solid" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
          </span>
          {value}%
        </span>
      );
    default:
      return String(value);
  }
}

const isNumeric = (column: ReportColumn): boolean => column.type !== 'text';

function ReportTable({ report }: { report: ReportDto }) {
  const row = (data: ReportRow, key: string | number, footer = false) => (
    <tr key={key}>
      {report.columns.map((column, index) => {
        const content = cell(data[column.key], column);
        // Cells stay on one line, so every row has the same height; a wide report scrolls sideways in its frame.
        const className = cx('whitespace-nowrap', isNumeric(column) && 'num', index === 0 && 'font-medium');
        // The first cell of a row names it, for screen readers.
        return index === 0 && !footer ? (
          <th key={column.key} scope="row" className={cx(className, '!border-b !border-line !bg-transparent !text-[13px] !text-ink')}>
            {content}
          </th>
        ) : (
          <td key={column.key} className={className}>
            {content}
          </td>
        );
      })}
    </tr>
  );

  return (
    <TableFrame label={report.title}>
      <table className="tbl tbl-compact">
        <thead>
          <tr>
            {report.columns.map((column) => (
              <th key={column.key} scope="col" className={isNumeric(column) ? 'num' : undefined}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{report.rows.map((data, index) => row(data, index))}</tbody>
        {report.totals && report.rows.length > 0 ? <tfoot>{row(report.totals, 'totals', true)}</tfoot> : null}
      </table>
    </TableFrame>
  );
}

export default function Reports() {
  useTitle('Reports');
  const [params, setParams] = useSearchParams();
  const options = useLoad((signal) => api.get<ReportOptions>('/reports/options', undefined, signal), []);

  // The filters live in the address, so a report can be bookmarked or shared.
  const key: ReportKey = REPORTS.find((item) => item.key === params.get('report'))?.key ?? 'salary-register';
  const stage: ReportStage = STAGES.find((item) => item.value === params.get('stage'))?.value ?? 'released';
  const departmentId = params.get('department') ?? '';
  const period = params.get('month') ?? '';
  const mode = params.get('range') === 'months' ? 'months' : 'year';
  const financialYear = params.get('fy') ?? '';
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const view = params.get('view') === 'employee' ? 'employee' : 'month';
  const employeeId = params.get('employee') ?? '';

  function update(changes: Record<string, string | null>): void {
    const next = new URLSearchParams(params);
    for (const [name, value] of Object.entries(changes)) {
      if (value === null || value === '') next.delete(name);
      else next.set(name, value);
    }
    setParams(next, { replace: true });
  }

  const ranged = key !== 'salary-register';
  const query: Query = { stage, departmentId };
  if (!ranged) query.period = period;
  else if (mode === 'months') {
    query.from = from;
    query.to = to;
  } else query.financialYear = financialYear;
  if (key === 'statutory-summary') query.view = view;
  if (key === 'ytd-earnings') query.employeeId = employeeId;
  const signature = JSON.stringify(query);

  const report = useLoad((signal) => api.get<{ report: ReportDto }>(`/reports/${key}`, query, signal), [key, signature]);

  const periods = options.data?.periods ?? [];
  const sorted = periods.map((item) => item.period).sort();
  const months = sorted.length > 0 ? monthRange(sorted[0] ?? '', sorted[sorted.length - 1] ?? '') : [];
  const current = REPORTS.find((item) => item.key === key);

  return (
    <>
      <PageHeader title="Reports" description="Payroll reports with filters. Each one can be downloaded as CSV or PDF with the same rows that are on screen." />

      <div className="space-y-6">
        <nav aria-label="Reports" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {REPORTS.map((item) => {
            const active = item.key === key;
            return (
              <button
                key={item.key}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => update({ report: item.key })}
                className={cx('card p-4 text-left', active ? 'border-accent bg-accent-soft' : 'hover:bg-hover')}
              >
                <span className={cx('block text-sm font-semibold', active ? 'text-accent-ink' : 'text-ink')}>{item.label}</span>
                <span className={cx('mt-0.5 block text-[13px]', active ? 'text-accent-ink' : 'text-muted')}>{item.description}</span>
              </button>
            );
          })}
        </nav>

        <section className="card" aria-label="Filters">
          <div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5 xl:grid-cols-4">
            {ranged ? (
              <>
                <label className="block min-w-0">
                  <span className="field-label">Period</span>
                  <select className="input" value={mode} onChange={(event) => update({ range: event.target.value === 'months' ? 'months' : null })}>
                    <option value="year">A financial year</option>
                    <option value="months">Chosen months</option>
                  </select>
                </label>
                {mode === 'year' ? (
                  <label className="block min-w-0">
                    <span className="field-label">Financial year</span>
                    <select className="input" value={financialYear} onChange={(event) => update({ fy: event.target.value })}>
                      <option value="">Latest with payroll</option>
                      {(options.data?.financialYears ?? []).map((year) => (
                        <option key={year.year} value={year.year}>
                          {year.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <>
                    <label className="block min-w-0">
                      <span className="field-label">From month</span>
                      <select className="input" value={from} onChange={(event) => update({ from: event.target.value })}>
                        <option value="">{to ? 'Same as the last month' : 'Choose…'}</option>
                        {months.map((month) => (
                          <option key={month} value={month}>
                            {periodLabel(month)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block min-w-0">
                      <span className="field-label">To month</span>
                      <select className="input" value={to} onChange={(event) => update({ to: event.target.value })}>
                        <option value="">{from ? 'Same as the first month' : 'Choose…'}</option>
                        {months.map((month) => (
                          <option key={month} value={month}>
                            {periodLabel(month)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}
              </>
            ) : (
              <label className="block min-w-0">
                <span className="field-label">Month</span>
                <select className="input" value={period} onChange={(event) => update({ month: event.target.value })}>
                  <option value="">Latest month</option>
                  {periods.map((item) => (
                    <option key={item.period} value={item.period}>
                      {item.label}
                      {item.status === 'released' ? '' : ` (${RUN_STATUS_LABEL[item.status].toLowerCase()})`}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="block min-w-0">
              <span className="field-label">Department</span>
              <select className="input" value={departmentId} onChange={(event) => update({ department: event.target.value })}>
                <option value="">All departments</option>
                {(options.data?.departments ?? []).map((department) => (
                  <option key={department.id} value={department.id}>
                    {department.name}
                  </option>
                ))}
              </select>
            </label>

            {key === 'ytd-earnings' ? (
              <label className="block min-w-0">
                <span className="field-label">Employee</span>
                <select className="input" value={employeeId} onChange={(event) => update({ employee: event.target.value })}>
                  <option value="">All employees</option>
                  {(options.data?.employees ?? []).map((employee) => (
                    <option key={employee.id} value={employee.id}>
                      {employee.employeeCode} {employee.fullName}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            {key === 'statutory-summary' ? (
              <label className="block min-w-0">
                <span className="field-label">Rows</span>
                <select className="input" value={view} onChange={(event) => update({ view: event.target.value === 'employee' ? 'employee' : null })}>
                  <option value="month">One row per month</option>
                  <option value="employee">One row per employee</option>
                </select>
              </label>
            ) : null}

            <label className="block min-w-0">
              <span className="field-label">Payroll runs included</span>
              <select className="input" value={stage} onChange={(event) => update({ stage: event.target.value === 'released' ? null : event.target.value })}>
                {STAGES.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {options.error ? (
            <div className="border-t border-line p-4 sm:px-5">
              <Alert tone="warning">The filter choices could not be loaded: {options.error.message}</Alert>
            </div>
          ) : null}
        </section>

        <Loadable state={report} rows={8}>
          {({ report: data }) => (
            <section className="card" aria-label={data.title}>
              <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 border-b border-line px-4 py-3.5 sm:px-5">
                <div className="min-w-0">
                  <h2 className="text-base font-semibold">{data.title}</h2>
                  <p className="text-[13px] text-muted">{data.subtitle}</p>
                  <p className="mt-1 text-xs text-subtle">
                    {data.filters
                      .filter((filter) => filter.label !== 'Period')
                      .map((filter) => `${filter.label}: ${filter.value}`)
                      .join(' · ')}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <DownloadButton path={`/reports/${key}/export`} query={{ ...query, format: 'csv' }} icon={FileSpreadsheet} label={`Download ${current?.label ?? 'report'} as CSV`}>
                    CSV
                  </DownloadButton>
                  <DownloadButton path={`/reports/${key}/export`} query={{ ...query, format: 'pdf' }} icon={FileText} label={`Download ${current?.label ?? 'report'} as PDF`}>
                    PDF
                  </DownloadButton>
                </div>
              </header>

              {data.rows.length === 0 ? <EmptyState title="No figures for these filters">{data.notes[0] ?? 'Try another period, department or stage.'}</EmptyState> : <ReportTable report={data} />}

              <footer className="space-y-1 border-t border-line px-4 py-3 text-xs text-subtle sm:px-5">
                {data.rows.length > 0 ? data.notes.map((note, index) => <p key={index}>{note}</p>) : null}
                <p>
                  {data.rows.length === 1 ? '1 row' : `${data.rows.length} rows`}. Generated on {fmtDateTime(data.generatedAt)} {zoneName()}.
                </p>
              </footer>
            </section>
          )}
        </Loadable>
      </div>
    </>
  );
}