# Database Migration Guide

## Configuration

`drizzle.config.ts` is intentionally restricted to the Better Auth schema:

- `schema: ["./src/db/auth-schema.ts"]`
- `schemaFilter: ["auth"]`

It reads only `OEG_STAGING_DATABASE_URL` (never `DATABASE_URL`) and requires the
approved Neon staging hostname, database `neondb`, and `sslmode=require`. Do not
use this configuration to generate business-schema migrations: it excludes the
`public` business tables.

## Migration inventory and reconciliation status (0000–0004)

Hashes are SHA-256 of the file bytes (Drizzle's `hash` is the SHA-256 of the
entire `.sql` file). The staging ledger and journal are now consistent: `0002`,
`0003`, and `0004` were registered in `drizzle.__drizzle_migrations` and the
journal **without** re-running their SQL, and `0002`/`0003`/`0004` are applied
on staging.

| File | SHA-256 | Schema | Journal (`_journal.json`) | Staging ledger | Schema evidence | Recommendation | Risk |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `0000_common_gauntlet.sql` | `1bc233a0…91991` | `auth` | idx 0, when `1796237554678` | applied | `auth.*` tables exist | Keep as-is | low |
| `0001_organization_scope.sql` | `7c6e6a9f…ea1a` | `public` | idx 1, when `1796250454966` | applied | seven business tables have `organization_id` + constraints | Keep as-is | low |
| `0002_opportunities_and_follow_ups.sql` | `af8a574b…e4a7` | `public` | idx 2, when `1796250600000` | recorded | `opportunities` and `follow_ups` exist in staging | Registered; do **not** re-run | low |
| `0003_auth_rate_limits.sql` | `00a2bcf6…36f9` | `auth` | idx 3, when `1796251200000` | recorded | `auth.rate_limits` exists in staging | Registered; do **not** re-run | low |
| `0004_rls_tenant_isolation.sql` | `4af0fce2…cae53` | `public` | idx 4, when `1796251800000` | applied | all 9 tables ENABLE+FORCE RLS, 4 policies each | Applied on staging; apply to production via a reviewed procedure | medium |

## Statement-level analysis of `0002` and `0003`

Both files are written with `CREATE TABLE IF NOT EXISTS` and
`CREATE INDEX IF NOT EXISTS`, so every statement is already satisfied by the
live staging schema; re-running them is a no-op but is explicitly not required.

`0002_opportunities_and_follow_ups.sql`

| Statement | Status | Evidence |
| --- | --- | --- |
| `CREATE TABLE IF NOT EXISTS public.opportunities` (+ its inline checks, unique, composite FKs) | Applied | table present in staging |
| `CREATE INDEX IF NOT EXISTS opportunities_organization_id_index / _account_id_index / _division_id_index` | Presumed applied (created with the table) | table present; per-index catalog check pending |
| `CREATE TABLE IF NOT EXISTS public.follow_ups` (+ its inline checks, unique, composite FK) | Applied | table present in staging |
| `CREATE INDEX IF NOT EXISTS follow_ups_organization_id_index / _account_id_index` | Presumed applied | table present; per-index catalog check pending |

`0003_auth_rate_limits.sql`

| Statement | Status | Evidence |
| --- | --- | --- |
| `CREATE TABLE IF NOT EXISTS auth.rate_limits` (+ unique key on `key`) | Applied | table present in staging |

Nothing is missing and nothing differs at the table level. The only gap is
bookkeeping: neither file is registered in the journal nor recorded in the
ledger. A read-only catalog check (`pg_indexes`, `pg_constraint`) can confirm the
per-index detail before final sign-off; it is not required to register the files,
because the statements are already idempotent.

## Journal repair and safe timestamp / index sequencing

The journal and the ledger must be made consistent **without** re-running the
already-applied SQL. The migrator only applies a journal entry when the largest
recorded `created_at` is strictly less than the entry's `when`, so recording the
matching ledger rows makes `drizzle-kit migrate` a no-op for `0002`/`0003`.

