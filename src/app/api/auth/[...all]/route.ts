import { toNextJsHandler } from "better-auth/next-js";
import { NextResponse } from "next/server";
import { auth, getAuthConfigError } from "@/lib/auth";

const authHandler = auth ? toNextJsHandler(auth) : null;

function unconfiguredResponse() {
  return NextResponse.json(
    {
      error: "Authentication is temporarily unavailable.",
    },
    { status: 503, headers: { "Cache-Control": "no-store" } }
  );
}

async function dispatch(
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE",
  request: Request
) {
  const configError = getAuthConfigError();
  if (configError || !authHandler) {
    return unconfiguredResponse();
  }
  return authHandler[method](request);
}

export async function GET(request: Request) {
  return dispatch("GET", request);
}

export async function POST(request: Request) {
  return dispatch("POST", request);
}

export async function PATCH(request: Request) {
  return dispatch("PATCH", request);
}

export async function PUT(request: Request) {
  return dispatch("PUT", request);
}

export async function DELETE(request: Request) {
  return dispatch("DELETE", request);
}
