import { NextResponse } from "next/server";
import { authConfigStatus } from "@/lib/auth";

export function GET() {
  return NextResponse.json(
    {
      googleOAuthConfigured: authConfigStatus.googleOAuth.configured,
      missingVariables: authConfigStatus.googleOAuth.missingVariables,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
