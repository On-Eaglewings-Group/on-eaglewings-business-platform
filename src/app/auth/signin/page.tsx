import { Suspense } from "react"
import SignInForm from "./signin-form"
import { readInvitationId } from "@/lib/auth/invitation-link"

type PageSearchParams = Promise<Record<string, string | string[] | undefined>>

export default function SignInPage({ searchParams }: { searchParams: PageSearchParams }) {
  return <Suspense fallback={<p className="min-h-screen bg-workspace-bg p-8 text-center text-text-secondary">Loading sign-in...</p>}><SignInContent searchParams={searchParams} /></Suspense>
}

async function SignInContent({ searchParams }: { searchParams: PageSearchParams }) {
  const values = await searchParams
  const invitationValues = values.invitationId === undefined
    ? []
    : Array.isArray(values.invitationId) ? values.invitationId : [values.invitationId]
  const query = new URLSearchParams()
  for (const value of invitationValues) query.append("invitationId", value)
  const invitation = readInvitationId(query.toString())
  const errorCode = typeof values.error === "string" ? values.error : null
  return <SignInForm invitation={invitation} errorCode={errorCode} />
}
