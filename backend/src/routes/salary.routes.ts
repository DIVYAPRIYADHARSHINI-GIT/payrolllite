// Routes: salary components and salary structures with their revision history.
import * as c from '../controllers/salary.controller.ts';
import type { Registry } from '../http/registry.ts';
import type { Limits } from '../middleware/limits.ts';
import { componentCreateBody, componentUpdateBody, idParams, structureBody, structureParams, structurePreviewBody } from '../schemas.ts';
import { HR, STAFF } from './roles.ts';

export function salaryRoutes(r: Registry, limits: Limits): void {
  r.secure({ method: 'get', path: '/salary-components', tag: 'Salary structure', summary: 'List the salary components', roles: STAFF, handler: c.listComponents });
  r.secure({
    method: 'post',
    path: '/salary-components',
    tag: 'Salary structure',
    summary: 'Add a salary component',
    description: 'A component is an earning or a deduction, with a fixed amount or a percentage (of Basic, or of gross for deductions) as its default rule.',
    roles: HR,
    limits: [limits.write],
    body: componentCreateBody,
    success: { status: 201, description: 'Created.' },
    errors: { 409: 'The code or name is already in use.' },
    handler: c.createComponent,
  });
  r.secure({ method: 'patch', path: '/salary-components/:id', tag: 'Salary structure', summary: 'Change or switch off a salary component', roles: HR, limits: [limits.write], params: idParams, body: componentUpdateBody, handler: c.updateComponent });

  r.secure({
    method: 'get',
    path: '/employees/:id/salary-structure',
    tag: 'Salary structure',
    summary: "An employee's salary structure and its revision history",
    description: 'Every revision, newest first, each with its rules in words and its full-month amounts. `current` is the revision in force today.',
    roles: STAFF,
    params: idParams,
    handler: c.structureHistory,
  });
  r.secure({
    method: 'post',
    path: '/salary-structures/preview',
    tag: 'Salary structure',
    summary: 'Work out what a structure would pay, without saving',
    roles: HR,
    body: structurePreviewBody,
    handler: c.previewStructure,
  });
  r.secure({
    method: 'post',
    path: '/employees/:id/salary-structure',
    tag: 'Salary structure',
    summary: 'Add a salary revision',
    description: 'A revision starts on the first day of a month and is never edited afterwards: a change in pay is a new revision. It cannot start in a month whose payroll is already locked.',
    roles: HR,
    limits: [limits.write],
    params: idParams,
    body: structureBody,
    success: { status: 201, description: 'Created.' },
    handler: c.createRevision,
  });
  r.secure({
    method: 'delete',
    path: '/employees/:id/salary-structure/:structureId',
    tag: 'Salary structure',
    summary: 'Delete the latest salary revision',
    description: 'Only the latest revision can be deleted, and only while no locked, approved or released payslip was calculated from it.',
    roles: HR,
    limits: [limits.write],
    params: structureParams,
    success: { status: 204, kind: 'none', description: 'Deleted.' },
    errors: { 409: 'It is not the latest revision, or a locked payroll run uses it.' },
    handler: c.deleteRevision,
  });
}
