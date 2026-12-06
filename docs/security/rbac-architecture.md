# RBAC architecture (Phase 1A decision)

## Two permission approaches existed

| Approach | Where it lives | Used for live authorisation? |
| --- | --- | --- |
| Better Auth organisation membership roles | `auth.members.role` = `owner` / `admin` / `member` | **Yes — this is the only live mechanism** |
| Legacy RBAC tables | `public.roles`, `public.permissions`, `public.role_permissions`, `public.user_roles` | **No** — displayed read-only in Administration, never consulted for access control |

### Live mechanism (enforced)

`requireActiveOrganization(headers, minimumRole)` in
`src/lib/auth/organization-access.ts` is the single authorisation entry point:

1. resolves the Better Auth session and requires an active organisation;
2. reads the caller's `auth.members.role` for that organisation;
3. rejects a missing/invalid membership (fail closed, 403);
4. enforces a minimum role by rank (`member` 1 < `admin` 2 < `owner` 3).

Every protected API route calls it (most at the default `member`; `/api/admin`,
`/api/divisions` writes require `admin`), and existing tests assert this
(`scripts/api-authorization.test.mjs`, `scripts/tenant-isolation.test.mjs`).

### Dormant tables (not used)

`roles`, `permissions`, `role_permissions`, `user_roles` are **global** (no
`organization_id`, no row-level security). `user_roles` links `app_users` to
`roles`. No application code inserts into or updates them, and no
authorisation decision reads them. `GET /api/admin` selects them purely to
render the Administration screen; that is the only usage.

## Decision

1. **Better Auth organisation membership is the authoritative source of
   organisation membership and broad membership authority** (`owner` / `admin`
   / `member`). No second, competing membership model is introduced.
2. **The dormant `roles` / `permissions` / `role_permissions` / `user_roles`
   tables are retained, not repurposed, and not used for authorisation.** They
   are neither dropped nor rewritten in Phase 1A; any future change to them must
   carry a documented compatibility and data-preservation plan. They are not
   removed because (a) dropping tables is destructive and out of Phase 1A
   scope, (b) the Administration screen still reads them, and (c) they are a
   candidate substrate for the fine-grained model below.
3. **No competing permission system is added in Phase 1A.** Only a guard test
   is added so the two systems cannot silently diverge.

## Target unified model (proposed — separate approved migration)

Fine-grained permissions must eventually support tenant, division and
record-level restrictions, with platform-owner authority kept separate from
tenant permissions, and restricted external-collaborator access to specific
records. Proposed direction (design only; **not implemented**):

- **Organisation membership** stays in `auth.members` (Better Auth) — keeps
  sign-in, invitations and broad role checks unchanged.
- **Permission grants** live in tenant-scoped tables carrying
  `organization_id` (so the existing RLS framework applies), e.g. a grant of
  `(subject, permission_key, scope, scope_id)`. This replaces the dormant
  global `role_permissions`/`user_roles` model with an organisation-scoped one.
- **Scope** distinguishes whole-tenant, division and individual-record grants so
  external collaborators can be limited to assigned records.
- **Platform-owner authority** is expressed outside tenant permissions (a
  platform-level role) so it is never granted through a tenant membership.

Migration-safety requirements for that future work:

- Backfill grants from the current membership role; never read the dormant
  tables as the source of truth.
- Keep `roles`/`permissions`/`role_permissions`/`user_roles` intact until every
  consumer and every row has been migrated and verified.
- Introduce new tables additively (new migrations with matching journal/ledger
  entries); do not repurpose the existing ones in place.

## Implementation status in Phase 1A

- **Implemented:** documentation (this file) and a static guard test
  (`scripts/rbac-architecture.test.mjs`) asserting that live authorisation uses
  `auth.members.role` and that the dormant tables are not consulted for
  authorisation decisions.
- **Proposed, not applied:** the tenant-scoped fine-grained permission model
  and the platform-owner separation. These require a separate approved
  migration and are out of Phase 1A scope.
- **Blocked / requires approval:** any change that drops, repurposes or
  rewrites the dormant `public` RBAC tables, or that touches existing
  membership data.
