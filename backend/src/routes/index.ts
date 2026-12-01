// Every route of the API, declared in one place and in one shape (see http/registry.ts).
import { Registry } from '../http/registry.ts';
import type { Limits } from '../middleware/limits.ts';
import { authRoutes } from './auth.routes.ts';
import { insightRoutes } from './insight.routes.ts';
import { organisationRoutes } from './organisation.routes.ts';
import { payrollRoutes } from './payroll.routes.ts';
import { portalRoutes } from './portal.routes.ts';
import { salaryRoutes } from './salary.routes.ts';
import { systemRoutes } from './system.routes.ts';

export function buildRegistry(limits: Limits): Registry {
  const registry = new Registry();
  systemRoutes(registry, limits);
  authRoutes(registry, limits);
  insightRoutes(registry, limits);
  organisationRoutes(registry, limits);
  salaryRoutes(registry, limits);
  payrollRoutes(registry, limits);
  portalRoutes(registry, limits);
  return registry;
}
