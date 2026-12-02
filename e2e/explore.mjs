// Opens every screen as every role, in light and dark mode and at desktop and phone width.
// For each one it records console errors, failed requests, sideways scrolling and accessibility
// findings, and saves a full-page screenshot.
//
//   node e2e/explore.mjs [role] [mode]
import fs from 'node:fs';
import path from 'node:path';
import { axe, call, clickText, launch, MODES, newPage, open, OUT, overflowX, settle, shot, signIn, sleep, token, WEB } from './lib.mjs';

const onlyRole = process.argv[2] && process.argv[2] !== 'all' ? process.argv[2] : null;
const onlyMode = process.argv[3] ?? null;

// Ids are looked up, so the script does not depend on the order the demo data was loaded in.
const hr = await token('hr_admin');
const runs = (await call('GET', '/payroll-runs', hr)).body.runs;
const locked = runs.find((run) => run.status === 'locked') ?? runs[0];
const released = runs.find((run) => run.status === 'released') ?? runs[0];
const kavya = (await call('GET', '/employees?search=EMP0002', hr)).body.employees[0];
const slips = (await call('GET', `/payroll-runs/${released.id}/payslips`, hr)).body.payslips;
const kavyaSlip = slips.find((slip) => slip.employeeId === kavya.id);
const otherSlip = slips.find((slip) => slip.employeeId !== kavya.id);

const STAFF_PAGES = [
  ['dashboard', '/dashboard'],
  ['runs', '/payroll'],
  ['run-locked', `/payroll/${locked.id}`],
  ['run-locked-attendance', `/payroll/${locked.id}?tab=attendance`],
  ['run-released-adjustments', `/payroll/${released.id}?tab=adjustments`],
  ['run-released-history', `/payroll/${released.id}?tab=history`],
  ['payslip', `/payslips/${kavyaSlip.id}`],
  ['employees', '/employees'],
  ['employee', `/employees/${kavya.id}`],
  ['report-register', '/reports'],
  ['report-department', '/reports?report=department-cost'],
  ['report-statutory', '/reports?report=statutory-summary&view=employee'],
  ['report-ytd', '/reports?report=ytd-earnings&stage=all'],
  ['audit', '/audit'],
  ['settings-company', '/settings'],
  ['settings-departments', '/settings?tab=departments'],
  ['settings-components', '/settings?tab=components'],
  ['my-pay', '/my'],
  ['account', '/account'],
];

const PAGES = {
  hr_admin: [...STAFF_PAGES, ['requests', '/requests'], ['settings-logins', '/settings?tab=logins'], ['settings-demo', '/settings?tab=demo'], ['not-found', '/no-such-page']],
  finance: [...STAFF_PAGES, ['requests-no-access', '/requests']],
  employee: [
    ['my-pay', '/my'],
    ['my-payslips', '/my/payslips'],
    ['my-requests', '/my/requests'],
    ['payslip', `/payslips/${kavyaSlip.id}`],
    ['payslip-of-someone-else', `/payslips/${otherSlip.id}`],
    ['dashboard-no-access', '/dashboard'],
    ['account', '/account'],
  ],
};

// Dialogs: [name, page, button that opens it]
const DIALOGS = {
  hr_admin: [
    ['dialog-add-employee', '/employees', 'Add employee'],
    ['dialog-edit-employee', `/employees/${kavya.id}`, 'Edit details'],
    ['dialog-add-revision', `/employees/${kavya.id}`, 'Add revision'],
    ['dialog-start-run', '/payroll', 'Start payroll run'],
    ['dialog-unlock', `/payroll/${locked.id}`, 'Unlock'],
    ['dialog-add-department', '/settings?tab=departments', 'Add department'],
    ['dialog-add-component', '/settings?tab=components', 'Add component'],
    ['dialog-add-login', '/settings?tab=logins', 'Add login'],
    ['dialog-new-request', '/my/requests', 'New request'],
  ],
  finance: [
    ['dialog-approve', `/payroll/${locked.id}`, 'Approve'],
    ['dialog-send-back', `/payroll/${locked.id}`, 'Send back to HR'],
  ],
  employee: [['dialog-new-request', '/my/requests', 'New request']],
};

const PLAN = {
  hr_admin: ['desktop-light', 'desktop-dark', 'mobile-light', 'mobile-dark', 'tablet-light'],
  finance: ['desktop-light', 'mobile-dark'],
  employee: ['desktop-light', 'desktop-dark', 'mobile-light', 'mobile-dark'],
};

const EXPECT_REFUSAL = new Set(['payslip-of-someone-else']);
const findings = [];
let screens = 0;
const started = Date.now();
const browser = await launch();

