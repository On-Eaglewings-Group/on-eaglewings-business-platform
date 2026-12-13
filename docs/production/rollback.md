# Rollback Guide

This is a documentation-only guide. It describes how to revert a deployment or a
reviewed database change. Review it before any production release.

## Application rollback

Next.js deployments are immutable builds on the hosting platform.

1. Redeploy the previous known-good build (platform "promote previous
   deployment" / redeploy the prior commit).
2. Confirm the app starts and the sign-in page loads.
3. Re-run the smoke checks in
   [release-checklist.md](release-checklist.md).
4. If the previous build used a different `BETTER_AUTH_SECRET`, all sessions and
   tokens issued under the newer secret are invalidated — users must sign in
   again. Do not change the secret during a routine rollback.

## Database migration rollback

There is no automatic down-migration. Each reviewed migration must ship with a
documented reverse. Rules:

- Never run destructive statements to "undo" a migration without a reviewed,
  tested script and a verified backup.
- `DROP TABLE` / `DROP COLUMN` fixes are data-destroying; prefer a forward fix.
- Adding a column, index, or `NOT VALID` constraint is safely reversible.
- Enabling RLS is reversible with `DISABLE ROW LEVEL SECURITY` and
  `DROP POLICY`; see the rollback block in
  `drizzle/0004_rls_tenant_isolation.sql`.

## Backup and restore

- Neon point-in-time restore branches from retained history can support
  recovery. Production currently reports a six-hour history window, no manual
  snapshots, and no snapshot schedule; no restore has been verified. This is
  not a verified long-term backup.
- Before any schema change, confirm the effective restore window and limits,
  establish a recovery point, rehearse it on a separate branch, and record its
  timestamp and verification results in the change ticket.
- After a restore, re-verify the runtime role and RLS state, then re-run the
  acceptance checks.

## Incident-specific guidance

- **Auth outage / 503 everywhere:** check `BETTER_AUTH_SECRET` and
  `DATABASE_URL` are set and valid; the app fails closed when either is missing.
- **All tenant data appears empty:** verify `activeOrganizationId` on the
  session and that the runtime role has the expected privileges.
- **Better Auth sign-in rate-limit failures:** confirm `auth.rate_limits` exists
  and the app can write to it. Public enquiries also use this table with a
  separate key prefix and hourly cleanup rule; confirm that the table and
  runtime grants are present after production reconciliation.
