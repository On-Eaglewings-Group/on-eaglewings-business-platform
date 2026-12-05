# Production Release Checklist

Complete every item and record the result before promoting to production.
Nothing here is performed automatically by the build.

## Build and static checks

- [ ] `npm ci` on the release commit.
- [ ] `npx --no-install tsc --noEmit` — no errors.
- [ ] `npm run lint` — no errors.
- [ ] `npm test` — all suites pass.
- [ ] `npm run build` — production build succeeds.
- [ ] `npm start` — server starts against the production configuration.

## Configuration

- [ ] `DATABASE_URL` set to the production branch, not staging.
- [ ] `BETTER_AUTH_SECRET` set, ≥ 32 characters, unique to production.
- [ ] `BETTER_AUTH_URL` is the HTTPS origin; `NEXT_PUBLIC_BASE_URL` matches.
- [ ] `OEG_STAGING_DATABASE_URL` is **not** set in production.
- [ ] No secrets are exposed through `NEXT_PUBLIC_*` variables.

## Database

- [ ] Production branch and endpoint independently verified.
- [ ] Reviewed migrations applied per
      [database-migrations.md](database-migrations.md); journal gap resolved.
- [ ] Least-privilege runtime role provisioned (no superuser, no `BYPASSRLS`).
- [ ] Backup/restore verified; a recent restore point recorded.
- [ ] `auth.rate_limits` table present.

## Security

- [ ] Security headers confirmed at the deployed HTTPS origin.
- [ ] Production CSP validated against the build and the sign-in flow.
- [ ] Cross-organization access checks performed (see
      `docs/security/tenant-data-access.md`).
- [ ] Unauthenticated requests to pages redirect to sign-in; APIs return 401.
- [ ] A session with no active organization receives 403.
- [ ] Shared rate limiting observed working across instances.

## Functional acceptance (staging, existing test user)

- [ ] Sign-in restores/selects the active organization.
- [ ] CRM accounts create → detail → edit → reload persists.
- [ ] Contacts, notes, and relationships create/edit/delete persist.
- [ ] Opportunities create/edit/stage change persist; no fabricated data.
- [ ] Follow-ups create/complete/reopen; overdue calculated from current date.
- [ ] Projects create/edit; client association and dates correct.
- [ ] Divisions create/edit restricted to admin/owner.
- [ ] Reports reflect stored data for the selected range; CSV export works.
- [ ] Administration member/invitation actions enforce owner/admin rules.
- [ ] Settings profile update persists; logout works.

## Sign-off

- [ ] Rollback plan reviewed ([rollback.md](rollback.md)).
- [ ] Reviewer and approver recorded.
