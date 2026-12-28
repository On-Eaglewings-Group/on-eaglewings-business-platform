import { createHash } from "node:crypto";
import { checkServerIdentity } from "node:tls";

export const STAGING_TARGET_PROFILES = Object.freeze({
  original: Object.freeze({
  projectId: "autumn-paper-57951420",
  branchId: "br-purple-silence-bhexzvvh",
  branchName: "oeg-office-reconciliation-rehearsal-20261216",
  parentBranchId: "br-lively-heart-bhhc2fce",
  endpointId: "ep-solitary-dew-bhcvubip",
  hostname: "ep-solitary-dew-bhcvubip.c-10.eu-central-1.aws.neon.tech",
  database: "neondb",
  }),
  "dashboard-schema-rehearsal": Object.freeze({
    projectId: "autumn-paper-57951420",
    branchId: "br-fragrant-hill-bhe90l7n",
    branchName: "oeg-office-dashboard-schema-rehearsal-20261224",
    parentBranchId: "br-purple-silence-bhexzvvh",
    endpointId: "ep-delicate-art-bhos8ibj",
    hostname: "ep-delicate-art-bhos8ibj.c-10.eu-central-1.aws.neon.tech",
    database: "neondb",
    parentLsn: "0/251A0A8",
    parentTimestamp: "2026-12-24T20:04:41Z",
    expectedOwnerSessions: 3,
  }),
});

export const selectedTargetProfile = process.env.OEG_STAGING_TARGET_PROFILE ?? "original";
export const STAGING_TARGET = STAGING_TARGET_PROFILES[selectedTargetProfile];
if (!STAGING_TARGET) {
  throw new Error("OEG_STAGING_TARGET_PROFILE must name an explicitly allowlisted staging target.");
}

export function assertSessionPreserved(before, after) {
  if (!before || !after || !Number.isSafeInteger(before.count) || !Number.isSafeInteger(after.count) ||
      typeof before.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(before.fingerprint) ||
      typeof after.fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(after.fingerprint) ||
      before.count !== after.count || before.fingerprint !== after.fingerprint) {
    throw new StagingMigrationError("Authentication sessions changed during the operation; transaction must roll back.");
  }
  return true;
}

export function assertOwnerBootstrapCounts(counts, expectedSessions) {
  return Boolean(counts && counts.users === 1 && counts.organizations === 1 && counts.owner_memberships === 1 &&
    Number.isSafeInteger(counts.sessions) && counts.sessions >= 0 &&
    (expectedSessions === undefined || counts.sessions === expectedSessions));
}

export function assertTargetProfileManifest(manifest, profile = selectedTargetProfile) {
  const target = STAGING_TARGET_PROFILES[profile];
  const pinned = profile === "original" ? manifest?.target : manifest?.targetProfiles?.[profile];
  const keys = profile === "original" ? ["projectId", "branchId", "database", "hostname"] : Object.keys(target ?? {});
  if (!target || !pinned || keys.some((key) => pinned[key] !== target[key])) {
    throw new StagingMigrationError("The migration manifest does not exactly pin the selected, allowlisted rehearsal target.");
  }
  return true;
}

export function sessionFingerprint(rows) {
  if (!Array.isArray(rows)) throw new StagingMigrationError("Authentication session preservation rows are unavailable.");
  const canonical = rows.map((row) => ({
    id: row.id,
    expires_at: row.expires_at,
    token: row.token,
    created_at: row.created_at,
    updated_at: row.updated_at,
    ip_address: row.ip_address,
    user_agent: row.user_agent,
    user_id: row.user_id,
    active_organization_id: row.active_organization_id,
  })).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return { count: canonical.length, fingerprint: createHash("sha256").update(JSON.stringify(canonical)).digest("hex") };
}

export const EXPECTED_REHEARSAL_ROLE_MEMBERSHIPS = Object.freeze([
  Object.freeze({
    granted_role: "oeg_app", member_role: "neondb_owner", grantor: "cloud_admin",
    admin_option: true, inherit_option: false, set_option: false,
  }),
  Object.freeze({
    granted_role: "oeg_office_app", member_role: "neondb_owner", grantor: "cloud_admin",
    admin_option: true, inherit_option: false, set_option: false,
  }),
]);

