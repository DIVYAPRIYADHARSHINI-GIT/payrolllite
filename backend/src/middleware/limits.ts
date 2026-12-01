// Rate limits. Switched off as a whole with RATE_LIMITS=false (used by most automated tests).
// Counters live in memory, which is correct for the single instance this API runs on.
import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { cfg } from '../context.ts';

type Options = {
  windowMs: number;
  max: number;
  /** Count per network address (default) or per signed-in person (routes behind authentication). */
  by?: 'ip' | 'user';
  /** Shown to the person when the limit is reached. */
  message: string;
  /** Count only failed requests (used for sign-in, so normal use never runs into the limit). */
  failedOnly?: boolean;
};

export function limiter(options: Options): RequestHandler {
  if (!cfg().rateLimits) return (_req, _res, next) => next();
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skipSuccessfulRequests: options.failedOnly ?? false,
    keyGenerator: (req: Request) => (options.by === 'user' && req.actor ? `u:${req.actor.id}` : ipKeyGenerator(req.ip ?? '0.0.0.0')),
    handler: (req, res) => {
      res.status(429).json({ error: { code: 'rate_limited', message: options.message, requestId: req.requestId } });
    },
  });
}

/** The limits used by the routes. Built once, after the configuration is loaded. */
export type Limits = {
  /** Every API request, per network address. */
  api: RequestHandler;
  /** Failed sign-in attempts, per network address. */
  login: RequestHandler;
  /** Password changes and resets, per person. */
  password: RequestHandler;
  /** Changes to data, per person. */
  write: RequestHandler;
  /** PDF and CSV downloads, per person. */
  download: RequestHandler;
  /** Payroll calculations and CSV imports, per person. */
  heavy: RequestHandler;
  /** Demo data resets, per network address. */
  reset: RequestHandler;
};

let limits: Limits | null = null;

export function buildLimits(): Limits {
  limits = {
    api: limiter({ windowMs: 60_000, max: 300, message: 'Too many requests. Please wait a minute and try again.' }),
    login: limiter({ windowMs: 15 * 60_000, max: 10, failedOnly: true, message: 'Too many failed sign-in attempts. Please wait 15 minutes and try again.' }),
    password: limiter({ windowMs: 15 * 60_000, max: 10, by: 'user', message: 'Too many password attempts. Please wait 15 minutes and try again.' }),
    write: limiter({ windowMs: 60_000, max: 120, by: 'user', message: 'You are making changes very quickly. Please wait a moment and try again.' }),
    download: limiter({ windowMs: 5 * 60_000, max: 60, by: 'user', message: 'Too many downloads in a short time. Please wait a few minutes and try again.' }),
    heavy: limiter({ windowMs: 60_000, max: 20, by: 'user', message: 'Too many calculations in a short time. Please wait a minute and try again.' }),
    reset: limiter({ windowMs: 60 * 60_000, max: 6, message: 'The demo data was reset several times recently. Please try again later.' }),
  };
  return limits;
}

export function getLimits(): Limits {
  return limits ?? buildLimits();
}
