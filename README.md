# PayrollLite

Office payroll and payslip management for a small company: employee records, salary structures,
a monthly payroll run with an approval workflow, payslip PDFs, reports, an employee portal and a
full audit log.

All data in the demo is fictional. PayrollLite never stores a full bank account or identity
number: only the last 4 characters can be entered, sent or saved.

## Live demo

| What | Address |
|---|---|
| Web app | https://payrolllite.vercel.app |
| API documentation (Swagger UI) | https://payrolllite-api.onrender.com/docs |
| Health check | https://payrolllite-api.onrender.com/api/health |

Sign in with one of the three "Sign in as …" buttons on the sign-in page. The API is on a free
plan and sleeps when nobody uses it, so the first visit shows "Waking up the server…" for a while
and then carries on by itself.

## What it does

| Area | What is included |
|---|---|
| Roles | HR Admin, Finance (approver) and Employee. Every route checks the role. |
| Employee master | Personal, job and bank details (last 4 digits only), department, designation, joining date, status. |
| Salary structure | Components (Basic, HRA, allowances, PF, professional tax, TDS and others) as a fixed amount or a percentage, with a revision history. |
| Monthly payroll run | Attendance and leave by hand or from a CSV file, loss of pay for unpaid and absent days, gross, deductions and net pay for everyone. |
| Adjustments | One-time bonus, arrears, reimbursement, and loan or advance recovery. |
| Workflow | Draft, Preview, Locked, Approved by Finance, Released. A locked run cannot be edited. A change after approval needs a written reason. |
| Payslips | A page and a PDF with the company header, earnings and deductions, net pay and the amount in words. Employees see only their own. |
| Reports | Salary register, department-wise cost, PF and professional tax summary, year-to-date earnings. Filters, CSV and PDF export. |
| Employee portal | Payslip list, salary breakdown chart, tax and deduction summary, correction requests. |
| Audit log | Every create, update, approval and release, with the person and the time. Entries cannot be changed or deleted. |
| Dashboard | Payroll cost, headcount, cost trend, department split, pending approvals. |

## Demo logins

The demo company is loaded when the API first starts on an empty database.

| Role | Person | Email |
|---|---|---|
| HR Admin | Ananya Iyer | `ananya.iyer@northfield.example` |
| Finance | Rohit Mehta | `rohit.mehta@northfield.example` |
| Employee | Kavya Reddy | `kavya.reddy@northfield.example` |

While demo mode is on, the sign-in page lists these logins with a "Sign in as …" button for each.
**The demo logins have no password.** Each account is created with a random password that is
never shown or stored anywhere, so the button (`POST /api/auth/demo-login`) is the only way in,
and it answers only while demo mode is on. No password is written in this repository, in the
tests or in the local tooling: the tests and the local database make their own for each run.

- The demo logins belong to fictional people and cannot be changed while demo mode is on.
- "Reset demo data" (Settings, as HR Admin) puts everything back. People who are signed in at a
  demo login stay signed in. Logins that were added by hand are removed with the data.
- With demo mode off, the demo accounts cannot be used at all: the demo sign-in is refused, and a
  session that was opened earlier ends on its next request.

## How it is built

```
payrolllite/
  backend/     REST API: Node.js + TypeScript + Express, PostgreSQL
    migrations/        SQL migrations (schema, indexes, database-level guards)
    src/routes/        paths, roles, rate limits and input schemas
    src/controllers/   HTTP only
    src/services/      rules and transactions (payroll/calculator.ts is the pure calculation)
    src/db/            connection pool, migrations runner, repositories (SQL only)
    tests/             unit tests and API tests on a real PostgreSQL
  frontend/    web app: React + TypeScript + Vite + Tailwind + Recharts (a static site)
  shared/      the API contract as TypeScript types, used by both sides
  e2e/         browser tests (installed Chrome through puppeteer-core)
  tools/       local development: database, API and web app with one command
  reports/     build log, bug log and screenshots
```

- **Money** is whole paise in `bigint` columns. There is no floating-point money anywhere.
- **A payroll run is calculated in one database transaction.** A failure part-way leaves the run
  and its payslips exactly as they were; a test makes a calculation fail in the middle to prove it.
- **Sign-in** uses JWT. Passwords are stored as salted scrypt hashes. The role is read from the
  database on every request.
- **Routes:** 67 operations on 53 paths. Five are public (health check, public settings, the
  OpenAPI document, sign-in and demo sign-in). The other 62 check the role, and a test calls each
  of them without a session and with every role that is not allowed.
- **Input** is validated on every route, and unknown fields are refused.
- **Rate limits:** 600 requests a minute per network address; 10 failed sign-ins per account (60
  per address) in 15 minutes; 60 demo sign-ins a minute per address; and separate limits per
  person for changes, downloads, calculations and imports.
- **API documentation** (Swagger UI) is at `/docs`, generated from the route declarations.
  The health check is at `/api/health` and really queries the database.

## Run it locally

Needs Node.js 22.18 or newer. Nothing else is installed on the computer: the local database is an
npm package.

```
npm run setup     # installs the packages of the root, backend and frontend folders
npm run dev       # starts a local PostgreSQL, the API (http://localhost:4340) and the web app (http://localhost:5340)
npm test          # backend: unit tests and API tests
```

