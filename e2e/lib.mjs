// Shared helpers for the PayrollLite browser tests.
// They drive the installed Google Chrome through puppeteer-core; nothing is downloaded.
//
//   WEB_URL   the web app under test   (default http://localhost:5340)
//   API_URL   the API it talks to      (default http://localhost:4340)
//   OUT_DIR   where screenshots, downloads and results go (default .tmp/e2e, git-ignored)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..');
export const WEB = (process.env.WEB_URL ?? 'http://localhost:5340').replace(/\/+$/, '');
export const API = (process.env.API_URL ?? 'http://localhost:4340').replace(/\/+$/, '');
export const OUT = path.resolve(ROOT, process.env.OUT_DIR ?? '.tmp/e2e');
export const SHOTS = path.join(OUT, 'shots');
export const DOWNLOADS = path.join(OUT, 'downloads');
const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const AXE = fs.readFileSync(path.join(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8');

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const MODES = {
  'desktop-light': { width: 1440, height: 900, dark: false, mobile: false },
  'desktop-dark': { width: 1440, height: 900, dark: true, mobile: false },
  'tablet-light': { width: 820, height: 1180, dark: false, mobile: true },
  'mobile-light': { width: 390, height: 844, dark: false, mobile: true },
  'mobile-dark': { width: 390, height: 844, dark: true, mobile: true },
};

// The demo logins. They have no password: the sign-in page signs a visitor in with one click,
// and the API does the same with POST /api/auth/demo-login (see token() below).
export const DEMO = {
  hr_admin: { label: 'HR Admin', email: 'ananya.iyer@northfield.example' },
  finance: { label: 'Finance', email: 'rohit.mehta@northfield.example' },
  employee: { label: 'Employee', email: 'kavya.reddy@northfield.example' },
};

export async function launch() {
  for (const dir of [SHOTS, DOWNLOADS]) fs.mkdirSync(dir, { recursive: true });
  const profile = path.join(OUT, `chrome-${process.pid}`);
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    userDataDir: profile,
    protocolTimeout: 180_000,
    args: ['--no-first-run', '--no-default-browser-check', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--window-size=1440,900'],
  });
  const close = browser.close.bind(browser);
  browser.close = async () => {
    await close();
    fs.rmSync(profile, { recursive: true, force: true });
  };
  return browser;
}

/**
 * A new tab that records everything that should never happen: console errors, uncaught errors,
 * failed requests and server errors. `page.problems` must be empty at the end of a test.
 * Each tab is its own private browser context, so two tabs can be signed in as two people.
 */
export async function newPage(browser, { width = 1440, height = 900, dark = false, mobile = false } = {}) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }]);
  page.problems = [];
  page.clientErrors = [];
  page.requests = 0;
  // What the page is fetching right now (see quiet()).
  page.inFlight = new Set();
  page.on('request', (request) => page.inFlight.add(request));
  for (const name of ['requestfinished', 'requestfailed']) page.on(name, (request) => page.inFlight.delete(request));
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    // The browser prints one line for every 4xx answer. Those are expected in tests that
    // provoke an error, and are recorded separately in page.clientErrors.
    if (/^Failed to load resource: the server responded with a status of 4\d\d/.test(text)) return;
    page.problems.push(`console: ${text}`);
  });
  page.on('pageerror', (error) => page.problems.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => {
    const reason = request.failure()?.errorText ?? '';
    if (!reason.includes('ERR_ABORTED')) page.problems.push(`requestfailed: ${request.method()} ${request.url()} ${reason}`);
  });
  page.on('response', (response) => {
    const url = response.url();
    if (url.startsWith(API)) page.requests += 1;
    if (response.status() >= 500) page.problems.push(`HTTP ${response.status()}: ${response.request().method()} ${url}`);
    else if (response.status() >= 400) page.clientErrors.push(`${response.status()} ${response.request().method()} ${url.replace(API, '')}`);
  });
  page.on('dialog', (dialog) => void dialog.accept().catch(() => undefined));
  const cdp = await page.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DOWNLOADS, browserContextId: context.id }).catch(() => undefined);
  // A new page load ends whatever the page before it was still fetching. The browser drops those
  // requests without reporting them as finished or failed, so they are forgotten here. (Counted
  // as still in flight, they made every later page load of a tab wait for a time-out.)
  await cdp.send('Page.enable');
  cdp.on('Page.frameNavigated', (event) => {
    if (!event.frame.parentId) page.inFlight.clear();
  });
  page.closeAll = () => context.close();
  return page;
}

