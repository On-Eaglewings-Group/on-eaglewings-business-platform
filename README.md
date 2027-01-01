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

Set `OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL` and `BETTER_AUTH_SECRET` in the
untracked `.env.local` file before starting the application. Local application
runtime and Vercel Preview both require the least-privilege app-role URL. The
broader operator URL is never selected by application runtime.
`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` must also be supplied privately
for Google sign-in; neither value is stored in the repository.
Non-production code refuses to use `DATABASE_URL`; the pinned clean-development
runtime URL is preferred and the inherited rehearsal runtime URL remains only
an explicit staging fallback. Do not put production credentials in local
files. The canonical sign-in origin is `http://localhost:3000`; do not use
`127.0.0.1` or a different port.

Authentication uses Better Auth Google sign-in. Google must assert a verified
email, and a server-side Better Auth hook admits only the fixed OEG owner, an
existing OEG member, or an exact email with a pending, unexpired OEG Office
invitation. Public registration is unavailable to unapproved identities.
Invitation acceptance rechecks the invitation and authenticated email before
Better Auth creates the stored-role membership. Every organization-scoped API
independently verifies membership and role before reading or writing data.

The fixed OEG owner is provisioned only through the local clean-development
Better Auth bootstrap command `npm run auth:bootstrap-clean-owner` for a
verified empty auth state. It requires explicit confirmation flags and the
pinned clean-development runtime database.
The owner then signs in with the same verified Google email to link the
preserved user identity. It does not use the old rehearsal connection. See
[`docs/staging/invitation-only-authentication.md`](./docs/staging/invitation-only-authentication.md).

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
