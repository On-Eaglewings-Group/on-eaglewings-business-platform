import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: "default" | "success" | "warning" | "error" | "info" | "gold";
}

export function Badge({
  className,
  variant = "default",
  ...props
}: BadgeProps) {
  const baseStyles = "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium";

  const variants = {
    default: "border border-soft-grey bg-charcoal text-text-secondary",
    success: "border border-emerald-400/20 bg-emerald-400/10 text-emerald-300",
    warning: "border border-amber-400/20 bg-amber-400/10 text-amber-300",
    error: "border border-red-400/20 bg-red-400/10 text-red-300",
    info: "border border-sky-400/20 bg-sky-400/10 text-sky-300",
    gold: "border border-champagne-gold/30 bg-champagne-gold/15 text-champagne-gold",
  };

  return (
    <span
      className={cn(baseStyles, variants[variant], className)}
      {...props}
    />
  );
}