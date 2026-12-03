// Authentication (who is this?) and authorisation (may this role do that?).
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Role } from '../api.ts';
import { readToken } from '../auth/tokens.ts';
import { cfg } from '../context.ts';
import { userRepo } from '../db/repositories/user.repo.ts';
import { forbidden, unauthorized } from '../http/errors.ts';
import { ROLE_LABEL, type Actor } from '../types.ts';

declare module 'express-serve-static-core' {
  interface Request {
    /** The signed-in person. Set by `authenticate`. */
    actor?: Actor;
    /** A short id for this request, also sent back in the X-Request-Id header. */
    requestId?: string;
  }
}

export function bearerToken(req: Request): string | null {
  const header = req.get('authorization') ?? '';
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match ? (match[1] ?? null) : null;
}

/**
 * Requires a valid token and loads the account behind it. The role comes from the database, never
 * from the token, so a changed role or a deactivated account is refused on the very next request.
 */
export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const token = bearerToken(req);
  if (!token) throw unauthorized('Please sign in to continue.');
  const claims = await readToken(token);
  if (!claims) throw unauthorized('Your session has ended. Please sign in again.');
  const user = await userRepo.findById(claims.userId);
  if (!user || !user.is_active) throw unauthorized('This account is no longer active. Please contact your HR team.');
  // A demo login exists for the demo only. With demo mode off nobody may act as one, whenever the session was opened.
  if (user.is_demo && !cfg().demoMode) throw unauthorized('The demo logins are switched off. Please sign in with your own login.');
  if (user.token_version !== claims.tokenVersion) throw unauthorized('Your password was changed. Please sign in again.');
  req.actor = {
    id: user.id,
    email: user.email,
    name: user.full_name,
    role: user.role,
    employeeId: user.employee_id,
    employeeCode: user.employee_code,
    isDemo: user.is_demo,
  };
  next();
}

function listRoles(roles: readonly Role[]): string {
  const labels = roles.map((role) => ROLE_LABEL[role]);
  if (labels.length <= 1) return labels[0] ?? '';
  return `${labels.slice(0, -1).join(', ')} or ${labels[labels.length - 1]}`;
}

/** Allows only the listed roles. Must run after `authenticate`. */
export function authorize(roles: readonly Role[]): RequestHandler {
  return (req, _res, next) => {
    const actor = req.actor;
    if (!actor) throw unauthorized();
    if (!roles.includes(actor.role)) {
      throw forbidden(`This needs the ${listRoles(roles)} role. You are signed in as ${ROLE_LABEL[actor.role]}.`);
    }
    next();
  };
}
