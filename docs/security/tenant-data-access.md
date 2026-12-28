# Tenant Data Access

## Current boundary

Persisted tenant-scoped APIs exist for CRM accounts and their contacts, notes,
and relationships (`src/app/api/crm/accounts/`), opportunities,
follow-ups, projects, divisions, dashboard statistics, reports, settings, and
administration. Protected handlers derive organization scope from the verified
server guard context. `withTenantDatabase` opens a transaction, sets
`app.current_organization_id` locally, and passes the transaction-scoped handle
to the handler. The page proxy requires a signed-in session; it does not
authorize access to business records.

The policies in `drizzle/0004_rls_tenant_isolation.sql` are enabled and forced
on the staging and isolated baseline-verification branches. Production is
currently different: its existing public tables have no `organization_id`
columns, RLS is disabled, and no policies are present. Application code and
isolated baseline verification do not establish production data isolation.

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

`drizzle/0004_rls_tenant_isolation.sql` enables and forces RLS on nine tables:
`divisions`, `crm_accounts`, `crm_contacts`, `crm_notes`,
`crm_account_relationships`, `client_projects`, `opportunities`, `follow_ups`,
and `audit_logs`. Each has separate `SELECT`, `INSERT`, `UPDATE`, and `DELETE`
policies keyed on `current_setting('app.current_organization_id', true)`.
Read-only catalog checks confirm all nine tables have ENABLE + FORCE RLS and
four policies each on staging and the separate baseline-verification branch.
Better Auth tables in `auth` are deliberately outside this tenant RLS migration.

