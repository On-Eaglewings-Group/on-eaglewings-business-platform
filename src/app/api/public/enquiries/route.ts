import { and, eq, gte, isNull, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { connection } from "next/server";
import { NextResponse } from "next/server";
import {
  authTables,
  businessSchema,
  db,
  withTenantDatabase,
  type TenantDatabase,
} from "@/db/database";
import { logError } from "@/lib/observability/logger";
import { readBoundedRequestBody } from "@/lib/crm/request-body";
import {
  createPublicEnquiryFingerprint,
  createPublicEnquiryRateLimitKey,
  getPublicEnquiryRateLimitRetryAfterSeconds,
  PUBLIC_ENQUIRY_DUPLICATE_WINDOW_MS,
  PUBLIC_ENQUIRY_RATE_LIMIT,
  PUBLIC_ENQUIRY_RATE_WINDOW_MS,
  resolvePublicEnquiryOrganizationId,
} from "@/lib/public-enquiries/security";

const MAX_REQUEST_BODY_BYTES = 20_000;
const allowedKeys = new Set([
  "companyName",
  "contactName",
  "email",
  "phone",
  "enquiryType",
  "division",
  "location",
  "message",
]);
const enquiryTypes = ["sales", "support", "partnership", "general"] as const;

const RATE_LIMIT_CLEANUP_BATCH_SIZE = 500;

type EnquiryInput = {
  companyName?: string;
  contactName: string;
  email: string;
  phone?: string;
  enquiryType: (typeof enquiryTypes)[number];
  division?: string;
  location?: string;
  message: string;
};

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function isValidPhone(value: string): boolean {
  return /^\+?[\d\s\-()]{7,25}$/.test(value.trim());
}

function readOptionalText(
  body: Record<string, unknown>,
  key: string,
  maxLength: number,
): string | undefined {
  const value = body[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new Error(`${key} must be a string.`);

  const normalized = value.trim();
  if (!normalized) return undefined;
  if (normalized.length > maxLength) throw new Error(`${key} is too long.`);
  return normalized;
}

function readRequiredText(
  body: Record<string, unknown>,
  key: string,
  maxLength: number,
): string {
  const value = readOptionalText(body, key, maxLength);
  if (!value) throw new Error(`${key} is required.`);
  return value;
}

function parseEnquiry(body: unknown): EnquiryInput {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new Error("The request body must be an object.");
  }

  const record = body as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!allowedKeys.has(key)) throw new Error(`Unsupported field: ${key}.`);
  }

  const contactName = readRequiredText(record, "contactName", 120);
  const email = readRequiredText(record, "email", 320).toLowerCase();
  if (!isValidEmail(email)) throw new Error("email is invalid.");

  const phone = readOptionalText(record, "phone", 50);
  if (phone && !isValidPhone(phone)) throw new Error("phone is invalid.");

  const rawEnquiryType = record.enquiryType ?? "general";
  if (
    typeof rawEnquiryType !== "string" ||
    !enquiryTypes.includes(rawEnquiryType as (typeof enquiryTypes)[number])
  ) {
    throw new Error("enquiryType is invalid.");
  }

  return {
    companyName: readOptionalText(record, "companyName", 200),
    contactName,
    email,
    phone,
    enquiryType: rawEnquiryType as EnquiryInput["enquiryType"],
    division: readOptionalText(record, "division", 120),
    location: readOptionalText(record, "location", 120),
    message: readRequiredText(record, "message", 5_000),
  };
}

function getClientAddress(request: Request): string {
  const directAddress = request.headers.get("x-real-ip")?.trim();
  if (directAddress) return directAddress.slice(0, 128);

  const forwardedAddress = request.headers
    .get("x-forwarded-for")
    ?.split(",")[0]
    .trim();
  return (forwardedAddress || "unknown").slice(0, 128);
}

