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
import { randomBytes } from 'node:crypto';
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

// The password of the local database and the secret that signs the local login tokens are made
// when the database is created and kept beside it (in .devdb/, which is never committed).
// No password or secret is written in this file.
const secretsFile = path.join(dataDir, 'dev-secrets.json');
if (!fresh && !fs.existsSync(secretsFile)) {
  console.error('[dev] This local database was created by an earlier version of this script, which used a fixed password.');
  console.error('[dev] Run "node tools/dev.mjs --reset" once. It deletes the local database and loads the demo data again.');
  process.exit(1);
}
const secrets = fresh ? { databasePassword: randomBytes(18).toString('base64url'), tokenSecret: randomBytes(32).toString('hex') } : JSON.parse(fs.readFileSync(secretsFile, 'utf8'));

const pg = new EmbeddedPostgres({ databaseDir: dataDir, port: PG_PORT, user: 'payrolllite', password: secrets.databasePassword, persistent: true, onLog: () => undefined, onError: () => undefined });
try {
  if (fresh) {
    await pg.initialise();
    fs.writeFileSync(secretsFile, `${JSON.stringify(secrets, null, 2)}\n`, { mode: 0o600 });
  }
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
  DATABASE_URL: `postgresql://payrolllite:${secrets.databasePassword}@localhost:${PG_PORT}/payrolllite`,
  // Made for this computer's local database only. A deployed server gets its own secret from its host.
  JWT_SECRET: process.env.JWT_SECRET ?? secrets.tokenSecret,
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
