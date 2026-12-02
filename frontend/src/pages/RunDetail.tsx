// One payroll run: its stage, its figures, and everything that can be done with it.
import { BadgeCheck, Calculator, Check, Lock, LockOpen, RotateCcw, Send, Trash2, Undo2 } from 'lucide-react';
import { useCallback, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { AdjustmentsTab } from '../components/run/AdjustmentsTab.tsx';
import { AttendanceTab } from '../components/run/AttendanceTab.tsx';
import { PayslipsTab } from '../components/run/PayslipsTab.tsx';
import { Alert, Button, Card, ConfirmDialog, cx, Loadable, PageHeader, ReasonDialog, RunStatusBadge, Tabs } from '../components/ui.tsx';
import { api, toApiError } from '../lib/api.ts';
import { fmtDateTime, inr, RUN_EVENT_LABEL, RUN_STATUS_LABEL, zoneName } from '../lib/format.ts';
import { useAction, useLoad, useTitle } from '../lib/hooks.ts';
import { useUser } from '../lib/session.tsx';
import { toast } from '../lib/toast.ts';
import type { Role, RunDetailResponse, RunDto, RunStatus, RunWarning } from '../types.ts';

const STAGES: readonly RunStatus[] = ['draft', 'preview', 'locked', 'approved', 'released'];
const STAGE_HINT: Record<RunStatus, string> = {
  draft: 'Being prepared',
  preview: 'Calculated, in review',
  locked: 'Waiting for Finance',
  approved: 'Ready to release',
  released: 'Payslips are out',
};

type Step = 'calculate' | 'lock' | 'unlock' | 'sendBack' | 'approve' | 'reopen' | 'release';
type DialogKind = Exclude<Step, 'calculate'> | 'remove';
const STEP_PATH: Record<Step, string> = { calculate: 'calculate', lock: 'lock', unlock: 'unlock', sendBack: 'send-back', approve: 'approve', reopen: 'reopen', release: 'release' };

const people = (count: number): string => (count === 1 ? '1 employee' : `${count} employees`);

function doneMessage(step: Step, run: RunDto): string {
  switch (step) {
    case 'calculate':
      return `Calculated the ${run.periodLabel} payroll: ${people(run.employeeCount)}, net pay ${inr(run.netPaise)}.`;
    case 'lock':
      return `Locked the ${run.periodLabel} payroll. It is now waiting for Finance.`;
    case 'unlock':
      return `Unlocked the ${run.periodLabel} payroll. It is back in Preview.`;
    case 'sendBack':
      return `Sent the ${run.periodLabel} payroll back to HR.`;
    case 'approve':
      return `Approved the ${run.periodLabel} payroll.`;
    case 'reopen':
      return `Reopened the ${run.periodLabel} payroll. It is back in Preview.`;
    case 'release':
      return `Released the ${run.periodLabel} payslips to ${people(run.employeeCount)}.`;
  }
}

function nextStep(run: RunDto, role: Role): string {
  const hr = role === 'hr_admin';
  switch (run.status) {
    case 'draft':
      return hr ? 'Enter attendance and adjustments, then calculate the payroll to see every payslip.' : 'HR is preparing this run. There are no figures yet.';
    case 'preview':
      return hr ? 'Check the payslips. When they are right, lock the run to send it to Finance for approval.' : 'HR is still checking this preview, so the figures can change.';
    case 'locked':
      return hr ? 'Waiting for Finance to approve. If something has to change, unlock the run and give the reason.' : 'Check the figures, then approve the run, or send it back to HR with the reason.';
    case 'approved':
      return hr ? 'Approved by Finance. Release the payslips to make them visible to employees.' : 'Approved. HR releases the payslips next. If something is wrong, reopen the run and give the reason.';
    case 'released':
      return `Released${run.releasedAt ? ` on ${fmtDateTime(run.releasedAt)} ${zoneName()}` : ''}. Employees can see and download their payslips. A released run is final.`;
  }
}

function Stages({ status }: { status: RunStatus }) {
  const at = STAGES.indexOf(status);
  return (
    <ol className="grid gap-2 sm:grid-cols-5" aria-label="Stages of this payroll run">
      {STAGES.map((stage, index) => {
        const done = index < at || status === 'released';
        const current = index === at && status !== 'released';
        return (
          <li key={stage} aria-current={index === at ? 'step' : undefined} className={cx('flex items-center gap-2.5 rounded-lg border px-3 py-2', current ? 'border-accent bg-accent-soft' : 'border-line bg-surface')}>
            <span
              className={cx('flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold', done ? 'bg-success text-surface' : current ? 'bg-accent-solid text-on-accent' : 'bg-sunken text-subtle')}
              aria-hidden
            >
              {done ? <Check className="size-3.5" /> : index + 1}
            </span>
            <span className="min-w-0">
              <span className={cx('block text-[13px] font-semibold', current ? 'text-accent-ink' : done ? 'text-ink' : 'text-muted')}>
                {RUN_STATUS_LABEL[stage]}
                <span className="sr-only">{done ? ' (done)' : current ? ' (current stage)' : ' (not reached)'}</span>
              </span>
              <span className={cx('block text-xs', current ? 'text-accent-ink' : 'text-subtle')}>{STAGE_HINT[stage]}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Figure({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-subtle">{label}</dt>
      <dd className={cx('tnum mt-0.5 break-words', strong ? 'text-lg font-semibold' : 'text-sm font-medium')}>{value}</dd>
    </div>
  );
}

type TabId = 'payslips' | 'attendance' | 'adjustments' | 'history';
const TAB_IDS: readonly TabId[] = ['payslips', 'attendance', 'adjustments', 'history'];

function Content({ data, role, setData, reload }: { data: RunDetailResponse; role: Role; setData: (next: RunDetailResponse) => void; reload: () => void }) {
  const { run, events, actions } = data;
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [stamp, setStamp] = useState(0);
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const [dirty, setDirty] = useState(false);
  const base = `/payroll-runs/${run.id}`;
  const calculated = run.status !== 'draft';

  const refresh = useCallback(() => {
    reload();
    setStamp((value) => value + 1);
  }, [reload]);

  const step = useAction(async (kind: Step, reason?: string) => {
    try {
      // Lock, approve and release name the version on screen, so figures that changed meanwhile are never confirmed unseen.
      const body = kind === 'calculate' ? {} : kind === 'lock' || kind === 'approve' || kind === 'release' ? { expectedVersion: run.version } : { reason };
      const next = await api.post<RunDetailResponse>(`${base}/${STEP_PATH[kind]}`, body);
      setData(next);
      setStamp((value) => value + 1);
      setDialog(null);
      toast.success(doneMessage(kind, next.run));
    } catch (error) {
      // 409: the run changed or is in another stage now. Show the latest before anything else.
      if (toApiError(error).status === 409) refresh();
      throw error;
    }
  });

  const remove = useAction(async () => {
    try {
      await api.del(base);
    } catch (error) {
      if (toApiError(error).status === 409) refresh();
      throw error;
    }
    toast.success(`Deleted the ${run.periodLabel} payroll run.`);
    navigate('/payroll');
  });

  function open(kind: DialogKind): void {
    step.clear();
    remove.clear();
    setDialog(kind);
  }
  const close = (): void => setDialog(null);

  const asked = params.get('tab');
  const tab: TabId = TAB_IDS.find((item) => item === asked) ?? (run.status === 'draft' ? 'attendance' : 'payslips');
  const blocked = step.error?.code === 'calculation_blocked' || step.error?.code === 'preview_outdated' ? ((step.error.details as { errors?: RunWarning[] } | undefined)?.errors ?? []) : [];
  const figures = `${people(run.employeeCount)}, net pay ${inr(run.netPaise)}, total cost ${inr(run.costPaise)}`;
  const hasActions = Object.values(actions).some(Boolean);

  return (
    <>
      <PageHeader back={{ to: '/payroll', label: 'Payroll runs' }} title={`${run.periodLabel} payroll`} badge={<RunStatusBadge status={run.status} />} description={run.notes ?? undefined} />

      <div className="space-y-6">
        <Stages status={run.status} />

        <section className="card" aria-label="Summary and next step">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 p-4 sm:grid-cols-3 sm:p-5 xl:grid-cols-6">
            <Figure label="Net pay" value={calculated ? inr(run.netPaise) : '—'} strong />
            <Figure label="Total cost" value={calculated ? inr(run.costPaise) : '—'} strong />
            <Figure label="Employees paid" value={calculated ? String(run.employeeCount) : '—'} />
            <Figure label="Gross pay" value={calculated ? inr(run.grossPaise) : '—'} />
            <Figure label="Deductions" value={calculated ? inr(run.deductionPaise) : '—'} />
            <Figure label="Reimbursements" value={calculated ? inr(run.reimbursementPaise) : '—'} />
          </dl>

          <div className="space-y-3 border-t border-line p-4 sm:px-5">
            <p className="text-sm">
              <span className="font-semibold">Next step: </span>
              <span className="text-muted">{nextStep(run, role)}</span>
            </p>
            {dirty && (actions.calculate || actions.lock) ? <Alert tone="warning">You have unsaved attendance changes. Save or discard them on the Attendance tab before calculating or locking.</Alert> : null}
            {step.error && dialog === null ? (
              <Alert tone="danger" title={step.error.code === 'calculation_blocked' ? 'The payroll was not calculated, and nothing was changed' : undefined}>
                {blocked.length > 0 ? (
                  <ul className="list-disc space-y-0.5 pl-4">
                    {blocked.map((problem, index) => (
                      <li key={index}>
                        <span className="font-semibold">
                          {problem.employeeCode} {problem.employeeName}:
                        </span>{' '}
                        {problem.message}
                      </li>
                    ))}
                  </ul>
                ) : (
                  step.error.message
                )}
              </Alert>
            ) : null}
            {hasActions ? (
              <div className="flex flex-wrap gap-2">
                {actions.calculate ? (
                  <Button variant={run.status === 'draft' ? 'primary' : 'secondary'} icon={Calculator} busy={step.busy && dialog === null} disabled={dirty} onClick={() => void step.run('calculate')}>
                    {run.status === 'draft' ? 'Calculate payroll' : 'Calculate again'}
                  </Button>
                ) : null}
                {actions.lock ? (
                  <Button variant="primary" icon={Lock} disabled={dirty || step.busy} onClick={() => open('lock')}>
                    Lock for approval
                  </Button>
                ) : null}
                {actions.approve ? (
                  <Button variant="primary" icon={BadgeCheck} onClick={() => open('approve')}>
                    Approve
                  </Button>
                ) : null}
                {actions.release ? (
                  <Button variant="primary" icon={Send} onClick={() => open('release')}>
                    Release payslips
                  </Button>
                ) : null}
                {actions.sendBack ? (
                  <Button icon={Undo2} onClick={() => open('sendBack')}>
                    Send back to HR
                  </Button>
                ) : null}
                {actions.unlock ? (
                  <Button icon={LockOpen} onClick={() => open('unlock')}>
                    Unlock
                  </Button>
                ) : null}
                {actions.reopen ? (
                  <Button icon={RotateCcw} onClick={() => open('reopen')}>
                    Reopen
                  </Button>
                ) : null}
                {actions.remove ? (
                  <Button variant="ghost" icon={Trash2} disabled={step.busy} onClick={() => open('remove')}>
                    Delete run
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        </section>

        {run.warnings.length > 0 ? (
          <Alert tone="warning" title={run.warnings.length === 1 ? '1 employee is not paid in this run' : `${run.warnings.length} employees are not paid in this run`}>
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {run.warnings.map((warning) => (
                <li key={warning.employeeId}>
                  <span className="font-semibold">
                    {warning.employeeCode} {warning.employeeName}:
                  </span>{' '}
                  {warning.message}
                </li>
              ))}
            </ul>
          </Alert>
        ) : null}

        <div>
          <Tabs
            label="Sections of this payroll run"
            value={tab}
            onChange={(next) => setParams({ tab: next }, { replace: true })}
            tabs={[
              { id: 'payslips', label: 'Payslips', count: calculated ? run.employeeCount : null },
              { id: 'attendance', label: dirty ? 'Attendance (unsaved)' : 'Attendance' },
              { id: 'adjustments', label: 'Adjustments' },
              { id: 'history', label: 'History', count: events.length },
            ]}
          />
          {/* Every section stays loaded, so attendance that was typed but not saved survives a look at another section. */}
          <div className="pt-5" hidden={tab !== 'payslips'}>
            <PayslipsTab run={run} stamp={stamp} canCalculate={actions.calculate} />
          </div>
          <div className="pt-5" hidden={tab !== 'attendance'}>
            <AttendanceTab run={run} stamp={stamp} canEdit={actions.editInputs} onChanged={refresh} onDirty={setDirty} />
          </div>
          <div className="pt-5" hidden={tab !== 'adjustments'}>
            <AdjustmentsTab run={run} stamp={stamp} canEdit={actions.editInputs} onChanged={refresh} />
          </div>
          <div className="pt-5" hidden={tab !== 'history'}>
            <Card title="History of this run" description="Every stage change, with who did it and why. Newest first.">
              <ol className="space-y-4">
                {[...events].reverse().map((event) => (
                  <li key={event.id} className="flex gap-3 text-[13px]">
                    <span className="mt-1.5 size-2 shrink-0 rounded-full bg-accent" aria-hidden />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold">
                        {RUN_EVENT_LABEL[event.action]}
                        {event.fromStatus && event.fromStatus !== event.toStatus ? (
                          <span className="font-normal text-muted">
                            {' '}
                            · {RUN_STATUS_LABEL[event.fromStatus]} to {RUN_STATUS_LABEL[event.toStatus]}
                          </span>
                        ) : null}
                      </p>
                      <p className="text-subtle">
                        {event.userName} · {fmtDateTime(event.createdAt)} {zoneName()}
                      </p>
                      {event.reason ? (
                        <p className="mt-1 rounded-md bg-sunken px-2.5 py-1.5 break-words text-muted">
                          <span className="font-semibold text-ink">Reason: </span>
                          {event.reason}
                        </p>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ol>
            </Card>
          </div>
        </div>
      </div>

      {dialog === 'lock' ? (
        <ConfirmDialog title={`Lock the ${run.periodLabel} payroll?`} confirmLabel="Lock for approval" busy={step.busy} error={step.error} onConfirm={() => void step.run('lock')} onClose={close}>
          <p className="tnum font-medium text-ink">{figures}.</p>
          <p>After locking, attendance, adjustments and the figures cannot be changed. Finance is asked to approve the run.</p>
          <p>To change something later, the run has to be unlocked with a written reason.</p>
        </ConfirmDialog>
      ) : null}
      {dialog === 'approve' ? (
        <ConfirmDialog title={`Approve the ${run.periodLabel} payroll?`} confirmLabel="Approve" busy={step.busy} error={step.error} onConfirm={() => void step.run('approve')} onClose={close}>
          <p className="tnum font-medium text-ink">{figures}.</p>
          <p>You approve exactly the figures shown on this page. HR can then release the payslips to employees.</p>
        </ConfirmDialog>
      ) : null}
      {dialog === 'release' ? (
        <ConfirmDialog title={`Release the ${run.periodLabel} payslips?`} confirmLabel="Release payslips" busy={step.busy} error={step.error} onConfirm={() => void step.run('release')} onClose={close}>
          <p className="tnum font-medium text-ink">{figures}.</p>
          <p>{people(run.employeeCount)} will see and can download their payslip straight away.</p>
          <p className="font-medium text-ink">This is final. A released run cannot be changed or reopened.</p>
        </ConfirmDialog>
      ) : null}
      {dialog === 'unlock' ? (
        <ReasonDialog title={`Unlock the ${run.periodLabel} payroll?`} confirmLabel="Unlock" busy={step.busy} error={step.error} placeholder="For example: one employee's leave was recorded wrongly" onConfirm={(reason) => void step.run('unlock', reason)} onClose={close}>
          <p>The run goes back to Preview, so attendance and adjustments can be corrected. It has to be locked again before Finance can approve it.</p>
        </ReasonDialog>
      ) : null}
      {dialog === 'sendBack' ? (
        <ReasonDialog title={`Send the ${run.periodLabel} payroll back to HR?`} confirmLabel="Send back" busy={step.busy} error={step.error} placeholder="For example: the bonus for EMP0007 looks too high" onConfirm={(reason) => void step.run('sendBack', reason)} onClose={close}>
          <p>The run goes back to Preview for HR to correct. HR sees your reason and locks the run again when it is ready.</p>
        </ReasonDialog>
      ) : null}
      {dialog === 'reopen' ? (
        <ReasonDialog title={`Reopen the approved ${run.periodLabel} payroll?`} confirmLabel="Reopen" danger busy={step.busy} error={step.error} placeholder="For example: a salary revision was missed" onConfirm={(reason) => void step.run('reopen', reason)} onClose={close}>
          <p>The approval is withdrawn and the run goes back to Preview. After the change it has to be locked and approved again.</p>
        </ReasonDialog>
      ) : null}
      {dialog === 'remove' ? (
        <ConfirmDialog title={`Delete the ${run.periodLabel} payroll run?`} confirmLabel="Delete run" danger busy={remove.busy} error={remove.error} onConfirm={() => void remove.run()} onClose={close}>
          <p>The run is removed together with its attendance, adjustments and preview payslips. This cannot be undone.</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}

export default function RunDetail() {
  const { id } = useParams();
  const user = useUser();
  const state = useLoad((signal) => api.get<RunDetailResponse>(`/payroll-runs/${id}`, undefined, signal), [id]);
  useTitle(state.data ? `${state.data.run.periodLabel} payroll` : 'Payroll run');

  return (
    <Loadable state={state} rows={8} header={<PageHeader back={{ to: '/payroll', label: 'Payroll runs' }} title="Payroll run" />}>
      {(data) => <Content key={data.run.id} data={data} role={user.role} setData={state.setData} reload={state.reload} />}
    </Loadable>
  );
}