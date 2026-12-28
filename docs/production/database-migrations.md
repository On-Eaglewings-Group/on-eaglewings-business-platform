# Database Migration Guide

## Current branch status (read-only inspection, 9 December 2026)

The local journal `drizzle/meta/_journal.json` contains the ordered entries
`0000` through `0004`. The OEG Office staging branch
(`br-summer-band-bh2cgd1q`) and the separate baseline-verification
project/branch currently have the matching five migration ledger rows. Their
schema inventory includes eight `auth` tables, fourteen `public` tables, and
the `drizzle` ledger; all nine tenant tables have RLS enabled and forced, with
four policies each.

The actual production target is Neon project `OEG-Office`
(`autumn-paper-57951420`), branch `production`
(`br-lively-heart-bhhc2fce`), database `neondb`. Its read-only catalog currently
has twelve `public` tables and no `auth` schema, `drizzle` schema, migration
ledger, `organization_id` columns, or RLS policies. Those existing public
tables are owned by `neondb_owner`. Production has an `oeg_office_app` login,
not the `oeg_app` role used by staging and verification. The production login
currently has CRUD grants on all 12 public tables and broad default grants for
new public tables and sequences. Its schema is not ready for the current
application.

The latest aggregate count found 54 rows in roles, permissions, and
role_permissions; app_users, audit logs, CRM, projects, and divisions were
empty. Column definitions and base constraints mostly match Drizzle. The known
type differences are client_projects.contract_value (production numeric(14,2),
Drizzle unconstrained numeric) and roles.description (production text, Drizzle
unbounded varchar). See
[`production-data-reconciliation.md`](production-data-reconciliation.md) for
the complete inventory and proposed additive reconciliation.

| Migration | Staging | Isolated verification | Production |
| --- | --- | --- | --- |
| `0000_common_gauntlet.sql` | Applied; ledger row present | Applied; ledger row present | No auth schema or ledger; not applied |
| `0001_organization_scope.sql` | Applied; ledger row present | Applied; ledger row present | Existing tables lack organization columns; not applied |
| `0002_opportunities_and_follow_ups.sql` | Applied; ledger row present | Applied; ledger row present | `opportunities` / `follow_ups` absent; not applied |
| `0003_auth_rate_limits.sql` | Applied; ledger row present | Applied; ledger row present | No auth schema; not applied |
| `0004_rls_tenant_isolation.sql` | Applied; ledger row present | Applied; ledger row present | RLS disabled; no policies; not applied |

On staging and verification, each ledger hash and `created_at` matches the
local migration file and journal. The journal entries are indices 0–4 with
strictly increasing timestamps. There is no journal/ledger gap on those two
branches. Production has no `drizzle.__drizzle_migrations` table, so migration
history cannot be inferred or stamped from production evidence.

## Production migration restriction

Do not apply `0000`–`0004` or `drizzle/baseline/full-schema-baseline.sql`
blindly to the current production branch. The existing base columns and
constraints have been inspected and mostly match
the Drizzle schema. Tenant columns/relationships, auth structures, opportunities,
follow_ups, the ledger, and RLS are missing. The contract_value precision and
roles.description type differences need explicit decisions.
`CREATE TABLE IF NOT EXISTS` in the fresh-install baseline will skip
already existing tables and does not add missing tenant columns. It is not an
in-place migration or a production repair plan.

Before any production DDL, inspect and map the existing production rows using
trusted business evidence, design a reviewed data-preserving migration, decide
how ambiguous/unattributed rows are handled, and record a recoverable restore
point. Do not invent an organization or assign rows arbitrarily. Review
[`rollback.md`](rollback.md). No migration or production write was performed
for this documentation update.

`drizzle.config.ts` is restricted to the Better Auth `auth` schema and the
approved staging connection; it must not be used to generate or apply
production migrations. The baseline verification report below proves only that
the baseline can build a clean isolated database. It does not prove production
readiness or safe in-place reconciliation.

## Migration files and intended effects

| File | Intended effect | Production note |
| --- | --- | --- |
| `0000_common_gauntlet.sql` | Creates the Better Auth `auth` schema and its seven core tables. The Drizzle runner separately manages its migration ledger. | `auth` is absent on production, but this alone does not make the whole chain safe. |
| `0001_organization_scope.sql` | Adds organization scope, checks, composite keys, and indexes to seven existing business tables. | Requires review against the current production table definitions and existing rows. |
| `0002_opportunities_and_follow_ups.sql` | Creates `opportunities` and `follow_ups`. | Both tables are absent on production. |
| `0003_auth_rate_limits.sql` | Creates Better Auth's shared `auth.rate_limits` table. | `auth` is absent on production. |
| `0004_rls_tenant_isolation.sql` | Enables and forces RLS on nine tenant tables and creates four policies per table. | Production has no `organization_id` columns or policies; do not apply before schema/data reconciliation. |

