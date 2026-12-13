# Production Deployment Guide

**Current release status (10 December 2026): blocked.** No production deploy or
production database change was performed during this review. Passing baseline
verification on an isolated database does not establish production readiness.

## Current environment evidence

The production database is the Neon `OEG-Office` project (`autumn-paper-57951420`),
branch `production` (`br-lively-heart-bhhc2fce`), database `neondb`. A read-only
catalog inspection found 12 existing `public` tables, all owned by
`neondb_owner`. The branch has no `auth` or `drizzle` schema, migration ledger,
`organization_id` columns on its existing public tables, or RLS policies. It
does have an `oeg_office_app` login role, distinct from staging's `oeg_app`.
The existing role has CRUD on every current public table and broad default
privileges for new public tables and sequences. The current application schema
therefore cannot safely run against production.

Aggregate counts found 54 rows in the shared roles, permissions, and
role_permissions tables. app_users, audit logs, CRM, projects, and divisions
were empty at inspection time. Existing base columns and constraints mostly
match Drizzle; client_projects.contract_value is numeric(14,2) in production
but unconstrained numeric in Drizzle, and roles.description is text in
production versus unbounded varchar in Drizzle. The full inventory and
reconciliation sequence are in
[`production-data-reconciliation.md`](production-data-reconciliation.md).

The Neon staging branch (`br-summer-band-bh2cgd1q`) and the separate
baseline-verification project have all five migration ledger entries; nine
tenant tables with ENABLE and FORCE RLS and four policies apiece; and an
`oeg_app` role. That role state is verified there only.
`drizzle/runtime-app-role.provisioning.sql` is explicitly restricted to the
isolated verification branch `br-spring-leaf-bgirsia0`. Do not run it on staging
or production.

The last recorded Vercel project inspection found no live production deployment
(`live: false`; its READY deployment had no production target) and showed the
domain attached/verified with DNS misconfigured. On 2026-12-10, public DNS
returned NXDOMAIN for the subdomain. Current Vercel metadata and environment
variables could not be inspected because this workspace has no Vercel CLI or
authenticated browser session. Backup, recovery, and monitoring configuration
were not verified in this pass.

## Production configuration

Set values only in the Vercel **Production** environment's protected settings.
Do not copy staging values into Production. Never expose secrets through
`NEXT_PUBLIC_*` variables.

| Variable | Production value / requirement |
| --- | --- |
| `DATABASE_URL` | Connection URL for the production Neon branch above, database `neondb`, TLS required (`sslmode=require`), authenticated as the provisioned least-privilege runtime role. Do not use an owner credential. |
| `BETTER_AUTH_SECRET` | Random production-only secret, at least 32 characters, stored in Vercel's secret store. Rotation requires a session/token plan. |
| `BETTER_AUTH_URL` | `https://office.on-eaglewingsgroup.com` |
| `NEXT_PUBLIC_BASE_URL` | Recommended: `https://office.on-eaglewingsgroup.com`. If set, its origin must exactly match `BETTER_AUTH_URL`. |
| `PUBLIC_ENQUIRY_ORGANIZATION_ID` | The ID read from the actual production `auth.organizations` row whose slug is `oeg-office` and whose name is `OEG Office`. The production row does not exist yet in the inspected schema, so this value is currently unknown. Do not guess or copy an ID from staging/verification. |
| `BETTER_AUTH_TRUSTED_ORIGINS` | Leave unset unless the implementation is reviewed to support an additional exact origin. Wildcards and extra origins are rejected. |
| `OEG_STAGING_DATABASE_URL` | Must not be configured in Vercel Production. |
| `OEG_STAGING_APP_DATABASE_URL` | Must not be configured in Vercel Production. Used by local development and Vercel Preview only. |

`src/lib/db/database-url.ts` selects `DATABASE_URL` only for Production and
rejects the known staging hosts. Vercel Preview runs with `OEG_STAGING_APP_DATABASE_URL`
only. Configure Preview and Production separately and verify the selected
branch/role before enabling either environment.

## Database and tenant readiness gates

Do not point the app at production until all of these are complete under a
separately approved change:

1. Reconcile the current production tables and their existing rows against the
   application schema. Production currently has no tenant ownership columns.
   Determine ownership from trusted records, handle ambiguous/unattributed rows
   explicitly, and preserve a recovery point. Do not assign rows to an invented
   organization.
2. Design and review a data-preserving schema migration. The fresh-install
   `drizzle/baseline/full-schema-baseline.sql` is not an in-place production
   reconciliation: `CREATE TABLE IF NOT EXISTS` skips existing tables and does
   not add their missing tenant columns. The regular `0000`–`0004` files also
   must not be applied blindly to the current branch.
3. Establish a reviewed migration ledger and verify the final production schema,
   foreign keys, tenant constraints, and all nine RLS tables with ENABLE, FORCE,
   and the intended four policies each. The app's migration configuration is
   staging-restricted and must not be used for production.
4. Approve a production first-owner procedure. The existing
   `bootstrap:owner` command is staging-only.
