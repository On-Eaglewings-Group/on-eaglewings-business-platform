# Deployment Guide

This document describes how to deploy OEG Office to a production environment.
No deployment has been performed by this repository's build; the build step only
produces a Next.js server bundle and never touches a database.

## Runtime

- Node.js 22.6 or newer.
- `next build` then `next start` (or the equivalent for the hosting platform).
- A PostgreSQL database reachable over TLS. Neon is the approved provider.

## Environment variables

Set these in the hosting platform's secret store. Never commit them.

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes (production) | Production PostgreSQL connection string. Must point at the production Neon branch, target database `neondb`, and include `sslmode=require`. |
| `BETTER_AUTH_SECRET` | Yes | Random secret, at least 32 characters. Rotate only with a planned session/token migration. |
| `BETTER_AUTH_URL` | Yes | Canonical HTTPS origin of the deployed app (for example `https://office.example.com`). Must be `https:` with no embedded credentials. |
| `NEXT_PUBLIC_BASE_URL` | Optional | Browser base origin. If set, its origin must equal the `BETTER_AUTH_URL` origin. |
| `BETTER_AUTH_TRUSTED_ORIGINS` | Optional | Leave unset. Only the exact site origin is accepted; wildcards and extra origins are rejected at startup validation. |
| `OEG_STAGING_DATABASE_URL` | No (production) | Development/staging only. Must never be set on a production deployment. |

Runtime validation (`src/db/database.ts`, `src/lib/auth.ts`):

- Non-production refuses to use `DATABASE_URL`; it requires
  `OEG_STAGING_DATABASE_URL` with the approved staging hostname and
  `sslmode=require`.
- Production rejects a `DATABASE_URL` that targets a known staging hostname or
  is not a PostgreSQL URL, so it can never silently serve production traffic
  from the staging database.
- `BETTER_AUTH_SECRET` must be at least 32 characters; `BETTER_AUTH_URL` must be
  a valid HTTPS URL in production.

## Security headers

`next.config.ts` sets `X-Content-Type-Options`, `X-Frame-Options`,
`Referrer-Policy`, and `Permissions-Policy` on every response. In production it
also sets HSTS (`max-age=31536000`, no `includeSubDomains`) and a
Content-Security-Policy. Validate the CSP against the production build and the
authentication flow, and confirm the effective headers at the deployed HTTPS
origin.

## Database role

Use a dedicated least-privilege runtime role that:

- is not a superuser and does not have `BYPASSRLS`;
- does not own the tenant tables (or the tables use `FORCE ROW LEVEL SECURITY`);
- has only the DML privileges it needs (no schema or role administration).

Staging now runs as the least-privilege `oeg_app` role, provisioned from
`drizzle/runtime-app-role.provisioning.sql` and verified against these criteria.
Production must provision an equivalent role; do not deploy with the
database-owner credential. See
[../security/tenant-data-access.md](../security/tenant-data-access.md).

## First-owner bootstrap

Public registration is disabled. The first owner is created once with the CLI:

```powershell
npm run bootstrap:owner -- --environment=staging --confirm-staging-bootstrap
```

The CLI is staging-only, reads only `OEG_STAGING_DATABASE_URL`, and refuses to
run against a production target. Do not attempt to bootstrap production with it;
create production users through the application's invitation flow after
deployment, or with a separately reviewed and approved procedure.

## Rate limiting

Better Auth rate limiting is enabled in production and stored in the database
(`auth.rate_limits` table). This is a shared store, so it works across serverless
instances. Confirm the table exists before enabling production sign-in and
monitor for `auth.rate_limits` write errors.

## What still requires an operator decision

- Confirm the production Neon branch and its endpoint hostname, and that
  `DATABASE_URL` points at it.
- Provision the least-privilege runtime role and grant it the required
  privileges.
- Configure backups/restore and monitoring at the platform level.
- Apply the reviewed migrations under [database-migrations.md](database-migrations.md)
  after independent review.
