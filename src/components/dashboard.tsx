"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { StatCard } from "@/components/dashboard/stat-card";
import {
  PipelineChart,
  type PipelineStageSummary,
} from "@/components/dashboard/pipeline-chart";
import {
  RecentClients,
  type RecentAccountItem,
} from "@/components/dashboard/recent-clients";
import {
  UpcomingFollowups,
  type DashboardFollowUpItem,
} from "@/components/dashboard/upcoming-followups";
import {
  RecentActivity,
  type DashboardActivityItem,
} from "@/components/dashboard/recent-activity";
import { Badge } from "@/components/ui/badge";
import { readApiErrorMessage } from "@/lib/api/client-error";

const QUICK_ACTIONS = [
  { label: "Add client", href: "/crm-clients" },
  { label: "New opportunity", href: "/sales-pipeline" },
  { label: "Schedule follow-up", href: "/follow-ups" },
  { label: "Create project", href: "/projects" },
];

type DashboardProject = {
  id: string;
  projectName: string;
  status: string;
  clientAccountName: string | null;
  targetEndDate: string | null;
};

type DashboardPayload = {
  total: number;
  active: number;
  prospect: number;
  inactive: number;
  archived: number;
  pipeline: PipelineStageSummary[];
  recentAccounts: RecentAccountItem[];
  activeProjects: DashboardProject[];
  upcomingFollowUps: DashboardFollowUpItem[];
  recentActivity: DashboardActivityItem[];
};

export function Dashboard() {
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function fetchStatistics() {
      setIsLoading(true);
      try {
        const response = await fetch("/api/dashboard", {
          cache: "no-store",
        });
        if (!response.ok) {
          throw new Error(
            await readApiErrorMessage(
              response,
              "Unable to load dashboard statistics.",
            ),
          );
        }
        const payload = (await response.json()) as DashboardPayload;
        setData(payload);
        setError(null);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : "Unable to load dashboard statistics.",
        );
      } finally {
        setIsLoading(false);
      }
    }
    void fetchStatistics();
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-text-primary">Welcome back</h1>
          <p className="text-text-secondary">
            Your organization operations overview.
          </p>
        </div>
      </div>

      {isLoading ? (
        <div className="p-8 text-center text-text-muted">
          Loading dashboard statistics…
        </div>
      ) : error ? (
        <div className="rounded-lg border border-red-400/20 bg-red-400/10 p-6 text-center text-sm text-red-200">
          <p>{error}</p>
        </div>
      ) : !data ? (
        <div className="p-8 text-center text-text-muted">
          No dashboard data available.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <StatCard
              title="Total Accounts"
              value={data.total}
              subtitle={data.total === 0 ? "No accounts found" : "Organization CRM"}
              icon="Users"
            />
            <StatCard
              title="Active Accounts"
              value={data.active}
              subtitle={data.active === 0 ? "No active accounts" : "Active clients"}
              icon="Target"
            />
            <StatCard
              title="Prospects"
              value={data.prospect}
              subtitle={data.prospect === 0 ? "No prospects" : "In qualification"}
              icon="Clock"
            />
            <StatCard
              title="Inactive"
              value={data.inactive}
              subtitle={data.inactive === 0 ? "No inactive accounts" : "Paused"}
              icon="Archive"
            />
            <StatCard
              title="Archived"
              value={data.archived}
              subtitle={data.archived === 0 ? "No archived accounts" : "Archived"}
              icon="History"
            />
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="lg:col-span-2">
              <PipelineChart stages={data.pipeline} />
            </div>
            <RecentActivity activities={data.recentActivity} />
          </div>

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
            <RecentClients accounts={data.recentAccounts} />
            <section className="rounded-xl border border-soft-grey bg-panel-bg p-5 shadow-sm">
              <h2 className="mb-4 text-lg font-bold text-text-primary">
                Active Projects
              </h2>
              {data.activeProjects.length ? (
                <div className="space-y-3">
                  {data.activeProjects.map((project) => (
                    <div
                      key={project.id}
                      className="rounded-medium border border-soft-grey p-3"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <p className="truncate text-sm font-medium text-text-primary">
                          {project.projectName}
                        </p>
                        <Badge variant="info" className="capitalize">
                          {project.status.replace("_", " ")}
                        </Badge>
                      </div>
                      <p className="mt-1 truncate text-xs text-text-muted">
                        {project.clientAccountName ?? "Client account"}
                        {project.targetEndDate
                          ? ` · Target ${project.targetEndDate.slice(0, 10)}`
                          : ""}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="py-8 text-center text-sm text-text-muted">
                  No active projects yet.
                </p>
              )}
            </section>
            <UpcomingFollowups followUps={data.upcomingFollowUps} />
          </div>
        </>
      )}

      <section className="rounded-large border border-soft-grey bg-panel-bg p-5 shadow-sm">
        <h2 className="mb-4 text-lg font-bold text-text-primary">Quick actions</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {QUICK_ACTIONS.map((action) => (
            <Link
              key={action.href}
              href={action.href}
              className="rounded-lg border border-champagne-gold/30 px-4 py-3 text-sm font-semibold text-champagne-gold transition-colors hover:bg-champagne-gold/10"
            >
              {action.label}
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}

export default Dashboard;