## Role provisioning scope

`drizzle/runtime-app-role.provisioning.sql` is explicitly scoped to the isolated
verification project `OEG-Office-Baseline-Verification`
(`small-block-61619058`), branch `baseline-verify-20261208`
(`br-spring-leaf-bgirsia0`). Do not run it against staging or production.

Read-only inspection currently finds `oeg_app` on staging and the isolated
verification branch. On both, it is a login role without superuser,
`BYPASSRLS`, database-creation, or role-creation rights; it owns no relations
and has no `drizzle` schema access. Its effective grants were inspected on the
verification branch. The current SQL file's scope is verification-only; the
provisioning method/timing of the staging role was not independently established
in this review. Production has a differently named `oeg_office_app` login.
That production role has CRUD on all 12 current public tables and receives
future table/sequence grants through default ACLs for objects created by
`neondb_owner`. It is not yet approved as the application's production role.

A separate production role script is present at
`drizzle/runtime-app-role.production.provisioning.sql`, but it models creation
of a new `oeg_app` role and does not reconcile `oeg_office_app` or the current
default ACLs. It is not ready to execute and has not been run. The owner must
choose whether to restrict the existing login or prepare a separate one.
PostgreSQL cannot verify a Neon project/branch ID; any future operator must
independently confirm the target in the Neon control plane.

## Migration rules

1. Inspect the exact target branch and its data before planning DDL.
2. Design production changes as explicit reviewed migrations; do not use the
   fresh-install baseline to patch existing tables.
3. Verify every statement, constraint, backfill, policy, and effective role
   privilege against the intended production state.
4. Keep journal indices and timestamps ordered, and keep the production ledger
   consistent with the exact migration files that were actually applied.
5. Separate migration credentials from application runtime credentials. Never
   grant the runtime role access to the `drizzle` migration schema.
6. Do not execute any production migration or role provisioning without an
   approved change and recovery plan.

## Legacy rows and nullability

On staging and the verification baseline, seven pre-existing business tables
have nullable `organization_id` columns with `CHECK (organization_id IS NOT
NULL) NOT VALID` constraints. Do not validate those checks or add `NOT NULL`
until every existing row has verified ownership established from trusted
evidence. Do not invent owners or expose unattributed rows through tenant APIs.
Production is in an earlier schema state: its existing tables have no
`organization_id` columns. The latest aggregate inspection found zero rows in
the seven existing tenant tables, but counts must be repeated during the change
window. Do not infer from this snapshot that another database or system has no
company data.

## Migration-provenance gap (Phase 1A finding)

A read-only comparison of the repository, the committed journal and the live
staging schema established the following:

- `0000_common_gauntlet.sql` is the only migration that `CREATE`s the `auth`
  schema and its eight Better Auth tables.
- `0002` and `0003` `CREATE` `public.opportunities`, `public.follow_ups` and
  `auth.rate_limits`.
- `0001_organization_scope.sql` only `ALTER`s business tables (adds
  `organization_id`, `NOT VALID` checks, uniques, composite FKs, indexes) and
  assumes those tables **already exist**.
- `0004_rls_tenant_isolation.sql` only enables row-level security on nine
  tables that also already exist.

Consequently, twelve base `public` tables are **never created by a committed
migration**:

```
app_users, divisions, roles, permissions, crm_accounts, crm_contacts,
crm_notes, crm_account_relationships, client_projects, audit_logs,
role_permissions, user_roles
```

They exist in staging (verified read-only) and are declared in
`src/db/schema.ts`, but a brand-new empty database **cannot be reconstructed
from the repository alone**. `drizzle.config.ts` cannot help: it is restricted
to `src/db/auth-schema.ts` / `schemaFilter: ["auth"]` and never manages the
`public` schema.

## Reproducible baseline (fresh install / disaster recovery)

`drizzle/baseline/full-schema-baseline.sql` supplies the missing DDL as one
consolidated clean-install artifact matching the current application schema,
including the definitions represented by `0000` through `0006`:

- `CREATE SCHEMA IF NOT EXISTS auth` and the eight Better Auth tables with
  guarded foreign keys and indexes;
- the fourteen `public` tables in foreign-key dependency order, with every
  check, unique, index and composite tenant foreign key;
- the seven `CHECK (organization_id IS NOT NULL) NOT VALID` constraints, added
  via a guarded `ALTER` so the live semantics match exactly;
- row-level security (`ENABLE` + `FORCE` + four policies per table) on the nine
  tenant tables, mirroring `0004`.
- actual project expense (`actual_expense`) represented by `0006`.

Design constraints honoured:

- It lives under `drizzle/baseline/` and is **not** referenced by
  `drizzle/meta/_journal.json`, so `drizzle-kit migrate` never reads or applies
  it. The committed migration history and the `drizzle.__drizzle_migrations`
  ledger are untouched and remain the source of truth.
