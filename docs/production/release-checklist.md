# Production Release Checklist

**Current status: blocked.** Complete this checklist against the production
branch and record evidence before release. Staging or isolated baseline results
do not satisfy production checks.

## Production target and schema

- [x] Production Neon target identified read-only: project `OEG-Office`
      (`autumn-paper-57951420`), branch `production`
      (`br-lively-heart-bhhc2fce`), database `neondb`.
- [ ] Approve a data-preserving reconciliation for the existing production
      tables. The seven existing tenant tables were empty at inspection; recount
      them during the change window. Attribute any rows found only from trusted
      evidence and resolve ambiguous rows explicitly.
- [ ] Apply a reviewed production schema migration. Do not run the fresh-install
      baseline or regular `0000`–`0004` chain blindly against the existing
      tables.
- [ ] Create and verify `auth` and application tables, the migration ledger,
      tenant columns/constraints, and the nine tenant tables' ENABLE + FORCE RLS
      with four intended policies each.
- [ ] Approve a production first-owner procedure. The existing owner bootstrap
      is staging-only.
- [ ] Provision the production least-privilege role only after schema review;
      first decide whether to restrict existing `oeg_office_app` or prepare a
      separate login. Review its current all-table CRUD grants, owner membership,
      and default privileges. Verify attributes, ownership, schema access, and
      every effective grant. `drizzle/runtime-app-role.provisioning.sql` is
      verification-branch-only; the prepared production script does not yet
      reconcile the existing role.
- [ ] Confirm the production Neon branch backup/PITR retention, record a restore
      point, test restoration in an isolated branch, and decide branch
      protection. Current inspection found a six-hour history window, no
      manual snapshots, and no snapshot schedule; no restore was verified.

## Vercel Production configuration

- [ ] `DATABASE_URL` targets production branch `br-lively-heart-bhhc2fce`,
      database `neondb`, TLS required, and uses the verified runtime role.
- [ ] `BETTER_AUTH_SECRET` is a production-only random secret of at least 32
      characters, stored in Vercel's secret store. Do not print or commit it.
- [ ] `BETTER_AUTH_URL` is exactly
      `https://office.on-eaglewingsgroup.com`.
- [ ] `NEXT_PUBLIC_BASE_URL` is set to the same HTTPS origin (recommended); if
      omitted, verify the app's origin behavior.
- [ ] `PUBLIC_ENQUIRY_ORGANIZATION_ID` is copied from the verified production
      organization row where slug is `oeg-office` and name is `OEG Office`. This
      ID is not yet known; do not use a staging/verification ID.
- [ ] `BETTER_AUTH_TRUSTED_ORIGINS` is unset unless a reviewed exact-origin need
      exists; no wildcard origins.
- [ ] `OEG_STAGING_DATABASE_URL` and `OEG_STAGING_APP_DATABASE_URL` are absent
      from the Vercel Production environment. Configure Preview separately with
      the staging app role only.
- [ ] Confirm no secret is exposed through `NEXT_PUBLIC_*` settings.
- [ ] Confirm the Vercel Production branch/commit, Node.js runtime, build
      settings, function settings, and deployment protection.

## Public enquiry endpoint

- [ ] Verify the production organization ID against the production `auth.organizations`
      row with slug `oeg-office` and name `OEG Office`.
- [ ] Ensure production reconciliation creates `auth.rate_limits` and grants
      the runtime role its required access. The enquiry route already uses an
      atomic, shared one-hour HMAC-keyed limit in this table; verify it on the
      deployed production origin.
- [ ] Decide whether CAPTCHA, honeypot, and/or idempotency protection are needed
      before publishing the form.
- [ ] Verify the trusted client-IP header at the Vercel edge and confirm a
      submission creates exactly the intended CRM account, contact, and note.
- [ ] Confirm duplicate handling, validation, generic client errors, and
      server-side logs without exposing request data or database details.

## Domain, backups, and monitoring

- [ ] The `office.on-eaglewingsgroup.com` lookup returned NXDOMAIN on
      2026-12-10. Recheck the current Vercel domain association and CNAME target,
      then add only the `office` record at CloudOon. Do not use the historical
      target from an earlier Vercel inspection; no DNS change has been made.
- [ ] Confirm HTTPS certificate and canonical redirects for
      `office.on-eaglewingsgroup.com`.
- [ ] Verify backup retention and a restore exercise; record recovery owner and
      procedure.
- [ ] Configure Vercel build/function log access, retention, and 5xx/deployment
      alerts. Confirm errors are visible without secrets or unnecessary personal
      data.

## Build and application acceptance

- [ ] On the reviewed release commit: `npm ci`, `npx --no-install tsc --noEmit`,
      `npm run lint`, `npm test`, and `npm run build` all pass.
- [ ] Verify Better Auth sign-in, session behavior, and logout on the production
      HTTPS origin with the approved first-owner procedure.
- [ ] Verify unauthenticated requests, missing organization context, and
      cross-organization reads/writes fail safely.
- [ ] Verify CRM, pipeline, follow-ups, projects, divisions, reports, admin, and
      settings against authorized production test accounts with approved data.
- [ ] Verify public enquiry records, duplicate behavior, and shared rate limit.
- [ ] Verify HSTS, CSP, other security headers, and the sign-in flow at the
      deployed origin.
- [ ] Record the production deployment, post-deploy checks, rollback plan,
      reviewer, and approver.

## Sign-off

- [ ] Database/schema owner approval recorded.
- [ ] Application release reviewer and production approver recorded.
- [ ] Rollback plan reviewed ([rollback.md](rollback.md)).
