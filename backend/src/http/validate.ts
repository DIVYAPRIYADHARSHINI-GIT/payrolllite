// Input validation: shared field rules and the conversion of a failed check into a clear error.
//
// The rules below avoid zod transforms on purpose, so the same schemas can be turned into the
// request documentation (OpenAPI) and the documentation always matches what the server accepts.
import { z } from 'zod';
import { DATE_RE, isValidDate, PERIOD_RE } from '../lib/dates.ts';
import { formatINR } from '../lib/money.ts';
import { HttpError, type FieldErrors } from './errors.ts';

const LABELS: Record<string, string> = {
  amountPaise: 'Amount',
  percentBp: 'Percentage',
  percentOf: 'Percentage base',
  capPaise: 'Upper limit',
  calcType: 'Rule type',
  workEmail: 'Work email',
  fullName: 'Full name',
  bankAccountLast4: 'Account number (last 4 digits)',
  panLast4: 'PAN (last 4 characters)',
  uanLast4: 'UAN (last 4 digits)',
  bankIfsc: 'IFSC code',
  departmentId: 'Department',
  employeeId: 'Employee',
  componentId: 'Component',
  csv: 'CSV text',
  effectiveFrom: 'Effective month',
  expectedVersion: 'Run version',
  paidLeaveDays: 'Paid leave',
  unpaidLeaveDays: 'Unpaid leave',
  absentDays: 'Absent days',
};

/** "joiningDate" -> "Joining date" */
export function fieldLabel(key: string): string {
  const known = LABELS[key];
  if (known) return known;
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function unknownFieldMessage(key: string): string {
  if (/account|acct|iban/i.test(key)) {
    return `"${key}" is not accepted. Send only bankAccountLast4 (the last 4 digits). Full account numbers are never stored.`;
  }
  if (/pan|aadhaar|aadhar|uan|ssn|passport/i.test(key)) {
    return `"${key}" is not accepted. Full identity numbers are never stored; only the last 4 characters can be saved.`;
  }
  return `"${key}" is not a field of this request.`;
}

/** Turns a failed zod check into a 400 error with one message per field. */
export function validationError(error: z.ZodError, part: 'body' | 'query' | 'params'): HttpError {
  const fields: FieldErrors = {};
  for (const issue of error.issues) {
    const path = issue.path.map(String);
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) fields[[...path, key].join('.')] ??= unknownFieldMessage(key);
      continue;
    }
    const key = path.length ? path.join('.') : '_';
    if (fields[key]) continue;
    const name = [...path].reverse().find((segment) => !/^\d+$/.test(segment));
    const label = name ? fieldLabel(name) : 'This value';
    if (/received undefined$/.test(issue.message) || /received null$/.test(issue.message)) fields[key] = `${label} is required.`;
    else if (/^Invalid (input|option)/.test(issue.message)) fields[key] = `${label} is not valid.`;
    else fields[key] = issue.message;
  }
  const messages = Object.values(fields);
  const fallback = part === 'body' ? 'The request body is not valid.' : part === 'query' ? 'The filters in the address are not valid.' : 'The address is not valid.';
  const first = messages[0] ?? fallback;
  const more = messages.length - 1;
  const message = more > 0 ? `${first} (${more} more ${more === 1 ? 'problem' : 'problems'}.)` : first;
  return new HttpError(400, 'validation_failed', message, { fields });
}

// ---- ids, dates, paging --------------------------------------------------------------------

/** A positive database id taken from the path or the address (arrives as text). */
export const zId = z.coerce.number({ error: 'Must be a number.' }).int('Must be a whole number.').positive('Must be a positive number.').max(Number.MAX_SAFE_INTEGER, 'Is too large.');

/** A positive database id inside a JSON body. */
export const zBodyId = (label: string) =>
  z.number({ error: `${label} is required.` }).int(`${label} is not valid.`).positive(`${label} is not valid.`).max(Number.MAX_SAFE_INTEGER, `${label} is not valid.`);

/** A payroll month, 'YYYY-MM'. */
export const zPeriod = (label = 'Month') => z.string({ error: `${label} is required.` }).regex(PERIOD_RE, `${label} must have the form YYYY-MM, for example 2026-11.`);

/** A calendar date, 'YYYY-MM-DD'. */
export const zDate = (label: string) =>
  z
    .string({ error: `${label} is required.` })
    .regex(DATE_RE, `${label} must be a date in the form YYYY-MM-DD.`)
    .refine(isValidDate, `${label} is not a real calendar date.`);

/** An optional calendar date. Empty text is accepted and saved as "no date", so a form can leave it blank. */
export const zOptionalDate = (label: string) =>
  z
    .string({ error: `${label} must be a date in the form YYYY-MM-DD.` })
    .trim()
    .regex(/^(\d{4}-\d{2}-\d{2})?$/, `${label} must be a date in the form YYYY-MM-DD.`)
    .refine((value) => value === '' || isValidDate(value), `${label} is not a real calendar date.`)
    .nullable()
    .optional();

export const zPage = z.coerce.number({ error: 'Page must be a number.' }).int('Page must be a whole number.').min(1, 'Page starts at 1.').max(100_000, 'Page is too large.').default(1);

export const zPageSize = (fallback = 25, max = 100) =>
  z.coerce.number({ error: 'Page size must be a number.' }).int('Page size must be a whole number.').min(1, 'Page size must be at least 1.').max(max, `Page size can be at most ${max}.`).default(fallback);

// ---- text ----------------------------------------------------------------------------------

