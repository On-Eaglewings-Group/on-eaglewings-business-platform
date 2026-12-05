"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { authClient, LOCAL_AUTH_ORIGIN } from "@/lib/auth-client"

interface OrganizationOption {
  id: string
  name: string
}

function getSafeAuthErrorMessage(
  error: { code?: string; status?: number } | null | undefined
) {
  if (error?.code === "INVALID_ORIGIN") {
    return process.env.NODE_ENV === "production"
      ? "This sign-in request came from an untrusted site. Contact your administrator."
      : `For local sign-in, open ${LOCAL_AUTH_ORIGIN}.`
  }
  if (error?.status === 401) {
    return "Email or password was not accepted. If you need access, contact your administrator."
  }
  if (error?.status !== undefined && error.status >= 500) {
    return "The sign-in service is temporarily unavailable. Contact your administrator if the problem continues."
  }
  return "Sign in could not be completed. Please try again."
}

export default function SignInPage() {
  const router = useRouter()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [organizations, setOrganizations] = useState<OrganizationOption[]>([])
  const [selectedOrganizationId, setSelectedOrganizationId] = useState("")

  useEffect(() => {
    if (
      process.env.NODE_ENV !== "production" &&
      window.location.origin !== LOCAL_AUTH_ORIGIN
    ) {
      window.location.replace(
        `${LOCAL_AUTH_ORIGIN}${window.location.pathname}${window.location.search}${window.location.hash}`
      )
    }
  }, [])

  const continueToDashboard = () => {
    router.push("/dashboard")
    router.refresh()
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setIsLoading(true)

    try {
      const { error: signInError } = await authClient.signIn.email({
        email,
        password,
      })
      if (signInError) {
        setError(getSafeAuthErrorMessage(signInError))
        return
      }

      const { data: sessionData, error: sessionError } =
        await authClient.getSession()
      if (sessionError) {
        setError(getSafeAuthErrorMessage(sessionError))
        return
      }
      if (!sessionData?.user) {
        setError(
          "Sign-in was accepted, but a session could not be established. Please try again."
        )
        return
      }

      const { data: organizationData, error: organizationError } =
        await authClient.organization.list()
      if (organizationError) {
        setError(getSafeAuthErrorMessage(organizationError))
        return
      }

      const availableOrganizations = organizationData ?? []
      if (availableOrganizations.length === 0) {
        setError(
          "Your account is signed in but is not assigned to an organization. Contact your administrator."
        )
        return
      }

      const activeOrganizationId =
        sessionData.session.activeOrganizationId ?? null
      if (
        activeOrganizationId &&
        availableOrganizations.some(
          (organization) => organization.id === activeOrganizationId
        )
      ) {
        continueToDashboard()
        return
      }

      if (availableOrganizations.length === 1) {
        const organization = availableOrganizations[0]
        const { error: activationError } =
          await authClient.organization.setActive({
            organizationId: organization.id,
          })
        if (activationError) {
          setError(getSafeAuthErrorMessage(activationError))
          return
        }

        const { data: activatedSession, error: activatedSessionError } =
          await authClient.getSession()
        if (
          activatedSessionError ||
          activatedSession?.session.activeOrganizationId !== organization.id
        ) {
          setError(
            "The active organization could not be restored. Please sign in again or contact your administrator."
          )
          return
        }

        continueToDashboard()
        return
      }

      setOrganizations(availableOrganizations)
      setSelectedOrganizationId(availableOrganizations[0].id)
    } catch {
      setError("Sign in could not be completed. Please try again.")
    } finally {
      setIsLoading(false)
    }
  }

  const handleOrganizationSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setIsLoading(true)

    try {
      const { error: activationError } =
        await authClient.organization.setActive({
          organizationId: selectedOrganizationId,
        })
      if (activationError) {
        setError(getSafeAuthErrorMessage(activationError))
        return
      }

      const { data: sessionData, error: sessionError } =
        await authClient.getSession()
      if (
        sessionError ||
        sessionData?.session.activeOrganizationId !== selectedOrganizationId
      ) {
        setError(
          "The active organization could not be restored. Please try again."
        )
        return
      }

      continueToDashboard()
    } catch {
      setError("The active organization could not be restored. Please try again.")
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="min-h-screen bg-workspace-bg flex items-center justify-center p-8">
      <div className="w-full max-w-md rounded-xl border border-soft-grey bg-panel-bg p-6 shadow-xl">
        <h2 className="mb-4 text-center text-2xl font-bold text-text-primary">
          Sign in to OEG Office
        </h2>

        {error && (
          <div className="mb-4 rounded-lg border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-300">
            {error}
          </div>
        )}

        {organizations.length > 1 ? (
          <form onSubmit={handleOrganizationSubmit} className="space-y-4">
            <div>
              <label className="mb-2 block text-sm font-medium text-text-secondary">
                Active organization
              </label>
              <select
                value={selectedOrganizationId}
                onChange={(event) =>
                  setSelectedOrganizationId(event.target.value)
                }
                required
                className="w-full rounded-medium border border-soft-grey bg-panel-bg p-3 text-text-primary focus:outline-none focus-border-champagne-gold focus:ring-champagne-gold/20 transition-colors"
              >
                {organizations.map((organization) => (
                  <option key={organization.id} value={organization.id}>
                    {organization.name}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              disabled={isLoading || !selectedOrganizationId}
              className={`rounded-medium font-medium transition-colors ${isLoading ? "opacity-50 pointer-events-none" : ""} bg-champagne-gold text-midnight-navy hover:bg-[#B8975E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-champagne-gold focus-visible:ring-offset-2 px-4 py-2.5 text-sm`}
            >
              {isLoading ? "Restoring organization..." : "Continue"}
            </button>
          </form>
        ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-text-secondary mb-2">
              Email address
            </label>
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              type="email"
              autoComplete="email"
              required
              className="rounded-medium border border-soft-grey bg-transparent p-3 w-full text-text-primary focus:outline-none focus-border-champagne-gold focus:ring-champagne-gold/20 transition-colors"
              placeholder="name@company.com"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-text-secondary mb-2">
              Password
            </label>
            <input
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              type="password"
              autoComplete="current-password"
              required
              className="rounded-medium border border-soft-grey bg-transparent p-3 w-full text-text-primary focus:outline-none focus-border-champagne-gold focus:ring-champagne-gold/20 transition-colors"
              placeholder="••••••••"
            />
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className={`rounded-medium font-medium transition-colors ${isLoading ? "opacity-50 pointer-events-none" : ""} bg-champagne-gold text-midnight-navy hover:bg-[#B8975E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-champagne-gold focus-visible:ring-offset-2 px-4 py-2.5 text-sm`}
          >
            {isLoading ? (
              <span className="flex items-center gap-2">
                <svg
                  className="h-4 w-4 animate-spin"
                  xmlns="http://www.w3.org/2000/svg"
                  fill="none"
                  viewBox="0 0 24 24"
                >
                  <circle
                    className="opacity-25"
                    cx="12"
                    cy="12"
                    r="10"
                    stroke="currentColor"
                    strokeWidth="4"
                  ></circle>
                  <path
                    className="opacity-75"
                    fill="currentColor"
                    d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                  ></path>
                </svg>
                Signing in...
              </span>
            ) : (
              "Sign in"
            )}
          </button>
        </form>
        )}

        <div className="mt-6 text-center text-xs text-text-muted">
          <p>
            Need access?{" "}
            <Link href="/auth/signup" className="text-champagne-gold hover:underline">
              View registration information
            </Link>
          </p>
        </div>
      </div>
    </div>
  )
}