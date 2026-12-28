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
} from "@/components/modules/demo-ui";
import { formatDate } from "@/lib/utils";
import { createInvitationSignInPath } from "@/lib/auth/invitation-link";

type MemberRole = "owner" | "admin" | "member";

type OrgMember = {
  id: string;
  userId: string;
  role: string;
  name: string;
  email: string;
  createdAt: string;
};

type OrgInvitation = {
  id: string;
  email: string;
  role: string | null;
  status: string;
  expiresAt: string;
};

type DbRole = { id: string; roleKey: string; name: string; description: string | null };
type DbPermission = { id: string; permissionKey: string; description: string };
type DbRolePermission = { roleId: string; permissionId: string };
type AuditEntry = {
  id: number;
  action: string;
  entityType: string;
  entityId: string | null;
  createdAt: string;
};

type AdminData = {
  actorRole: MemberRole;
  members: OrgMember[];
  invitations: OrgInvitation[];
  roles: DbRole[];
  permissions: DbPermission[];
  rolePermissions: DbRolePermission[];
  auditLogs: AuditEntry[];
};

type InvitationShare = {
  email: string;
  invitationId: string;
  href: string;
};

export default function AdministrationPage() {
  const [data, setData] = useState<AdminData | null>(null);
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");
  const [invitationShare, setInvitationShare] = useState<InvitationShare | null>(null);
  const [showInvite, setShowInvite] = useState(false);
  const [inviteDraft, setInviteDraft] = useState({
    email: "",
    role: "member" as MemberRole,
  });
  const [isSubmitting, setIsSubmitting] = useState(false);

  const fetchAdmin = useCallback(async () => {
    const res = await fetch("/api/admin", { cache: "no-store" });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      throw new Error(body?.error || "Unable to load administration data.");
    }
    return (await res.json()) as AdminData;
  }, []);

  const loadAdmin = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const payload = await fetchAdmin();
      setData(payload);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load administration data.",
      );
    } finally {
      setIsLoading(false);
    }
  }, [fetchAdmin]);

  useEffect(() => {
    let active = true;
    fetchAdmin()
      .then((payload) => {
        if (!active) return;
        setError(null);
        setData(payload);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : "Unable to load administration data.",
        );
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchAdmin]);

  async function updateMemberRole(memberId: string, role: MemberRole) {
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "updateMemberRole", memberId, role }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(body?.error || "Unable to update member role.");
      }
      setFeedback("Member role updated.");
      await loadAdmin();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update member role.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function submitInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "inviteMember",
          email: inviteDraft.email,
          role: inviteDraft.role,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(body?.error || "Unable to create invitation.");
      }
      const payload = (await res.json()) as {
        invitation?: { id?: unknown };
      };
      if (typeof payload.invitation?.id !== "string") {
        throw new Error("The invitation was created, but its sign-in link is unavailable.");
      }
      const invitationId = payload.invitation.id;
      const signInPath = createInvitationSignInPath(invitationId);
      setInvitationShare({
        email: inviteDraft.email,
        invitationId,
        href: new URL(signInPath, window.location.origin).toString(),
      });
      setFeedback("");
      setInviteDraft({ email: "", role: "member" });
      setShowInvite(false);
      await loadAdmin();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to create invitation.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function copyInvitationLink() {
    if (!invitationShare) return;
    try {
      await navigator.clipboard.writeText(invitationShare.href);
      setFeedback("Invitation sign-in link copied. Share it only with the invited email address.");
    } catch {
      setFeedback("Clipboard access was unavailable. Select the invitation link to copy it manually.");
    }
  }

  async function cancelInvitation(invitationId: string) {
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancelInvitation", invitationId }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(body?.error || "Unable to cancel invitation.");
      }
      if (invitationShare?.invitationId === invitationId) {
        setInvitationShare(null);
      }
      setFeedback("Invitation canceled.");
      await loadAdmin();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to cancel invitation.");
    } finally {
      setIsSubmitting(false);
    }
  }

  const members = data?.members ?? [];
  const filteredMembers = members.filter(
    (m) =>
      `${m.name} ${m.email}`.toLowerCase().includes(query.trim().toLowerCase()) &&
      (roleFilter === "all" || m.role === roleFilter),
  );
  const pendingInvitations = (data?.invitations ?? []).filter(
    (inv) => inv.status === "pending",
  );

  return (
    <ModulePage
      title="Administration"
      href="/administration"
      description="Manage organization members, invitations, roles, and audit activity."
      isDemo={false}
      action={
        data ? (
          <Button type="button" variant="gold" onClick={() => setShowInvite(true)}>
            Invite member
          </Button>
        ) : undefined
      }
    >
      <Feedback message={feedback} temporary={false} />

      {invitationShare && (
        <Card role="status" className="space-y-3 border border-champagne-gold/30 p-4">
          <div>
            <h2 className="font-semibold text-text-primary">Invitation created for {invitationShare.email}</h2>
            <p className="mt-1 text-sm text-text-secondary">
              No invitation email is configured. Share this link out of band only with the invited email address, and ask them to sign in with that same email. The recipient must already have an OEG Office account; public registration remains disabled.
            </p>
          </div>
          <a
            href={invitationShare.href}
            className="block break-all rounded border border-soft-grey bg-charcoal/30 p-3 text-xs text-champagne-gold underline"
          >
            {invitationShare.href}
          </a>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => void copyInvitationLink()}>
              Copy sign-in link
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setInvitationShare(null)}>
              Dismiss
            </Button>
          </div>
        </Card>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-400/20 bg-red-400/10 p-4 text-sm text-red-200"
        >
          {error}
        </div>
      )}

      {isLoading ? (
        <Card className="p-8 text-center text-sm text-text-muted">
          Loading organization administration…
        </Card>
      ) : data ? (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Card className="p-4">
              <p className="text-sm text-text-secondary">Organization members</p>
              <p className="mt-1 text-2xl font-semibold text-text-primary">
                {members.length}
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-sm text-text-secondary">Pending invitations</p>
              <p className="mt-1 text-2xl font-semibold text-amber-300">
                {pendingInvitations.length}
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-sm text-text-secondary">Defined RBAC roles</p>
              <p className="mt-1 text-2xl font-semibold text-text-primary">
                {data.roles.length}
              </p>
            </Card>
          </div>

          <Card className="overflow-hidden">
            <div className="flex flex-col gap-3 border-b border-soft-grey p-4 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h2 className="font-semibold text-text-primary">
                  Organization members
                </h2>
                <p className="mt-1 text-xs text-text-muted">
                  Active Better Auth organization memberships.
                </p>
              </div>
              <div className="grid gap-2 sm:min-w-[24rem] sm:grid-cols-2">
                <Input
                  aria-label="Search members"
                  placeholder="Search name or email…"
                  value={query}
                  onChange={(event) => setQuery(event.currentTarget.value)}
                />
                <SelectField
                  label="Role"
                  value={roleFilter}
                  onChange={setRoleFilter}
                  options={[
                    { label: "All roles", value: "all" },
                    { label: "Owner", value: "owner" },
                    { label: "Admin", value: "admin" },
                    { label: "Member", value: "member" },
                  ]}
                />
              </div>
            </div>

            {filteredMembers.length ? (
              <div className="divide-y divide-soft-grey">
                {filteredMembers.map((member) => (
                  <div
                    key={member.id}
                    className="grid gap-3 p-4 lg:grid-cols-[minmax(0,1fr)_12rem_8rem] lg:items-center"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-text-primary">
                        {member.name}
                      </p>
                      <p className="truncate text-xs text-text-secondary">
                        {member.email}
                      </p>
                    </div>
                    <SelectField
                      label={`Role for ${member.name}`}
                      value={member.role}
                      onChange={(nextRole) =>
                        void updateMemberRole(member.id, nextRole as MemberRole)
                      }
                      options={[
                        ...(data.actorRole === "owner" || member.role === "owner"
                          ? [{ label: "Owner", value: "owner" }]
                          : []),
                        { label: "Admin", value: "admin" },
                        { label: "Member", value: "member" },
                      ]}
                    />
                    <div className="flex justify-start lg:justify-end">
                      <Badge variant={member.role === "owner" ? "gold" : "info"}>
                        {member.role}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-4">
                <EmptyState
                  title="No matching members"
                  description="Adjust your search or role filter."
                />
              </div>
            )}
          </Card>

          <Card className="p-5">
            <h2 className="mb-3 font-semibold text-text-primary">
              Pending invitations ({pendingInvitations.length})
            </h2>
            {pendingInvitations.length ? (
              <div className="space-y-2">
                {pendingInvitations.map((inv) => (
                  <div
                    key={inv.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-soft-grey bg-charcoal/30 p-3 text-xs"
                  >
                    <div>
                      <p className="font-medium text-text-primary">{inv.email}</p>
                      <p className="text-text-muted">
                        Role: {inv.role ?? "member"} · Expires{" "}
                        {formatDate(inv.expiresAt)}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setInvitationShare({
                          email: inv.email,
                          invitationId: inv.id,
                          href: new URL(
                            createInvitationSignInPath(inv.id),
                            window.location.origin,
                          ).toString(),
                        })}
                      >
                        Share link
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isSubmitting}
                        onClick={() => void cancelInvitation(inv.id)}
                      >
                        Revoke
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-text-muted">No pending invitations.</p>
            )}
          </Card>

          <section>
            <div className="mb-4">
              <h2 className="text-lg font-semibold text-text-primary">
                Database RBAC Matrix
              </h2>
              <p className="mt-1 text-sm text-text-secondary">
                Configured roles and mapped permissions in PostgreSQL.
              </p>
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              {data.roles.map((role) => {
                const assignedIds = new Set(
                  data.rolePermissions
                    .filter((rp) => rp.roleId === role.id)
                    .map((rp) => rp.permissionId),
                );
                return (
                  <Card key={role.id} className="p-5">
                    <div className="mb-3 flex items-center justify-between">
                      <div>
                        <h3 className="font-semibold text-text-primary">
                          {role.name}
                        </h3>
                        <p className="text-xs text-text-muted">{role.roleKey}</p>
                      </div>
                      <Badge variant="gold">{assignedIds.size} permissions</Badge>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {data.permissions
                        .filter((p) => assignedIds.has(p.id))
                        .map((p) => (
                          <Badge key={p.id} variant="default">
                            {p.permissionKey}
                          </Badge>
                        ))}
                    </div>
                  </Card>
                );
              })}
            </div>
          </section>

          <Card className="p-5">
            <h2 className="mb-3 font-semibold text-text-primary">
              Recent Audit Log ({data.auditLogs.length})
            </h2>
            {data.auditLogs.length ? (
              <div className="space-y-2">
                {data.auditLogs.map((entry) => (
                  <div
                    key={String(entry.id)}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-soft-grey bg-charcoal/30 px-3 py-2 text-xs"
                  >
                    <span className="font-medium text-text-primary">
                      {entry.action}
                    </span>
                    <span className="text-text-secondary">
                      {entry.entityType}
                      {entry.entityId ? ` · ${entry.entityId.slice(0, 8)}` : ""}
                    </span>
                    <span className="text-text-muted">
                      {formatDate(entry.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-text-muted">No audit events recorded yet.</p>
            )}
          </Card>
        </>
      ) : null}

      {showInvite && data && (
        <DemoModal
          title="Invite organization member"
          onClose={() => setShowInvite(false)}
        >
          <form onSubmit={submitInvite} className="space-y-4">
            <FormInput
              label="Email address"
              type="email"
              required
              value={inviteDraft.email}
              onChange={(event) =>
                setInviteDraft({
                  ...inviteDraft,
                  email: event.currentTarget.value,
                })
              }
            />
            <SelectField
              label="Role"
              value={inviteDraft.role}
              onChange={(role) =>
                setInviteDraft({ ...inviteDraft, role: role as MemberRole })
              }
              options={[
                ...(data.actorRole === "owner"
                  ? [{ label: "Owner", value: "owner" }]
                  : []),
                { label: "Admin", value: "admin" },
                { label: "Member", value: "member" },
              ]}
            />
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={isSubmitting}
                onClick={() => setShowInvite(false)}
              >
                Cancel
              </Button>
              <Button type="submit" variant="gold" isLoading={isSubmitting}>
                Send invitation
              </Button>
            </div>
          </form>
        </DemoModal>
      )}
    </ModulePage>
  );
}
