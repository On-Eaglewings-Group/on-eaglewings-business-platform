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

type Division = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  isActive: boolean;
  projectCount: number;
  opportunityCount: number;
};

type DivisionDraft = {
  name: string;
  slug: string;
  description: string;
  isActive: boolean;
};

const EMPTY_DRAFT: DivisionDraft = {
  name: "",
  slug: "",
  description: "",
  isActive: true,
};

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

export default function DivisionsPage() {
  const [divisions, setDivisions] = useState<Division[]>([]);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<DivisionDraft | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState("");

  const fetchDivisions = useCallback(async () => {
    const params = new URLSearchParams();
    if (query.trim()) params.set("search", query.trim());
    if (statusFilter !== "all") params.set("status", statusFilter);

    const res = await fetch(`/api/divisions?${params}`, { cache: "no-store" });
    if (!res.ok) {
      throw new Error(await readApiError(res, "Unable to load divisions."));
    }
    const data = (await res.json()) as { divisions: Division[] };
    return data.divisions;
  }, [query, statusFilter]);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const rows = await fetchDivisions();
      setDivisions(rows);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Unable to load divisions.",
      );
    } finally {
      setIsLoading(false);
    }
  }, [fetchDivisions]);

  useEffect(() => {
    let active = true;
    fetchDivisions()
      .then((rows) => {
        if (!active) return;
        setLoadError(null);
        setDivisions(rows);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setLoadError(
          err instanceof Error ? err.message : "Unable to load divisions.",
        );
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchDivisions]);

  function openCreate() {
    setEditingId(null);
    setFormError(null);
    setDraft({ ...EMPTY_DRAFT });
  }

  function openEdit(division: Division) {
    setEditingId(division.id);
    setFormError(null);
    setDraft({
      name: division.name,
      slug: division.slug,
      description: division.description ?? "",
      isActive: division.isActive,
    });
  }

  async function saveDivision(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    setIsSaving(true);
    setFormError(null);
    try {
      const res = await fetch(
        editingId ? `/api/divisions/${editingId}` : "/api/divisions",
        {
          method: editingId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: draft.name,
            slug: draft.slug || undefined,
            description: draft.description || null,
            isActive: draft.isActive,
          }),
        },
      );
      if (!res.ok) {
        throw new Error(await readApiError(res, "Unable to save division."));
      }
      setFeedback(editingId ? "Division updated." : "Division created.");
      setDraft(null);
      await loadData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Unable to save division.");
    } finally {
      setIsSaving(false);
    }
  }

  async function deleteDivision(id: string) {
    if (!window.confirm("Delete this division?")) return;
    setIsSaving(true);
    setFormError(null);
    try {
      const res = await fetch(`/api/divisions/${id}`, { method: "DELETE" });
      if (!res.ok) {
        throw new Error(await readApiError(res, "Unable to delete division."));
      }
      setDraft(null);
      setFeedback("Division deleted.");
      await loadData();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Unable to delete division.",
      );
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <ModulePage
      title="Divisions"
      href="/divisions"
      description="Manage organization divisions and track assigned projects and opportunities."
      isDemo={false}
      action={
        <Button type="button" variant="gold" onClick={openCreate}>
          Add division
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
          <p className="text-sm text-text-secondary">Configured divisions</p>
          <p className="mt-1 text-2xl font-semibold text-text-primary">
            {divisions.length}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-sm text-text-secondary">Active</p>
          <p className="mt-1 text-2xl font-semibold text-emerald-300">
            {divisions.filter((d) => d.isActive).length}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-sm text-text-secondary">Assigned projects</p>
          <p className="mt-1 text-2xl font-semibold text-text-primary">
            {divisions.reduce((sum, d) => sum + d.projectCount, 0)}
          </p>
        </Card>
      </div>

      <Card className="p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Input
            aria-label="Search divisions"
            placeholder="Search division name, slug, description…"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
          <SelectField
            label="Status"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { label: "All divisions", value: "all" },
              { label: "Active", value: "active" },
              { label: "Inactive", value: "inactive" },
            ]}
          />
        </div>
      </Card>

      {isLoading ? (
        <Card className="p-8 text-center text-sm text-text-muted">
          Loading divisions…
        </Card>
      ) : divisions.length ? (
        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {divisions.map((division) => (
            <Card key={division.id} className="p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-text-primary">{division.name}</p>
                  <p className="mt-0.5 text-xs text-text-muted">/{division.slug}</p>
                </div>
                <Badge variant={division.isActive ? "success" : "default"}>
                  {division.isActive ? "Active" : "Inactive"}
                </Badge>
              </div>
              <p className="mt-3 line-clamp-3 text-sm text-text-secondary">
                {division.description || "No description provided."}
              </p>
              <div className="mt-4 grid grid-cols-2 gap-3 border-t border-soft-grey pt-4 text-xs">
                <div>
                  <p className="text-text-muted">Projects</p>
                  <p className="mt-1 font-medium text-text-primary">
                    {division.projectCount}
                  </p>
                </div>
                <div>
                  <p className="text-text-muted">Opportunities</p>
                  <p className="mt-1 font-medium text-text-primary">
                    {division.opportunityCount}
                  </p>
                </div>
              </div>
              <div className="mt-4 flex justify-end">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => openEdit(division)}
                >
                  Edit
                </Button>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <EmptyState
          title="No divisions configured"
          description="Organization admins and owners can add real divisions here."
          action={
            <Button type="button" variant="outline" onClick={openCreate}>
              Add division
            </Button>
          }
        />
      )}

      {draft && (
        <DemoModal
          title={editingId === null ? "Add division" : "Edit division"}
          onClose={() => setDraft(null)}
        >
          <form onSubmit={saveDivision} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <FormInput
                label="Division name"
                required
                maxLength={120}
                value={draft.name}
                onChange={(event) =>
                  setDraft({ ...draft, name: event.currentTarget.value })
                }
              />
              <FormInput
                label="Slug (lowercase-hyphenated)"
                placeholder="auto-generated if blank"
                maxLength={140}
                value={draft.slug}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    slug: event.currentTarget.value.toLowerCase(),
                  })
                }
              />
            </div>
            <TextAreaField
              label="Description"
              value={draft.description}
              onChange={(description) => setDraft({ ...draft, description })}
            />
            <label className="flex items-center gap-2 text-sm text-text-secondary">
              <input
                type="checkbox"
                checked={draft.isActive}
                onChange={(event) =>
                  setDraft({ ...draft, isActive: event.currentTarget.checked })
                }
              />
              Division is active
            </label>
            {formError && (
              <p role="alert" className="text-sm text-red-300">
                {formError}
              </p>
            )}
            <div className="flex justify-between gap-2">
              <div>
                {editingId !== null && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isSaving}
                    onClick={() => void deleteDivision(editingId)}
                  >
                    Delete
                  </Button>
                )}
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={isSaving}
                  onClick={() => setDraft(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="gold" isLoading={isSaving}>
                  {editingId === null ? "Add division" : "Save changes"}
                </Button>
              </div>
            </div>
          </form>
        </DemoModal>
      )}
    </ModulePage>
  );
}
