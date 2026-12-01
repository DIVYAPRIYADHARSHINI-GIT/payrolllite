// Routes: the employee portal (a person's own data) and correction requests.
import * as c from '../controllers/portal.controller.ts';
import type { Registry } from '../http/registry.ts';
import type { Limits } from '../middleware/limits.ts';
import { idParams, mySummaryQuery, requestCreateBody, requestListQuery, requestUpdateBody } from '../schemas.ts';
import { EVERYONE, HR } from './roles.ts';

const OWN = 'Only ever returns the data of the signed-in person.';

export function portalRoutes(r: Registry, limits: Limits): void {
  r.secure({ method: 'get', path: '/me/profile', tag: 'Employee portal', summary: 'Your employee record and current salary structure', description: OWN, roles: EVERYONE, handler: c.myProfile });
  r.secure({ method: 'get', path: '/me/payslips', tag: 'Employee portal', summary: 'Your released payslips, newest first', description: OWN, roles: EVERYONE, handler: c.myPayslips });
  r.secure({
    method: 'get',
    path: '/me/summary',
    tag: 'Employee portal',
    summary: 'Your earnings, tax and deductions month by month, with year-to-date totals',
    description: `${OWN} Covers one financial year (April to March); the latest year with a payslip when none is given.`,
    roles: EVERYONE,
    query: mySummaryQuery,
    handler: c.mySummary,
  });
  r.secure({ method: 'get', path: '/me/requests', tag: 'Employee portal', summary: 'Your correction requests', description: OWN, roles: EVERYONE, handler: c.myRequests });
  r.secure({
    method: 'post',
    path: '/me/requests',
    tag: 'Employee portal',
    summary: 'Raise a correction request',
    description: 'For a mistake in attendance, salary, a deduction, tax, bank or personal details. Do not include full bank or identity numbers: such text is refused.',
    roles: EVERYONE,
    limits: [limits.write],
    body: requestCreateBody,
    success: { status: 201, description: 'Created.' },
    errors: { 409: 'The login is not linked to an employee record.' },
    handler: c.createRequest,
  });

  r.secure({ method: 'get', path: '/requests', tag: 'Correction requests', summary: 'Every correction request, the ones that need attention first', roles: HR, query: requestListQuery, handler: c.listRequests });
  r.secure({
    method: 'patch',
    path: '/requests/:id',
    tag: 'Correction requests',
    summary: 'Mark a request as in review, resolved or rejected',
    description: 'Resolving or rejecting needs a response for the employee. A closed request cannot be changed.',
    roles: HR,
    limits: [limits.write],
    params: idParams,
    body: requestUpdateBody,
    errors: { 409: 'The request is already closed.' },
    handler: c.updateRequest,
  });
}
