// Process-wide state created once at start-up: the configuration and the start time.
import type { Config } from './config.ts';
import { todayIn } from './lib/dates.ts';

export const APP_NAME = 'PayrollLite';
export const VERSION = '1.0.0';

let config: Config | null = null;
let startedAt = Date.now();

export function setConfig(value: Config | null): void {
  config = value;
  startedAt = Date.now();
}

export function cfg(): Config {
  if (!config) throw new Error('PayrollLite is not initialised');
  return config;
}

/** The calendar date of a moment in the company's time zone, 'YYYY-MM-DD'. */
export function today(moment: Date): string {
  return todayIn(cfg().timeZone, moment);
}

export function uptimeSeconds(): number {
  return Math.round((Date.now() - startedAt) / 1000);
}
