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
  FormInput,
  ModulePage,
  SelectField,
  TextAreaField,
} from "@/components/modules/demo-ui";
import { AccountRelationsPanel } from "@/components/crm/account-relations-panel";
import { formatDate } from "@/lib/utils";

type AccountType = "business" | "individual";
type AccountStatus = "prospect" | "active" | "inactive" | "archived";

type Account = {
  id: string;
  accountType: AccountType;
  name: string;
  legalName: string | null;
  email: string | null;
  telephone: string | null;
  websiteUrl: string | null;
  linkedinUrl: string | null;
  countryCode: string | null;
  region: string | null;
  city: string | null;
  address: string | null;
  accountStatus: AccountStatus;
  leadSource: string | null;
  identifiedNeed: string | null;
  proposedSolution: string | null;
  createdAt: string;
  updatedAt: string;
};

type AccountDraft = {
  accountType: AccountType;
  accountStatus: AccountStatus;
  name: string;
  legalName: string;
  email: string;
  telephone: string;
  websiteUrl: string;
  linkedinUrl: string;
  countryCode: string;
  region: string;
  city: string;
  address: string;
  leadSource: string;
  identifiedNeed: string;
  proposedSolution: string;
};

type AccountListResponse = {
  accounts: Account[];
  page: number;
  pageSize: number;
  total: number;
  stats: { total: number; active: number; prospect: number };
};

const EMPTY_DRAFT: AccountDraft = {
  accountType: "business",
  accountStatus: "prospect",
  name: "",
  legalName: "",
  email: "",
  telephone: "",
  websiteUrl: "",
  linkedinUrl: "",
  countryCode: "",
  region: "",
  city: "",
  address: "",
  leadSource: "",
  identifiedNeed: "",
  proposedSolution: "",
};

const STATUS_LABELS: Record<AccountStatus, string> = {
  prospect: "Prospect",
  active: "Active",
  inactive: "Inactive",
  archived: "Archived",
};

const STATUS_VARIANT: Record<
  AccountStatus,
  "success" | "warning" | "default"
> = {
  active: "success",
  prospect: "warning",
  inactive: "default",
  archived: "default",
};

async function throwResponseError(response: Response): Promise<never> {
  const body: unknown = await response.json().catch(() => null);
  if (
    typeof body === "object" &&
    body !== null &&
    "error" in body &&
    typeof body.error === "string"
  ) {
    throw new Error(body.error);
  }
  throw new Error("The account request could not be completed.");
}

function toDraft(account: Account): AccountDraft {
  return {
    accountType: account.accountType,
    accountStatus: account.accountStatus,
    name: account.name,
    legalName: account.legalName ?? "",
    email: account.email ?? "",
    telephone: account.telephone ?? "",
    websiteUrl: account.websiteUrl ?? "",
    linkedinUrl: account.linkedinUrl ?? "",
    countryCode: account.countryCode ?? "",
    region: account.region ?? "",
    city: account.city ?? "",
    address: account.address ?? "",
    leadSource: account.leadSource ?? "",
    identifiedNeed: account.identifiedNeed ?? "",
    proposedSolution: account.proposedSolution ?? "",
  };
}

function draftPayload(draft: AccountDraft) {
  return {
    ...draft,
    legalName: draft.legalName || null,
    email: draft.email || null,
    telephone: draft.telephone || null,
    websiteUrl: draft.websiteUrl || null,
    linkedinUrl: draft.linkedinUrl || null,
    countryCode: draft.countryCode || null,
    region: draft.region || null,
    city: draft.city || null,
    address: draft.address || null,
    leadSource: draft.leadSource || null,
    identifiedNeed: draft.identifiedNeed || null,
    proposedSolution: draft.proposedSolution || null,
  };
}

function DetailField({
  label,
  value,
}: {
  label: string;
  value: string | null;
}) {
  return (
    <div>
      <p className="text-xs text-text-muted">{label}</p>
      <p className="mt-1 break-words text-sm text-text-primary">
        {value || "Not provided"}
      </p>
    </div>
  );
}

