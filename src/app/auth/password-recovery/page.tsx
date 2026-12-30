import Link from "next/link"

export default function PasswordRecoveryPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-workspace-bg p-8">
      <section className="w-full max-w-md rounded-xl border border-soft-grey bg-panel-bg p-6 text-center shadow-xl">
        <p className="mb-2 text-sm font-semibold uppercase tracking-wide text-champagne-gold">OEG Office</p>
        <h1 className="text-2xl font-bold text-text-primary">Password recovery</h1>
        <p className="mt-4 text-sm text-text-secondary">For security, password recovery is started by an OEG Office administrator. The administrator uses Better Auth’s short-lived, single-use reset flow; passwords are never handled or stored by this page.</p>
        <p className="mt-5 text-sm text-text-secondary">Contact the OEG Office administrator for help, then return here using the private recovery link.</p>
        <Link className="mt-6 inline-block text-sm text-champagne-gold hover:underline" href="/auth/signin">Return to sign in</Link>
      </section>
    </main>
  )
}
