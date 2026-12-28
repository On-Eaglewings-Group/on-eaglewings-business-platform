"use client";

import { useCallback, useState } from "react";
import { authClient } from "@/lib/auth-client";
import { OEG_OWNER } from "@/lib/auth/google-owner-policy";

interface AuthStateUser {
  id: string;
  name: string | null;
  email: string | null;
  image: string | null;
  emailVerified: boolean;
}

/**
 * Browser-side authentication hook backed by Better Auth's React client.
 */
export function useOegAuth() {
  const { data: sessionData, isPending, error: sessionError } = authClient.useSession();
  const [actionError, setActionError] = useState<Error | null>(null);

  const signIn = useCallback(async () => {
      setActionError(null);
      const { error } = await authClient.signIn.social({
        provider: "google",
        loginHint: OEG_OWNER.email,
        callbackURL: "/auth/oauth-complete",
        errorCallbackURL: "/auth/signin?error=google_oauth_failed",
      });
      if (error) {
        setActionError(new Error(error.message || "Sign in failed"));
      }
    }, []);

  const signOut = useCallback(async () => {
    setActionError(null);
    const { error } = await authClient.signOut();
    if (error) {
      setActionError(new Error(error.message || "Sign out failed"));
    }
  }, []);

  const user: AuthStateUser | null = sessionData?.user
    ? {
        id: sessionData.user.id,
        name: sessionData.user.name ?? null,
        email: sessionData.user.email ?? null,
        image: sessionData.user.image ?? null,
        emailVerified: Boolean(sessionData.user.emailVerified),
      }
    : null;

  return {
    user,
    isLoading: isPending,
    error: actionError ?? (sessionError ? new Error(sessionError.message) : null),
    signedIn: Boolean(user),
    organizationId: sessionData?.session?.activeOrganizationId ?? null,
    role: null as string | null,
    signIn,
    signOut,
  };
}

/**
 * Provides the auth state wrapper to the component tree.
 */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
