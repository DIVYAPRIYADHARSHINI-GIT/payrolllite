// Rules and helpers shared by everything that touches a payroll run.
//
// RUN_RULES is the single statement of who may do what to a run, and in which stage. The routes
// take their role lists from it, every service call checks it again, and the same table produces
// the "what can I do now" flags sent to the web app, so the three can never disagree.
import type { Role, RunActions, RunStatus } from '../api.ts';
import { payslipRepo } from '../db/repositories/payslip.repo.ts';
import { runRepo, type RunRow } from '../db/repositories/run.repo.ts';
import { conflict, forbidden, HttpError, notFound } from '../http/errors.ts';
import { periodLabel } from '../lib/dates.ts';
import { actorId, ROLE_LABEL, type Actor, type Svc } from '../types.ts';
import { toPeriod } from './mappers.ts';

export const STATUS_LABEL: Record<RunStatus, string> = {
  draft: 'Draft',
  preview: 'Preview',
  locked: 'Locked',
  approved: 'Approved',
  released: 'Released',
};

/** Stages in which a run and everything inside it can no longer be edited. */
export const FROZEN: readonly RunStatus[] = ['locked', 'approved', 'released'];

export type RunActionKey = keyof RunActions;

type Rule = { roles: readonly [Role, ...Role[]]; statuses: readonly RunStatus[]; verb: string };

/**
 * HR prepares, locks and releases; Finance approves or sends back. Reopening an approved run is
 * open to both, always with a reason, and the run must then be locked and approved again.
 */
export const RUN_RULES: Record<RunActionKey, Rule> = {
  editInputs: { roles: ['hr_admin'], statuses: ['draft', 'preview'], verb: 'edit attendance and adjustments' },
  calculate: { roles: ['hr_admin'], statuses: ['draft', 'preview'], verb: 'calculate a payroll run' },
  lock: { roles: ['hr_admin'], statuses: ['preview'], verb: 'lock a payroll run' },
  unlock: { roles: ['hr_admin'], statuses: ['locked'], verb: 'unlock a payroll run' },
  sendBack: { roles: ['finance'], statuses: ['locked'], verb: 'send a payroll run back' },
  approve: { roles: ['finance'], statuses: ['locked'], verb: 'approve a payroll run' },
  reopen: { roles: ['hr_admin', 'finance'], statuses: ['approved'], verb: 'reopen an approved payroll run' },
  release: { roles: ['hr_admin'], statuses: ['approved'], verb: 'release payslips' },
  remove: { roles: ['hr_admin'], statuses: ['draft', 'preview'], verb: 'delete a payroll run' },
};

/** What a role may do with a run in its current stage. */
export function runActions(role: Role, status: RunStatus): RunActions {
  const can = (key: RunActionKey) => RUN_RULES[key].roles.includes(role) && RUN_RULES[key].statuses.includes(status);
  return {
    editInputs: can('editInputs'),
    calculate: can('calculate'),
    lock: can('lock'),
    unlock: can('unlock'),
    sendBack: can('sendBack'),
    approve: can('approve'),
    reopen: can('reopen'),
    release: can('release'),
    remove: can('remove'),
  };
}

/** "November 2026" */
export const runLabel = (run: Pick<RunRow, 'period'>): string => periodLabel(toPeriod(run.period));

function roleList(roles: readonly Role[]): string {
  const labels = roles.map((role) => ROLE_LABEL[role]);
  return labels.length <= 1 ? (labels[0] ?? '') : `${labels.slice(0, -1).join(', ')} or ${labels[labels.length - 1]}`;
}