Proposed journal entries (insert after idx 1, strict `when` ordering):

| idx | tag | when |
| --- | --- | --- |
| 2 | `0002_opportunities_and_follow_ups` | `1796250600000` |
| 3 | `0003_auth_rate_limits` | `1796251200000` |
| 4 | `0004_rls_tenant_isolation` (when approved) | `1796251800000` |

Exact journal entries to append:

```json
{ "idx": 2, "version": "7", "when": 1796250600000, "tag": "0002_opportunities_and_follow_ups", "breakpoints": true },
{ "idx": 3, "version": "7", "when": 1796251200000, "tag": "0003_auth_rate_limits", "breakpoints": true }
```

Matching ledger rows (run only after approval; uses the file hashes above and
does not execute any migration SQL):

```sql
INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES
  ('af8a574bbb506c7902c1657e30a064245d6f8ada2b0e25f5bda75fd44fa7e4a7', 1796250600000),
  ('00a2bcf69198b7b5895526d17992b6ff1708d61995f71291656e6d31946e36f9', 1796251200000);
```

### Hazard 1 — generated timestamps are earlier than the journal

`drizzle-kit generate` stamps each new entry with `Date.now()`, which is roughly
`1.76 × 10¹²` today — **less** than the existing journal values
(`1.796 × 10¹²`). Because the migrator's gate is `lastCreatedAt < entry.when`,
a freshly generated migration would be skipped. After any future `generate`,
manually raise the new entry's `when` above the current maximum (journal and
ledger), keeping index order.

### Hazard 2 — index sequencing vs. the RLS draft

`drizzle-kit generate` derives the next file index from `journal.entries.length`.
With only two entries it would mint `0002_*`, colliding with the existing
`0002` file. Registering `0002`/`0003` (idx 2/3) makes the next generated index
`0004`. Because the RLS migration is intended to be the next real migration and
already uses the `0004` prefix, promote the draft to
`0004_rls_tenant_isolation.sql` and add journal idx 4 — do not let `generate`
mint a competing `0004`.

### Hazard 3 — snapshot chain is incomplete

Snapshots exist only for `0000` and `0001`; `0002_snapshot.json` and
`0003_snapshot.json` are absent, so `drizzle-kit generate` would diff the live
schema against the `0001` snapshot and re-emit `CREATE TABLE "opportunities"`
(without `IF NOT EXISTS`) and `auth.rate_limits`. Until the snapshot chain is
rebuilt, hand-author migrations (as `0000`–`0004` already are) and do not rely on
`generate`. Rebuilding snapshots is a separate, reviewed task.

### Do not

- Do not re-run `0002`/`0003` SQL merely because they are missing from the
  ledger.
- Do not add journal entries without the matching ledger rows (or vice versa).
- Do not run `drizzle-kit migrate` against staging or production without
  approval.

## Rules for any migration

1. Generate offline; never treat generated output as proof of live equivalence.
2. Read every statement and remove anything unrelated or destructive.
3. Confirm compatibility with existing rows (especially nullable
   `organization_id` and the `NOT VALID` checks).
4. Keep the journal `when` values strictly increasing and above the largest
   ledger `created_at`.
5. Document the purpose, risk, and reverse.
6. Do not execute against any database — staging or production — without
   explicit approval. Review `docs/production/rollback.md` first.

## Legacy rows and nullability

The seven `organization_id` columns stay nullable. Do not validate the
`NOT VALID` checks or add `NOT NULL` until every legacy row has verified
ownership established from trusted evidence. Do not invent owners and do not
expose legacy rows through tenant APIs in the meantime.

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
idempotent file that reproduces the exact **current** (post-`0004`) end state:

- `CREATE SCHEMA IF NOT EXISTS auth` and the eight Better Auth tables with
  guarded foreign keys and indexes;
