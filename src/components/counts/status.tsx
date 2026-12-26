import { cn } from "@/lib/cn";

const LOOK: Record<string, [string, string]> = {
  draft: ["Not started", "bg-white text-muted ring-line"],
  in_progress: ["Counting", "bg-mint-50 text-forest-800 ring-mint-200"],
  submitted: ["Waiting for approval", "bg-warning-soft text-warning ring-warning/30"],
  approved: ["Approved", "bg-forest-900 text-white ring-forest-900"],
  cancelled: ["Cancelled", "bg-white text-muted ring-line"],
};
export function CountStatus({ status }: { status: string }) {
  const [label, tone] = LOOK[status] ?? [status, ""];
  return <span className={cn("inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ring-1", tone)}>{label}</span>;
}
