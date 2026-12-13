# Production Deployment Runbook

**Current state: not ready to deploy.** This runbook records the gates for a
future approved production release. No production deployment, migration, role
provisioning, or DNS change was performed during this review.

Related: [deployment.md](deployment.md) · [database-migrations.md](database-migrations.md) · [rollback.md](rollback.md) · [release-checklist.md](release-checklist.md) · [../security/tenant-data-access.md](../security/tenant-data-access.md)

## 1. Confirm the production target

The actual target is Neon project `OEG-Office` (`autumn-paper-57951420`), branch
`production` (`br-lively-heart-bhhc2fce`), database `neondb`. The current
read-only catalog has 12 public tables, all owned by `neondb_owner`; no auth or
drizzle schema, migration ledger, organization columns, or RLS policies. It has
an `oeg_office_app` login with CRUD on those tables and broad default grants
for new public tables and sequences. The branch is currently unprotected in
Neon metadata. No live production Vercel deployment exists. See
[`production-data-reconciliation.md`](production-data-reconciliation.md) for
counts and the proposed migration order.

Do not run `npm run verify:readiness` or any migration against production as a
substitute for schema review. The readiness script checks basic connectivity /
table presence; it does not establish tenant isolation, correct grants, data
attribution, or production readiness.

## 2. Resolve schema and data blockers

- [ ] Preserve a recoverable restore point and confirm backup/PITR retention.
- [ ] Reconcile production's existing table definitions and rows against the
      current app schema. Its tables lack `organization_id`; the seven
      existing tenant tables were empty at inspection, so recount them during
      the change window and attribute any rows found from trusted evidence.
- [ ] Resolve unattributed or ambiguous rows with an approved disposition.
- [ ] Review and approve a data-preserving migration, including auth tables,
      tenant constraints, RLS policies, and migration-ledger establishment.
- [ ] Do not apply the fresh-install baseline or `0000`–`0004` blindly. See
      [database-migrations.md](database-migrations.md).
- [ ] Approve the production first-owner procedure. `bootstrap:owner` remains
      staging-only.

Only after the migration is reviewed and separately approved should an
administrator apply it using a migration credential separate from the runtime
credential. Record exact file hashes and verify the resulting catalog before
configuring the app.

## 3. Provision the runtime role after schema readiness

The existing `drizzle/runtime-app-role.provisioning.sql` is restricted to the
isolated baseline-verification branch. Never run it against production. First
choose whether to restrict the existing `oeg_office_app` or introduce a
separate production login. The current separate production preparation artifact
is
[`drizzle/runtime-app-role.production.provisioning.sql`](../../drizzle/runtime-app-role.production.provisioning.sql).
It assumes `oeg_app` is absent and does not reconcile the existing
`oeg_office_app` grants, membership, or default ACLs. It is not ready to run.
PostgreSQL cannot independently verify Neon branch identity. Any later role
change requires a separately approved role plan and independent Neon target
verification after schema reconciliation.

After approved provisioning, verify the role is a login without superuser,
`BYPASSRLS`, `CREATEDB`, or `CREATEROLE`; owns no application table; has no
`drizzle` schema access; and has only the reviewed grants. Supply the password
through a secure runtime mechanism. Do not put it in the repository, command
history, or logs.

## 4. Configure Vercel Production

Configure Production separately from Preview. Required values and exact origin
are in [deployment.md](deployment.md). In summary: production `DATABASE_URL`
uses the production branch and runtime role; `BETTER_AUTH_URL` and
`NEXT_PUBLIC_BASE_URL` use `https://office.on-eaglewingsgroup.com`; production
has a unique `BETTER_AUTH_SECRET`; staging URLs are absent. Set
`PUBLIC_ENQUIRY_ORGANIZATION_ID` only after the production `OEG Office`
organization (`slug = 'oeg-office'`) exists and its actual ID is verified.
Never print secrets while confirming settings.

The last recorded Vercel inspection showed the domain attached and verified but
DNS misconfigured. A current public DNS check returns NXDOMAIN for
`office.on-eaglewingsgroup.com`; its parent zone still delegates to CloudOon
nameservers. Vercel and CloudOon account access were unavailable for this pass,
so recheck the Vercel association and current CNAME target before changing the
`office` record. No DNS change has been made.

## 5. Backups and monitoring

- [ ] Confirm effective Neon history retention and plan limits. Current
      metadata reports six hours, no manual snapshots, no snapshot schedule,
      and no verified restore; rehearse recovery in an isolated branch before
      the production schema change.
- [ ] Decide whether to enable production branch protection.
- [ ] Configure Vercel build/function log access, retention, and alerts for
      deployment failures and elevated 5xx responses.
- [ ] Verify logs do not expose secrets, full enquiry bodies, or unnecessary
      personal data.

## 6. Release and post-deployment acceptance

After the above blockers are approved and complete:

- [ ] Run the build, typecheck, lint, and application test suite on the reviewed
      release commit.
- [ ] Deploy through the approved Vercel Production workflow; verify the
      deployment has the Production target and is live.
- [ ] Verify Better Auth sign-in, first-owner membership, logout, and canonical
      HTTPS origin.
- [ ] Verify unauthenticated access, missing organization context, and
      cross-organization reads/writes fail safely.
- [ ] Verify CRM, pipeline, follow-ups, projects, divisions, reports, admin,
      settings, and enquiry submission with approved test accounts/data.
- [ ] Verify the auth rate limiter and the separate shared public enquiry limit
      work across instances.
- [ ] Verify HSTS, CSP, other security headers, error visibility, and backup
      recovery instructions.
- [ ] Record evidence, reviewer, approver, and rollback decision.

## 7. Rollback

For an application-only rollback, return to the prior known-good build. Avoid
changing `BETTER_AUTH_SECRET` during routine rollback because it invalidates
sessions. Database changes have no automatic down-migration. Prefer an approved
forward fix or tested restore plan; never issue destructive DDL without a
reviewed script and a verified restore point. See [rollback.md](rollback.md).
