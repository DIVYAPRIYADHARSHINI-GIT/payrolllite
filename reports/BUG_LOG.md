# PayrollLite bug log

Bugs found by testing the app, with what was wrong, the cause, the fix and the re-test.
Dates are IST (Asia/Calcutta). Mistakes in the tests themselves are listed separately at the end.

| ID | Where | Severity | Status | Screenshots |
|---|---|---|---|---|
| BUG-01 | Every page with a wide table, at phone width | Medium | Fixed | `screenshots/BUG-01-phone-page-scrolls-sideways.png`, `screenshots/BUG-01-fixed.png` |
| BUG-02 | Sign-in page | Medium | Fixed | None taken (text evidence below) |
| BUG-03 | Correction requests (HR), `PATCH /api/requests/:id` | Medium | Fixed | None taken (text evidence below) |
| BUG-04 | Forms: correction request, department, salary component | Low | Fixed | None taken (text evidence below) |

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

## Mistakes in the tests (not bugs in the app)

| Test | What was wrong with the test | Correction |
|---|---|---|
| Backend: permission check on every route | Sent the HTTP method in lower case (`patch`), which is refused before it reaches the API | Methods are sent in capitals |
| Browser: "each demo login lands on its own home page" | The sign-in helper reloaded `/login`, which kept the "come back to this page" note of an earlier visit, so HR Admin was correctly sent back to `/my` | The helper starts from an empty page |
| Browser: "HR answers the request" (first rehearsal) | Failed only because the request of the check before it had not been created | Passed once BUG-04 was fixed |
| Browser: scratch rehearsal | Vite refuses a second preview server for the same project while one is running | The rehearsal serves its build with a small built-in static server |
| Browser: dashboard | Expected the release entry among the latest 8 audit entries after more than 8 newer ones had been written | Compares the page with the 8 entries the API returns |