/**
 * Waits until the page has had nothing in flight for `idle` ms. A request that does not end is
 * reported with a note, instead of being waited for in silence.
 */
export async function quiet(page, idle = 300, timeout = 15_000) {
  const started = Date.now();
  let since = started;
  while (Date.now() - started < timeout) {
    if (page.inFlight.size > 0) since = Date.now();
    else if (Date.now() - since >= idle) return true;
    await sleep(50);
  }
  const waiting = [...page.inFlight].slice(0, 3).map((request) => `${request.method()} ${request.url().replace(WEB, '').replace(API, '')}`);
  console.log(`  note: ${timeout / 1000} s after the page was ready it was still waiting for ${waiting.join(', ')}`);
  return false;
}

/** Waits until the screen has finished loading its data. */
export async function settle(page, timeout = 100_000) {
  await page.waitForFunction(
    () => document.querySelector('main h1') !== null && document.querySelector('[role="status"][aria-label="Loading"]') === null && document.querySelector('[aria-busy="true"]') === null,
    { timeout },
  );
  await quiet(page);
}

export async function open(page, route) {
  await page.goto(WEB + route, { waitUntil: 'domcontentloaded' });
  await settle(page);
}

/** Signs in through the sign-in page: with the demo button of a role (a name), or with an email and password. */
export async function signIn(page, who) {
  // Start from an empty page. Loading /login again while already on /login is a reload, and a
  // reload keeps the "come back to this page after signing in" note of the earlier visit.
  await page.goto('about:blank');
  await page.goto(`${WEB}/login`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('main h1', { timeout: 120_000 });
  if (typeof who === 'string') {
    await clickText(page, `Sign in as ${DEMO[who].label}`, 'button');
  } else {
    await fill(page, 'Email', who.email);
    await fill(page, 'Password', who.password);
    await page.click('form button[type=submit]');
  }
  await page.waitForFunction(() => location.pathname !== '/login', { timeout: 120_000 });
  await settle(page);
}

export async function signOut(page) {
  await page.evaluate(() => localStorage.removeItem('payrolllite.session'));
}

/**
 * Clicks the first visible, enabled element whose text or accessible name contains `text`, with a
 * real mouse click. While a dialog is open only the dialog can be clicked, as for a person.
 * Fails when the element is covered by something else (a real person could not click it either).
 */
export async function clickText(page, text, selector = 'button, a, summary, [role=button]', scope, attempt = 0) {
  const target = await page.evaluate(
    (text, selector, scope) => {
      const root = scope ? [...document.querySelectorAll(scope)].pop() : (document.querySelector('dialog[open]') ?? document.body);
      if (!root) return { error: 'no scope' };
      const visible = (element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
      const name = (element) => (element.getAttribute('aria-label') ?? element.textContent ?? '').replace(/\s+/g, ' ').trim();
      const all = [...root.querySelectorAll(selector)].filter((element) => visible(element) && name(element).includes(text));
      const exact = all.filter((element) => name(element) === text);
      const element = [...exact, ...all].find((item) => !item.disabled && item.getAttribute('aria-disabled') !== 'true');
      if (!element) return { error: all.length > 0 ? 'disabled' : 'missing' };
      element.scrollIntoView({ block: 'center', inline: 'center' });
      const box = element.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      const hit = document.elementFromPoint(x, y);
      if (!hit || !(hit === element || element.contains(hit))) return { error: `covered by <${hit?.tagName.toLowerCase() ?? 'nothing'} class="${hit?.className ?? ''}">` };
      return { x, y };
    },
    text,
    selector,
    scope ?? null,
  );
  if (target.error) {
    // Covered for a moment (a message that is about to go away) or still disabled while something loads: look again.
    if (attempt < 20 && /^(covered|disabled|missing)/.test(target.error)) {
      await sleep(400);
      return clickText(page, text, selector, scope, attempt + 1);
    }
    throw new Error(`Cannot click "${text}" (${target.error})`);
  }
  await page.mouse.click(target.x, target.y);
  await sleep(120);
}

/**
 * Types into the field with this label (inside the open dialog when there is one).
 * Works for inputs, textareas and selects; a select takes the visible text of an option.
 */
export async function fill(page, label, value, scope) {
  const result = await page.evaluate(
    (label, value, scope) => {
      const root = scope ? document.querySelector(scope) : (document.querySelector('dialog[open]') ?? document.body);
      if (!root) return 'no scope';
      const clean = (text) => (text ?? '').replace(/\s+/g, ' ').replace(/\(optional\)/g, '').trim();
      const labels = [...root.querySelectorAll('label')];
      const match = labels.find((item) => clean(item.textContent) === label) ?? labels.find((item) => clean(item.textContent).startsWith(label));
      let field = match ? (match.htmlFor ? document.getElementById(match.htmlFor) : match.querySelector('input, select, textarea')) : null;
      field ??= root.querySelector(`[aria-label="${CSS.escape(label)}"]`);
      if (!field) return 'missing';
      if (field.disabled) return 'disabled';
      field.scrollIntoView({ block: 'center' });
      field.focus();
      if (field.tagName === 'SELECT') {
        const option = [...field.options].find((item) => item.textContent.trim() === value) ?? [...field.options].find((item) => item.textContent.trim().startsWith(value)) ?? [...field.options].find((item) => item.value === value);
        if (!option) return `no option "${value}" in: ${[...field.options].map((item) => item.textContent.trim()).join(' | ')}`;
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(field, option.value);
        field.dispatchEvent(new Event('change', { bubbles: true }));
        return 'ok';
      }
      const proto = field.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
      return 'ok';
    },
    label,
    String(value),
    scope ?? null,
  );
  if (result !== 'ok') throw new Error(`Cannot fill "${label}" (${result})`);
}

export const bodyText = (page) => page.evaluate(() => document.body.innerText);

export async function waitText(page, text, timeout = 30_000) {
  try {
    await page.waitForFunction((text) => document.body.innerText.toLowerCase().includes(text.toLowerCase()), { timeout }, text);
  } catch {
    throw new Error(`The page never showed "${text}"`);
  }
}

export async function waitGone(page, selector, timeout = 30_000) {
  await page.waitForFunction((selector) => document.querySelector(selector) === null, { timeout }, selector);
}

/** How many pixels the page scrolls sideways. Anything above 0 is a layout bug. */
export const overflowX = (page) => page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth));

