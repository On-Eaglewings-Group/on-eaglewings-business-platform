"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { authClient } from "@/lib/auth-client"
import { OEG_OWNER } from "@/lib/auth/owner-identity"
import { getSafeAuthErrorMessage } from "@/lib/auth/safe-auth-error"

export default function CompleteSignInPage() {
  const router = useRouter()
  const started = useRef(false)
  const [message, setMessage] = useState("Verifying your OEG Office session...")

  useEffect(() => {
    if (started.current) return
    started.current = true

    async function complete() {
      try {
        const params = new URLSearchParams(window.location.search)
        const ids = params.getAll("invitationId")
        if (ids.length > 1 || (ids.length === 1 && (!ids[0] || ids[0].length > 512))) {
          throw new Error("The invitation link is invalid.")
        }
        const { data: session, error: sessionError } = await authClient.getSession()
        if (sessionError || !session) {
          router.replace("/auth/signin?error=not_authorized")
          return
        }

        if (ids.length === 1) {
          const acceptResponse = await fetch("/api/invitations/accept-existing", {
            method: "POST",
            credentials: "same-origin",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ invitationId: ids[0] }),
          })
          if (!acceptResponse.ok) {
            const failure = await acceptResponse.json().catch(() => ({})) as { error?: string }
            throw { code: failure.error ?? "invitation_acceptance_failed", status: acceptResponse.status }
          }
          const accepted = await acceptResponse.json() as { organizationId?: string }
          const { data: organizations, error: listError } = await authClient.organization.list()
          if (listError) throw listError
          const invitedOrganization = (organizations ?? []).find((item) => item.id === accepted.organizationId)
          if (!invitedOrganization || invitedOrganization.slug !== OEG_OWNER.organizationSlug) {
            await authClient.signOut()
            router.replace("/auth/signin?error=not_authorized")
            return
          }
        }

        const { data: organizations, error: organizationError } = await authClient.organization.list()
        if (organizationError) throw organizationError
        const officeOrganizations = (organizations ?? []).filter((item) => item.slug === OEG_OWNER.organizationSlug)
        if (officeOrganizations.length !== 1) {
          await authClient.signOut()
          router.replace("/auth/signin?error=organization_not_available")
          return
        }

        const organization = officeOrganizations[0]
        if (session.session.activeOrganizationId !== organization.id) {
          const { error: activeError } = await authClient.organization.setActive({ organizationId: organization.id })
          if (activeError) throw activeError
        }
        const { data: verifiedSession, error: verifyError } = await authClient.getSession()
        if (verifyError || verifiedSession?.session.activeOrganizationId !== organization.id) {
          throw verifyError ?? new Error("The OEG Office organization could not be activated.")
        }
        router.replace("/dashboard")
        router.refresh()
      } catch (error) {
        setMessage(getSafeAuthErrorMessage(error, { isProduction: process.env.NODE_ENV === "production", localOrigin: "http://localhost:3000" }))
      }
    }

    void complete()
  }, [router])

  return (
    <main className="flex min-h-screen items-center justify-center bg-workspace-bg p-8">
      <div className="w-full max-w-md rounded-xl border border-soft-grey bg-panel-bg p-6 text-center shadow-xl">
        <h1 className="text-xl font-semibold text-text-primary">Completing sign-in</h1>
        <p className="mt-3 text-sm text-text-secondary" role="status">{message}</p>
        {message !== "Verifying your OEG Office session..." && <button className="mt-5 rounded-medium bg-champagne-gold px-4 py-2 text-sm font-semibold text-midnight-navy" onClick={() => router.replace("/auth/signin")} type="button">Return to sign in</button>}
      </div>
    </main>
  )
}
