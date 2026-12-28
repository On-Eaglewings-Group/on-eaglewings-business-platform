"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  DemoModal,
  Feedback,
  FormInput,
  ModulePage,
  SelectField,
  TextAreaField,
} from "@/components/modules/demo-ui";

type Stage =
  | "Prospecting"
  | "Qualification"
  | "Proposal"
  | "Negotiation"
  | "Closed Won"
  | "Closed Lost";

type Opportunity = {
  id: string;
  title: string;
  accountId: string | null;
  accountName: string | null;
  divisionId: string | null;
  divisionName: string | null;
  value: string | null;
  actualRevenue: string | null;
  currency: string | null;
  stage: Stage;
  probability: string | null;
  expectedCloseDate: string | null;
  source: string | null;
  nextAction: string | null;
};

type OptionItem = { id: string; name: string };

type OpportunityDraft = {
  title: string;
  accountId: string;
  divisionId: string;
  value: string;
  actualRevenue: string;
  currency: string;
  stage: Stage;
  probability: string;
  expectedCloseDate: string;
  source: string;
  nextAction: string;
};

const STAGES: Stage[] = [
  "Prospecting",
  "Qualification",
  "Proposal",
  "Negotiation",
  "Closed Won",
  "Closed Lost",
];

const EMPTY_DRAFT: OpportunityDraft = {
  title: "",
  accountId: "",
  divisionId: "",
  value: "",
  actualRevenue: "",
  currency: "GBP",
  stage: "Prospecting",
  probability: "25",
  expectedCloseDate: "",
  source: "",
  nextAction: "",
};

const STAGE_STYLE: Record<Stage, string> = {
  Prospecting: "border-soft-grey bg-charcoal/40",
  Qualification: "border-sky-400/20 bg-sky-400/5",
  Proposal: "border-amber-400/20 bg-amber-400/5",
  Negotiation: "border-purple-400/20 bg-purple-400/5",
  "Closed Won": "border-emerald-400/20 bg-emerald-400/5",
  "Closed Lost": "border-red-400/20 bg-red-400/5",
};

function formatMoney(value: string | null, currencyCode: string | null) {
  const num = Number(value ?? 0);
  const code = currencyCode || "GBP";
  try {
    return new Intl.NumberFormat("en-GB", {
      style: "currency",
      currency: code,
      maximumFractionDigits: 0,
    }).format(Number.isFinite(num) ? num : 0);
  } catch {
    return `${code} ${num}`;
  }
}

async function readApiError(res: Response, fallback: string) {
  const body: unknown = await res.json().catch(() => null);
  if (
    typeof body === "object" &&
    body !== null &&
    "error" in body &&
    typeof body.error === "string"
  ) {
    return body.error;
  }
  return fallback;
}

