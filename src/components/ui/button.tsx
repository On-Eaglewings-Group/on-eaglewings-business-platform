import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "secondary" | "outline" | "ghost" | "gold";
  size?: "sm" | "md" | "lg";
  isLoading?: boolean;
}

export function Button({
  className,
  variant = "default",
  size = "md",
  isLoading = false,
  disabled,
  children,
  ...props
}: ButtonProps) {
  const baseStyles = "inline-flex items-center justify-center rounded font-medium transition-all disabled:opacity-50 disabled:pointer-events-none";

  const variants = {
    default: "bg-midnight-navy text-white hover:bg-[#1A2B48] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-midnight-navy focus-visible:ring-offset-2",
    secondary: "bg-charcoal text-white hover:bg-[#1E2436] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-charcoal focus-visible:ring-offset-2",
    outline:
      "border border-soft-grey bg-transparent text-text-primary hover:bg-soft-grey focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-midnight-navy",
    ghost:
      "bg-transparent text-text-secondary hover:bg-soft-grey hover:text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-midnight-navy",
    gold:
      "bg-champagne-gold text-midnight-navy hover:bg-[#B8975E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-champagne-gold focus-visible:ring-offset-2",
  };

  const sizes = {
    sm: "px-3 py-1.5 text-sm",
    md: "px-4 py-2 text-sm",
    lg: "px-6 py-3 text-base",
  };

  return (
    <button
      className={cn(baseStyles, variants[variant], sizes[size], className)}
      disabled={disabled || isLoading}
      {...props}
    >
      {isLoading && (
        <svg
          className="mr-2 h-4 w-4 animate-spin"
          xmlns="http://www.w3.org/2000/svg"
          fill="none"
          viewBox="0 0 24 24"
        >
          <circle
            className="opacity-25"
            cx="12"
            cy="12"
            r="10"
            stroke="currentColor"
            strokeWidth="4"
          ></circle>
          <path
            className="opacity-75"
            fill="currentColor"
            d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
          ></path>
        </svg>
      )}
      {children}
    </button>
  );
}