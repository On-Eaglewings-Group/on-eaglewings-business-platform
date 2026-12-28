"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { authClient } from "@/lib/auth-client"
import { OEG_OWNER } from "@/lib/auth/google-owner-policy"
import { getSafeAuthErrorMessage } from "@/lib/auth/safe-auth-error"

export default function GoogleOAuthCompletePage() {
  const router = useRouter()
  const started = useRef(false)
  const [message, setMessage] = useState("Verifying your OEG Office account...")

  useEffect(() => {
    if (started.current) return
    started.current = true

    async function finishSignIn() {
      try {
        const { data: sessionData, error: sessionError } = await authClient.getSession()
        const isExpectedOwner = !sessionError &&
          sessionData?.user.id === OEG_OWNER.id &&
          sessionData.user.email.trim().toLowerCase() === OEG_OWNER.email
        if (!isExpectedOwner) {
          await authClient.signOut()
          router.replace("/auth/signin?error=not_authorized")
          return
        }

        const bootstrapResponse = await fetch("/api/auth/clean-development-bootstrap", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: "{}",
        })
        if (!bootstrapResponse.ok) {
          throw new Error("The local OEG owner organization setup could not be confirmed.")
        }

        const { data: organizations, error: organizationError } =
          await authClient.organization.list()
        if (organizationError) throw organizationError
        const ownerOrganizations = (organizations ?? []).filter(
          (organization) => organization.slug === OEG_OWNER.organizationSlug,
        )
        if (ownerOrganizations.length !== 1) {
          await authClient.signOut()
          router.replace("/auth/signin?error=organization_not_available")
          return
        }

        const ownerOrganization = ownerOrganizations[0]
        if (sessionData.session.activeOrganizationId !== ownerOrganization.id) {
          const { error: activationError } = await authClient.organization.setActive({
            organizationId: ownerOrganization.id,
          })
          if (activationError) throw activationError
        }

        const { data: confirmedSession, error: confirmationError } =
          await authClient.getSession()
        if (confirmationError || confirmedSession?.session.activeOrganizationId !== ownerOrganization.id) {
          throw confirmationError ?? new Error("The OEG Office organization session could not be confirmed.")
        }

        router.replace("/dashboard")
        router.refresh()
      } catch (error) {
        setMessage(getSafeAuthErrorMessage(error, {
          isProduction: process.env.NODE_ENV === "production",
          localOrigin: "http://localhost:3000",
        }))
      }
    }

    void finishSignIn()
  }, [router])

  return (
    <main className="flex min-h-screen items-center justify-center bg-workspace-bg p-8">
      <div className="w-full max-w-md rounded-xl border border-soft-grey bg-panel-bg p-6 text-center shadow-xl">
        <h1 className="text-xl font-semibold text-text-primary">Completing sign-in</h1>
        <p className="mt-3 text-sm text-text-secondary" role="status">{message}</p>
        {message !== "Verifying your OEG Office account..." && (
          <button
            className="mt-5 rounded-medium bg-champagne-gold px-4 py-2 text-sm font-semibold text-midnight-navy"
            onClick={() => router.replace("/auth/signin")}
            type="button"
          >
            Return to sign in
          </button>
        )}
      </div>
    </main>
  )
}
