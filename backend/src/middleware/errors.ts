// Request ids, the "no such route" answer and the one place where errors become HTTP responses.
//
// Every failed request gets the same JSON shape: { error: { code, message, fields?, details?, requestId } }.
// Messages are written for the person using the app. Internal details (SQL, stack traces, connection
// strings) are logged on the server and never sent.
import { randomUUID } from 'node:crypto';
import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';
import type { ApiErrorBody } from '../api.ts';
import { isTransientDbError, pgCode, safeDbMessage, type PgError } from '../db/pool.ts';
import { HttpError, type FieldErrors } from '../http/errors.ts';
import { PayrollError } from '../services/payroll/calculator.ts';

/** Gives every request a short id, returned in the X-Request-Id header and in error bodies. */
export const requestId: RequestHandler = (req, res, next) => {
  req.requestId = randomUUID().slice(0, 8);
  res.setHeader('X-Request-Id', req.requestId);
  next();
};

function send(req: Request, res: Response, status: number, code: string, message: string, extra: { fields?: FieldErrors; details?: unknown } = {}): void {
  const body: ApiErrorBody = { error: { code, message, requestId: req.requestId } };
  if (extra.fields && Object.keys(extra.fields).length > 0) body.error.fields = extra.fields;
  if (extra.details !== undefined) body.error.details = extra.details;
  res.status(status).json(body);
}

export const notFoundHandler: RequestHandler = (req, res) => {
  send(req, res, 404, 'route_not_found', `There is no ${req.method} ${req.path} in this API. See /docs for the list of routes.`);
};

// Unique rules of the database, in words.
const UNIQUE_MESSAGES: Record<string, { message: string; field?: string }> = {
  employees_email_key: { message: 'Another employee already uses this work email.', field: 'workEmail' },
  employees_code_key: { message: 'This employee code is already in use.' },
  users_email_key: { message: 'A login with this email already exists.', field: 'email' },
  users_employee_key: { message: 'This employee already has a login.', field: 'employeeId' },
  departments_code_key: { message: 'Another department already uses this code.', field: 'code' },
  departments_name_key: { message: 'A department with this name already exists.', field: 'name' },
  salary_components_code_key: { message: 'Another salary component already uses this code.', field: 'code' },
  salary_components_name_key: { message: 'A salary component with this name already exists.', field: 'name' },
  salary_structures_employee_month_key: { message: 'This employee already has a salary revision starting in that month.', field: 'effectiveFrom' },
  payroll_runs_period_key: { message: 'A payroll run for this month already exists.', field: 'period' },
  payslips_run_employee_key: { message: 'This employee already has a payslip in this run.' },
};

// Check rules of the database, in words. The API validates these first; this is the last line of defence.
const CHECK_MESSAGES: Record<string, string> = {
  employees_bank_last4_only: 'Only the last 4 digits of a bank account number can be stored.',
  employees_pan_last4_only: 'Only the last 4 characters of a PAN can be stored.',
  employees_uan_last4_only: 'Only the last 4 digits of a UAN can be stored.',
  payslips_bank_last4_only: 'Only the last 4 digits of a bank account number can be stored.',
  payslips_pan_last4_only: 'Only the last 4 characters of a PAN can be stored.',
  payslips_uan_last4_only: 'Only the last 4 digits of a UAN can be stored.',
  employees_exit_after_joining: 'The exit date cannot be before the joining date.',
  employees_exited_has_date: 'An employee marked as exited needs an exit date.',
  payslips_net_adds_up: 'The payslip totals do not add up.',
  payroll_attendance_fits_month: 'Leave and absent days add up to more than a month.',
  users_employee_needs_link: 'An Employee login must be linked to an employee record.',
};

