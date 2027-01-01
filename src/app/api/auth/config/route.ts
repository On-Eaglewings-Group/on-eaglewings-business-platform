import { NextResponse } from "next/server";
import { connection } from "next/server";
import { authConfigStatus } from "@/lib/auth";

export async function GET() {
  await connection();
  return NextResponse.json(
    {
      emailAndPasswordEnabled: authConfigStatus.emailAndPasswordEnabled,
      publicRegistrationEnabled: authConfigStatus.publicRegistrationEnabled,
      googleSignInEnabled: authConfigStatus.googleSignInEnabled,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
