import Image from "next/image";
import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export interface AvatarProps extends HTMLAttributes<HTMLDivElement> {
  src?: string;
  alt?: string;
  size?: "sm" | "md" | "lg";
}

export function Avatar({
  className,
  src,
  alt,
  size = "md",
  ...props
}: AvatarProps) {
  const sizes = {
    sm: "w-8 h-8 text-xs",
    md: "w-10 h-10 text-sm",
    lg: "w-12 h-12 text-base",
  };

  return (
    <div
      className={cn(
        "relative flex-shrink-0 overflow-hidden rounded-full border border-soft-grey bg-champagne-gold/10 text-midnight-navy flex items-center justify-center font-medium",
        sizes[size],
        className
      )}
      {...props}
    >
      {src ? (
        <Image
          fill
          sizes="48px"
          src={src}
          alt={alt ?? "User"}
          className="w-full h-full object-cover"
        />
      ) : (
        <span>{getInitials(alt)}</span>
      )}
    </div>
  );
}

function getInitials(name?: string): string {
  if (!name) return "?";
  return name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}