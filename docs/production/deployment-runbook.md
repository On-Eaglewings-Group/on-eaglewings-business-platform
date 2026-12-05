# Production Deployment Runbook

Concise, operator-facing sequence for promoting a reviewed OEG Office build to
production. Nothing here is automated by `next build`; every step is an explicit
operator action. **Never run this from a local machine against production
without the change ticket and approver recorded.**

Related: [deployment.md](deployment.md) · [database-migrations.md](database-migrations.md) · [rollback.md](rollback.md) · [release-checklist.md](release-checklist.md) · [../security/tenant-data-access.md](../security/tenant-data-access.md)

---

## 1. Pre-deployment checks

- [ ] Release commit is reviewed and tagged; working tree is clean.
- [ ] `npm ci` on the release commit.
- [ ] `npx tsc --noEmit` — no errors.
- [ ] `npm run lint` — no errors.
- [ ] `npm test` — all suites pass.
- [ ] `npm run build` — production build succeeds.
- [ ] `npm run verify:readiness` against the **production** `DATABASE_URL` (this
      is the only sanctioned way to confirm the production target resolves and
      all 8 `auth` + 14 `public` tables exist — run it from a secure operator
      environment, never with a staging URL).
- [ ] Production change ticket approved; rollback plan reviewed ([rollback.md](rollback.md)).

## 2. Required environment variables (names only)

Set exclusively in the hosting platform's secret store — **never commit, never
print, never paste into tickets.**

| Variable | Required | Notes |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Production Neon branch, database `neondb`, `sslmode=require`. Must not resolve to a staging hostname; the runtime rejects it. |
| `BETTER_AUTH_SECRET` | Yes | Random, ≥ 32 chars, unique to production. |
| `BETTER_AUTH_URL` | Yes | Canonical **HTTPS** origin, no embedded credentials. |
| `NEXT_PUBLIC_BASE_URL` | Optional | If set, its origin must equal the `BETTER_AUTH_URL` origin. |
| `BETTER_AUTH_TRUSTED_ORIGINS` | Optional | Leave **unset**; only the exact site origin is accepted. |
| `OEG_STAGING_DATABASE_URL` / `OEG_STAGING_APP_DATABASE_URL` | **Must NOT be set** | Staging-only; presence in production is a misconfiguration. |

Runtime validation: `src/db/database.ts` and `src/lib/auth.ts`. Failure to
satisfy these makes the app fail closed (503), not silently misconnect.

## 3. Production restricted-role provisioning plan

- [ ] Provision a least-privilege login role (mirror `drizzle/runtime-app-role.provisioning.sql`)
      using a **separate owner/admin connection** — never the runtime role:
      `NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`, owns no application
      table, `USAGE` on `public`/`auth` only, `SELECT/INSERT/UPDATE/DELETE` on
      the tenant tables + `app_users`/`user_roles` + `auth.*`, `SELECT` on
      `roles`/`permissions`/`role_permissions`, and **no privileges on the
      `drizzle` schema**.
- [ ] Supply the role password at run time via a secure mechanism (psql variable
      / secret manager). Do not store it in source.
- [ ] Verify attributes and effective privileges (`pg_roles`, `has_table_privilege`,
      `has_schema_privilege`, `pg_class.relowner`) before switching the app to it.
- [ ] Confirm the RLS migration is applied **before** the app runs as this role,
      otherwise tenant reads return empty.
- [ ] Recovery path: keep the owner/admin credential available out of band so the
      runtime role can be corrected without lockout.

## 4. Backup / recovery checkpoint

- [ ] Record a Neon restore point (branch history timestamp) for the production
      branch immediately before the migration step; note it in the change ticket.
- [ ] Confirm point-in-time restore is enabled and the retention window is known.
- [ ] Do not delete or rewind branches as part of a normal release.
- [ ] After any restore: re-verify the runtime role and RLS state, then re-run the
      post-deployment verification (§7).

## 5. Migration execution order