export function assertExpectedRehearsalRoleMemberships(memberships) {
  const sensitiveRoles = new Set(["oeg_app", "oeg_office_app"]);
  const actual = memberships
    .filter((row) => sensitiveRoles.has(row.granted_role) || sensitiveRoles.has(row.member_role))
    .map(({ granted_role, member_role, grantor, admin_option, inherit_option, set_option }) => ({
      granted_role, member_role, grantor, admin_option, inherit_option, set_option,
    }))
    .sort((a, b) => a.granted_role.localeCompare(b.granted_role) || a.member_role.localeCompare(b.member_role));
  const expected = [...EXPECTED_REHEARSAL_ROLE_MEMBERSHIPS]
    .sort((a, b) => a.granted_role.localeCompare(b.granted_role) || a.member_role.localeCompare(b.member_role));
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new StagingMigrationError("Rehearsal role memberships differ from the exact PostgreSQL 18 creator-membership state.");
  }
  return true;
}

export const EXPECTED_MIGRATIONS = Object.freeze([
  "0000_common_gauntlet",
  "0001_organization_scope",
  "0002_opportunities_and_follow_ups",
  "0003_auth_rate_limits",
  "0004_rls_tenant_isolation",
  "0005_project_tracking_and_actual_revenue",
  "0006_project_actual_expenses",
]);
export const STAGE_A_SOURCE_COMMIT = "5b903f4b016a961cd9df763ca798533de2e348d6";
export const STAGE_A_SOURCE_BLOB = "f17dd2860c135e24f55c1969798a94fe21f7b004";
export const STAGE_A_SOURCE_SHA256 = "1bc233a0ed1f9489c4fe0e3b57d4d450812fb228df973ba13047614e0fd91991";
export const STAGE_A_JOURNAL_TIMESTAMP = 1796237554678;

export const STAGE_MIGRATIONS = Object.freeze({
  A: [EXPECTED_MIGRATIONS[0]],
  B: [EXPECTED_MIGRATIONS[1], EXPECTED_MIGRATIONS[2], EXPECTED_MIGRATIONS[3]],
  C: [EXPECTED_MIGRATIONS[5], EXPECTED_MIGRATIONS[6]],
  D: [EXPECTED_MIGRATIONS[4]],
});

const appliedByStage = Object.freeze({
  A: [],
  B: [EXPECTED_MIGRATIONS[0]],
  C: EXPECTED_MIGRATIONS.slice(0, 4),
  D: [...EXPECTED_MIGRATIONS.slice(0, 4), EXPECTED_MIGRATIONS[5], EXPECTED_MIGRATIONS[6]],
});

const executionHistoryBeforeStage = Object.freeze({
  A: [],
  B: [EXPECTED_MIGRATIONS[0]],
  C: EXPECTED_MIGRATIONS.slice(0, 4),
  D: [...EXPECTED_MIGRATIONS.slice(0, 4), EXPECTED_MIGRATIONS[5], EXPECTED_MIGRATIONS[6]],
});

const executionHistoryAfterStage = Object.freeze({
  A: [EXPECTED_MIGRATIONS[0]],
  B: EXPECTED_MIGRATIONS.slice(0, 4),
  C: [...EXPECTED_MIGRATIONS.slice(0, 4), EXPECTED_MIGRATIONS[5], EXPECTED_MIGRATIONS[6]],
  D: [...EXPECTED_MIGRATIONS.slice(0, 4), EXPECTED_MIGRATIONS[5], EXPECTED_MIGRATIONS[6], EXPECTED_MIGRATIONS[4]],
});

export class StagingMigrationError extends Error {
  constructor(message) {
    super(message);
    this.name = "StagingMigrationError";
  }
}

export function assertEncryptedTransport(stream, hostname = STAGING_TARGET.hostname) {
  if (stream?.encrypted !== true) {
    throw new StagingMigrationError("The database connection is not TLS-encrypted.");
  }
  if (stream.authorized !== true || stream.authorizationError) {
    throw new StagingMigrationError("The PostgreSQL TLS certificate chain was not verified.");
  }
  const certificate = stream.getPeerCertificate?.();
  if (!certificate || Object.keys(certificate).length === 0) {
    throw new StagingMigrationError("The PostgreSQL TLS peer certificate is missing.");
  }
  if (checkServerIdentity(hostname, certificate)) {
    throw new StagingMigrationError("The PostgreSQL TLS certificate hostname does not match the pinned endpoint.");
  }
  return true;
}

