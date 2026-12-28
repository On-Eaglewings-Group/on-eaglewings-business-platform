const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ApiInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ApiInputError";
  }
}

export class ApiNotFoundError extends Error {
  constructor(message = "Record not found.") {
    super(message);
    this.name = "ApiNotFoundError";
  }
}

export class ApiConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ApiConflictError";
  }
}

export type ProjectType = "client" | "internal";

/** Keep internal work attached to an OEG division and separate from CRM clients. */
export function validateProjectClassification(
  projectType: ProjectType,
  clientAccountId: string | null,
  responsibleDivisionId: string | null,
): void {
  if (projectType === "client" && !clientAccountId) {
    throw new ApiInputError("A client project requires a CRM account.");
  }
  if (projectType === "internal" && clientAccountId) {
    throw new ApiInputError("An internal project cannot be linked to a client account.");
  }
  if (projectType === "internal" && !responsibleDivisionId) {
    throw new ApiInputError("An internal project must belong to an OEG division.");
  }
}

export function validateProjectProgress(progress: number | null | undefined): number {
  if (progress === null || progress === undefined) return 0;
  if (!Number.isInteger(progress) || progress < 0 || progress > 100) {
    throw new ApiInputError("progress must be a whole number from 0 to 100.");
  }
  return progress;
}

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export function parseUuid(value: string, label = "ID"): string {
  if (!isUuid(value)) {
    throw new ApiInputError(`${label} is invalid.`);
  }
  return value;
}

export function hasField(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

export function readStringField(
  record: Record<string, unknown>,
  key: string,
  options: { required?: boolean; maxLength: number },
): string | null | undefined {
  if (!hasField(record, key)) {
    if (options.required) {
      throw new ApiInputError(`${key} is required.`);
    }
    return undefined;
  }

  const raw = record[key];
  if (raw === null) {
    if (options.required) {
      throw new ApiInputError(`${key} is required.`);
    }
    return null;
  }
  if (typeof raw !== "string") {
    throw new ApiInputError(`${key} must be a string.`);
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    if (options.required) {
      throw new ApiInputError(`${key} is required.`);
    }
    return null;
  }
  if (trimmed.length > options.maxLength) {
    throw new ApiInputError(`${key} is too long.`);
  }
  return trimmed;
}

export function readEnumField<T extends string>(
  record: Record<string, unknown>,
  key: string,
  allowed: readonly T[],
  required = false,
): T | undefined {
  if (!hasField(record, key)) {
    if (required) {
      throw new ApiInputError(`${key} is required.`);
    }
    return undefined;
  }
  const value = record[key];
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new ApiInputError(`${key} is invalid.`);
  }
  return value as T;
}

export function readOptionalNumberField(
  record: Record<string, unknown>,
  key: string,
  options: { min?: number; max?: number } = {},
): number | null | undefined {
  if (!hasField(record, key)) return undefined;
  const raw = record[key];
  if (raw === null || raw === "") return null;
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value)) {
    throw new ApiInputError(`${key} must be a valid number.`);
  }
  if (options.min !== undefined && value < options.min) {
    throw new ApiInputError(`${key} must be at least ${options.min}.`);
  }
  if (options.max !== undefined && value > options.max) {
    throw new ApiInputError(`${key} must be at most ${options.max}.`);
  }
  return value;
}

export function readOptionalBooleanField(
  record: Record<string, unknown>,
  key: string,
): boolean | undefined {
  if (!hasField(record, key)) return undefined;
  const raw = record[key];
  if (typeof raw !== "boolean") {
    throw new ApiInputError(`${key} must be a boolean.`);
  }
  return raw;
}

export function readOptionalDateString(
  record: Record<string, unknown>,
  key: string,
): string | null | undefined {
  if (!hasField(record, key)) return undefined;
  const raw = record[key];
  if (raw === null || raw === "") return null;
  if (typeof raw !== "string") {
    throw new ApiInputError(`${key} must be a date string.`);
  }
  const trimmed = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw new ApiInputError(`${key} must use YYYY-MM-DD format.`);
  }
  const [y, m, d] = trimmed.split("-").map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getUTCFullYear() !== y ||
    parsed.getUTCMonth() !== m - 1 ||
    parsed.getUTCDate() !== d
  ) {
    throw new ApiInputError(`${key} is not a valid date.`);
  }
  return trimmed;
}

export function readOptionalTimestamp(
  record: Record<string, unknown>,
  key: string,
): Date | null | undefined {
  if (!hasField(record, key)) return undefined;
  const raw = record[key];
  if (raw === null || raw === "") return null;
  if (typeof raw !== "string") {
    throw new ApiInputError(`${key} must be a date/time string.`);
  }
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    readOptionalDateString({ [key]: trimmed }, key);
    return new Date(`${trimmed}T09:00:00Z`);
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new ApiInputError(`${key} is not a valid date.`);
  }
  return parsed;
}

export function validateOptionalHttpUrl(
  value: string | null | undefined,
  field: string,
): void {
  if (!value) return;
  try {
    const parsed = new URL(value);
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      parsed.username ||
      parsed.password
    ) {
      throw new Error();
    }
  } catch {
    throw new ApiInputError(
      `${field} must be an HTTP or HTTPS URL without embedded credentials.`,
    );
  }
}
