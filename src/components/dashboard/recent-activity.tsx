"use client";

import { formatRelativeDate } from "@/lib/utils";

export interface DashboardActivityItem {
  id: number | string;
  action: string;
  entityType: string;
  entityId: string | null;
  createdAt: string;
}

export function RecentActivity({
  activities = [],
}: {
  activities?: DashboardActivityItem[];
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-soft-grey bg-panel-bg shadow-sm">
      <div className="p-5">
        <h2 className="mb-4 text-lg font-bold text-text-primary">
          Recent Business Activity
        </h2>
        {activities.length ? (
          <div className="space-y-3">
            {activities.map((activity) => (
              <div key={String(activity.id)} className="flex items-start gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-champagne-gold/25 bg-champagne-gold/10 text-xs font-semibold text-champagne-gold">
                  {activity.entityType.charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-text-primary">
                    {activity.action}
                  </p>
                  <p className="truncate text-xs text-text-secondary">
                    {activity.entityType}
                    {activity.entityId ? ` · ${activity.entityId.slice(0, 8)}` : ""}
                  </p>
                  <span className="mt-1 block text-xs text-text-muted">
                    {formatRelativeDate(activity.createdAt)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="py-8 text-center text-sm text-text-muted">
            No recorded activity yet.
          </p>
        )}
      </div>
    </div>
  );
}
