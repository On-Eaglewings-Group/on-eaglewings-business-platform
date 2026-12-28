import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import {
  assertInvocation,
  assertNoExistingRecords,
  BootstrapAbort,
  collectInitialOwnerPassword,
  createHiddenTerminalPrompt,
  generateBootstrapId,
  runBootstrap,
  validatePassword,
  validateStagingDatabaseUrl,
  withBootstrapAdvisoryLock,
} from "./bootstrap-first-owner.mjs";
import { authTables } from "../src/db/auth-schema.ts";
import { OEG_OWNER } from "../src/lib/auth/google-owner-policy.ts";

const stagingUrl =
  "postgresql://test:test@ep-solitary-dew-bhcvubip.c-10.eu-central-1.aws.neon.tech/neondb?sslmode=require";

function makeFakeInput(chunks) {
  const input = new EventEmitter();
  input.isTTY = true;
  input.rawModes = [];
  input.setRawMode = (enabled) => input.rawModes.push(enabled);
  input.isPaused = () => true;
  input.pause = () => {};
  input.resume = () => {
    const chunk = chunks.shift();
    if (chunk !== undefined) setImmediate(() => input.emit("data", chunk));
  };
  return input;
}

function makePromptOutput() {
  const writes = [];
  return {
    writes,
    write(value) {
      writes.push(value);
    },
  };
}

test("collects matching passwords with terminal echo disabled", async () => {
  const input = makeFakeInput(["abcdefgh\r", "abcdefgh\r"]);
  const promptOutput = makePromptOutput();
  promptOutput.isTTY = true;
  const terminalPrompt = createHiddenTerminalPrompt({
    input,
    output: promptOutput,
  });

  try {
    const password = await collectInitialOwnerPassword(terminalPrompt.ask);

    assert.equal(password, "abcdefgh");
    assert.deepEqual(promptOutput.writes, [
      "Initial owner password: ",
      "Confirm password: ",
    ]);
    assert.deepEqual(input.rawModes, [true, false, true, false]);
  } finally {
    terminalPrompt.close();
  }
});

test("rejects mismatched password confirmation", async () => {
  const terminalPrompt = createHiddenTerminalPrompt({
    input: makeFakeInput(["abcdefgh\r", "abcdefghi\r"]),
    output: Object.assign(makePromptOutput(), { isTTY: true }),
  });

  try {
    await assert.rejects(
      collectInitialOwnerPassword(terminalPrompt.ask),
      /passwords did not match/,
    );
  } finally {
    terminalPrompt.close();
  }
});

test("enforces Better Auth password length limits without extra character rules", () => {
  assert.equal(validatePassword("abcdefgh", "abcdefgh"), "abcdefgh");
  assert.equal(validatePassword("a".repeat(128), "a".repeat(128)).length, 128);
  assert.throws(() => validatePassword("short7", "short7"), /8-128 characters/);
  assert.throws(
    () => validatePassword("a".repeat(129), "a".repeat(129)),
    /8-128 characters/,
  );
});

test("cancels hidden password entry without requesting confirmation", async () => {
  const input = makeFakeInput(["\u0003"]);
  const terminalPrompt = createHiddenTerminalPrompt({
    input,
    output: Object.assign(makePromptOutput(), { isTTY: true }),
  });

  try {
    await assert.rejects(
      collectInitialOwnerPassword(terminalPrompt.ask),
      /cancelled/,
    );
    assert.deepEqual(input.rawModes, [true, false]);
  } finally {
    terminalPrompt.close();
  }
});

test("accepts only the approved staging endpoint and database", () => {
  assert.equal(validateStagingDatabaseUrl(stagingUrl).pathname, "/neondb");
  assert.throws(
    () => validateStagingDatabaseUrl(
      "postgresql://test:test@ep-weathered-meadow-bhmx8z4j.c-10.eu-central-1.aws.neon.tech/neondb?sslmode=require",
    ),
    BootstrapAbort,
  );
  for (const runtimeRole of ["oeg_app", "oeg_office_app"]) {
    assert.throws(
      () => validateStagingDatabaseUrl(
        `postgresql://${runtimeRole}:test@ep-solitary-dew-bhcvubip.c-10.eu-central-1.aws.neon.tech/neondb?sslmode=require`,
      ),
      BootstrapAbort,
    );
  }
  assert.throws(
    () =>
      validateStagingDatabaseUrl(
        "postgresql://test:test@production.example.com/neondb?sslmode=require",
      ),
    BootstrapAbort,
  );
  assert.throws(
    () =>
      validateStagingDatabaseUrl(
        "postgresql://test:test@ep-solitary-dew-bhcvubip.c-10.eu-central-1.aws.neon.tech/other?sslmode=require",
      ),
    BootstrapAbort,
  );
  assert.throws(
    () =>
      validateStagingDatabaseUrl(
        "postgresql://test:test@ep-solitary-dew-bhcvubip.c-10.eu-central-1.aws.neon.tech/neondb?sslmode=prefer",
      ),
    BootstrapAbort,
  );
  assert.throws(
    () =>
      validateStagingDatabaseUrl(
        `${stagingUrl}&host=production.example.com`,
      ),
    BootstrapAbort,
  );
});

