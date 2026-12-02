// How things are shown: money, dates, and the words for each status.
// Money always arrives as whole paise; dates as 'YYYY-MM-DD'; months as 'YYYY-MM'; moments as ISO text in UTC.
import type { AdjustmentType, AuditAction, EmployeeStatus, RequestCategory, RequestStatus, Role, RunAction, RunStatus } from '../../../shared/api-types.ts';

// ---- time zone -----------------------------------------------------------------------------

let timeZone = 'Asia/Kolkata';
let dateTimeFormat: Intl.DateTimeFormat | null = null;

/** Times are shown in the company's time zone (the server says which), not the viewer's. */
export function setTimeZone(zone: string): void {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    timeZone = zone;
    dateTimeFormat = null;
  } catch {
    // An unknown zone name: keep the default.
  }
}

export function zoneName(): string {
  if (timeZone === 'Asia/Kolkata' || timeZone === 'Asia/Calcutta') return 'IST';
  return timeZone;
}

// ---- money ---------------------------------------------------------------------------------

const INR = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 13776150 -> "₹1,37,761.50" */
export const inr = (paise: number): string => INR.format(paise / 100);

function short(value: number): string {
  const text = value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2);
  return text.includes('.') ? text.replace(/\.?0+$/, '') : text;
}

/** A short amount for chart axes and headlines: "₹22.65 L", "₹2.32 Cr". */
export function inrCompact(paise: number): string {
  const rupees = paise / 100;
  const size = Math.abs(rupees);
  const sign = rupees < 0 ? '-' : '';
  if (size >= 1e7) return `${sign}₹${short(size / 1e7)} Cr`;
  if (size >= 1e5) return `${sign}₹${short(size / 1e5)} L`;
  if (size >= 1e3) return `${sign}₹${short(size / 1e3)}K`;
  return `${sign}₹${Math.round(size)}`;
}

/** Paise as the text of a rupee input: 8500000 -> "85000", 235050 -> "2350.50". */
export function rupeeText(paise: number | null | undefined): string {
  if (paise === null || paise === undefined) return '';
  const whole = Math.trunc(paise / 100);
  const rest = Math.abs(paise % 100);
  return rest === 0 ? String(whole) : `${whole}.${String(rest).padStart(2, '0')}`;
}

/** The text of a rupee input as paise, or null when it is not an amount. Accepts "1,25,000.50". */
export function parseRupees(text: string): number | null {
  const clean = text.replace(/[\s,₹]/g, '');
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(clean)) return null;
  const [whole = '0', fraction = ''] = clean.split('.');
  return Number(whole) * 100 + Number(`${fraction}00`.slice(0, 2));
}

/** Basis points as a percentage: 4000 -> "40%", 1250 -> "12.5%". */
export function percentText(basisPoints: number): string {
  return `${Number((basisPoints / 100).toFixed(2))}%`;
}

/** "12.5" -> 1250 basis points, or null when it is not a percentage. */
export function parsePercent(text: string): number | null {
  const clean = text.replace(/[\s%]/g, '');
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}

export const fmtDays = (days: number): string => (Number.isInteger(days) ? String(days) : days.toFixed(1));

/** Only the last four characters are ever stored, so that is all there is to show. */
export const masked = (last4: string | null | undefined): string => (last4 ? `•••• ${last4}` : '—');

// ---- dates ---------------------------------------------------------------------------------

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** '2026-11-30' -> '30 Nov 2026' */
export function fmtDate(date: string | null | undefined): string {
  if (!date) return '—';
  const [year, month, day] = date.slice(0, 10).split('-').map(Number);
  const name = MONTHS[(month ?? 0) - 1];
  if (!year || !name || !day) return date;
  return `${day} ${name.slice(0, 3)} ${year}`;
}

/** '2026-11' -> 'November 2026' */
export function periodLabel(period: string): string {
  const [year, month] = period.split('-').map(Number);
  const name = MONTHS[(month ?? 0) - 1];
  return year && name ? `${name} ${year}` : period;
}