async function inspect(page, role, mode, name) {
  screens += 1;
  const where = `${role} / ${mode} / ${name}`;
  const overflow = await overflowX(page);
  if (overflow > 0) findings.push({ where, kind: 'overflow', detail: `the page scrolls sideways by ${overflow}px` });
  for (const violation of await axe(page)) {
    findings.push({ where, kind: `a11y:${violation.id}`, detail: `${violation.help} (${violation.count}) e.g. ${violation.nodes[0]?.target} :: ${violation.nodes[0]?.summary}` });
  }
  for (const problem of page.problems.splice(0)) findings.push({ where, kind: 'error', detail: problem });
  // A refused request is only expected where the test asks for something it may not have.
  const refused = page.clientErrors.splice(0);
  if (!EXPECT_REFUSAL.has(name)) for (const line of refused) findings.push({ where, kind: 'error', detail: `unexpected ${line}` });
  await shot(page, `${role}/${mode}/${name}`);
}

try {
  // The sign-in page, signed out.
  for (const mode of ['desktop-light', 'desktop-dark', 'mobile-light', 'mobile-dark']) {
    if (onlyRole || (onlyMode && mode !== onlyMode)) continue;
    const page = await newPage(browser, MODES[mode]);
    await page.goto(`${WEB}/login`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('main h1');
    await page.waitForNetworkIdle({ idleTime: 300 }).catch(() => undefined);
    await inspect(page, 'signed-out', mode, 'login');
    await page.closeAll();
  }

  for (const [role, modes] of Object.entries(PLAN)) {
    if (onlyRole && role !== onlyRole) continue;
    for (const mode of modes) {
      if (onlyMode && mode !== onlyMode) continue;
      const page = await newPage(browser, MODES[mode]);
      const began = Date.now();
      try {
        await signIn(page, role);
        for (const [name, route] of PAGES[role]) {
          try {
            await open(page, route);
            await inspect(page, role, mode, name);
          } catch (error) {
            findings.push({ where: `${role} / ${mode} / ${name}`, kind: 'crash', detail: String(error.message).split('\n')[0] });
            await shot(page, `${role}/${mode}/CRASH-${name}`).catch(() => undefined);
          }
        }
        if (mode === 'desktop-light' || mode === 'mobile-dark') {
          for (const [name, route, button] of DIALOGS[role]) {
            try {
              await open(page, route);
              await clickText(page, button, 'button');
              await page.waitForSelector('dialog.modal[open]', { timeout: 10_000 });
              await sleep(700); // the forms load their choices (departments, components) after opening
              await page.waitForNetworkIdle({ idleTime: 300, timeout: 15_000 }).catch(() => undefined);
              await inspect(page, role, mode, name);
              await page.keyboard.press('Escape');
              await page.waitForFunction(() => document.querySelector('dialog.modal[open]') === null, { timeout: 5_000 });
            } catch (error) {
              findings.push({ where: `${role} / ${mode} / ${name}`, kind: 'crash', detail: String(error.message).split('\n')[0] });
              await shot(page, `${role}/${mode}/CRASH-${name}`).catch(() => undefined);
            }
          }
        }
        // The phone menu.
        if (MODES[mode].mobile && mode !== 'tablet-light') {
          await open(page, role === 'employee' ? '/my' : '/dashboard');
          await clickText(page, 'Open menu', 'button');
          await page.waitForSelector('dialog.drawer[open]');
          await inspect(page, role, mode, 'menu');
        }
      } catch (error) {
        findings.push({ where: `${role} / ${mode}`, kind: 'crash', detail: String(error.message).split('\n')[0] });
      }
      console.log(`${role} ${mode}: ${((Date.now() - began) / 1000).toFixed(0)} s, ${page.requests} API requests`);
      await page.closeAll();
    }
  }
} finally {
  await browser.close();
}

const byKind = {};
for (const finding of findings) byKind[finding.kind] = (byKind[finding.kind] ?? 0) + 1;
fs.writeFileSync(path.join(OUT, 'explore.json'), JSON.stringify({ at: new Date().toISOString(), web: WEB, screens, findings }, null, 2));
console.log(`\n${screens} screens inspected in ${((Date.now() - started) / 1000).toFixed(0)} s. Findings: ${findings.length}`);
console.log(JSON.stringify(byKind));
const seen = new Set();
for (const finding of findings) {
  // The same finding on many screens is printed once, with a count.
  const key = `${finding.kind} :: ${finding.detail.replace(/\d+px/, 'Npx')}`;
  if (seen.has(key)) continue;
  seen.add(key);
  const same = findings.filter((other) => `${other.kind} :: ${other.detail.replace(/\d+px/, 'Npx')}` === key);
  console.log(`\n[${finding.kind}] x${same.length}  first at ${finding.where}\n   ${finding.detail.slice(0, 420)}`);
  if (same.length > 1) console.log(`   also at: ${same.slice(1, 6).map((other) => other.where).join('; ')}${same.length > 6 ? ' …' : ''}`);
}
process.exit(findings.some((finding) => finding.kind === 'crash' || finding.kind === 'error') ? 1 : 0);