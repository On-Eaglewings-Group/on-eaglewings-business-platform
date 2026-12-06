import { connection } from "next/server";
import { withTenantDatabase } from "@/db/database";
import {
  createAccount,
  crmAccountErrorResponse,
  listAccounts,
  parseAccountFilters,
  parseAccountRequest,
} from "@/lib/crm/accounts";
import {
  requireActiveOrganization,
  requireSameOrigin,
} from "@/lib/auth/organization-access";

export async function GET(request: Request) {
  await connection();
  try {
    const context = await requireActiveOrganization(request.headers);

    return await withTenantDatabase(context.organizationId, async () => {
    const url = new URL(request.url);
    const filters = parseAccountFilters(url.searchParams);
    const result = await listAccounts(context, filters);
    return Response.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
    });
  } catch (error) {
    return crmAccountErrorResponse(error, request.headers);
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const context = await requireActiveOrganization(request.headers);

    return await withTenantDatabase(context.organizationId, async () => {
    const input = await parseAccountRequest(request, false);
    const account = await createAccount(context, input);
    return Response.json(
      { account },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
    });
  } catch (error) {
    return crmAccountErrorResponse(error, request.headers);
  }
}