/** A moment as '30 Nov 2026, 16:05' in the company's time zone. */
export function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const moment = new Date(iso);
  if (Number.isNaN(moment.getTime())) return '—';
  // en-US, because en-GB and en-IN shorten September to "Sept" while every other month has three letters.
  dateTimeFormat ??= new Intl.DateTimeFormat('en-US', { timeZone, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const parts = dateTimeFormat.formatToParts(moment);
  const get = (type: string): string => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('day')} ${get('month')} ${get('year')}, ${get('hour')}:${get('minute')}`;
}

/** Today's date in the company's time zone, as 'YYYY-MM-DD'. */
export function todayText(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/** Moves a 'YYYY-MM' month forward or back. */
export function addMonths(period: string, count: number): string {
  const [year = 0, month = 1] = period.split('-').map(Number);
  const index = year * 12 + (month - 1) + count;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/** This month in the company's time zone, as 'YYYY-MM'. */
export const currentPeriod = (): string => todayText().slice(0, 7);

/** Every month from `from` to `to` (both 'YYYY-MM'), newest first. */
export function monthRange(from: string, to: string): string[] {
  const months: string[] = [];
  for (let month = to; month >= from && months.length < 240; month = addMonths(month, -1)) months.push(month);
  return months;
}

// ---- words ---------------------------------------------------------------------------------

export const ROLE_LABEL: Record<Role, string> = { hr_admin: 'HR Admin', finance: 'Finance', employee: 'Employee' };

export const RUN_STATUS_LABEL: Record<RunStatus, string> = { draft: 'Draft', preview: 'Preview', locked: 'Locked', approved: 'Approved', released: 'Released' };

export const EMPLOYEE_STATUS_LABEL: Record<EmployeeStatus, string> = { active: 'Active', inactive: 'Inactive', exited: 'Exited' };

export const ADJUSTMENT_LABEL: Record<AdjustmentType, string> = {
  bonus: 'Bonus',
  arrears: 'Arrears',
  other_earning: 'Other earning',
  reimbursement: 'Reimbursement',
  loan_recovery: 'Loan recovery',
  advance_recovery: 'Advance recovery',
  other_deduction: 'Other deduction',
};

/** Where an adjustment lands on the payslip. */
export const ADJUSTMENT_KIND: Record<AdjustmentType, 'earning' | 'reimbursement' | 'deduction'> = {
  bonus: 'earning',
  arrears: 'earning',
  other_earning: 'earning',
  reimbursement: 'reimbursement',
  loan_recovery: 'deduction',
  advance_recovery: 'deduction',
  other_deduction: 'deduction',
};

export const REQUEST_STATUS_LABEL: Record<RequestStatus, string> = { open: 'Open', in_review: 'In review', resolved: 'Resolved', rejected: 'Rejected' };

export const REQUEST_CATEGORY_LABEL: Record<RequestCategory, string> = {
  attendance: 'Attendance',
  salary: 'Salary',
  deduction: 'Deduction',
  tax: 'Tax',
  bank: 'Bank details',
  personal: 'Personal details',
  other: 'Other',
};

export const AUDIT_ACTION_LABEL: Record<AuditAction, string> = {
  create: 'Created',
  update: 'Updated',
  delete: 'Deleted',
  import: 'Imported',
  calculate: 'Calculated',
  lock: 'Locked',
  unlock: 'Unlocked',
  send_back: 'Sent back',
  approve: 'Approved',
  reopen: 'Reopened',
  release: 'Released',
  reset: 'Reset',
};

const ENTITY_LABEL: Record<string, string> = {
  company: 'Company settings',
  correction_request: 'Correction request',
  demo_data: 'Demo data',
  department: 'Department',
  employee: 'Employee',
  payroll_adjustment: 'Adjustment',
  payroll_run: 'Payroll run',
  salary_component: 'Salary component',
  salary_structure: 'Salary structure',
  user: 'Login',
};

/** 'payroll_run' -> 'Payroll run' */
export function entityLabel(type: string): string {
  const known = ENTITY_LABEL[type];
  if (known) return known;
  const words = type.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const RUN_EVENT_LABEL: Record<RunAction, string> = {
  created: 'Run started',
  calculated: 'Calculated',
  preview_cleared: 'Preview cleared',
  locked: 'Locked for approval',
  unlocked: 'Unlocked',
  sent_back: 'Sent back by Finance',
  approved: 'Approved by Finance',
  reopened: 'Reopened',
  released: 'Payslips released',
};