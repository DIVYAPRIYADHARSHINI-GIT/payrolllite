// Signing in, the current account and password changes.
import type { LoginResponse, MeResponse, PublicConfig, Role, TokenResponse } from '../api.ts';
import { dummyHash, hashPassword, passwordProblem, verifyPassword } from '../auth/password.ts';
import { issueToken } from '../auth/tokens.ts';
import { APP_NAME, cfg, VERSION } from '../context.ts';
import { tx } from '../db/pool.ts';
import { userRepo, type UserRow } from '../db/repositories/user.repo.ts';
import { badRequest, HttpError, unauthorized } from '../http/errors.ts';
import type { Actor, Svc } from '../types.ts';
import { record } from './audit.service.ts';
import { getCompanyRow } from './company.service.ts';
import { DEMO_LOGINS } from './demo/data.ts';
import { userDto } from './mappers.ts';

export const DEMO_PROTECTED = 'This is a shared demo login, so it cannot be changed. Add your own login under Settings to try this.';

/** Refuses to change a demo account while demo mode is on, so the published logins keep working. */
export function assertNotDemoAccount(isDemo: boolean): void {
  if (cfg().demoMode && isDemo) throw new HttpError(403, 'demo_protected', DEMO_PROTECTED);
}

/** Notes the sign-in and issues the token: the same answer however the person got in. */
async function signedIn(user: UserRow, now: Date): Promise<LoginResponse> {
  await userRepo.touchLogin(user.id, now);
  const { token, expiresAt } = await issueToken({ userId: user.id, tokenVersion: user.token_version }, now);
  return { token, expiresAt, user: userDto(user) };
}

export async function login(email: string, password: string, now: Date): Promise<LoginResponse> {
  const user = await userRepo.findByEmail(email);
  // An unknown email is checked against a real hash too, so the answer takes equally long
  // and does not reveal which emails have an account.
  const ok = await verifyPassword(password, user?.password_hash ?? (await dummyHash()));
  if (!user || !ok) throw new HttpError(401, 'invalid_credentials', 'The email or password is not correct.');
  if (!user.is_active) throw new HttpError(403, 'account_inactive', 'This account has been deactivated. Please contact your HR team.');
  return signedIn(user, now);
}

/**
 * Signs in as the shared demo account of a role, without a password. Only while demo mode is on,
 * and only into an account that the demo data created. A demo account has a random password that
 * nobody knows, so this is the only way into it, and no password has to be published anywhere.
 */
export async function demoLogin(role: Role, now: Date): Promise<LoginResponse> {
  if (!cfg().demoMode) throw new HttpError(403, 'demo_off', 'The demo sign-in is only available while demo mode is on.');
  const email = DEMO_LOGINS.find((item) => item.role === role)?.email;
  const user = email ? await userRepo.findByEmail(email) : undefined;
  if (!user || !user.is_demo || !user.is_active || user.role !== role) {
    throw new HttpError(404, 'demo_login_missing', 'This demo login does not exist in the current data. An HR Admin can put it back with "Reset demo data" under Settings.');
  }
  return signedIn(user, now);
}

export async function me(actor: Actor): Promise<MeResponse> {
  const user = await userRepo.findById(actor.id);
  if (!user) throw unauthorized();
  return { user: userDto(user) };
}

/** Changes the signed-in person's own password. Every other session of the account ends. */
export async function changePassword(svc: Svc, currentPassword: string, newPassword: string): Promise<TokenResponse> {
  assertNotDemoAccount(svc.actor.isDemo);
  const user = await userRepo.findById(svc.actor.id);
  if (!user) throw unauthorized();
  if (!(await verifyPassword(currentPassword, user.password_hash))) {
    throw badRequest('The current password is not correct.', { currentPassword: 'The current password is not correct.' });
  }
  const problem = passwordProblem(newPassword);
  if (problem) throw badRequest(problem, { newPassword: problem });
  if (newPassword === currentPassword) {
    throw badRequest('The new password must be different from the current one.', { newPassword: 'The new password must be different from the current one.' });
  }

  const passwordHash = await hashPassword(newPassword);
  await tx(async () => {
    await userRepo.setPassword(user.id, passwordHash, svc.now);
    await record(svc, { action: 'update', entityType: 'user', entityId: user.id, entityLabel: user.full_name, summary: 'Changed their own password' });
  });
  // The password change ended every earlier token, including the one used for this request.
  // A new one is returned so this session carries on.
  return issueToken({ userId: user.id, tokenVersion: user.token_version + 1 }, svc.now);
}

/** A fresh token for a session that is still valid, so someone at work is not signed out mid-task. */
export async function refreshToken(svc: Svc): Promise<TokenResponse> {
  const user = await userRepo.findById(svc.actor.id);
  if (!user) throw unauthorized();
  return issueToken({ userId: user.id, tokenVersion: user.token_version }, svc.now);
}

/** What the sign-in page needs before anyone has signed in. */
export async function publicConfig(): Promise<PublicConfig> {
  const config = cfg();
  const company = await getCompanyRow();
  return {
    appName: APP_NAME,
    version: VERSION,
    companyName: company.company_name,
    demoMode: config.demoMode,
    demoLogins: config.demoMode ? DEMO_LOGINS : [],
    timeZone: config.timeZone,
  };
}
