"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FormInput, Feedback, ModulePage, SelectField } from "@/components/modules/demo-ui";

type Preferences = {
  density: "Comfortable" | "Compact";
  timezone: string;
  language: string;
};

const PREFS_STORAGE_KEY = "oeg_office_preferences";
const DEFAULT_PREFS: Preferences = {
  density: "Comfortable",
  timezone: "Europe/London",
  language: "en-GB",
};

export default function SettingsPage() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [organizationName, setOrganizationName] = useState<string | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [prefs, setPrefs] = useState<Preferences>(DEFAULT_PREFS);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    let active = true;
    fetch("/api/settings", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as {
            error?: string;
          } | null;
          throw new Error(body?.error || "Unable to load profile.");
        }
        return res.json() as Promise<{
          user: { name: string; email: string; emailVerified: boolean };
          activeOrganization: { id: string; name: string | null } | null;
        }>;
      })
      .then((data) => {
        if (!active) return;
        try {
          const saved = window.localStorage.getItem(PREFS_STORAGE_KEY);
          if (saved) {
            setPrefs({
              ...DEFAULT_PREFS,
              ...(JSON.parse(saved) as Partial<Preferences>),
            });
          }
        } catch {
          // Ignore invalid local preferences
        }
        setName(data.user.name);
        setEmail(data.user.email);
        setEmailVerified(data.user.emailVerified);
        setOrganizationName(data.activeOrganization?.name ?? null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Unable to load profile.");
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsSaving(true);
    setError(null);
    setFeedback("");

    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(body?.error || "Unable to update profile.");
      }

      try {
        window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
      } catch {
        // Ignore storage write errors
      }
      setFeedback("Profile and display preferences saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save settings.");
    } finally {
      setIsSaving(false);
    }
  }

  const spacing = prefs.density === "Compact" ? "space-y-4" : "space-y-6";

  return (
    <ModulePage
      title="Settings"
      href="/settings"
      description="Manage your authenticated profile and workspace display preferences."
      isDemo={false}
    >
      <Feedback message={feedback} temporary={false} />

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
          Loading account settings…
        </Card>
      ) : (
        <form onSubmit={saveSettings} className={spacing}>
          <Card className="p-5 sm:p-6">
            <div className="mb-5">
              <h2 className="font-semibold text-text-primary">Account profile</h2>
              <p className="mt-1 text-sm text-text-secondary">
                Updates your Better Auth user profile.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormInput
                label="Display name"
                required
                maxLength={120}
                value={name}
                onChange={(event) => setName(event.currentTarget.value)}
              />
              <FormInput
                label="Email address"
                type="email"
                value={email}
                disabled
              />
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Badge variant={emailVerified ? "success" : "info"}>
                {emailVerified ? "Email verified" : "Authenticated user"}
              </Badge>
              {organizationName && (
                <Badge variant="gold">Organization · {organizationName}</Badge>
              )}
            </div>
          </Card>

          <Card className="p-5 sm:p-6">
            <div className="mb-5">
              <h2 className="font-semibold text-text-primary">
                Workspace preferences
              </h2>
              <p className="mt-1 text-sm text-text-secondary">
                Stored locally in this browser for display density and formatting.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <SelectField
                label="Display density"
                value={prefs.density}
                onChange={(density) =>
                  setPrefs({
                    ...prefs,
                    density: density as Preferences["density"],
                  })
                }
                options={[
                  { label: "Comfortable", value: "Comfortable" },
                  { label: "Compact", value: "Compact" },
                ]}
              />
              <SelectField
                label="Timezone"
                value={prefs.timezone}
                onChange={(timezone) => setPrefs({ ...prefs, timezone })}
                options={[
                  { label: "London (Europe/London)", value: "Europe/London" },
                  { label: "UTC", value: "UTC" },
                  { label: "Nairobi (Africa/Nairobi)", value: "Africa/Nairobi" },
                ]}
              />
              <SelectField
                label="Language and format"
                value={prefs.language}
                onChange={(language) => setPrefs({ ...prefs, language })}
                options={[
                  { label: "English (United Kingdom)", value: "en-GB" },
                  { label: "English (United States)", value: "en-US" },
                ]}
              />
            </div>
          </Card>

          <div className="flex justify-end gap-3">
            <Button type="submit" variant="gold" isLoading={isSaving}>
              Save settings
            </Button>
          </div>
        </form>
      )}
    </ModulePage>
  );
}
