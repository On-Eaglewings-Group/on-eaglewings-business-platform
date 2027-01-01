"use client"

import { useEffect, useState } from "react"
import { authClient } from "@/lib/auth-client"
import { getSafeAuthErrorMessage } from "@/lib/auth/safe-auth-error"

type GoogleConfiguration = "checking" | "ready" | "missing" | "unavailable"

export default function GoogleSignInButton({ callbackURL, label = "Continue with Google" }: { callbackURL: string; label?: string }) {
  const [configuration, setConfiguration] = useState<GoogleConfiguration>("checking")
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    fetch("/api/auth/config", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("config_unavailable")
        const payload = await response.json() as { googleSignInEnabled?: unknown }
        if (active) setConfiguration(payload.googleSignInEnabled === true ? "ready" : "missing")
      })
      .catch(() => {
        if (active) setConfiguration("unavailable")
      })
    return () => { active = false }
  }, [])

  async function beginSignIn() {
    if (configuration !== "ready" || isLoading) return
    setIsLoading(true)
    setError(null)
    try {
      const result = await authClient.signIn.social({
        provider: "google",
        callbackURL,
        errorCallbackURL: "/auth/signin?error=oauth_failed",
      })
      if (result.error) throw result.error
    } catch (cause) {
      setError(getSafeAuthErrorMessage(cause, {
        isProduction: process.env.NODE_ENV === "production",
        localOrigin: "http://localhost:3000",
      }))
      setIsLoading(false)
    }
  }

  const disabled = configuration !== "ready" || isLoading
  const unavailableMessage = configuration === "missing"
    ? "Google sign-in is not configured for this deployment. Contact an OEG Office administrator."
    : configuration === "unavailable"
      ? "Sign-in configuration could not be checked. Refresh the page or contact an administrator."
      : null

  return (
    <div className="space-y-3">
      <button
        className="flex w-full items-center justify-center rounded-medium bg-champagne-gold px-4 py-3 text-sm font-semibold text-midnight-navy transition-colors hover:bg-[#B8975E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-champagne-gold focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
        disabled={disabled}
        onClick={beginSignIn}
        type="button"
      >
        {isLoading ? "Redirecting to Google..." : configuration === "checking" ? "Checking Google sign-in..." : label}
      </button>
      {unavailableMessage && <p className="text-center text-sm text-text-secondary" role="status">{unavailableMessage}</p>}
      {error && <p className="rounded-lg border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-300" role="alert">{error}</p>}
    </div>
  )
}
