"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  DemoModal,
  EmptyState,
  Feedback,
  FormInput,
  ModulePage,
  SelectField,
  TextAreaField,
} from "@/components/modules/demo-ui";

type ProjectStatus =
  | "planning"
  | "active"
  | "on_hold"
  | "completed"
  | "cancelled";
type ProjectType = "client" | "internal";
type ProjectPriority = "Urgent" | "High" | "Normal" | "Low";

type Project = {
  id: string;
  projectType: ProjectType;
  clientAccountId: string | null;
  clientAccountName: string | null;
  responsibleDivisionId: string | null;
  responsibleDivisionName: string | null;
  projectName: string;
  clientBrandName: string | null;
  description: string | null;
  serviceCategory: string | null;
  status: ProjectStatus;
  priority: ProjectPriority;
  progress: number;
  startDate: string | null;
  targetEndDate: string | null;
  contractValue: string | null;
  actualExpense: string | null;
  currency: string | null;
};

type OptionItem = { id: string; name: string };

type ProjectDraft = {
  projectType: ProjectType;
  projectName: string;
  clientAccountId: string;
  responsibleDivisionId: string;
  clientBrandName: string;
  serviceCategory: string;
  status: ProjectStatus;
  priority: ProjectPriority;
  progress: string;
  startDate: string;
  targetEndDate: string;
  contractValue: string;
  actualExpense: string;
  currency: string;
  description: string;
};

const EMPTY_DRAFT: ProjectDraft = {
  projectType: "client",
  projectName: "",
  clientAccountId: "",
  responsibleDivisionId: "",
  clientBrandName: "",
  serviceCategory: "",
  status: "planning",
  priority: "Normal",
  progress: "0",
  startDate: "",
  targetEndDate: "",
  contractValue: "",
  actualExpense: "",
  currency: "GBP",
  description: "",
};

const STATUS_LABELS: Record<ProjectStatus, string> = {
  planning: "Planning",
  active: "Active",
  on_hold: "On hold",
  completed: "Completed",
  cancelled: "Cancelled",
};

const STATUS_VARIANT: Record<
  ProjectStatus,
  "info" | "success" | "warning" | "default" | "error"
> = {
  planning: "info",
  active: "success",
  on_hold: "warning",
  completed: "default",
  cancelled: "error",
};

function toDateInput(value: string | null): string {
  if (!value) return "";
  return value.slice(0, 10);
}

