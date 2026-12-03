// What the server makes sure of at start-up, before it accepts requests: the built-in salary
// components exist, the demo company is loaded when asked for, and a real installation has a
// first HR Admin login to sign in with.
import type { Config } from '../config.ts';
import { userRepo } from '../db/repositories/user.repo.ts';
import { HttpError } from '../http/errors.ts';
import { SYSTEM_ACTOR } from '../types.ts';
import { ensureStandardComponents } from './component.service.ts';
import { seedDemoIfEmpty } from './demo/seed.ts';
import { createUser } from './user.service.ts';

export async function prepareData(config: Config, now: Date, log: (line: string) => void): Promise<void> {
  if (config.seedDemo) {
    const seeded = await seedDemoIfEmpty(now);
    if (seeded) log(`[seed] demo company loaded: ${seeded.employees} employees, ${seeded.runs} payroll runs, ${seeded.payslips} payslips`);
  }

  const added = await ensureStandardComponents(now);
  if (added > 0) log(`[setup] added ${added} built-in salary components`);

  // Somebody has to be able to manage the system. A demo account has no password that anybody
  // knows, so it only counts while demo mode is on, when the demo sign-in is available.
  if ((await userRepo.countUsableAdmins(config.demoMode)) > 0) return;
  if (!config.adminEmail || !config.adminPassword) {
    log('[setup] Nobody can sign in as HR Admin yet. Set ADMIN_EMAIL and ADMIN_PASSWORD to create the first HR Admin login, or DEMO_MODE=true to use the demo company and its demo logins.');
    return;
  }
  if (await userRepo.findByEmail(config.adminEmail)) {
    // The email belongs to a login that is deactivated, has another role, or is a demo login.
    log(`[setup] Nobody can sign in as HR Admin, and ADMIN_EMAIL (${config.adminEmail}) is already used by a login that cannot serve as one. Choose another ADMIN_EMAIL to create the first HR Admin login.`);
    return;
  }
  try {
    await createUser({ actor: SYSTEM_ACTOR, now }, { email: config.adminEmail, fullName: config.adminName, role: 'hr_admin', password: config.adminPassword });
    log(`[setup] created the first HR Admin login for ${config.adminEmail}`);
  } catch (err) {
    // The reason is safe to print: it never contains the password itself.
    if (err instanceof HttpError) throw new Error(`The first HR Admin login could not be created from ADMIN_EMAIL and ADMIN_PASSWORD: ${err.message}`);
    throw err;
  }
}
