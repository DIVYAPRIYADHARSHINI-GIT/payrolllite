// HTTP handlers for departments, the employee master, login accounts and company settings.
import type { AuthHandler } from '../http/registry.ts';
import { noContent } from '../http/respond.ts';
import type {
  CompanyBody,
  DepartmentCreateBody,
  DepartmentUpdateBody,
  EmployeeCreateBody,
  EmployeeListQuery,
  EmployeeUpdateBody,
  IdParams,
  ResetPasswordBody,
  UserCreateBody,
  UserUpdateBody,
} from '../schemas.ts';
import * as company from '../services/company.service.ts';
import * as departments from '../services/department.service.ts';
import * as employees from '../services/employee.service.ts';
import * as users from '../services/user.service.ts';

// ---- departments ---------------------------------------------------------------------------

export const listDepartments: AuthHandler = async (_ctx, res) => {
  res.json({ departments: await departments.listDepartments() });
};

export const createDepartment: AuthHandler<unknown, unknown, DepartmentCreateBody> = async ({ body, svc }, res) => {
  res.json({ department: await departments.createDepartment(svc, body) });
};

export const updateDepartment: AuthHandler<IdParams, unknown, DepartmentUpdateBody> = async ({ params, body, svc }, res) => {
  res.json({ department: await departments.updateDepartment(svc, params.id, body) });
};

// ---- employees -----------------------------------------------------------------------------

export const listEmployees: AuthHandler<unknown, EmployeeListQuery> = async ({ query, svc }, res) => {
  res.json(await employees.listEmployees(query, svc.now));
};

export const employeeOptions: AuthHandler = async (_ctx, res) => {
  res.json({ employees: await employees.employeeOptions() });
};

export const getEmployee: AuthHandler<IdParams> = async ({ params, svc }, res) => {
  res.json({ employee: await employees.getEmployee(params.id, svc.now) });
};

export const createEmployee: AuthHandler<unknown, unknown, EmployeeCreateBody> = async ({ body, svc }, res) => {
  res.json({ employee: await employees.createEmployee(svc, body) });
};

export const updateEmployee: AuthHandler<IdParams, unknown, EmployeeUpdateBody> = async ({ params, body, svc }, res) => {
  res.json({ employee: await employees.updateEmployee(svc, params.id, body) });
};

// ---- login accounts ------------------------------------------------------------------------

export const listUsers: AuthHandler = async (_ctx, res) => {
  res.json({ users: await users.listUsers() });
};

export const createUser: AuthHandler<unknown, unknown, UserCreateBody> = async ({ body, svc }, res) => {
  res.json({ user: await users.createUser(svc, body) });
};

export const updateUser: AuthHandler<IdParams, unknown, UserUpdateBody> = async ({ params, body, svc }, res) => {
  res.json({ user: await users.updateUser(svc, params.id, body) });
};

export const resetPassword: AuthHandler<IdParams, unknown, ResetPasswordBody> = async ({ params, body, svc }, res) => {
  await users.resetPassword(svc, params.id, body.newPassword);
  noContent(res);
};

// ---- company settings ----------------------------------------------------------------------

export const getCompany: AuthHandler = async (_ctx, res) => {
  res.json({ company: await company.getCompany() });
};

export const updateCompany: AuthHandler<unknown, unknown, CompanyBody> = async ({ body, svc }, res) => {
  res.json({ company: await company.updateCompany(svc, body) });
};
