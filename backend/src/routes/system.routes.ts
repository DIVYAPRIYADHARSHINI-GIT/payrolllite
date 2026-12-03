// Routes: health check, public configuration and the demo reset.
import * as c from '../controllers/system.controller.ts';
import type { Registry } from '../http/registry.ts';
import type { Limits } from '../middleware/limits.ts';
import { HR } from './roles.ts';

export function systemRoutes(r: Registry, limits: Limits): void {
  r.public({
    method: 'get',
    path: '/health',
    tag: 'System',
    summary: 'Health check',
    description: 'Really queries the database (at most once every 10 seconds). Answers 200 when the API can serve requests and 503 when the database cannot be reached.',
    errors: { 503: 'The database cannot be reached.' },
    handler: c.health,
  });
  r.public({
    method: 'get',
    path: '/config',
    tag: 'System',
    summary: 'What the sign-in page needs: company name, and the demo logins while demo mode is on',
    handler: c.publicConfig,
  });
  r.secure({
    method: 'post',
    path: '/demo/reset',
    tag: 'System',
    summary: 'Put the demo data back to its starting state',
    description:
      'Only while demo mode is on. Everything is removed and the demo company is loaded again, in one transaction. Logins and records that were added by hand are removed with it. People who are signed in to a demo login stay signed in.',
    roles: HR,
    limits: [limits.reset],
    errors: { 403: 'Demo mode is off.' },
    handler: c.demoReset,
  });
  r.secure({
    method: 'get',
    path: '/system/connection',
    tag: 'System',
    summary: 'How the server sees your connection',
    description:
      'For whoever hosts the API: `clientAddress` must be your own public address. If it is the address of a proxy, TRUST_PROXY_HOPS is too low and the per-address rate limits would count everybody together; `forwardedEntries` is how many addresses the proxies in front of the server reported.',
    roles: HR,
    handler: c.connectionInfo,
  });
}
