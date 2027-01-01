import Link from "next/link"
import GoogleSignInButton from "../signin/google-sign-in-button"

export default function AcceptInvitationForm({ invitationId, invalidLink }: { invitationId: string | null; invalidLink: boolean }) {
  const callbackURL = invitationId
    ? `/auth/complete?invitationId=${encodeURIComponent(invitationId)}`
    : "/auth/complete"

  return (
    <main className="flex min-h-screen items-center justify-center bg-workspace-bg p-8">
      <section className="w-full max-w-md rounded-xl border border-soft-grey bg-panel-bg p-6 shadow-xl">
        <p className="mb-2 text-center text-sm font-semibold uppercase tracking-wide text-champagne-gold">OEG Office</p>
        <h1 className="mb-3 text-center text-2xl font-bold text-text-primary">Accept your invitation</h1>
        <p className="mb-5 text-center text-sm text-text-secondary">Sign in with the exact Google email address the administrator invited. Your OEG Office access role is assigned from the approved invitation.</p>
        {invalidLink ? (
          <p className="rounded-lg border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-300" role="alert">This invitation link is invalid. Ask the administrator to issue a new invitation.</p>
        ) : (
          <GoogleSignInButton callbackURL={callbackURL} label="Continue with Google to accept" />
        )}
        <p className="mt-5 text-center text-xs text-text-muted"><Link className="text-champagne-gold hover:underline" href="/auth/signin">Return to sign in</Link></p>
      </section>
    </main>
  )
}
