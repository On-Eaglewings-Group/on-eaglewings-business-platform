import { connection } from "next/server";
import { withTenantDatabase } from "@/db/database";
import {
  CrmAccountNotFoundError,
  crmAccountErrorResponse,
  getAccount,
  parseAccountId,
  parseAccountRequest,
  updateAccount,
} from "@/lib/crm/accounts";
import {
  requireActiveOrganization,
  requireSameOrigin,
} from "@/lib/auth/organization-access";

type AccountRouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(request: Request, { params }: AccountRouteContext) {
  await connection();
  try {
    const context = await requireActiveOrganization(request.headers);

    return await withTenantDatabase(context.organizationId, async () => {
    const { id } = await params;
    const account = await getAccount(context, parseAccountId(id));
    if (!account) throw new CrmAccountNotFoundError();

    return Response.json(
      { account },
      { headers: { "Cache-Control": "no-store" } },
    );
    });
  } catch (error) {
    return crmAccountErrorResponse(error, request.headers);
  }
}

export async function PATCH(request: Request, { params }: AccountRouteContext) {
  try {
    requireSameOrigin(request);
    const context = await requireActiveOrganization(request.headers);

    return await withTenantDatabase(context.organizationId, async () => {
    const { id } = await params;
    const accountId = parseAccountId(id);
    const input = await parseAccountRequest(request, true);
    const account = await updateAccount(context, accountId, input);
    if (!account) throw new CrmAccountNotFoundError();

    return Response.json(
      { account },
      { headers: { "Cache-Control": "no-store" } },
    );
    });
  } catch (error) {
    return crmAccountErrorResponse(error, request.headers);
  }
}
