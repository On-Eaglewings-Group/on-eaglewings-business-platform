# Clean OEG Office development database

## Target pin

This repository-only implementation is pinned to project `autumn-paper-57951420`, branch `br-billowing-hat-bhauot74` (`oeg-office-clean-development-20261224`), database `oeg_office_dev` (database ID `392924`), endpoint `ep-billowing-resonance-bheuduj6`, host `ep-billowing-resonance-bheuduj6.c-10.eu-central-1.aws.neon.tech`, PostgreSQL 18. The endpoint and database were supplied as independently verified facts for this task. PostgreSQL itself cannot prove a Neon branch ID, so the operator must verify project, branch, parent, endpoint and database in the Neon control plane immediately before each direct connection. The exact URL host/database/role are then enforced locally. No Neon operation was performed by this implementation.

## Clean baseline state and ledger

`drizzle/baseline/full-schema-baseline.sql` is a consolidated terminal application schema artifact matching the current definitions represented by migrations `0000` through `0006`; it is not a Drizzle journal migration and contains no `drizzle` ledger creation. It creates 8 `auth` and 14 `public` tables, one public audit identity sequence, 9 tenant-scoped public tables with ENABLE + FORCE RLS and 4 fail-closed policies each. It creates no app records, roles or grants. Its checksum and byte count are pinned by `drizzle/clean-development-manifest.json`.

The earlier baseline header incorrectly said post-0005 and recommended stamping numbered migration rows. Those claims are removed. Applying this flattened schema does **not** prove that any numbered migration file ran. The ledger remains absent after clean initialization. Before any future staged migration, a distinct clean-baseline equivalent-state ledger-adoption procedure must be reviewed, compare the entire installed catalog to the canonical 0000-0006 state and obtain independent approval. It must record the canonical artifact hashes as adopted/equivalent state rather than asserting exact historical source execution. No ledger adoption is implemented or performed here.

The journal migrations `0000`-`0006` are not a clean install chain: `0001` expects existing public tables, `0002` expects accounts/divisions, and later migrations depend on those objects. Do not run them against this empty target. The consolidated baseline is the only current full schema source for the initial clean install.

## Run the guarded initializer

The application URL and operator URL are separate local-only variables:

- `OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL`: local runtime as `oeg_office_dev_app`.
- `OEG_CLEAN_DEVELOPMENT_OPERATOR_DATABASE_URL`: one-time initialization operator as `neondb_owner`; never selected by the application.
- `OEG_CLEAN_DEVELOPMENT_OWNER_BOOTSTRAP=enabled`: explicit local-only switch for the fixed Google owner setup. Omit/clear after initial setup; the code also refuses new user creation once the OEG organization exists.

Both URLs must use the pinned direct hostname and database and `sslmode=verify-full&channel_binding=require`. The password/URL remains in ignored `.env.local`; these values must never be printed or committed. The existing Google client ID/secret and Better Auth secret remain unchanged.

After independently confirming the exact target in Neon Console, the read-only preflight command is:

```powershell
npm run clean-dev:init:dry-run -- --confirm-project-id autumn-paper-57951420 --confirm-branch-id br-billowing-hat-bhauot74 --confirm-branch-name oeg-office-clean-development-20261224 --confirm-database oeg_office_dev --confirm-database-id 392924 --confirm-endpoint-id ep-billowing-resonance-bheuduj6
```

It validates the baseline checksum, explicit target flags, direct owner URL, TLS encryption/certificate/hostname, connected database and role, PostgreSQL major, exact empty user schema state, absence of auth/drizzle schemas and ledger. It issues catalog reads only. It refuses any relation, schema, ledger or unexpected object state. It does not access any other endpoint.

The separately authorized apply command is:

```powershell
npm run clean-dev:init:apply -- --confirm-project-id autumn-paper-57951420 --confirm-branch-id br-billowing-hat-bhauot74 --confirm-branch-name oeg-office-clean-development-20261224 --confirm-database oeg_office_dev --confirm-database-id 392924 --confirm-endpoint-id ep-billowing-resonance-bheuduj6 --confirm-apply CLEAN-DEVELOPMENT-ONLY
```

