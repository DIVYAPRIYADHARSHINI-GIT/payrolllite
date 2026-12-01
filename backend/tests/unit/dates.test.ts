import { describe, expect, it } from 'vitest';
import {
  addMonths,
  dayNumber,
  daysInMonth,
  employedDaysInMonth,
  financialYearLabel,
  financialYearOf,
  financialYearPeriods,
  isValidDate,
  isValidPeriod,
  periodEnd,
  periodLabel,
  periodOf,
  periodShortLabel,
  periodStart,
  todayIn,
} from '../../src/lib/dates.ts';

describe('calendar helpers', () => {
  it('knows the length of every month, including leap years', () => {
    expect(daysInMonth('2026-01')).toBe(31);
    expect(daysInMonth('2026-02')).toBe(28);
    expect(daysInMonth('2028-02')).toBe(29);
    expect(daysInMonth('2100-02')).toBe(28); // a century year that is not a leap year
    expect(daysInMonth('2026-11')).toBe(30);
    expect(daysInMonth('2026-12')).toBe(31);
  });

  it('accepts only real dates and months', () => {
    expect(isValidDate('2026-11-30')).toBe(true);
    expect(isValidDate('2028-02-29')).toBe(true);
    expect(isValidDate('2026-02-29')).toBe(false);
    expect(isValidDate('2026-11-31')).toBe(false);
    expect(isValidDate('2026-13-01')).toBe(false);
    expect(isValidDate('2026-1-1')).toBe(false);
    expect(isValidDate('30-11-2026')).toBe(false);
    expect(isValidPeriod('2026-11')).toBe(true);
    expect(isValidPeriod('2026-13')).toBe(false);
    expect(isValidPeriod('2026-00')).toBe(false);
    expect(isValidPeriod('2026-11-01')).toBe(false);
  });

  it('refuses to work with text that is not a month or a date', () => {
    expect(() => daysInMonth('2026-13')).toThrow(RangeError);
    expect(() => periodOf('2026-02-30')).toThrow(RangeError);
    expect(() => dayNumber('yesterday')).toThrow(RangeError);
  });

  it('gives the first and last day of a month', () => {
    expect(periodStart('2026-11')).toBe('2026-11-01');
    expect(periodEnd('2026-11')).toBe('2026-11-30');
    expect(periodEnd('2028-02')).toBe('2028-02-29');
    expect(periodOf('2026-11-17')).toBe('2026-11');
  });

  it('names months', () => {
    expect(periodLabel('2026-11')).toBe('November 2026');
    expect(periodShortLabel('2026-11')).toBe('Nov 2026');
    expect(periodLabel('2027-01')).toBe('January 2027');
  });

  it('adds and subtracts months across year ends', () => {
    expect(addMonths('2026-11', 1)).toBe('2026-12');
    expect(addMonths('2026-11', 2)).toBe('2027-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-03', -15)).toBe('2024-12');
    expect(addMonths('2026-11', 0)).toBe('2026-11');
  });

  it('counts days between dates', () => {
    expect(dayNumber('1970-01-01')).toBe(0);
    expect(dayNumber('2026-12-01') - dayNumber('2026-11-01')).toBe(30);
    expect(dayNumber('2028-03-01') - dayNumber('2028-02-01')).toBe(29);
  });
});

describe('days employed in a month', () => {
  it('is the whole month for someone who joined earlier and has not left', () => {
    expect(employedDaysInMonth('2026-11', '2021-06-14', null)).toBe(30);
    expect(employedDaysInMonth('2026-11', '2026-11-01', null)).toBe(30);
  });

  it('starts at the joining date', () => {
    expect(employedDaysInMonth('2026-11', '2026-11-17', null)).toBe(14); // 17th to 30th, both included
    expect(employedDaysInMonth('2026-11', '2026-11-30', null)).toBe(1);
  });

  it('ends at the exit date', () => {
    expect(employedDaysInMonth('2026-11', '2021-06-14', '2026-11-10')).toBe(10);
    expect(employedDaysInMonth('2026-11', '2021-06-14', '2026-11-30')).toBe(30);
    expect(employedDaysInMonth('2026-11', '2021-06-14', '2026-12-05')).toBe(30);
  });

  it('handles joining and leaving in the same month', () => {
    expect(employedDaysInMonth('2026-11', '2026-11-05', '2026-11-20')).toBe(16);
  });

  it('is zero before joining and after leaving', () => {
    expect(employedDaysInMonth('2026-10', '2026-11-17', null)).toBe(0);
    expect(employedDaysInMonth('2026-12', '2021-06-14', '2026-11-10')).toBe(0);
  });
});

describe('financial year (April to March)', () => {
  it('finds the financial year of a month', () => {
    expect(financialYearOf('2026-04')).toBe(2026);
    expect(financialYearOf('2026-11')).toBe(2026);
    expect(financialYearOf('2027-03')).toBe(2026);
    expect(financialYearOf('2026-03')).toBe(2025);
  });

  it('labels it', () => {
    expect(financialYearLabel(2026)).toBe('FY 2026-27');
    expect(financialYearLabel(2099)).toBe('FY 2099-00');
  });

  it('lists its twelve months, April first', () => {
    const months = financialYearPeriods(2026);
    expect(months).toHaveLength(12);
    expect(months[0]).toBe('2026-04');
    expect(months[8]).toBe('2026-12');
    expect(months[9]).toBe('2027-01');
    expect(months[11]).toBe('2027-03');
  });
});

describe('today in a time zone', () => {
  it('uses the calendar of that time zone, not of the server', () => {
    // 20:00 UTC on 30 November is already 01:30 on 1 December in India.
    const moment = new Date('2026-11-30T20:00:00Z');
    expect(todayIn('Asia/Kolkata', moment)).toBe('2026-12-01');
    expect(todayIn('UTC', moment)).toBe('2026-11-30');
    expect(todayIn('America/Los_Angeles', moment)).toBe('2026-11-30');
  });
});
