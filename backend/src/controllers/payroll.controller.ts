// HTTP handlers for payroll runs, their attendance and adjustments, and payslips.
import type { AuthHandler } from '../http/registry.ts';
import { noContent, sendDownload } from '../http/respond.ts';
import type { AdjustmentBody, AdjustmentParams, AttendanceBody, AttendanceImportBody, IdParams, LockBody, ReasonBody, RunCreateBody, RunPatchBody, VersionBody } from '../schemas.ts';
import * as adjustments from '../services/adjustment.service.ts';
import * as attendance from '../services/attendance.service.ts';
import * as payslips from '../services/payslip.service.ts';
import * as runs from '../services/run.service.ts';

// ---- runs and their workflow ---------------------------------------------------------------

export const listRuns: AuthHandler = async (_ctx, res) => {
  res.json(await runs.listRuns());
};

export const createRun: AuthHandler<unknown, unknown, RunCreateBody> = async ({ body, svc }, res) => {
  res.json(await runs.createRun(svc, body));
};

export const getRun: AuthHandler<IdParams> = async ({ params, actor }, res) => {
  res.json(await runs.getRun(actor, params.id));
};

export const updateRun: AuthHandler<IdParams, unknown, RunPatchBody> = async ({ params, body, svc }, res) => {
  res.json(await runs.updateRunNotes(svc, params.id, body.notes));
};

export const deleteRun: AuthHandler<IdParams> = async ({ params, svc }, res) => {
  await runs.deleteRun(svc, params.id);
  noContent(res);
};

export const calculateRun: AuthHandler<IdParams> = async ({ params, svc }, res) => {
  res.json(await runs.calculateRun(svc, params.id));
};

export const lockRun: AuthHandler<IdParams, unknown, LockBody> = async ({ params, body, svc }, res) => {
  res.json(await runs.lockRun(svc, params.id, body.expectedVersion));
};

export const unlockRun: AuthHandler<IdParams, unknown, ReasonBody> = async ({ params, body, svc }, res) => {
  res.json(await runs.unlockRun(svc, params.id, body.reason));
};

export const sendBackRun: AuthHandler<IdParams, unknown, ReasonBody> = async ({ params, body, svc }, res) => {
  res.json(await runs.sendBackRun(svc, params.id, body.reason));
};

export const approveRun: AuthHandler<IdParams, unknown, VersionBody> = async ({ params, body, svc }, res) => {
  res.json(await runs.approveRun(svc, params.id, body.expectedVersion));
};

export const reopenRun: AuthHandler<IdParams, unknown, ReasonBody> = async ({ params, body, svc }, res) => {
  res.json(await runs.reopenRun(svc, params.id, body.reason));
};

export const releaseRun: AuthHandler<IdParams, unknown, VersionBody> = async ({ params, body, svc }, res) => {
  res.json(await runs.releaseRun(svc, params.id, body.expectedVersion));
};

export const runPayslips: AuthHandler<IdParams> = async ({ params }, res) => {
  res.json(await runs.runPayslips(params.id));
};

// ---- attendance ----------------------------------------------------------------------------

export const getAttendance: AuthHandler<IdParams> = async ({ params }, res) => {
  res.json(await attendance.getAttendance(params.id));
};

export const saveAttendance: AuthHandler<IdParams, unknown, AttendanceBody> = async ({ params, body, svc }, res) => {
  res.json(await attendance.saveAttendance(svc, params.id, body.entries));
};

export const importAttendance: AuthHandler<IdParams, unknown, AttendanceImportBody> = async ({ params, body, svc }, res) => {
  res.json(await attendance.importAttendance(svc, params.id, body.csv, body.dryRun ?? false));
};

export const attendanceTemplate: AuthHandler<IdParams> = async ({ params }, res) => {
  const file = await attendance.attendanceTemplate(params.id);
  sendDownload(res, { filename: file.filename, type: 'csv', body: file.csv });
};

// ---- adjustments ---------------------------------------------------------------------------

export const listAdjustments: AuthHandler<IdParams> = async ({ params }, res) => {
  res.json(await adjustments.listAdjustments(params.id));
};

export const addAdjustment: AuthHandler<IdParams, unknown, AdjustmentBody> = async ({ params, body, svc }, res) => {
  res.json({ adjustment: await adjustments.addAdjustment(svc, params.id, body) });
};

export const updateAdjustment: AuthHandler<AdjustmentParams, unknown, AdjustmentBody> = async ({ params, body, svc }, res) => {
  res.json({ adjustment: await adjustments.updateAdjustment(svc, params.id, params.adjustmentId, body) });
};

export const removeAdjustment: AuthHandler<AdjustmentParams> = async ({ params, svc }, res) => {
  await adjustments.removeAdjustment(svc, params.id, params.adjustmentId);
  noContent(res);
};

// ---- payslips ------------------------------------------------------------------------------

export const getPayslip: AuthHandler<IdParams> = async ({ params, actor }, res) => {
  res.json({ payslip: await payslips.getPayslip(actor, params.id) });
};

export const payslipPdf: AuthHandler<IdParams> = async ({ params, actor, svc }, res) => {
  const file = await payslips.payslipPdf(actor, params.id, svc.now);
  sendDownload(res, { filename: file.filename, type: 'pdf', body: file.pdf });
};
