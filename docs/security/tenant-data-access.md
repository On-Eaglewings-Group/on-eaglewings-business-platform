# Tenant Data Access

## Current boundary

Persisted, tenant-scoped APIs exist for CRM accounts and their contacts, notes,
and relationships (`src/app/api/crm/accounts/`), opportunities
(`src/app/api/opportunities/`), follow-ups (`src/app/api/follow-ups/`), client
projects (`src/app/api/projects/`), divisions (`src/app/api/divisions/`),
dashboard statistics (`src/app/api/dashboard/`), reports
(`src/app/api/reports/`), settings (`src/app/api/settings/`), and administration
(`src/app/api/admin/`). Each derives tenant scope from the verified guard
context. Every protected handler now runs inside `withTenantDatabase`
(`src/db/database.ts`), which opens a transaction, applies
`set_config('app.current_organization_id', …, true)` and hands the
transaction-scoped handle to the handler; because the setting is
transaction-local, a pooled connection can never be reused with another
request's context. Row-level security policies are defined in
`drizzle/0004_rls_tenant_isolation.sql` and applied on staging, so database
constraints reinforce application authorization (which remains authoritative). The page
proxy only requires a signed-in session; it does not authorize access to
business records.

## Required server-side pattern

Every future business API handler must call `requireActiveOrganization(request.headers)` from `src/lib/auth/organization-access.ts` before accessing business data. The helper requires an authenticated Better Auth session, an active organization, and a matching membership row; it returns the verified `userId`, `organizationId`, and approved role. Use its `minimumRole` argument for operations that require `admin` or `owner`. Convert `OrganizationAccessError.status` to the corresponding HTTP response; do not continue if session lookup or membership verification throws.

Derive all authorization and tenant scope from that returned context. Never use an organization ID or role from request parameters, headers, body, or client state to authorize a request. Apply the verified `organizationId` to every read, update, and delete predicate, and assign it to every inserted business row. Scope child-record operations by tenant as well as record ID; preserve the composite foreign keys that prevent cross-organization parent/child links.

The active organization visible to the browser is presentation state only. It is not proof of membership or authorization; the server guard rechecks membership for each request. The CRM accounts API follows this pattern for each list, create, detail, update, and archive request. List/detail/update predicates include the verified organization ID; creation assigns it from the guard context and rejects client-supplied organization fields. Cross-organization IDs return the same not-found response as unknown IDs.

CRM account mutations additionally require an `Origin` header matching the
request origin; missing, malformed, or cross-origin origins are rejected. The
deployed reverse proxy must preserve the public request origin for this check.
Request bodies are read incrementally and capped at 20,000 bytes before JSON
parsing. Application pages are session-gated, including `/`; CRM API routes
still perform their own authorization and tenant checks. A small database pool
limit is configured per server process, not as a global limit across
serverless instances.

The application sends `nosniff`, frame-denial, referrer, and permissions
headers. Production responses also include HSTS without `includeSubDomains` and a
Content-Security-Policy (`default-src 'self'`; `script-src`/`style-src` allow
`'unsafe-inline'`; `frame-ancestors 'none'`). See `next.config.ts`. Validate the
policy against the Next.js production build and authentication flow, and confirm
the effective headers at the deployed HTTPS origin.

## RLS requirements

Row-level security is applied on staging (migration
`drizzle/0004_rls_tenant_isolation.sql`); for each of `divisions`,
`crm_accounts`, `crm_contacts`, `crm_notes`, `crm_account_relationships`,
`client_projects`, `opportunities`, `follow_ups`, and `audit_logs` it enables and
forces RLS and defines separate `SELECT`, `INSERT`, `UPDATE`, and `DELETE`
policies keyed on `current_setting('app.current_organization_id', true)`. Better
Auth tables (the `auth` schema) are deliberately out of scope. The application
side is implemented: `withTenantDatabase` establishes the transaction-local
context and every protected route runs through it, so the policies fail closed
when the context is absent and cannot leak between pooled requests.

RLS relies on the dedicated runtime role from
`drizzle/runtime-app-role.provisioning.sql` (kept separate from the migrations;
the password is supplied at run time and never committed). It creates a login
role that is not superuser, has no `BYPASSRLS`, no `CREATEDB`/`CREATEROLE`, owns
no protected table, and has no privileges on the migration (`drizzle`) schema;
only `USAGE` on `public`/`auth` plus table-level DML is granted. Staging now runs
as this role (`oeg_app`) and its attributes and privileges were verified.
Production role attributes must be provisioned and verified with the database
administrator before go-live; keep application-level authorization and
organization predicates even with RLS enabled — RLS is defence in depth, not a
replacement.

## Legacy rows and constraints

The seven `organization_id` columns remain nullable because existing records have not been attributed. Their `CHECK (organization_id IS NOT NULL) NOT VALID` constraints leave pre-existing rows unvalidated but reject new or updated rows that remain unassigned. Do not invent an organization or assign records arbitrarily. A controlled transition must establish ownership from trusted evidence, resolve ambiguous records (for example by quarantine), backfill in reviewed batches, verify that no unassigned rows remain, and only then validate the checks and consider `NOT NULL` in a separately reviewed migration. Until then, legacy rows must not be exposed through tenant APIs.

## Drizzle schema changes

`drizzle.config.ts` intentionally includes only `src/db/auth-schema.ts` and filters to the `auth` schema. Do not use that configuration to generate business-schema migrations: it excludes the public business tables and the current public schema has known drift. Before a future public change, reconcile the local `src/db/schema.ts` against the staging catalog using a separate, staging-restricted configuration and reviewed baseline. Generate offline, inspect every statement for unrelated or destructive changes, and use an explicitly reviewed migration; never treat generated output or `drizzle-kit check` as proof of live database equivalence.

