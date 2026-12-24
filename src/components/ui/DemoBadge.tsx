import { FlaskConical } from "lucide-react";
import { cn } from "@/lib/cn";

export function DemoBadge({ className, label = "Demo data" }: { className?: string; label?: string }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full whitespace-nowrap bg-warning-soft px-2 py-1 text-xs font-semibold text-warning",
        className,
      )}
    >
      <FlaskConical className="size-3.5" aria-hidden="true" />
      {label}
    </span>
  );
}
