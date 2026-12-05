"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { EmptyState, Feedback, ModulePage } from "@/components/modules/demo-ui";

type MonthlyRow = {
  month: string;
  label: string;
  newAccounts: number;
  pipelineValue: number;
  projectsCreated: number;
  completedProjects: number;
};

type StageRow = {
  name: string;
  count: number;
  value: number;
};

type ReportData = {
  fromMonth: string;
  toMonth: string;
  monthly: MonthlyRow[];
  pipelineStages: StageRow[];
  summary: {
    totalNewAccounts: number;
    openPipelineValue: number;
    totalProjects: number;
    completedFollowUps: number;
  };
};

const STAGE_COLORS: Record<string, string> = {
  Prospecting: "bg-sky-400",
  Qualification: "bg-cyan-400",
  Proposal: "bg-amber-400",
  Negotiation: "bg-purple-400",
  "Closed Won": "bg-emerald-400",
  "Closed Lost": "bg-red-400",
};

const currency = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "GBP",
  maximumFractionDigits: 0,
});

export default function ReportsPage() {
  const [fromMonth, setFromMonth] = useState("");
  const [toMonth, setToMonth] = useState("");
  const [report, setReport] = useState<ReportData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");

  const periodError =
    fromMonth && toMonth && fromMonth > toMonth
      ? "Start month must be earlier than or equal to end month."
      : "";

  useEffect(() => {
    if (periodError) return;
    let active = true;
    const params = new URLSearchParams();
    if (fromMonth) params.set("from", fromMonth);
    if (toMonth) params.set("to", toMonth);

    fetch(`/api/reports?${params}`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(body?.error || "Unable to load report.");
        }
        return (await res.json()) as ReportData;
      })
      .then((payload) => {
        if (!active) return;
        setError(null);
        setReport(payload);
        if (!fromMonth) setFromMonth(payload.fromMonth);
        if (!toMonth) setToMonth(payload.toMonth);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Unable to load report.");
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [fromMonth, toMonth, periodError]);

  function exportReport() {
    if (periodError || !report || report.monthly.length === 0) {
      setFeedback("Select a valid date range before exporting.");
      return;
    }
    const csv = [
      "Month,New Accounts,Pipeline Value GBP,Projects Created,Completed Projects",
      ...report.monthly.map(
        (row) =>
          `${row.month},${row.newAccounts},${row.pipelineValue},${row.projectsCreated},${row.completedProjects}`,
      ),
    ].join("\r\n");
    const url = URL.createObjectURL(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `oeg-report-${fromMonth}-to-${toMonth}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    setFeedback("Report exported as CSV.");
  }

  const monthly = report?.monthly ?? [];
  const stages = report?.pipelineStages ?? [];
  const maxPipeline = Math.max(1, ...monthly.map((row) => row.pipelineValue));
  const maxStageValue = Math.max(1, ...stages.map((stage) => stage.value));

  return (
    <ModulePage
      title="Reports"
      href="/reports"
      description="Organization analytics across CRM accounts, sales pipeline, projects, and follow-ups."
      isDemo={false}
      action={
        <Button type="button" variant="gold" onClick={exportReport}>
          Export CSV
        </Button>
      }
    >
      <Feedback message={feedback} temporary={false} />

      <Card className="p-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h2 className="font-semibold text-text-primary">Reporting period</h2>
            <p className="mt-1 text-xs text-text-muted">
              Filter live organization metrics by month range.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:w-[min(100%,32rem)]">
            <Input
              aria-label="Report start month"
              label="From"
              type="month"
              value={fromMonth}
              onChange={(event) => setFromMonth(event.currentTarget.value)}
            />
            <Input
              aria-label="Report end month"
              label="To"
              type="month"
              value={toMonth}
              onChange={(event) => setToMonth(event.currentTarget.value)}
            />
          </div>
        </div>
        {periodError && (
          <p role="alert" className="mt-3 text-sm text-red-300">
            {periodError}
          </p>
        )}
      </Card>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-200"
        >
          {error}
        </div>
      )}

      {isLoading ? (
        <Card className="p-8 text-center text-sm text-text-muted">
          Generating organization report…
        </Card>
      ) : report && monthly.length > 0 ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Card className="p-5">
              <p className="text-sm text-text-secondary">New accounts in range</p>
              <p className="mt-2 text-2xl font-semibold text-text-primary">
                {report.summary.totalNewAccounts}
              </p>
            </Card>
            <Card className="p-5">
              <p className="text-sm text-text-secondary">Open pipeline value</p>
              <p className="mt-2 text-2xl font-semibold text-champagne-gold">
                {currency.format(report.summary.openPipelineValue)}
              </p>
            </Card>
            <Card className="p-5">
              <p className="text-sm text-text-secondary">Total projects</p>
              <p className="mt-2 text-2xl font-semibold text-text-primary">
                {report.summary.totalProjects}
              </p>
            </Card>
            <Card className="p-5">
              <p className="text-sm text-text-secondary">Completed follow-ups</p>
              <p className="mt-2 text-2xl font-semibold text-emerald-300">
                {report.summary.completedFollowUps}
              </p>
            </Card>
          </div>

          <div className="grid gap-5 xl:grid-cols-2">
            <Card className="p-5">
              <div className="mb-5 flex items-center justify-between gap-3">
                <div>
                  <h2 className="font-semibold text-text-primary">
                    Pipeline created by month
                  </h2>
                  <p className="mt-1 text-xs text-text-muted">GBP value</p>
                </div>
                <Badge variant="info">Live data</Badge>
              </div>
              <div className="flex h-56 items-end gap-3 border-b border-soft-grey pb-2">
                {monthly.map((row) => (
                  <div
                    key={row.month}
                    className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-2"
                  >
                    <span className="text-[10px] text-text-secondary">
                      {currency.format(row.pipelineValue)}
                    </span>
                    <div
                      className="w-full max-w-12 rounded-t-md bg-champagne-gold/80 transition-all"
                      style={{
                        height: `${row.pipelineValue ? Math.max(8, (row.pipelineValue / maxPipeline) * 100) : 2}%`,
                      }}
                    />
                    <span className="text-xs text-text-muted">{row.label}</span>
                  </div>
                ))}
              </div>
            </Card>

            <Card className="p-5">
              <div className="mb-5">
                <h2 className="font-semibold text-text-primary">
                  Account and project activity
                </h2>
                <p className="mt-1 text-xs text-text-muted">
                  Monthly counts across your organization
                </p>
              </div>
              <div className="space-y-4">
                {monthly.map((row) => (
                  <div
                    key={row.month}
                    className="grid grid-cols-[4rem_1fr_1fr] items-center gap-3"
                  >
                    <span className="text-xs text-text-muted">{row.label}</span>
                    <div>
                      <div className="mb-1 flex justify-between text-[10px] text-text-secondary">
                        <span>New accounts</span>
                        <span>{row.newAccounts}</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-soft-grey">
                        <div
                          className="h-full rounded-full bg-sky-400"
                          style={{
                            width: `${row.newAccounts ? Math.max(6, (row.newAccounts / Math.max(...monthly.map((m) => m.newAccounts), 1)) * 100) : 0}%`,
                          }}
                        />
                      </div>
                    </div>
                    <div>
                      <div className="mb-1 flex justify-between text-[10px] text-text-secondary">
                        <span>Projects created</span>
                        <span>{row.projectsCreated}</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-soft-grey">
                        <div
                          className="h-full rounded-full bg-emerald-400"
                          style={{
                            width: `${row.projectsCreated ? Math.max(6, (row.projectsCreated / Math.max(...monthly.map((m) => m.projectsCreated), 1)) * 100) : 0}%`,
                          }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <Card className="p-5">
            <div className="mb-5">
              <h2 className="font-semibold text-text-primary">
                Current pipeline stage breakdown
              </h2>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
              {stages.map((stage) => (
                <div
                  key={stage.name}
                  className="rounded-lg border border-soft-grey bg-charcoal/40 p-4"
                >
                  <p className="text-xs text-text-secondary">{stage.name}</p>
                  <p className="mt-2 text-lg font-semibold text-text-primary">
                    {stage.count} deals
                  </p>
                  <p className="mt-1 text-xs text-text-muted">
                    {currency.format(stage.value)}
                  </p>
                  <div className="mt-3 h-1.5 rounded-full bg-soft-grey">
                    <div
                      className={`h-full rounded-full ${STAGE_COLORS[stage.name] ?? "bg-champagne-gold"}`}
                      style={{
                        width: `${stage.value ? Math.max(4, (stage.value / maxStageValue) * 100) : 0}%`,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </>
      ) : (
        <EmptyState
          title="No report data in this range"
          description="Select a valid month range to inspect organization metrics."
          action={
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setIsLoading(true);
                setFromMonth("");
                setToMonth("");
              }}
            >
              Reset date range
            </Button>
          }
        />
      )}
    </ModulePage>
  );
}
