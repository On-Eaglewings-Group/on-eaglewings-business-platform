import { NextResponse } from "next/server";
import { authConfigStatus } from "@/lib/auth";

export function GET() {
  return NextResponse.json(
    {
      emailAndPasswordEnabled: authConfigStatus.emailAndPasswordEnabled,
      publicRegistrationEnabled: authConfigStatus.publicRegistrationEnabled,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
