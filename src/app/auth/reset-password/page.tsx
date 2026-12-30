import { Suspense } from "react"
import ResetPasswordForm from "./reset-password-form"

type PageSearchParams = Promise<Record<string, string | string[] | undefined>>

export default function ResetPasswordPage({ searchParams }: { searchParams: PageSearchParams }) {
  return <Suspense fallback={<p className="min-h-screen bg-workspace-bg p-8 text-center text-text-secondary">Loading password recovery...</p>}><ResetPasswordContent searchParams={searchParams} /></Suspense>
}

async function ResetPasswordContent({ searchParams }: { searchParams: PageSearchParams }) {
  const values = await searchParams
  const tokens = values.token === undefined ? [] : Array.isArray(values.token) ? values.token : [values.token]
  const token = tokens.length === 1 && tokens[0].length > 0 && tokens[0].length <= 512 ? tokens[0] : null
  return <ResetPasswordForm token={token} invalid={tokens.length !== 1 || !token || values.error !== undefined} />
}