export function verifiedTlsConnectionString(raw) {
  const url = new URL(raw);
  url.searchParams.set("sslmode", "verify-full");
  return url.toString();
}

export function assertCanCreateLedgerSchema(capabilities) {
  if (!capabilities?.superuser && !capabilities?.can_create_schema) {
    throw new StagingMigrationError("Stage A ledger reconciliation requires database CREATE privilege.");
  }
  return true;
}

export function parseOperatorConnectionString(raw, target = STAGING_TARGET) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new StagingMigrationError("OEG_STAGING_DATABASE_URL is invalid.");
  }

  const sslModes = url.searchParams.getAll("sslmode");
  const channelBinding = url.searchParams.getAll("channel_binding");
  const allowedOptions = new Set(["sslmode", "channel_binding"]);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.hostname !== target.hostname ||
    url.pathname !== `/${target.database}` ||
    !decodeURIComponent(url.username) ||
    ["oeg_app", "oeg_office_app"].includes(decodeURIComponent(url.username).toLowerCase()) ||
    !url.password ||
    (url.port && url.port !== "5432") ||
    url.hash ||
    sslModes.length !== 1 ||
    !["require", "verify-full"].includes(sslModes[0].toLowerCase()) ||
    channelBinding.length !== 1 ||
    channelBinding[0].toLowerCase() !== "require" ||
    [...url.searchParams.keys()].some((key) => !allowedOptions.has(key))
  ) {
    throw new StagingMigrationError(
      `The operator connection must use the pinned endpoint ${target.hostname}, database ${target.database}, an operator role, and required TLS options.`,
    );
  }
  return url;
}

export function assertTargetConfirmation({ projectId, branchId }, target = STAGING_TARGET) {
  if (
    projectId !== target.projectId ||
    branchId !== target.branchId
  ) {
    throw new StagingMigrationError(
      "The explicit Neon project or rehearsal branch confirmation does not match the approved target.",
    );
  }
}

export function createMigrationManifest(journal, sha256ByTag) {
  if (
    journal?.dialect !== "postgresql" ||
    journal?.version !== "7" ||
    !Array.isArray(journal.entries) ||
    journal.entries.length !== EXPECTED_MIGRATIONS.length
  ) {
    throw new StagingMigrationError("The Drizzle journal shape is unexpected.");
  }

  const entries = journal.entries.map((entry, index) => {
    const expectedTag = EXPECTED_MIGRATIONS[index];
    const hash = sha256ByTag[entry.tag];
    if (
      entry.idx !== index ||
      entry.tag !== expectedTag ||
      entry.version !== "7" ||
      entry.breakpoints !== true ||
      !Number.isSafeInteger(entry.when) ||
      typeof hash !== "string" ||
      !/^[a-f0-9]{64}$/.test(hash)
    ) {
      throw new StagingMigrationError(
        `Drizzle journal or checksum manifest mismatch at entry ${index}.`,
      );
    }
    return { idx: entry.idx, tag: entry.tag, when: entry.when, sha256: hash };
  });
  return entries;
}

export function verifyMigrationSources(journal, manifestEntries, sqlByTag) {
  if (!Array.isArray(manifestEntries) || manifestEntries.length !== EXPECTED_MIGRATIONS.length) {
    throw new StagingMigrationError("Migration checksum manifest is incomplete.");
  }
  const hashes = {};
  for (const entry of manifestEntries) {
    const text = sqlByTag[entry.tag];
    if (typeof text !== "string") {
      throw new StagingMigrationError(`Migration source is missing: ${entry.tag}.`);
    }
    hashes[entry.tag] = createHash("sha256").update(text).digest("hex");
    if (hashes[entry.tag] !== entry.sha256) {
      throw new StagingMigrationError(`Migration checksum mismatch: ${entry.tag}.`);
    }
  }
  const current = createMigrationManifest(journal, hashes);
  for (let i = 0; i < current.length; i += 1) {
    const pinned = manifestEntries[i];
    if (
      pinned.idx !== current[i].idx ||
      pinned.tag !== current[i].tag ||
      pinned.when !== current[i].when
    ) {
      throw new StagingMigrationError(
        `Migration manifest ordering or timestamp mismatch: ${current[i].tag}.`,
      );
    }
  }
  return current;
}