/** Accessibility check (axe-core, WCAG 2.1 A and AA). Returns the serious and critical findings. */
export async function axe(page) {
  // Evaluated through the DevTools protocol, so the page's Content-Security-Policy stays in force.
  await page.evaluate(`${AXE}; undefined`);
  const results = await page.evaluate(async () => {
    // An open modal dialog makes the rest of the page inert, so only the dialog is checked.
    const dialog = document.querySelector('dialog[open]');
    const run = await window.axe.run(dialog ?? document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] }, resultTypes: ['violations'] });
    return run.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      help: violation.help,
      nodes: violation.nodes.slice(0, 4).map((node) => ({ target: node.target.join(' '), html: node.html.slice(0, 160), summary: (node.failureSummary ?? '').replace(/\s+/g, ' ').slice(0, 260) })),
      count: violation.nodes.length,
    }));
  });
  return results.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical');
}

export async function shot(page, name, { fullPage = true } = {}) {
  await sleep(200);
  const file = path.join(SHOTS, name.endsWith('.png') ? name : `${name}.png`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  await page.screenshot({ path: file, fullPage, captureBeyondViewport: fullPage });
  return file;
}

/** Runs `action`, which must start a download, and returns the saved file. */
export async function download(page, action, timeout = 60_000) {
  const before = new Set(fs.readdirSync(DOWNLOADS));
  await action();
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const fresh = fs.readdirSync(DOWNLOADS).filter((name) => !before.has(name) && !name.endsWith('.crdownload'));
    if (fresh.length > 0) {
      await sleep(200);
      const file = path.join(DOWNLOADS, fresh[0]);
      return { name: fresh[0], file, bytes: fs.readFileSync(file) };
    }
    await sleep(150);
  }
  throw new Error('No file was downloaded');
}