The actual production target is Neon project `OEG-Office`
(`autumn-paper-57951420`), branch `production`
(`br-lively-heart-bhhc2fce`). Its current catalog has 12 public tables but no
`auth` or `drizzle` schema, migration ledger, `organization_id` columns, RLS
policies. Production has an `oeg_office_app` login (not staging's `oeg_app`)
with CRUD on all 12 tables and broad default grants on future public tables and
sequences. Do not apply the migration chain or baseline blindly. Production
needs a reviewed, data-preserving schema migration and trusted
organization-attribution plan first. `withTenantDatabase` sets the application
context, but cannot provide database isolation where production columns and
policies do not exist.

On staging and baseline verification, read-only inspection finds an `oeg_app`
login role without superuser, `BYPASSRLS`, database-creation, or role-creation
rights; it owns no relations and has no `drizzle` schema access. The current
`drizzle/runtime-app-role.provisioning.sql` is scoped only to the baseline-
verification branch. Do not run it on staging or production. The method/timing
used to provision staging's role was not independently established in this
review. Production has a differently named `oeg_office_app` role with broad
table and default grants. The separate production script models a new
`oeg_app` role and does not reconcile that current role; it is not ready to
execute and has not been run.

Keep application authorization and organization predicates even with RLS
enabled. RLS is defence in depth, not a replacement. Verify production role
attributes, ownership, and effective grants after the schema is reviewed.

## Legacy rows and constraints

On staging and baseline verification, seven `organization_id` columns remain
nullable because legacy rows have not all been attributed. Their
`CHECK (organization_id IS NOT NULL) NOT VALID` constraints reject new or
updated rows left unassigned but do not validate existing rows. Production
currently has no `organization_id` columns at all. The read-only aggregate
inspection found zero rows in its seven existing tenant tables; recount during
the change window. Do not invent an organization or assign records arbitrarily.
A controlled transition must establish ownership from trusted evidence, resolve
ambiguous rows, backfill in reviewed batches, verify no rows remain unassigned,
then validate checks and consider `NOT NULL` in a separately reviewed
migration. Do not expose unattributed rows through tenant APIs.

## Drizzle schema changes

`drizzle.config.ts` intentionally includes only `src/db/auth-schema.ts` and
filters to `auth`; it is staging-restricted and must not target production. It
does not manage the public business schema. Reconcile `src/db/schema.ts` against
each target catalog separately. Production has material drift described above;
staging or verification success does not prove production equivalence. Never
treat generated output or `drizzle-kit check` as proof of live schema
equivalence.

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

The CLI loads `.env.local` without changing it and reads only `OEG_STAGING_DATABASE_URL` for its database connection; it never uses `DATABASE_URL`. It requires the exact staging environment selection, both confirmation flags, a local non-production `NODE_ENV`, the exact direct endpoint hostname `ep-solitary-dew-bhcvubip.c-10.eu-central-1.aws.neon.tech`, database `neondb`, and `sslmode=require`. It rejects unexpected connection-string query parameters. The configured target is Neon project `autumn-paper-57951420`, branch `oeg-office-reconciliation-rehearsal-20261216` (`br-purple-silence-bhexzvvh`), parent `br-lively-heart-bhhc2fce`, endpoint `ep-solitary-dew-bhcvubip`. The hostname and database URL do not independently prove branch identity. Before any operator tool connects, independently verify in the Neon Console that the exact endpoint still belongs to that project and branch. The scripts do not perform control-plane verification; do not run them if the mapping is not verified immediately before use.

The implementation binds a dedicated Better Auth instance to the existing Drizzle transaction and uses the installed adapter's `transaction: false` option so its adapter operations remain on that transaction. The outer PostgreSQL transaction obtains a transaction-scoped advisory lock before checking that the users and organizations tables are empty. User creation goes through Better Auth's supported `signUpEmail` handler; organization creation goes through the supported organization handler, which assigns the creator `owner` and activates the organization for that session. The script verifies the user, owner membership, and active organization within the transaction, revokes its temporary session through Better Auth, and rechecks committed user/org/membership state. No password hashing or business-record writes are performed directly.

Signup is enabled only on the short-lived in-process bootstrap auth instance; application `disableSignUp: true` remains unchanged and no listener or public route is created. The CLI warns that terminal input will be visible, prompts for the password twice using normal terminal echo, and compares the entries. It validates Better Auth's configured 8–128 character bounds before creating a database pool. The password is passed only in the in-memory Better Auth request body; it is never accepted as an argument or printed. The initial owner is `oneaglewingsgroup@gmail.com`; the organization is `OEG Office` (`oeg-office`).

Any error before commit aborts the outer transaction, so user/account/session/organization/member writes roll back together. The advisory lock serializes bootstrap invocations; after the first commit, the next invocation refuses because records exist. If the connection fails during commit or post-commit verification, the outcome may be uncertain: **do not rerun**. Have an administrator perform read-only checks and use a separately reviewed recovery procedure. No bootstrap was executed and no records were created during implementation or validation.

## Rate limiting and public enquiries

Better Auth's authentication limiter is configured with `storage: "database"`
in `src/lib/auth.ts`, using `auth.rate_limits` from
`drizzle/0003_auth_rate_limits.sql`. It shares authentication limiter state
across server instances. A production-mode smoke test against staging previously
confirmed repeated sign-in attempts are throttled. This is evidence about the
authentication limiter only. That staging smoke test did not use or verify a
production role or deployed production configuration; those are tracked
separately in the current production investigation.

`POST /api/public/enquiries` is a separate unauthenticated endpoint. It checks
JSON content type, a 20 KB body limit, allowed field names, required name/email/
message, length bounds, basic email/phone formats, and an allowed enquiry type.
A valid submission creates a CRM account, contact, and note in one transaction.
An HMAC fingerprint and PostgreSQL transaction advisory lock serialize exact
repeats; an exact matching submission within ten minutes returns generic
success without creating another record set. Changed content remains a new
enquiry. There is no CAPTCHA or honeypot. The handler returns generic server
errors and does not expose SQL/database details.

Its organization setting is `PUBLIC_ENQUIRY_ORGANIZATION_ID`. The handler
requires the configured row in `auth.organizations` to match both slug
`oeg-office` and name `OEG Office`, and fails with a generic 503 if it does not.
Set the value only after reading the ID from the actual production row. That
row is not present in the currently inspected production schema, so its ID is
not known. Do not invent or copy an ID from another branch.

The endpoint applies five requests per client address, OEG organization, and
UTC hour through an atomic upsert in `auth.rate_limits`. Its key is a
purpose-separated HMAC; raw client addresses are not stored. Cleanup removes
expired enquiry-prefixed keys in bounded batches. Production reconciliation
must create `auth.rate_limits` and preserve its runtime grants. Confirm the
trusted client-IP header at the Vercel edge before relying on it.
