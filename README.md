# PayrollLite

Office payroll and payslip management: employee master, salary structures with revision history,
monthly payroll runs with loss of pay, a Draft -> Preview -> Locked -> Approved -> Released workflow,
payslip PDFs, reports, an employee portal and a full audit log.

This README is being completed as the build progresses. See `reports/BUILD_LOG.md` for the current state.

## Run it locally

Needs Node.js 22.18 or newer. Nothing else is installed on the computer: the local database is an npm package.

```
npm run setup     # installs the packages of the root, backend and frontend folders
npm run dev       # starts a local PostgreSQL, the API (http://localhost:4340) and the web app
npm test          # unit tests and API tests
```

API documentation: http://localhost:4340/docs