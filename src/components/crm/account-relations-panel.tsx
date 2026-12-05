"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormInput, SelectField, TextAreaField } from "@/components/modules/demo-ui";
import { formatDate } from "@/lib/utils";

type Contact = {
  id: string;
  firstName: string;
  lastName: string | null;
  jobTitle: string | null;
  email: string | null;
  telephone: string | null;
  isPrimary: boolean;
  notes: string | null;
};

type AccountNote = {
  id: string;
  note: string;
  createdAt: string;
};

type AccountRelationship = {
  id: string;
  relationshipType: string;
  notes: string | null;
  createdAt: string;
};

const RELATIONSHIP_LABELS: Record<string, string> = {
  customer: "Customer",
  supplier: "Supplier",
  partner: "Partner",
  investor: "Investor",
  strategic_relationship: "Strategic relationship",
  other: "Other",
};

async function readErrorMessage(response: Response, fallback: string) {
  const body: unknown = await response.json().catch(() => null);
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

export function AccountRelationsPanel({ accountId }: { accountId: string }) {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [notes, setNotes] = useState<AccountNote[]>([]);
  const [relationships, setRelationships] = useState<AccountRelationship[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [showContactForm, setShowContactForm] = useState(false);
  const [contactDraft, setContactDraft] = useState({
    firstName: "",
    lastName: "",
    jobTitle: "",
    email: "",
    telephone: "",
    isPrimary: false,
  });

  const [noteInput, setNoteInput] = useState("");
  const [relType, setRelType] = useState("customer");
  const [relNotes, setRelNotes] = useState("");

  const fetchRelations = useCallback(async () => {
    const [contactsRes, notesRes, relsRes] = await Promise.all([
      fetch(`/api/crm/accounts/${accountId}/contacts`, { cache: "no-store" }),
      fetch(`/api/crm/accounts/${accountId}/notes`, { cache: "no-store" }),
      fetch(`/api/crm/accounts/${accountId}/relationships`, { cache: "no-store" }),
    ]);
    if (!contactsRes.ok) {
      throw new Error(await readErrorMessage(contactsRes, "Unable to load contacts."));
    }
    if (!notesRes.ok) {
      throw new Error(await readErrorMessage(notesRes, "Unable to load notes."));
    }
    if (!relsRes.ok) {
      throw new Error(
        await readErrorMessage(relsRes, "Unable to load relationships."),
      );
    }

    const [cData, nData, rData] = await Promise.all([
      contactsRes.json() as Promise<{ contacts: Contact[] }>,
      notesRes.json() as Promise<{ notes: AccountNote[] }>,
      relsRes.json() as Promise<{ relationships: AccountRelationship[] }>,
    ]);
    return {
      contacts: cData.contacts,
      notes: nData.notes,
      relationships: rData.relationships,
    };
  }, [accountId]);

  const loadAll = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await fetchRelations();
      setContacts(data.contacts);
      setNotes(data.notes);
      setRelationships(data.relationships);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load account records.");
    } finally {
      setIsLoading(false);
    }
  }, [fetchRelations]);

  useEffect(() => {
    let active = true;
    fetchRelations()
      .then((data) => {
        if (!active) return;
        setError(null);
        setContacts(data.contacts);
        setNotes(data.notes);
        setRelationships(data.relationships);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Unable to load account records.");
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchRelations]);

  async function addContact(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/crm/accounts/${accountId}/contacts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firstName: contactDraft.firstName,
          lastName: contactDraft.lastName || null,
          jobTitle: contactDraft.jobTitle || null,
          email: contactDraft.email || null,
          telephone: contactDraft.telephone || null,
          isPrimary: contactDraft.isPrimary,
        }),
      });
      if (!res.ok) throw new Error(await readErrorMessage(res, "Unable to add contact."));
      setContactDraft({
        firstName: "",
        lastName: "",
        jobTitle: "",
        email: "",
        telephone: "",
        isPrimary: false,
      });
      setShowContactForm(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to add contact.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function makePrimary(contactId: string) {
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/crm/accounts/${accountId}/contacts/${contactId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isPrimary: true }),
        },
      );
      if (!res.ok) throw new Error(await readErrorMessage(res, "Unable to update contact."));
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update contact.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function removeContact(contactId: string) {
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/crm/accounts/${accountId}/contacts/${contactId}`,
        { method: "DELETE" },
      );
      if (!res.ok) throw new Error(await readErrorMessage(res, "Unable to remove contact."));
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to remove contact.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function addNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!noteInput.trim()) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/crm/accounts/${accountId}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: noteInput }),
      });
      if (!res.ok) throw new Error(await readErrorMessage(res, "Unable to save note."));
      setNoteInput("");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save note.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function removeNote(noteId: string) {
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/crm/accounts/${accountId}/notes/${noteId}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error(await readErrorMessage(res, "Unable to delete note."));
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to delete note.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function addRelationship(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/crm/accounts/${accountId}/relationships`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          relationshipType: relType,
          notes: relNotes || null,
        }),
      });
      if (!res.ok) {
        throw new Error(await readErrorMessage(res, "Unable to add relationship."));
      }
      setRelNotes("");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to add relationship.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function removeRelationship(relationshipId: string) {
    setIsSubmitting(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/crm/accounts/${accountId}/relationships/${relationshipId}`,
        { method: "DELETE" },
      );
      if (!res.ok) {
        throw new Error(await readErrorMessage(res, "Unable to remove relationship."));
      }
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to remove relationship.");
    } finally {
      setIsSubmitting(false);
    }
  }

  if (isLoading) {
    return (
      <p className="py-3 text-center text-xs text-text-muted">
        Loading contacts, notes, and relationships…
      </p>
    );
  }

  return (
    <div className="space-y-5 border-t border-soft-grey pt-4">
      {error && (
        <p role="alert" className="rounded-lg border border-red-400/20 bg-red-400/10 p-2.5 text-xs text-red-200">
          {error}
        </p>
      )}

      {/* Relationships */}
      <section className="space-y-2">
        <h3 className="text-sm font-semibold text-text-primary">Relationships</h3>
        <div className="flex flex-wrap gap-2">
          {relationships.length ? (
            relationships.map((rel) => (
              <div
                key={rel.id}
                className="flex items-center gap-2 rounded-lg border border-soft-grey bg-charcoal/40 px-3 py-1.5 text-xs"
              >
                <Badge variant="gold">
                  {RELATIONSHIP_LABELS[rel.relationshipType] ?? rel.relationshipType}
                </Badge>
                {rel.notes && <span className="text-text-secondary">{rel.notes}</span>}
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => void removeRelationship(rel.id)}
                  className="text-text-muted hover:text-red-300"
                  aria-label="Remove relationship"
                >
                  ×
                </button>
              </div>
            ))
          ) : (
            <p className="text-xs text-text-muted">No relationships assigned.</p>
          )}
        </div>
        <form onSubmit={addRelationship} className="grid gap-2 pt-1 sm:grid-cols-[12rem_1fr_auto] sm:items-end">
          <SelectField
            label="Add relationship"
            value={relType}
            onChange={setRelType}
            options={Object.entries(RELATIONSHIP_LABELS).map(([value, label]) => ({
              value,
              label,
            }))}
          />
          <FormInput
            label="Relationship note"
            placeholder="Optional context..."
            value={relNotes}
            onChange={(e) => setRelNotes(e.currentTarget.value)}
          />
          <Button type="submit" size="sm" variant="outline" disabled={isSubmitting}>
            Add
          </Button>
        </form>
      </section>

      {/* Contacts */}
      <section className="space-y-3 border-t border-soft-grey pt-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-text-primary">
            Contacts ({contacts.length})
          </h3>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setShowContactForm((v) => !v)}
          >
            {showContactForm ? "Cancel" : "Add contact"}
          </Button>
        </div>

        {showContactForm && (
          <form onSubmit={addContact} className="space-y-3 rounded-lg border border-soft-grey bg-charcoal/40 p-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <FormInput
                label="First name"
                required
                value={contactDraft.firstName}
                onChange={(e) =>
                  setContactDraft({ ...contactDraft, firstName: e.currentTarget.value })
                }
              />
              <FormInput
                label="Last name"
                value={contactDraft.lastName}
                onChange={(e) =>
                  setContactDraft({ ...contactDraft, lastName: e.currentTarget.value })
                }
              />
              <FormInput
                label="Job title"
                value={contactDraft.jobTitle}
                onChange={(e) =>
                  setContactDraft({ ...contactDraft, jobTitle: e.currentTarget.value })
                }
              />
              <FormInput
                label="Email"
                type="email"
                value={contactDraft.email}
                onChange={(e) =>
                  setContactDraft({ ...contactDraft, email: e.currentTarget.value })
                }
              />
              <FormInput
                label="Telephone"
                value={contactDraft.telephone}
                onChange={(e) =>
                  setContactDraft({ ...contactDraft, telephone: e.currentTarget.value })
                }
              />
              <label className="flex items-center gap-2 pt-5 text-xs text-text-secondary">
                <input
                  type="checkbox"
                  checked={contactDraft.isPrimary}
                  onChange={(e) =>
                    setContactDraft({
                      ...contactDraft,
                      isPrimary: e.currentTarget.checked,
                    })
                  }
                />
                Primary contact
              </label>
            </div>
            <div className="flex justify-end">
              <Button type="submit" size="sm" variant="gold" disabled={isSubmitting}>
                Save contact
              </Button>
            </div>
          </form>
        )}

        {contacts.length ? (
          <div className="space-y-2">
            {contacts.map((contact) => (
              <div
                key={contact.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-soft-grey bg-charcoal/30 p-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-text-primary">
                      {contact.firstName} {contact.lastName ?? ""}
                    </span>
                    {contact.isPrimary && <Badge variant="success">Primary</Badge>}
                  </div>
                  <p className="mt-0.5 text-text-secondary">
                    {[contact.jobTitle, contact.email, contact.telephone]
                      .filter(Boolean)
                      .join(" · ") || "No additional details"}
                  </p>
                </div>
                <div className="flex gap-2">
                  {!contact.isPrimary && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={isSubmitting}
                      onClick={() => void makePrimary(contact.id)}
                    >
                      Set primary
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={isSubmitting}
                    onClick={() => void removeContact(contact.id)}
                  >
                    Remove
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-text-muted">No contacts recorded yet.</p>
        )}
      </section>

      {/* Notes */}
      <section className="space-y-3 border-t border-soft-grey pt-4">
        <h3 className="text-sm font-semibold text-text-primary">
          Notes ({notes.length})
        </h3>
        <form onSubmit={addNote} className="space-y-2">
          <TextAreaField
            label="Add a note"
            rows={2}
            value={noteInput}
            onChange={setNoteInput}
          />
          <div className="flex justify-end">
            <Button type="submit" size="sm" variant="outline" disabled={isSubmitting || !noteInput.trim()}>
              Save note
            </Button>
          </div>
        </form>
        {notes.length ? (
          <div className="space-y-2">
            {notes.map((entry) => (
              <div
                key={entry.id}
                className="flex items-start justify-between gap-3 rounded-lg border border-soft-grey bg-charcoal/30 p-3 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <p className="whitespace-pre-wrap text-text-primary">{entry.note}</p>
                  <p className="mt-1 text-[11px] text-text-muted">
                    {formatDate(entry.createdAt)}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={isSubmitting}
                  onClick={() => void removeNote(entry.id)}
                >
                  Delete
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-text-muted">No notes yet.</p>
        )}
      </section>
    </div>
  );
}
