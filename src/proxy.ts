import { auth } from "@/lib/auth";
import { logAuthError } from "@/lib/auth/log-auth-error";
import { NextResponse, type NextRequest } from "next/server";

export async function proxy(request: NextRequest) {
  if (!auth) {
    return new Response("Authentication is temporarily unavailable.", {
      status: 503,
    });
  }

  try {
    const session = await auth.api.getSession({
      headers: request.headers,
    });

    if (!session?.user) {
      return NextResponse.redirect(new URL("/auth/signin", request.url));
    }

    return NextResponse.next();
  } catch (error) {
    logAuthError("auth.proxy_session_failed", error, {
      path: request.nextUrl.pathname,
    }, request.headers);
    return new Response("Authentication is temporarily unavailable.", {
      status: 503,
    });
  }
}

export const config = {
  matcher: [
    "/",
    "/administration/:path*",
    "/crm-clients/:path*",
    "/dashboard/:path*",
    "/divisions/:path*",
    "/follow-ups/:path*",
    "/overview/:path*",
    "/projects/:path*",
    "/reports/:path*",
    "/sales-pipeline/:path*",
    "/settings/:path*",
  ],
};