/** The text of a PDF file, page by page joined, read with pdf.js. */
export async function pdfText(bytes) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const document = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, verbosity: 0 }).promise;
  const pages = [];
  for (let number = 1; number <= document.numPages; number += 1) {
    const content = await (await document.getPage(number)).getTextContent();
    pages.push(content.items.map((item) => item.str).join(' '));
  }
  return { pages: document.numPages, text: pages.join(' ').replace(/\s+/g, ' ') };
}

/** The text of the first visible table row that contains `needle`. */
export const rowText = (page, needle, scope = 'main') =>
  page.evaluate(
    (needle, scope) => {
      const row = [...document.querySelectorAll(`${scope} tr`)].find((item) => item.getClientRects().length > 0 && item.innerText.includes(needle));
      return row ? row.innerText.replace(/\s+/g, ' ').trim() : null;
    },
    needle,
    scope,
  );

/** True when the page shows a visible element matching `selector` whose name contains `text`. */
export const hasControl = (page, text, selector = 'button, a') =>
  page.evaluate(
    (text, selector) => [...document.querySelectorAll(selector)].some((item) => item.getClientRects().length > 0 && (item.getAttribute('aria-label') ?? item.textContent ?? '').replace(/\s+/g, ' ').trim().includes(text)),
    text,
    selector,
  );

export function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/** Calls the API directly (for set-up, and for checks that the server itself refuses something). */
export async function call(method, route, token, body) {
  const response = await fetch(`${API}/api${route}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const type = response.headers.get('content-type') ?? '';
  return { status: response.status, headers: response.headers, body: type.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer()) };
}

/** A token for the demo account of a role, from the demo sign-in (which needs no password). */
export async function token(role) {
  const reply = await call('POST', '/auth/demo-login', null, { role });
  if (reply.status !== 200) throw new Error(`The demo sign-in for ${role} answered ${reply.status}`);
  return reply.body.token;
}

/** Collects named checks; a failing check takes a screenshot of every open tab. */
export function makeChecker(pages = () => []) {
  const results = [];
  let failures = 0;
  return {
    results,
    async check(name, run) {
      const started = Date.now();
      try {
        const note = await run();
        results.push({ name, ok: true, ms: Date.now() - started, note: typeof note === 'string' ? note : undefined });
        console.log(`  PASS ${name}${typeof note === 'string' ? `  (${note})` : ''}`);
      } catch (error) {
        failures += 1;
        const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60);
        const files = [];
        for (const [index, page] of pages().entries()) {
          if (!page || page.isClosed()) continue;
          const file = `FAIL-${String(failures).padStart(2, '0')}-${slug}-${index}.png`;
          await page
            .screenshot({ path: path.join(SHOTS, file) })
            .then(() => files.push(file))
            .catch(() => undefined);
        }
        results.push({ name, ok: false, ms: Date.now() - started, error: error.message, screenshots: files });
        console.log(`  FAIL ${name}: ${String(error.message).split('\n')[0]}`);
      }
    },
    summary() {
      const passed = results.filter((result) => result.ok).length;
      return { total: results.length, passed, failed: results.length - passed };
    },
  };
}