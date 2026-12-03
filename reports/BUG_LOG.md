# PayrollLite bug log

Bugs found by testing the app, with what was wrong, the cause, the fix and the re-test.
Dates are IST (Asia/Calcutta). Mistakes in the tests themselves are listed separately at the end.

| ID | Where | Severity | Status | Screenshots |
|---|---|---|---|---|
| BUG-01 | Every page with a wide table, at phone width | Medium | Fixed | `screenshots/BUG-01-phone-page-scrolls-sideways.png`, `screenshots/BUG-01-fixed.png` |
| BUG-02 | Sign-in page | Medium | Fixed | None taken (text evidence below) |
| BUG-03 | Correction requests (HR), `PATCH /api/requests/:id` | Medium | Fixed | None taken (text evidence below) |
| BUG-04 | Forms: correction request, department, salary component | Low | Fixed | None taken (text evidence below) |
| BUG-05 | Live site, first visit while the server is asleep | High | Fixed | `screenshots/BUG-05-could-not-start.png`, `screenshots/BUG-05-fixed.png` |
| BUG-06 | Live site, Settings, "Reset demo data" | High | Fixed | `screenshots/BUG-06-signed-out-after-reset.png` (before only) |
| BUG-07 | API, sessions of demo logins after demo mode is switched off | Medium | Fixed | None (API only, text evidence below) |
| BUG-08 | Start-up screen | Low | Fixed | `screenshots/BUG-08-waking-notice-twice.png`, `screenshots/BUG-05-fixed.png` |

## BUG-01: pages scroll sideways on a phone

- **Found:** 2 Dec 2026, by `e2e/explore.mjs` (every screen, role, theme and width). 21 of 216 screens.
- **Steps:** open a payroll run, the audit log, My payslips, or Settings (Departments, Salary components, Logins) at 390 px width.
- **Expected:** the page is as wide as the screen; a wide table scrolls inside its own frame.
- **Actual:** the whole page scrolled sideways. The payroll run page was 957 px wide on a 390 px screen.
- **Cause:** text that is hidden for screen readers only is absolutely positioned. The table frame was not a positioned element, so that text was placed relative to the page, escaped the frame's clipping and widened the page.
- **Fix:** the table frame, the tab bar and the dialog body are positioned (`relative`). `frontend/src/components/ui.tsx`.
- **Re-test:** all 216 screens again: no sideways scroll, and no screenshot is wider than its screen. Before: 957 x 2645 px. After: 390 x 2645 px.

## BUG-02: after signing in, a person could land on "You do not have access to this page"

- **Found:** 2 Dec 2026, while checking a failed check of `e2e/run.mjs`.
- **Steps:** signed out, open `/settings?tab=logins`. The sign-in page appears. Sign in as Employee.
- **Expected:** the employee's own home page (`/my`).
- **Actual:** `/settings?tab=logins`, with the heading "You do not have access to this page". The same happened when a staff member's session ended on a staff page and an employee signed in next.
- **Cause:** the sign-in page always went back to the page that had sent the person there.
- **Fix:** it goes back only when the role may open that page; otherwise to the person's home page. `frontend/src/routes.tsx` (`mayOpen`), `frontend/src/pages/Login.tsx`.
- **Re-test:** the same steps now end on `/my` with the heading "My pay". New check in `e2e/run.mjs`: "signing in from a link that the role may not open leads to the person's own home page".

## BUG-03: HR could not mark a request "In review" without writing a response

- **Found:** 2 Dec 2026, while checking a failed check of `e2e/run.mjs`.
- **Steps:** Correction requests, Respond on an open request, keep the status "In review", leave the response empty, Save.
- **Expected:** saved. The response field is marked optional for "In review".
- **Actual:** refused with "Response is required." (HTTP 400).
- **Cause:** the form sends an empty response, and the API demanded at least 3 characters whenever a response was sent.
- **Fix:** the response may be empty. Closing a request (Resolved or Rejected) still needs one, and a response is still refused when it contains a full account number. `backend/src/schemas.ts`, `backend/src/http/validate.ts`.
- **Re-test:** new API test "lets HR put a request in review without a response, but not close it without one", and the browser check "HR answers the request".

## BUG-04: an empty required field was answered with a length or format message

