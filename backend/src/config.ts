// Reads and validates environment variables once, at start-up.
// A missing or wrong value stops the server with a message that names the variable (never its value).
import { z } from 'zod';

const TRUE = ['1', 'true', 'yes', 'on'];

const flag = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === '' ? fallback : TRUE.includes(v.trim().toLowerCase())));

const int = (fallback: number, min: number, max: number) =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v.trim() === '') return fallback;
      const n = Number(v);
      if (!Number.isInteger(n) || n < min || n > max) {
        ctx.addIssue({ code: 'custom', message: `must be a whole number between ${min} and ${max}` });
        return z.NEVER;
      }
      return n;
    });

/**
 * A connection string as people actually paste it: with spaces around it, wrapped in quotes, or
 * as the whole "psql '...'" command that database dashboards show.
 */
const cleanUrl = (value: string): string =>
  value
    .trim()
    .replace(/^psql\s+/i, '')
    .replace(/^['"]+|['"]+$/g, '')
    .trim();

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: int(4340, 0, 65535),
  LISTEN_HOST: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === '' ? undefined : v.trim())),
  DATABASE_URL: z
    .string({ error: 'is required (the PostgreSQL connection string)' })
    .transform(cleanUrl)
    .refine((v) => /^postgres(ql)?:\/\//.test(v), 'must start with postgres:// or postgresql://'),
  JWT_SECRET: z.string({ error: 'is required' }).min(32, 'must be at least 32 characters long'),
  JWT_EXPIRES_HOURS: int(8, 1, 72),
  CORS_ORIGINS: z.string().default('http://localhost:5340'),
  TRUST_PROXY_HOPS: int(0, 0, 5),
  DEMO_MODE: flag(false),
  SEED_DEMO: z.string().optional(),
  ADMIN_EMAIL: z.string().optional(),
  ADMIN_PASSWORD: z.string().optional(),
  ADMIN_NAME: z.string().optional(),
  RATE_LIMITS: flag(true),
  FAST_PASSWORD_HASH: flag(false),
  LOG_REQUESTS: flag(true),
  TIME_ZONE: z.string().trim().min(1).default('Asia/Kolkata'),
  FIXED_NOW: z.string().optional(),
});

export type Config = {
  env: 'development' | 'test' | 'production';
  port: number;
  /** The network address the server listens on. */
  host: string;
  databaseUrl: string;
  jwtSecret: string;
  jwtExpiresHours: number;
  corsOrigins: string[];
  /** How many reverse proxies sit in front of the server (0 when it is reached directly, 3 on Render). */
  trustProxyHops: number;
  /** Shows the demo logins on the sign-in page, protects the demo accounts and allows "Reset demo data". */
  demoMode: boolean;
  /** Load the demo company into an empty database at start-up. */
  seedDemo: boolean;
  /** The first HR Admin login, created at start-up when nobody can sign in as HR Admin yet. */
  adminEmail: string | null;
  adminPassword: string | null;
  adminName: string;
  rateLimits: boolean;
  fastPasswordHash: boolean;
  logRequests: boolean;
  /** The time zone that decides "today" and "this month". */
  timeZone: string;
  /** Tests only: the moment the application treats as "now". Always null in production. */
  fixedNow: Date | null;
};

export class ConfigError extends Error {}

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.') || 'environment'}: ${i.message}`);
    throw new ConfigError(`PayrollLite cannot start. Fix these environment variables:\n${lines.join('\n')}`);
  }
  const e = parsed.data;
  const production = e.NODE_ENV === 'production';

  const corsOrigins = e.CORS_ORIGINS.split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  corsOrigins.forEach((origin, index) => {
    let ok = false;
    try {
      const u = new URL(origin);
      ok = (u.protocol === 'https:' || u.protocol === 'http:') && u.origin === origin;
    } catch {
      ok = false;
    }
    if (!ok) {
      throw new ConfigError(
        `PayrollLite cannot start. CORS_ORIGINS must be a comma-separated list of exact origins such as https://payrolllite.vercel.app (no path, no trailing slash, no wildcard). The entry at position ${index + 1} is not valid.`,
      );
    }
  });

  if (!isTimeZone(e.TIME_ZONE)) {
    throw new ConfigError('PayrollLite cannot start. TIME_ZONE must be a time zone name such as Asia/Kolkata.');
  }

  let fixedNow: Date | null = null;
  if (!production && e.FIXED_NOW !== undefined && e.FIXED_NOW.trim() !== '') {
    fixedNow = new Date(e.FIXED_NOW.trim());
    if (Number.isNaN(fixedNow.getTime())) {
      throw new ConfigError('PayrollLite cannot start. FIXED_NOW must be a date and time such as 2026-11-30T05:00:00Z.');
    }
  }

  return {
    env: e.NODE_ENV,
    port: e.PORT,
    // During development and tests the server is reachable from this computer only.
    // A deployed server has to accept connections from outside (Render requires 0.0.0.0).
    host: e.LISTEN_HOST ?? (production ? '0.0.0.0' : '127.0.0.1'),
    databaseUrl: e.DATABASE_URL,
    jwtSecret: e.JWT_SECRET,
    jwtExpiresHours: e.JWT_EXPIRES_HOURS,
    corsOrigins,
    trustProxyHops: e.TRUST_PROXY_HOPS,
    demoMode: e.DEMO_MODE,
    seedDemo: e.SEED_DEMO === undefined || e.SEED_DEMO.trim() === '' ? e.DEMO_MODE : TRUE.includes(e.SEED_DEMO.trim().toLowerCase()),
    adminEmail: e.ADMIN_EMAIL?.trim().toLowerCase() || null,
    adminPassword: e.ADMIN_PASSWORD || null,
    adminName: e.ADMIN_NAME?.trim() || 'Administrator',
    rateLimits: e.RATE_LIMITS,
    // These two switches exist for the automated tests only; production always ignores them.
    fastPasswordHash: production ? false : e.FAST_PASSWORD_HASH,
    logRequests: e.LOG_REQUESTS,
    timeZone: e.TIME_ZONE,
    fixedNow,
  };
}