Apply runs the exact checksum-pinned baseline inside one PostgreSQL transaction, strips only its outer `BEGIN`/`COMMIT` wrapper, reruns the empty precondition in that transaction, checks the post-state, and rolls back on any exception/assertion. Postconditions compare exact schemas, relation/table names, baseline constraint/index/column names, all expected policy names and definitions, RLS enabled+forced on nine tenant tables, the identity sequence, empty application tables, and absence of a Drizzle ledger. Do not run apply until the dry-run output is reviewed and an explicit database-write authorization is given. If the transaction succeeds but post-verification is wrong, do not attempt an inverse DDL script; preserve logs and restore the disposable branch/database from a verified snapshot or create a fresh authorized disposable target.

## Runtime role plan (separate from schema initialization)

The clean target's designated role name is `oeg_office_dev_app`. Its actual existence and attributes are not part of the supplied target facts and must be checked read-only. Do not create it, change its password, membership or grants as part of initialization. A separately approved least-privilege setup should require an existing LOGIN role with no superuser, CREATEDB, CREATEROLE, replication, BYPASSRLS, memberships or protected-object ownership. Grant only database CONNECT and `USAGE` on `auth`/`public`; CRUD on the eight Better Auth tables and the eight operational tenant tables; SELECT on `app_users`, `roles`, `permissions`, and `role_permissions`; SELECT/INSERT on `audit_logs`; and USAGE on `public.audit_logs_id_seq`. No TRUNCATE, REFERENCES, TRIGGER, grant option, schema CREATE, sequence UPDATE, or `user_roles` access is required by current application source. Do not add default privileges; future tables require an explicit review. `scripts/clean-development-runtime-policy.mjs` encodes the role and effective-privilege contract for tests. The initialization runner does not grant permissions.

FORCE RLS ensures the runtime role is subject to policies even if it later owns a table; the planned role must not own tables and must not BYPASSRLS. The application sets `app.current_organization_id` transaction-locally only after Better Auth membership checks. As with PostgreSQL custom GUC policies generally, a holder of the runtime credential can set a different GUC using arbitrary SQL, so the application authorization boundary still includes protection of that credential and the server-side tenant-context code; RLS is defense in depth, not proof against a compromised app process.

## Google-first owner provisioning

With the exact local flag enabled, Better Auth permits creation only when Google returns the verified fixed OEG owner email, the generated user ID is the existing `OEG_OWNER.id`, the clean runtime URL is valid, and `oeg-office` organization has not already been created. Password signup remains disabled. After Google returns to the OAuth completion page, a same-origin authenticated POST calls Better Auth's organization API. It creates the organization once and relies on Better Auth to create the owner membership. It accepts an existing organization only if it has exactly the single fixed owner membership; it refuses partial or mixed states. Once the organization exists the auth user-create hook closes this onboarding path. No direct password-hash or membership SQL is used. A local sign-in still requires Google OAuth to have a registered callback `http://localhost:3000/api/auth/callback/google` and valid existing OAuth configuration.

## Local cutover and rollback

After a separately authorized schema initialization and runtime-role approval, put only the clean runtime URL in `OEG_CLEAN_DEVELOPMENT_APP_DATABASE_URL`, preserving all existing `.env.local` values. Restart Next.js and verify auth tables, exact owner ID/email, `oeg-office` slug, one owner membership, and RLS-backed workflows. Keep the previous runtime URL privately available for rollback. Rollback is changing the local variable back and restarting the process; it does not drop the clean database or alter another branch. Never point Preview or Production at this clean target.

## Current status

Repository implementation and fixture tests are local only. No clean baseline SQL was executed, no role/grant was created or changed, no owner/organization/membership/session was created, and no ledger was created. No direct operator URL is available in this task context. The Neon MCP connector is read-only and cannot apply the baseline. The next safe operation is the guarded dry-run through an authorized local process with the operator URL securely present; the first write still requires separate explicit authorization. The inherited Stage A adoption path remains unchanged and is not replaced by this clean path.
