# OEG Office — Progress Report

## Current status

**Database-backed and tenant-scoped.** All business modules are implemented
against the database and scoped to the signed-in user's active organization:
Dashboard, CRM & Clients, Sales Pipeline, Follow-ups, Projects, Divisions,
Reports, Administration, and Settings. Every protected API derives the
organization id on the server from the authenticated session, enforces
role-based access control, and returns only rows for the active organization.

There is no demonstration data in the application. Divisions are intentionally
empty by default and are never pre-populated with invented OEG divisions.

## Delivered

- Dark OEG design system (Midnight Navy, Warm White, Charcoal, Champagne Gold)
  and a shared responsive application shell with loading, error, and empty
  states across all modules.
- Authentication via Better Auth with the organization plugin; public sign-up
  is disabled and access requires an existing user with an active membership.
- Persisted, organization-scoped workflows:
  - **Dashboard:** live metrics from `/api/dashboard`.
  - **CRM & Clients:** accounts, contacts, notes, and account relationships,
    with server-side tenant scoping and audit logging.
  - **Sales Pipeline:** opportunities with stage, value, probability, and
    linked account/division.
  - **Follow-ups:** outstanding/completed follow-ups with overdue handling.
  - **Projects:** client projects with status and division assignment.
  - **Divisions:** organization-configured divisions only (empty by default).
  - **Reports:** aggregated reporting from persisted data.
  - **Administration:** members, invitations, role management, and audit log
    (owner/admin only).
  - **Settings:** profile updates via `/api/settings`.

## Validation

- `npx --no-install tsc --noEmit`: **Passed**
- `npm run lint`: **Passed**
- `npm test`: **Passed** — 30 tests (validation, same-origin, bounded body,
  bootstrap, and API authorization guards).
- `npm run build`: **Passed** — Next.js 16.4.6 production build, all routes
  generated.

## Security

- Server-derived tenant scope via `requireActiveOrganization`; role checks
  (member < admin < owner) enforced per route.
- Same-origin checks on every mutating handler; bounded request bodies; input
  validation; safe error responses; `no-store` on tenant data.
- Production headers include HSTS and a Content-Security-Policy; authentication
  rate limiting uses shared database storage in production.
- Composite foreign keys and `NOT VALID` organization checks prevent
  cross-organization links. Reviewed RLS migration is prepared but not applied;
  see `drizzle/0004_rls_tenant_isolation.draft.sql` and `docs/production/`.

## Production readiness

**Release candidate.** Remaining operator steps (environment, database role,
tenant-isolation enablement, backups, and deployment verification) are
documented in `docs/production/`. No migration or environment setup is performed
by the application build.
