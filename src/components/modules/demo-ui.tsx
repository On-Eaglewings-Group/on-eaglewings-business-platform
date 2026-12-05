"use client";

import { useEffect, useId, type ReactNode } from "react";
import { AppShell } from "@/components/shell/layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

export function ModulePage({
  title,
  description,
  href,
  action,
  isDemo = true,
  children,
}: {
  title: string;
  description: string;
  href: string;
  action?: ReactNode;
  isDemo?: boolean;
  children: ReactNode;
}) {
  return (
    <AppShell
      breadcrumbs={[
        { label: "Overview", href: "/overview" },
        { label: title, href },
      ]}
    >
      <div className="space-y-6">
        <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-text-primary">{title}</h1>
            <p className="mt-1 text-sm text-text-secondary">{description}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {isDemo && <Badge variant="gold">Demo data · local only</Badge>}
            {action}
          </div>
        </header>
        {children}
      </div>
    </AppShell>
  );
}

export function DemoModal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="demo-modal-title"
        className="my-auto max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-soft-grey bg-panel-bg shadow-2xl"
      >
        <div className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-soft-grey bg-panel-bg px-5 py-4">
          <h2 id="demo-modal-title" className="text-lg font-semibold text-text-primary">
            {title}
          </h2>
          <Button type="button" variant="ghost" size="sm" onClick={onClose} aria-label="Close dialog">
            Close
          </Button>
        </div>
        <div className="p-5">{children}</div>
      </section>
    </div>
  );
}

export function SelectField({
  label,
  value,
  onChange,
  options,
  required = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { label: string; value: string }[];
  required?: boolean;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-text-secondary">
        {label}
      </label>
      <select
        id={id}
        required={required}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        className="block min-h-10 w-full rounded-lg border border-soft-grey bg-panel-bg px-3 py-2 text-sm text-text-primary outline-none transition focus:border-champagne-gold focus:ring-2 focus:ring-champagne-gold/20"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
    </div>
  );
}

export function TextAreaField({
  label,
  value,
  onChange,
  required = false,
  rows = 3,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  rows?: number;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-text-secondary">
        {label}
      </label>
      <textarea
        id={id}
        required={required}
        rows={rows}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        className="block w-full resize-y rounded-lg border border-soft-grey bg-panel-bg px-3 py-2 text-sm text-text-primary outline-none transition placeholder:text-text-muted focus:border-champagne-gold focus:ring-2 focus:ring-champagne-gold/20"
      />
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <Card className="flex min-h-52 flex-col items-center justify-center px-6 py-10 text-center">
      <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-full border border-champagne-gold/20 bg-champagne-gold/10 text-champagne-gold">
        <span aria-hidden="true">+</span>
      </div>
      <h2 className="text-base font-semibold text-text-primary">{title}</h2>
      <p className="mt-2 max-w-md text-sm text-text-secondary">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </Card>
  );
}

export function Feedback({
  message,
  temporary = true,
}: {
  message: string;
  temporary?: boolean;
}) {
  if (!message) return null;
  return (
    <div
      role="status"
      className="rounded-lg border border-emerald-400/20 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-200"
    >
      {message}
      {temporary ? " Changes are temporary and have not been saved to a server." : ""}
    </div>
  );
}

export const FormInput = Input;