export function expectedAppliedTags(stage) {
  if (!Object.hasOwn(appliedByStage, stage)) {
    throw new StagingMigrationError("Select exactly one migration stage: A, B, C, or D.");
  }
  return [...appliedByStage[stage]];
}

export function expectedStageTags(stage) {
  const tags = STAGE_MIGRATIONS[stage];
  if (!tags) throw new StagingMigrationError("Select exactly one migration stage: A, B, C, or D.");
  return [...tags];
}

export function expectedExecutionHistory(stage, { after = false } = {}) {
  const source = after ? executionHistoryAfterStage : executionHistoryBeforeStage;
  const history = source[stage];
  if (!history) throw new StagingMigrationError("Unknown migration stage.");
  return [...history];
}

export function validateLedgerRows(rows, manifestEntries, expectedTags) {
  if (!Array.isArray(rows)) throw new StagingMigrationError("Migration ledger rows are unavailable.");
  const byTimestamp = new Map(manifestEntries.map((item) => [String(item.when), item]));
  const found = [];
  let priorId = 0;
  for (const row of rows) {
    const expected = byTimestamp.get(String(row.created_at));
    if (!expected || expected.sha256 !== row.hash || !Number.isInteger(Number(row.id))) {
      throw new StagingMigrationError("Migration ledger contains an unknown timestamp or checksum.");
    }
    if (Number(row.id) <= priorId || found.includes(expected.tag)) {
      throw new StagingMigrationError("Migration ledger has duplicate or unordered entries.");
    }
    priorId = Number(row.id);
    found.push(expected.tag);
  }
  if (JSON.stringify(found) !== JSON.stringify(expectedTags)) {
    throw new StagingMigrationError("Migration ledger does not match the expected completed checkpoints.");
  }
  return true;
}

export function assertMigrationNotApplied(rows, migration) {
  if (!Array.isArray(rows)) throw new StagingMigrationError("Migration ledger query did not return rows.");
  if (rows.some((row) => String(row.created_at) === String(migration.when) || row.hash === migration.sha256)) {
    throw new StagingMigrationError(`Refusing to rerun already-recorded migration ${migration.tag}.`);
  }
  return true;
}

const AUTH_COLUMNS = Object.freeze({
  accounts: {
    id: ["text", false, null], account_id: ["text", false, null], provider_id: ["text", false, null],
    user_id: ["text", false, null], access_token: ["text", true, null], refresh_token: ["text", true, null],
    id_token: ["text", true, null], access_token_expires_at: ["timestamp without time zone", true, null],
    refresh_token_expires_at: ["timestamp without time zone", true, null], scope: ["text", true, null],
    password: ["text", true, null], created_at: ["timestamp without time zone", false, "now()"],
    updated_at: ["timestamp without time zone", false, null],
  },
  invitations: {
    id: ["text", false, null], organization_id: ["text", false, null], email: ["text", false, null],
    role: ["text", true, null], status: ["text", false, "'pending'::text"],
    expires_at: ["timestamp without time zone", false, null], created_at: ["timestamp without time zone", false, "now()"],
    inviter_id: ["text", false, null],
  },
  members: {
    id: ["text", false, null], organization_id: ["text", false, null], user_id: ["text", false, null],
    role: ["text", false, "'member'::text"], created_at: ["timestamp without time zone", false, "now()"],
  },
  organizations: {
    id: ["text", false, null], name: ["text", false, null], slug: ["text", false, null],
    logo: ["text", true, null], created_at: ["timestamp without time zone", false, null], metadata: ["text", true, null],
  },
  sessions: {
    id: ["text", false, null], expires_at: ["timestamp without time zone", false, null], token: ["text", false, null],
    created_at: ["timestamp without time zone", false, "now()"], updated_at: ["timestamp without time zone", false, null],
    ip_address: ["text", true, null], user_agent: ["text", true, null], user_id: ["text", false, null],
    active_organization_id: ["text", true, null],
  },
  users: {
    id: ["text", false, null], name: ["text", false, null], email: ["text", false, null],
    email_verified: ["boolean", false, "false"], image: ["text", true, null],
    created_at: ["timestamp without time zone", false, "now()"], updated_at: ["timestamp without time zone", false, "now()"],
  },
  verifications: {
    id: ["text", false, null], identifier: ["text", false, null], value: ["text", false, null],
    expires_at: ["timestamp without time zone", false, null], created_at: ["timestamp without time zone", false, "now()"],
    updated_at: ["timestamp without time zone", false, "now()"],
  },
});