- the fourteen `public` tables in foreign-key dependency order, with every
  check, unique, index and composite tenant foreign key;
- the seven `CHECK (organization_id IS NOT NULL) NOT VALID` constraints, added
  via a guarded `ALTER` so the live semantics match exactly;
- row-level security (`ENABLE` + `FORCE` + four policies per table) on the nine
  tenant tables, mirroring `0004`.

Design constraints honoured:

- It lives under `drizzle/baseline/` and is **not** referenced by
  `drizzle/meta/_journal.json`, so `drizzle-kit migrate` never reads or applies
  it. The committed migration history and the `drizzle.__drizzle_migrations`
  ledger are untouched and remain the source of truth.
- Every statement is idempotent and the file contains **no** `DROP TABLE`,
  `TRUNCATE`, `DELETE` or `ALTER COLUMN`. Applying it where the objects already
  exist is a no-op.
- It is never applied to the existing staging or production database.

### Rollback strategy

The baseline only creates objects. There is **no in-place, data-preserving
rollback** — reversing a full-schema create means dropping the database (for a
fresh install) or explicitly dropping the created objects. Never run such a
rollback against staging or production. The rollback for the normal migration
chain is unchanged (see `docs/production/rollback.md`).

## Fresh-install verification

**Environment limitation.** This working environment has no local PostgreSQL,
no `psql` and no container runtime, so an isolated test database could not be
provisioned within the available free resources. Per the Phase 1A constraints
(never run migrations against staging as an experiment), the baseline was
**not** applied anywhere. Verification was therefore performed without writes:

1. **Repository fidelity** — every column, constraint, index, foreign key and
   RLS policy in the baseline was reconciled against `src/db/schema.ts`,
   `src/db/auth-schema.ts` and the effects of `0000`–`0004`.
2. **Live-schema reconciliation** — a read-only inspection of the approved
   staging database (`scripts/inspect-schema.mjs`, `SELECT`-only against
   `information_schema` / `pg_catalog`) confirmed the 22 tables (8 `auth` + 14
   `public`), the tenant constraints, and the nine RLS tables with four
   policies each.
3. **Static safety checks** — an automated test asserts the baseline is absent
   from the journal, creates all 22 tables, applies RLS to the nine tenant
   tables, and contains no destructive statement
   (`scripts/migration-reproducibility.test.mjs`).

To complete end-to-end verification once an isolated PostgreSQL database is
available (free tier, local install or ephemeral container):

```text
1. Create an empty database and a privileged administrator role.
2. Apply drizzle/baseline/full-schema-baseline.sql once.
3. Stamp drizzle.__drizzle_migrations with the 0000-0004 hash/created_at rows
   so the ledger matches meta/_journal.json.
4. Run the read-only verification:  node scripts/inspect-schema.mjs (pointed at
   the isolated database via an isolated env var).
5. Confirm 22 tables, 9 RLS tables x 4 policies, and then `drizzle-kit migrate`
   is a no-op.
```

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
tree, or the existing application security architecture. No `oeg_app` runtime
role was provisioned on the verification branch. Git reference at execution:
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

## Recovery procedure (disaster recovery into a fresh database)

```text
1. Provision a new, empty PostgreSQL database and an administrator role.
2. Apply drizzle/baseline/full-schema-baseline.sql (idempotent full schema).
3. Restore the data from the latest backup (pg_dump/pg_restore or Neon branch).
4. Stamp drizzle.__drizzle_migrations with the 0000-0004 rows (hash + when) so
   the ledger matches meta/_journal.json; do not re-run 0002-0004 SQL.
5. Provision the least-privilege runtime role with
   drizzle/runtime-app-role.provisioning.sql.
6. Verify read-only with scripts/inspect-schema.mjs and scripts/verify-readiness.mjs.
```

Do not point an application or the migrator at the recovered database until
steps 4-6 pass.

