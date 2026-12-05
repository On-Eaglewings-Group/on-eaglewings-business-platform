"use client";

import { useState } from "react";
import Link from "next/link";
import { Input } from "@/components/ui/input";
import { NAVIGATION } from "@/lib/navigation";

const SearchIcon = ({ className }: { className?: string }) => (
  <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
  </svg>
);

export function GlobalSearch({ className }: { className?: string }) {
  const [query, setQuery] = useState("");

  const results = NAVIGATION.filter((item) =>
    item.title.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <div className={cn("relative", className)}>
      <Input
        aria-label="Search modules"
        placeholder="Search modules..."
        value={query}
        onChange={(e) => setQuery(e.currentTarget.value)}
        className="h-10 w-full border-soft-grey bg-panel-bg pl-10"
      />
      <div className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted">
        <SearchIcon className="h-4 w-4" />
      </div>
      {query && (
        <div className="absolute z-50 mt-1 w-full overflow-hidden rounded-lg border border-soft-grey bg-panel-bg shadow-xl">
          {results.length ? (
            results.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setQuery("")}
                  className="flex w-full items-center gap-3 px-3 py-2.5 text-sm text-text-secondary hover:bg-charcoal hover:text-text-primary"
                >
                  <span className="text-xs font-medium text-text-muted">Module</span>
                  <span className="flex-1">{item.title}</span>
                </Link>
              ))
          ) : (
            <p className="px-3 py-3 text-sm text-text-muted">No matching sections.</p>
          )}
        </div>
      )}
    </div>
  );
}

function cn(...classes: (string | undefined | null | false)[]): string {
  return classes.filter(Boolean).join(" ");
}