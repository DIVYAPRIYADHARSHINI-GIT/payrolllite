// Rate limits. Switched off as a whole with RATE_LIMITS=false (used by most automated tests).
// Counters live in memory, which is correct for the single instance this API runs on.
import { createHash } from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { cfg } from '../context.ts';

type Options = {
  windowMs: number;
  max: number;
  /**
   * What a counter belongs to: a network address (default), a signed-in person (routes behind
   * authentication), or an address together with the email somebody is trying to sign in as.
   */
  by?: 'ip' | 'user' | 'login';
  /** Shown to the person when the limit is reached. */
  message: string;
  /** Count only failed requests (used for sign-in, so normal use never runs into the limit). */
  failedOnly?: boolean;
};

/** A short, fixed-size stand-in for the email of a sign-in request, so a counter never stores the email itself. */
function emailKey(req: Request): string {
  const email = (req.body as { email?: unknown } | null | undefined)?.email;
  return typeof email === 'string' ? createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 16) : '';
}

export function limiter(options: Options): RequestHandler {
  if (!cfg().rateLimits) return (_req, _res, next) => next();
  return rateLimit({
    windowMs: options.windowMs,
    limit: options.max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skipSuccessfulRequests: options.failedOnly ?? false,
    keyGenerator: (req: Request) => {
      if (options.by === 'user' && req.actor) return `u:${req.actor.id}`;
      const address = ipKeyGenerator(req.ip ?? '0.0.0.0');
      return options.by === 'login' ? `${address}|${emailKey(req)}` : address;
    },
    handler: (req, res) => {
      res.status(429).json({ error: { code: 'rate_limited', message: options.message, requestId: req.requestId } });
    },
  });
}

/** The limits used by the routes. Built once, after the configuration is loaded. */
export type Limits = {
  /** Every API request, per network address. */
  api: RequestHandler;
  /** Failed sign-in attempts for one account from one network address. */
  login: RequestHandler;
  /** Failed sign-in attempts from one network address, whatever the account. */
  loginAddress: RequestHandler;
  /** Demo sign-ins (which need no password), per network address. */
  demoLogin: RequestHandler;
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
    // A whole office usually reaches the server from one address, so the limits per address are
    // sized for many people working at once, and a wrong password only counts against its own account.
    api: limiter({ windowMs: 60_000, max: 600, message: 'Too many requests. Please wait a minute and try again.' }),
    login: limiter({ windowMs: 15 * 60_000, max: 10, by: 'login', failedOnly: true, message: 'Too many failed sign-in attempts for this account. Please wait 15 minutes and try again.' }),
    loginAddress: limiter({ windowMs: 15 * 60_000, max: 60, failedOnly: true, message: 'Too many failed sign-in attempts from your network. Please wait 15 minutes and try again.' }),
    demoLogin: limiter({ windowMs: 60_000, max: 60, message: 'Too many demo sign-ins. Please wait a minute and try again.' }),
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
