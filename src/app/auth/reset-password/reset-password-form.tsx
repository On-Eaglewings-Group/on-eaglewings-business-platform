"use client"

import { useEffect, useState } from "react"
import type { FormEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { authClient } from "@/lib/auth-client"

export default function ResetPasswordForm({ token, invalid }: { token: string | null; invalid: boolean }) {
  const router = useRouter()
  const [password, setPassword] = useState("")
  const [confirmation, setConfirmation] = useState("")
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    window.history.replaceState(null, "", window.location.pathname)
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!token || busy) return
    if (password !== confirmation) {
      setMessage("The passwords did not match.")
      return
    }
    setMessage(null)
    setBusy(true)
    try {
      const { error } = await authClient.resetPassword({ newPassword: password, token })
      if (error) {
        setMessage("This recovery link is invalid, expired, or already used. Ask the administrator for a new one.")
        return
      }
      setMessage("Your password was updated. Sign in with the new password.")
      setTimeout(() => router.replace("/auth/signin"), 900)
    } catch {
      setMessage("The recovery request could not be completed. Ask the administrator for a new link.")
    } finally {
      setPassword("")
      setConfirmation("")
      setBusy(false)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-workspace-bg p-8">
      <section className="w-full max-w-md rounded-xl border border-soft-grey bg-panel-bg p-6 shadow-xl">
        <p className="mb-2 text-center text-sm font-semibold uppercase tracking-wide text-champagne-gold">OEG Office</p>
        <h1 className="mb-4 text-center text-2xl font-bold text-text-primary">Set a new password</h1>
        {invalid ? (
          <p className="rounded-lg border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-300" role="alert">This recovery link is invalid or expired. Ask the administrator for a new one.</p>
        ) : (
          <form className="space-y-4" onSubmit={submit}>
            <label className="block text-sm text-text-secondary">New password
              <input autoComplete="new-password" className="mt-1 w-full rounded-lg border border-soft-grey bg-charcoal/30 px-3 py-2 text-text-primary" maxLength={128} minLength={8} onChange={(event) => setPassword(event.target.value)} required type="password" value={password} />
            </label>
            <label className="block text-sm text-text-secondary">Confirm new password
              <input autoComplete="new-password" className="mt-1 w-full rounded-lg border border-soft-grey bg-charcoal/30 px-3 py-2 text-text-primary" maxLength={128} minLength={8} onChange={(event) => setConfirmation(event.target.value)} required type="password" value={confirmation} />
            </label>
            {message && <p className="rounded-lg border border-soft-grey p-3 text-sm text-text-secondary" role="status">{message}</p>}
            <button className="w-full rounded-medium bg-champagne-gold px-4 py-3 text-sm font-semibold text-midnight-navy disabled:opacity-50" disabled={busy} type="submit">{busy ? "Updating..." : "Update password"}</button>
          </form>
        )}
        <p className="mt-5 text-center text-xs text-text-muted"><Link className="text-champagne-gold hover:underline" href="/auth/signin">Return to sign in</Link></p>
      </section>
    </main>
  )
}
