"use client"

import { useState } from "react"
import type { FormEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { authClient, LOCAL_AUTH_ORIGIN } from "@/lib/auth-client"
import { getSafeAuthErrorMessage } from "@/lib/auth/safe-auth-error"

type InvitationState = { present: boolean; invitationId: string | null }

export default function SignInForm({ invitation, errorCode }: { invitation: InvitationState; errorCode: string | null }) {
  const router = useRouter()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(() => errorCode === "organization_not_available"
    ? "Your account does not have OEG Office access. Contact an administrator."
    : errorCode ? "Sign-in could not be completed. Check your email and password, then try again." : null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (isLoading) return
    setError(null)
    setIsLoading(true)
    try {
      const { error: signInError } = await authClient.signIn.email({ email: email.trim(), password })
      if (signInError) {
        setError(getSafeAuthErrorMessage(signInError, { isProduction: process.env.NODE_ENV === "production", localOrigin: LOCAL_AUTH_ORIGIN }))
        return
      }
      const callbackURL = invitation.present && invitation.invitationId
        ? `/auth/complete?invitationId=${encodeURIComponent(invitation.invitationId)}`
        : "/auth/complete"
      router.replace(callbackURL)
      router.refresh()
    } catch (authError) {
      setError(getSafeAuthErrorMessage(authError, { isProduction: process.env.NODE_ENV === "production", localOrigin: LOCAL_AUTH_ORIGIN }))
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-workspace-bg p-8">
      <section className="w-full max-w-md rounded-xl border border-soft-grey bg-panel-bg p-6 shadow-xl">
        <p className="mb-2 text-center text-sm font-semibold uppercase tracking-wide text-champagne-gold">OEG Office</p>
        <h1 className="mb-4 text-center text-2xl font-bold text-text-primary">Sign in</h1>
        {invitation.present && !invitation.invitationId && <p className="mb-4 rounded-lg border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-300" role="alert">This invitation link is invalid. Ask the administrator to issue a new invitation.</p>}
        {error && <div className="mb-4 rounded-lg border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-300" role="alert">{error}</div>}
        <form className="space-y-4" onSubmit={submit}>
          <label className="block text-sm text-text-secondary">Email
            <input autoComplete="username" className="mt-1 w-full rounded-lg border border-soft-grey bg-charcoal/30 px-3 py-2 text-text-primary" name="email" onChange={(event) => setEmail(event.target.value)} required type="email" value={email} />
          </label>
          <label className="block text-sm text-text-secondary">Password
            <input autoComplete="current-password" className="mt-1 w-full rounded-lg border border-soft-grey bg-charcoal/30 px-3 py-2 text-text-primary" name="password" onChange={(event) => setPassword(event.target.value)} required type="password" value={password} />
          </label>
          <button className="flex w-full items-center justify-center rounded-medium bg-champagne-gold px-4 py-3 text-sm font-semibold text-midnight-navy transition-colors hover:bg-[#B8975E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-champagne-gold focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50" disabled={isLoading || (invitation.present && !invitation.invitationId)} type="submit">{isLoading ? "Signing in..." : "Sign in"}</button>
        </form>
        {invitation.present && invitation.invitationId && <p className="mt-4 text-center text-sm text-text-secondary">New to OEG Office? <Link className="text-champagne-gold hover:underline" href={`/auth/accept-invitation?invitationId=${encodeURIComponent(invitation.invitationId)}`}>Set up your invited account</Link></p>}
        <p className="mt-5 text-center text-xs text-text-muted">Access is limited to existing accounts and administrator-approved invitations.</p>
        <p className="mt-3 text-center text-xs text-text-muted"><Link className="text-champagne-gold hover:underline" href="/auth/password-recovery">Forgot your password?</Link></p>
      </section>
    </main>
  )
}