function wrongStage(run: RunRow, action: RunActionKey): HttpError {
  const label = runLabel(run);
  const stage = STATUS_LABEL[run.status].toLowerCase();
  if (action === 'editInputs' || action === 'calculate' || action === 'remove') {
    const how =
      run.status === 'locked'
        ? 'Unlock it first; a reason is needed.'
        : run.status === 'approved'
          ? 'Reopen it first; a reason is needed, and it must then be locked and approved again.'
          : 'A released run is final. Correct a mistake with an adjustment in the next payroll run.';
    const what = action === 'remove' ? 'deleted' : action === 'calculate' ? 'calculated again' : 'edited';
    return new HttpError(409, 'run_locked', `The ${label} payroll run is ${stage} and cannot be ${what}. ${how}`);
  }
  let message: string;
  switch (action) {
    case 'lock':
      message = run.status === 'draft' ? `Calculate the ${label} payroll first. Only a run in Preview can be locked.` : `The ${label} payroll run is already ${stage}.`;
      break;
    case 'unlock':
      message = run.status === 'approved' ? `The ${label} payroll run is approved. Use Reopen instead; a reason is needed.` : `Only a locked run can be unlocked. The ${label} payroll run is ${stage}.`;
      break;
    case 'sendBack':
      message = `Only a locked run can be sent back. The ${label} payroll run is ${stage}.`;
      break;
    case 'approve':
      message = run.status === 'draft' || run.status === 'preview' ? `The ${label} payroll run is not locked yet. HR has to lock it before it can be approved.` : `The ${label} payroll run is already ${stage}.`;
      break;
    case 'reopen':
      message =
        run.status === 'released'
          ? `The ${label} payroll run is released and final. Correct a mistake with an adjustment in the next payroll run.`
          : `Only an approved run can be reopened. The ${label} payroll run is ${stage}.`;
      break;
    default:
      message = run.status === 'released' ? `The ${label} payslips are already released.` : `Only an approved run can be released. The ${label} payroll run is ${stage}; Finance has to approve it first.`;
  }
  return new HttpError(409, 'invalid_transition', message);
}

/** Refuses an action on a run unless the person's role and the run's stage both allow it. */
export function assertCan(actor: Actor, run: RunRow, action: RunActionKey): void {
  const rule = RUN_RULES[action];
  if (!rule.roles.includes(actor.role)) throw forbidden(`Only ${roleList(rule.roles)} can ${rule.verb}. You are signed in as ${ROLE_LABEL[actor.role]}.`);
  if (!rule.statuses.includes(run.status)) throw wrongStage(run, action);
}

/** Refuses when the run changed after the person loaded it, so nobody acts on figures they did not see. */
export function assertVersion(run: RunRow, expectedVersion: number | undefined): void {
  if (expectedVersion === undefined || expectedVersion === run.version) return;
  throw conflict(`The ${runLabel(run)} payroll run changed after you opened it. The latest figures are shown now; please check them and try again.`, 'version_mismatch', {
    expectedVersion,
    currentVersion: run.version,
  });
}

export async function requireRun(id: number): Promise<RunRow> {
  const run = await runRepo.findById(id);
  if (!run) throw notFound('This payroll run does not exist.');
  return run;
}

/**
 * Reads a run and holds its row lock until the surrounding transaction ends, so two people cannot
 * change the same run at the same moment. Must be called inside tx(...).
 */
export async function lockRunRow(id: number): Promise<RunRow> {
  const run = await runRepo.findByIdForUpdate(id);
  if (!run) throw notFound('This payroll run does not exist.');
  return run;
}

/**
 * Call after attendance or adjustments of a run changed. A preview no longer matches its inputs,
 * so its payslips are removed and the run goes back to draft until it is calculated again.
 * The version of the run rises either way.
 */
export async function inputsChanged(svc: Svc, run: RunRow, reason: string): Promise<void> {
  if (run.status !== 'preview') {
    await runRepo.update(run.id, {}, svc.now);
    return;
  }
  await payslipRepo.clearForRun(run.id);
  await runRepo.update(
    run.id,
    {
      status: 'draft',
      employee_count: 0,
      gross_paise: 0,
      reimbursement_paise: 0,
      deduction_paise: 0,
      net_paise: 0,
      warnings: '[]',
      fingerprint: null,
      calculated_by: null,
      calculated_at: null,
    },
    svc.now,
  );
  await runRepo.addEvent({ runId: run.id, action: 'preview_cleared', from: 'preview', to: 'draft', reason, userId: actorId(svc.actor), userName: svc.actor.name, now: svc.now });
}

/**
 * Before a salary revision is deleted: refuses when a locked, approved or released run was
 * calculated from it, and clears every preview that was.
 */
export async function releaseStructure(svc: Svc, structureId: number, reason: string): Promise<void> {
  for (const found of await runRepo.usingStructure(structureId)) {
    const run = await lockRunRow(found.id);
    if (FROZEN.includes(run.status)) {
      throw new HttpError(
        409,
        'in_use',
        `This salary revision was used for the ${runLabel(run)} payroll, which is ${STATUS_LABEL[run.status].toLowerCase()}. It is part of the payroll record and cannot be deleted. Add a new revision instead.`,
      );
    }
    if (run.status === 'preview') await inputsChanged(svc, run, reason);
  }
}
