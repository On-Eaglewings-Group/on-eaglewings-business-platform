import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { config as loadDotEnv } from "dotenv";
import {
  assertTargetConfirmation,
  parseOperatorConnectionString,
  StagingMigrationError,
  STAGING_TARGET,
  selectedTargetProfile,
  verifiedTlsConnectionString,
  assertEncryptedTransport,
} from "./staging-migration-core.mjs";
import { captureDatabaseState } from "./staging-database-state.mjs";

export const CAPTURE_TARGETS = Object.freeze({
  rehearsal: Object.freeze({
    ...STAGING_TARGET,
    parentSnapshot: Object.freeze({
      lsn: STAGING_TARGET.parentLsn ?? "0/1F048D8",
      createdAt: STAGING_TARGET.parentTimestamp ?? "2026-12-16T13:34:48Z",
    }),
    connectionVariable: "OEG_STAGING_DATABASE_URL",
  }),
  historicalBaseline: Object.freeze({
    projectId: STAGING_TARGET.projectId,
    branchId: "br-dry-meadow-bha3a51l",
    branchName: "oeg-stage-a-pre-migration-baseline-20261216",
    parentBranchId: STAGING_TARGET.parentBranchId,
    endpointId: "ep-snowy-boat-bh4r2myl",
    hostname: "ep-snowy-boat-bh4r2myl.c-10.eu-central-1.aws.neon.tech",
    database: STAGING_TARGET.database,
    parentSnapshot: Object.freeze({ lsn: "0/1F048D8", createdAt: "2026-12-16T13:34:48Z" }),
    connectionVariable: "OEG_HISTORICAL_BASELINE_DATABASE_URL",
  }),
});

export function resolveCaptureTarget(name) {
  if (name === "historicalBaseline" && selectedTargetProfile !== "original") {
    throw new StagingMigrationError("The historical baseline capture is pinned to the original target profile.");
  }
  const target = CAPTURE_TARGETS[name];
  if (!target) throw new StagingMigrationError("Capture target must be rehearsal or historicalBaseline.");
  return target;
}

function readOptions(args) {
  const result = {};
  for (let i = 0; i < args.length; i += 1) {
    const key = args[i];
    if (!["--out", "--target", "--confirm-project-id", "--confirm-branch-id"].includes(key)) {
      throw new StagingMigrationError(`Unsupported option: ${key}`);
    }
    if (result[key] || !args[i + 1] || args[i + 1].startsWith("--")) {
      throw new StagingMigrationError(`Option requires one value: ${key}`);
    }
    result[key] = args[++i];
  }
  return result;
}

export async function captureStagingSnapshot({ connectionString, outputPath, projectId, branchId, targetName = "rehearsal" }) {
  const target = resolveCaptureTarget(targetName);
  assertTargetConfirmation({ projectId, branchId }, target);
  parseOperatorConnectionString(connectionString, target);
  const verifiedConnectionString = verifiedTlsConnectionString(connectionString);
  const client = new Client({ connectionString: verifiedConnectionString, connectionTimeoutMillis: 12000 });
  await client.connect();
  let inReadOnlyTransaction = false;
  try {
    assertEncryptedTransport(client.connection.stream, target.hostname);
    const identity = (await client.query(
      `SELECT current_user AS role, current_database() AS database,
              current_setting('server_version_num') AS server_version_num`,
    )).rows[0];
    const url = new URL(connectionString);
    if (
      identity.database !== STAGING_TARGET.database ||
      identity.role !== decodeURIComponent(url.username) ||
      ["oeg_app", "oeg_office_app"].includes(identity.role.toLowerCase()) ||
      Number(identity.server_version_num) < 180000 ||
      Number(identity.server_version_num) >= 190000
    ) {
      throw new StagingMigrationError("Connected database identity does not match the approved operator target.");
    }
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    inReadOnlyTransaction = true;
    const state = await captureDatabaseState(client);
    const currentWalLsn = (await client.query("SELECT pg_current_wal_lsn()::text AS lsn")).rows[0]?.lsn;
    if (typeof currentWalLsn !== "string" || !/^[0-9a-f]+\/[0-9a-f]+$/i.test(currentWalLsn)) {
      throw new StagingMigrationError("The read-only capture did not return a valid current WAL LSN.");
    }
    await client.query("ROLLBACK");
    inReadOnlyTransaction = false;
    const snapshot = {
      format: 1,
      target: {
        projectId: target.projectId,
        branchId: target.branchId,
        branchName: target.branchName,
        parentBranchId: target.parentBranchId,
        endpointId: target.endpointId,
        hostname: target.hostname,
        database: target.database,
        parentSnapshot: target.parentSnapshot,
        confirmedProjectId: projectId,
        confirmedBranchId: branchId,
      },
      capturedAt: new Date().toISOString(),
      connectedAs: identity.role,
      database: identity.database,
      serverVersionNum: identity.server_version_num,
      tls: true,
      currentWalLsn,
      review: { approved: false, reviewedBy: null, reviewedAt: null },
      state,
    };
    if (outputPath) {
      const resolvedOutput = resolve(outputPath);
      const relativeOutput = relative(process.cwd(), resolvedOutput);
      const outsideRepository = isAbsolute(relativeOutput) ||
        relativeOutput === ".." ||
        relativeOutput.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`);
      if (!outsideRepository) {
        throw new StagingMigrationError("Snapshot output must be outside the repository.");
      }
      if (existsSync(resolvedOutput)) {
        throw new StagingMigrationError("Snapshot output already exists; refusing to overwrite it.");
      }
      await writeFile(resolvedOutput, `${JSON.stringify(snapshot, null, 2)}\n`, { flag: "wx" });
      return { outputPath: resolvedOutput, tableCount: state.publicTableCounts && Object.keys(state.publicTableCounts).length };
    }
    return snapshot;
  } finally {
    if (inReadOnlyTransaction) await client.query("ROLLBACK").catch(() => {});
    await client.end();
  }
}

async function main() {
  const options = readOptions(process.argv.slice(2));
  if (!options["--out"]) throw new StagingMigrationError("Provide --out with a new path outside the repository.");
  const targetName = options["--target"] ?? "rehearsal";
  const target = resolveCaptureTarget(targetName);
  assertTargetConfirmation({
    projectId: options["--confirm-project-id"],
    branchId: options["--confirm-branch-id"],
  }, target);
  const loaded = loadDotEnv({ path: resolve(".env.local"), override: false });
  if (loaded.error) throw new StagingMigrationError("Could not load local staging configuration.");
  const connectionString = process.env[target.connectionVariable];
  if (!connectionString) throw new StagingMigrationError(`${target.connectionVariable} is required for the selected read-only catalog capture.`);
  const result = await captureStagingSnapshot({
    connectionString,
    outputPath: options["--out"],
    projectId: options["--confirm-project-id"],
    branchId: options["--confirm-branch-id"],
    targetName,
  });
  process.stdout.write(`Read-only snapshot written outside the repository; public tables captured: ${result.tableCount}.\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => {
    process.stderr.write(`STOP: ${error instanceof StagingMigrationError ? error.message : "Read-only capture failed; no connection details were emitted."}\n`);
    process.exitCode = 1;
  });
}