Migrations are **hand-authored and reviewed** (see [database-migrations.md](database-migrations.md));
do **not** rely on `drizzle-kit generate` (snapshot chain is incomplete) and do
**not** run this repo's `drizzle.config.ts` against production (it is
staging-restricted). Apply with a separate owner/admin role.

| Order | File | Content | Notes |
| --- | --- | --- | --- |
| 1 | `0000_common_gauntlet.sql` | `auth` schema + core tables | idempotent |
| 2 | `0001_organization_scope.sql` | `public` tenant tables | idempotent |
| 3 | `0002_opportunities_and_follow_ups.sql` | `opportunities`, `follow_ups` | `IF NOT EXISTS` |
| 4 | `0003_auth_rate_limits.sql` | `auth.rate_limits` | `IF NOT EXISTS` |
| 5 | `0004_rls_tenant_isolation.sql` | RLS on the 9 business tables | enable + force + 4 policies each |

- [ ] Ledger (`drizzle.__drizzle_migrations`) and journal (`drizzle/meta/_journal.json`)
      are consistent; a new migration's `when` is strictly greater than the
      largest recorded `created_at`.
- [ ] Apply in order; record the applied hash for each.
- [ ] Confirm the runtime role cannot reach the `drizzle` schema (migrations are
      never applied by the application runtime role). **This is the intended
      separation: migrations and the runtime use different credentials.**

## 6. Deployment and smoke-test sequence

- [ ] Deploy the reviewed build with the environment from §2.
- [ ] Confirm the app starts and fails closed if any required variable is missing.
- [ ] Verify `auth.rate_limits` exists and is writable by the runtime role.
- [ ] Smoke test at the deployed HTTPS origin (see §7). Do not use demo data.
- [ ] Bootstrap note: there is **no** supported production first-owner CLI.
      Create the first production owner through a separately reviewed procedure
      or the application invitation flow after deployment; `bootstrap:owner` is
      staging-only and must not be pointed at production.

## 7. Rollback procedure

- Application: redeploy the previous known-good build; do not change
  `BETTER_AUTH_SECRET` during a routine rollback (it invalidates all sessions).
- Database: there is no automatic down-migration. `0004` reverses with
  `DROP POLICY` + `DISABLE ROW LEVEL SECURITY` (rollback block in the migration
  file); `0000`–`0003` are additive/`IF NOT EXISTS`. Prefer a forward fix; never
  run destructive DDL without a reviewed script and a verified restore point.
  Full detail: [rollback.md](rollback.md).

## 8. Post-deployment verification

- [ ] Signed-out page requests redirect to `/auth/signin`; APIs return 401.
- [ ] A session with no active organization receives 403.
- [ ] Cross-organization reads/writes return 404 and mutate nothing.
- [ ] Rate limiting throttles repeated sign-in attempts (shared DB store).
- [ ] Security headers present at the HTTPS origin (HSTS + CSP, plus the base
      headers); sign-in flow not blocked by CSP.
- [ ] CRM accounts/contacts/notes/relationships, opportunities, follow-ups,
      projects, divisions, reports, and administration load for an authorized user.
- [ ] No fabricated business figures appear; reports reflect stored data only.
- [ ] Record the result and the approver in the change ticket.

---

## Staging vs production differences (quick reference)

| Concern | Staging | Production |
| --- | --- | --- |
| DB variable | `OEG_STAGING_APP_DATABASE_URL` / `OEG_STAGING_DATABASE_URL` | `DATABASE_URL` |
| Hostname guard | must equal the approved staging hostnames | must **not** be a staging hostname (else the app throws at boot) |
| Auth origin | `http://localhost:3000` | `BETTER_AUTH_URL` must be valid HTTPS |
| Secure cookies | only if the origin is HTTPS | forced |
| HSTS + CSP | not emitted | emitted (`next.config.ts`) |
| Rate limiting | disabled | enabled, `storage: "database"`, window 60 / max 100 (`/sign-in/*` uses window 10 / max 3) |
| Migrations | `drizzle.config.ts` is staging-only | applied by a separate reviewed procedure/role |