export default function SalesPipelinePage() {
  const [opportunities, setOpportunities] = useState<Opportunity[]>([]);
  const [accounts, setAccounts] = useState<OptionItem[]>([]);
  const [divisions, setDivisions] = useState<OptionItem[]>([]);
  const [query, setQuery] = useState("");
  const [stageFilter, setStageFilter] = useState("All");
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<OpportunityDraft | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState("");

  const fetchPipeline = useCallback(async () => {
    const params = new URLSearchParams();
    if (query.trim()) params.set("search", query.trim());
    if (stageFilter !== "All") params.set("stage", stageFilter);

    const [oppRes, accRes, divRes] = await Promise.all([
      fetch(`/api/opportunities?${params}`, { cache: "no-store" }),
      fetch("/api/crm/accounts?page=1", { cache: "no-store" }),
      fetch("/api/divisions", { cache: "no-store" }),
    ]);
    if (!oppRes.ok) {
      throw new Error(await readApiError(oppRes, "Unable to load opportunities."));
    }
    const oppData = (await oppRes.json()) as { opportunities: Opportunity[] };
    const accData = accRes.ok
      ? ((await accRes.json()) as { accounts: OptionItem[] })
      : null;
    const divData = divRes.ok
      ? ((await divRes.json()) as { divisions: OptionItem[] })
      : null;

    return {
      opportunities: oppData.opportunities,
      accounts: accData?.accounts,
      divisions: divData?.divisions,
    };
  }, [query, stageFilter]);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const result = await fetchPipeline();
      setOpportunities(result.opportunities);
      if (result.accounts) setAccounts(result.accounts);
      if (result.divisions) setDivisions(result.divisions);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Unable to load opportunities.",
      );
    } finally {
      setIsLoading(false);
    }
  }, [fetchPipeline]);

  useEffect(() => {
    let active = true;
    fetchPipeline()
      .then((result) => {
        if (!active) return;
        setLoadError(null);
        setOpportunities(result.opportunities);
        if (result.accounts) setAccounts(result.accounts);
        if (result.divisions) setDivisions(result.divisions);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setLoadError(
          err instanceof Error ? err.message : "Unable to load opportunities.",
        );
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchPipeline]);

  const selected = opportunities.find((item) => item.id === detailId);

  function openCreate() {
    setEditingId(null);
    setFormError(null);
    setDraft({ ...EMPTY_DRAFT });
  }

  function openEdit(item: Opportunity) {
    setDetailId(null);
    setEditingId(item.id);
    setFormError(null);
    setDraft({
      title: item.title,
      accountId: item.accountId ?? "",
      divisionId: item.divisionId ?? "",
      value: item.value ?? "",
      actualRevenue: item.actualRevenue ?? "",
      currency: item.currency ?? "GBP",
      stage: item.stage,
      probability: item.probability ?? "0",
      expectedCloseDate: item.expectedCloseDate ?? "",
      source: item.source ?? "",
      nextAction: item.nextAction ?? "",
    });
  }

  async function saveOpportunity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    setIsSaving(true);
    setFormError(null);

    try {
      const payload = {
        title: draft.title,
        accountId: draft.accountId || null,
        divisionId: draft.divisionId || null,
        value: draft.value ? Number(draft.value) : null,
        actualRevenue: draft.actualRevenue ? Number(draft.actualRevenue) : null,
        currency: (draft.currency || "GBP").toUpperCase(),
        stage: draft.stage,
        probability: draft.probability ? Number(draft.probability) : 0,
        expectedCloseDate: draft.expectedCloseDate || null,
        source: draft.source || null,
        nextAction: draft.nextAction || null,
      };
      const res = await fetch(
        editingId ? `/api/opportunities/${editingId}` : "/api/opportunities",
        {
          method: editingId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      if (!res.ok) {
        throw new Error(await readApiError(res, "Unable to save opportunity."));
      }
      setFeedback(editingId ? "Opportunity updated." : "Opportunity created.");
      setDraft(null);
      await loadData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Unable to save opportunity.");
    } finally {
      setIsSaving(false);
    }
  }

  async function changeStage(id: string, stage: Stage) {
    setFormError(null);
    try {
      const res = await fetch(`/api/opportunities/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage }),
      });
      if (!res.ok) {
        throw new Error(await readApiError(res, "Unable to update stage."));
      }
      setFeedback(`Opportunity moved to ${stage}.`);
      await loadData();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Unable to update stage.");
    }
  }

  async function deleteOpportunity(id: string) {
    if (!window.confirm("Delete this opportunity?")) return;
    try {
      const res = await fetch(`/api/opportunities/${id}`, { method: "DELETE" });
      if (!res.ok) {
        throw new Error(await readApiError(res, "Unable to delete opportunity."));
      }
      setDetailId(null);
      setFeedback("Opportunity deleted.");
      await loadData();
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Unable to delete opportunity.",
      );
    }
  }

  const groupValuesByCurrency = (items: Opportunity[], field: "value" | "actualRevenue") => {
    const totals = new Map<string, number>();
    for (const item of items) {
      const code = item.currency || "GBP";
      totals.set(code, (totals.get(code) ?? 0) + Number(item[field] ?? 0));
    }
    return Array.from(totals.entries()).filter(([, amount]) => amount !== 0);
  };
  const openPipelineByCurrency = groupValuesByCurrency(
    opportunities.filter((item) => !["Closed Won", "Closed Lost"].includes(item.stage)),
    "value",
  );
  const actualRevenueByCurrency = groupValuesByCurrency(opportunities, "actualRevenue");

  return (
    <ModulePage
      title="Sales Pipeline"
      href="/sales-pipeline"
      description="Manage organization-scoped opportunities, deal values, and pipeline stages."
      isDemo={false}
      action={
        <Button type="button" variant="gold" onClick={openCreate}>
          Add opportunity
        </Button>
      }
    >
      <Feedback message={feedback} temporary={false} />

      {loadError && (
        <div
          role="alert"
          className="rounded-lg border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-200"
        >
          {loadError}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="p-4">
          <p className="text-sm text-text-secondary">Open opportunities</p>
          <p className="mt-1 text-2xl font-semibold text-text-primary">
            {
              opportunities.filter(
                (item) => !["Closed Won", "Closed Lost"].includes(item.stage),
              ).length
            }
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-sm text-text-secondary">Open pipeline value</p>
          <p className="mt-1 text-2xl font-semibold text-text-primary">
            {openPipelineByCurrency.length
              ? openPipelineByCurrency.map(([code, amount]) => (
                  <span key={code} className="mr-2 inline-block">{formatMoney(String(amount), code)}</span>
                ))
              : "—"}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-sm text-text-secondary">Actual revenue recorded</p>
          <p className="mt-1 text-2xl font-semibold text-emerald-300">
            {actualRevenueByCurrency.length
              ? actualRevenueByCurrency.map(([code, amount]) => (
                  <span key={code} className="mr-2 inline-block">{formatMoney(String(amount), code)}</span>
                ))
              : "—"}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-sm text-text-secondary">Closed won</p>
          <p className="mt-1 text-2xl font-semibold text-emerald-300">
            {opportunities.filter((item) => item.stage === "Closed Won").length}
          </p>
        </Card>
      </div>

      <Card className="p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            aria-label="Search opportunities"
            placeholder="Search opportunities, accounts, source…"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
          <SelectField
            label="Filter by stage"
            value={stageFilter}
            onChange={setStageFilter}
            options={[
              { label: "All stages", value: "All" },
              ...STAGES.map((stage) => ({ label: stage, value: stage })),
            ]}
          />
        </div>
      </Card>

      {isLoading ? (
        <Card className="p-8 text-center text-sm text-text-muted">
          Loading pipeline…
        </Card>
      ) : (
        <div className="grid min-w-0 gap-4 sm:grid-cols-2 2xl:grid-cols-3">
          {STAGES.map((stage) => {
            const items = opportunities.filter((item) => item.stage === stage);
            return (
              <section
                key={stage}
                className={`min-w-0 rounded-xl border p-4 ${STAGE_STYLE[stage]}`}
              >
                <div className="mb-4 flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-text-primary">{stage}</h2>
                  <Badge>{items.length}</Badge>
                </div>
                <div className="space-y-3">
                  {items.map((item) => (
                    <Card key={item.id} className="p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => setDetailId(item.id)}
                            className="text-left text-sm font-semibold text-text-primary hover:text-champagne-gold"
                          >
                            {item.title}
                          </button>
                          <p className="mt-1 truncate text-xs text-text-secondary">
                            {item.accountName ?? "Unlinked account"}
                          </p>
                        </div>
                        <span className="shrink-0 text-sm font-semibold text-champagne-gold">
                          {formatMoney(item.value, item.currency)}
                        </span>
                      </div>
                      <p className="mt-3 text-xs text-text-muted">
                        Expected close · {item.expectedCloseDate || "Not set"}
                      </p>
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setDetailId(item.id)}
                        >
                          Deal details
                        </Button>
                        <select
                          aria-label={`Change stage for ${item.title}`}
                          value={item.stage}
                          onChange={(event) =>
                            void changeStage(
                              item.id,
                              event.currentTarget.value as Stage,
                            )
                          }
                          className="max-w-40 rounded-md border border-soft-grey bg-panel-bg px-2 py-1.5 text-xs text-text-primary focus:border-champagne-gold focus:outline-none"
                        >
                          {STAGES.map((option) => (
                            <option key={option} value={option}>
                              {option}
                            </option>
                          ))}
                        </select>
                      </div>
                    </Card>
                  ))}
                  {items.length === 0 && (
                    <p className="rounded-lg border border-dashed border-soft-grey px-3 py-5 text-center text-xs text-text-muted">
                      No opportunities in {stage}
                    </p>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {draft && (
        <DemoModal
          title={editingId === null ? "Add opportunity" : "Edit opportunity"}
          onClose={() => setDraft(null)}
        >
          <form onSubmit={saveOpportunity} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <FormInput
                label="Opportunity title"
                required
                maxLength={200}
                value={draft.title}
                onChange={(event) =>
                  setDraft({ ...draft, title: event.currentTarget.value })
                }
              />
              <SelectField
                label="CRM account"
                value={draft.accountId}
                onChange={(accountId) => setDraft({ ...draft, accountId })}
                options={[
                  { label: "Unlinked", value: "" },
                  ...accounts.map((acc) => ({ label: acc.name, value: acc.id })),
                ]}
              />
              <SelectField
                label="Division"
                value={draft.divisionId}
                onChange={(divisionId) => setDraft({ ...draft, divisionId })}
                options={[
                  { label: "Unassigned", value: "" },
                  ...divisions.map((div) => ({ label: div.name, value: div.id })),
                ]}
              />
              <SelectField
                label="Pipeline stage"
                value={draft.stage}
                onChange={(value) => setDraft({ ...draft, stage: value as Stage })}
                options={STAGES.map((stage) => ({ label: stage, value: stage }))}
              />
              <FormInput
                label="Value"
                type="number"
                min="0"
                step="0.01"
                value={draft.value}
                onChange={(event) =>
                  setDraft({ ...draft, value: event.currentTarget.value })
                }
              />
              <FormInput
                label="Actual revenue"
                type="number"
                min="0"
                step="0.01"
                value={draft.actualRevenue}
                onChange={(event) => setDraft({ ...draft, actualRevenue: event.currentTarget.value })}
              />
              <FormInput
                label="Currency (ISO 3-letter)"
                maxLength={3}
                value={draft.currency}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    currency: event.currentTarget.value.toUpperCase(),
                  })
                }
              />
              <FormInput
                label="Probability (%)"
                type="number"
                min="0"
                max="100"
                value={draft.probability}
                onChange={(event) =>
                  setDraft({ ...draft, probability: event.currentTarget.value })
                }
              />
              <FormInput
                label="Expected close date"
                type="date"
                value={draft.expectedCloseDate}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    expectedCloseDate: event.currentTarget.value,
                  })
                }
              />
              <FormInput
                label="Lead source"
                maxLength={100}
                value={draft.source}
                onChange={(event) =>
                  setDraft({ ...draft, source: event.currentTarget.value })
                }
              />
            </div>
            <TextAreaField
              label="Next action"
              value={draft.nextAction}
              onChange={(nextAction) => setDraft({ ...draft, nextAction })}
            />
            {formError && (
              <p role="alert" className="text-sm text-red-300">
                {formError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={isSaving}
                onClick={() => setDraft(null)}
              >
                Cancel
              </Button>
              <Button type="submit" variant="gold" isLoading={isSaving}>
                {editingId === null ? "Add opportunity" : "Save changes"}
              </Button>
            </div>
          </form>
        </DemoModal>
      )}

      {selected && (
        <DemoModal title={selected.title} onClose={() => setDetailId(null)}>
          <div className="space-y-4">
            <div className="grid gap-3 rounded-lg border border-soft-grey bg-charcoal/40 p-4 sm:grid-cols-2">
              <p>
                <span className="block text-xs text-text-muted">Account</span>
                <span className="mt-1 block text-sm text-text-primary">
                  {selected.accountName ?? "Unlinked"}
                </span>
              </p>
              <p>
                <span className="block text-xs text-text-muted">Division</span>
                <span className="mt-1 block text-sm text-text-primary">
                  {selected.divisionName ?? "Unassigned"}
                </span>
              </p>
              <p>
                <span className="block text-xs text-text-muted">Value</span>
                <span className="mt-1 block text-sm text-text-primary">
                  {formatMoney(selected.value, selected.currency)}
                </span>
              </p>
              <p>
                <span className="block text-xs text-text-muted">Actual revenue</span>
                <span className="mt-1 block text-sm text-text-primary">
                  {selected.actualRevenue === null ? "Not recorded" : formatMoney(selected.actualRevenue, selected.currency)}
                </span>
              </p>
              <p>
                <span className="block text-xs text-text-muted">Expected close</span>
                <span className="mt-1 block text-sm text-text-primary">
                  {selected.expectedCloseDate || "Not set"}
                </span>
              </p>
              <p>
                <span className="block text-xs text-text-muted">Probability</span>
                <span className="mt-1 block text-sm text-text-primary">
                  {selected.probability ?? 0}%
                </span>
              </p>
              <p>
                <span className="block text-xs text-text-muted">Source</span>
                <span className="mt-1 block text-sm text-text-primary">
                  {selected.source || "Not specified"}
                </span>
              </p>
            </div>
            {selected.nextAction && (
              <div className="rounded-lg border border-soft-grey bg-charcoal/30 p-3">
                <p className="text-xs text-text-muted">Next action</p>
                <p className="mt-1 text-sm text-text-primary">{selected.nextAction}</p>
              </div>
            )}
            <SelectField
              label="Change stage"
              value={selected.stage}
              onChange={(stage) => void changeStage(selected.id, stage as Stage)}
              options={STAGES.map((stage) => ({ label: stage, value: stage }))}
            />
            <div className="flex justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => void deleteOpportunity(selected.id)}
              >
                Delete
              </Button>
              <Button
                type="button"
                variant="gold"
                onClick={() => openEdit(selected)}
              >
                Edit opportunity
              </Button>
            </div>
          </div>
        </DemoModal>
      )}
    </ModulePage>
  );
}
