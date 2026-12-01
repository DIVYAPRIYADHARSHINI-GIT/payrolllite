# PayrollLite build log

Times are IST (Asia/Calcutta).

## Permission state

The owner's rule: ask before installing packages, running commands, creating accounts or deploying.

| When | What | Result |
|---|---|---|
| 30 Nov 2026, first request | Asked to start stage 1 (install the listed npm packages, run node/npm/local servers/headless Chrome/git init inside `payrolllite/`) | **Not answered.** The question closed by itself with the first option pre-filled. That is not approval. |
| 30 Nov 2026, second request | Asked again, with "Not yet" as the first option | **Not answered.** Closed by itself again. Still no approval. |
| 30 Nov 2026, third request | Asked again, stating the changed ports | **Not answered.** Closed by itself. |
| 1 Dec 2026, about 11:17 | The owner wrote "please try to finish fast". Asked a fourth time, with an option to approve everything through deploy | **Not answered.** Closed by itself. Then asked in plain chat for a typed "yes". |
| 1 Dec 2026, about 12:03 | The owner sent "Write backend source: schema, payroll engine, API, seed data" | Writing source needs no permission, so the backend source was finished. Still no approval to install or run anything. |

Exact clock times are not recorded here: reading the clock needs a shell command, and none has been run.

Until the owner says yes:

- No shell command has been run. No package has been installed. No server has been started.
- Only source files are being written (file edits need no permission).
- Nothing written so far has been type-checked, run or tested.

Still to ask for, each separately: stage 1 (install + run locally), GitHub push, Neon + Render, Vercel.

## Decisions

- **Stack:** Node.js + TypeScript + Express REST API, PostgreSQL through `pg`, JWT through `jose`,
  scrypt password hashes (Node's own crypto). React + TypeScript + Vite + Tailwind + Recharts frontend.
- **No backend build step:** Node runs the TypeScript sources directly (`node src/server.ts`), as TeamTalk does.
  Needs Node 22.18 or newer; `.node-version` pins 24 for Render.
- **Layers:** `routes/` (path, roles, schemas) -> `controllers/` (HTTP) -> `services/` (rules, transactions)
  -> `db/repositories/` (SQL only). Every route is declared through one registry that also produces the OpenAPI document.
- **Money:** whole paise in `bigint` columns; no floating point money anywhere.
- **Payroll engine:** `services/payroll/calculator.ts` is a pure function with no database code.
- **Bank and ID numbers:** only the last four characters are accepted by the API, and CHECK constraints in the
  database refuse anything longer.
- **Ports:** API 4340, web 5340, test database 54340, dev database 54341.
  (54320 was in the first plan but is TeamTalk's dev database port.)

## Backend source: written, not yet run (1 Dec 2026)

Everything below exists as source files only. None of it has been type-checked, started or tested.

- **Schema:** `backend/migrations/001_init.sql` (15 tables, relations, CHECK rules, indexes) and
  `002_workflow_guards.sql` (triggers: locked runs cannot be edited, allowed stage moves only, audit log append-only).
- **Payroll engine:** `src/services/payroll/calculator.ts` (pure calculation: loss of pay, fixed and percentage
  components, rounding) and `builder.ts` (all payslips of a run). Unit tests in `tests/unit/`.
- **API:** routes in `src/routes/` -> `src/controllers/` -> `src/services/` -> `src/db/repositories/`.
  Every route is declared through `src/http/registry.ts` with its roles, limits and input schemas.
  OpenAPI document at `/api/openapi.json`, documentation page at `/docs`, health check at `/api/health` and `/health`.
- **Run workflow:** `src/services/run.service.ts`. Who may do what is one table, `RUN_RULES` in `run-shared.ts`:
  HR prepares, locks and releases; Finance approves or sends back; reopening an approved run needs a reason.
- **PDF:** payslips and report exports in `src/services/pdf/`.
- **Seed data:** `src/services/demo/` loads 25 fictional employees, three released months and one month locked
  for Finance, by calling the same services the API uses. The months follow the date the data is loaded.
- **API tests:** `tests/api.test.ts`, including one that makes a payroll calculation fail half-way and checks
  that nothing changed.

Not written yet: the frontend, `render.yaml` and the README.

## Pending once commands are allowed

- `npm install` in `payrolllite/`, `backend/` and `frontend/`.
- Add `swagger-ui-dist` (backend) and `pdfjs-dist` (root, tests only) with `npm install <name>` so npm picks the versions.
  (`swagger-ui-dist` is now listed in `backend/package.json` as `^5.17.14`; until it is installed, `/docs` serves a plain list of routes.)
- Copy `NotoSans-Regular.ttf`, `NotoSans-Bold.ttf` and `OFL.txt` into `backend/assets/fonts/`
  (source: `foodrush/vendor/fonts/`). Until then payslip PDFs fall back to Helvetica and print "Rs." instead of the rupee sign.
- Confirm the four ports are free.
- Type-check, unit tests, API tests, browser tests.
