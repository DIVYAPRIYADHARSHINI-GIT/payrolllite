// Routes: signing in and the signed-in account.
import * as c from '../controllers/auth.controller.ts';
import type { Registry } from '../http/registry.ts';
import type { Limits } from '../middleware/limits.ts';
import { changePasswordBody, loginBody } from '../schemas.ts';
import { EVERYONE } from './roles.ts';

export function authRoutes(r: Registry, limits: Limits): void {
  r.public({
    method: 'post',
    path: '/auth/login',
    tag: 'Auth',
    summary: 'Sign in',
    description: 'Returns a token and the signed-in account. Send the token with every other request as `Authorization: Bearer <token>`.',
    limits: [limits.loginAddress, limits.login],
    body: loginBody,
    errors: { 401: 'The email or password is not correct.', 403: 'The account has been deactivated.', 429: 'Too many failed sign-in attempts: 10 for one account, or 60 from one network address, in 15 minutes.' },
    handler: c.login,
  });
  r.secure({ method: 'get', path: '/auth/me', tag: 'Auth', summary: 'The signed-in account', roles: EVERYONE, handler: c.me });
  r.secure({
    method: 'post',
    path: '/auth/refresh',
    tag: 'Auth',
    summary: 'Get a fresh token',
    description: 'Extends a session that is still valid, so someone at work is not signed out in the middle of a task.',
    roles: EVERYONE,
    handler: c.refresh,
  });
  r.secure({
    method: 'post',
    path: '/auth/change-password',
    tag: 'Auth',
    summary: 'Change your own password',
    description: 'Ends every other session of the account and returns a new token for this one. The shared demo logins cannot be changed.',
    roles: EVERYONE,
    limits: [limits.password],
    body: changePasswordBody,
    handler: c.changePassword,
  });
}
