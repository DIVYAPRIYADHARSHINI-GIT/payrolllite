import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router';
import { EmployeeFormDialog } from '../components/EmployeeForm.tsx';
import { StructureEditorDialog } from '../components/StructureEditor.tsx';
import { StructureLines } from '../components/StructureLines.tsx';
import { Alert, Badge, Button, Card, ConfirmDialog, Detail, EmployeeStatusBadge, EmptyState, Loadable, PageHeader } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { fmtDate, fmtDateTime, inr, masked, periodLabel } from '../lib/format.ts';
import { useAction, useLoad, useTitle } from '../lib/hooks.ts';
import { useUser } from '../lib/session.tsx';
import { toast } from '../lib/toast.ts';
import type { EmployeeDto, SalaryStructureDto, StructureHistoryResponse } from '../types.ts';

type Data = { employee: EmployeeDto; history: StructureHistoryResponse };

const GENDER: Record<string, string> = { female: 'Female', male: 'Male', other: 'Other' };

function Content({ data, canEdit, reload }: { data: Data; canEdit: boolean; reload: () => void }) {
  const { employee, history } = data;
  const [editing, setEditing] = useState(false);
  const [revising, setRevising] = useState(false);
  const [deleting, setDeleting] = useState<SalaryStructureDto | null>(null);
  const latest = history.revisions[0] ?? null;
  const current = history.current;
  // A revision that starts in a later month is saved but not in force yet.
  const upcoming = latest && latest.id !== current?.id ? latest : null;

  const remove = useAction(async (revision: SalaryStructureDto) => {
    await api.del(`/employees/${employee.id}/salary-structure/${revision.id}`);
    toast.success(`Deleted salary revision ${revision.revisionNo}.`);
    setDeleting(null);
    reload();
  });

  return (
    <>
      <PageHeader
        back={{ to: '/employees', label: 'Employees' }}
        title={employee.fullName}
        badge={<EmployeeStatusBadge status={employee.status} />}
        description={`${employee.employeeCode} · ${employee.designation} · ${employee.departmentName}`}
        actions={
          canEdit ? (
            <Button icon={Pencil} onClick={() => setEditing(true)}>
              Edit details
            </Button>
          ) : null
        }
      />

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="space-y-6">
          <Card title="Job and personal details">
            <dl className="grid grid-cols-1 gap-x-6 gap-y-3.5 sm:grid-cols-2">
              <Detail label="Work email" wide>
                {employee.workEmail}
              </Detail>
              <Detail label="Phone">{employee.phone ?? '—'}</Detail>
              <Detail label="Department">{employee.departmentName}</Detail>
              <Detail label="Designation">{employee.designation}</Detail>
              <Detail label="Joining date">{fmtDate(employee.joiningDate)}</Detail>
              <Detail label="Exit date">{fmtDate(employee.exitDate)}</Detail>
              <Detail label="Date of birth">{fmtDate(employee.dateOfBirth)}</Detail>
              <Detail label="Gender">{employee.gender ? (GENDER[employee.gender] ?? employee.gender) : '—'}</Detail>
              <Detail label="Location">{employee.location ?? '—'}</Detail>
              <Detail label="PayrollLite login">{employee.hasLogin ? 'Yes' : 'No login yet'}</Detail>
            </dl>
          </Card>

          <Card title="Bank and identity" description="Only the last 4 characters of each number are stored.">
            <dl className="grid grid-cols-1 gap-x-6 gap-y-3.5 sm:grid-cols-2">
              <Detail label="Bank">{employee.bankName ?? '—'}</Detail>
              <Detail label="IFSC code">{employee.bankIfsc ?? '—'}</Detail>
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
          </Card>
        </div>

        <div className="space-y-6">
          <Card
            title="Salary structure"
            description={current ? `Revision ${current.revisionNo}, in force since ${periodLabel(current.effectiveFrom)}.` : undefined}
            actions={
              canEdit ? (
                <Button size="sm" variant="primary" icon={Plus} onClick={() => setRevising(true)}>
                  {latest ? 'Add revision' : 'Add salary structure'}
                </Button>
              ) : null
            }
            padded={false}
          >
            {current ? (
              <>
                <dl className="tnum grid grid-cols-1 gap-x-6 gap-y-2 border-b border-line px-4 py-4 sm:grid-cols-3 sm:px-5">
                  <Detail label="Monthly gross">{inr(current.monthly.grossPaise)}</Detail>
                  <Detail label="Monthly deductions">{inr(current.monthly.deductionPaise)}</Detail>
                  <Detail label="Monthly net pay">{inr(current.monthly.netPaise)}</Detail>
                </dl>
                <StructureLines lines={current.lines} monthly={current.monthly} />
              </>
            ) : (
              <EmptyState title="No salary structure in force">{latest ? `The first revision starts in ${periodLabel(latest.effectiveFrom)}.` : `${employee.fullName} is skipped in payroll runs until a salary structure is added.`}</EmptyState>
            )}
            {upcoming ? (
              <div className="border-t border-line p-4 sm:px-5">
                <Alert tone="info">
                  Revision {upcoming.revisionNo} starts in {periodLabel(upcoming.effectiveFrom)}: gross {inr(upcoming.monthly.grossPaise)} a month.
                </Alert>
              </div>
            ) : null}
          </Card>

          <Card title="Revision history" description="Newest first. A revision is never edited; a change is a new revision.">
            {history.revisions.length === 0 ? (
              <p className="text-[13px] text-muted">No salary revision has been added yet.</p>
            ) : (
              <ol className="space-y-3">
                {history.revisions.map((revision) => (
                  <li key={revision.id} className="rounded-lg border border-line p-3.5">
                    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                          Revision {revision.revisionNo}, from {periodLabel(revision.effectiveFrom)}
                          {revision.isCurrent ? <Badge tone="success">In force</Badge> : null}
                          {revision.id === upcoming?.id ? <Badge tone="info">Upcoming</Badge> : null}
                        </p>
                        <p className="mt-0.5 text-[13px] break-words text-muted">{revision.reason}</p>
                        <p className="text-xs text-subtle">
                          Added {fmtDateTime(revision.createdAt)}
                          {revision.createdByName ? ` by ${revision.createdByName}` : ''}
                        </p>
                      </div>
                      <div className="tnum text-[13px] sm:text-right">
                        <p className="font-semibold">{inr(revision.monthly.grossPaise)} gross</p>
                        <p className="text-muted">{inr(revision.monthly.netPaise)} net</p>
                      </div>
                    </div>
                    <details className="mt-2">
                      <summary className="link cursor-pointer text-[13px]">Show components</summary>
                      <div className="mt-2 rounded-lg border border-line">
                        <StructureLines lines={revision.lines} monthly={revision.monthly} />
                      </div>
                    </details>
                    {canEdit && revision.id === latest?.id ? (
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <Button size="sm" icon={Trash2} disabled={!revision.canDelete} onClick={() => setDeleting(revision)}>
                          Delete this revision
                        </Button>
                        {revision.canDelete ? null : <p className="text-xs text-subtle">It cannot be deleted: a locked, approved or released payroll already uses it.</p>}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
      </div>

      {editing ? (
        <EmployeeFormDialog
          employee={employee}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            reload();
          }}
        />
      ) : null}
      {revising ? (
        <StructureEditorDialog
          employee={employee}
          latest={latest}
          onClose={() => setRevising(false)}
          onSaved={() => {
            setRevising(false);
            reload();
          }}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          title={`Delete revision ${deleting.revisionNo}?`}
          confirmLabel="Delete revision"
          danger
          busy={remove.busy}
          error={remove.error}
          onConfirm={() => void remove.run(deleting)}
          onClose={() => {
            setDeleting(null);
            remove.clear();
          }}
        >
          <p>
            This removes the revision that starts in {periodLabel(deleting.effectiveFrom)} ({inr(deleting.monthly.grossPaise)} gross a month). The revision before it applies again.
          </p>
          <p>A payroll preview that was calculated from it goes back to Draft.</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

export default function EmployeeDetail() {
  const { id } = useParams();
  const user = useUser();
  const state = useLoad(
    async (signal) => {
      const [employee, history] = await Promise.all([api.get<{ employee: EmployeeDto }>(`/employees/${id}`, undefined, signal), api.get<StructureHistoryResponse>(`/employees/${id}/salary-structure`, undefined, signal)]);
      return { employee: employee.employee, history } satisfies Data;
    },
    [id],
  );
  useTitle(state.data?.employee.fullName ?? 'Employee');

  return (
    <Loadable state={state} rows={8} header={<PageHeader back={{ to: '/employees', label: 'Employees' }} title="Employee" />}>
      {(data) => <Content data={data} canEdit={user.role === 'hr_admin'} reload={state.reload} />}
    </Loadable>
  );
}