5. Decide whether to reuse and restrict `oeg_office_app` or create a separate
   production login. Review its current CRUD grants, owner membership, and
   default privileges before changing anything. Then verify the chosen role
   is not superuser, has no `BYPASSRLS`, `CREATEDB`, or `CREATEROLE`, owns no
   application relation, has only reviewed table grants, and has no `drizzle`
   schema access. The prepared
   [`runtime-app-role.production.provisioning.sql`](../../drizzle/runtime-app-role.production.provisioning.sql)
   assumes `oeg_app` is absent and does not reconcile the existing
   `oeg_office_app`; it is not ready to execute. It has not been executed.
   Independently verify Neon project and branch identity before any future use
   because PostgreSQL itself cannot attest the Neon control-plane branch ID.

See [`database-migrations.md`](database-migrations.md) for exact observed branch
state and migration history, and [`rollback.md`](rollback.md) before planning a
schema change.

## Public enquiry endpoint

`POST /api/public/enquiries` is implemented, but is **not production-ready**
until the production schema and OEG organization are ready and the deployed
endpoint has passed live acceptance.

- `PUBLIC_ENQUIRY_ORGANIZATION_ID` is checked against `auth.organizations` for
  both `slug = 'oeg-office'` and `name = 'OEG Office'`. Missing, unknown, or
  mismatched configuration returns a generic 503; there is no fallback. After
  production reconciliation and organization creation, set the ID read from
  that production row. Do not invent or reuse a staging ID.
- A valid submission runs in one tenant transaction and creates a CRM account,
  primary CRM contact, and CRM note. It stores contact/company details, email,
  phone, location, enquiry type, division, and message in those records. It does
  not write to a separate enquiries table.
- The handler locks a fingerprint of the normalized full enquiry payload
  inside the tenant transaction. An exact repeat within ten minutes receives a
  generic accepted response without creating another CRM record set. Different
  content from the same email remains a new enquiry; concurrent exact repeats
  are serialized by the advisory transaction lock.
- Validation includes JSON content type, a 20 KB body limit, allowed keys,
  required name/email/message, maximum lengths, basic email/phone checks, and
  allowed enquiry types. It does not currently use CAPTCHA or a honeypot.
- The five-per-client-address hourly limit uses an atomic upsert in
  `auth.rate_limits`, shared across instances. It stores a purpose-separated
  HMAC of the address, organization, and UTC hour, not the raw address. Expired
  endpoint keys are removed in bounded batches. Verify the trusted client-IP
  header at the deployed Vercel edge.
- Invalid input returns 400; over-limit requests return 429; missing or invalid
  organization configuration returns a generic 503; database failures return
  a generic 503 and are logged server-side. Responses do not expose SQL or
  database details.

### Public endpoint production checks

The public limiter is implemented using the existing `auth.rate_limits` table
with its own key prefix and one-hour cleanup rule. Production reconciliation
must create this table and the runtime role must retain its required CRUD
grants before the endpoint can run. The limiter fails closed if the database
operation fails. Verify its hourly behavior and trusted client-IP header on the
deployed Vercel origin.

Better Auth's authentication limiter uses the same database table with separate
keys; the enquiry cleanup only removes the enquiry-specific key prefix.

## Backups, recovery, and monitoring

Neon metadata reports a six-hour history window, no manual snapshots, and no
snapshot schedule. No backup restore has been verified, and the production
branch is not marked protected. Confirm the effective retention and plan limits,
create a recovery point before any approved change, and rehearse recovery in a
separate branch. Decide whether to enable branch protection; do not reset or
rewind production as routine setup.

Configure Vercel function/build log access and retention, alerting for failed
production deployments and elevated 5xx responses, and an owner for follow-up.
Verify application error logs without logging secrets, full enquiry bodies, or
unnecessary personal data. No backup/restore test or monitoring setup was
verified during this review.

## Vercel and custom domain

The Vercel project is configured for Next.js on Node.js 24.x. Its current
production deployment state is not live. Before deployment, confirm the
Production environment variables above, the production Git branch/commit,
function/runtime settings, and a successful reviewed build/deployment preview.
Do not treat a READY deployment with `target: null` as live production.

The last recorded Vercel inspection showed
`office.on-eaglewingsgroup.com` attached and verified, with DNS misconfigured.
On 2026-12-10, public DNS returned NXDOMAIN for the subdomain; the parent zone
delegates to CloudOon nameservers. Vercel association and its current DNS target
could not be rechecked because authenticated Vercel access was unavailable.
Treat the previously recorded target as historical. Before adding the `office`
CNAME at CloudOon, confirm the current target in the Vercel domain settings.
No DNS changes were made.
After DNS resolves, verify HTTPS, the Better Auth sign-in flow, security headers,
and the canonical origin.

## Release sequence

After the blockers above are resolved and reviewed: complete the
[release checklist](release-checklist.md), apply only the approved production
schema/role changes, configure the Production environment, deploy the reviewed
commit, and perform the application and tenant-isolation acceptance checks. Do
not deploy or run a production migration based on baseline-verification success
alone.
