import "server-only";
import {
  and,
  count,
  desc,
  eq,
  ilike,
  or,
  type SQL,
} from "drizzle-orm";
import { OrganizationAccessError, requireActiveOrganization } from "@/lib/auth/organization-access";
import { businessSchema } from "@/db/database";
import { requireDatabase } from "@/lib/api/helpers";
import { logError } from "@/lib/observability/logger";
import { readBoundedRequestBody, RequestBodyError } from "@/lib/crm/request-body";

const { crmAccounts } = businessSchema;

const accountTypes = ["business", "individual"] as const;
const accountStatuses = ["prospect", "active", "inactive", "archived"] as const;
const pageSize = 25;
const maxRequestBodyBytes = 20_000;

type OrganizationContext = Awaited<ReturnType<typeof requireActiveOrganization>>;
type AccountSelection = Pick<
  typeof crmAccounts.$inferSelect,
  | "id"
  | "accountType"
  | "name"
  | "legalName"
  | "email"
  | "telephone"
  | "websiteUrl"
  | "linkedinUrl"
  | "countryCode"
  | "region"
  | "city"
  | "address"
  | "accountStatus"
  | "leadSource"
  | "identifiedNeed"
  | "proposedSolution"
  | "createdAt"
  | "updatedAt"
>;

type AccountInput = Partial<
  Pick<
    typeof crmAccounts.$inferInsert,
    | "accountType"
    | "name"
    | "legalName"
    | "email"
    | "telephone"
    | "websiteUrl"
    | "linkedinUrl"
    | "countryCode"
    | "region"
    | "city"
    | "address"
    | "accountStatus"
    | "leadSource"
    | "identifiedNeed"
    | "proposedSolution"
  >
>;

export class CrmAccountInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CrmAccountInputError";
  }
}

export class CrmAccountNotFoundError extends Error {
  constructor() {
    super("Account not found.");
    this.name = "CrmAccountNotFoundError";
  }
}

const accountSelection = {
  id: crmAccounts.id,
  accountType: crmAccounts.accountType,
  name: crmAccounts.name,
  legalName: crmAccounts.legalName,
  email: crmAccounts.email,
  telephone: crmAccounts.telephone,
  websiteUrl: crmAccounts.websiteUrl,
  linkedinUrl: crmAccounts.linkedinUrl,
  countryCode: crmAccounts.countryCode,
  region: crmAccounts.region,
  city: crmAccounts.city,
  address: crmAccounts.address,
  accountStatus: crmAccounts.accountStatus,
  leadSource: crmAccounts.leadSource,
  identifiedNeed: crmAccounts.identifiedNeed,
  proposedSolution: crmAccounts.proposedSolution,
  createdAt: crmAccounts.createdAt,
  updatedAt: crmAccounts.updatedAt,
} satisfies Record<keyof AccountSelection, (typeof crmAccounts)[keyof typeof crmAccounts]>;

function getDatabase() {
  return requireDatabase();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOwn(value: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function readText(
  value: Record<string, unknown>,
  key: string,
  maxLength: number,
  nullable = true,
): string | null | undefined {
  if (!hasOwn(value, key)) {
    return undefined;
  }

  const raw = value[key];
  if (raw === null) {
    if (!nullable) {
      throw new CrmAccountInputError(`${key} is required.`);
    }
    return null;
  }
  if (typeof raw !== "string") {
    throw new CrmAccountInputError(`${key} must be a string.`);
  }

  const normalized = raw.trim();
  if (!normalized) {
    if (!nullable) {
      throw new CrmAccountInputError(`${key} is required.`);
    }
    return null;
  }
  if (normalized.length > maxLength) {
    throw new CrmAccountInputError(`${key} is too long.`);
  }
  return normalized;
}

function readEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new CrmAccountInputError(`${field} is invalid.`);
  }
  return value as T;
}

const editableKeys = new Set([
  "accountType",
  "name",
  "legalName",
  "email",
  "telephone",
  "websiteUrl",
  "linkedinUrl",
  "countryCode",
  "region",
  "city",
  "address",
  "accountStatus",
  "leadSource",
  "identifiedNeed",
  "proposedSolution",
]);