async function consumePublicEnquiryRateLimit(
  database: TenantDatabase,
  organizationId: string,
  clientAddress: string,
  secret: string,
  now: number,
): Promise<boolean> {
  const key = createPublicEnquiryRateLimitKey(
    organizationId,
    clientAddress,
    secret,
    now,
  );
  const expiredBefore = now - PUBLIC_ENQUIRY_RATE_WINDOW_MS;

  // Better Auth shares this table. The prefix isolates its entries from ours.
  await database.execute(sql`
    DELETE FROM auth.rate_limits
    WHERE ctid IN (
      SELECT ctid
      FROM auth.rate_limits
      WHERE key LIKE 'oeg-public-enquiry:v1:%'
        AND last_request < ${expiredBefore}
      ORDER BY last_request
      LIMIT ${RATE_LIMIT_CLEANUP_BATCH_SIZE}
    )
  `);

  const [entry] = await database
    .insert(authTables.rateLimits)
    .values({
      id: randomUUID(),
      key,
      count: 1,
      lastRequest: now,
    })
    .onConflictDoUpdate({
      target: authTables.rateLimits.key,
      set: {
        count: sql`${authTables.rateLimits.count} + 1`,
        lastRequest: now,
      },
    })
    .returning({ count: authTables.rateLimits.count });

  return (entry?.count ?? PUBLIC_ENQUIRY_RATE_LIMIT + 1) >
    PUBLIC_ENQUIRY_RATE_LIMIT;
}

function buildEnquiryNote(enquiry: EnquiryInput): string {
  return [
    `Public website enquiry (${enquiry.enquiryType})`,
    enquiry.division ? `Division: ${enquiry.division}` : undefined,
    enquiry.location ? `Location: ${enquiry.location}` : undefined,
    "",
    enquiry.message,
  ]
    .filter((line) => line !== undefined)
    .join("\n");
}

async function findRecentDuplicate(
  database: TenantDatabase,
  organizationId: string,
  enquiry: EnquiryInput,
  note: string,
  now: number,
): Promise<boolean> {
  const duplicateSince = new Date(now - PUBLIC_ENQUIRY_DUPLICATE_WINDOW_MS);
  const nameParts = enquiry.contactName.split(/\s+/);
  const firstName = nameParts.shift() ?? enquiry.contactName;
  const lastName = nameParts.join(" ") || null;
  const accountName = enquiry.companyName ?? enquiry.contactName;
  const accountType = enquiry.companyName ? "business" : "individual";
  const phone = enquiry.phone ?? null;
  const location = enquiry.location ?? null;

  const [duplicate] = await database
    .select({ id: businessSchema.crmAccounts.id })
    .from(businessSchema.crmAccounts)
    .innerJoin(
      businessSchema.crmContacts,
      and(
        eq(
          businessSchema.crmContacts.accountId,
          businessSchema.crmAccounts.id,
        ),
        eq(
          businessSchema.crmContacts.organizationId,
          organizationId,
        ),
        eq(businessSchema.crmContacts.isPrimary, true),
      ),
    )
    .innerJoin(
      businessSchema.crmNotes,
      and(
        eq(businessSchema.crmNotes.accountId, businessSchema.crmAccounts.id),
        eq(businessSchema.crmNotes.organizationId, organizationId),
      ),
    )
    .where(
      and(
        eq(businessSchema.crmAccounts.organizationId, organizationId),
        eq(businessSchema.crmAccounts.email, enquiry.email),
        eq(businessSchema.crmAccounts.accountType, accountType),
        eq(businessSchema.crmAccounts.name, accountName),
        eq(businessSchema.crmAccounts.leadSource, "Website enquiry"),
        phone
          ? eq(businessSchema.crmAccounts.telephone, phone)
          : isNull(businessSchema.crmAccounts.telephone),
        location
          ? eq(businessSchema.crmAccounts.city, location)
          : isNull(businessSchema.crmAccounts.city),
        gte(businessSchema.crmAccounts.createdAt, duplicateSince),
        eq(businessSchema.crmContacts.firstName, firstName),
        lastName
          ? eq(businessSchema.crmContacts.lastName, lastName)
          : isNull(businessSchema.crmContacts.lastName),
        eq(businessSchema.crmContacts.email, enquiry.email),
        phone
          ? eq(businessSchema.crmContacts.telephone, phone)
          : isNull(businessSchema.crmContacts.telephone),
        eq(businessSchema.crmNotes.note, note),
        gte(businessSchema.crmNotes.createdAt, duplicateSince),
      ),
    )
    .limit(1);

  return Boolean(duplicate);
}

