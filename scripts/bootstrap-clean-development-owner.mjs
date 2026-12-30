import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { config as loadDotEnv } from "dotenv";
import { count } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { authTables } from "../src/db/auth-schema.ts";
import { assertCleanOwnerBootstrapInvocation, assertCleanOwnerBootstrapState, cleanOwnerTarget } from "../src/lib/auth/clean-development-owner.ts";
import { runBootstrap, createHiddenTerminalPrompt, collectInitialOwnerPassword, BootstrapAbort } from "./bootstrap-first-owner.mjs";

export function verifyCleanBootstrapIdentity(identity, target = cleanOwnerTarget) {
  if (identity?.database !== target.database || identity?.role !== target.runtimeRole) {
    throw new BootstrapAbort("The connection is not using the pinned clean-development database and runtime role.");
  }
  return true;
}

async function main() {
  const envFile = resolve(process.cwd(), ".env.local");
  if (existsSync(envFile)) {
    const result = loadDotEnv({ path: envFile, override: false });
    if (result.error) throw new BootstrapAbort("The local environment file could not be loaded.");
  }

  const connectionString = assertCleanOwnerBootstrapInvocation(process.argv.slice(2), process.env);
  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  if (!secret || secret.length < 32) throw new BootstrapAbort("A valid BETTER_AUTH_SECRET is required.");
  if (typeof new Headers().getSetCookie !== "function") throw new BootstrapAbort("Use a Node.js runtime that supports Headers.getSetCookie().");

  let password = "";
  let pool;
  try {
    const prompt = createHiddenTerminalPrompt();
    try { password = await collectInitialOwnerPassword(prompt.ask); }
    finally { prompt.close(); }

    pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 10_000 });
    const identity = (await pool.query("SELECT current_user AS role, current_database() AS database")).rows[0];
    verifyCleanBootstrapIdentity(identity);
    const database = drizzle(pool, { schema: authTables });
    const state = {};
    for (const [name, table] of Object.entries({
      users: authTables.users,
      accounts: authTables.accounts,
      sessions: authTables.sessions,
      verifications: authTables.verifications,
      organizations: authTables.organizations,
      members: authTables.members,
      invitations: authTables.invitations,
    })) {
      const [row] = await database.select({ value: count() }).from(table);
      state[name] = Number(row.value);
    }
    assertCleanOwnerBootstrapState(state);
    await runBootstrap(database, secret, password);
    process.stdout.write("Clean-development owner and OEG Office organization were created and verified. Temporary session revoked.\n");
  } finally {
    password = "";
    if (pool) await pool.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => {
    if (error instanceof BootstrapAbort) process.stderr.write(`${error.message}\n`);
    else process.stderr.write("Clean-development owner setup did not complete. Check its state read-only before retrying. No password or connection details were emitted.\n");
    process.exitCode = 1;
  });
}