export function parseAccountInput(
  raw: unknown,
  partial: boolean,
): AccountInput {
  if (!isRecord(raw)) {
    throw new CrmAccountInputError("The request body must be an object.");
  }
  for (const key of Object.keys(raw)) {
    if (!editableKeys.has(key)) {
      throw new CrmAccountInputError("The request contains an unsupported field.");
    }
  }

  const result: AccountInput = {};

  const name = readText(raw, "name", 200, false);
  if (name !== undefined && name !== null) {
    result.name = name;
  } else if (!partial) {
    throw new CrmAccountInputError("name is required.");
  }

  if (hasOwn(raw, "accountType")) {
    result.accountType = readEnum(raw.accountType, accountTypes, "accountType");
  } else if (!partial) {
    throw new CrmAccountInputError("accountType is required.");
  }

  if (hasOwn(raw, "accountStatus")) {
    result.accountStatus = readEnum(
      raw.accountStatus,
      accountStatuses,
      "accountStatus",
    );
  } else if (!partial) {
    result.accountStatus = "prospect";
  }

  const legalName = readText(raw, "legalName", 240);
  if (legalName !== undefined) result.legalName = legalName;

  const email = readText(raw, "email", 320);
  if (email !== undefined) {
    if (email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new CrmAccountInputError("email is invalid.");
    }
    result.email = email;
  }

  const telephone = readText(raw, "telephone", 50);
  if (telephone !== undefined) result.telephone = telephone;

  const websiteUrl = readText(raw, "websiteUrl", 2048);
  if (websiteUrl !== undefined) {
    validateHttpUrl(websiteUrl, "websiteUrl");
    result.websiteUrl = websiteUrl;
  }

  const linkedinUrl = readText(raw, "linkedinUrl", 2048);
  if (linkedinUrl !== undefined) {
    validateHttpUrl(linkedinUrl, "linkedinUrl");
    result.linkedinUrl = linkedinUrl;
  }

  const countryCode = readText(raw, "countryCode", 2);
  if (countryCode !== undefined) {
    const normalized = countryCode?.toUpperCase() ?? null;
    if (normalized !== null && !/^[A-Z]{2}$/.test(normalized)) {
      throw new CrmAccountInputError("countryCode must contain two letters.");
    }
    result.countryCode = normalized;
  }

  const region = readText(raw, "region", 120);
  if (region !== undefined) result.region = region;

  const city = readText(raw, "city", 120);
  if (city !== undefined) result.city = city;

  const address = readText(raw, "address", 5000);
  if (address !== undefined) result.address = address;

  const leadSource = readText(raw, "leadSource", 100);
  if (leadSource !== undefined) result.leadSource = leadSource;

  const identifiedNeed = readText(raw, "identifiedNeed", 5000);
  if (identifiedNeed !== undefined) result.identifiedNeed = identifiedNeed;

  const proposedSolution = readText(raw, "proposedSolution", 5000);
  if (proposedSolution !== undefined) result.proposedSolution = proposedSolution;

  if (partial && Object.keys(result).length === 0) {
    throw new CrmAccountInputError("At least one account field is required.");
  }

  return result;
}

function validateHttpUrl(value: string | null, field: string): void {
  if (value === null) return;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error();
    }
    if (url.username || url.password) {
      throw new Error();
    }
  } catch {
    throw new CrmAccountInputError(
      `${field} must be an HTTP or HTTPS URL without embedded credentials.`,
    );
  }
}

export function parseAccountFilters(searchParams: URLSearchParams) {
  const search = searchParams.get("search")?.trim() ?? "";
  if (search.length > 100) {
    throw new CrmAccountInputError("search is too long.");
  }

  const statusValue = searchParams.get("status");
  const status =
    statusValue && statusValue !== "all"
      ? readEnum(statusValue, accountStatuses, "status")
      : undefined;

  const typeValue = searchParams.get("accountType");
  const accountType =
    typeValue && typeValue !== "all"
      ? readEnum(typeValue, accountTypes, "accountType")
      : undefined;

  const pageValue = searchParams.get("page") ?? "1";
  if (!/^[1-9]\d*$/.test(pageValue)) {
    throw new CrmAccountInputError("page is invalid.");
  }
  const page = Number(pageValue);
  if (!Number.isSafeInteger(page) || page > 10000) {
    throw new CrmAccountInputError("page is invalid.");
  }

  return { search, status, accountType, page };
}

export async function parseAccountRequest(
  request: Request,
  partial: boolean,
): Promise<AccountInput> {
  const contentType = request.headers
    .get("content-type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  if (contentType !== "application/json") {
    throw new CrmAccountInputError("Content-Type must be application/json.");
  }

  let body: string;
  try {
    body = await readBoundedRequestBody(request, maxRequestBodyBytes);
  } catch (error) {
    if (error instanceof RequestBodyError) {
      throw new CrmAccountInputError(error.message);
    }
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new CrmAccountInputError("The request body must be valid JSON.");
  }
  return parseAccountInput(parsed, partial);
}

