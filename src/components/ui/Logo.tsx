import Link from "next/link";
import { cn } from "@/lib/cn";

type LogoProps = {
  className?: string;
  /** Use light text when placed on a dark forest surface. */
  inverted?: boolean;
};

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className={cn("size-8", className)}>
      <rect width="32" height="32" rx="9" fill="var(--color-forest-900)" />
      {/* Two offset sole strokes forming an "S" */}
      <path
        d="M21.5 10.5h-7.25a3.25 3.25 0 0 0 0 6.5h3.5a3.25 3.25 0 0 1 0 6.5H10.5"
        fill="none"
        stroke="var(--color-mint-400)"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Logo({ className, inverted = false }: LogoProps) {
  return (
    <Link
      href="#home"
      aria-label="SoleSync home"
      className={cn("inline-flex items-center gap-2 rounded-lg", className)}
    >
      <LogoMark />
      <span
        className={cn(
          "text-lg font-bold tracking-tight",
          inverted ? "text-white" : "text-ink",
        )}
      >
        Sole<span className={inverted ? "text-mint-400" : "text-mint-600"}>Sync</span>
      </span>
    </Link>
  );
}
