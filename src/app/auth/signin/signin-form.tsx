import Link from "next/link"
import GoogleSignInButton from "./google-sign-in-button"

type InvitationState = { present: boolean; invitationId: string | null }

const oauthErrorMessages: Record<string, string> = {
  oeg_access_required: "This Google account does not have OEG Office access. Use an invited account or contact an administrator.",
  invalid_invitation: "This invitation is invalid or has already been used. Ask the administrator for a new link.",
  expired_invitation: "This invitation has expired. Ask the administrator for a new link.",
  email_mismatch: "The Google account must use the exact email address named in the invitation.",
  state_mismatch: "The Google sign-in could not be verified. Start again from this page.",
  access_denied: "Google sign-in was canceled. You can try again.",
  oauth_failed: "Google sign-in could not be completed. Try again or contact an administrator.",
}

export default function SignInForm({ invitation, errorCode }: { invitation: InvitationState; errorCode: string | null }) {
  const error = errorCode ? oauthErrorMessages[errorCode] ?? "Google sign-in could not be completed. Try again or contact an administrator." : null
  const callbackURL = invitation.present && invitation.invitationId
    ? `/auth/complete?invitationId=${encodeURIComponent(invitation.invitationId)}`
    : "/auth/complete"

  return (
    <main className="flex min-h-screen items-center justify-center bg-workspace-bg p-8">
      <section className="w-full max-w-md rounded-xl border border-soft-grey bg-panel-bg p-6 shadow-xl">
        <p className="mb-2 text-center text-sm font-semibold uppercase tracking-wide text-champagne-gold">OEG Office</p>
        <h1 className="mb-4 text-center text-2xl font-bold text-text-primary">Sign in</h1>
        {invitation.present && !invitation.invitationId && <p className="mb-4 rounded-lg border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-300" role="alert">This invitation link is invalid. Ask the administrator to issue a new invitation.</p>}
        {error && <p className="mb-4 rounded-lg border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-300" role="alert">{error}</p>}
        <GoogleSignInButton callbackURL={callbackURL} />
        {invitation.present && invitation.invitationId && <p className="mt-4 text-center text-sm text-text-secondary">Continue with the Google account at the exact email address the administrator invited. Your access role comes from that invitation.</p>}
        <p className="mt-5 text-center text-xs text-text-muted">Access is limited to the OEG owner, current organization members, and approved invitations.</p>
        {invitation.present && invitation.invitationId && <p className="mt-3 text-center text-xs text-text-muted"><Link className="text-champagne-gold hover:underline" href={`/auth/accept-invitation?invitationId=${encodeURIComponent(invitation.invitationId)}`}>Review invitation details</Link></p>}
      </section>
    </main>
  )
}