API documentation: http://localhost:4340/docs

The local database lives in `.devdb/`, with its own generated password and token secret beside it.
Neither folder nor secrets are committed. If `npm run dev` says that the database was created by
an earlier version, run `node tools/dev.mjs --reset` once: it deletes `.devdb/` (local demo data
only) and creates a new one.

## Tests

| What | Command | Covers | Result on 3 Dec 2026 |
|---|---|---|---|
| Backend | `npm test` | Payroll calculation (loss of pay, percentage components, rounding), every route's permissions, rate limits, the run workflow, demo sign-in and reset, migrations and database guards | 134 of 134 passed |
| Browser flows | `node e2e/run.mjs` | Sign in and out, a payroll run from Draft to Released, payslips, reports, the portal, settings, audit log, dashboard | 65 of 65 passed on the live site |
| Browser flows, rehearsal | `node e2e/run.mjs --scratch` | The same checks on a throwaway database, API and web app | 65 of 65 passed |
| Every screen | `node e2e/explore.mjs` | All screens for all roles, light and dark, desktop and phone: console errors, sideways scrolling, accessibility | 216 screens, 0 findings (local) |
| Waking server | `node e2e/wake.mjs` | The web app keeps waiting while the server starts, and carries on by itself | Passed on the live site |

- `node e2e/run.mjs` starts by resetting the demo data of the stack it tests, and creates test
  data of its own. Add `--reset-after` to put the demo data back at the end.
- To test a deployed site, set `WEB_URL` and `API_URL`:

  ```
  WEB_URL=https://payrolllite.vercel.app API_URL=https://payrolllite-api.onrender.com node e2e/run.mjs --reset-after
  ```

- `node e2e/wake.mjs [seconds]` answers the page's own API requests with "the server is starting"
  for that long (100 seconds unless told otherwise). It changes nothing on the server.
- The browser tests drive the Google Chrome that is installed on the computer.

The bugs these tests found, with causes, fixes and re-tests, are in
[`reports/BUG_LOG.md`](reports/BUG_LOG.md). What was done and when is in
[`reports/BUILD_LOG.md`](reports/BUILD_LOG.md).

## Deploy (free plans)

The API runs on Render, the database on Neon, and the web app on Vercel.

### 1. Database: Neon

Create a new, empty project and copy its pooled connection string. PayrollLite refuses a database
that already holds another application's tables.

### 2. API: Render

`render.yaml` describes one free web service. In the Render dashboard choose New, Blueprint, pick
this repository, and enter the Neon connection string when asked for `DATABASE_URL`.

| Variable | Value | Set by |
|---|---|---|
| `DATABASE_URL` | The Neon connection string | Typed into Render, never committed |
| `JWT_SECRET` | A random secret | Generated by Render |
| `CORS_ORIGINS` | The exact address of the web app, no trailing slash | `render.yaml` |
| `NODE_ENV` | `production` | `render.yaml` |
| `NODE_VERSION` | `24` | `render.yaml` |
| `TRUST_PROXY_HOPS` | `3` | `render.yaml` |
| `DEMO_MODE` | `true` | `render.yaml` |
| `TIME_ZONE` | `Asia/Kolkata` | `render.yaml` |

`PORT` is provided by Render. The first start creates the tables and loads the demo company.
Render deploys again by itself after every push that changes `backend/`.

Without demo mode, set `DEMO_MODE=false` and give the first HR Admin login with `ADMIN_EMAIL` and
`ADMIN_PASSWORD` (see `backend/.env.example`). That login is created at start-up when nobody can
sign in as HR Admin yet, and the start-up log says what was done.

**Checking `TRUST_PROXY_HOPS`.** Open `/docs` on the running API. Run `POST /api/auth/demo-login`
with the body `{ "role": "hr_admin" }`, copy the `token` from the answer into **Authorize**, and
run `GET /api/system/connection`. `forwardedEntries` must be the same number as
`trustedProxyHops`, and `clientAddress` must be your own public address. On Render both numbers
are 3.

### 3. Web app: Vercel

`vercel.json` builds `frontend/` as a static site. The build needs `VITE_API_URL`, the address of
the API, and stops with a clear message when it is missing. From the repository root:

```
vercel deploy --prod --build-env VITE_API_URL=https://payrolllite-api.onrender.com
```

The live project is not connected to GitHub and does not store `VITE_API_URL`, so a push does not
redeploy the web app: run the command again after a change in `frontend/` or `shared/`. If the web
app gets another address, set `CORS_ORIGINS` on Render to that exact address.

### Limits of the free plans

- **Render** puts the API to sleep after 15 minutes without a request, and the next visit waits
  while it starts. Measured on the live site on 3 Dec 2026: 18 seconds on one visit, and more than
  90 seconds on another. The web app shows "Waking up the server…" and keeps trying by itself for
  up to 4 minutes.
- **Neon** pauses the database when it is idle and resumes it on the next query.
- Only the `backend/` folder is deployed to Render, so a change elsewhere does not redeploy the API.
- The rate-limit counters are kept in memory and start again when the API restarts.
