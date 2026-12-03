// Browser flow tests for PayrollLite: real clicks and typing in the installed Chrome, as HR Admin,
// Finance and an employee working side by side in separate browser windows.
//
//   node e2e/run.mjs             tests the stack at WEB_URL / API_URL (default: the local dev stack
//                                on ports 5340 and 4340). It starts with "Reset demo data".
//   node e2e/run.mjs --scratch   a rehearsal: starts its own throwaway database, API and web app
//                                (ports 54342, 4341 and 5341), runs the same tests there and removes
//                                everything afterwards. Use it to find mistakes in this file.
//   node e2e/run.mjs --reset-after   also puts the demo data back when the run ends. Use it for a
//                                deployed demo site (set WEB_URL and API_URL to its two addresses),
//                                so visitors do not find the data the tests left behind.
//
// The exit code is 0 only when every check passed.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scratch = process.argv.includes('--scratch');
const cleanUps = []; // run in reverse order when the run ends, however it ends
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const portFree = (port) =>
  new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(port, '127.0.0.1');
  });

async function until(url, seconds, what) {
  const started = Date.now();
  while (Date.now() - started < seconds * 1000) {
    try {
      if ((await fetch(url)).status === 200) return;
    } catch {
      // not up yet
    }
    await pause(300);
  }
  throw new Error(`${what} did not answer at ${url} within ${seconds} seconds`);
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon' };

/**
 * Serves a built web app the way the static host does: files as they are, and index.html for
 * every other address, so a page address opened directly still loads the app.
 */
function serveStatic(dir, port) {
  const server = http.createServer((request, response) => {
    const name = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    let file = path.join(dir, path.normalize(name));
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dir, 'index.html');
    response.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    fs.createReadStream(file).pipe(response);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

/** Starts a private database, API and web app that exist only for this run. */
async function startScratch() {
  const dir = path.join(root, '.tmp/e2e-scratch');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const port of [54342, 4341, 5341]) {
    if (!(await portFree(port))) throw new Error(`Port ${port} is in use, so the scratch stack cannot start. Close what is using it and try again.`);
  }

  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  // A password made for this rehearsal only. The database is removed when the run ends.
  const databasePassword = randomBytes(18).toString('base64url');
  const database = new EmbeddedPostgres({ databaseDir: path.join(dir, 'pg'), port: 54342, user: 'payrolllite', password: databasePassword, persistent: false, onLog: () => undefined, onError: () => undefined });
  await database.initialise();
  await database.start();
  cleanUps.push(() => database.stop());
  await database.createDatabase('payrolllite_scratch');

  const start = (name, args, cwd, env) => {
    const log = fs.openSync(path.join(dir, `${name}.log`), 'w');
    const child = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', log, log] });
    cleanUps.push(() => child.kill('SIGTERM'));
  };
  start('api', ['src/server.ts'], path.join(root, 'backend'), {
    NODE_ENV: 'development',
    PORT: '4341',
    DATABASE_URL: `postgresql://payrolllite:${databasePassword}@localhost:54342/payrolllite_scratch`,
    JWT_SECRET: randomBytes(32).toString('hex'),
    CORS_ORIGINS: 'http://127.0.0.1:5341', // exactly the address the scratch web app is opened at
    DEMO_MODE: 'true',
    LOG_REQUESTS: 'false',
  });

  // The address of the API is fixed into the web app when it is built, so the rehearsal builds its own copy.
  const vite = path.join(root, 'frontend/node_modules/vite/bin/vite.js');
  const web = path.join(dir, 'web');
  await new Promise((resolve, reject) => {
    const build = spawn(process.execPath, [vite, 'build', '--outDir', web, '--emptyOutDir', '--logLevel', 'warn'], { cwd: path.join(root, 'frontend'), env: { ...process.env, VITE_API_URL: 'http://localhost:4341' }, stdio: 'inherit' });
    build.on('exit', (code) => (code === 0 ? resolve() : reject(new Error('The web app did not build.'))));
  });
  const site = await serveStatic(web, 5341);
  cleanUps.push(() => {
    site.closeAllConnections();
    site.close();
  });

  await until('http://127.0.0.1:4341/api/health', 90, 'The scratch API');
  await until('http://127.0.0.1:5341/', 30, 'The scratch web app');
  process.env.WEB_URL = 'http://127.0.0.1:5341';
  process.env.API_URL = 'http://localhost:4341';
  process.env.OUT_DIR = '.tmp/e2e-scratch/out';
}

// An independent calculation of one payslip from a salary structure: the same rules as the server,
// written separately, so the two can be compared. Amounts are paise, rounded to the rupee, halves up.
function pay(lines, payable, daysInMonth, oneTimeEarnings, reimbursements) {
  const round = (paise) => Math.floor(paise / 100 + 0.5) * 100;
  const fixed = (line) => round(line.prorate || line.code === 'BASIC' ? (line.amountPaise * payable) / daysInMonth : line.amountPaise);
  const basic = fixed(lines.find((line) => line.code === 'BASIC'));
  let gross = oneTimeEarnings;
  for (const line of lines.filter((item) => item.kind === 'earning')) gross += line.code === 'BASIC' ? basic : line.calcType === 'fixed' ? fixed(line) : round((basic * line.percentBp) / 10_000);
  let deductions = 0;
  for (const line of lines.filter((item) => item.kind === 'deduction')) {
    let amount = line.calcType === 'fixed' ? fixed(line) : round(((line.percentOf === 'gross' ? gross : basic) * line.percentBp) / 10_000);
    if (line.calcType === 'percent' && line.capPaise !== null) amount = Math.min(amount, line.capPaise - (line.capPaise % 100));
    deductions += amount;
  }
  return { gross, deductions, net: gross + reimbursements - deductions };
}

async function runSuite() {
  const { API, DEMO, DOWNLOADS, MODES, OUT, WEB, assert: ok, axe, bodyText, call, clickText, download, fill, hasControl, launch, makeChecker, newPage, open, overflowX, pdfText, rowText, settle, signIn, signOut, sleep, token, waitGone, waitText } =
    await import('./lib.mjs');
  // A free server that has gone to sleep can need a few minutes for its first answer.
  const asked = Date.now();
  await until(`${API}/api/health`, 300, 'The API');
  const firstAnswer = Math.round((Date.now() - asked) / 1000);
  await until(`${WEB}/`, 30, 'The web app');
  fs.rmSync(DOWNLOADS, { recursive: true, force: true });
  const startedAt = Date.now();
  console.log(`PayrollLite browser flow tests${scratch ? ' (scratch rehearsal)' : ''}\n  web app: ${WEB}\n  API:     ${API} (first answer after ${firstAnswer} s)\n  started: ${new Date().toLocaleString('en-GB', { timeZone: 'Asia/Kolkata' })} IST`);

  const browser = await launch();
  cleanUps.push(() => browser.close());
  const pages = [];
  const checker = makeChecker(() => pages.filter((page) => !page.isClosed()));
  async function check(name, run) {
    await checker.check(name, run);
    // After a failure, close a dialog that was left open so the next check starts from a clean page.
    if (!checker.results.at(-1).ok) for (const page of pages) if (!page.isClosed()) await page.keyboard.press('Escape').catch(() => undefined);
  }

  // ---- small helpers -----------------------------------------------------------------------
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  // Passwords are made here, for this run only: the tests hold no fixed password.
  const newPassword = () => `${randomBytes(9).toString('base64url')}a1`;
  const monthLabel = (period) => `${MONTHS[Number(period.slice(5)) - 1]} ${period.slice(0, 4)}`;
  const nextMonth = (period) => (period.endsWith('-12') ? `${Number(period.slice(0, 4)) + 1}-01` : `${period.slice(0, 5)}${String(Number(period.slice(5)) + 1).padStart(2, '0')}`);
  const inr = (paise) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(paise / 100);
  const fmtDays = (value) => (Number.isInteger(value) ? String(value) : value.toFixed(1));
  const h1 = (page) => page.evaluate(() => document.querySelector('main h1')?.textContent ?? '');
  const where = (page) => page.evaluate(() => location.pathname);
  const stage = (page) => page.evaluate(() => document.querySelector('main h1')?.parentElement?.querySelector('.badge')?.textContent ?? '');
  const dialogOpen = (page) => page.waitForSelector('dialog.modal[open]', { timeout: 20_000 });
  const dialogText = (page) => page.evaluate(() => document.querySelector('dialog.modal[open]')?.innerText ?? '');
  const tableRows = (page) => page.evaluate(() => [...document.querySelectorAll('main table tbody tr')].filter((row) => row.getClientRects().length > 0).length);
  const optionReady = (page, text) => page.waitForFunction((text) => [...document.querySelectorAll('dialog.modal[open] select option')].some((item) => item.textContent.trim().startsWith(text)), { timeout: 20_000 }, text);
  async function dialogGone(page) {
    await waitGone(page, 'dialog.modal[open]');
    await settle(page);
  }
  async function tab(page, name, nav) {
    await clickText(page, name, 'button', `nav[aria-label="${nav}"]`);
    await settle(page);
  }
  /** Clicks a button on the page, then confirms in the dialog it opens (with a reason when one is asked for). */
  async function confirm(page, button, confirmLabel, reason) {
    await clickText(page, button);
    await dialogOpen(page);
    if (reason !== undefined) await fill(page, 'Reason', reason);
    await clickText(page, confirmLabel);
    await dialogGone(page);
  }
  async function noFindings(page, what) {
    const found = await axe(page);
    ok(found.length === 0, `accessibility findings on ${what}: ${found.map((item) => `${item.id} (${item.nodes[0]?.target})`).join('; ')}`);
  }
  const RUN_TABS = 'Sections of this payroll run';
  const SETTINGS = 'Settings sections';

  // ==========================================================================================
  console.log('\nAPI and documentation');
  await check('the health check answers ok from a real database query', async () => {
    const reply = await call('GET', '/health');
    ok(reply.status === 200 && reply.body.status === 'ok' && reply.body.database === 'ok', JSON.stringify(reply.body));
  });
  await check('the API documentation page lists every route of the API', async () => {
    const page = await newPage(browser, MODES['desktop-light']);
    await page.goto(`${API}/docs`, { waitUntil: 'networkidle2' });
    await page.waitForSelector('#swagger-ui .opblock', { timeout: 30_000 });
    const shown = await page.evaluate(() => document.querySelectorAll('#swagger-ui .opblock').length);
    const paths = (await call('GET', '/openapi.json')).body.paths;
    const routes = Object.values(paths).reduce((count, item) => count + Object.keys(item).length, 0);
    ok(shown === routes && routes >= 66, `the page shows ${shown} routes, the API has ${routes}`);
    ok(page.problems.length === 0, page.problems.join(' | '));
    await page.closeAll();
  });

  // ==========================================================================================
  console.log('\nSign in and sign out');
  const guest = await newPage(browser, MODES['desktop-light']);
  pages.push(guest);
  await check('signed out, every address leads to the sign-in page', async () => {
    for (const route of ['/', '/dashboard', '/payroll', '/my']) {
      await open(guest, route);
      ok((await where(guest)) === '/login', `${route} showed ${await where(guest)}`);
    }
    ok((await h1(guest)) === 'Sign in', 'there is no sign-in heading');
  });
  await check('sign-in refuses an empty form and a wrong password, with a clear message', async () => {
    await guest.click('form button[type=submit]');
    await waitText(guest, 'Email is required.');
    await waitText(guest, 'Password is required.');
    await fill(guest, 'Email', DEMO.hr_admin.email);
    await fill(guest, 'Password', newPassword());
    await guest.click('form button[type=submit]');
    await waitText(guest, 'The email or password is not correct.');
    ok((await where(guest)) === '/login', 'a wrong password left the sign-in page');
    await noFindings(guest, 'the sign-in page with an error');
  });
  await check('the demo logins need no password: none is published, and none is accepted', async () => {
    const config = (await call('GET', '/config')).body;
    ok(config.demoLogins.length === 3 && !/password/i.test(JSON.stringify(config)), 'the public configuration mentions a password');
    const offered = await guest.evaluate(() => document.querySelector('[aria-labelledby="demo-title"]')?.innerText ?? '');
    ok(['HR Admin', 'Finance', 'Employee'].every((role) => offered.includes(`Sign in as ${role}`)) && !/password:/i.test(offered), `the sign-in page offers: ${offered.replace(/\s+/g, ' ')}`);
    const typed = await call('POST', '/auth/login', null, { email: DEMO.finance.email, password: newPassword() });
    ok(typed.status === 401 && typed.body.error.code === 'invalid_credentials', `signing in to a demo login with a password answered ${typed.status}`);
    const unknown = await call('POST', '/auth/demo-login', null, { role: 'owner' });
    ok(unknown.status === 400, `the demo sign-in for a role that does not exist answered ${unknown.status}`);
  });
  await check('each demo login signs in and lands on its own home page', async () => {
    for (const [role, home, title] of [['hr_admin', '/dashboard', 'Dashboard'], ['finance', '/dashboard', 'Dashboard'], ['employee', '/my', 'My pay']]) {
      await signOut(guest);
      await signIn(guest, role);
      ok((await where(guest)) === home && (await h1(guest)) === title, `${role} landed on ${await where(guest)}`);
      ok((await bodyText(guest)).includes(DEMO[role].label), `the menu does not show the role ${DEMO[role].label}`);
    }
  });
  await check('Sign out ends the session, and the next person starts at their own home page', async () => {
    await signOut(guest);
    await signIn(guest, 'hr_admin');
    await open(guest, '/reports');
    await clickText(guest, 'Sign out');
    await guest.waitForFunction(() => location.pathname === '/login');
    ok(await guest.evaluate(() => localStorage.getItem('payrolllite.session') === null), 'the session was kept in the browser');
    await clickText(guest, 'Sign in as Employee');
    await guest.waitForFunction(() => location.pathname === '/my', { timeout: 120_000 });
    await settle(guest);
    await clickText(guest, 'Sign out');
    await guest.waitForFunction(() => location.pathname === '/login');
  });
  await check('a link opened while signed out comes back after signing in', async () => {
    await guest.goto(`${WEB}/reports?report=department-cost`, { waitUntil: 'domcontentloaded' });
    await guest.waitForFunction(() => location.pathname === '/login');
    await clickText(guest, 'Sign in as Finance');
    await guest.waitForFunction(() => location.pathname === '/reports', { timeout: 120_000 });
    await settle(guest);
    ok((await guest.evaluate(() => location.search)).includes('department-cost'), 'the filter in the address was lost');
  });
  await check('signing in from a link that the role may not open leads to the person’s own home page', async () => {
    await signOut(guest);
    await guest.goto(`${WEB}/settings?tab=logins`, { waitUntil: 'domcontentloaded' });
    await guest.waitForFunction(() => location.pathname === '/login');
    await clickText(guest, 'Sign in as Employee');
    await guest.waitForFunction(() => location.pathname !== '/login', { timeout: 120_000 });
    await settle(guest);
    ok((await where(guest)) === '/my' && (await h1(guest)) === 'My pay', `landed on ${await where(guest)} ("${await h1(guest)}")`);
  });
  await check('an employee cannot open staff pages, from the menu or by typing the address', async () => {
    await signOut(guest);
    await signIn(guest, 'employee');
    const menu = await guest.evaluate(() => [...document.querySelectorAll('aside nav a')].map((link) => link.textContent.trim()));
    ok(!menu.some((item) => ['Dashboard', 'Payroll runs', 'Employees', 'Reports', 'Audit log', 'Settings', 'Correction requests'].includes(item)), `menu: ${menu.join(', ')}`);
    for (const route of ['/dashboard', '/payroll', '/employees', '/reports', '/audit', '/settings', '/requests']) {
      await open(guest, route);
      ok((await h1(guest)) === 'You do not have access to this page', `${route} showed "${await h1(guest)}"`);
    }
    const direct = await call('GET', '/payroll-runs', await token('employee'));
    ok(direct.status === 403, `the API answered ${direct.status}`);
  });
  await check('a forged session is refused and ends at the sign-in page', async () => {
    await guest.evaluate(() => localStorage.setItem('payrolllite.session', JSON.stringify({ token: 'not.a.token', expiresAt: new Date(Date.now() + 3_600_000).toISOString() })));
    await open(guest, '/dashboard');
    ok((await where(guest)) === '/login', `showed ${await where(guest)}`);
  });
  await check('a sleeping server: the page says "Waking up the server" and carries on by itself', async () => {
    const page = await newPage(browser, MODES['desktop-light']);
    await page.setRequestInterception(true);
    let seen = 0;
    page.on('request', (request) => {
      if (request.isInterceptResolutionHandled()) return;
      if (request.method() !== 'GET' || !request.url().endsWith('/api/config')) return void request.continue();
      seen += 1;
      // First answer: what the API says while it starts. Second: a slow answer. After that: normal.
      if (seen === 1) return void request.respond({ status: 503, contentType: 'application/json', headers: { 'access-control-allow-origin': WEB }, body: JSON.stringify({ error: { code: 'starting', message: 'The server is starting.' } }) });
      if (seen === 2) return void setTimeout(() => void request.continue().catch(() => undefined), 3_500);
      void request.continue();
    });
    await page.goto(`${WEB}/login`, { waitUntil: 'domcontentloaded' });
    await waitText(page, 'Waking up the server');
    await page.waitForSelector('main h1', { timeout: 30_000 });
    ok((await h1(page)) === 'Sign in' && !(await bodyText(page)).includes('Waking up the server'), 'the notice stayed after the page loaded');
    ok(seen >= 2, `only ${seen} attempt was made`);
    await page.closeAll();
  });

  // ==========================================================================================
  console.log('\nDemo data');
  const hr = await newPage(browser, MODES['desktop-light']);
  const fin = await newPage(browser, MODES['desktop-light']);
  const emp = await newPage(browser, MODES['desktop-light']);
  pages.push(hr, fin, emp);
  await check('HR Admin, Finance and an employee sign in side by side in separate windows', async () => {
    await signIn(hr, 'hr_admin');
    await signIn(fin, 'finance');
    await signIn(emp, 'employee');
    ok((await where(hr)) === '/dashboard' && (await where(fin)) === '/dashboard' && (await where(emp)) === '/my', 'somebody landed on the wrong page');
  });
  await check('Reset demo data puts the demo company back: 25 employees, 3 released months and 1 waiting for Finance', async () => {
    await open(hr, '/settings?tab=demo');
    await clickText(hr, 'Reset demo data');
    await dialogOpen(hr);
    await clickText(hr, 'Reset demo data');
    await waitText(hr, 'The demo data was reset', 240_000);
    ok(/Loaded 25 employees, 4 payroll runs and \d+ payslips\./.test(await bodyText(hr)), 'the result is not reported');
    const runs = (await call('GET', '/payroll-runs', await token('hr_admin'))).body.runs;
    ok(runs.length === 4 && runs[0].status === 'locked' && runs.slice(1).every((run) => run.status === 'released'), runs.map((run) => `${run.period} ${run.status}`).join(', '));
  });
  await check('after the reset, everybody at a demo login is still signed in', async () => {
    for (const [page, route, title] of [[hr, '/employees', 'Employees'], [fin, '/payroll', 'Payroll runs'], [emp, '/my', 'My pay']]) {
      await open(page, route);
      ok((await where(page)) === route && (await h1(page)) === title, `${route} showed ${await where(page)} ("${await h1(page)}"): ${(await bodyText(page)).replace(/\s+/g, ' ').slice(0, 120)}`);
    }
  });

  // What the rest of the run works with.
  const tok = { hr_admin: await token('hr_admin'), finance: await token('finance'), employee: await token('employee') };
  const existing = (await call('GET', '/payroll-runs', tok.hr_admin)).body.runs;
  const period = nextMonth(existing[0].period); // the month this run pays
  const label = monthLabel(period);
  const releasedLabel = monthLabel(existing.find((run) => run.status === 'released').period);
  const kavya = (await call('GET', '/employees?search=EMP0002', tok.hr_admin)).body.employees[0];
  const linesOf = async (id) => (await call('GET', `/employees/${id}/salary-structure`, tok.hr_admin)).body.revisions[0].lines;
  let joiner = { id: 0, employeeCode: 'EMP0026' }; // the employee this run adds

  // ==========================================================================================
  console.log('\nEmployee master and salary structure');
  await check('Add employee refuses an empty form and names every missing field', async () => {
    await open(hr, '/employees');
    await clickText(hr, 'Add employee');
    await dialogOpen(hr);
    await optionReady(hr, 'Engineering');
    await clickText(hr, 'Add employee');
    for (const message of ['Full name is required.', 'Work email is required.', 'Department is required.', 'Designation is required.', 'Joining date is required.']) await waitText(hr, message);
    await noFindings(hr, 'the employee form with errors');
  });
  await check('a full bank account number is refused: only the last 4 digits can be entered or sent', async () => {
    await fill(hr, 'Account number, last 4 digits', '123456789012');
    await waitText(hr, 'longer than 4 digits');
    const kept = await hr.evaluate(() => [...document.querySelectorAll('dialog.modal[open] input')].map((field) => field.value).join('|'));
    ok(!kept.includes('9012'), 'part of the full number stayed in the form');
    const direct = await call('POST', '/employees', tok.hr_admin, { fullName: 'Full Number', workEmail: 'full.number@northfield.example', departmentId: 1, designation: 'Tester', joiningDate: `${period}-01`, bankAccountNumber: '123456789012' });
    ok(direct.status === 400 && /last 4 digits/.test(direct.body.error.fields.bankAccountNumber ?? ''), `the API answered ${direct.status}`);
  });
  await check('adds an employee who joins mid-month; only the last 4 digits are stored', async () => {
    await fill(hr, 'Full name', 'Test Joiner');
    await fill(hr, 'Work email', 'test.joiner@northfield.example');
    await fill(hr, 'Department', 'Engineering');
    await fill(hr, 'Designation', 'QA Engineer');
    await fill(hr, 'Joining date', `${period}-16`);
    await fill(hr, 'Bank name', 'Demo Bank');
    await fill(hr, 'IFSC code', 'DEMO0001234');
    await fill(hr, 'Account number, last 4 digits', '4321');
    await fill(hr, 'PAN, last 4 characters', '12ab');
    await clickText(hr, 'Add employee');
    await hr.waitForFunction(() => /^\/employees\/\d+$/.test(location.pathname), { timeout: 30_000 });
    await settle(hr);
    joiner = (await call('GET', '/employees?search=test.joiner', tok.hr_admin)).body.employees[0];
    const text = await bodyText(hr);
    ok((await h1(hr)) === 'Test Joiner' && text.includes(joiner.employeeCode) && text.includes('•••• 4321') && text.includes('•••• 12AB'), 'the saved details are not shown');
    ok(joiner.bankAccountLast4 === '4321' && joiner.panLast4 === '12AB', `the API holds ${joiner.bankAccountLast4} and ${joiner.panLast4}`);
  });
  await check('edits an employee: the change is saved and optional fields may stay empty', async () => {
    await clickText(hr, 'Edit details');
    await dialogOpen(hr);
    await optionReady(hr, 'Engineering');
    await fill(hr, 'Designation', 'Senior QA Engineer');
    await fill(hr, 'Location', 'Chennai');
    await clickText(hr, 'Save changes');
    await dialogGone(hr);
    const text = await bodyText(hr);
    ok(text.includes('Senior QA Engineer') && text.includes('Chennai'), 'the new values are not shown');
  });
  await check('salary structure: fixed and percentage components, with the monthly figures shown as you type', async () => {
    await clickText(hr, 'Add salary structure');
    await dialogOpen(hr);
    await hr.waitForSelector('dialog.modal[open] [aria-label="Basic salary: amount a month in rupees"]', { timeout: 20_000 });
    await clickText(hr, 'Save revision');
    await waitText(hr, 'Enter the monthly amount.');
    await fill(hr, 'Basic salary: amount a month in rupees', '30000');
    await hr.waitForFunction(() => document.querySelector('dialog.modal[open]')?.innerText.includes('₹42,000.00'), { timeout: 20_000 });
    const text = await dialogText(hr);
    // Basic 30,000 + HRA 40% = 42,000 gross; PF 12% of Basic is 3,600, limited to 1,800; professional tax 200.
    ok(text.includes('₹12,000.00') && text.includes('₹1,800.00') && text.includes('₹2,000.00') && text.includes('₹40,000.00'), `the monthly figures are wrong: ${text.slice(-260)}`);
    await fill(hr, 'Effective from', label);
    await fill(hr, 'Reason', 'Joining salary');
    await clickText(hr, 'Save revision');
    await dialogGone(hr);
    const saved = (await call('GET', `/employees/${joiner.id}/salary-structure`, tok.hr_admin)).body.revisions[0];
    ok(saved.monthly.grossPaise === 4_200_000 && saved.monthly.netPaise === 4_000_000 && saved.effectiveFrom === period, JSON.stringify(saved.monthly));
    ok((await bodyText(hr)).includes(`Revision 1, from ${label}`), 'the revision is not in the history');
  });
  await check('revision history: a revision can be added and deleted, but not one that locked payroll already used', async () => {
    await clickText(hr, 'Add revision');
    await dialogOpen(hr);
    await hr.waitForSelector('dialog.modal[open] [aria-label="Basic salary: amount a month in rupees"]', { timeout: 20_000 });
    await fill(hr, 'Basic salary: amount a month in rupees', '32000');
    await fill(hr, 'Reason', 'Probation completed');
    await clickText(hr, 'Save revision');
    await dialogGone(hr);
    ok((await bodyText(hr)).includes('Revision 2, from'), 'revision 2 is not listed');
    await confirm(hr, 'Delete this revision', 'Delete revision');
    ok(!(await bodyText(hr)).includes('Revision 2, from'), 'revision 2 is still listed');
    await open(hr, `/employees/${kavya.id}`);
    ok((await bodyText(hr)).includes('It cannot be deleted'), 'there is no explanation why the revision cannot be deleted');
    await clickText(hr, 'Add revision');
    await dialogOpen(hr);
    await hr.waitForSelector('dialog.modal[open] [aria-label="Basic salary: amount a month in rupees"]', { timeout: 20_000 });
    await fill(hr, 'Effective from', releasedLabel);
    await fill(hr, 'Reason', 'Back-dated raise');
    await clickText(hr, 'Save revision');
    await waitText(hr, 'already locked');
    await hr.keyboard.press('Escape');
    await dialogGone(hr);
  });

  // ==========================================================================================
  console.log('\nMonthly payroll run');
  let runId = 0;
  let runUrl = '/payroll';
  let expected = null; // what the run should pay Kavya (2 unpaid days, bonus, reimbursement) and the joiner
  let finalRun = null;
  const attendance = async () => (await call('GET', `/payroll-runs/${runId}/attendance`, tok.hr_admin)).body.entries;
  const slips = async () => (await call('GET', `/payroll-runs/${runId}/payslips`, tok.hr_admin)).body;
  const calculate = async (button) => {
    await clickText(hr, button);
    await waitText(hr, `Calculated the ${label} payroll`);
    await settle(hr);
  };
  const addAdjustment = async (code, type, amount, note) => {
    await clickText(hr, 'Add adjustment');
    await dialogOpen(hr);
    await optionReady(hr, code);
    await fill(hr, 'Employee', code);
    await fill(hr, 'Type', type);
    await fill(hr, 'Amount', amount);
    await fill(hr, 'Note', note);
    await clickText(hr, 'Add adjustment');
  };

  await check('HR starts the run for the next month; it begins as a Draft, and a month has only one run', async () => {
    await open(hr, '/payroll');
    await clickText(hr, 'Start payroll run');
    await dialogOpen(hr);
    await fill(hr, 'Payroll month', label);
    await fill(hr, 'Notes', 'Started by the browser test');
    await clickText(hr, 'Start run');
    await hr.waitForFunction(() => /^\/payroll\/\d+$/.test(location.pathname), { timeout: 30_000 });
    await settle(hr);
    runId = Number((await where(hr)).split('/').pop());
    runUrl = `/payroll/${runId}`;
    ok((await h1(hr)) === `${label} payroll` && (await stage(hr)) === 'Draft', `stage "${await stage(hr)}"`);
    const again = await call('POST', '/payroll-runs', tok.hr_admin, { period });
    ok(again.status === 409 && again.body.error.code === 'already_exists', `a second run for the month answered ${again.status}`);
  });
  await check('attendance by hand: a wrong entry is refused, a correct one is saved', async () => {
    await fill(hr, 'Unpaid leave days of Kavya Reddy', '2');
    await fill(hr, 'Absent days of Kavya Reddy', '40');
    await waitText(hr, 'unsaved changes');
    ok(await hr.evaluate(() => [...document.querySelectorAll('main button')].find((button) => button.textContent.includes('Calculate payroll'))?.disabled === true), 'Calculate is allowed while attendance is unsaved');
    await clickText(hr, 'Save attendance');
    await waitText(hr, 'Days must be whole or half numbers from 0 to 31');
    await fill(hr, 'Absent days of Kavya Reddy', '0');
    await clickText(hr, 'Save attendance');
    await waitText(hr, 'Saved the attendance of 1 employee.');
    await settle(hr);
    const row = (await attendance()).find((entry) => entry.employeeCode === 'EMP0002');
    ok(row.unpaidLeaveDays === 2 && row.absentDays === 0 && row.source === 'manual', JSON.stringify(row));
  });
  await check('attendance from a CSV file: every bad row is explained, and nothing is imported until the file is clean', async () => {
    const bad = path.join(OUT, 'attendance-bad.csv');
    const good = path.join(OUT, 'attendance-good.csv');
    fs.writeFileSync(bad, 'employee_code,paid_leave_days,unpaid_leave_days,absent_days,note\nEMP0003,0,abc,0,\nEMP9999,0,1,0,\n');
    fs.writeFileSync(good, 'employee_code,paid_leave_days,unpaid_leave_days,absent_days,note\nEMP0003,0,0,0.5,Half day absent\nEMP0005,2,0,0,Paid leave\n');
    const input = await hr.$('#attendance-csv');
    await input.uploadFile(bad);
    await clickText(hr, 'Check file');
    await waitText(hr, 'The file has problems, so nothing was imported');
    const text = await bodyText(hr);
    ok(text.includes('No employee has the code EMP9999.') && text.includes('"abc" is not a number of days'), 'the problems of the rows are not explained');
    await noFindings(hr, 'the CSV problems table');
    ok((await attendance()).find((entry) => entry.employeeCode === 'EMP0003').absentDays === 0, 'a row of the bad file was imported');
    await input.uploadFile(good);
    await clickText(hr, 'Check file');
    await waitText(hr, 'The file is ready to import');
    await clickText(hr, 'Import 2 rows');
    await waitText(hr, 'Imported attendance from attendance-good.csv: 2 rows.');
    await settle(hr);
    const after = await attendance();
    const rahul = after.find((entry) => entry.employeeCode === 'EMP0003');
    const imran = after.find((entry) => entry.employeeCode === 'EMP0005');
    ok(rahul.absentDays === 0.5 && rahul.source === 'csv' && imran.paidLeaveDays === 2, JSON.stringify([rahul, imran]));
  });
  await check('the attendance template downloads with the entries saved so far', async () => {
    const file = await download(hr, () => clickText(hr, 'Download template'));
    const text = file.bytes.toString('utf8');
    ok(file.name === `attendance-${period}.csv` && text.includes('employee_code,employee_name,paid_leave_days,unpaid_leave_days,absent_days,note'), file.name);
    ok(text.includes('EMP0002,Kavya Reddy,0,2,0'), 'the saved attendance is not in the template');
  });
  await check('adjustments: bonus, reimbursement and loan recovery are added; a full account number in a note is refused', async () => {
    await tab(hr, 'Adjustments', RUN_TABS);
    await addAdjustment('EMP0002', 'Bonus', '6000', 'Spot award');
    await dialogGone(hr);
    await addAdjustment('EMP0002', 'Reimbursement', '750.50', 'Taxi to the client');
    await dialogGone(hr);
    await addAdjustment('EMP0021', 'Loan recovery', '1000', 'Staff loan');
    await dialogGone(hr);
    await addAdjustment('EMP0003', 'Arrears', '500', 'Paid to account 123456789012');
    await waitText(hr, 'never stores full bank account');
    await hr.keyboard.press('Escape');
    await dialogGone(hr);
    ok((await tableRows(hr)) === 3, `${await tableRows(hr)} adjustments are listed`);
  });
  await check('a calculation that would give a negative net pay is stopped, and nothing is changed', async () => {
    await addAdjustment('EMP0024', 'Other deduction', '500000', 'Test of the safety check');
    await dialogGone(hr);
    await clickText(hr, 'Calculate payroll');
    await waitText(hr, 'The payroll was not calculated, and nothing was changed');
    ok((await bodyText(hr)).includes('EMP0024 Gita Bose') && (await stage(hr)) === 'Draft' && (await slips()).payslips.length === 0, 'the run changed although the calculation failed');
    await confirm(hr, 'Remove the other deduction of Gita Bose', 'Remove');
    await clickText(hr, 'Edit the bonus of Kavya Reddy');
    await dialogOpen(hr);
    await optionReady(hr, 'EMP0002');
    await fill(hr, 'Amount', '5000');
    await clickText(hr, 'Save changes');
    await dialogGone(hr);
    ok((await rowText(hr, 'Spot award')).includes('₹5,000.00'), 'the edited bonus is not shown');
  });
  await check('Calculate: loss of pay, percentage components and rounding agree with an independent calculation', async () => {
    await calculate('Calculate payroll');
    ok((await stage(hr)) === 'Preview', `stage "${await stage(hr)}"`);
    await tab(hr, 'Payslips', RUN_TABS);
    const data = await slips();
    const days = data.run.daysInMonth;
    expected = { days, kavya: pay(await linesOf(kavya.id), days - 2, days, 500_000, 75_050), joiner: pay(await linesOf(joiner.id), days - 15, days, 0, 0) };
    for (const [who, code, payable] of [['kavya', 'EMP0002', days - 2], ['joiner', joiner.employeeCode, days - 15]]) {
      const slip = data.payslips.find((item) => item.employeeCode === code);
      const want = expected[who];
      ok(slip && slip.payableDays === payable && slip.grossPaise === want.gross && slip.deductionPaise === want.deductions && slip.netPaise === want.net, `${code}: the API has ${JSON.stringify(slip)}, expected ${JSON.stringify(want)}`);
      const row = await rowText(hr, code);
      ok(row.includes(`${fmtDays(payable)} / ${days}`) && row.includes(inr(want.gross)) && row.includes(inr(want.deductions)) && row.includes(inr(want.net)), `${code}: the page shows "${row}"`);
    }
    ok((await rowText(hr, 'EMP0003')).includes(`${fmtDays(days - 0.5)} / ${days}`), 'the half day of absence is not shown');
    const text = await bodyText(hr);
    ok(text.includes('Marked inactive, so not paid in this run.') && text.includes(inr(data.run.netPaise)), 'the skipped employee or the total net pay is not shown');
  });
  await check('a payslip of a run that is not released is marked as a preview', async () => {
    const file = await download(hr, () => clickText(hr, 'Download the payslip of Kavya Reddy as PDF'));
    const pdf = await pdfText(file.bytes);
    ok(file.name === `payslip-${period}-EMP0002-preview.pdf` && pdf.text.includes('PREVIEW - NOT FINAL'), file.name);
  });
  await check('changing attendance after a preview sends the run back to Draft until it is calculated again', async () => {
    await tab(hr, 'Attendance', RUN_TABS);
    await fill(hr, 'Paid leave days of Arjun Nair', '1');
    await clickText(hr, 'Save attendance');
    await waitText(hr, 'Saved the attendance of 1 employee.');
    await settle(hr);
    ok((await stage(hr)) === 'Draft' && (await slips()).payslips.length === 0, 'the old preview was kept');
    await calculate('Calculate payroll');
    ok((await stage(hr)) === 'Preview', `stage "${await stage(hr)}"`);
  });
  await check('Lock: after locking nothing can be edited, on the page or through the API', async () => {
    await confirm(hr, 'Lock for approval', 'Lock for approval');
    ok((await stage(hr)) === 'Locked', `stage "${await stage(hr)}"`);
    ok(!(await hasControl(hr, 'Calculate', 'main button')) && (await hr.$('[aria-label="Unpaid leave days of Kavya Reddy"]')) === null, 'an edit control is still shown');
    await tab(hr, 'Adjustments', RUN_TABS);
    ok(!(await hasControl(hr, 'Add adjustment')) && !(await hasControl(hr, 'Edit the bonus')), 'adjustments can still be changed');
    const tries = [
      await call('PUT', `/payroll-runs/${runId}/attendance`, tok.hr_admin, { entries: [{ employeeId: kavya.id, paidLeaveDays: 0, unpaidLeaveDays: 0, absentDays: 0 }] }),
      await call('POST', `/payroll-runs/${runId}/adjustments`, tok.hr_admin, { employeeId: kavya.id, type: 'bonus', amountPaise: 100 }),
      await call('POST', `/payroll-runs/${runId}/calculate`, tok.hr_admin, {}),
      await call('DELETE', `/payroll-runs/${runId}`, tok.hr_admin),
    ];
    ok(tries.every((reply) => reply.status === 409 && reply.body.error.code === 'run_locked'), tries.map((reply) => `${reply.status} ${reply.body?.error?.code}`).join(', '));
  });
  await check('Finance can approve or send back, and has none of the HR actions', async () => {
    await open(fin, runUrl);
    const has = {};
    for (const name of ['Approve', 'Send back to HR', 'Unlock', 'Release payslips', 'Calculate', 'Delete run']) has[name] = await hasControl(fin, name, 'main button');
    ok(has.Approve && has['Send back to HR'] && !has.Unlock && !has['Release payslips'] && !has.Calculate && !has['Delete run'], JSON.stringify(has));
    const direct = await call('POST', `/payroll-runs/${runId}/approve`, tok.hr_admin, { expectedVersion: 1 });
    ok(direct.status === 403, `HR approving through the API answered ${direct.status}`);
  });
  await check('Finance sends the run back: a reason is required, and HR sees it', async () => {
    await clickText(fin, 'Send back to HR');
    await dialogOpen(fin);
    await fill(fin, 'Reason', 'no');
    await clickText(fin, 'Send back');
    await waitText(fin, 'Please give a reason of at least 5 characters.');
    await fill(fin, 'Reason', 'The loan recovery for EMP0021 should be 1,500');
    await clickText(fin, 'Send back');
    await dialogGone(fin);
    ok((await stage(fin)) === 'Preview', `stage "${await stage(fin)}"`);
    await open(hr, `${runUrl}?tab=history`);
    const text = await bodyText(hr);
    ok(text.includes('Sent back by Finance') && text.includes('Reason: The loan recovery for EMP0021 should be 1,500') && text.includes('Rohit Mehta'), 'the reason is not in the history of the run');
  });
  await check('HR corrects the run and locks it again', async () => {
    await tab(hr, 'Adjustments', RUN_TABS);
    await clickText(hr, 'Edit the loan recovery of Manoj Kumar');
    await dialogOpen(hr);
    await optionReady(hr, 'EMP0021');
    await fill(hr, 'Amount', '1500');
    await clickText(hr, 'Save changes');
    await dialogGone(hr);
    ok((await stage(hr)) === 'Draft', 'changing an adjustment kept the old preview');
    await calculate('Calculate payroll');
    await confirm(hr, 'Lock for approval', 'Lock for approval');
    ok((await stage(hr)) === 'Locked', `stage "${await stage(hr)}"`);
  });
  await check('Finance cannot approve figures that changed after the page was opened', async () => {
    await open(fin, runUrl); // Finance is looking at the locked run…
    await confirm(hr, 'Unlock', 'Unlock', 'One more attendance correction'); // …while HR changes it and locks it again
    await calculate('Calculate again');
    await confirm(hr, 'Lock for approval', 'Lock for approval');
    await clickText(fin, 'Approve');
    await dialogOpen(fin);
    await clickText(fin, 'Approve');
    await waitText(fin, 'changed after you opened it');
    ok((await call('GET', `/payroll-runs/${runId}`, tok.finance)).body.run.status === 'locked', 'the out-of-date approval went through');
    await clickText(fin, 'Cancel');
    await dialogGone(fin);
  });
  await check('Finance approves; the employee still cannot see the payslip', async () => {
    await confirm(fin, 'Approve', 'Approve');
    ok((await stage(fin)) === 'Approved' && (await hasControl(fin, 'Reopen', 'main button')) && !(await hasControl(fin, 'Approve', 'main button')), `stage "${await stage(fin)}"`);
    await open(emp, '/my/payslips');
    ok(!(await bodyText(emp)).includes(label), 'an approved payslip that is not released is listed for the employee');
    const mine = (await slips()).payslips.find((slip) => slip.employeeCode === 'EMP0002');
    const direct = await call('GET', `/payslips/${mine.id}`, tok.employee);
    ok(direct.status === 404, `the API gave the employee an unreleased payslip (${direct.status})`);
  });
  await check('a change after approval needs a written reason, and the run has to be approved again', async () => {
    await open(hr, runUrl);
    await clickText(hr, 'Reopen');
    await dialogOpen(hr);
    await clickText(hr, 'Reopen');
    await waitText(hr, 'Please give a reason of at least 5 characters.');
    const noReason = await call('POST', `/payroll-runs/${runId}/reopen`, tok.hr_admin, {});
    ok(noReason.status === 400, `reopening without a reason through the API answered ${noReason.status}`);
    await fill(hr, 'Reason', 'Arrears for EMP0004 were missed');
    await clickText(hr, 'Reopen');
    await dialogGone(hr);
    ok((await stage(hr)) === 'Preview', `stage "${await stage(hr)}"`);
    await tab(hr, 'History', RUN_TABS);
    ok((await bodyText(hr)).includes('Reason: Arrears for EMP0004 were missed'), 'the reason is not in the history of the run');
    await confirm(hr, 'Lock for approval', 'Lock for approval');
    await open(fin, runUrl);
    await confirm(fin, 'Approve', 'Approve');
    ok((await stage(fin)) === 'Approved', `stage "${await stage(fin)}"`);
  });
  await check('HR releases the payslips; a released run is final', async () => {
    await open(hr, runUrl);
    await confirm(hr, 'Release payslips', 'Release payslips');
    ok((await stage(hr)) === 'Released', `stage "${await stage(hr)}"`);
    ok((await bodyText(hr)).includes('A released run is final.') && !(await hasControl(hr, 'Reopen', 'main button')) && !(await hasControl(hr, 'Unlock', 'main button')), 'a released run still offers a change');
    const tries = [
      await call('POST', `/payroll-runs/${runId}/reopen`, tok.finance, { reason: 'Trying to reopen a released run' }),
      await call('POST', `/payroll-runs/${runId}/unlock`, tok.hr_admin, { reason: 'Trying to unlock a released run' }),
      await call('DELETE', `/payroll-runs/${runId}`, tok.hr_admin),
    ];
    ok(tries.every((reply) => reply.status === 409), tries.map((reply) => `${reply.status} ${reply.body?.error?.code}`).join(', '));
    finalRun = (await slips()).run;
    await tab(hr, 'History', RUN_TABS);
    const history = await bodyText(hr);
    for (const step of ['Run started', 'Calculated', 'Preview cleared', 'Locked for approval', 'Sent back by Finance', 'Unlocked', 'Approved by Finance', 'Reopened', 'Payslips released']) ok(history.includes(step), `the history does not show "${step}"`);
  });

  // ==========================================================================================
  console.log('\nPayslips');
  await check('the employee now sees the payslip, with net pay and the amount in words', async () => {
    await open(emp, '/my/payslips');
    await clickText(emp, label, 'a', 'main');
    await emp.waitForFunction(() => /^\/payslips\/\d+$/.test(location.pathname), { timeout: 30_000 });
    await settle(emp);
    const text = await bodyText(emp);
    ok(text.includes(inr(expected.kavya.net)) && /Rupees .+ Only/.test(text) && text.includes('Final') && text.includes('Northfield Systems Pvt. Ltd.'), 'net pay, the amount in words or the company header is missing');
    ok(text.includes('Earnings') && text.includes('Deductions') && text.includes('Bonus') && text.includes('Reimbursement') && text.includes('•••• '), 'the earnings and deductions tables are incomplete');
    await noFindings(emp, 'the payslip page');
  });
  await check('the payslip PDF has the company header, both tables, net pay and the amount in words', async () => {
    const file = await download(emp, () => clickText(emp, 'Download PDF'));
    const pdf = await pdfText(file.bytes);
    ok(file.name === `payslip-${period}-EMP0002.pdf` && file.bytes.subarray(0, 5).toString() === '%PDF-' && pdf.pages === 1, `${file.name}, ${pdf.pages} pages`);
    for (const part of ['Northfield Systems Pvt. Ltd.', 'PAYSLIP', label, 'Kavya Reddy', 'EMP0002', 'Earnings', 'Deductions', 'Basic salary', 'Provident fund', 'NET PAY', 'Amount in words: Rupees', inr(expected.kavya.net), 'Ending ']) ok(pdf.text.includes(part), `the PDF does not contain "${part}"`);
    ok(!pdf.text.includes('PREVIEW'), 'a released payslip is marked as a preview');
  });
  await check("an employee cannot open or download anybody else's payslip", async () => {
    const other = (await slips()).payslips.find((slip) => slip.employeeCode === 'EMP0001');
    await open(emp, `/payslips/${other.id}`);
    ok((await bodyText(emp)).includes('This payslip does not exist.'), "another person's payslip was shown");
    for (const route of [`/payslips/${other.id}`, `/payslips/${other.id}/pdf`, `/payroll-runs/${runId}/payslips`, `/employees/${kavya.id}`]) {
      const reply = await call('GET', route, tok.employee);
      ok(reply.status === 404 || reply.status === 403, `${route} answered ${reply.status}`);
    }
    const own = (await call('GET', '/me/payslips', tok.employee)).body.payslips;
    ok(own.length === 4 && own[0].period === period, `the employee's own list has ${own.length} payslips`);
  });

  // ==========================================================================================
  console.log('\nReports');
  const downloadReport = (page, name, format) => download(page, () => clickText(page, `Download ${name} as ${format}`));
  await check('salary register: the figures agree with the run, and the department filter narrows it', async () => {
    await open(fin, `/reports?month=${period}`);
    const api = (await call('GET', `/reports/salary-register?period=${period}`, tok.finance)).body.report;
    const text = await bodyText(fin);
    ok(api.rows.length === finalRun.employeeCount && api.totals.netPaise === finalRun.netPaise, `the report has ${api.rows.length} rows, the run paid ${finalRun.employeeCount}`);
    ok((await tableRows(fin)) === api.rows.length && text.includes(inr(finalRun.netPaise)) && text.includes(inr(finalRun.grossPaise)), 'the page does not show the same figures');
    await fill(fin, 'Department', 'Engineering');
    await settle(fin);
    const departments = await fin.evaluate(() => [...document.querySelectorAll('main table tbody tr')].map((row) => row.children[2].textContent));
    ok(departments.length > 0 && departments.length < api.rows.length && departments.every((name) => name === 'Engineering'), `rows: ${departments.join(', ')}`);
  });
  await check('a report downloads as CSV and as PDF with the rows that are on screen', async () => {
    const shown = await tableRows(fin);
    const csv = await downloadReport(fin, 'Salary register', 'CSV');
    const lines = csv.bytes.toString('utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/);
    ok(/^salary-register-.+\.csv$/.test(csv.name) && lines[0].includes('Net pay (INR)') && lines.length === shown + 2, `${csv.name}: ${lines.length} lines for ${shown} rows`);
    ok(lines.slice(1, -1).every((line) => line.includes('Engineering')), 'the CSV ignores the department filter');
    const pdf = await downloadReport(fin, 'Salary register', 'PDF');
    const text = (await pdfText(pdf.bytes)).text;
    ok(/^salary-register-.+\.pdf$/.test(pdf.name) && text.includes('Salary register') && text.includes('Northfield Systems') && text.includes('Engineering'), pdf.name);
  });
  await check('department cost, PF and professional tax, and year-to-date reports show figures and export', async () => {
    await fill(fin, 'Department', 'All departments');
    await settle(fin);
    for (const [card, title, file] of [
      ['Department-wise cost', 'Department-wise cost', 'department-cost'],
      ['PF and professional tax summary', 'PF, professional tax and TDS summary', 'statutory-summary'],
      ['Year-to-date earnings', 'Year-to-date earnings', 'ytd-earnings'],
    ]) {
      await clickText(fin, card, 'button', 'nav[aria-label="Reports"]');
      await settle(fin);
      const heading = await fin.evaluate(() => document.querySelector('main h2')?.textContent ?? '');
      ok(heading === title && (await tableRows(fin)) > 0, `${card}: heading "${heading}", ${await tableRows(fin)} rows`);
      const csv = await downloadReport(fin, card, 'CSV');
      const pdf = await downloadReport(fin, card, 'PDF');
      ok(csv.name.startsWith(file) && csv.name.endsWith('.csv') && csv.bytes.length > 100 && pdf.name.endsWith('.pdf') && pdf.bytes.subarray(0, 5).toString() === '%PDF-', `${csv.name}, ${pdf.name}`);
    }
  });
  await check("the reports agree with the employee's own year-to-date summary, and can include runs that are not released", async () => {
    const summary = (await call('GET', '/me/summary', tok.employee)).body;
    await fill(fin, 'Employee', 'EMP0002'); // on the year-to-date report
    await settle(fin);
    const row = await rowText(fin, 'Kavya Reddy');
    ok((await tableRows(fin)) === 1 && row.includes(inr(summary.ytd.grossPaise)) && row.includes(inr(summary.ytd.netPaise)), `row: ${row}`);
    await clickText(fin, 'PF and professional tax summary', 'button', 'nav[aria-label="Reports"]');
    await settle(fin);
    await fill(fin, 'Rows', 'One row per employee');
    await settle(fin);
    ok((await rowText(fin, 'Kavya Reddy')).includes(inr(summary.ytd.pfPaise)), 'PF for the year differs from the summary of the employee');
    await fill(fin, 'Payroll runs included', 'Every calculated run, including previews');
    await settle(fin);
    ok((await bodyText(fin)).includes('(locked)'), 'the locked month is not included');
  });

  // ==========================================================================================
  console.log('\nEmployee portal');
  await check('My pay shows the latest payslip, a salary breakdown chart and the tax and deduction summary', async () => {
    await open(emp, '/my');
    const summary = (await call('GET', '/me/summary', tok.employee)).body;
    const text = await bodyText(emp);
    ok(text.includes(inr(expected.kavya.net)) && text.includes(inr(summary.ytd.grossPaise)) && text.includes(inr(summary.ytd.tdsPaise)) && text.includes('Year to date'), 'the figures differ from the API');
    const charts = await emp.evaluate(() => [...document.querySelectorAll('main [role="img"]')].map((chart) => ({ name: chart.getAttribute('aria-label'), shapes: chart.querySelectorAll('svg path').length })));
    ok(charts.length === 2 && charts.every((chart) => chart.name && chart.shapes >= 3), JSON.stringify(charts));
    ok(text.includes('Salary breakdown') && text.includes('Basic salary') && text.includes('Income tax (TDS)') && text.includes('Professional tax'), 'the breakdown is incomplete');
  });
  await check('correction request: the form checks what is typed, refuses a full account number, and reaches HR', async () => {
    await clickText(emp, 'Raise a correction request', 'a');
    await dialogOpen(emp);
    await clickText(emp, 'Send request');
    await waitText(emp, 'Subject is required.');
    await fill(emp, 'What is it about?', 'Salary');
    await fill(emp, 'Payroll month', label);
    await fill(emp, 'Subject', 'Bonus amount looks low');
    await fill(emp, 'Details', 'Please pay the difference into account 123456789012.');
    await clickText(emp, 'Send request');
    await waitText(emp, 'never stores full bank account');
    await fill(emp, 'Details', 'My spot award was 6,000 rupees but the payslip shows 5,000.');
    await clickText(emp, 'Send request');
    await dialogGone(emp);
    ok((await where(emp)) === '/my/requests' && (await bodyText(emp)).includes('Bonus amount looks low'), 'the request is not listed');
  });
  await check('HR answers the request: "In review" needs no response, closing it does, and the employee sees the answer', async () => {
    await open(hr, '/requests');
    await clickText(hr, 'Respond to Kavya Reddy');
    await dialogOpen(hr);
    await clickText(hr, 'Save'); // "In review" is preselected for an open request; the response is left empty
    await dialogGone(hr);
    const card = await hr.evaluate(() => [...document.querySelectorAll('main li')].find((item) => item.innerText.includes('Bonus amount looks low'))?.innerText ?? '');
    ok(card.includes('In review'), `the request is not shown as in review: ${card.slice(0, 120)}`);
    await clickText(hr, 'Respond to Kavya Reddy');
    await dialogOpen(hr);
    await fill(hr, 'Status', 'Resolved');
    await clickText(hr, 'Save');
    await waitText(hr, 'Write a short response for the employee before closing the request.');
    await fill(hr, 'Response to the employee', 'You are right. The difference is added as arrears next month.');
    await clickText(hr, 'Save');
    await dialogGone(hr);
    await open(emp, '/my/requests');
    const text = await bodyText(emp);
    ok(text.includes('Resolved') && text.includes('The difference is added as arrears next month.'), 'the answer is not shown to the employee');
    const closed = (await call('GET', '/requests', tok.hr_admin)).body.requests.find((item) => item.subject === 'Bonus amount looks low');
    const again = await call('PATCH', `/requests/${closed.id}`, tok.hr_admin, { status: 'rejected', response: 'Changed my mind' });
    ok(again.status === 409 && again.body.error.code === 'request_closed', `changing a closed request answered ${again.status}`);
  });

  // ==========================================================================================
  console.log('\nSettings (admin) tabs');
  const LOGIN = { email: 'test.joiner@northfield.example', first: newPassword(), changed: newPassword(), reset: newPassword() };
  await check('every settings tab opens: company, departments, salary components, logins and demo data', async () => {
    await open(hr, '/settings');
    for (const [name, marker] of [['Company', 'Company name'], ['Departments', 'Add department'], ['Salary components', 'Add component'], ['Logins', 'Add login'], ['Demo data', 'Reset demo data']]) {
      await tab(hr, name, SETTINGS);
      await waitText(hr, marker, 20_000);
      ok(await hr.evaluate((name) => document.querySelector('nav[aria-label="Settings sections"] [aria-current="page"]')?.textContent === name, name), `${name} is not marked as the open tab`);
      ok((await overflowX(hr)) === 0, `${name} scrolls sideways`);
    }
  });
  await check('company settings are saved and still there after the page is loaded again', async () => {
    await tab(hr, 'Company', SETTINGS);
    await fill(hr, 'Note at the foot of a payslip', 'Checked by the browser test.');
    await clickText(hr, 'Save changes');
    await waitText(hr, 'Company settings saved.');
    await open(hr, '/settings');
    ok(await hr.evaluate(() => [...document.querySelectorAll('main textarea')].some((field) => field.value === 'Checked by the browser test.')), 'the note was not kept');
  });
  await check('departments: one is added, a duplicate code is refused, and a department with active employees cannot be switched off', async () => {
    await tab(hr, 'Departments', SETTINGS);
    await clickText(hr, 'Add department');
    await dialogOpen(hr);
    await fill(hr, 'Name', 'Quality');
    await fill(hr, 'Code', 'qa');
    await clickText(hr, 'Add department');
    await dialogGone(hr);
    ok((await rowText(hr, 'Quality')).includes('QA'), 'the new department is not listed');
    await clickText(hr, 'Add department');
    await dialogOpen(hr);
    await fill(hr, 'Name', 'Quality two');
    await fill(hr, 'Code', 'QA');
    await clickText(hr, 'Add department');
    await hr.waitForSelector('dialog.modal[open] [role="alert"]', { timeout: 20_000 });
    await hr.keyboard.press('Escape');
    await dialogGone(hr);
    await clickText(hr, 'Edit Engineering');
    await dialogOpen(hr);
    await clickText(hr, 'In use', 'label');
    await clickText(hr, 'Save changes');
    await waitText(hr, 'Move them to another department');
    await hr.keyboard.press('Escape');
    await dialogGone(hr);
  });
  await check('salary components: a new earning is added; Basic cannot be switched off', async () => {
    await tab(hr, 'Salary components', SETTINGS);
    await clickText(hr, 'Add component');
    await dialogOpen(hr);
    await fill(hr, 'Name', 'Shift allowance');
    await fill(hr, 'Code', 'shift_allow');
    await fill(hr, 'Usual amount a month', '2000');
    await clickText(hr, 'Add component');
    await dialogGone(hr);
    ok((await rowText(hr, 'Shift allowance')).includes('SHIFT_ALLOW'), 'the new component is not listed');
    await clickText(hr, 'Edit Basic salary');
    await dialogOpen(hr);
    ok(await hr.evaluate(() => [...document.querySelectorAll('dialog.modal[open] input[type=checkbox]')].every((box) => box.disabled)), 'Basic can be switched off');
    await hr.keyboard.press('Escape');
    await dialogGone(hr);
  });
  await check('logins: the demo logins are protected, a weak password is refused, and a login is added for the new employee', async () => {
    await tab(hr, 'Logins', SETTINGS);
    ok((await bodyText(hr)).includes('Shared demo login') && !(await hasControl(hr, 'Edit the login of Ananya Iyer')), 'a shared demo login can be edited');
    await clickText(hr, 'Add login');
    await dialogOpen(hr);
    await fill(hr, 'Email', LOGIN.email);
    await fill(hr, 'Full name', 'Test Joiner');
    await fill(hr, 'Role', 'Employee');
    await fill(hr, 'Employee record', joiner.employeeCode);
    await fill(hr, 'First password', 'short');
    await clickText(hr, 'Add login');
    await waitText(hr, 'The password must be at least 8 characters long.');
    await fill(hr, 'First password', LOGIN.first);
    await clickText(hr, 'Add login');
    await dialogGone(hr);
    ok((await rowText(hr, LOGIN.email)).includes('Can sign in'), 'the new login is not listed');
  });
  const mate = await newPage(browser, MODES['desktop-light']);
  pages.push(mate);
  await check('the new person signs in, sees only their own pay, and changes their password', async () => {
    await signIn(mate, { email: LOGIN.email, password: LOGIN.first });
    const text = await bodyText(mate);
    ok((await where(mate)) === '/my' && text.includes(joiner.employeeCode) && text.includes(inr(expected.joiner.net)), `landed on ${await where(mate)}`);
    await open(mate, '/account');
    await fill(mate, 'Current password', LOGIN.first);
    await fill(mate, 'New password', LOGIN.changed);
    await fill(mate, 'New password, again', LOGIN.changed);
    await clickText(mate, 'Change password');
    await waitText(mate, 'Your password was changed.');
    await open(mate, '/my/payslips');
    ok((await h1(mate)) === 'My payslips', 'changing the password signed this window out');
    const old = await call('POST', '/auth/login', null, { email: LOGIN.email, password: LOGIN.first });
    const fresh = await call('POST', '/auth/login', null, { email: LOGIN.email, password: LOGIN.changed });
    ok(old.status === 401 && fresh.status === 200, `the old password answered ${old.status}, the new one ${fresh.status}`);
  });
  await check('HR sets a new password: the person is signed out and told why', async () => {
    await clickText(hr, 'Set a new password for Test Joiner');
    await dialogOpen(hr);
    await fill(hr, 'New password', LOGIN.reset);
    await clickText(hr, 'Set password');
    await dialogGone(hr);
    await clickText(mate, 'Overview', 'a', 'aside');
    await mate.waitForFunction(() => location.pathname === '/login', { timeout: 30_000 });
    await waitText(mate, 'Your password was changed. Please sign in again.');
  });
  await check('a deactivated login can no longer sign in', async () => {
    await clickText(hr, 'Edit the login of Test Joiner');
    await dialogOpen(hr);
    await clickText(hr, 'Can sign in', 'label');
    await clickText(hr, 'Save changes');
    await dialogGone(hr);
    ok((await rowText(hr, LOGIN.email)).includes('Deactivated'), 'the login is not shown as deactivated');
    await fill(mate, 'Email', LOGIN.email);
    await fill(mate, 'Password', LOGIN.reset);
    await mate.click('form button[type=submit]');
    await waitText(mate, 'This account has been deactivated.');
    ok((await where(mate)) === '/login', 'a deactivated login got in');
  });
  await check('Finance can look at the settings but cannot change them, and has no Logins tab', async () => {
    await open(fin, '/settings');
    const tabs = await fin.evaluate(() => [...document.querySelectorAll('nav[aria-label="Settings sections"] button')].map((button) => button.textContent.trim()));
    ok(tabs.join('|') === 'Company|Departments|Salary components', `tabs: ${tabs.join(', ')}`);
    ok((await bodyText(fin)).includes('only an HR Admin can change them') && !(await hasControl(fin, 'Save changes', 'main button')), 'Finance is offered a save button');
    await tab(fin, 'Departments', SETTINGS);
    ok(!(await hasControl(fin, 'Add department')) && !(await hasControl(fin, 'Edit Engineering')), 'Finance can edit departments');
    const direct = await call('PUT', '/company', tok.finance, { companyName: 'Changed by Finance', address: '', payslipNote: '', rounding: 'rupee' });
    ok(direct.status === 403, `Finance saving the company settings through the API answered ${direct.status}`);
    await open(fin, '/employees');
    ok(!(await hasControl(fin, 'Add employee')), 'Finance can add employees');
  });

  // ==========================================================================================
  console.log('\nAudit log');
  await check('the audit log records who did what and when: approval, release, and the reasons for sending back and reopening', async () => {
    await open(fin, '/audit');
    for (const [action, parts] of [
      ['Released', [`Released the ${label} payslips`, 'Ananya Iyer', 'HR Admin']],
      ['Approved', [`Approved the ${label} payroll`, 'Rohit Mehta', 'Finance']],
      ['Reopened', ['Reason: Arrears for EMP0004 were missed', 'Ananya Iyer']],
      ['Sent back', ['Reason: The loan recovery for EMP0021 should be 1,500', 'Rohit Mehta']],
    ]) {
      await fill(fin, 'Action', action);
      await settle(fin);
      const row = await rowText(fin, label);
      ok(row !== null && parts.every((part) => row.includes(part)) && /\d{1,2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2}/.test(row), `${action}: ${row}`);
    }
  });
  await check('the audit log can be searched and exported, and its entries cannot be changed or deleted', async () => {
    await fill(fin, 'Action', 'Every action');
    await fill(fin, 'Search the audit log', 'Test Joiner');
    await waitText(fin, 'Added salary revision 1');
    await settle(fin);
    const text = await bodyText(fin);
    ok(text.includes(`Added employee ${joiner.employeeCode} Test Joiner`) && text.includes('Updated employee') && text.includes('Added a login for Test Joiner'), 'create and update entries are missing');
    const file = await download(fin, () => clickText(fin, 'Download CSV'));
    const lines = file.bytes.toString('utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/);
    ok(/^audit-log-\d{4}-\d{2}-\d{2}\.csv$/.test(file.name) && lines.length > 5 && lines.slice(1).every((line) => line.includes('Test Joiner')), `${file.name}: ${lines.length} lines`);
    const tries = [await call('DELETE', '/audit-log/1', tok.hr_admin), await call('PATCH', '/audit-log/1', tok.hr_admin, { summary: 'Rewritten' })];
    ok(tries.every((reply) => reply.status === 403 || reply.status === 404 || reply.status === 405), tries.map((reply) => reply.status).join(', '));
  });

  // ==========================================================================================
  console.log('\nDashboard');
  const statOf = (page, name) =>
    page.evaluate((name) => {
      const card = [...document.querySelectorAll('main .card')].find((item) => item.querySelector('p')?.textContent.startsWith(name));
      return card?.querySelector('p.tnum')?.textContent ?? null;
    }, name);
  await check('dashboard: payroll cost, headcount, cost trend, department split and pending approvals agree with the API', async () => {
    await open(hr, '/dashboard');
    const api = (await call('GET', '/dashboard', tok.hr_admin)).body;
    ok((await statOf(hr, 'Total payroll cost')) === inr(api.headline.costPaise) && api.headline.period === period, `the cost card shows ${await statOf(hr, 'Total payroll cost')}`);
    ok((await statOf(hr, 'Headcount')) === String(api.headcount.active) && (await statOf(hr, 'Pending approvals')) === String(api.pendingApprovals.length) && api.pendingApprovals.length === 1, 'headcount or pending approvals differ');
    const charts = await hr.evaluate(() => [...document.querySelectorAll('main [role="img"]')].map((chart) => chart.querySelectorAll('svg path').length));
    ok(charts.length === 2 && charts[0] >= api.trend.length * 2 && charts[1] >= api.departmentSplit.length, `chart shapes: ${charts.join(', ')}`);
    const text = await bodyText(hr);
    ok(api.trend.length === 5 && api.trend.at(-1).period === period && api.departmentSplit.every((item) => text.includes(item.departmentName)), 'the trend or the department split is incomplete');
    // The dashboard lists the latest 8 audit entries; every one of them must be on the page.
    const flat = text.replace(/\s+/g, ' ');
    const missing = api.recentActivity.filter((entry) => !flat.includes(entry.summary.replace(/\s+/g, ' ')));
    ok(api.recentActivity.length === 8 && missing.length === 0, `recent activity: ${api.recentActivity.length} entries, not shown: ${missing.map((entry) => entry.summary).join(' | ')}`);
  });
  await check('Finance goes from the dashboard straight to the run that is waiting for approval', async () => {
    await open(fin, '/dashboard');
    await clickText(fin, 'Review and approve', 'a');
    await fin.waitForFunction(() => /^\/payroll\/\d+$/.test(location.pathname), { timeout: 30_000 });
    await settle(fin);
    ok((await stage(fin)) === 'Locked' && (await hasControl(fin, 'Approve', 'main button')), `stage "${await stage(fin)}"`);
  });

  // ==========================================================================================
  console.log('\nPhone layout, dark mode and keyboard');
  const phone = await newPage(browser, MODES['mobile-light']);
  pages.push(phone);
  await check('on a phone the menu opens, navigation works and no page scrolls sideways', async () => {
    await signIn(phone, 'hr_admin');
    for (const route of ['/dashboard', runUrl, `${runUrl}?tab=attendance`, '/reports', '/audit', '/settings?tab=logins', '/my']) {
      await open(phone, route);
      ok((await overflowX(phone)) === 0, `${route} scrolls sideways by ${await overflowX(phone)}px`);
    }
    await clickText(phone, 'Open menu');
    await phone.waitForSelector('dialog.drawer[open]');
    await clickText(phone, 'Employees', 'a');
    await phone.waitForFunction(() => location.pathname === '/employees', { timeout: 30_000 });
    await settle(phone);
    ok((await phone.$('dialog.drawer[open]')) === null && (await h1(phone)) === 'Employees', 'the menu stayed open');
  });
  await check('dark mode can be switched on, is remembered, and keeps the page accessible', async () => {
    await clickText(phone, 'Switch to dark mode');
    ok(await phone.evaluate(() => document.documentElement.dataset.theme === 'dark'), 'the theme did not change');
    await open(phone, '/payroll');
    ok(await phone.evaluate(() => document.documentElement.dataset.theme === 'dark' && getComputedStyle(document.body).backgroundColor !== 'rgb(245, 246, 248)'), 'dark mode was not remembered');
    await noFindings(phone, 'payroll runs in dark mode on a phone');
  });
  await check('a dialog takes the keyboard focus, closes with Escape and gives the focus back', async () => {
    await open(hr, '/employees');
    await clickText(hr, 'Add employee');
    await dialogOpen(hr);
    ok(await hr.evaluate(() => document.querySelector('dialog.modal[open]').contains(document.activeElement)), 'the focus is not inside the dialog');
    await hr.keyboard.press('Escape');
    await dialogGone(hr);
    ok(await hr.evaluate(() => document.activeElement?.textContent?.includes('Add employee') === true), 'the focus did not return to the button');
  });
  await check('nothing went wrong behind the scenes: no console errors, failed requests or server errors', async () => {
    const all = pages.flatMap((page) => page.problems);
    ok(all.length === 0, all.slice(0, 8).join(' | '));
  });

  // ---- result --------------------------------------------------------------------------------
  const summary = checker.summary();
  const seconds = Math.round((Date.now() - startedAt) / 1000);
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ at: new Date().toISOString(), scratch, web: WEB, api: API, seconds, summary, results: checker.results }, null, 2));
  console.log(`\n${summary.total} checks in ${seconds} s: ${summary.passed} passed, ${summary.failed} failed.`);
  for (const result of checker.results.filter((item) => !item.ok)) console.log(`  FAILED  ${result.name}\n          ${String(result.error).split('\n')[0].slice(0, 400)}${result.screenshots?.length ? `\n          screenshot: ${result.screenshots.join(', ')}` : ''}`);

  let left = true; // false when the demo data could not be put back
  if (process.argv.includes('--reset-after')) {
    const reply = await call('POST', '/demo/reset', await token('hr_admin'), {});
    left = reply.status === 200;
    console.log(left ? `Demo data put back after the run: ${reply.body.employees} employees, ${reply.body.runs} payroll runs, ${reply.body.payslips} payslips.` : `The demo data could NOT be put back after the run (the API answered ${reply.status}). Use "Reset demo data" in Settings.`);
  }
  await sleep(100);
  return summary.failed === 0 && summary.total > 0 && left ? 0 : 1;
}

let exitCode = 1;
try {
  if (scratch) await startScratch();
  exitCode = await runSuite();
} catch (error) {
  console.error(`\nThe run stopped before it finished: ${error?.stack ?? error}`);
} finally {
  for (const step of cleanUps.reverse()) await Promise.resolve().then(step).catch(() => undefined);
}
// The exit code is set and the process is left to end by itself, so the throwaway database can
// finish shutting down. The timer only matters if something keeps the process alive.
process.exitCode = exitCode;
setTimeout(() => process.exit(exitCode), 5_000).unref();