const AUTH_CONSTRAINTS = Object.freeze({
  accounts: {
    accounts_pkey: "primary key (id)",
    accounts_user_id_users_id_fk: "foreign key (user_id) references auth.users(id) on delete cascade on update no action",
  },
  invitations: {
    invitations_pkey: "primary key (id)",
    invitations_organization_id_organizations_id_fk: "foreign key (organization_id) references auth.organizations(id) on delete cascade on update no action",
    invitations_inviter_id_users_id_fk: "foreign key (inviter_id) references auth.users(id) on delete cascade on update no action",
  },
  members: {
    members_pkey: "primary key (id)",
    members_organization_id_organizations_id_fk: "foreign key (organization_id) references auth.organizations(id) on delete cascade on update no action",
    members_user_id_users_id_fk: "foreign key (user_id) references auth.users(id) on delete cascade on update no action",
  },
  organizations: {
    organizations_pkey: "primary key (id)",
    organizations_slug_unique: "unique (slug)",
  },
  sessions: {
    sessions_pkey: "primary key (id)",
    sessions_token_unique: "unique (token)",
    sessions_user_id_users_id_fk: "foreign key (user_id) references auth.users(id) on delete cascade on update no action",
  },
  users: { users_pkey: "primary key (id)", users_email_unique: "unique (email)" },
  verifications: { verifications_pkey: "primary key (id)" },
});

const AUTH_INDEXES = Object.freeze({
  accounts_pkey: ["accounts", "using btree (id)"],
  accounts_userId_idx: ["accounts", "using btree (user_id)"],
  invitations_pkey: ["invitations", "using btree (id)"],
  invitations_organizationId_idx: ["invitations", "using btree (organization_id)"],
  invitations_email_idx: ["invitations", "using btree (email)"],
  members_pkey: ["members", "using btree (id)"],
  members_organizationId_idx: ["members", "using btree (organization_id)"],
  members_userId_idx: ["members", "using btree (user_id)"],
  organizations_pkey: ["organizations", "using btree (id)"],
  organizations_slug_unique: ["organizations", "using btree (slug)"],
  sessions_pkey: ["sessions", "using btree (id)"],
  sessions_token_unique: ["sessions", "using btree (token)"],
  sessions_userId_idx: ["sessions", "using btree (user_id)"],
  users_pkey: ["users", "using btree (id)"],
  users_email_unique: ["users", "using btree (email)"],
  verifications_pkey: ["verifications", "using btree (id)"],
  verifications_identifier_idx: ["verifications", "using btree (identifier)"],
});

export const STAGE_A_AUTH_SCHEMA_EXPECTATION = Object.freeze({
  columns: AUTH_COLUMNS,
  constraints: AUTH_CONSTRAINTS,
  indexes: AUTH_INDEXES,
});

export function assertStageAReconciliationLedgerAbsent(state) {
  if (state.schemas.includes("drizzle") || state.migrationLedger !== null ||
      state.tables.some((row) => row.schema === "drizzle") || state.columns.some((row) => row.schema === "drizzle") ||
      state.constraints.some((row) => row.schema === "drizzle") || state.indexes.some((row) => row.schema === "drizzle") ||
      state.sequences.some((row) => row.schema === "drizzle")) {
    throw new StagingMigrationError("A Drizzle schema, ledger, or related object already exists; refusing reconciliation.");
  }
  return true;
}

function exactKeys(actual, expected, label) {
  const left = [...actual].sort();
  const right = [...expected].sort();
  if (JSON.stringify(left) !== JSON.stringify(right)) {
    throw new StagingMigrationError(`${label} inventory is missing or contains unexpected objects.`);
  }
}

