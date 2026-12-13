import { createHmac } from "node:crypto";

export const PUBLIC_ENQUIRY_ORGANIZATION_SLUG = "oeg-office";
export const PUBLIC_ENQUIRY_ORGANIZATION_NAME = "OEG Office";
export const PUBLIC_ENQUIRY_RATE_LIMIT = 5;
export const PUBLIC_ENQUIRY_RATE_WINDOW_MS = 60 * 60 * 1_000;
export const PUBLIC_ENQUIRY_DUPLICATE_WINDOW_MS = 10 * 60 * 1_000;

export type PublicEnquiryOrganization = {
  id: string;
  slug: string;
  name: string;
};

export type PublicEnquiryFingerprintInput = {
  companyName?: string;
  contactName: string;
  email: string;
  phone?: string;
  enquiryType: "sales" | "support" | "partnership" | "general";
  division?: string;
  location?: string;
  message: string;
};

export function resolvePublicEnquiryOrganizationId(
  configuredId: string | undefined,
  organization: PublicEnquiryOrganization | undefined,
): string | null {
  const id = configuredId?.trim();
  if (!id || !organization) return null;
  if (
    organization.id !== id ||
    organization.slug !== PUBLIC_ENQUIRY_ORGANIZATION_SLUG ||
    organization.name !== PUBLIC_ENQUIRY_ORGANIZATION_NAME
  ) {
    return null;
  }
  return id;
}

export function createPublicEnquiryRateLimitKey(
  organizationId: string,
  clientAddress: string,
  secret: string,
  now: number,
): string {
  const hourBucket = Math.floor(now / PUBLIC_ENQUIRY_RATE_WINDOW_MS);
  const digest = createHmac("sha256", secret)
    .update("oeg-public-enquiry:rate:v1\0")
    .update(JSON.stringify([organizationId, hourBucket, clientAddress || "unknown"]))
    .digest("hex");

  return "oeg-public-enquiry:v1:" + hourBucket + ":" + digest;
}

export function getPublicEnquiryRateLimitRetryAfterSeconds(now: number): number {
  const nextHour = (Math.floor(now / PUBLIC_ENQUIRY_RATE_WINDOW_MS) + 1) *
    PUBLIC_ENQUIRY_RATE_WINDOW_MS;
  return Math.max(1, Math.ceil((nextHour - now) / 1_000));
}

export function createPublicEnquiryFingerprint(
  organizationId: string,
  enquiry: PublicEnquiryFingerprintInput,
  secret: string,
): string {
  const canonicalPayload = [
    organizationId,
    enquiry.companyName ?? null,
    enquiry.contactName,
    enquiry.email,
    enquiry.phone ?? null,
    enquiry.enquiryType,
    enquiry.division ?? null,
    enquiry.location ?? null,
    enquiry.message,
  ];

  return createHmac("sha256", secret)
    .update("oeg-public-enquiry:idempotency:v1\0")
    .update(JSON.stringify(canonicalPayload))
    .digest("hex");
}
