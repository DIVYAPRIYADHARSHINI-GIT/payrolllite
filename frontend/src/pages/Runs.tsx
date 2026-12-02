import { Banknote, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Alert, Button, EmptyState, FormError, Loadable, Modal, PageHeader, RunStatusBadge, SelectField, TableFrame, TextAreaField } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { addMonths, currentPeriod, fmtDateTime, inr, monthRange, periodLabel } from '../lib/format.ts';
import { useAction, useLoad, useTitle } from '../lib/hooks.ts';
import { useUser } from '../lib/session.tsx';
import { toast } from '../lib/toast.ts';
import type { RunDetailResponse, RunListResponse } from '../types.ts';

function StartRunDialog({ existing, onClose, onCreated }: { existing: readonly string[]; onClose: () => void; onCreated: (id: number) => void }) {
  const now = currentPeriod();
  // A run can be started for next month at the latest.
  const months = monthRange(addMonths(now, -11), addMonths(now, 1)).filter((month) => !existing.includes(month));
  const newest = [...existing].sort().at(-1);
  const suggestion = newest ? addMonths(newest, 1) : now;
  const [period, setPeriod] = useState(months.includes(suggestion) ? suggestion : months.includes(now) ? now : (months[0] ?? ''));
  const [notes, setNotes] = useState('');

  const create = useAction(async () => {
    const result = await api.post<RunDetailResponse>('/payroll-runs', { period, notes });
    toast.success(`Started the ${result.run.periodLabel} payroll run.`);
    onCreated(result.run.id);
  });

  return (
    <Modal
      title="Start a payroll run"
      description="The run starts as a draft. Nothing is calculated until you ask for it."
      onClose={onClose}
      busy={create.busy}
      onSubmit={() => void create.run()}
      footer={
        <>
          <Button onClick={onClose} disabled={create.busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={create.busy} disabled={months.length === 0}>
            Start run
          </Button>
        </>
      }
    >
      {months.length === 0 ? (
        <Alert tone="info">Every month of the last year, up to {periodLabel(addMonths(now, 1))}, already has a payroll run.</Alert>
      ) : (
        <div className="space-y-4">
          <FormError error={create.error} shown={['period', 'notes']} />
          <SelectField label="Payroll month" value={period} onChange={(event) => setPeriod(event.target.value)} error={create.error?.fields.period} hint="Each month has one payroll run.">
            {months.map((month) => (
              <option key={month} value={month}>
                {periodLabel(month)}
              </option>
            ))}
          </SelectField>
          <TextAreaField label="Notes" value={notes} onChange={(event) => setNotes(event.target.value)} error={create.error?.fields.notes} maxLength={500} rows={2} optional />
        </div>
      )}
    </Modal>
  );
}

export default function Runs() {
  useTitle('Payroll runs');
  const user = useUser();
  const navigate = useNavigate();
  const state = useLoad((signal) => api.get<RunListResponse>('/payroll-runs', undefined, signal), []);
  const [starting, setStarting] = useState(false);
  const canStart = user.role === 'hr_admin';

  return (
    <>
      <PageHeader
        title="Payroll runs"
        description="One run per month. A run moves from Draft to Preview, Locked, Approved by Finance, and Released."
        actions={
          canStart ? (
            <Button variant="primary" icon={Plus} onClick={() => setStarting(true)} disabled={state.data === null}>
              Start payroll run
            </Button>
          ) : null
        }
      />

      <Loadable state={state} rows={6}>
        {(data) => (
          <div className="card">
            {data.runs.length === 0 ? (
              <EmptyState
                icon={Banknote}
                title="No payroll run yet"
                action={
                  canStart ? (
                    <Button variant="primary" icon={Plus} onClick={() => setStarting(true)}>
                      Start payroll run
                    </Button>
                  ) : undefined
                }
              >
                {canStart ? 'Start the first run to calculate pay for a month.' : 'HR starts a run for each month. It appears here when it exists.'}
              </EmptyState>
            ) : (
              <TableFrame label="Payroll runs">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th scope="col">Month</th>
                      <th scope="col">Stage</th>
                      <th scope="col" className="num">
                        Employees
                      </th>
                      <th scope="col" className="num">
                        Gross pay
                      </th>
                      <th scope="col" className="num">
                        Deductions
                      </th>
                      <th scope="col" className="num">
                        Net pay
                      </th>
                      <th scope="col" className="num">
                        Total cost
                      </th>
                      <th scope="col">Last change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.runs.map((run) => {
                      const calculated = run.status !== 'draft';
                      return (
                        <tr key={run.id}>
                          <td className="whitespace-nowrap">
                            <Link to={`/payroll/${run.id}`} className="link">
                              {run.periodLabel}
                            </Link>
                          </td>
                          <td>
                            <RunStatusBadge status={run.status} />
                          </td>
                          <td className="num">{calculated ? run.employeeCount : '—'}</td>
                          <td className="num">{calculated ? inr(run.grossPaise) : '—'}</td>
                          <td className="num">{calculated ? inr(run.deductionPaise) : '—'}</td>
                          <td className="num font-medium">{calculated ? inr(run.netPaise) : '—'}</td>
                          <td className="num">{calculated ? inr(run.costPaise) : '—'}</td>
                          <td className="tnum whitespace-nowrap text-muted">{fmtDateTime(run.updatedAt)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableFrame>
            )}
          </div>
        )}
      </Loadable>

      {starting && state.data ? <StartRunDialog existing={state.data.runs.map((run) => run.period)} onClose={() => setStarting(false)} onCreated={(id) => navigate(`/payroll/${id}`)} /> : null}
    </>
  );
}