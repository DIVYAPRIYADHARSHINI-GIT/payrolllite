// Calendar helpers. Dates are 'YYYY-MM-DD' strings and payroll months are 'YYYY-MM' strings.
// Nothing here uses the computer's time zone, so a date can never slip to the day before.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY_MS = 86_400_000;

export const PERIOD_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
export const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function periodParts(period: string): [number, number] {
  const match = PERIOD_RE.exec(period);
  if (!match) throw new RangeError(`"${period}" is not a payroll month. Use the form YYYY-MM.`);
  return [Number(match[1]), Number(match[2])];
}

/** True for a real calendar date written as YYYY-MM-DD (2026-02-30 is not one). */
export function isValidDate(value: string): boolean {
  const match = DATE_RE.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function isValidPeriod(value: string): boolean {
  return PERIOD_RE.test(value);
}

/** Whole days since 1 January 1970. Lets two dates be compared and subtracted. */
export function dayNumber(date: string): number {
  if (!isValidDate(date)) throw new RangeError(`"${date}" is not a date. Use the form YYYY-MM-DD.`);
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

export function daysInMonth(period: string): number {
  const [year, month] = periodParts(period);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** '2026-11' -> '2026-11-01' */
export function periodStart(period: string): string {
  periodParts(period);
  return `${period}-01`;
}

/** '2026-11' -> '2026-11-30' */
export function periodEnd(period: string): string {
  return `${period}-${String(daysInMonth(period)).padStart(2, '0')}`;
}

/** '2026-11-17' -> '2026-11' */
export function periodOf(date: string): string {
  if (!isValidDate(date)) throw new RangeError(`"${date}" is not a date. Use the form YYYY-MM-DD.`);
  return date.slice(0, 7);
}

/** '2026-11' -> 'November 2026' */
export function periodLabel(period: string): string {
  const [year, month] = periodParts(period);
  return `${MONTHS[month - 1]} ${year}`;
}

/** '2026-11' -> 'Nov 2026' */
export function periodShortLabel(period: string): string {
  const [year, month] = periodParts(period);
  return `${(MONTHS[month - 1] ?? '').slice(0, 3)} ${year}`;
}

export function addMonths(period: string, count: number): string {
  const [year, month] = periodParts(period);
  const index = year * 12 + (month - 1) + count;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}

/**
 * How many days of the month the person was employed: from the joining date (or the first of the
 * month) to the exit date (or the last of the month), both included. Zero when the two do not overlap.
 */
export function employedDaysInMonth(period: string, joiningDate: string, exitDate: string | null): number {
  const start = Math.max(dayNumber(periodStart(period)), dayNumber(joiningDate));
  const end = Math.min(dayNumber(periodEnd(period)), exitDate ? dayNumber(exitDate) : Number.POSITIVE_INFINITY);
  return end >= start ? end - start + 1 : 0;
}

/** The Indian financial year (April to March) a month belongs to: '2027-02' -> 2026. */
export function financialYearOf(period: string): number {
  const [year, month] = periodParts(period);
  return month >= 4 ? year : year - 1;
}

/** 2026 -> 'FY 2026-27' */
export function financialYearLabel(year: number): string {
  return `FY ${year}-${String((year + 1) % 100).padStart(2, '0')}`;
}

/** The twelve months of a financial year, April first. */
export function financialYearPeriods(year: number): string[] {
  return Array.from({ length: 12 }, (_, i) => addMonths(`${String(year).padStart(4, '0')}-04`, i));
}

/** '2026-11-07' -> '7 Nov 2026' */
export function formatDate(date: string): string {
  if (!isValidDate(date)) throw new RangeError(`"${date}" is not a date. Use the form YYYY-MM-DD.`);
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  return `${day} ${(MONTHS[month - 1] ?? '').slice(0, 3)} ${year}`;
}

/** A moment as '30 Nov 2026, 16:05' in a time zone. */
export function formatDateTime(moment: Date, timeZone: string): string {
  // en-US, because en-GB shortens September to "Sept" while every other month has three letters.
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(moment);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('day')} ${get('month')} ${get('year')}, ${get('hour')}:${get('minute')}`;
}

/** A short name for a time zone at a moment: 'IST' for India, otherwise its offset such as 'GMT+1'. */
export function zoneLabel(timeZone: string, moment: Date): string {
  if (timeZone === 'Asia/Kolkata' || timeZone === 'Asia/Calcutta') return 'IST';
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortOffset' }).formatToParts(moment);
  return parts.find((p) => p.type === 'timeZoneName')?.value ?? timeZone;
}

/** The moment at which a wall clock in a time zone shows the given date and time. */
export function zonedTime(date: string, hour: number, minute: number, timeZone: string): Date {
  if (!isValidDate(date)) throw new RangeError(`"${date}" is not a date. Use the form YYYY-MM-DD.`);
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  const format = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  // What the wall clock in the zone shows at a moment, written as if it were UTC.
  const shown = (moment: number): number => {
    const parts = format.formatToParts(new Date(moment));
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  };
  let moment = wanted - (shown(wanted) - wanted);
  // A second pass settles the days on which the zone changes its offset.
  moment = wanted - (shown(moment) - moment);
  return new Date(moment);
}

/** Today's date in a time zone, for example todayIn('Asia/Kolkata'). */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
