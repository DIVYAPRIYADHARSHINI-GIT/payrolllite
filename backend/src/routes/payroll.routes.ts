// Routes: payroll runs, their workflow, attendance, adjustments and payslips.
// The roles of the workflow routes come from RUN_RULES, the same table the services enforce.
import * as c from '../controllers/payroll.controller.ts';
import type { Registry } from '../http/registry.ts';
import type { Limits } from '../middleware/limits.ts';
import { adjustmentBody, adjustmentParams, attendanceBody, attendanceImportBody, idParams, lockBody, reasonBody, runCreateBody, runPatchBody, versionBody } from '../schemas.ts';
import { RUN_RULES } from '../services/run-shared.ts';
import { EVERYONE, HR, STAFF } from './roles.ts';

const TAG = 'Payroll runs';
const STAGE_ERROR = { 409: 'The run is not in a stage that allows this, or it changed after it was loaded.' };
const EDIT_ERROR = { 409: 'The run is locked, approved or released and cannot be edited.' };

export function payrollRoutes(r: Registry, limits: Limits): void {
  // ---- runs --------------------------------------------------------------------------------
  r.secure({ method: 'get', path: '/payroll-runs', tag: TAG, summary: 'List payroll runs, newest first', roles: STAFF, handler: c.listRuns });
  r.secure({
    method: 'post',
    path: '/payroll-runs',
    tag: TAG,
    summary: 'Start the payroll run of a month',
    description: 'One run per month. It starts as a Draft.',
    roles: HR,
    limits: [limits.write],
    body: runCreateBody,
    success: { status: 201, description: 'Created.' },
    errors: { 409: 'A payroll run for this month already exists.' },
    handler: c.createRun,
  });
  r.secure({
    method: 'get',
    path: '/payroll-runs/:id',
    tag: TAG,
    summary: 'One payroll run with its history',
    description: 'Includes `actions`: what the signed-in person may do with the run right now.',
    roles: STAFF,
    params: idParams,
    handler: c.getRun,
  });
  r.secure({ method: 'patch', path: '/payroll-runs/:id', tag: TAG, summary: 'Change the notes of a run', roles: RUN_RULES.editInputs.roles, limits: [limits.write], params: idParams, body: runPatchBody, errors: EDIT_ERROR, handler: c.updateRun });
  r.secure({
    method: 'delete',
    path: '/payroll-runs/:id',
    tag: TAG,
    summary: 'Delete a run that is still a Draft or a Preview',
    roles: RUN_RULES.remove.roles,
    limits: [limits.write],
    params: idParams,
    success: { status: 204, kind: 'none', description: 'Deleted.' },
    errors: EDIT_ERROR,
    handler: c.deleteRun,
  });

  // ---- workflow ----------------------------------------------------------------------------
  r.secure({
    method: 'post',
    path: '/payroll-runs/:id/calculate',
    tag: TAG,
    summary: 'Calculate gross, deductions and net pay for every employee',
    description:
      'Applies loss of pay for unpaid leave and absent days, the salary structure of the month and the one-time adjustments. Runs in one database transaction: either every payslip is replaced and the run moves to Preview, or nothing changes. A problem with any one employee stops the whole calculation and is reported in `error.details.errors`.',
    roles: RUN_RULES.calculate.roles,
    limits: [limits.heavy],
    params: idParams,
    errors: { ...EDIT_ERROR, 422: 'The calculation was stopped by a problem; nothing was changed.' },
    handler: c.calculateRun,
  });
  r.secure({
    method: 'post',
    path: '/payroll-runs/:id/lock',
    tag: TAG,
    summary: 'Lock a Preview for Finance approval',
    description: 'A locked run cannot be edited. The preview is checked against the current data first; if anything changed since it was calculated, the lock is refused.',
    roles: RUN_RULES.lock.roles,
    limits: [limits.write],
    params: idParams,
    body: lockBody,
    errors: { ...STAGE_ERROR, 422: 'Nobody is paid in this run.' },
    handler: c.lockRun,
  });
  r.secure({ method: 'post', path: '/payroll-runs/:id/unlock', tag: TAG, summary: 'Take a locked run back to Preview (a reason is required)', roles: RUN_RULES.unlock.roles, limits: [limits.write], params: idParams, body: reasonBody, errors: STAGE_ERROR, handler: c.unlockRun });
  r.secure({ method: 'post', path: '/payroll-runs/:id/send-back', tag: TAG, summary: 'Finance: send a locked run back to HR (a reason is required)', roles: RUN_RULES.sendBack.roles, limits: [limits.write], params: idParams, body: reasonBody, errors: STAGE_ERROR, handler: c.sendBackRun });
  r.secure({
    method: 'post',
    path: '/payroll-runs/:id/approve',
    tag: TAG,
    summary: 'Finance: approve a locked run',
    description: 'Send the `version` of the run you reviewed as `expectedVersion`. If the run changed since then, the approval is refused.',
    roles: RUN_RULES.approve.roles,
    limits: [limits.write],
    params: idParams,
    body: versionBody,
    errors: STAGE_ERROR,
    handler: c.approveRun,
  });
  r.secure({
    method: 'post',
    path: '/payroll-runs/:id/reopen',
    tag: TAG,
    summary: 'Reopen an approved run for changes (a reason is required)',
    description: 'Any change after approval starts here. The run goes back to Preview and must be locked and approved again. The reason is kept in the run history and the audit log.',
    roles: RUN_RULES.reopen.roles,
    limits: [limits.write],
    params: idParams,
    body: reasonBody,
    errors: STAGE_ERROR,
    handler: c.reopenRun,
  });
  r.secure({
    method: 'post',
    path: '/payroll-runs/:id/release',
    tag: TAG,
    summary: 'Release the payslips of an approved run to employees',
    description: 'Final: a released run can no longer be changed.',
    roles: RUN_RULES.release.roles,
    limits: [limits.write],
    params: idParams,
    body: versionBody,
    errors: STAGE_ERROR,
    handler: c.releaseRun,
  });
  r.secure({ method: 'get', path: '/payroll-runs/:id/payslips', tag: TAG, summary: 'The payslips of a run, one row per employee', roles: STAFF, params: idParams, handler: c.runPayslips });

  // ---- attendance --------------------------------------------------------------------------
  r.secure({
    method: 'get',
    path: '/payroll-runs/:id/attendance',
    tag: 'Attendance',
    summary: 'Attendance and leave of everyone employed in the month',
    description: 'An employee without an entry has full attendance.',
    roles: STAFF,
    params: idParams,
    handler: c.getAttendance,
  });
  r.secure({
    method: 'put',
    path: '/payroll-runs/:id/attendance',
    tag: 'Attendance',
    summary: 'Enter attendance for one or more employees',
    description: 'Whole or half days. Unpaid leave and absent days are loss of pay; paid leave is not. Changing attendance clears a Preview, so the run has to be calculated again.',
    roles: RUN_RULES.editInputs.roles,
    limits: [limits.write],
    params: idParams,
    body: attendanceBody,
    errors: EDIT_ERROR,
    handler: c.saveAttendance,
  });
  r.secure({
    method: 'post',
    path: '/payroll-runs/:id/attendance/import',
    tag: 'Attendance',
    summary: 'Import attendance from CSV text',
    description:
      'Columns: employee_code, paid_leave_days, unpaid_leave_days, absent_days, note. With `dryRun: true` the rows are only checked and each row comes back with its problems. Without it the import is all-or-nothing: one bad row and nothing is saved.',
    roles: RUN_RULES.editInputs.roles,
    limits: [limits.heavy],
    params: idParams,
    body: attendanceImportBody,
    errors: { ...EDIT_ERROR, 422: 'At least one row has a problem; nothing was imported.' },
    handler: c.importAttendance,
  });
  r.secure({
    method: 'get',
    path: '/payroll-runs/:id/attendance/template',
    tag: 'Attendance',
    summary: 'Download a CSV with one line per employee, ready to fill in',
    roles: STAFF,
    limits: [limits.download],
    params: idParams,
    success: { kind: 'csv', description: 'The CSV file.' },
    handler: c.attendanceTemplate,
  });

  // ---- adjustments -------------------------------------------------------------------------
  r.secure({ method: 'get', path: '/payroll-runs/:id/adjustments', tag: 'Adjustments', summary: 'One-time amounts of a run', roles: STAFF, params: idParams, handler: c.listAdjustments });
  r.secure({
    method: 'post',
    path: '/payroll-runs/:id/adjustments',
    tag: 'Adjustments',
    summary: 'Add a bonus, arrears, reimbursement, recovery or other one-time amount',
    description: 'Bonus, arrears and other earnings add to gross pay. Reimbursements are paid on top of net pay. Loan recovery, advance recovery and other deductions reduce net pay.',
    roles: RUN_RULES.editInputs.roles,
    limits: [limits.write],
    params: idParams,
    body: adjustmentBody,
    success: { status: 201, description: 'Created.' },
    errors: EDIT_ERROR,
    handler: c.addAdjustment,
  });
  r.secure({ method: 'put', path: '/payroll-runs/:id/adjustments/:adjustmentId', tag: 'Adjustments', summary: 'Change an adjustment', roles: RUN_RULES.editInputs.roles, limits: [limits.write], params: adjustmentParams, body: adjustmentBody, errors: EDIT_ERROR, handler: c.updateAdjustment });
  r.secure({
    method: 'delete',
    path: '/payroll-runs/:id/adjustments/:adjustmentId',
    tag: 'Adjustments',
    summary: 'Remove an adjustment',
    roles: RUN_RULES.editInputs.roles,
    limits: [limits.write],
    params: adjustmentParams,
    success: { status: 204, kind: 'none', description: 'Removed.' },
    errors: EDIT_ERROR,
    handler: c.removeAdjustment,
  });

  // ---- payslips ----------------------------------------------------------------------------
  r.secure({
    method: 'get',
    path: '/payslips/:id',
    tag: 'Payslips',
    summary: 'One payslip with every earning and deduction',
    description: 'HR Admin and Finance can open every payslip. An employee can open only their own, and only once the run is released; anything else answers 404.',
    roles: EVERYONE,
    params: idParams,
    handler: c.getPayslip,
  });
  r.secure({
    method: 'get',
    path: '/payslips/:id/pdf',
    tag: 'Payslips',
    summary: 'Download a payslip as PDF',
    description: 'Company header, earnings and deductions, net pay and the amount in words. The same access rule as the payslip itself.',
    roles: EVERYONE,
    limits: [limits.download],
    params: idParams,
    success: { kind: 'pdf', description: 'The PDF file.' },
    handler: c.payslipPdf,
  });
}
