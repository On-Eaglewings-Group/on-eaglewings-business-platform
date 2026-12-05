"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { Sidebar } from "./sidebar";
import { TopNav } from "./top-nav";
import { Breadcrumb } from "./breadcrumb";
import { NAVIGATION } from "@/lib/navigation";

interface AppShellProps {
  children: React.ReactNode;
  breadcrumbs?: { label: string; href: string }[];
}

export function AppShell({ children, breadcrumbs }: AppShellProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const pathname = usePathname();
  const currentPage = NAVIGATION.find((item) => item.href === pathname);
  const pageTitle = currentPage?.title ?? (
    pathname === "/dashboard" ? "Dashboard" : pathname === "/overview" ? "Overview" : "OEG Office"
  );

  return (
    <div className="flex h-screen overflow-hidden bg-workspace-bg">
      {mobileNavOpen && (
        <button
          aria-label="Close navigation"
          className="fixed inset-0 z-40 bg-midnight-navy/40 md:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}
      <Sidebar
        open={mobileNavOpen}
        onMenuToggle={() => setMobileNavOpen(false)}
      />

      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden md:ml-64">
        <main className="flex-1 overflow-y-auto bg-workspace-bg">
          <TopNav
            pageTitle={pageTitle}
            onMenuToggle={() => setMobileNavOpen(!mobileNavOpen)}
          />

          <div className="mx-auto w-full max-w-[1600px] p-4 sm:p-6 lg:p-8">
            {breadcrumbs && breadcrumbs.length > 0 && (
              <Breadcrumb items={breadcrumbs} />
            )}
            <div className="mt-5 lg:mt-7">{children}</div>
          </div>
        </main>
      </div>
    </div>
  );
}