function databaseError(err: unknown): { status: number; code: string; message: string; fields?: FieldErrors } | null {
  const code = pgCode(err);
  const e = err as PgError;
  switch (code) {
    case '23505': {
      const known = e.constraint ? UNIQUE_MESSAGES[e.constraint] : undefined;
      return {
        status: 409,
        code: 'already_exists',
        message: known?.message ?? 'A record with the same value already exists.',
        fields: known?.field ? { [known.field]: known.message } : undefined,
      };
    }
    case '23503':
      return { status: 409, code: 'in_use', message: 'This record is linked to other records, so it cannot be removed or pointed at something that does not exist.' };
    case '23514': {
      const known = e.constraint ? CHECK_MESSAGES[e.constraint] : undefined;
      return { status: 422, code: 'rule_violation', message: known ?? 'The data breaks a rule of the database and was not saved.' };
    }
    case '23502':
      return { status: 422, code: 'rule_violation', message: 'A required value is missing, so nothing was saved.' };
    case '22001':
    case '22003':
    case '22P02':
      return { status: 400, code: 'bad_value', message: 'One of the values is too long, too large or in the wrong form.' };
    // Raised by the triggers in migrations/002_workflow_guards.sql. Their text is written for people.
    case 'PL001':
      return { status: 409, code: 'run_locked', message: e.message ?? 'This payroll run is locked and cannot be edited.' };
    case 'PL002':
      return { status: 403, code: 'audit_read_only', message: e.message ?? 'The audit log cannot be changed.' };
    case 'PL003':
      return { status: 409, code: 'invalid_transition', message: e.message ?? 'This payroll run cannot move to that stage.' };
    case '40001':
    case '40P01':
    case '55P03':
      return { status: 409, code: 'busy', message: 'Someone else was changing the same record at that moment. Nothing was saved; please try again.' };
    default:
      return null;
  }
}

export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, _next) => {
  if (res.headersSent) {
    // The response already started (a download that failed half-way): cut the connection.
    console.error(`[error] ${req.requestId ?? '-'} ${req.method} ${req.path} failed after the response started: ${safeDbMessage(err)}`);
    res.destroy();
    return;
  }
  // A failed download must not save the error text as a file.
  res.removeHeader('Content-Disposition');

  if (err instanceof HttpError) {
    send(req, res, err.status, err.code, err.message, { fields: err.fields, details: err.details });
    return;
  }
  if (err instanceof PayrollError) {
    send(req, res, 422, err.code, err.message, { details: err.details });
    return;
  }

  const e = err as { type?: string; status?: number; stack?: string };
  if (e?.type === 'entity.parse.failed') {
    send(req, res, 400, 'bad_json', 'The request body is not valid JSON.');
    return;
  }
  if (e?.type === 'entity.too.large') {
    send(req, res, 413, 'too_large', 'The request is too large. A CSV import can be at most 200 KB.');
    return;
  }
  if (e?.type === 'charset.unsupported' || e?.type === 'encoding.unsupported') {
    send(req, res, 415, 'unsupported_encoding', 'The request body must be UTF-8 JSON.');
    return;
  }

  const known = databaseError(err);
  if (known) {
    // Rule violations that the API should have caught earlier are worth a line in the log.
    if (known.status === 422) console.warn(`[error] ${req.requestId ?? '-'} ${req.method} ${req.path}: database rule: ${safeDbMessage(err)}`);
    send(req, res, known.status, known.code, known.message, { fields: known.fields });
    return;
  }
  if (isTransientDbError(err)) {
    console.warn(`[error] ${req.requestId ?? '-'} ${req.method} ${req.path}: database unavailable: ${safeDbMessage(err)}`);
    res.setHeader('Retry-After', '3');
    send(req, res, 503, 'unavailable', 'The database is waking up. Nothing was changed; please try again in a few seconds.');
    return;
  }

  console.error(`[error] ${req.requestId ?? '-'} ${req.method} ${req.path}: ${safeDbMessage(e?.stack ?? err)}`);
  send(req, res, 500, 'server_error', `Something went wrong on the server and nothing was changed. If it keeps happening, quote request id ${req.requestId ?? 'unknown'}.`);
};
