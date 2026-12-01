// Local development: starts a private PostgreSQL (embedded, stored in .devdb/), the API and the web app.
//
//   node tools/dev.mjs              start everything
//   node tools/dev.mjs --reset      delete the local database first (fresh demo data)
//   node tools/dev.mjs --api-only   do not start the web app
//   node tools/dev.mjs --no-watch   do not restart the API when its files change
//   node tools/dev.mjs --max-seconds 300   stop everything by itself after this many seconds
//                                          (used by automated checks, so nothing is ever left running)
//
// Nothing is installed on the computer: the database is an npm package and its data lives in this folder.
// The database, the API and the web app all listen on this computer only (localhost), not on the network.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const args = new Set(argv);
const maxSeconds = argv.includes('--max-seconds') ? Number(argv[argv.indexOf('--max-seconds') + 1]) : 0;
if (argv.includes('--max-seconds') && !(maxSeconds > 0)) {
  console.error('[dev] --max-seconds needs a number of seconds, for example --max-seconds 300');
  process.exit(2);
}
const PG_PORT = Number(process.env.DEV_PG_PORT ?? 54341);
const API_PORT = Number(process.env.PORT ?? 4340);
const WEB_PORT = Number(process.env.WEB_PORT ?? 5340);
const dataDir = process.env.DEV_DB_DIR ? path.resolve(process.env.DEV_DB_DIR) : path.join(root, '.devdb');

if (args.has('--reset')) fs.rmSync(dataDir, { recursive: true, force: true });
const fresh = !fs.existsSync(path.join(dataDir, 'PG_VERSION'));

const pg = new EmbeddedPostgres({ databaseDir: dataDir, port: PG_PORT, user: 'payrolllite', password: 'payrolllite', persistent: true, onLog: () => undefined, onError: () => undefined });
try {
  if (fresh) await pg.initialise();
  await pg.start();
  if (fresh) await pg.createDatabase('payrolllite');
} catch (err) {
  console.error(`[dev] The local database could not start on port ${PG_PORT}: ${err?.message ?? err}`);
  console.error('[dev] Another copy may be running. Stop it, or run "node tools/dev.mjs --reset" to start with a new database.');
  process.exit(1);
}
console.log(`[dev] database ready on port ${PG_PORT}${fresh ? ' (new, demo data will be loaded)' : ''}`);

const children = [];
let stopping = false;

function run(name, command, commandArgs, cwd, env) {
  const child = spawn(command, commandArgs, { cwd, env, stdio: 'inherit' });
  children.push(child);
  child.on('exit', (code) => {
    if (stopping) return;
    console.log(`[dev] ${name} stopped (exit code ${code ?? 'none'})`);
    void stop(code ?? 1);
  });
}

async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  await new Promise((resolve) => setTimeout(resolve, 400));
  try {
    await pg.stop();
  } catch {
    // already stopped
  }
  process.exit(code);
}
process.on('SIGINT', () => void stop(0));
process.on('SIGTERM', () => void stop(0));
if (maxSeconds > 0) {
  setTimeout(() => {
    console.log(`[dev] time limit of ${maxSeconds} s reached, stopping`);
    void stop(0);
  }, maxSeconds * 1000);
}

const apiEnv = {
  ...process.env,
  NODE_ENV: process.env.NODE_ENV ?? 'development',
  PORT: String(API_PORT),
  DATABASE_URL: `postgresql://payrolllite:payrolllite@localhost:${PG_PORT}/payrolllite`,
  // For local development only. A deployed server gets a random secret from its host.
  JWT_SECRET: process.env.JWT_SECRET ?? 'local-development-only-secret-not-for-production',
  CORS_ORIGINS: process.env.CORS_ORIGINS ?? `http://localhost:${WEB_PORT}`,
  DEMO_MODE: process.env.DEMO_MODE ?? 'true',
};
run('API', process.execPath, [...(args.has('--no-watch') ? [] : ['--watch']), 'src/server.ts'], path.join(root, 'backend'), apiEnv);
console.log(`[dev] API: http://localhost:${API_PORT}   API documentation: http://localhost:${API_PORT}/docs`);

const vite = path.join(root, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js');
if (!args.has('--api-only')) {
  if (fs.existsSync(vite)) {
    run('web app', process.execPath, [vite, '--port', String(WEB_PORT), '--strictPort'], path.join(root, 'frontend'), { ...process.env, VITE_API_URL: process.env.VITE_API_URL ?? `http://localhost:${API_PORT}` });
    console.log(`[dev] web app: http://localhost:${WEB_PORT}`);
  } else {
    console.log('[dev] The web app is not installed yet (run "npm run setup"). Starting the API only.');
  }
}
