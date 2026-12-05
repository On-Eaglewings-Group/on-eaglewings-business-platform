"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { authClient } from "@/lib/auth-client";

const UserIcon = ({ className }: { className?: string }) => (
  <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
  </svg>
);

const ChevronDownIcon = ({ className }: { className?: string }) => (
  <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
  </svg>
);

export function UserMenu({
  open,
  onToggle,
}: {
  open: boolean;
  onToggle: () => void;
}) {
  const router = useRouter();
  const { data: session, isPending } = authClient.useSession();
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const user = session?.user;
  const displayName = user?.name ?? (isPending ? "Loading..." : "Sign in");

  async function handleSignOut() {
    setSignOutError(null);
    try {
      const { error } = await authClient.signOut();
      if (error) {
        setSignOutError("Unable to sign out. Please try again.");
        return;
      }
      onToggle();
      router.push("/auth/signin");
      router.refresh();
    } catch {
      setSignOutError("Unable to sign out. Please try again.");
    }
  }

  return (
    <div className="relative inline-block">
      <button
        type="button"
        aria-label="User menu"
        aria-expanded={open}
        onClick={onToggle}
        className="flex items-center gap-2 rounded-full border border-soft-grey bg-panel-bg px-2 py-1.5 text-xs font-medium text-text-primary transition-colors hover:bg-charcoal sm:px-3"
      >
        <Avatar
          alt={displayName}
          size="sm"
          className="border-champagne-gold/30 bg-champagne-gold/10 text-champagne-gold"
        />
        <span className="hidden sm:inline">{displayName}</span>
        <ChevronDownIcon className="h-3 w-3" />
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-2 w-52 rounded-lg border border-soft-grey bg-panel-bg py-2 shadow-xl">
          <div className="px-4 py-2 border-b border-soft-grey">
            <p className="text-xs font-medium text-text-primary">
              {user?.name ?? (isPending ? "Loading session..." : "Signed out")}
            </p>
            <p className="text-xs text-text-muted">
              {user?.email ?? (isPending ? "Checking session..." : "No active session")}
            </p>
          </div>
          <div className="px-4 py-2">
            <Link href="/settings" className="flex w-full items-center gap-3 px-3 py-2 text-sm text-text-secondary hover:bg-soft-grey hover:text-text-primary">
              <UserIcon className="h-4 w-4" />
              <span>Profile</span>
            </Link>
            <Link href="/settings" className="block px-3 py-2 text-sm text-text-secondary hover:bg-soft-grey hover:text-text-primary">
              Settings
            </Link>
          </div>
          {signOutError && (
            <p role="alert" className="px-4 py-2 text-xs text-red-300">
              {signOutError}
            </p>
          )}
          <div className="px-4 py-2 border-t border-soft-grey">
            {user ? (
              <button
                onClick={handleSignOut}
                className="flex w-full items-center gap-3 px-3 py-2 text-sm text-red-300 hover:bg-red-400/10"
              >
                <span>Sign out</span>
              </button>
            ) : (
              <Link
                href="/auth/signin"
                className="flex w-full items-center gap-3 px-3 py-2 text-sm text-text-secondary hover:bg-soft-grey hover:text-text-primary"
              >
                <span>Sign in</span>
              </Link>
            )}
          </div>
        </div>
      )}
    </div>
  );
}