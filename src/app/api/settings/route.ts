import { eq } from "drizzle-orm";
import { connection } from "next/server";
import { authTables } from "@/db/database";
import { auth } from "@/lib/auth";
import {
  OrganizationAccessError,
  requireSameOrigin,
} from "@/lib/auth/organization-access";
import {
  NO_STORE_HEADERS,
  apiErrorResponse,
  parseJsonObject,
  readStringField,
  requireGlobalDatabase,
} from "@/lib/api/helpers";

const allowedKeys = new Set(["name"]);

export async function GET(request: Request) {
  await connection();
  try {
    if (!auth) {
      throw new OrganizationAccessError(
        "Authentication is temporarily unavailable.",
        503,
      );
    }
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session?.user) {
      throw new OrganizationAccessError("Authentication is required.", 401);
    }

    let organizationName: string | null = null;
    if (session.session.activeOrganizationId) {
      const database = requireGlobalDatabase();
      const [org] = await database
        .select({ name: authTables.organizations.name })
        .from(authTables.organizations)
        .where(eq(authTables.organizations.id, session.session.activeOrganizationId))
        .limit(1);
      organizationName = org?.name ?? null;
    }

    return Response.json(
      {
        user: {
          id: session.user.id,
          name: session.user.name,
          email: session.user.email,
          emailVerified: session.user.emailVerified,
        },
        activeOrganization: session.session.activeOrganizationId
          ? {
              id: session.session.activeOrganizationId,
              name: organizationName,
            }
          : null,
      },
      { headers: NO_STORE_HEADERS },
    );
  } catch (error) {
    return apiErrorResponse(error, "Unable to load settings.", "Settings get", request.headers);
  }
}

export async function PATCH(request: Request) {
  try {
    requireSameOrigin(request);
    if (!auth) {
      throw new OrganizationAccessError(
        "Authentication is temporarily unavailable.",
        503,
      );
    }
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session?.user) {
      throw new OrganizationAccessError("Authentication is required.", 401);
    }

    const body = await parseJsonObject(request, allowedKeys);
    const name = readStringField(body, "name", {
      required: true,
      maxLength: 120,
    })!;

    const database = requireGlobalDatabase();
    const [updated] = await database
      .update(authTables.users)
      .set({ name, updatedAt: new Date() })
      .where(eq(authTables.users.id, session.user.id))
      .returning({
        id: authTables.users.id,
        name: authTables.users.name,
        email: authTables.users.email,
        emailVerified: authTables.users.emailVerified,
      });

    return Response.json({ user: updated }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return apiErrorResponse(error, "Unable to update profile.", "Settings patch", request.headers);
  }
}
