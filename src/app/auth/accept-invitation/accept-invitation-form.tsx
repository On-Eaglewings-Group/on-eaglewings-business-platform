"use client"

import { useState } from "react"
import type { FormEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"

export default function AcceptInvitationForm({ invitationId, invalidLink }: { invitationId: string | null; invalidLink: boolean }) {
  const router = useRouter()
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [passwordConfirmation, setPasswordConfirmation] = useState("")
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!invitationId || busy) return
    window.history.replaceState(null, "", window.location.pathname)
    setBusy(true)
    setMessage(null)
    try {
      const response = await fetch("/api/invitations/accept", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ invitationId, email, name, password, passwordConfirmation }),
      })
      const payload = await response.json().catch(() => ({})) as { error?: string; message?: string }
      if (!response.ok) {
        setMessage(payload.message || "The invitation could not be accepted. Contact the OEG Office administrator.")
        return
      }
      router.replace("/dashboard")
      router.refresh()
    } catch {
      setMessage("The invitation service could not be reached. Retry when OEG Office is available.")
    } finally {
      setPassword("")
      setPasswordConfirmation("")
      setBusy(false)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-workspace-bg p-8">
      <section className="w-full max-w-md rounded-xl border border-soft-grey bg-panel-bg p-6 shadow-xl">
        <p className="mb-2 text-center text-sm font-semibold uppercase tracking-wide text-champagne-gold">OEG Office</p>
        <h1 className="mb-3 text-center text-2xl font-bold text-text-primary">Accept your invitation</h1>
        <p className="mb-5 text-center text-sm text-text-secondary">Use the email address the administrator invited. Your access role comes from that invitation.</p>
        {invalidLink ? (
          <p className="rounded-lg border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-300" role="alert">This invitation link is invalid. Ask the administrator to issue a new invitation.</p>
        ) : (
          <form className="space-y-4" onSubmit={submit}>
            <label className="block text-sm text-text-secondary">Name
              <input autoComplete="name" className="mt-1 w-full rounded-lg border border-soft-grey bg-charcoal/30 px-3 py-2 text-text-primary" maxLength={100} minLength={2} onChange={(event) => setName(event.target.value)} required value={name} />
            </label>
            <label className="block text-sm text-text-secondary">Invited email
              <input autoComplete="email" className="mt-1 w-full rounded-lg border border-soft-grey bg-charcoal/30 px-3 py-2 text-text-primary" onChange={(event) => setEmail(event.target.value)} required type="email" value={email} />
            </label>
            <label className="block text-sm text-text-secondary">Password
              <input autoComplete="new-password" className="mt-1 w-full rounded-lg border border-soft-grey bg-charcoal/30 px-3 py-2 text-text-primary" maxLength={128} minLength={8} onChange={(event) => setPassword(event.target.value)} required type="password" value={password} />
            </label>
            <label className="block text-sm text-text-secondary">Confirm password
              <input autoComplete="new-password" className="mt-1 w-full rounded-lg border border-soft-grey bg-charcoal/30 px-3 py-2 text-text-primary" maxLength={128} minLength={8} onChange={(event) => setPasswordConfirmation(event.target.value)} required type="password" value={passwordConfirmation} />
            </label>
            {message && <p className="rounded-lg border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-300" role="alert">{message}</p>}
            <button className="w-full rounded-medium bg-champagne-gold px-4 py-3 text-sm font-semibold text-midnight-navy disabled:cursor-not-allowed disabled:opacity-50" disabled={busy} type="submit">{busy ? "Accepting invitation..." : "Create account and accept"}</button>
          </form>
        )}
        {message?.includes("already has an account") && invitationId && <Link className="mt-4 block text-center text-sm text-champagne-gold hover:underline" href={`/auth/signin?invitationId=${encodeURIComponent(invitationId)}`}>Sign in to accept invitation</Link>}
        <p className="mt-5 text-center text-xs text-text-muted"><Link className="text-champagne-gold hover:underline" href="/auth/signin">Return to sign in</Link></p>
      </section>
    </main>
  )
}
