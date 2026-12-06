/**
 * Lightweight structured logging foundation.
 *
 * Emits one JSON object per line through `console.error`, which is captured by
 * the hosting platform's log drain (Vercel) — no paid observability service and
 * no extra infrastructure. It is dependency-free on purpose so it can be unit
 * tested in isolation (the same pattern as `@/lib/db/tenant-context`).
 *
 * Guarantees:
 *  - Never throws: logging must never break a request. A serialisation failure
 *    degrades to a minimal line.
 *  - Never logs secrets: values under sensitive keys (password, secret, token,
 *    authorization, cookie, credential, api key) are redacted, and anything that
 *    looks like a PostgreSQL connection string is redacted even inside a free
 *    text field.
 *  - Request correlation: when the caller supplies the incoming request headers,
 *    a platform request id (`x-request-id` / `x-vercel-id` / `cf-ray`) is
 *    attached so a server log line can be matched to an upstream request.
 */

export type LogFields = Record<string, unknown>;

const SENSITIVE_KEY_PATTERN =
  /pass|secret|token|authorization|cookie|credential|api[-_]?key/i;
const CONNECTION_STRING_PATTERN = /postgres(ql)?:\/\/\S+/gi;
const REDACTED = "[redacted]";
const MAX_DEPTH = 3;

export function resolveRequestId(headers?: Headers): string | undefined {
  if (!headers) {
    return undefined;
  }
  const id =
    headers.get("x-request-id") ??
    headers.get("x-vercel-id") ??
    headers.get("cf-ray");
  const trimmed = id?.trim();
  return trimmed ? trimmed : undefined;
}

function redactString(value: string): string {
  return value.replace(CONNECTION_STRING_PATTERN, REDACTED);
}

function describeError(error: unknown, depth = 0): unknown {
  if (error instanceof Error) {
    const candidate = error as Error & {
      code?: unknown;
      detail?: unknown;
      constraint?: unknown;
      cause?: unknown;
    };
    const described: Record<string, unknown> = {
      name: error.name,
      message: redactString(error.message),
    };
    if (candidate.code !== undefined) {
      described.code = String(candidate.code);
    }
    if (candidate.constraint !== undefined) {
      described.constraint = String(candidate.constraint);
    }
    if (candidate.detail !== undefined) {
      described.detail = redactString(String(candidate.detail));
    }
    if (candidate.cause !== undefined && depth < MAX_DEPTH) {
      described.cause = describeError(candidate.cause, depth + 1);
    }
    if (process.env.NODE_ENV !== "production" && error.stack) {
      described.stack = redactString(error.stack);
    }
    return described;
  }
  return { message: redactString(String(error)) };
}

function sanitize(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === "string") {
    return redactString(value);
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (depth >= MAX_DEPTH) {
    return "[truncated]";
  }
  if (value instanceof Error) {
    return describeError(value, depth);
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitize(item, depth + 1));
  }
  if (typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      output[key] = SENSITIVE_KEY_PATTERN.test(key)
        ? REDACTED
        : sanitize(item, depth + 1);
    }
    return output;
  }
  return "[unserializable]";
}

function emit(record: Record<string, unknown>): void {
  try {
    console.error(JSON.stringify(record));
  } catch {
    // Never let logging throw; fall back to a minimal, safe line.
    console.error(`{"level":"error","event":"logger_serialization_failed"}`);
  }
}

/**
 * Logs an error with structured context. `event` is a stable, greppable name
 * (e.g. "audit_log.insert_failed"); `fields` are merged as top-level keys after
 * redaction.
 */
export function logError(
  event: string,
  error: unknown,
  fields?: LogFields,
  requestHeaders?: Headers,
): void {
  try {
    const record: Record<string, unknown> = {
      level: "error",
      event,
      time: new Date().toISOString(),
    };

    const requestId = resolveRequestId(requestHeaders);
    if (requestId) {
      record.requestId = requestId;
    }

    record.error = describeError(error);

    if (fields) {
      const safe = sanitize(fields, 0);
      if (safe && typeof safe === "object" && !Array.isArray(safe)) {
        Object.assign(record, safe as Record<string, unknown>);
      }
    }

    emit(record);
  } catch {
    // Absolutely never throw from logging: a throwing getter or an exotic
    // object must not break the request. Degrade to a minimal, safe line.
    emit({ level: "error", event, time: new Date().toISOString() });
  }
}
