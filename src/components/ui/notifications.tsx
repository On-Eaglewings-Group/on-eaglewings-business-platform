"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/utils";

const BellIcon = ({ className }: { className?: string }) => (
  <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
    <path
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth={2}
      d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
    />
  </svg>
);

type FollowUpAlert = {
  id: string;
  subject: string;
  contactName: string;
  priority: string;
  dueDate: string | null;
};

export function Notifications() {
  const [open, setOpen] = useState(false);
  const [alerts, setAlerts] = useState<FollowUpAlert[]>([]);

  useEffect(() => {
    let active = true;
    fetch("/api/follow-ups?status=Outstanding", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { followUps?: FollowUpAlert[] } | null) => {
        if (active && data?.followUps) {
          setAlerts(data.followUps.slice(0, 5));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const unreadCount = alerts.length;

  return (
    <div className="relative">
      <button
        type="button"
        aria-label={`Notifications${unreadCount ? `, ${unreadCount} outstanding` : ""}`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="relative p-2 text-text-secondary hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-champagne-gold"
      >
        <BellIcon className="h-5 w-5" />
        {unreadCount > 0 && (
          <Badge
            variant="gold"
            className="absolute top-2 right-2 px-1.5 py-0.5 text-[10px]"
          >
            {unreadCount}
          </Badge>
        )}
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-2 w-72 max-w-[calc(100vw-2rem)] rounded-lg border border-soft-grey bg-panel-bg py-2 shadow-xl">
          <div className="border-b border-soft-grey px-4 py-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-text-primary">
              Outstanding Follow-ups
            </p>
          </div>
          <div className="py-1">
            {alerts.length ? (
              alerts.map((n) => (
                <Link
                  key={n.id}
                  href="/follow-ups"
                  onClick={() => setOpen(false)}
                  className="block px-4 py-3 hover:bg-charcoal"
                >
                  <p className="truncate text-sm text-text-primary">{n.subject}</p>
                  <p className="text-xs text-text-muted">
                    {n.contactName} · {n.dueDate ? formatDate(n.dueDate) : n.priority}
                  </p>
                </Link>
              ))
            ) : (
              <p className="px-4 py-4 text-xs text-text-muted">
                No outstanding follow-up reminders.
              </p>
            )}
          </div>
          <div className="border-t border-soft-grey px-4 py-2">
            <Link
              href="/follow-ups"
              onClick={() => setOpen(false)}
              className="block text-xs font-medium text-champagne-gold hover:underline"
            >
              Open follow-ups →
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
