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

Set `OEG_STAGING_DATABASE_URL` and `BETTER_AUTH_SECRET` in the untracked
`.env.local` file before starting the application. Non-production code refuses
to use `DATABASE_URL`; only the approved staging database is accepted. Do not
put production credentials in local files. The canonical sign-in origin is
`http://localhost:3000`; do not use `127.0.0.1` or a different port.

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

The application code, database schema, authentication, and tenant isolation are
implemented. Before production use, the operator must still complete the
environment- and data-dependent steps that cannot be done from source:

- point `DATABASE_URL` at the production database and confirm it is **not** the
  staging endpoint (the app fails closed if it is);
- run the runtime role without `BYPASSRLS`/superuser and complete the reviewed
  tenant isolation work in
  [`drizzle/0004_rls_tenant_isolation.draft.sql`](./drizzle/0004_rls_tenant_isolation.draft.sql);
- verify HTTPS, security headers, CSP, and shared authentication rate limiting
  at the deployed origin;
- establish backup/restore and migration procedures.

See [`docs/production/`](./docs/production) for the deployment, migration,
rollback, and release-checklist runbooks. No migration or environment setup is
performed by the application build.
