"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DemoModal,
  EmptyState,
  Feedback,
  FormInput,
  ModulePage,
  SelectField,
  TextAreaField,
} from "@/components/modules/demo-ui";

type Priority = "Urgent" | "High" | "Normal" | "Low";
type FollowUpStatus = "Outstanding" | "Completed";
type ActivityType = "Call" | "Email" | "Meeting" | "Task";

type FollowUp = {
  id: string;
  accountId: string | null;
  accountName: string | null;
  subject: string;
  contactName: string;
  dueDate: string | null;
  priority: Priority;
  type: ActivityType;
  status: FollowUpStatus;
  description: string | null;
};

type AccountOption = { id: string; name: string };

type FollowUpDraft = {
  subject: string;
  contactName: string;
  accountId: string;
  dueDate: string;
  priority: Priority;
  type: ActivityType;
  status: FollowUpStatus;
  description: string;
};

const EMPTY_DRAFT: FollowUpDraft = {
  subject: "",
  contactName: "",
  accountId: "",
  dueDate: "",
  priority: "Normal",
  type: "Call",
  status: "Outstanding",
  description: "",
};

const PRIORITY_VARIANT = {
  Urgent: "error",
  High: "warning",
  Normal: "info",
  Low: "default",
} as const;

function getLocalDateKey() {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function toDateInput(value: string | null): string {
  if (!value) return "";
  return value.slice(0, 10);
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

export default function FollowUpsPage() {
  const [followUps, setFollowUps] = useState<FollowUp[]>([]);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [today, setToday] = useState("");
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("Outstanding");
  const [priorityFilter, setPriorityFilter] = useState("All");
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<FollowUpDraft | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => setToday(getLocalDateKey()), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const fetchFollowUps = useCallback(async () => {
    const params = new URLSearchParams();
    if (query.trim()) params.set("search", query.trim());
    if (statusFilter !== "All") params.set("status", statusFilter);
    if (priorityFilter !== "All") params.set("priority", priorityFilter);

    const [res, accRes] = await Promise.all([
      fetch(`/api/follow-ups?${params}`, { cache: "no-store" }),
      fetch("/api/crm/accounts?page=1", { cache: "no-store" }),
    ]);
    if (!res.ok) {
      throw new Error(await readApiError(res, "Unable to load follow-ups."));
    }
    const data = (await res.json()) as { followUps: FollowUp[] };
    const accData = accRes.ok
      ? ((await accRes.json()) as { accounts: AccountOption[] })
      : null;

    return {
      followUps: data.followUps,
      accounts: accData?.accounts,
    };
  }, [query, statusFilter, priorityFilter]);

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const result = await fetchFollowUps();
      setFollowUps(result.followUps);
      if (result.accounts) setAccounts(result.accounts);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Unable to load follow-ups.",
      );
    } finally {
      setIsLoading(false);
    }
  }, [fetchFollowUps]);

  useEffect(() => {
    let active = true;
    fetchFollowUps()
      .then((result) => {
        if (!active) return;
        setLoadError(null);
        setFollowUps(result.followUps);
        if (result.accounts) setAccounts(result.accounts);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setLoadError(
          err instanceof Error ? err.message : "Unable to load follow-ups.",
        );
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchFollowUps]);

  function openCreate() {
    setEditingId(null);
    setFormError(null);
    setDraft({ ...EMPTY_DRAFT });
  }

  function openEdit(item: FollowUp) {
    setEditingId(item.id);
    setFormError(null);
    setDraft({
      subject: item.subject,
      contactName: item.contactName,
      accountId: item.accountId ?? "",
      dueDate: toDateInput(item.dueDate),
      priority: item.priority,
      type: item.type,
      status: item.status,
      description: item.description ?? "",
    });
  }

  async function saveFollowUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    setIsSaving(true);
    setFormError(null);

    try {
      const payload = {
        subject: draft.subject,
        contactName: draft.contactName,
        accountId: draft.accountId || null,
        dueDate: draft.dueDate || null,
        priority: draft.priority,
        type: draft.type,
        status: draft.status,
        description: draft.description || null,
      };
      const res = await fetch(
        editingId ? `/api/follow-ups/${editingId}` : "/api/follow-ups",
        {
          method: editingId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      if (!res.ok) {
        throw new Error(await readApiError(res, "Unable to save follow-up."));
      }
      setFeedback(editingId ? "Follow-up updated." : "Follow-up created.");
      setDraft(null);
      await loadData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Unable to save follow-up.");
    } finally {
      setIsSaving(false);
    }
  }

  async function toggleCompleted(item: FollowUp) {
    const status: FollowUpStatus =
      item.status === "Completed" ? "Outstanding" : "Completed";
    try {
      const res = await fetch(`/api/follow-ups/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) {
        throw new Error(await readApiError(res, "Unable to update follow-up."));
      }
      setFeedback(`${item.subject} marked ${status.toLowerCase()}.`);
      await loadData();
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Unable to update follow-up.",
      );
    }
  }

  async function deleteFollowUp(id: string) {
    if (!window.confirm("Delete this follow-up?")) return;
    try {
      const res = await fetch(`/api/follow-ups/${id}`, { method: "DELETE" });
      if (!res.ok) {
        throw new Error(await readApiError(res, "Unable to delete follow-up."));
      }
      setDraft(null);
      setFeedback("Follow-up deleted.");
      await loadData();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Unable to delete follow-up.",
      );
    }
  }

  return (
    <ModulePage
      title="Follow-ups"
      href="/follow-ups"
      description="Prioritize calls, emails, meetings, and tasks across your organization."
      isDemo={false}
      action={
        <Button type="button" variant="gold" onClick={openCreate}>
          Add follow-up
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
          <p className="text-sm text-text-secondary">Outstanding in view</p>
          <p className="mt-1 text-2xl font-semibold text-text-primary">
            {followUps.filter((item) => item.status === "Outstanding").length}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-sm text-text-secondary">Urgent / high priority</p>
          <p className="mt-1 text-2xl font-semibold text-amber-300">
            {
              followUps.filter(
                (item) =>
                  item.status === "Outstanding" &&
                  ["Urgent", "High"].includes(item.priority),
              ).length
            }
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-sm text-text-secondary">Completed in view</p>
          <p className="mt-1 text-2xl font-semibold text-emerald-300">
            {followUps.filter((item) => item.status === "Completed").length}
          </p>
        </Card>
      </div>

      <Card className="p-4">
        <div className="grid gap-3 md:grid-cols-3">
          <Input
            aria-label="Search follow-ups"
            placeholder="Search subject, contact, account…"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
          <SelectField
            label="Status"
            value={statusFilter}
            onChange={setStatusFilter}
            options={[
              { label: "Outstanding", value: "Outstanding" },
              { label: "Completed", value: "Completed" },
              { label: "All follow-ups", value: "All" },
            ]}
          />
          <SelectField
            label="Priority"
            value={priorityFilter}
            onChange={setPriorityFilter}
            options={[
              { label: "All priorities", value: "All" },
              ...(["Urgent", "High", "Normal", "Low"] as const).map((value) => ({
                label: value,
                value,
              })),
            ]}
          />
        </div>
      </Card>

      {isLoading ? (
        <Card className="p-8 text-center text-sm text-text-muted">
          Loading follow-ups…
        </Card>
      ) : followUps.length ? (
        <Card className="overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Follow-up</TableHead>
                <TableHead>Due date</TableHead>
                <TableHead>Priority</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {followUps.map((item) => {
                const dueKey = toDateInput(item.dueDate);
                const overdue =
                  today !== "" &&
                  dueKey !== "" &&
                  item.status === "Outstanding" &&
                  dueKey < today;
                return (
                  <TableRow key={item.id}>
                    <TableCell>
                      <p
                        className={`font-medium ${item.status === "Completed" ? "text-text-muted line-through" : "text-text-primary"}`}
                      >
                        {item.subject}
                      </p>
                      <p className="mt-1 text-xs text-text-secondary">
                        {item.contactName}
                        {item.accountName ? ` · ${item.accountName}` : ""} ·{" "}
                        {item.type}
                      </p>
                    </TableCell>
                    <TableCell
                      className={
                        overdue
                          ? "font-medium text-red-300"
                          : "text-text-secondary"
                      }
                    >
                      {dueKey || "Not scheduled"}
                      {overdue && (
                        <span className="ml-2">
                          <Badge variant="error">Overdue</Badge>
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant={PRIORITY_VARIANT[item.priority]}>
                        {item.priority}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          item.status === "Completed" ? "success" : "warning"
                        }
                      >
                        {item.status}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => void toggleCompleted(item)}
                        >
                          {item.status === "Completed" ? "Reopen" : "Complete"}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => openEdit(item)}
                        >
                          Edit
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      ) : (
        <EmptyState
          title="No follow-ups found"
          description="Add a follow-up or adjust your filters."
          action={
            <Button type="button" variant="outline" onClick={openCreate}>
              Add follow-up
            </Button>
          }
        />
      )}

      {draft && (
        <DemoModal
          title={editingId === null ? "Add follow-up" : "Edit follow-up"}
          onClose={() => setDraft(null)}
        >
          <form onSubmit={saveFollowUp} className="space-y-4">
            <FormInput
              label="Subject"
              required
              maxLength={200}
              value={draft.subject}
              onChange={(event) =>
                setDraft({ ...draft, subject: event.currentTarget.value })
              }
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <FormInput
                label="Contact name"
                required
                maxLength={120}
                value={draft.contactName}
                onChange={(event) =>
                  setDraft({ ...draft, contactName: event.currentTarget.value })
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
              <FormInput
                label="Due date"
                type="date"
                value={draft.dueDate}
                onChange={(event) =>
                  setDraft({ ...draft, dueDate: event.currentTarget.value })
                }
              />
              <SelectField
                label="Priority"
                value={draft.priority}
                onChange={(value) =>
                  setDraft({ ...draft, priority: value as Priority })
                }
                options={(["Urgent", "High", "Normal", "Low"] as const).map(
                  (value) => ({ label: value, value }),
                )}
              />
              <SelectField
                label="Activity type"
                value={draft.type}
                onChange={(value) =>
                  setDraft({ ...draft, type: value as ActivityType })
                }
                options={(["Call", "Email", "Meeting", "Task"] as const).map(
                  (value) => ({ label: value, value }),
                )}
              />
              {editingId !== null && (
                <SelectField
                  label="Status"
                  value={draft.status}
                  onChange={(value) =>
                    setDraft({ ...draft, status: value as FollowUpStatus })
                  }
                  options={(["Outstanding", "Completed"] as const).map(
                    (value) => ({ label: value, value }),
                  )}
                />
              )}
            </div>
            <TextAreaField
              label="Description / notes"
              value={draft.description}
              onChange={(description) => setDraft({ ...draft, description })}
            />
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
                    onClick={() => void deleteFollowUp(editingId)}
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
                  {editingId === null ? "Add follow-up" : "Save changes"}
                </Button>
              </div>
            </div>
          </form>
        </DemoModal>
      )}
    </ModulePage>
  );
}