function formatProjectMoney(value: string | null, currency: string | null): string {
  if (value === null || value === "") return "Not recorded";
  const code = currency || "GBP";
  try {
    return new Intl.NumberFormat("en-GB", {
      style: "currency",
      currency: code,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Number(value));
  } catch {
    return `${code} ${Number(value).toFixed(2)}`;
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

export default function ProjectsPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [accounts, setAccounts] = useState<OptionItem[]>([]);
  const [divisions, setDivisions] = useState<OptionItem[]>([]);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<ProjectDraft | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState("");

  const fetchProjects = useCallback(async () => {
    const params = new URLSearchParams();
    if (query.trim()) params.set("search", query.trim());
    if (statusFilter !== "all") params.set("status", statusFilter);

    const [projRes, accRes, divRes] = await Promise.all([
      fetch(`/api/projects?${params}`, { cache: "no-store" }),
      fetch("/api/crm/accounts?page=1", { cache: "no-store" }),
      fetch("/api/divisions", { cache: "no-store" }),
    ]);
    if (!projRes.ok) {
      throw new Error(await readApiError(projRes, "Unable to load projects."));
    }
    const projData = (await projRes.json()) as { projects: Project[] };
    const accData = accRes.ok
      ? ((await accRes.json()) as { accounts: OptionItem[] })
      : null;
    const divData = divRes.ok
      ? ((await divRes.json()) as { divisions: OptionItem[] })
      : null;

    return {
      projects: projData.projects,
      accounts: accData?.accounts,
      divisions: divData?.divisions,
    };
  }, [query, statusFilter]);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const result = await fetchProjects();
      setProjects(result.projects);
      if (result.accounts) setAccounts(result.accounts);
      if (result.divisions) setDivisions(result.divisions);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Unable to load projects.");
    } finally {
      setIsLoading(false);
    }
  }, [fetchProjects]);

  useEffect(() => {
    let active = true;
    fetchProjects()
      .then((result) => {
        if (!active) return;
        setLoadError(null);
        setProjects(result.projects);
        if (result.accounts) setAccounts(result.accounts);
        if (result.divisions) setDivisions(result.divisions);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : "Unable to load projects.");
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchProjects]);

  const selected = projects.find((p) => p.id === detailId);

  function openCreate() {
    setEditingId(null);
    setFormError(null);
    setDraft({
      ...EMPTY_DRAFT,
      clientAccountId: accounts[0]?.id ?? "",
    });
  }

  function openEdit(project: Project) {
    setDetailId(null);
    setEditingId(project.id);
    setFormError(null);
    setDraft({
      projectType: project.projectType,
      projectName: project.projectName,
      clientAccountId: project.clientAccountId ?? "",
      responsibleDivisionId: project.responsibleDivisionId ?? "",
      clientBrandName: project.clientBrandName ?? "",
      serviceCategory: project.serviceCategory ?? "",
      status: project.status,
      priority: project.priority,
      progress: String(project.progress),
      startDate: toDateInput(project.startDate),
      targetEndDate: toDateInput(project.targetEndDate),
      contractValue: project.contractValue ?? "",
      actualExpense: project.actualExpense ?? "",
      currency: project.currency ?? "GBP",
      description: project.description ?? "",
    });
  }

  async function saveProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    setIsSaving(true);
    setFormError(null);

    try {
      const payload = {
        projectType: draft.projectType,
        projectName: draft.projectName,
        clientAccountId: draft.projectType === "client" ? draft.clientAccountId : null,
        responsibleDivisionId: draft.responsibleDivisionId || null,
        clientBrandName: draft.clientBrandName || null,
        serviceCategory: draft.serviceCategory || null,
        status: draft.status,
        priority: draft.priority,
        progress: Number(draft.progress),
        startDate: draft.startDate || null,
        targetEndDate: draft.targetEndDate || null,
        contractValue: draft.contractValue ? Number(draft.contractValue) : null,
        actualExpense: draft.actualExpense ? Number(draft.actualExpense) : null,
        currency: (draft.currency || "GBP").toUpperCase(),
        description: draft.description || null,
      };
      const res = await fetch(
        editingId ? `/api/projects/${editingId}` : "/api/projects",
        {
          method: editingId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      if (!res.ok) {
        throw new Error(await readApiError(res, "Unable to save project."));
      }
      setFeedback(editingId ? "Project updated." : "Project created.");
      setDraft(null);
      await loadData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Unable to save project.");
    } finally {
      setIsSaving(false);
    }
  }

  async function deleteProject(id: string) {
    if (!window.confirm("Delete this project?")) return;
    try {
      const res = await fetch(`/api/projects/${id}`, { method: "DELETE" });
      if (!res.ok) {
        throw new Error(await readApiError(res, "Unable to delete project."));
      }
      setDetailId(null);
      setFeedback("Project deleted.");
      await loadData();
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Unable to delete project.",
      );
    }
  }

  return (
    <ModulePage
      title="Projects"
      href="/projects"
      description="Manage client delivery and internal OEG division projects, including timelines, priority, and progress."
      isDemo={false}
      action={
        <Button type="button" variant="gold" onClick={openCreate}>
          Add project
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

      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-sm text-text-secondary">Projects in view</p>
          <p className="mt-1 text-2xl font-semibold text-text-primary">
            {projects.length}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-sm text-text-secondary">Active</p>
          <p className="mt-1 text-2xl font-semibold text-emerald-300">
            {projects.filter((project) => project.status === "active").length}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-sm text-text-secondary">Completed</p>
          <p className="mt-1 text-2xl font-semibold text-text-primary">
            {projects.filter((project) => project.status === "completed").length}
          </p>
        </Card>
      </div>

      <Card className="p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            aria-label="Search projects"
            placeholder="Search project, client account, category…"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
          <SelectField
            label="Project status"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { label: "All statuses", value: "all" },
              ...Object.entries(STATUS_LABELS).map(([value, label]) => ({
                label,
                value,
              })),
            ]}
          />
        </div>
      </Card>

      {isLoading ? (
        <Card className="p-8 text-center text-sm text-text-muted">
          Loading projects…
        </Card>
      ) : projects.length ? (
        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {projects.map((project) => (
            <Card key={project.id} className="p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => setDetailId(project.id)}
                    className="text-left font-semibold text-text-primary hover:text-champagne-gold"
                  >
                    {project.projectName}
                  </button>
                  <p className="mt-1 truncate text-sm text-text-secondary">
                    {project.projectType === "internal"
                      ? "Internal OEG project"
                      : project.clientAccountName ?? "Client account"}
                    {project.projectType === "client" && project.clientBrandName
                      ? ` · ${project.clientBrandName}`
                      : ""}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <Badge variant={project.projectType === "internal" ? "gold" : "info"}>
                    {project.projectType === "internal" ? "Internal" : "Client"}
                  </Badge>
                  <Badge variant={STATUS_VARIANT[project.status]}>{STATUS_LABELS[project.status]}</Badge>
                </div>
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-text-muted">
                <span>
                  Division · {project.responsibleDivisionName ?? "Unassigned"}
                </span>
                <span>Target · {toDateInput(project.targetEndDate) || "Not set"}</span>
                <span>Priority · {project.priority}</span>
              </div>
              <div className="mt-3" aria-label={`Progress ${project.progress}%`}>
                <div className="mb-1 flex justify-between text-xs text-text-muted">
                  <span>Progress</span><span>{project.progress}%</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-soft-grey" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={project.progress}>
                  <div className="h-full rounded-full bg-champagne-gold" style={{ width: `${project.progress}%` }} />
                </div>
              </div>
              <div className="mt-4 flex justify-end gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setDetailId(project.id)}
                >
                  Details
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => openEdit(project)}
                >
                  Edit
                </Button>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <EmptyState
          title="No projects found"
          description="Add an internal OEG project or a client delivery project to track work across your organization."
          action={
            <Button type="button" variant="gold" onClick={openCreate}>
              Add project
            </Button>
          }
        />
      )}

      {draft && (
        <DemoModal
          title={editingId === null ? "Add project" : "Edit project"}
          onClose={() => setDraft(null)}
        >
          <form onSubmit={saveProject} className="space-y-4">
            <SelectField
              label="Project type"
              value={draft.projectType}
              onChange={(value) => setDraft({
                ...draft,
                projectType: value as ProjectType,
                clientAccountId: value === "client" ? (draft.clientAccountId || accounts[0]?.id || "") : "",
                clientBrandName: value === "client" ? draft.clientBrandName : "",
                serviceCategory: value === "client" ? draft.serviceCategory : "",
              })}
              options={[
                { label: "Client delivery", value: "client" },
                { label: "Internal OEG project", value: "internal" },
              ]}
            />
            <FormInput
              label="Project name"
              required
              maxLength={200}
              value={draft.projectName}
              onChange={(event) =>
                setDraft({ ...draft, projectName: event.currentTarget.value })
              }
            />
            <div className="grid gap-4 sm:grid-cols-2">
              {draft.projectType === "client" && (
                <SelectField
                  label="Client account"
                  required
                  value={draft.clientAccountId}
                  onChange={(clientAccountId) => setDraft({ ...draft, clientAccountId })}
                  options={accounts.length
                    ? accounts.map((acc) => ({ label: acc.name, value: acc.id }))
                    : [{ label: "Create a CRM account first", value: "" }]}
                />
              )}
              <SelectField
                label={draft.projectType === "internal" ? "OEG division" : "Responsible division"}
                required={draft.projectType === "internal"}
                value={draft.responsibleDivisionId}
                onChange={(responsibleDivisionId) =>
                  setDraft({ ...draft, responsibleDivisionId })
                }
                options={[
                  ...(draft.projectType === "client" ? [{ label: "Unassigned", value: "" }] : []),
                  ...divisions.map((div) => ({ label: div.name, value: div.id })),
                ]}
              />
              {draft.projectType === "client" && <FormInput
                label="Client brand name"
                maxLength={200}
                value={draft.clientBrandName}
                onChange={(event) =>
                  setDraft({ ...draft, clientBrandName: event.currentTarget.value })
                }
              />}
              {draft.projectType === "client" && <FormInput
                label="Service category"
                maxLength={100}
                value={draft.serviceCategory}
                onChange={(event) =>
                  setDraft({ ...draft, serviceCategory: event.currentTarget.value })
                }
              />}
              <SelectField
                label="Status"
                value={draft.status}
                onChange={(value) =>
                  setDraft({ ...draft, status: value as ProjectStatus })
                }
                options={Object.entries(STATUS_LABELS).map(([value, label]) => ({
                  label,
                  value,
                }))}
              />
              <SelectField
                label="Priority"
                value={draft.priority}
                onChange={(value) => setDraft({ ...draft, priority: value as ProjectPriority })}
                options={["Urgent", "High", "Normal", "Low"].map((value) => ({ label: value, value }))}
              />
              <FormInput
                label="Progress (%)"
                type="number"
                min="0"
                max="100"
                step="1"
                value={draft.progress}
                onChange={(event) => setDraft({ ...draft, progress: event.currentTarget.value })}
              />
              <FormInput
                label="Contract value"
                type="number"
                min="0"
                step="0.01"
                value={draft.contractValue}
                onChange={(event) =>
                  setDraft({ ...draft, contractValue: event.currentTarget.value })
                }
              />
              <FormInput
                label="Actual project expenses"
                type="number"
                min="0"
                step="0.01"
                value={draft.actualExpense}
                onChange={(event) =>
                  setDraft({ ...draft, actualExpense: event.currentTarget.value })
                }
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
                label="Start date"
                type="date"
                value={draft.startDate}
                onChange={(event) =>
                  setDraft({ ...draft, startDate: event.currentTarget.value })
                }
              />
              <FormInput
                label="Target end date"
                type="date"
                value={draft.targetEndDate}
                onChange={(event) =>
                  setDraft({ ...draft, targetEndDate: event.currentTarget.value })
                }
              />
            </div>
            <TextAreaField
              label="Description"
              value={draft.description}
              onChange={(description) => setDraft({ ...draft, description })}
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
              <Button
                type="submit"
                variant="gold"
                isLoading={isSaving}
                disabled={draft.projectType === "client" ? !draft.clientAccountId : !draft.responsibleDivisionId}
              >
                {editingId === null ? "Add project" : "Save changes"}
              </Button>
            </div>
          </form>
        </DemoModal>
      )}

      {selected && (
        <DemoModal title={selected.projectName} onClose={() => setDetailId(null)}>
          <div className="space-y-4">
            <div className="grid gap-3 rounded-lg border border-soft-grey bg-charcoal/40 p-4 sm:grid-cols-2">
              <p>
                <span className="block text-xs text-text-muted">{selected.projectType === "internal" ? "Project type" : "Client account"}</span>
                <span className="mt-1 block text-sm text-text-primary">
                  {selected.projectType === "internal" ? "Internal OEG project" : selected.clientAccountName ?? "Unknown"}
                </span>
              </p>
              <p>
                <span className="block text-xs text-text-muted">Division</span>
                <span className="mt-1 block text-sm text-text-primary">
                  {selected.responsibleDivisionName ?? "Unassigned"}
                </span>
              </p>
              <p>
                <span className="block text-xs text-text-muted">Actual expenses</span>
                <span className="mt-1 block text-sm text-text-primary">
                  {formatProjectMoney(selected.actualExpense, selected.currency)}
                </span>
              </p>
              <p>
                <span className="block text-xs text-text-muted">Status</span>
                <span className="mt-1 block">
                  <Badge variant={STATUS_VARIANT[selected.status]}>
                    {STATUS_LABELS[selected.status]}
                  </Badge>
                </span>
              </p>
              <p>
                <span className="block text-xs text-text-muted">Contract value</span>
                <span className="mt-1 block text-sm text-text-primary">
                  {selected.contractValue
                    ? `${selected.currency ?? "GBP"} ${selected.contractValue}`
                    : "Not specified"}
                </span>
              </p>
              <p>
                <span className="block text-xs text-text-muted">Start date</span>
                <span className="mt-1 block text-sm text-text-primary">
                  {toDateInput(selected.startDate) || "Not set"}
                </span>
              </p>
              <p>
                <span className="block text-xs text-text-muted">Target end date</span>
                <span className="mt-1 block text-sm text-text-primary">
                  {toDateInput(selected.targetEndDate) || "Not set"}
                </span>
              </p>
            </div>
            {selected.description && (
              <p className="text-sm text-text-secondary">{selected.description}</p>
            )}
            <div className="flex justify-between gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => void deleteProject(selected.id)}
              >
                Delete
              </Button>
              <Button
                type="button"
                variant="gold"
                onClick={() => openEdit(selected)}
              >
                Edit project
              </Button>
            </div>
          </div>
        </DemoModal>
      )}
    </ModulePage>
  );
}
