import { Suspense } from "react"
import AcceptInvitationForm from "./accept-invitation-form"
import { readInvitationId } from "@/lib/auth/invitation-link"

type PageSearchParams = Promise<Record<string, string | string[] | undefined>>

export default function AcceptInvitationPage({ searchParams }: { searchParams: PageSearchParams }) {
  return <Suspense fallback={<p className="min-h-screen bg-workspace-bg p-8 text-center text-text-secondary">Loading invitation...</p>}><InvitationContent searchParams={searchParams} /></Suspense>
}

async function InvitationContent({ searchParams }: { searchParams: PageSearchParams }) {
  const values = await searchParams
  const invitationValues = values.invitationId === undefined
    ? []
    : Array.isArray(values.invitationId) ? values.invitationId : [values.invitationId]
  const query = new URLSearchParams()
  for (const value of invitationValues) query.append("invitationId", value)
  const result = readInvitationId(query.toString())
  return <AcceptInvitationForm invitationId={result.invitationId} invalidLink={!result.present || !result.invitationId} />
}