- Applying the flattened baseline does not prove any numbered migration ran.
  It does not create `drizzle.__drizzle_migrations`; the ledger must remain
  absent until a separate clean-baseline equivalent-state adoption procedure
  is reviewed, independently verified, and explicitly approved.
- The file contains **no** `DROP TABLE`, `TRUNCATE`, `DELETE` or `ALTER COLUMN`.
  It is intended for an empty database or one matching this baseline. Its
  `CREATE TABLE IF NOT EXISTS` statements skip existing tables; it does not add
  missing columns to them and is not a reconciliation migration. Operational
  runners must require a proven-empty target rather than rely on that
  idempotency against a partial schema.
- It is never applied to the existing staging or production database.

### Rollback strategy

The baseline only creates objects. There is **no in-place, data-preserving
rollback** — reversing a full-schema create means dropping the database (for a
fresh install) or explicitly dropping the created objects. Never run such a
rollback against staging or production. The rollback for the normal migration
chain is unchanged (see `docs/production/rollback.md`).

## Baseline verification history

### Phase 1A initial report (historical)

Before Phase H, the available environment had no local PostgreSQL, `psql`, or
container runtime. At that stage the baseline was not applied and review was
read-only/static. Phase H later resolved this limitation through an isolated
Neon verification database, as detailed below. Do not follow the former
Phase 1A proposal to use staging-restricted inspection scripts against a
recovery or production target.
### End-to-end verification — completed 8 December 2026 (Phase H)

The environment limitation described above is now **resolved**: the isolated
PostgreSQL database was provisioned as a dedicated free-tier Neon verification
project, and the full baseline verification (apply, ledger stamping, structural
checks, idempotency) was executed end-to-end. The record below is the
authoritative result. The `drizzle-kit migrate` no-op step remains intentionally
skipped (the staging-restricted `drizzle.config.ts` cannot target the
verification endpoint); the ledger query below is the equivalent evidence.

#### Verification environment

- Neon project: `OEG-Office-Baseline-Verification` (ID `small-block-61619058`),
  a separate, isolated verification project — **not** the production or staging
  environment.
- Verification branch: `baseline-verify-20261208` (ID `br-spring-leaf-bgirsia0`),
  parent branch `baseline-root` (ID `br-polished-cloud-bg2t60p5`).
- PostgreSQL 18, database `neondb`.
- Branch identity, parentage and endpoint were confirmed through the Neon
  control plane — not inferred from hostnames.

#### Preflight

- Project and branch identity re-confirmed via control-plane metadata.
- The freshly rotated owner credential was used; it was retrieved into the
  process environment per connection and never printed, saved or echoed.
- A host gate explicitly rejected the OEG-Office staging endpoints and the
  legacy `db-autumn-paper` endpoint before any connection.
- The database was confirmed empty before application: zero non-system tables,
  sequences, views, functions and RLS policies; no `drizzle` schema; only the
  `plpgsql` extension was present.

#### Baseline application

- The exact committed file `drizzle/baseline/full-schema-baseline.sql` was
  verified before use by its full SHA-256:
  `6b89023d8b0f5a039a915f3993a40c6cea675e5751d6383c800966029cc4131d`.
- The baseline was applied as **one transaction** (the file's own
  `BEGIN; … COMMIT;` boundaries respected) and committed successfully with
  zero schema-application errors.

#### Migration ledger

All five migration records were stamped in one transaction after a zero-row
pre-check, in the existing `drizzle.__drizzle_migrations` format
(`id SERIAL PRIMARY KEY, hash text, created_at bigint`):

| Migration | SHA-256 | Journal timestamp |
|---|---|---:|
| 0000 | `1bc233a0ed1f9489c4fe0e3b57d4d450812fb228df973ba13047614e0fd91991` | `1796237554678` |
| 0001 | `7c6e6a9f56c714ea8f865b8bafc4ce47f4e46c22232daed5a0d57dc4f491ea1a` | `1796250454966` |
| 0002 | `af8a574bbb506c7902c1657e30a064245d6f8ada2b0e25f5bda75fd44fa7e4a7` | `1796250600000` |
| 0003 | `00a2bcf69198b7b5895526d17992b6ff1708d61995f71291656e6d31946e36f9` | `1796251200000` |
| 0004 | `4af0fce217be10d59681bf20d511c92a924d3e8bff8839eebfa7802da28cae53` | `1796251800000` |

Post-verification results: five rows present; five unique hashes; every hash
matches its migration file; every timestamp matches `drizzle/meta/_journal.json`;
timestamps strictly increase; no unexpected hashes.

#### Structural verification — 18 checks passed, zero failed

