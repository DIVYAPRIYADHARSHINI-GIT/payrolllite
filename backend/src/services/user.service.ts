// Login accounts, managed by HR Admins.
import type { Role, UserAdminDto } from '../api.ts';
import { hashPassword, passwordProblem } from '../auth/password.ts';
import { tx } from '../db/pool.ts';
import { employeeRepo } from '../db/repositories/employee.repo.ts';
import { userRepo, type UserRow } from '../db/repositories/user.repo.ts';
import { badRequest, conflict, forbidden, notFound } from '../http/errors.ts';
import { ROLE_LABEL, type Svc } from '../types.ts';
import { diff, record } from './audit.service.ts';
import { assertNotDemoAccount } from './auth.service.ts';
import { userAdminDto } from './mappers.ts';

export type UserCreate = { email: string; fullName: string; role: Role; employeeId?: number | null; password: string; isDemo?: boolean };
export type UserPatch = { fullName?: string; role?: Role; employeeId?: number | null; isActive?: boolean };

export async function listUsers(): Promise<UserAdminDto[]> {
  return (await userRepo.list()).map(userAdminDto);
}

async function requireUser(id: number): Promise<UserRow> {
  const user = await userRepo.findById(id);
  if (!user) throw notFound('This login does not exist.');
  return user;
}

/** Checks that an employee can be linked to a login, and returns a label for messages. */
async function checkEmployeeLink(employeeId: number, exceptUserId: number | null): Promise<string> {
  const employee = await employeeRepo.findById(employeeId);
  if (!employee) throw badRequest('This employee does not exist.', { employeeId: 'This employee does not exist.' });
  const existing = await userRepo.findByEmployeeId(employeeId);
  if (existing && existing.id !== exceptUserId) {
    const message = `${employee.employee_code} ${employee.full_name} already has a login (${existing.email}).`;
    throw conflict(message, 'already_exists');
  }
  return `${employee.employee_code} ${employee.full_name}`;
}

export async function createUser(svc: Svc, input: UserCreate): Promise<UserAdminDto> {
  const problem = passwordProblem(input.password);
  if (problem) throw badRequest(problem, { password: problem });
  const employeeId = input.employeeId ?? null;
  if (input.role === 'employee' && employeeId === null) {
    throw badRequest('An Employee login must be linked to an employee record.', { employeeId: 'Choose the employee this login belongs to.' });
  }
  // Hashing takes a moment, so it happens before the transaction opens.
  const passwordHash = await hashPassword(input.password);

  return tx(async () => {
    const linked = employeeId !== null ? await checkEmployeeLink(employeeId, null) : null;
    const id = await userRepo.insert({ email: input.email, fullName: input.fullName, passwordHash, role: input.role, employeeId, isDemo: input.isDemo ?? false, now: svc.now });
    await record(svc, {
      action: 'create',
      entityType: 'user',
      entityId: id,
      entityLabel: input.fullName,
      summary: `Added a login for ${input.fullName} (${input.email}) with the role ${ROLE_LABEL[input.role]}${linked ? `, linked to ${linked}` : ''}`,
    });
    return userAdminDto(await requireUser(id));
  });
}

export async function updateUser(svc: Svc, id: number, patch: UserPatch): Promise<UserAdminDto> {
  return tx(async () => {
    const before = await requireUser(id);
    assertNotDemoAccount(before.is_demo);

    const role = patch.role ?? before.role;
    const employeeId = patch.employeeId === undefined ? before.employee_id : patch.employeeId;
    const isActive = patch.isActive ?? before.is_active;

    if (id === svc.actor.id && (role !== before.role || !isActive)) {
      throw forbidden('You cannot change your own role or deactivate your own login. Ask another HR Admin to do it.');
    }
    if (role === 'employee' && employeeId === null) {
      throw badRequest('An Employee login must be linked to an employee record.', { employeeId: 'Choose the employee this login belongs to.' });
    }
    if (employeeId !== null && employeeId !== before.employee_id) await checkEmployeeLink(employeeId, id);
    // There must always be someone who can manage the system.
    if (before.role === 'hr_admin' && before.is_active && (role !== 'hr_admin' || !isActive) && (await userRepo.countActiveAdmins(id)) === 0) {
      throw conflict('This is the only active HR Admin login. Add another HR Admin before changing or deactivating it.', 'last_admin');
    }

    await userRepo.update(id, { full_name: patch.fullName, role: patch.role, employee_id: patch.employeeId, is_active: patch.isActive }, svc.now);
    const after = await requireUser(id);
    const changes = diff(before, after, { full_name: 'Full name', role: 'Role', employee_code: 'Linked employee', is_active: 'Active' });
    if (Object.keys(changes).length > 0) {
      await record(svc, { action: 'update', entityType: 'user', entityId: id, entityLabel: after.full_name, summary: `Updated the login of ${after.full_name}`, changes });
    }
    return userAdminDto(after);
  });
}

/** Sets a new password for someone else. Their current sessions end at once. */
export async function resetPassword(svc: Svc, id: number, newPassword: string): Promise<void> {
  const user = await requireUser(id);
  assertNotDemoAccount(user.is_demo);
  const problem = passwordProblem(newPassword);
  if (problem) throw badRequest(problem, { newPassword: problem });
  const passwordHash = await hashPassword(newPassword);
  await tx(async () => {
    await userRepo.setPassword(id, passwordHash, svc.now);
    await record(svc, { action: 'update', entityType: 'user', entityId: id, entityLabel: user.full_name, summary: `Reset the password of ${user.full_name}` });
  });
}