export function CrmAccountsPage() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [stats, setStats] = useState({ total: 0, active: 0, prospect: 0 });
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [isLoading, setIsLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const [draft, setDraft] = useState<AccountDraft | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [selectedAccount, setSelectedAccount] = useState<Account | null>(null);
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const [isDetailLoading, setIsDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const requestAccounts = useCallback(
    async (signal?: AbortSignal) => {
      const params = new URLSearchParams({
        page: String(page),
        search: query,
        status: statusFilter,
        accountType: typeFilter,
      });

      const response = await fetch(`/api/crm/accounts?${params}`, {
        cache: "no-store",
        signal,
      });
      if (!response.ok) await throwResponseError(response);
      return (await response.json()) as AccountListResponse;
    },
    [page, query, statusFilter, typeFilter],
  );

  useEffect(() => {
    const controller = new AbortController();
    requestAccounts(controller.signal).then(
      (result) => {
        if (controller.signal.aborted) return;
        setListError(null);
        setAccounts(result.accounts);
        setTotal(result.total);
        setPageSize(result.pageSize);
        setStats(result.stats);
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setListError(
          error instanceof Error
            ? error.message
            : "Unable to load accounts.",
        );
      },
    ).finally(() => {
      if (!controller.signal.aborted) setIsLoading(false);
    });
    return () => controller.abort();
  }, [requestAccounts]);

  async function refreshAccounts() {
    setIsLoading(true);
    try {
      const result = await requestAccounts();
      setListError(null);
      setAccounts(result.accounts);
      setTotal(result.total);
      setPageSize(result.pageSize);
      setStats(result.stats);
    } catch (error) {
      setListError(
        error instanceof Error ? error.message : "Unable to load accounts.",
      );
    } finally {
      setIsLoading(false);
    }
  }

  function setDraftField<K extends keyof AccountDraft>(
    key: K,
    value: AccountDraft[K],
  ) {
    setDraft((current) => (current ? { ...current, [key]: value } : current));
  }

  function openCreate() {
    setEditingId(null);
    setFormError(null);
    setDraft({ ...EMPTY_DRAFT });
  }

  function openEdit(account: Account) {
    setEditingId(account.id);
    setFormError(null);
    setDraft(toDraft(account));
    setIsDetailOpen(false);
  }

  async function submitAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    setIsSaving(true);
    setFormError(null);

    try {
      const response = await fetch(
        editingId ? `/api/crm/accounts/${editingId}` : "/api/crm/accounts",
        {
          method: editingId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(draftPayload(draft)),
        },
      );
      if (!response.ok) await throwResponseError(response);

      setFeedback(editingId ? "Account updated." : "Account created.");
      setDraft(null);
      if (!editingId && page !== 1) {
        setIsLoading(true);
        setPage(1);
      } else {
        setSelectedAccount(null);
        await refreshAccounts();
      }
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : "Unable to save the account.",
      );
    } finally {
      setIsSaving(false);
    }
  }

  async function openDetails(id: string) {
    setSelectedAccount(null);
    setDetailError(null);
    setIsDetailOpen(true);
    setIsDetailLoading(true);

    try {
      const response = await fetch(`/api/crm/accounts/${id}`, {
        cache: "no-store",
      });
      if (!response.ok) await throwResponseError(response);
      const result = (await response.json()) as { account: Account };
      setSelectedAccount(result.account);
    } catch (error) {
      setDetailError(
        error instanceof Error ? error.message : "Unable to load account.",
      );
    } finally {
      setIsDetailLoading(false);
    }
  }

  async function archiveAccount() {
    if (!selectedAccount || !window.confirm(`Archive ${selectedAccount.name}?`)) {
      return;
    }
    setIsSaving(true);
    setDetailError(null);

    try {
      const response = await fetch(
        `/api/crm/accounts/${selectedAccount.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ accountStatus: "archived" }),
        },
      );
      if (!response.ok) await throwResponseError(response);
      setFeedback("Account archived.");
      setIsDetailOpen(false);
      setSelectedAccount(null);
      await refreshAccounts();
    } catch (error) {
      setDetailError(
        error instanceof Error ? error.message : "Unable to archive account.",
      );
    } finally {
      setIsSaving(false);
    }
  }

  const firstResult = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastResult = Math.min(page * pageSize, total);

  return (
    <ModulePage
      title="CRM & Clients"
      href="/crm-clients"
      description="Manage organization-scoped accounts and their business details."
      isDemo={false}
      action={
        <Button type="button" variant="gold" onClick={openCreate}>
          Add account
        </Button>
      }
    >
      {feedback && (
        <div
          role="status"
          className="rounded-lg border border-emerald-400/20 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-200"
        >
          {feedback}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        {[
          ["Total accounts", stats.total],
          ["Active accounts", stats.active],
          ["Prospects", stats.prospect],
        ].map(([label, value]) => (
          <Card key={label} className="p-4">
            <p className="text-sm text-text-secondary">{label}</p>
            <p className="mt-1 text-2xl font-semibold text-text-primary">
              {value}
            </p>
          </Card>
        ))}
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-soft-grey p-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h2 className="font-semibold text-text-primary">Account directory</h2>
            <p className="mt-1 text-xs text-text-muted">
              Search and filter accounts in your active organization.
            </p>
          </div>
          <div className="grid gap-2 sm:grid-cols-3 lg:w-[min(100%,42rem)]">
            <Input
              aria-label="Search accounts"
              placeholder="Search name, email, phone…"
              value={query}
              onChange={(event) => {
                setIsLoading(true);
                setQuery(event.currentTarget.value);
                setPage(1);
              }}
            />
            <SelectField
              label="Account type"
              value={typeFilter}
              onChange={(value) => {
                setIsLoading(true);
                setTypeFilter(value);
                setPage(1);
              }}
              options={[
                { label: "All types", value: "all" },
                { label: "Business", value: "business" },
                { label: "Individual", value: "individual" },
              ]}
            />
            <SelectField
              label="Status"
              value={statusFilter}
              onChange={(value) => {
                setIsLoading(true);
                setStatusFilter(value);
                setPage(1);
              }}
              options={[
                { label: "All statuses", value: "all" },
                ...Object.entries(STATUS_LABELS).map(([value, label]) => ({
                  label,
                  value,
                })),
              ]}
            />
          </div>
        </div>

        {listError && (
          <div
            role="alert"
            className="m-4 rounded-lg border border-red-400/20 bg-red-400/10 p-3 text-sm text-red-200"
          >
            <p>{listError}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-2"
              onClick={() => {
                void refreshAccounts();
              }}
            >
              Try again
            </Button>
          </div>
        )}

        {isLoading ? (
          <p role="status" className="p-8 text-center text-sm text-text-muted">
            Loading accounts…
          </p>
        ) : accounts.length ? (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Account</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Contact details</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Updated</TableHead>
                  <TableHead>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {accounts.map((account) => (
                  <TableRow key={account.id}>
                    <TableCell>
                      <button
                        type="button"
                        className="text-left font-medium text-text-primary hover:text-champagne-gold"
                        onClick={() => void openDetails(account.id)}
                      >
                        {account.name}
                      </button>
                      {account.legalName && (
                        <p className="mt-0.5 text-xs text-text-muted">
                          {account.legalName}
                        </p>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant="info">
                        {account.accountType === "business"
                          ? "Business"
                          : "Individual"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs">
                      <p>{account.email || "No email"}</p>
                      <p className="mt-1 text-text-muted">
                        {account.telephone || "No phone"}
                      </p>
                    </TableCell>
                    <TableCell>
                      <Badge variant={STATUS_VARIANT[account.accountStatus]}>
                        {STATUS_LABELS[account.accountStatus]}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs">
                      {formatDate(account.updatedAt)}
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => void openDetails(account.id)}
                        >
                          View
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => openEdit(account)}
                        >
                          Edit
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="flex items-center justify-between border-t border-soft-grey px-4 py-3 text-sm text-text-muted">
              <span>
                Showing {firstResult}–{lastResult} of {total}
              </span>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => {
                    setIsLoading(true);
                    setPage((current) => Math.max(1, current - 1));
                  }}
                >
                  Previous
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={lastResult >= total}
                  onClick={() => {
                    setIsLoading(true);
                    setPage((current) => current + 1);
                  }}
                >
                  Next
                </Button>
              </div>
            </div>
          </>
        ) : (
          <div className="p-4">
            <EmptyState
              title={total ? "No accounts on this page" : "No accounts found"}
              description={
                total
                  ? "Move to another page or change the search and filters."
                  : "Create an account to begin building your organization’s CRM."
              }
              action={
                total ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setPage(1)}
                  >
                    Return to first page
                  </Button>
                ) : (
                  <Button type="button" variant="gold" onClick={openCreate}>
                    Add account
                  </Button>
                )
              }
            />
          </div>
        )}
      </Card>

      {draft && (
        <DemoModal
          title={editingId ? "Edit account" : "Add account"}
          onClose={() => setDraft(null)}
        >
          <form className="space-y-4" onSubmit={submitAccount}>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormInput
                label="Account name"
                required
                maxLength={200}
                value={draft.name}
                onChange={(event) => setDraftField("name", event.currentTarget.value)}
              />
              <FormInput
                label="Legal name"
                maxLength={240}
                value={draft.legalName}
                onChange={(event) => setDraftField("legalName", event.currentTarget.value)}
              />
              <SelectField
                label="Account type"
                value={draft.accountType}
                required
                onChange={(value) =>
                  setDraftField("accountType", value as AccountType)
                }
                options={[
                  { label: "Business", value: "business" },
                  { label: "Individual", value: "individual" },
                ]}
              />
              <SelectField
                label="Status"
                value={draft.accountStatus}
                required
                onChange={(value) =>
                  setDraftField("accountStatus", value as AccountStatus)
                }
                options={Object.entries(STATUS_LABELS).map(([value, label]) => ({
                  label,
                  value,
                }))}
              />
              <FormInput
                label="Email"
                type="email"
                maxLength={320}
                value={draft.email}
                onChange={(event) => setDraftField("email", event.currentTarget.value)}
              />
              <FormInput
                label="Phone"
                type="tel"
                maxLength={50}
                value={draft.telephone}
                onChange={(event) => setDraftField("telephone", event.currentTarget.value)}
              />
              <FormInput
                label="Website"
                type="url"
                maxLength={2048}
                value={draft.websiteUrl}
                onChange={(event) => setDraftField("websiteUrl", event.currentTarget.value)}
              />
              <FormInput
                label="LinkedIn URL"
                type="url"
                maxLength={2048}
                value={draft.linkedinUrl}
                onChange={(event) => setDraftField("linkedinUrl", event.currentTarget.value)}
              />
              <FormInput
                label="Country code"
                maxLength={2}
                value={draft.countryCode}
                onChange={(event) => setDraftField("countryCode", event.currentTarget.value)}
              />
              <FormInput
                label="Region"
                maxLength={120}
                value={draft.region}
                onChange={(event) => setDraftField("region", event.currentTarget.value)}
              />
              <FormInput
                label="City"
                maxLength={120}
                value={draft.city}
                onChange={(event) => setDraftField("city", event.currentTarget.value)}
              />
              <FormInput
                label="Lead source"
                maxLength={100}
                value={draft.leadSource}
                onChange={(event) => setDraftField("leadSource", event.currentTarget.value)}
              />
              <TextAreaField
                label="Address"
                value={draft.address}
                onChange={(value) => setDraftField("address", value)}
                rows={2}
              />
              <TextAreaField
                label="Identified need"
                value={draft.identifiedNeed}
                onChange={(value) => setDraftField("identifiedNeed", value)}
                rows={2}
              />
              <TextAreaField
                label="Proposed solution"
                value={draft.proposedSolution}
                onChange={(value) => setDraftField("proposedSolution", value)}
                rows={2}
              />
            </div>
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
                {editingId ? "Save changes" : "Create account"}
              </Button>
            </div>
          </form>
        </DemoModal>
      )}

      {isDetailOpen && (
        <DemoModal
          title={selectedAccount?.name ?? "Account details"}
          onClose={() => {
            setIsDetailOpen(false);
            setSelectedAccount(null);
            setDetailError(null);
          }}
        >
          {isDetailLoading ? (
            <p role="status" className="p-4 text-center text-sm text-text-muted">
              Loading account…
            </p>
          ) : detailError ? (
            <p role="alert" className="text-sm text-red-300">
              {detailError}
            </p>
          ) : selectedAccount ? (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="info">
                  {selectedAccount.accountType === "business"
                    ? "Business"
                    : "Individual"}
                </Badge>
                <Badge variant={STATUS_VARIANT[selectedAccount.accountStatus]}>
                  {STATUS_LABELS[selectedAccount.accountStatus]}
                </Badge>
              </div>
              <div className="grid gap-4 rounded-lg border border-soft-grey bg-charcoal/40 p-4 sm:grid-cols-2">
                <DetailField label="Legal name" value={selectedAccount.legalName} />
                <DetailField label="Email" value={selectedAccount.email} />
                <DetailField label="Phone" value={selectedAccount.telephone} />
                <DetailField label="Website" value={selectedAccount.websiteUrl} />
                <DetailField label="LinkedIn" value={selectedAccount.linkedinUrl} />
                <DetailField label="Country code" value={selectedAccount.countryCode} />
                <DetailField label="Region" value={selectedAccount.region} />
                <DetailField label="City" value={selectedAccount.city} />
                <DetailField label="Address" value={selectedAccount.address} />
                <DetailField label="Lead source" value={selectedAccount.leadSource} />
                <DetailField label="Identified need" value={selectedAccount.identifiedNeed} />
                <DetailField label="Proposed solution" value={selectedAccount.proposedSolution} />
                <DetailField label="Created" value={formatDate(selectedAccount.createdAt)} />
                <DetailField label="Last updated" value={formatDate(selectedAccount.updatedAt)} />
              </div>
              <AccountRelationsPanel accountId={selectedAccount.id} />
              <div className="flex flex-wrap justify-end gap-2">
                {selectedAccount.accountStatus !== "archived" && (
                  <Button
                    type="button"
                    variant="outline"
                    isLoading={isSaving}
                    onClick={() => void archiveAccount()}
                  >
                    Archive account
                  </Button>
                )}
                <Button
                  type="button"
                  variant="gold"
                  onClick={() => openEdit(selectedAccount)}
                >
                  Edit account
                </Button>
              </div>
            </div>
          ) : null}
        </DemoModal>
      )}
    </ModulePage>
  );
}
