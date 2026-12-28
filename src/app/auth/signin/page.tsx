"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { authClient, LOCAL_AUTH_ORIGIN } from "@/lib/auth-client"
import { OEG_OWNER } from "@/lib/auth/google-owner-policy"
import { getSafeAuthErrorMessage } from "@/lib/auth/safe-auth-error"

type AuthStatus = {
  googleOAuthConfigured: boolean
  missingVariables: string[]
}

export default function SignInPage() {
  const [status, setStatus] = useState<AuthStatus | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (
      process.env.NODE_ENV !== "production" &&
      window.location.origin !== LOCAL_AUTH_ORIGIN
    ) {
      window.location.replace(
        `${LOCAL_AUTH_ORIGIN}${window.location.pathname}${window.location.search}${window.location.hash}`
      )
      return
    }

    const oauthCallbackFailed = new URLSearchParams(window.location.search).has("error")
    fetch("/api/auth/config", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Authentication status is unavailable.")
        return await response.json() as AuthStatus
      })
      .then((authStatus) => {
        setStatus(authStatus)
        if (oauthCallbackFailed) {
          setError("Google sign-in could not be completed. Choose the OEG administrator Google account and try again.")
        }
      })
      .catch(() => {
        setStatus({ googleOAuthConfigured: false, missingVariables: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"] })
        if (oauthCallbackFailed) {
          setError("Google sign-in could not be completed. Choose the OEG administrator Google account and try again.")
        }
      })
  }, [])

  async function signInWithGoogle() {
    if (!status?.googleOAuthConfigured || isLoading) return
    setError(null)
    setIsLoading(true)
    try {
      const { error: signInError } = await authClient.signIn.social({
        provider: "google",
        loginHint: OEG_OWNER.email,
        callbackURL: "/auth/oauth-complete",
        errorCallbackURL: "/auth/signin?error=google_oauth_failed",
      })
      if (signInError) {
        setError(getSafeAuthErrorMessage(signInError, {
          isProduction: process.env.NODE_ENV === "production",
          localOrigin: LOCAL_AUTH_ORIGIN,
        }))
        setIsLoading(false)
      }
    } catch (authError) {
      setError(getSafeAuthErrorMessage(authError, {
        isProduction: process.env.NODE_ENV === "production",
        localOrigin: LOCAL_AUTH_ORIGIN,
      }))
      setIsLoading(false)
    }
  }

  return (
    <main className="min-h-screen bg-workspace-bg flex items-center justify-center p-8">
      <section className="w-full max-w-md rounded-xl border border-soft-grey bg-panel-bg p-6 shadow-xl">
        <p className="mb-2 text-center text-sm font-semibold uppercase tracking-wide text-champagne-gold">OEG Office</p>
        <h1 className="mb-4 text-center text-2xl font-bold text-text-primary">Sign in</h1>

        {error && (
          <div className="mb-4 rounded-lg border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-300" role="alert">
            {error}
          </div>
        )}

        {status && !status.googleOAuthConfigured && (
          <div className="mb-4 rounded-lg border border-amber-400/20 bg-amber-400/10 p-3 text-sm text-amber-100" role="status">
            Google sign-in is not configured locally. Add {status.missingVariables.join(" and ")} to the ignored <code>.env.local</code> file, then restart the dev server.
          </div>
        )}

        <button
          type="button"
          onClick={signInWithGoogle}
          disabled={!status?.googleOAuthConfigured || isLoading}
          className="flex w-full items-center justify-center gap-3 rounded-medium bg-champagne-gold px-4 py-3 text-sm font-semibold text-midnight-navy transition-colors hover:bg-[#B8975E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-champagne-gold focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <span aria-hidden="true" className="text-base font-bold">G</span>
          {isLoading ? "Connecting to Google..." : "Continue with Google"}
        </button>

        <p className="mt-4 text-center text-xs text-text-muted">
          Sign in with the existing OEG administrator Google account.
        </p>

        <div className="mt-6 text-center text-xs text-text-muted">
          <Link href="/auth/signup" className="text-champagne-gold hover:underline">
            Registration information
          </Link>
        </div>
      </section>
    </main>
  )
}