export function validateStageAAuthSchema(state) {
  if (state.authNonTableObjects?.length !== 0) {
    throw new StagingMigrationError("Stage A auth schema has unexpected routines, custom types, or triggers.");
  }
  exactKeys(state.tables.filter((row) => row.schema === "auth").map((row) => `${row.kind}:${row.name}`),
    Object.keys(AUTH_COLUMNS).map((name) => `r:${name}`), "Stage A auth relation");
  for (const table of state.tables.filter((row) => row.schema === "auth")) {
    if (table.rls_enabled || table.rls_forced) {
      throw new StagingMigrationError(`Stage A auth table ${table.name} has unexpected RLS state.`);
    }
  }
  for (const [table, definitions] of Object.entries(AUTH_COLUMNS)) {
    const columns = state.columns.filter((row) => row.schema === "auth" && row.table_name === table);
    exactKeys(columns.map((row) => row.name), Object.keys(definitions), `auth.${table} column`);
    for (const row of columns) {
      const [type, nullable, defaultValue] = definitions[row.name];
      if (row.type !== type || row.nullable !== nullable || row.default !== defaultValue || row.identity || row.generated) {
        throw new StagingMigrationError(`Stage A auth.${table}.${row.name} definition differs from migration 0000.`);
      }
    }
  }
  const expectedConstraints = Object.entries(AUTH_CONSTRAINTS).flatMap(([table, defs]) =>
    Object.entries(defs).map(([name, definition]) => ({ table, name, definition })));
  const actualConstraints = state.constraints.filter((row) => row.schema === "auth");
  exactKeys(actualConstraints.map((row) => `${row.table_name}:${row.name}`),
    expectedConstraints.map((row) => `${row.table}:${row.name}`), "Stage A auth constraint");
  for (const row of actualConstraints) {
    const expected = expectedConstraints.find((item) => item.table === row.table_name && item.name === row.name);
    if (!row.validated || row.definition.replace(/\s+/g, " ").trim().toLowerCase() !== expected.definition) {
      throw new StagingMigrationError(`Stage A auth constraint ${row.name} definition differs from migration 0000.`);
    }
  }
  const actualIndexes = state.indexes.filter((row) => row.schema === "auth");
  exactKeys(actualIndexes.map((row) => row.name), Object.keys(AUTH_INDEXES), "Stage A auth index");
  for (const row of actualIndexes) {
    const [table, indexDefinition] = AUTH_INDEXES[row.name];
    if (row.table_name !== table || !row.definition.toLowerCase().includes(indexDefinition)) {
      throw new StagingMigrationError(`Stage A auth index ${row.name} definition differs from migration 0000.`);
    }
  }
  if (state.policies.some((row) => row.schema === "auth")) {
    throw new StagingMigrationError("Stage A auth schema has unexpected RLS policies.");
  }
  if (state.sequences.some((row) => row.schema === "auth")) {
    throw new StagingMigrationError("Stage A auth schema has unexpected sequences.");
  }
  return true;
}

export function validateAppliedStageAEvidence(evidence, migration) {
  const source = evidence?.source;
  const application = evidence?.application;
  const review = evidence?.review;
  if (evidence?.format !== 1 || evidence.kind !== "externally-applied-migration" ||
      evidence.target?.projectId !== STAGING_TARGET.projectId || evidence.target?.branchId !== STAGING_TARGET.branchId ||
      evidence.target?.database !== STAGING_TARGET.database || evidence.target?.hostname !== STAGING_TARGET.hostname ||
      migration.tag !== "0000_common_gauntlet" || migration.when !== STAGE_A_JOURNAL_TIMESTAMP ||
      migration.sha256 !== STAGE_A_SOURCE_SHA256 || evidence.migration?.tag !== migration.tag ||
      evidence.migration?.when !== STAGE_A_JOURNAL_TIMESTAMP || evidence.migration?.sha256 !== STAGE_A_SOURCE_SHA256 ||
      source?.repository !== "On-Eaglewings-Group/on-eaglewings-business-platform" ||
      source?.commit !== STAGE_A_SOURCE_COMMIT || source?.path !== "drizzle/0000_common_gauntlet.sql" ||
      source?.sha256 !== STAGE_A_SOURCE_SHA256 ||
      !application?.executedBy?.trim() || !Number.isFinite(Date.parse(application?.executedAt ?? "")) ||
      !application?.evidenceRef?.trim() ||
      review?.approved !== true || !review.reviewedBy?.trim() || !Number.isFinite(Date.parse(review.reviewedAt ?? ""))) {
    throw new StagingMigrationError("Trusted, reviewed provenance for the exact externally applied Stage A source is required.");
  }
  return true;
}

