// HTTP handlers for the health check, the public configuration and the demo reset.
import type { ConnectionInfo } from '../api.ts';
import { cfg } from '../context.ts';
import type { AuthHandler, PublicHandler } from '../http/registry.ts';
import * as auth from '../services/auth.service.ts';
import { resetDemo } from '../services/demo/seed.ts';
import { checkHealth } from '../services/health.service.ts';

export const health: PublicHandler = async (_ctx, res) => {
  const body = await checkHealth();
  res.setHeader('Cache-Control', 'no-store');
  res.status(body.status === 'ok' ? 200 : 503).json(body);
};

export const publicConfig: PublicHandler = async (_ctx, res) => {
  res.json(await auth.publicConfig());
};

export const demoReset: AuthHandler = async ({ svc }, res) => {
  res.json(await resetDemo(svc));
};

export const connectionInfo: AuthHandler = async ({ req }, res) => {
  const forwarded = req.get('x-forwarded-for');
  const body: ConnectionInfo = { clientAddress: req.ip ?? null, forwardedEntries: forwarded ? forwarded.split(',').length : 0, trustedProxyHops: cfg().trustProxyHops };
  res.json(body);
};
