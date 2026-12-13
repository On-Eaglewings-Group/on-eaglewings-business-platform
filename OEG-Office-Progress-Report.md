# OEG Office — Progress Report

**Status as of 10 December 2026: production preparation in progress; not ready
for a production release.** Application features are substantially implemented,
but the actual production database and deployment configuration do not yet
match the application.

## Application implementation

The application is a private, database-backed, multi-tenant office platform.
Implemented areas include:

- Dark OEG design system (Midnight Navy, Warm White, Charcoal, Champagne Gold)
  with a shared responsive shell and loading, error, and empty states.
- Better Auth sign-in and organization membership, with public registration
  disabled.
- Persisted workflows across the full application:
  - Dashboard metrics from stored data.
  - CRM accounts, contacts, notes, and account relationships, with tenant
    scoping and audit logging.
  - Sales opportunities with stage, value, probability, and account/division
    links.
  - Follow-ups with completion and overdue handling.
  - Client projects with status, division assignment, and client association.
  - Organization-configured divisions (empty until configured).
  - Reports and CSV export from stored data.
  - Owner/admin membership, invitation, role, and audit-log administration.
  - User profile settings.
- Server-side organization and role checks for protected APIs, tenant-scoped
  database access, bounded request bodies, input validation, safe API errors,
  audit logging, and production security headers.
- A staging-only first-owner bootstrap command; there is no production
  first-owner procedure approved or implemented.
- Better Auth's database-backed authentication rate limiter.
- A public enquiry POST handler that validates the configured OEG organization,
  applies a shared HMAC-based hourly rate limit, suppresses exact concurrent
  duplicates for ten minutes, and writes CRM account, contact, and note records.
  Production schema/configuration and deployed live acceptance remain pending;
  details are in [`docs/production/deployment.md`](./docs/production/deployment.md).

There is no demonstration data. Divisions are empty until configured.

## Database and deployment status

- **Production Neon:** `OEG-Office` project `autumn-paper-57951420`, branch
  `production` (`br-lively-heart-bhhc2fce`). Read-only catalog inspection found
  12 existing `public` tables, with 54 rows only in shared roles/permissions
  configuration; app users, CRM, projects, divisions, and audit logs have zero
  rows at inspection time. There is no `auth` or `drizzle` schema, migration
  ledger, tenant column, or RLS policy. All 12 tables are owned by
  `neondb_owner`. Production already has an `oeg_office_app` login with CRUD
  across all 12 tables and default CRUD grants on future public tables. It is
  distinct from staging's `oeg_app`. The production schema is not ready for the
  current application.
- **Schema comparison:** Existing columns and base keys mostly match Drizzle.
  Production uses numeric(14,2) for client_projects.contract_value while
  Drizzle declares unconstrained numeric; roles.description is text in
  production and unbounded varchar in Drizzle. Production also lacks seven
  tenant columns, two application tables, Better Auth tables, the migration
  ledger, composite tenant constraints, and RLS. See the focused
  [production data reconciliation report](./docs/production/production-data-reconciliation.md).
- **Staging:** the current five migration entries are in the ledger and journal;
  all nine tenant tables have RLS enabled and forced, with four policies each.
  A least-privilege `oeg_app` role is present and was inspected read-only.
- **Baseline verification:** a separate Neon project has the same baseline and
  currently has an `oeg_app` role. Its successful baseline verification is
  structural evidence only, not production readiness.
- **Vercel:** the last recorded inspection found no live production deployment
  and showed the custom domain attached/verified with DNS misconfigured. On
  2026-12-10 public DNS returned NXDOMAIN for the subdomain. Vercel association
  and current CNAME target were not reverified; no DNS or deployment changes
  were made.
- **Recovery:** Neon metadata reports a six-hour history window, no manual
  snapshots, and no snapshot schedule. No backup restore was verified. The
  production branch is not marked protected.
- Production environment-variable values and monitoring configuration were
  not inspected.

## Current release blockers

1. Design and approve a production schema/data reconciliation. The production
   tables have no tenant ownership field; do not assign existing rows without
   trusted evidence. The fresh-install baseline is not an in-place migration
   for these existing tables.
2. Apply the reviewed schema and RLS changes, establish a production migration
   ledger, and verify all nine tenant tables and policies.
3. Decide and implement a safe production first-owner procedure. Choose whether
   to restrict the existing `oeg_office_app` login or create a separate
   production login; review its broad grants and default privileges first. The
   existing `drizzle/runtime-app-role.provisioning.sql` is scoped only to the
   isolated verification branch and must not be run against production.
4. Create/verify the production OEG organization (`slug = 'oeg-office'`) before
   setting `PUBLIC_ENQUIRY_ORGANIZATION_ID`; the production ID is not known and
   must not be guessed.
5. Approve an adequate recovery point and restore rehearsal, then configure
   production secrets, monitoring, Vercel production settings, and the
   custom-domain DNS record.
6. Ensure production reconciliation includes `auth.rate_limits`, verify the
   deployed enquiry rate limit and trusted client-IP header, and complete live
   public endpoint acceptance. The current route uses a shared HMAC-based
   database limit rather than a process-local map.

## Validation record

The latest documented Phase 1 validation on 2026-12-10 completed 90/90 tests
with no skips, lint with exit code 0 (one existing unused-variable warning),
TypeScript with exit code 0, and a production build with exit code 0. Those
checks were not rerun during this launch access review. No migration, database
write, deployment, DNS change, or environment-variable change was performed.

See [`docs/production/release-checklist.md`](./docs/production/release-checklist.md)
for the gates and [`docs/production/database-migrations.md`](./docs/production/database-migrations.md)
for branch-specific migration evidence.