Verified against the actual database (not merely table counts): table
inventory (22: 8 `auth` + 14 `public`), per-table column counts (187 total:
129 public + 58 auth), `organization_id` structure, `audit_logs.id` identity
generation, `timestamptz` timestamps, primary keys, foreign keys, composite
tenant foreign keys, unique constraints, check-constraint census, NOT VALID
status, index definitions, partial unique indexes, RLS enablement, FORCE RLS,
policy definitions, and tenant-GUC fail-closed expressions.

Two design facts the checks initially mis-expected, corrected in the
verification scripts (the database schema was **not** modified to accommodate
the checks):

- **Nine** public tenant tables carry `organization_id`, not fourteen.
- **Nine** `organization_id_required_check` constraints exist: the seven
  legacy `NOT VALID` constraints, plus two *validated* constraints on
  `opportunities` and `follow_ups` (whose `organization_id` is `NOT NULL` by
  design).

`drizzle.__drizzle_migrations` is the expected ledger table; schemas present
are `auth`, `public` and `drizzle` only, with no unexpected objects.

#### Idempotency

The exact same baseline file was applied a second time to the populated
verification database: no errors, no duplicate-object failures, and every
structural count identical. The final structural verification passed again:
**18/18**. Final counts:

| Structure | Count |
|---|---:|
| Tables | 22 |
| Foreign keys | 40 |
| Check constraints | 33 |
| Unique constraints | 12 |
| Primary keys | 22 |
| RLS policies | 36 |
| Indexes | 65 |
| Migration ledger rows | 5 |

The 65 index count includes the 31 explicitly created indexes **plus** the
indexes that PostgreSQL associates with primary-key and unique constraints.
It is not the same measurement as the 31 explicit `CREATE INDEX` statements
and must not be compared with that figure.

#### Deviations and observations

1. Two verification-script expectation corrections were required (documented
   above); neither required a schema change.
2. The first ledger monotonicity post-check raised an SQL
   aggregate/window-function error; a corrected read-only verification query
   was run and passed. The records were **not** stamped a second time.
3. Transient DNS/Neon API instability occurred during preflight and was
   resolved through retries; no result was affected.
4. An informational `pg` SSL warning appeared (Node 24 treats
   `sslmode=require` as `verify-full`); no database failure resulted.

#### Systems confirmed untouched

Phase H did not modify the production database, the staging database, the
legacy database endpoint, application source files, Git history or the working
tree, or the existing application security architecture. At the end of Phase H
no `oeg_app` runtime role had been provisioned on the verification branch. Git reference at execution:
HEAD `88ca39d` on `transfer/complete-project`, tracked working tree clean.

#### Conclusion and limitations

Phase H successfully demonstrated that the committed baseline can be applied
to a clean, isolated PostgreSQL 18 verification database, that the five
migration ledger entries can be verified, and that reapplying the baseline is
idempotent with the expected structural state preserved.

It does **not** establish: production database readiness; runtime-role
provisioning or permissions; application connectivity using `oeg_app`;
authenticated application acceptance; cross-tenant isolation under live
application traffic; or production migration or reconciliation safety.

The verification project and branch remain preserved for review.

#### Current role status after Phase H

A later read-only inspection found `oeg_app` present on both staging and the
verification branch. On the verification branch its current attributes and
grants match the least-privilege intent of the verification-only SQL file; it
owns no relations and has no `drizzle` schema access. The Phase H statement
above records the historical state at that phase and is not the current role
status. Production still has no role named `oeg_app`; the later read-only
production inspection found `oeg_office_app` with broad CRUD and default grants.
This production role was not provisioned by the verification-only script.

## Recovery procedure (disaster recovery into a fresh database)

```text
1. Provision a new, empty PostgreSQL database and independently verify its
   exact target identity and recovery point.
2. Apply the checksum-pinned clean baseline only through a separately reviewed,
   transaction-wrapped, empty-target runner.
3. Restore data only from a verified backup whose schema version and ownership
   semantics match the installed baseline; otherwise stop for an explicit
   data-migration plan.
4. Do not invent Drizzle ledger rows. Before any later staged migration, use a
   separately reviewed clean-baseline equivalent-state ledger-adoption
   procedure with full catalog comparison and independent approval.
5. Create and review a target-specific least-privilege runtime-role script for
   the recovered target. Do not reuse
   `drizzle/runtime-app-role.provisioning.sql`; it is restricted to the
   isolated verification branch, and the production-specific script is bound
   to the OEG Office production branch only.
6. Use an approved, target-specific read-only catalog review to verify the restored schema and role. `scripts/inspect-schema.mjs` is staging-only, and `scripts/verify-readiness.mjs` checks table presence but does not verify tenant isolation, policies, or grants; do not use either as production sign-off.
```

Do not point an application or the migrator at the recovered database until
steps 4-6 pass.
