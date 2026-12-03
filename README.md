# PayrollLite

Office payroll and payslip management for a small company: employee records, salary structures,
a monthly payroll run with an approval workflow, payslip PDFs, reports, an employee portal and a
full audit log.

All data in the demo is fictional. PayrollLite never stores a full bank account or identity
number: only the last 4 characters can be entered, sent or saved.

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

The demo logins belong to fictional people and cannot be changed while demo mode is on.
"Reset demo data" (Settings, as HR Admin) puts everything back.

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
  reports/     build log and bug log
```

- **Money** is whole paise in `bigint` columns. There is no floating-point money anywhere.
- **A payroll run is calculated in one database transaction.** A failure part-way leaves the run
  and its payslips exactly as they were; a test makes a calculation fail in the middle to prove it.
- **Sign-in** uses JWT. Passwords are stored as salted scrypt hashes. The role is read from the
  database on every request.
- **Input** is validated on every route, and unknown fields are refused.
- **Rate limits:** 600 requests a minute per network address, and 10 failed sign-ins per account
  (60 per address) in 15 minutes.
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

## Tests

| What | Command | Covers |
|---|---|---|
| Backend | `npm test` | Payroll calculation (loss of pay, percentage components, rounding), every route's permissions, rate limits, the run workflow, the database guards |
| Browser flows | `node e2e/run.mjs` | Sign in and out, a payroll run from Draft to Released, payslips, reports, the portal, settings, audit log, dashboard |
| Browser flows, rehearsal | `node e2e/run.mjs --scratch` | The same checks on a throwaway database, API and web app |
| Every screen | `node e2e/explore.mjs` | All screens for all roles, light and dark, desktop and phone: console errors, sideways scrolling, accessibility |

`node e2e/run.mjs` starts by resetting the demo data of the stack it tests. To test a deployed
site, set `WEB_URL` and `API_URL`.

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

Without demo mode, set `DEMO_MODE=false` and give the first HR Admin login with `ADMIN_EMAIL` and
`ADMIN_PASSWORD` (see `backend/.env.example`).

### 3. Web app: Vercel

`vercel.json` builds `frontend/` as a static site. Set `VITE_API_URL` to the address of the API
before building; the build stops with a clear message when it is missing.

### Limits of the free plans

- **Render** puts the API to sleep after 15 minutes without a request. The next visit takes up to
  a minute; the web app shows "Waking up the server…" and carries on by itself.
- **Neon** pauses the database when idle and resumes it in under a second.
- Only the `backend/` folder is deployed to Render, so a change elsewhere does not redeploy the API.
