import Link from "next/link"

export default function SignUpPage() {
  return (
    <div className="min-h-screen bg-workspace-bg flex items-center justify-center p-8">
      <div className="w-full max-w-md rounded-xl border border-soft-grey bg-panel-bg p-6 shadow-xl">
        <h2 className="mb-4 text-center text-2xl font-bold text-text-primary">
          Registration is unavailable
        </h2>
        <p className="mb-6 text-center text-sm text-text-secondary">
          Public registration is disabled. OEG Office accounts are approved by
          an administrator and sign in with the invited Google email address.
          Contact an administrator if you need access.
        </p>
        <div className="text-center text-sm">
          <Link
            href="/auth/signin"
            className="text-champagne-gold hover:underline"
          >
            Return to sign in
          </Link>
        </div>
      </div>
    </div>
  )
}
