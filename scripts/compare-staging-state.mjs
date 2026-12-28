import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { isAbsolute, relative, resolve, sep } from "node:path";
import {
  comparePreservedState,
  StagingMigrationError,
  STAGING_TARGET,
} from "./staging-migration-core.mjs";

function parseArgs(args) {
  const values = {};
  for (let i = 0; i < args.length; i += 1) {
    const option = args[i];
    if (!["--before", "--after"].includes(option) || values[option] || !args[i + 1] || args[i + 1].startsWith("--")) {
      throw new StagingMigrationError("Use --before <snapshot> --after <snapshot>.");
    }
    values[option] = args[++i];
  }
  if (!values["--before"] || !values["--after"]) {
    throw new StagingMigrationError("Both --before and --after snapshots are required.");
  }
  return values;
}

function assertExternalSnapshot(path) {
  const resolvedPath = resolve(path);
  const rel = relative(process.cwd(), resolvedPath);
  const insideRepository = !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`);
  if (insideRepository) throw new StagingMigrationError("Snapshot files must remain outside the repository.");
  return resolvedPath;
}

function verifySnapshotTarget(snapshot) {
  if (snapshot?.format !== 1 ||
      snapshot.target?.projectId !== STAGING_TARGET.projectId ||
      snapshot.target?.branchId !== STAGING_TARGET.branchId ||
      snapshot.target?.hostname !== STAGING_TARGET.hostname ||
      snapshot.target?.database !== STAGING_TARGET.database ||
      !snapshot.state) {
    throw new StagingMigrationError("Snapshot is not for the approved rehearsal target.");
  }
}

export async function compareSnapshots(beforePath, afterPath) {
  const [before, after] = await Promise.all([
    readFile(assertExternalSnapshot(beforePath), "utf8").then(JSON.parse),
    readFile(assertExternalSnapshot(afterPath), "utf8").then(JSON.parse),
  ]);
  verifySnapshotTarget(before);
  verifySnapshotTarget(after);
  if (before.target.branchId !== after.target.branchId || before.target.projectId !== after.target.projectId) {
    throw new StagingMigrationError("Snapshots do not identify the same rehearsal branch.");
  }
  const result = comparePreservedState(before.state, after.state);
  if (!result.ok) throw new StagingMigrationError(`Preservation comparison failed: ${result.problems.join("; ")}.`);
  return { comparedTables: Object.keys(before.state.publicTableCounts ?? {}).length };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const result = await compareSnapshots(options["--before"], options["--after"]);
  process.stdout.write(`Preservation comparison passed for ${result.comparedTables} original public tables.\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => {
    process.stderr.write(`STOP: ${error instanceof StagingMigrationError ? error.message : "Snapshot comparison failed; snapshot contents were not printed."}\n`);
    process.exitCode = 1;
  });
}
