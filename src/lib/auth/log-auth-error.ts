import { logError } from "../observability/logger.ts";

function findSqlState(error: unknown, depth = 0): string | undefined {
  if (depth > 3 || !error || typeof error !== "object") return undefined;
  const candidate = error as { code?: unknown; cause?: unknown };
  if (typeof candidate.code === "string" && /^[0-9A-Z]{5}$/.test(candidate.code)) {
    return candidate.code;
  }
  return findSqlState(candidate.cause, depth + 1);
}

function safeDatabaseMessage(sqlState?: string): string {
  if (sqlState === "42P01") return "An authentication database object is missing.";
  if (sqlState === "3F000") return "The authentication database schema is missing.";
  if (sqlState === "42501") return "The authentication database role lacks a required privilege.";
  if (sqlState?.startsWith("08")) return "The authentication database connection failed.";
  if (sqlState?.startsWith("28")) return "The authentication database rejected its configured role.";
  return "The authentication operation failed.";
}

function findSafeAuthCode(error: unknown, depth = 0): string | undefined {
  if (depth > 3 || !error || typeof error !== "object") return undefined;
  const candidate = error as {
    code?: unknown;
    body?: { code?: unknown };
    cause?: unknown;
  };
  for (const value of [candidate.code, candidate.body?.code]) {
    if (typeof value === "string" && /^[A-Z][A-Z0-9_]{1,63}$/.test(value)) {
      return value;
    }
  }
  return findSafeAuthCode(candidate.cause, depth + 1);
}

function findSafeErrorType(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const name = (error as { name?: unknown }).name;
  return typeof name === "string" && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name)
    ? name
    : undefined;
}

export function logAuthError(
  event: string,
  error: unknown,
  fields?: Record<string, unknown>,
  requestHeaders?: Headers,
): void {
  const sqlState = findSqlState(error);
  const authCode = findSafeAuthCode(error);
  const errorType = findSafeErrorType(error);
  const safeError = new Error(safeDatabaseMessage(sqlState));
  safeError.name = "AuthOperationError";
  if (sqlState) Object.assign(safeError, { code: sqlState });
  logError(event, safeError, {
    ...fields,
    ...(errorType ? { authErrorType: errorType } : {}),
    ...(authCode ? { authErrorCode: authCode } : {}),
  }, requestHeaders);
}
