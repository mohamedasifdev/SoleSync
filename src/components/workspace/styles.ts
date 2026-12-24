import { cn } from "@/lib/cn";

/**
 * Shared class names for workspace buttons and inputs. Kept out of the
 * "use client" ui module so server components receive the strings
 * themselves (a client module's exports reach the server as references).
 */
export const smallButton =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-full px-3.5 text-sm font-semibold transition-colors disabled:pointer-events-none disabled:opacity-50";
export const primarySmall = cn(smallButton, "bg-forest-900 text-white hover:bg-forest-700");
export const secondarySmall = cn(smallButton, "bg-white text-forest-900 ring-1 ring-line hover:bg-mint-50");
export const dangerSmall = cn(smallButton, "text-critical hover:bg-critical-soft");

export const inputClass =
  "block h-11 w-full rounded-xl bg-white px-3.5 text-sm text-ink ring-1 ring-line placeholder:text-muted/70 focus:ring-2 focus:ring-mint-500 focus:outline-none aria-invalid:ring-critical";
