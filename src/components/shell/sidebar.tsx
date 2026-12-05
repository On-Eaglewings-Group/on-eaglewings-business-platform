"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { NAVIGATION } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { Avatar } from "@/components/ui/avatar";
import { SidebarIcons } from "./sidebar-icons";

export function Sidebar({
  onMenuToggle,
  open = false,
}: {
  onMenuToggle?: () => void;
  open?: boolean;
}) {
  const pathname = usePathname();

  return (
    <aside
      className={cn(
        "fixed left-0 top-0 z-50 h-screen w-64 flex-col border-r border-sidebar-border bg-sidebar-bg text-sidebar-text transition-transform duration-200 md:flex md:translate-x-0",
        open ? "flex translate-x-0" : "hidden -translate-x-full md:flex"
      )}
    >
      <div className="flex h-16 items-center border-b border-sidebar-border px-5">
        <Link href="/" className="flex min-w-0 flex-1 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-champagne-gold text-sm font-bold text-midnight-navy">
              OEG
            </div>
            <span className="truncate text-sm font-semibold tracking-tight text-sidebar-text">OEG Office</span>
        </Link>
        <button
          type="button"
          aria-label="Close navigation"
          onClick={onMenuToggle}
          className="ml-2 rounded-md p-2 text-sidebar-text hover:bg-sidebar-hover md:hidden"
        >
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-5" aria-label="Primary navigation">
        <div className="space-y-1">
          <p className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-text-muted">Workspace</p>
          {NAVIGATION.slice(0, 7).map((item) => {
          const isActive = pathname === item.href || (item.href === "/" && pathname === "/dashboard");
          const Icon = SidebarIcons[item.icon];
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onMenuToggle}
              className={cn(
                "flex items-center gap-3 rounded-lg border border-transparent px-3 py-2.5 text-sm font-medium transition-colors",
                isActive
                  ? "border-champagne-gold/20 bg-sidebar-active text-champagne-gold"
                  : "text-sidebar-text/80 hover:bg-sidebar-hover hover:text-sidebar-text"
              )}
            >
              <Icon className="h-4 w-4 shrink-0" />
              {item.title}
            </Link>
          );
        })}
        </div>
        <div className="space-y-1">
          <p className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-text-muted">Administration</p>
          {NAVIGATION.slice(7).map((item) => {
            const isActive = pathname === item.href;
            const Icon = SidebarIcons[item.icon];
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onMenuToggle}
                className={cn(
                  "flex items-center gap-3 rounded-lg border border-transparent px-3 py-2.5 text-sm font-medium transition-colors",
                  isActive
                    ? "border-champagne-gold/20 bg-sidebar-active text-champagne-gold"
                    : "text-sidebar-text/80 hover:bg-sidebar-hover hover:text-sidebar-text"
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {item.title}
              </Link>
            );
          })}
        </div>
      </nav>

      <div className="border-t border-sidebar-border p-4">
        <div className="flex items-center gap-3 rounded-lg bg-charcoal/60 p-3">
          <Avatar
            alt="Workspace"
            size="sm"
            className="border-champagne-gold/30 bg-champagne-gold/10 text-champagne-gold"
          />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-sidebar-text truncate">OEG Office</p>
            <p className="text-xs text-text-secondary truncate">Organization workspace</p>
          </div>
        </div>
      </div>
    </aside>
  );
}