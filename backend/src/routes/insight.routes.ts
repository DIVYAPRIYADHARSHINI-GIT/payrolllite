// Routes: reports with their exports, the audit log and the dashboard.
import * as c from '../controllers/insight.controller.ts';
import type { Registry } from '../http/registry.ts';
import type { Limits } from '../middleware/limits.ts';
import { auditFilterQuery, auditListQuery, reportExportQuery, reportParams, reportQuery } from '../schemas.ts';
import { STAFF } from './roles.ts';

export function insightRoutes(r: Registry, limits: Limits): void {
  r.secure({
    method: 'get',
    path: '/dashboard',
    tag: 'Dashboard',
    summary: 'Payroll cost this month, headcount, cost trend, department split and pending approvals',
    roles: STAFF,
    handler: c.getDashboard,
  });

  r.secure({ method: 'get', path: '/reports/options', tag: 'Reports', summary: 'The months, financial years, departments and employees the report filters offer', roles: STAFF, handler: c.reportOptions });
  r.secure({
    method: 'get',
    path: '/reports/:key',
    tag: 'Reports',
    summary: 'A report as rows and columns',
    description:
      'Reports: `salary-register` (one month, filter `period`), `department-cost`, `statutory-summary` (PF, professional tax and TDS; `view` is `month` or `employee`) and `ytd-earnings`. The last three cover a financial year (`financialYear`) or the months `from` to `to`. `stage` chooses which payroll runs are included: released only (the default), approved and released, or every calculated run.',
    roles: STAFF,
    params: reportParams,
    query: reportQuery,
    handler: c.getReport,
  });
  r.secure({
    method: 'get',
    path: '/reports/:key/export',
    tag: 'Reports',
    summary: 'Download a report as CSV or PDF',
    description: 'Takes the same filters as the report itself, plus `format` (`csv` or `pdf`). The file has exactly the rows shown on screen.',
    roles: STAFF,
    limits: [limits.download],
    params: reportParams,
    query: reportExportQuery,
    success: { kind: 'csv', description: 'The CSV or PDF file.' },
    handler: c.exportReport,
  });

  r.secure({
    method: 'get',
    path: '/audit-log',
    tag: 'Audit log',
    summary: 'Who did what and when',
    description: 'Every create, update, delete, import, calculation, lock, approval and release, with the person and the time. Entries can never be changed or removed.',
    roles: STAFF,
    query: auditListQuery,
    handler: c.listAudit,
  });
  r.secure({
    method: 'get',
    path: '/audit-log/export',
    tag: 'Audit log',
    summary: 'Download the audit log as CSV',
    description: 'Takes the same filters as the list. At most the 5,000 newest matching entries are written.',
    roles: STAFF,
    limits: [limits.download],
    query: auditFilterQuery,
    success: { kind: 'csv', description: 'The CSV file.' },
    handler: c.exportAudit,
  });
}
