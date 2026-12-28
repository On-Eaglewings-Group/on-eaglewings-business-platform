# OEG Office

OEG Office is a private, multi-tenant organization workspace. All business
modules are backed by the database and scoped to the signed-in user's active
organization: Dashboard, CRM & Clients, Sales Pipeline, Follow-ups, Projects,
Divisions, Reports, Administration, and Settings.

Every protected API derives the organization id on the server from the
authenticated session (never from client input), enforces role-based access
control, and returns only rows belonging to the active organization.

## Local development

Use Node.js 22.6 or newer and install the locked dependencies:

```powershell
npm ci
Copy-Item .env.example .env.local
npm run dev
```

Set `OEG_STAGING_APP_DATABASE_URL` and `BETTER_AUTH_SECRET` in the untracked
`.env.local` file before starting the application. Local application runtime
and Vercel Preview both require the least-privilege app-role URL. The broader
`OEG_STAGING_DATABASE_URL` is reserved for explicitly approved operator tools
and Drizzle commands; the app never falls back to it.
Non-production code refuses to use `DATABASE_URL`; only the approved staging
database is accepted. Do not put production credentials in local files. The
canonical sign-in origin is `http://localhost:3000`; do not use `127.0.0.1` or
a different port.

Public registration is disabled. Authentication requires an existing user and
an active organization membership. Every organization-scoped API independently
verifies both, plus the caller's role, before reading or writing data.

The first organization owner is created only by the staging-only bootstrap
command; see [`scripts/`](./scripts) and
[tenant data access and staging safeguards](./docs/security/tenant-data-access.md).

## Checks

```powershell
npm run test:bootstrap
npm run lint
npx --no-install tsc --noEmit
npm run build
```

The bootstrap test suite uses mocks and does not connect to a database. The
bootstrap command itself is a separate, staging-only operation and must not be
run without an approved change and independent verification of the Neon
endpoint-to-branch mapping. See
[tenant data access and staging safeguards](./docs/security/tenant-data-access.md).

## Production readiness

**Production release is blocked.** The production Neon branch has 12 existing
public tables and 54 rows in shared role/permission configuration; the user,
CRM, project, division, and audit tables are empty in the latest aggregate
inspection. It has no `auth` or `drizzle` schema, migration ledger, tenant
`organization_id` columns, or RLS policies. Production already has an
`oeg_office_app` login with CRUD on all 12 existing tables and broad default
grants for future tables; it is not the `oeg_app` role used on staging and
verification. The checked-in RLS migration must not be applied blindly.
Production needs an approved, data-preserving reconciliation and a reviewed
decision on the existing runtime role.

Staging and the separate baseline-verification branch have verified tenant
RLS and migration state. That isolated verification does not establish
production readiness. The production deployment was last documented as not
live. Public DNS returned NXDOMAIN for its custom domain on 2026-12-10; Vercel
association and current DNS target still require authenticated verification. See
[`docs/production/`](./docs/production) for the current branch evidence, exact
configuration checklist, migration constraints, rollback plan, and release
gates. The read-only table inventory, counts, schema comparison, role grants,
backup status, and proposed sequence are in
[`production-live-readonly-inventory.md`](./docs/production/production-live-readonly-inventory.md).
Application builds do not migrate databases or configure environments.
