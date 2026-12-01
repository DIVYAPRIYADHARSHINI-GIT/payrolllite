// Routes: departments, the employee master, login accounts and company settings.
import * as c from '../controllers/organisation.controller.ts';
import type { Registry } from '../http/registry.ts';
import type { Limits } from '../middleware/limits.ts';
import {
  companyBody,
  departmentCreateBody,
  departmentUpdateBody,
  employeeCreateBody,
  employeeListQuery,
  employeeUpdateBody,
  idParams,
  resetPasswordBody,
  userCreateBody,
  userUpdateBody,
} from '../schemas.ts';
import { HR, STAFF } from './roles.ts';

const CREATED = { status: 201, description: 'Created.' } as const;
const NO_CONTENT = { status: 204, kind: 'none', description: 'Done.' } as const;

export function organisationRoutes(r: Registry, limits: Limits): void {
  // ---- departments -------------------------------------------------------------------------
  r.secure({ method: 'get', path: '/departments', tag: 'Departments', summary: 'List departments with their headcount', roles: STAFF, handler: c.listDepartments });
  r.secure({ method: 'post', path: '/departments', tag: 'Departments', summary: 'Add a department', roles: HR, limits: [limits.write], body: departmentCreateBody, success: CREATED, errors: { 409: 'The code or name is already in use.' }, handler: c.createDepartment });
  r.secure({
    method: 'patch',
    path: '/departments/:id',
    tag: 'Departments',
    summary: 'Change or deactivate a department',
    roles: HR,
    limits: [limits.write],
    params: idParams,
    body: departmentUpdateBody,
    errors: { 409: 'The department still has active employees, or the code or name is already in use.' },
    handler: c.updateDepartment,
  });

  // ---- employees ---------------------------------------------------------------------------
  r.secure({
    method: 'get',
    path: '/employees',
    tag: 'Employees',
    summary: 'List employees',
    description: 'Search, filter by department or status, sort and page through the employee master.',
    roles: STAFF,
    query: employeeListQuery,
    handler: c.listEmployees,
  });
  r.secure({ method: 'get', path: '/employees/options', tag: 'Employees', summary: 'Code and name of every employee, for pickers', roles: STAFF, handler: c.employeeOptions });
  r.secure({ method: 'get', path: '/employees/:id', tag: 'Employees', summary: 'One employee', roles: STAFF, params: idParams, handler: c.getEmployee });
  r.secure({
    method: 'post',
    path: '/employees',
    tag: 'Employees',
    summary: 'Add an employee',
    description: 'The employee code is issued by the system. Only the last 4 characters of the bank account, PAN and UAN can be sent; a request that carries a full number is refused.',
    roles: HR,
    limits: [limits.write],
    body: employeeCreateBody,
    success: CREATED,
    errors: { 409: 'Another employee already uses this work email.' },
    handler: c.createEmployee,
  });
  r.secure({
    method: 'patch',
    path: '/employees/:id',
    tag: 'Employees',
    summary: 'Change an employee',
    description: 'Send only the fields that change. Payslips that are already calculated keep the details they were calculated with.',
    roles: HR,
    limits: [limits.write],
    params: idParams,
    body: employeeUpdateBody,
    handler: c.updateEmployee,
  });

  // ---- login accounts ----------------------------------------------------------------------
  r.secure({ method: 'get', path: '/users', tag: 'Users', summary: 'List login accounts', roles: HR, handler: c.listUsers });
  r.secure({ method: 'post', path: '/users', tag: 'Users', summary: 'Add a login', description: 'An Employee login must be linked to an employee record.', roles: HR, limits: [limits.write], body: userCreateBody, success: CREATED, errors: { 409: 'The email is already in use, or the employee already has a login.' }, handler: c.createUser });
  r.secure({
    method: 'patch',
    path: '/users/:id',
    tag: 'Users',
    summary: 'Change the role, link or state of a login',
    description: 'Nobody can change their own role or deactivate themselves, and the last active HR Admin cannot be removed.',
    roles: HR,
    limits: [limits.write],
    params: idParams,
    body: userUpdateBody,
    errors: { 409: 'This is the only active HR Admin login.' },
    handler: c.updateUser,
  });
  r.secure({
    method: 'post',
    path: '/users/:id/reset-password',
    tag: 'Users',
    summary: 'Set a new password for someone',
    description: 'Their current sessions end at once.',
    roles: HR,
    limits: [limits.password],
    params: idParams,
    body: resetPasswordBody,
    success: NO_CONTENT,
    handler: c.resetPassword,
  });

  // ---- company settings --------------------------------------------------------------------
  r.secure({ method: 'get', path: '/company', tag: 'Company', summary: 'Company name, address, payslip note and rounding', roles: STAFF, handler: c.getCompany });
  r.secure({
    method: 'put',
    path: '/company',
    tag: 'Company',
    summary: 'Change the company settings',
    description: 'Rounding decides whether calculated amounts are rounded to whole rupees or to paise. It applies to payroll runs calculated afterwards.',
    roles: HR,
    limits: [limits.write],
    body: companyBody,
    handler: c.updateCompany,
  });
}