## Manual CRM account verification

Run the app only with the approved staging environment and use an existing test user. Sign-in restores an active organization, activates the user's sole membership, or prompts them to choose among their verified memberships. There is no general organization switcher after sign-in. If the session has no active organization, the API correctly returns `403`. Do not put an organization ID in account request bodies.

1. Sign in, then open `/crm-clients`. Confirm accounts load only for the active organization; use search, type/status filters, and pagination.
2. Create a test account with a unique name. Confirm the new row appears, open its detail view, edit one field, reload the page, and confirm the update persisted.
3. Archive the test account and verify its status/filter behavior. Do not create business records outside the test organization.
4. With a signed-out browser, request `GET /api/crm/accounts`; expect `401`. With a signed-in session that has no active organization, expect `403`.
5. From a test account in organization A, use its ID while signed in to organization B. `GET /api/crm/accounts/{id}` and `PATCH /api/crm/accounts/{id}` must return `404` and must not expose or update the row.
6. Submit an invalid status/type, malformed email/URL, oversized value, or an `organizationId` field. Expect `400`; verify no row was created or changed.

`npm run test:bootstrap` runs the existing database-free bootstrap tests; it
does not test the CRM API or replace these manual acceptance checks. No live
CRM, staging authentication, or cross-organization test was performed during
the local code review. Run acceptance checks against staging only after the
staging runtime role and current active-organization setup have been confirmed.

## Local sign-in and first-owner bootstrap

Use `npm run dev`, then open `http://localhost:3000`. Local Better Auth server and browser configuration both use this canonical origin; the sign-in page redirects other development origins (including `127.0.0.1`) to it. Do not mix hostnames because browser cookies are host-only. Cookies remain HTTP-only, SameSite=Lax, and path `/`; secure-cookie behavior remains enabled for production/secure deployments.

In production, `BETTER_AUTH_URL` must be a valid HTTPS URL. If `NEXT_PUBLIC_BASE_URL` is configured, its origin must match. Trusted origins are explicitly restricted to that site origin; `BETTER_AUTH_TRUSTED_ORIGINS` may not add other origins or patterns. Public registration remains disabled in the application and the registration page is informational only.

The sign-in flow verifies that a session was established and lists organizations available to that authenticated user. It restores an existing active organization, activates the only available organization, or requires the user to select among their memberships. Better Auth's `setActive` endpoint verifies membership; the selected organization ID is not authorization proof. `requireActiveOrganization` continues to verify membership on every protected server operation. An account with no organization cannot access tenant data.

The one-time CLI is `scripts/bootstrap-first-owner.mjs`; it is not an HTTP endpoint. Run it from the repository root with Node.js 22.6 or newer:

```powershell
npm run bootstrap:owner -- --environment=staging --confirm-staging-bootstrap
```

The CLI loads `.env.local` without changing it and reads only `OEG_STAGING_DATABASE_URL` for its database connection; it never uses `DATABASE_URL`. It requires the exact staging environment selection, both confirmation flags, a local non-production `NODE_ENV`, one of the allowlisted staging endpoint hostnames, database `neondb`, and `sslmode=require`. It rejects unexpected connection-string query parameters. The approved endpoint hostname is configured as the endpoint supplied for branch `br-summer-band-bh2cgd1q`, but the hostname and database URL do not independently prove the endpoint-to-branch association. Before invoking the CLI, an authorized operator must independently verify in the Neon Console or authenticated Neon control-plane API that this endpoint belongs to the approved OEG Office staging branch. The CLI performs no such control-plane verification; do not run it if that mapping has not been verified.

The implementation binds a dedicated Better Auth instance to the existing Drizzle transaction and uses the installed adapter's `transaction: false` option so its adapter operations remain on that transaction. The outer PostgreSQL transaction obtains a transaction-scoped advisory lock before checking that the users and organizations tables are empty. User creation goes through Better Auth's supported `signUpEmail` handler; organization creation goes through the supported organization handler, which assigns the creator `owner` and activates the organization for that session. The script verifies the user, owner membership, and active organization within the transaction, revokes its temporary session through Better Auth, and rechecks committed user/org/membership state. No password hashing or business-record writes are performed directly.

Signup is enabled only on the short-lived in-process bootstrap auth instance; application `disableSignUp: true` remains unchanged and no listener or public route is created. The CLI warns that terminal input will be visible, prompts for the password twice using normal terminal echo, and compares the entries. It validates Better Auth's configured 8–128 character bounds before creating a database pool. The password is passed only in the in-memory Better Auth request body; it is never accepted as an argument or printed. The initial owner is `oneaglewingsgroup@gmail.com`; the organization is `OEG Office` (`oeg-office`).

Any error before commit aborts the outer transaction, so user/account/session/organization/member writes roll back together. The advisory lock serializes bootstrap invocations; after the first commit, the next invocation refuses because records exist. If the connection fails during commit or post-commit verification, the outcome may be uncertain: **do not rerun**. Have an administrator perform read-only checks and use a separately reviewed recovery procedure. No bootstrap was executed and no records were created during implementation or validation.

Better Auth's rate limiter is enabled in production and configured with
`storage: "database"` (`src/lib/auth.ts`), backed by the `auth.rate_limits` table
created by `drizzle/0003_auth_rate_limits.sql`. This shares limiter state across
serverless instances, replacing the earlier in-memory default. The table and the
runtime role's grants for it are provisioned by the migration and the role SQL
above. A production-mode smoke test against staging confirmed the database store
throttles repeated sign-in attempts; no production role, database branch, or
deployed configuration was verified.
