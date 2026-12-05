"use client";

import { createAuthClient } from "better-auth/react";
import { organizationClient } from "better-auth/client/plugins";

export const LOCAL_AUTH_ORIGIN = "http://localhost:3000";

export const authClient = createAuthClient({
  baseURL:
    process.env.NODE_ENV === "production"
      ? process.env.NEXT_PUBLIC_BASE_URL || undefined
      : LOCAL_AUTH_ORIGIN,
  plugins: [organizationClient()],
});