export async function reconcileStageALedger({ client, migration, dryRun, verifyBefore, verifyAfter }) {
  await client.query(dryRun ? "BEGIN READ ONLY" : "BEGIN");
  try {
    await client.query("SELECT pg_advisory_xact_lock(74120311, 42)");
    await verifyBefore();
    if (dryRun) {
      await client.query("ROLLBACK");
      return { dryRun: true, ledgerWritten: false };
    }
    await client.query('CREATE SCHEMA "drizzle"');
    await client.query(`CREATE TABLE "drizzle"."__drizzle_migrations" (
      id SERIAL PRIMARY KEY,
      hash text NOT NULL,
      created_at bigint
    )`);
    await client.query(
      'INSERT INTO "drizzle"."__drizzle_migrations" (hash, created_at) VALUES ($1, $2)',
      [migration.sha256, migration.when],
    );
    await verifyAfter();
    await client.query("COMMIT");
    return { dryRun: false, ledgerWritten: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

// The caller owns the surrounding transaction and must roll it back if this
// function throws. Verification runs before ledger insertion and before the
// next migration, so failures cannot be recorded as completed or skipped past.
export async function executeMigrationBatch({ client, migrations, assertNotApplied, verify, preserve, record }) {
  const completed = [];
  for (const migration of migrations) {
    await assertNotApplied(migration);
    for (const statement of migration.sql) {
      if (statement.trim()) await client.query(statement);
    }
    const verification = await verify(migration);
    await preserve(migration, verification);
    await record(migration);
    completed.push(migration.tag);
  }
  return completed;
}

export function assertStagePrerequisites(stage, state) {
  const applied = new Set(state.appliedTags ?? []);
  const required = {
    A: [],
    B: [EXPECTED_MIGRATIONS[0]],
    C: EXPECTED_MIGRATIONS.slice(0, 4),
    D: [...EXPECTED_MIGRATIONS.slice(0, 4), EXPECTED_MIGRATIONS[5]],
  }[stage];
  if (!required) throw new StagingMigrationError("Unknown migration stage.");
  if (required.some((tag) => !applied.has(tag))) {
    throw new StagingMigrationError(`Stage ${stage} prerequisites are not recorded as applied.`);
  }
  if (stage === "A" && !state.initialBaselineMatches) {
    throw new StagingMigrationError("Stage A requires the exact unmodified 12-table rehearsal baseline.");
  }
  if (["B", "C", "D"].includes(stage) && !state.ownerBootstrapVerified) {
    throw new StagingMigrationError("Approved first-owner and organization bootstrap is not verified.");
  }
  if (["C", "D"].includes(stage) && !state.ownershipReconciled) {
    throw new StagingMigrationError("Verified ownership mapping is incomplete; RLS prerequisites fail closed.");
  }
  if (stage === "C" && !state.projectClassificationReady) {
    throw new StagingMigrationError("Project classification does not satisfy migration 0005 preflight.");
  }
  if (stage === "D" && !state.rlsInitialStateMatches) {
    throw new StagingMigrationError("Tenant-table RLS state or policies differ from the expected pre-0004 state.");
  }
  if (stage === "D" && !state.runtimeRoleSafe) {
    throw new StagingMigrationError("oeg_app ownership or RLS-bypass attributes are unsafe.");
  }
  return true;
}

export function comparePreservedState(before, after) {
  const problems = [];
  const beforeTables = before?.publicTableCounts ?? {};
  const afterTables = after?.publicTableCounts ?? {};
  for (const [table, count] of Object.entries(beforeTables)) {
    if (afterTables[table] !== count) problems.push(`row count changed: ${table}`);
  }
  if (JSON.stringify(before?.rbacRecords) !== JSON.stringify(after?.rbacRecords)) {
    problems.push("RBAC record values or identifiers changed");
  }
  const beforeFingerprints = before?.publicRowFingerprints ?? {};
  const afterFingerprints = after?.publicRowFingerprints ?? {};
  for (const [table, fingerprint] of Object.entries(beforeFingerprints)) {
    if (afterFingerprints[table] !== fingerprint) {
      problems.push(`existing public table content fingerprint changed: ${table}`);
    }
  }
  return { ok: problems.length === 0, problems };
}