export function parseAccountId(id: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw new CrmAccountInputError("Account ID is invalid.");
  }
  return id;
}

export async function listAccounts(
  context: OrganizationContext,
  filters: ReturnType<typeof parseAccountFilters>,
) {
  const database = getDatabase();
  const conditions: SQL[] = [eq(crmAccounts.organizationId, context.organizationId)];

  if (filters.status) {
    conditions.push(eq(crmAccounts.accountStatus, filters.status));
  }
  if (filters.accountType) {
    conditions.push(eq(crmAccounts.accountType, filters.accountType));
  }
  if (filters.search) {
    const pattern = `%${filters.search}%`;
    const searchCondition = or(
      ilike(crmAccounts.name, pattern),
      ilike(crmAccounts.legalName, pattern),
      ilike(crmAccounts.email, pattern),
      ilike(crmAccounts.telephone, pattern),
    );
    if (searchCondition) conditions.push(searchCondition);
  }

  const where = and(...conditions);
  const offset = (filters.page - 1) * pageSize;
  const [accounts, matchingCount, statusCounts] = await Promise.all([
    database
      .select(accountSelection)
      .from(crmAccounts)
      .where(where)
      .orderBy(desc(crmAccounts.updatedAt), desc(crmAccounts.createdAt))
      .limit(pageSize)
      .offset(offset),
    database.select({ total: count() }).from(crmAccounts).where(where),
    database
      .select({
        status: crmAccounts.accountStatus,
        total: count(),
      })
      .from(crmAccounts)
      .where(eq(crmAccounts.organizationId, context.organizationId))
      .groupBy(crmAccounts.accountStatus),
  ]);

  const stats = { total: 0, active: 0, prospect: 0 };
  for (const item of statusCounts) {
    stats.total += item.total;
    if (item.status === "active") stats.active = item.total;
    if (item.status === "prospect") stats.prospect = item.total;
  }

  return {
    accounts,
    page: filters.page,
    pageSize,
    total: matchingCount[0]?.total ?? 0,
    stats,
  };
}

export async function getAccount(
  context: OrganizationContext,
  id: string,
): Promise<AccountSelection | undefined> {
  const database = getDatabase();
  const [account] = await database
    .select(accountSelection)
    .from(crmAccounts)
    .where(
      and(
        eq(crmAccounts.id, id),
        eq(crmAccounts.organizationId, context.organizationId),
      ),
    )
    .limit(1);
  return account;
}

export async function createAccount(
  context: OrganizationContext,
  input: AccountInput,
): Promise<AccountSelection> {
  const database = getDatabase();
  if (!input.name || !input.accountType) {
    throw new CrmAccountInputError("name and accountType are required.");
  }

  const [account] = await database
    .insert(crmAccounts)
    .values({
      ...input,
      name: input.name,
      accountType: input.accountType,
      accountStatus: input.accountStatus ?? "prospect",
      organizationId: context.organizationId,
    })
    .returning(accountSelection);

  if (!account) {
    throw new Error("Account creation returned no record.");
  }
  return account;
}

export async function updateAccount(
  context: OrganizationContext,
  id: string,
  input: AccountInput,
): Promise<AccountSelection | undefined> {
  const database = getDatabase();
  const [account] = await database
    .update(crmAccounts)
    .set({ ...input, updatedAt: new Date() })
    .where(
      and(
        eq(crmAccounts.id, id),
        eq(crmAccounts.organizationId, context.organizationId),
      ),
    )
    .returning(accountSelection);
  return account;
}

const responseHeaders = { "Cache-Control": "no-store" };

export function crmAccountErrorResponse(
  error: unknown,
  requestHeaders?: Headers,
): Response {
  if (error instanceof OrganizationAccessError) {
    return Response.json(
      { error: error.message },
      { status: error.status, headers: responseHeaders },
    );
  }
  if (error instanceof CrmAccountInputError) {
    return Response.json(
      { error: error.message },
      { status: 400, headers: responseHeaders },
    );
  }
  if (error instanceof CrmAccountNotFoundError) {
    return Response.json(
      { error: error.message },
      { status: 404, headers: responseHeaders },
    );
  }

  logError("crm_account.operation_failed", error, undefined, requestHeaders);
  return Response.json(
    { error: "Unable to complete the account operation." },
    { status: 500, headers: responseHeaders },
  );
}