- **Found:** 2 Dec 2026, by `e2e/run.mjs` (correction request form).
- **Steps:** send the correction request form with an empty subject.
- **Expected:** "Subject is required."
- **Actual:** "Subject must be at least 3 characters." An empty department or component code answered "Code must be 2 to 8 capital letters or digits…".
- **Fix:** an empty value is reported as required first. `backend/src/schemas.ts`. (Names, emails and other text fields were corrected the same way earlier the same day in `backend/src/http/validate.ts`.)
- **Re-test:** new API tests "names an empty subject, and empty details, as required" and "names an empty department code as required".

## BUG-05: the web app gave up while the sleeping server was still starting

- **Found:** 3 Dec 2026, on the live site. A first visit while the free server was asleep did not get past the start-up screen. Reproduced with `e2e/wake.mjs`, which answers the page's API requests with "the server is starting" for 100 seconds.
- **Steps:** open https://payrolllite.vercel.app when the API has been asleep and needs more than 90 seconds to start.
- **Expected:** the page keeps saying "Waking up the server…" and shows the sign-in page by itself as soon as the server answers.
- **Actual:** after 93 seconds the page stopped trying and showed "PayrollLite could not start. The server is starting." with a "Try again" button.
- **Cause:** the web app repeated a request for 90 seconds at most.
- **Fix:** it keeps trying for 4 minutes, and the texts say that the first visit can take a few minutes. `frontend/src/lib/api.ts`, `frontend/src/App.tsx`, `frontend/src/components/AppShell.tsx` (commit `82c30a9`).
- **Re-test:**
  - `node e2e/wake.mjs 100` on the live site after the deploy: passed. "Waking up the server" appeared after 3 seconds, and "Sign in" appeared by itself after 103 seconds. The same check passed on a local stack.
  - A real wake-up on the live site at 14:22: the site was opened 17 minutes after the last request. "Waking up the server" appeared after 3 seconds and the sign-in page after 18 seconds, by itself. The server's uptime was then 3 seconds, so it had really been asleep.
  - How long a wake-up takes varies. Two real wake-ups were seen: this one of 18 seconds, and the one that found the bug, which took more than 90 seconds (the earlier web app gave up, and the page was still not ready after 100 seconds). No exact time was recorded for the second.

## BUG-06: "Reset demo data" signed everybody out

- **Found:** 3 Dec 2026, 13:05, by `e2e/run.mjs` on the live site: 47 of 64 checks failed. The 14 checks up to and including the reset passed; of the 50 after it, 47 failed. The 3 that passed do not use a session from before the reset: the phone layout and dark mode checks sign in afresh, and the last one only counts errors.
- **Steps:** on the live site sign in as HR Admin with the demo button. Settings, Demo data, Reset demo data.
- **Expected:** the demo company is put back and the person stays signed in.
- **Actual:** the next page was the sign-in page with "Your password was changed. Please sign in again." Everybody else at a demo login was signed out as well.
- **Cause:** every account has a session counter, and a session is valid only while the counter is unchanged. The migration that retired the published demo passwords (`003_retire_demo_passwords.sql`, added the same day) raised the counter of the existing demo accounts to 1. A reset created the demo accounts again with the counter at 0, so no open session matched any more.
- **Why the rehearsal passed:** on a new database the migration runs before the demo accounts exist, so the counter is 0 before and after a reset. The bug needed a database that had been upgraded, like the live one.
- **Fix:** a reset carries the session counter of each demo account over to the account it creates again. `backend/src/services/demo/seed.ts` (commit `8946da8`).
- **Re-test:**
  - New API test "demo reset": it raises the counters first, as on an upgraded database. Without the fix it fails with HTTP 401 and the message above; with the fix it passes.
  - New browser check: "after the reset, everybody at a demo login is still signed in".
  - Live site: 65 of 65 checks passed at 13:32, and again at 14:02.
- **Screenshot:** only the "before" picture was taken. The passing check is the evidence for "after".

## BUG-07: a session at a demo login still worked after demo mode was switched off

