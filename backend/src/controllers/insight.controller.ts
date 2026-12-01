// HTTP handlers for the reports, the audit log and the dashboard.
import type { AuthHandler } from '../http/registry.ts';
import { sendDownload } from '../http/respond.ts';
import type { AuditFilterQuery, AuditListQuery, ReportExportQuery, ReportParams, ReportQuery } from '../schemas.ts';
import * as audit from '../services/audit.service.ts';
import * as dashboard from '../services/dashboard.service.ts';
import * as reports from '../services/report.service.ts';

export const reportOptions: AuthHandler = async ({ svc }, res) => {
  res.json(await reports.reportOptions(svc.now));
};

export const getReport: AuthHandler<ReportParams, ReportQuery> = async ({ params, query, svc }, res) => {
  res.json({ report: await reports.getReport(params.key, query, svc.now) });
};

export const exportReport: AuthHandler<ReportParams, ReportExportQuery> = async ({ params, query, svc }, res) => {
  const { format, ...filters } = query;
  const file = await reports.exportReport(params.key, filters, format, svc.now);
  sendDownload(res, { filename: file.filename, type: format, body: file.body });
};

export const listAudit: AuthHandler<unknown, AuditListQuery> = async ({ query }, res) => {
  res.json(await audit.listAudit(query));
};

export const exportAudit: AuthHandler<unknown, AuditFilterQuery> = async ({ query, svc }, res) => {
  const file = await audit.auditCsv(query, svc.now);
  sendDownload(res, { filename: file.filename, type: 'csv', body: file.csv });
};

export const getDashboard: AuthHandler = async ({ svc }, res) => {
  res.json(await dashboard.getDashboard(svc.now));
};