test("bootstrap fixes the owner ID to the Google authorization identity", () => {
  assert.equal(generateBootstrapId({ model: "user" }), OEG_OWNER.id);
  for (const model of ["session", "account", "organization", "member"]) {
    assert.match(generateBootstrapId({ model }), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  }
});

test("requires explicit staging selection and confirmation", () => {
  assertInvocation(
    ["--environment=staging", "--confirm-staging-bootstrap"],
    "development",
  );
  assert.throws(
    () =>
      assertInvocation(["--environment=production", "--confirm-staging-bootstrap"], "development"),
    BootstrapAbort,
  );
  assert.throws(
    () => assertInvocation(["--environment=staging"], "development"),
    BootstrapAbort,
  );
  assert.throws(
    () =>
      assertInvocation(
        ["--environment=staging", "--confirm-staging-bootstrap"],
        "production",
      ),
    BootstrapAbort,
  );
});

test("refuses if any user or organization already exists", () => {
  assertNoExistingRecords({ hasUsers: false, hasOrganizations: false });
  assert.throws(
    () =>
      assertNoExistingRecords({ hasUsers: true, hasOrganizations: false }),
    /existing user/,
  );
  assert.throws(
    () =>
      assertNoExistingRecords({ hasUsers: false, hasOrganizations: true }),
    /existing organization/,
  );
});

test("runs concurrent bootstrap callbacks inside the advisory-lock transaction", async () => {
  let lockTail = Promise.resolve();
  const database = {
    async transaction(callback) {
      let releaseLock;
      const transaction = {
        async execute() {
          const previous = lockTail;
          let release;
          lockTail = new Promise((resolve) => (release = resolve));
          await previous;
          releaseLock = release;
        },
      };

      try {
        return await callback(transaction);
      } finally {
        releaseLock?.();
      }
    },
  };
  const events = [];
  let activeCallbacks = 0;
  let maxActiveCallbacks = 0;
  const callback = async (label) =>
    withBootstrapAdvisoryLock(database, async () => {
      activeCallbacks += 1;
      maxActiveCallbacks = Math.max(maxActiveCallbacks, activeCallbacks);
      events.push(`${label}:start`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      events.push(`${label}:end`);
      activeCallbacks -= 1;
    });

  await Promise.all([callback("first"), callback("second")]);

  assert.equal(maxActiveCallbacks, 1);
  assert.deepEqual(events, [
    "first:start",
    "first:end",
    "second:start",
    "second:end",
  ]);
});

const emptyBootstrapState = () => ({
  user: null,
  accountCreated: false,
  organization: null,
  membership: null,
  session: null,
});

function getRows(state, table) {
  if (table === authTables.users) {
    return state.user ? [{ id: state.user.id, email: state.user.email }] : [];
  }
  if (table === authTables.organizations) {
    return state.organization ? [state.organization] : [];
  }
  if (table === authTables.members) {
    return state.membership ? [state.membership] : [];
  }
  if (table === authTables.sessions) {
    return state.session ? [state.session] : [];
  }
  throw new Error("Unexpected table in bootstrap test.");
}

function makeBootstrapDatabase() {
  const committed = emptyBootstrapState();
  let lockTail = Promise.resolve();

  const selectFrom = (getState, table) => ({
    where() {
      return this;
    },
    async limit() {
      return getRows(getState(), table);
    },
  });

  const database = {
    async transaction(callback) {
      let staged;
      let releaseLock;
      const transaction = {
        state: null,
        async execute() {
          const previous = lockTail;
          let release;
          lockTail = new Promise((resolve) => (release = resolve));
          await previous;
          releaseLock = release;
          staged = {
            ...committed,
            user: committed.user && { ...committed.user },
            organization: committed.organization && {
              ...committed.organization,
            },
            membership: committed.membership && {
              ...committed.membership,
            },
            session: committed.session && { ...committed.session },
          };
          transaction.state = staged;
        },
        select() {
          return {
            from: (table) => selectFrom(() => staged, table),
          };
        },
      };

      try {
        const result = await callback(transaction);
        Object.assign(committed, staged);
        return result;
      } finally {
        releaseLock?.();
      }
    },
    select() {
      return {
        from: (table) => selectFrom(() => committed, table),
      };
    },
  };

  return { database, committed };
}

function makeBootstrapAuthFactory(failureStage) {
  return (transaction) => ({
    async handler(request) {
      const route = new URL(request.url).pathname.replace("/api/auth/", "");
      const state = transaction.state;

      if (route === "sign-up/email") {
        state.user = {
          id: failureStage === "wrong-owner-id" ? "unexpected-user" : OEG_OWNER.id,
          email: OEG_OWNER.email,
        };
        state.accountCreated = true;
        state.session = {
          id: "bootstrap-session",
          userId: state.user.id,
          activeOrganizationId: null,
        };
        const headers = new Headers({ "content-type": "application/json" });
        headers.append(
          "set-cookie",
          "__Secure-oeg-bootstrap.session_token=test-session; Path=/; Secure; HttpOnly",
        );
        return new Response(
          JSON.stringify({ user: { id: state.user.id }, token: "test-token" }),
          { status: 200, headers },
        );
      }

      if (route === "organization/create") {
        if (failureStage === "organization") {
          return new Response("{}", { status: 500 });
        }
        state.organization = { id: "bootstrap-organization", slug: "oeg-office" };
        if (failureStage !== "membership") {
          state.membership = {
            userId: state.user.id,
            organizationId: state.organization.id,
            role: "owner",
          };
        }
        if (failureStage !== "active-organization") {
          state.session.activeOrganizationId = state.organization.id;
        }
        return new Response(
          JSON.stringify({
            id: state.organization.id,
            members:
              failureStage === "membership"
                ? []
                : [{ userId: state.user.id, role: "owner" }],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (route === "get-session") {
        return new Response(
          JSON.stringify({
            user: { id: state.user.id },
            session: {
              activeOrganizationId:
                failureStage === "active-organization"
                  ? "unexpected-organization"
                  : state.session.activeOrganizationId,
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      if (route === "sign-out") {
        if (failureStage === "session-revocation") {
          return new Response("{}", { status: 500 });
        }
        if (failureStage !== "session-remains") {
          state.session = null;
        }
        return new Response("{}", { status: 200 });
      }

      throw new Error(`Unexpected Better Auth route: ${route}`);
    },
  });
}

for (const failureStage of [
  "wrong-owner-id",
  "organization",
  "membership",
  "active-organization",
  "session-revocation",
  "session-remains",
]) {
  test(`rolls back bootstrap state when ${failureStage} fails`, async () => {
    const { database, committed } = makeBootstrapDatabase();

    await assert.rejects(
      runBootstrap(
        database,
        "test-only-secret",
        "test-only-password",
        makeBootstrapAuthFactory(failureStage),
      ),
      BootstrapAbort,
    );

    assert.deepEqual(committed, emptyBootstrapState());
  });
}

test("refuses a second bootstrap after a successful first attempt", async () => {
  const { database, committed } = makeBootstrapDatabase();

  await runBootstrap(
    database,
    "test-only-secret",
    "test-only-password",
    makeBootstrapAuthFactory(),
  );
  await assert.rejects(
    runBootstrap(
      database,
      "test-only-secret",
      "test-only-password",
      makeBootstrapAuthFactory(),
    ),
    /existing user/,
  );

  assert.equal(committed.user.id, OEG_OWNER.id);
  assert.equal(committed.accountCreated, true);
  assert.equal(committed.organization.id, "bootstrap-organization");
  assert.equal(committed.membership.role, "owner");
  assert.equal(committed.session, null);
});

test("serializes concurrent bootstrap attempts and commits only one", async () => {
  const { database, committed } = makeBootstrapDatabase();

  const results = await Promise.allSettled([
    runBootstrap(
      database,
      "test-only-secret",
      "test-only-password",
      makeBootstrapAuthFactory(),
    ),
    runBootstrap(
      database,
      "test-only-secret",
      "test-only-password",
      makeBootstrapAuthFactory(),
    ),
  ]);

  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.filter((result) => result.status === "rejected").length, 1);
  assert.equal(committed.user.id, OEG_OWNER.id);
  assert.equal(committed.organization.id, "bootstrap-organization");
});
