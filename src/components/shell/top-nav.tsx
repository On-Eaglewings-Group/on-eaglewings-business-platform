"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { UserMenu } from "@/components/ui/user-menu";
import { Notifications } from "@/components/ui/notifications";
import { GlobalSearch } from "@/components/ui/search";

export function TopNav({
  pageTitle,
  onMenuToggle,
}: {
  pageTitle: string;
  onMenuToggle?: () => void;
}) {
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  return (
    <header className="sticky top-0 z-30 border-b border-soft-grey bg-sidebar-bg/95 backdrop-blur">
      <div className="mx-auto flex min-h-16 w-full max-w-[1600px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <div className="flex min-w-0 items-center gap-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Open navigation"
            className="h-9 w-9 shrink-0 p-0 text-text-secondary md:hidden"
            onClick={onMenuToggle}
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </Button>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-text-primary sm:text-base">{pageTitle}</p>
            <p className="hidden text-xs text-text-muted sm:block">OEG Office</p>
          </div>
        </div>

        <div className="hidden min-w-0 flex-1 justify-center px-6 md:flex">
          <GlobalSearch className="w-full max-w-md" />
        </div>

        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <Notifications />
          <UserMenu
            open={userMenuOpen}
            onToggle={() => setUserMenuOpen((isOpen) => !isOpen)}
          />
        </div>
      </div>
      <div className="border-t border-soft-grey/70 px-4 py-3 md:hidden">
        <GlobalSearch className="w-full" />
      </div>
    </header>
  );
}
