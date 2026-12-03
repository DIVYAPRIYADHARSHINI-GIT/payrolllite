// What a visitor sees when the API needs a long time to wake up. (A free server sleeps when
// nobody has used it for a while; waking it was measured at about 2 minutes 40 seconds.)
//
//   node e2e/wake.mjs [seconds] [screenshot.png]
//
// For the given time (default 100 seconds) every answer of the API to the page is replaced by the
// one the server itself gives while it starts. The page has to say that the server is waking up,
// keep waiting, and show the sign-in page by itself once the server answers. It must never say
// "PayrollLite could not start". The optional screenshot is taken 5 seconds before the server
// "wakes". Nothing is changed on the server. The exit code is 0 only when the check passed.
import fs from 'node:fs';
import path from 'node:path';
import { API, bodyText, launch, MODES, newPage, sleep, WEB } from './lib.mjs';

const seconds = Number(process.argv[2] ?? 100);
const shotFile = process.argv[3] ? path.resolve(process.argv[3]) : null;
if (!(seconds >= 10 && seconds <= 220)) {
  console.error('The time the server stays asleep must be between 10 and 220 seconds, for example: node e2e/wake.mjs 100');
  process.exit(2);
}

console.log(`PayrollLite wake-up check\n  web app: ${WEB}\n  API:     ${API}\n  the server stays asleep for ${seconds} s`);
const browser = await launch();
let passed = false;
try {
  const page = await newPage(browser, MODES['desktop-light']);
  await page.setRequestInterception(true);
  const started = Date.now();
  const elapsed = () => Math.round((Date.now() - started) / 1000);
  let refused = 0;
  page.on('request', (request) => {
    if (request.isInterceptResolutionHandled()) return;
    if (request.url().startsWith(`${API}/api/`) && request.method() !== 'OPTIONS' && Date.now() - started < seconds * 1000) {
      refused += 1;
      return void request.respond({ status: 503, contentType: 'application/json', headers: { 'access-control-allow-origin': WEB }, body: JSON.stringify({ error: { code: 'starting', message: 'The server is starting.' } }) });
    }
    void request.continue();
  });
  await page.goto(`${WEB}/login`, { waitUntil: 'domcontentloaded' });

  let noticeAt = null;
  let gaveUpAt = null;
  let readyAt = null;
  let shotTaken = false;
  while (elapsed() < seconds + 150) {
    const text = await bodyText(page).catch(() => '');
    if (noticeAt === null && text.includes('Waking up the server')) noticeAt = elapsed();
    if (text.includes('PayrollLite could not start')) {
      gaveUpAt = elapsed();
      break;
    }
    if (await page.$('main h1')) {
      readyAt = elapsed();
      break;
    }
    if (shotFile && !shotTaken && elapsed() >= seconds - 5) {
      shotTaken = true;
      fs.mkdirSync(path.dirname(shotFile), { recursive: true });
      await page.screenshot({ path: shotFile });
      console.log(`  screenshot after ${elapsed()} s: ${shotFile}`);
    }
    await sleep(500);
  }
  if (shotFile && !shotTaken) await page.screenshot({ path: shotFile });

  const heading = readyAt === null ? '' : await page.evaluate(() => document.querySelector('main h1')?.textContent ?? '');
  console.log(`  ${refused} requests were answered "the server is starting"`);
  console.log(noticeAt === null ? '  the page never said "Waking up the server"' : `  the page said "Waking up the server" after ${noticeAt} s`);
  if (gaveUpAt !== null) console.log(`  after ${gaveUpAt} s the page gave up and said "PayrollLite could not start"`);
  else if (readyAt !== null) console.log(`  after ${readyAt} s the page showed "${heading}" by itself`);
  else console.log(`  after ${elapsed()} s the page was still waiting`);
  // The "starting" answers this script gives are reported by the browser as errors; anything else is a real problem.
  const problems = page.problems.filter((line) => !/\b503\b/.test(line));
  passed = noticeAt !== null && gaveUpAt === null && readyAt !== null && readyAt >= seconds && heading === 'Sign in' && problems.length === 0;
  if (problems.length > 0) console.log(`  problems: ${problems.slice(0, 4).join(' | ')}`);
  console.log(passed ? '\nPASS the page kept waiting and carried on by itself.' : '\nFAIL');
} finally {
  // Closing must never keep the result waiting.
  await Promise.race([browser.close().catch(() => undefined), sleep(15_000)]);
}
process.exit(passed ? 0 : 1);