- **Found:** 3 Dec 2026, by reading the code after BUG-06. It could not be seen on the live site, where demo mode is on.
- **Steps:** with demo mode on, sign in with a demo button. Restart the API with `DEMO_MODE=false`. Use the session that was opened before.
- **Expected:** refused. With demo mode off nobody should be able to use a demo login.
- **Actual:** the session was accepted until its token expired, which can be 8 hours later. In the test the earlier HR Admin session still received the whole employee list (HTTP 200).
- **Cause:** only the sign-in routes looked at demo mode. The check that every other route makes did not.
- **Fix:** every request from a demo account is refused while demo mode is off, with HTTP 401 and "The demo logins are switched off. Please sign in with your own login." `backend/src/middleware/auth.ts` (commit `cff1a51`).
- **Re-test:** API test "demo mode switched off on a database that holds the demo company". Without the fix it fails (HTTP 200 instead of 401, checked on 3 Dec at 15:35); with the fix it passes.

## BUG-08: "Waking up the server…" was shown twice on the start-up screen

- **Found:** 3 Dec 2026, in a screenshot taken by `e2e/wake.mjs` on a local stack.
- **Steps:** open the site while the server is starting.
- **Expected:** one notice.
- **Actual:** the start-up screen said "Waking up the server…" in the middle of the page, and the same notice appeared as a banner at the top.
- **Cause:** the banner was drawn outside the part of the app that shows the start-up screen, so both appeared before the first answer.
- **Fix:** the banner is drawn only once the app has started. `frontend/src/App.tsx` (commit `82c30a9`).
- **Re-test:** the screenshots of the same check afterwards, on the local stack and on the live site, show the notice once.

## Smaller findings (fixed on or before 2 Dec 2026, no bug number)

| Found by | Finding | Fix |
|---|---|---|
| Every-screen check (accessibility rules) | The download button of the audit log had a label that did not contain its visible text | The label contains the visible text |
| Every-screen check | The "page not found" and "no access" screens had no main heading | Both have one |
| Timing the pages | After a hard page load a placeholder stayed for about 300 ms before the data appeared | The code of the first screen is loaded in advance. First data on `/payroll` 375 to 101 ms, `/employees` 373 to 60 ms, `/reports` 354 to 58 ms, `/my` 382 to 85 ms |
| Review | The browser repeated the CORS preflight on every request | The request no longer asks for it, and preflights are remembered for 2 hours |
| Review | Attendance that had been typed but not saved was lost when the list refreshed | Typed entries are kept |
| Review | One sign-in limit for everybody behind the same address | 10 failed sign-ins per account and 60 per address in 15 minutes; 600 API requests a minute per address |
| Review | Names and months wrapped onto two lines in phone tables | They stay on one line |
| Review | The same CSV file could not be chosen twice in a row | It can |

## Mistakes in the tests (not bugs in the app)

| Test | What was wrong with the test | Correction |
|---|---|---|
| Backend: permission check on every route | Sent the HTTP method in lower case (`patch`), which is refused before it reaches the API | Methods are sent in capitals |
| Browser: "each demo login lands on its own home page" | The sign-in helper reloaded `/login`, which kept the "come back to this page" note of an earlier visit, so HR Admin was correctly sent back to `/my` | The helper starts from an empty page |
| Browser: "HR answers the request" (first rehearsal) | Failed only because the request of the check before it had not been created | Passed once BUG-04 was fixed |
| Browser: scratch rehearsal | Vite refuses a second preview server for the same project while one is running | The rehearsal serves its build with a small built-in static server |
| Browser: dashboard | Expected the release entry among the latest 8 audit entries after more than 8 newer ones had been written | Compares the page with the 8 entries the API returns |
| Browser: every page load on the live site took 30 seconds (first live run, 2 Dec: 750 seconds) | The test library's "wait until the network is quiet" kept counting 4 requests that a page change had dropped, and ran into its 30-second limit each time | The helper counts the open requests itself and forgets them on a page change (`e2e/lib.mjs`). The live run now takes 147 seconds |
| Browser: `e2e/wake.mjs`, first version | Counted the "server is starting" answers that it had sent itself as problems of the page, and printed a false failure | Its own answers are not counted. Corrected before it was committed |
| Browser: rehearsal on a throwaway database | Could not find BUG-06, because a new database never has the state of an upgraded one | The API test for the reset first puts the accounts into the upgraded state |
| Backend: checking that a test fails without its fix (BUG-07) | Only the last test group was run. The groups of that file depend on the ones before, so it failed for another reason and proved nothing | The whole file was run: exactly one test failed, the one for BUG-07 |