// Control characters and text-direction overrides, which can hide or reorder what is shown.
// eslint-disable-next-line no-control-regex
const SINGLE_LINE = /^[^\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]*$/;
// eslint-disable-next-line no-control-regex
const MULTI_LINE = /^[^\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]*$/;

/** Required one-line text (names, titles). Surrounding spaces are removed. */
export const zLine = (label: string, min: number, max: number) =>
  z
    .string({ error: `${label} is required.` })
    .trim()
    .min(1, `${label} is required.`)
    .min(min, `${label} must be at least ${min} characters.`)
    .max(max, `${label} must be at most ${max} characters.`)
    .regex(SINGLE_LINE, `${label} contains characters that are not allowed.`);

/** Optional one-line text. Empty text is accepted and saved as "no value". */
export const zOptionalLine = (label: string, max: number) =>
  z
    .string({ error: `${label} must be text.` })
    .trim()
    .max(max, `${label} must be at most ${max} characters.`)
    .regex(SINGLE_LINE, `${label} contains characters that are not allowed.`)
    .nullable()
    .optional();

/** Required multi-line text (details, reasons). */
export const zText = (label: string, min: number, max: number) =>
  z
    .string({ error: `${label} is required.` })
    .trim()
    .min(1, `${label} is required.`)
    .min(min, `${label} must be at least ${min} characters.`)
    .max(max, `${label} must be at most ${max} characters.`)
    .regex(MULTI_LINE, `${label} contains characters that are not allowed.`);

/** A reason typed by a person, required for unlocking, sending back and reopening a payroll run. */
export const zReason = zText('Reason', 5, 500);

export const zEmail = (label = 'Email') =>
  z
    .string({ error: `${label} is required.` })
    .trim()
    .toLowerCase()
    .min(1, `${label} is required.`)
    .max(254, `${label} is too long.`)
    .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, `Enter a valid email address.`);

/** One of a fixed list of values, with a message that names the choices. */
export const zEnum = <const T extends readonly [string, ...string[]]>(label: string, values: T) => z.enum(values, { error: `${label} must be one of: ${values.join(', ')}.` });

/** Text sent as '' or missing becomes null. Used by services before saving optional text. */
export function emptyToNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

// ---- numbers and money ---------------------------------------------------------------------

/** An amount in whole paise. */
export const zPaise = (label: string, min: number, max: number) =>
  z
    .number({ error: `${label} is required.` })
    .int(`${label} must be a whole number of paise.`)
    .min(min, min > 0 ? `${label} must be more than ${formatINR(0)}.` : `${label} cannot be negative.`)
    .max(max, `${label} can be at most ${formatINR(max)}.`);

/** A number of days in whole or half days. */
export const zHalfDays = (label: string) =>
  z
    .number({ error: `${label} is required.` })
    .min(0, `${label} cannot be negative.`)
    .max(31, `${label} cannot be more than 31.`)
    .multipleOf(0.5, `${label} must be in whole or half days.`);

// ---- sensitive numbers ---------------------------------------------------------------------

// Nine or more digits in a row (spaces and hyphens between them are ignored): the length of bank
// account, Aadhaar and card numbers. Also the PAN pattern (five letters, four digits, one letter).
const LONG_DIGIT_RUN = /(?:\d[ -]?){9,}/;
const PAN_PATTERN = /\b[A-Za-z]{5}\d{4}[A-Za-z]\b/;

export function looksLikeFullNumber(text: string): boolean {
  return LONG_DIGIT_RUN.test(text) || PAN_PATTERN.test(text);
}

export const FULL_NUMBER_MESSAGE = 'Remove the long number. For safety, PayrollLite never stores full bank account or identity numbers. Give only the last 4 digits.';

/** Multi-line free text that must not contain a full bank account or identity number. */
export const zSafeText = (label: string, min: number, max: number) => zText(label, min, max).refine((value) => !looksLikeFullNumber(value), FULL_NUMBER_MESSAGE);

/** The same, but the text may be left empty. */
export const zOptionalSafeText = (label: string, max: number) =>
  z
    .string({ error: `${label} must be text.` })
    .trim()
    .max(max, `${label} must be at most ${max} characters.`)
    .regex(MULTI_LINE, `${label} contains characters that are not allowed.`)
    .refine((value) => !looksLikeFullNumber(value), FULL_NUMBER_MESSAGE);

/** Optional one-line note that must not contain a full bank account or identity number. */
export const zSafeNote = (label: string, max: number) =>
  z
    .string({ error: `${label} must be text.` })
    .trim()
    .max(max, `${label} must be at most ${max} characters.`)
    .regex(SINGLE_LINE, `${label} contains characters that are not allowed.`)
    .refine((value) => !looksLikeFullNumber(value), FULL_NUMBER_MESSAGE);

/** Exactly four digits: the only part of an account or UAN number that can be saved. */
export const zLast4Digits = (label: string) =>
  z
    .string({ error: `${label} must be text.` })
    .trim()
    .regex(/^(\d{4})?$/, `${label}: enter only the last 4 digits. Full numbers are never stored.`)
    .nullable()
    .optional();

/** Exactly four letters or digits: the only part of a PAN that can be saved. */
export const zLast4Alnum = (label: string) =>
  z
    .string({ error: `${label} must be text.` })
    .trim()
    .toUpperCase()
    .regex(/^([A-Z0-9]{4})?$/, `${label}: enter only the last 4 characters. Full numbers are never stored.`)
    .nullable()
    .optional();