function jsonError(message: string, status: number): Response {
  return NextResponse.json(
    { error: message },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request): Promise<Response> {
  await connection();

  const configuredOrganizationId =
    process.env.PUBLIC_ENQUIRY_ORGANIZATION_ID?.trim();
  const hmacSecret = process.env.BETTER_AUTH_SECRET?.trim();
  if (!configuredOrganizationId || !hmacSecret || !db) {
    return jsonError("Enquiries are temporarily unavailable.", 503);
  }

  let organizationId: string | null = null;
  let rateLimited = false;
  try {
    const [organization] = await db
      .select({
        id: authTables.organizations.id,
        slug: authTables.organizations.slug,
        name: authTables.organizations.name,
      })
      .from(authTables.organizations)
      .where(eq(authTables.organizations.id, configuredOrganizationId))
      .limit(1);
    organizationId = resolvePublicEnquiryOrganizationId(
      configuredOrganizationId,
      organization,
    );

    if (!organizationId) {
      return jsonError("Enquiries are temporarily unavailable.", 503);
    }

    const verifiedOrganizationId = organizationId;
    rateLimited = await withTenantDatabase(verifiedOrganizationId, (database) =>
      consumePublicEnquiryRateLimit(
        database,
        verifiedOrganizationId,
        getClientAddress(request),
        hmacSecret,
        Date.now(),
      ),
    );
  } catch (error) {
    logError("public_enquiry.preflight_failed", error, undefined, request.headers);
    return jsonError("Enquiries are temporarily unavailable.", 503);
  }

  if (!organizationId) {
    return jsonError("Enquiries are temporarily unavailable.", 503);
  }
  const verifiedOrganizationId = organizationId;
  if (rateLimited) {
    return NextResponse.json(
      { error: "Too many enquiries. Please try again later." },
      {
        status: 429,
        headers: {
          "Cache-Control": "no-store",
          "Retry-After": String(
            getPublicEnquiryRateLimitRetryAfterSeconds(Date.now()),
          ),
        },
      },
    );
  }

  let body: unknown;
  try {
    const contentType = request.headers
      .get("content-type")
      ?.split(";")[0]
      .trim()
      .toLowerCase();
    if (contentType !== "application/json") {
      return jsonError("Content-Type must be application/json.", 400);
    }

    const bodyText = await readBoundedRequestBody(request, MAX_REQUEST_BODY_BYTES);
    body = JSON.parse(bodyText);
  } catch {
    return jsonError("Invalid request body.", 400);
  }

  let enquiry: EnquiryInput;
  try {
    enquiry = parseEnquiry(body);
  } catch (error) {
    return jsonError(
      error instanceof Error ? error.message : "Invalid request body.",
      400,
    );
  }

  try {
    const result = await withTenantDatabase(
      verifiedOrganizationId,
      async (database) => {
        const fingerprint = createPublicEnquiryFingerprint(
          organizationId,
          enquiry,
          hmacSecret,
        );
        await database.execute(sql`
          SELECT pg_advisory_xact_lock(hashtextextended(${fingerprint}, 0))
        `);

        const note = buildEnquiryNote(enquiry);
        if (
          await findRecentDuplicate(
            database,
            verifiedOrganizationId,
            enquiry,
            note,
            Date.now(),
          )
        ) {
          return { kind: "duplicate" as const };
        }

        const accountId = randomUUID();
        const nameParts = enquiry.contactName.split(/\s+/);
        const firstName = nameParts.shift() ?? enquiry.contactName;
        const lastName = nameParts.join(" ") || null;

        await database.insert(businessSchema.crmAccounts).values({
          id: accountId,
          organizationId: verifiedOrganizationId,
          accountType: enquiry.companyName ? "business" : "individual",
          name: enquiry.companyName ?? enquiry.contactName,
          email: enquiry.email,
          telephone: enquiry.phone ?? null,
          city: enquiry.location ?? null,
          leadSource: "Website enquiry",
        });

        await database.insert(businessSchema.crmContacts).values({
          id: randomUUID(),
          organizationId: verifiedOrganizationId,
          accountId,
          firstName,
          lastName,
          email: enquiry.email,
          telephone: enquiry.phone ?? null,
          isPrimary: true,
        });

        await database.insert(businessSchema.crmNotes).values({
          id: randomUUID(),
          organizationId: verifiedOrganizationId,
          accountId,
          note,
        });

        return { kind: "created" as const };
      },
    );

    return NextResponse.json(
      { message: "Thank you. Your enquiry has been received." },
      {
        status: result.kind === "duplicate" ? 200 : 201,
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (error) {
    logError("public_enquiry.create_failed", error, undefined, request.headers);
    return jsonError("Enquiries are temporarily unavailable.", 503);
  }
}
