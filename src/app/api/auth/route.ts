import { NextResponse } from "next/server";
import { connection } from "next/server";
import { auth, getAuthConfigError } from "@/lib/auth";
import { logAuthError } from "@/lib/auth/log-auth-error";

export async function GET(request: Request) {
  await connection();
  const configError = getAuthConfigError();
  if (configError || !auth) {
    return NextResponse.json(
      { error: "Authentication is temporarily unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const session = await auth.api.getSession({
      headers: request.headers,
    });

    if (!session?.user) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401, headers: { "Cache-Control": "no-store" } }
      );
    }

    return NextResponse.json({
      user: {
        id: session.user.id,
        name: session.user.name,
        email: session.user.email,
        image: session.user.image ?? null,
        emailVerified: session.user.emailVerified,
      },
      activeOrganizationId: session.session.activeOrganizationId ?? null,
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    logAuthError("auth.session_lookup_failed", error, { path: "/api/auth" }, request.headers);
    return NextResponse.json(
      { error: "Unable to verify session.", code: "AUTH_SESSION_LOOKUP_FAILED" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function POST() {
  return NextResponse.json(
    { error: "Method not allowed. Use /api/auth/* Better Auth endpoints." },
    { status: 405 }
  );
}
