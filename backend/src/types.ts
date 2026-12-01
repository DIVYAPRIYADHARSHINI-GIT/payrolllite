import type { Role } from './api.ts';

/** The signed-in person a request is made by. Loaded from the database on every request. */
export type Actor = {
  id: number;
  email: string;
  name: string;
  role: Role;
  /** The employee record this login belongs to, when there is one. */
  employeeId: number | null;
  employeeCode: string | null;
  isDemo: boolean;
};

/**
 * "Who is doing this, and when." Every service that changes data receives one.
 * The time is passed in rather than read from the clock, so the demo data can be given a
 * realistic history and tests are repeatable.
 */
export type Svc = { actor: Actor; now: Date };

/** Used for changes made by the application itself, such as loading the demo data. */
export const SYSTEM_ACTOR: Actor = { id: 0, email: '', name: 'System', role: 'hr_admin', employeeId: null, employeeCode: null, isDemo: false };

/** The database id of an actor, or null for the system. */
export const actorId = (actor: Actor): number | null => (actor.id > 0 ? actor.id : null);

export const ROLES: readonly Role[] = ['hr_admin', 'finance', 'employee'];

export const ROLE_LABEL: Record<Role, string> = {
  hr_admin: 'HR Admin',
  finance: 'Finance',
  employee: 'Employee',
};
