// Builds the Express app and starts the whole server: database, migrations, start-up data, HTTP.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { FAST, setPasswordParams, STRONG } from './auth/password.ts';
import { initTokens } from './auth/tokens.ts';
import { now, setFixedNow } from './clock.ts';
import type { Config } from './config.ts';
import { APP_NAME, cfg, setConfig, VERSION } from './context.ts';
import { migrate } from './db/migrate.ts';
import { closeDb, initDb, waitForDb } from './db/pool.ts';
import { docsRouter } from './http/docs.ts';
import { buildOpenApi } from './http/openapi.ts';
import { errorHandler, notFoundHandler, requestId } from './middleware/errors.ts';
import { buildLimits } from './middleware/limits.ts';
import { buildRegistry } from './routes/index.ts';
import { prepareData } from './services/bootstrap.service.ts';
import { checkHealth, isReady, resetHealth, setReady } from './services/health.service.ts';

export function createApp(): Express {
  const config = cfg();
  const limits = buildLimits();
  const registry = buildRegistry(limits);

  // The OpenAPI document is itself a route, declared like every other one. It is built on first
  // use, when every route (this one included) has been registered.
  let document: Record<string, unknown> | null = null;
  registry.public({
    method: 'get',
    path: '/openapi.json',
    tag: 'System',
    summary: 'This API as an OpenAPI 3 document',
    description: 'Generated from the route declarations, so it always matches what the server accepts. The page at /docs shows it.',
    handler: async (_ctx, res) => {
      document ??= buildOpenApi(registry.routes);
      res.json(document);
    },
  });

  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);
  // How many proxies to trust for the caller's address (1 on Render). A wrong value breaks the per-address rate limits.
  app.set('trust proxy', config.trustProxyHops);

  app.use(requestId);
  app.use(
    helmet({
      // The API returns data and files, never pages, so nothing may be loaded or framed from it.
      // The documentation page sets its own, wider policy (see http/docs.ts).
      contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
      // The web app runs on another origin and downloads PDF and CSV files from here.
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      referrerPolicy: { policy: 'no-referrer' },
    }),
  );
  app.use(
    cors({
      origin: config.corsOrigins,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      allowedHeaders: ['Authorization', 'Content-Type'],
      exposedHeaders: ['Content-Disposition', 'X-Request-Id', 'RateLimit', 'RateLimit-Policy', 'Retry-After'],
      // How long a browser may remember the answer to its permission check (Chrome allows up to 2 hours).
      maxAge: 7200,
    }),
  );

  if (config.logRequests) {
    app.use((req, res, next) => {
      const started = process.hrtime.bigint();
      res.on('finish', () => {
        // The path without the query string: search text and filters stay out of the log.
        const path = req.originalUrl.split('?')[0];
        if (path === '/health' || path === '/api/health') return;
        const ms = Number(process.hrtime.bigint() - started) / 1e6;
        console.log(`${req.requestId ?? '-'} ${req.method} ${path} ${res.statusCode} ${ms.toFixed(0)}ms`);
      });
      next();
    });
  }

  app.get('/', (_req, res) => {
    res.json({ name: `${APP_NAME} API`, version: VERSION, docs: '/docs', health: '/api/health' });
  });
  // The same check as /api/health, at the address hosting platforms usually probe.
  app.get('/health', async (_req, res) => {
    const body = await checkHealth();
    res.setHeader('Cache-Control', 'no-store');
    res.status(body.status === 'ok' ? 200 : 503).json(body);
  });
  app.use('/docs', docsRouter(registry.routes));

  const api = express.Router();
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  api.use(limits.api);
  // The port opens before the start-up data is loaded (see start()). Until the data is ready,
  // every route except the health check asks the caller to come back in a moment.
  api.use((req, res, next) => {
    if (isReady() || req.path === '/health') {
      next();
      return;
    }
    res.setHeader('Retry-After', '5');
    res.status(503).json({ error: { code: 'starting', message: 'The server is starting. Please try again in a few seconds.', requestId: req.requestId } });
  });
  // A CSV import travels as text inside JSON. 200,000 characters of CSV can take several times
  // that many bytes once escaped and encoded, so the limit here is deliberately roomier.
  api.use(express.json({ limit: '1mb' }));
  registry.mount(api);
  app.use('/api', api);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

export type Running = { port: number; server: http.Server; close: () => Promise<void> };

/** Starts everything. Resolves once the server is accepting requests. */
export async function start(config: Config, log: (line: string) => void = console.log): Promise<Running> {
  setConfig(config);
  setFixedNow(config.fixedNow);
  resetHealth();
  setPasswordParams(config.fastPasswordHash ? FAST : STRONG);
  initTokens(config.jwtSecret, config.jwtExpiresHours);

  initDb(config.databaseUrl);
  try {
    const version = await waitForDb();
    log(`[db] connected: ${version.split(' ').slice(0, 2).join(' ')}`);
    const migrated = await migrate();
    log(migrated.applied.length ? `[db] applied migrations: ${migrated.applied.join(', ')}` : `[db] schema is up to date (${migrated.total} migrations)`);
  } catch (err) {
    await closeDb().catch(() => undefined);
    throw err;
  }

  const server = http.createServer(createApp());
  // Longer than the usual 60 second idle timeout of hosting proxies, so they never reuse a closed connection.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  const stopServer = (): Promise<void> =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeIdleConnections();
      setTimeout(() => server.closeAllConnections(), 3_000).unref();
    });

  let port = 0;
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      // Always name the address. Without one, Node listens on every network interface of the machine.
      server.listen(config.port, config.host, () => resolve());
    });
    port = (server.address() as AddressInfo).port;
    log(`[http] ${APP_NAME} API ${VERSION} listening on ${config.host}:${port} (${config.env}${config.demoMode ? ', demo mode' : ''})`);
    // The port is open before the start-up data is loaded, so a host that waits for an open port
    // is not kept waiting when a first start loads the demo company over a slow connection.
    // Until the data is there the health check answers "starting", so the host sends no visitors yet.
    await prepareData(config, now(), log);
    setReady(true);
    log('[http] ready');
  } catch (err) {
    if (server.listening) await stopServer();
    await closeDb().catch(() => undefined);
    throw err;
  }

  let closing: Promise<void> | null = null;
  const close = (): Promise<void> => {
    closing ??= (async () => {
      await stopServer();
      await closeDb();
      resetHealth();
      setFixedNow(null);
      setConfig(null);
    })();
    return closing;
  };
  return { port, server, close };
}
