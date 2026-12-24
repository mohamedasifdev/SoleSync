import {
  ArrowUpRight,
  Building2,
  Clock3,
  Package,
  PackagePlus,
  ReceiptText,
  RotateCcw,
  Search,
  Sparkles,
  UserPlus,
  Users,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import type { Metric, MetricSource, QuickAction, QuickActionIcon, TeamSummary } from "@/lib/dashboard/data";
import { describeActivity, formatActivityTime } from "@/lib/rbac/audit-text";
import { cityLine } from "@/lib/shop/branding";
import type { AuditRow, BranchRow } from "@/lib/rbac/branches";
import { StatusBadge } from "../ui";

// ---------------------------------------------------------------------------
// Frame
// ---------------------------------------------------------------------------

export function Panel({
  id,
  title,
  meta,
  action,
  className,
  children,
}: {
  id: string;
  title: string;
  meta?: ReactNode;
  action?: { label: string; href: string };
  className?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={`${id}-title`} className={cn("card flex min-w-0 flex-col p-5 sm:p-6", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={`${id}-title`} className="text-base font-bold text-ink">
          {title}
        </h2>
        {meta && <p className="text-xs text-muted">{meta}</p>}
        {action && (
          <Link
            href={action.href}
            className="inline-flex items-center gap-1 rounded-md text-sm font-semibold text-forest-800 hover:text-forest-950 hover:underline focus-visible:outline-2 focus-visible:outline-mint-500"
          >
            {action.label}
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Link>
        )}
      </div>
      <div className="mt-4 flex flex-1 flex-col">{children}</div>
    </section>
  );
}

export const MODULE_NAME: Record<MetricSource, string> = { billing: "Billing / POS", inventory: "Inventory" };

/** For data that only exists once a later module is built. States it plainly; never shows sample data. */
export function EmptyState({ icon: Icon, title, children, needs }: { icon: LucideIcon; title: string; children: ReactNode; needs?: MetricSource }) {
  return (
    <div className="flex flex-1 flex-col items-start gap-3 rounded-2xl bg-mint-50 p-4">
      <span className="flex size-9 items-center justify-center rounded-xl bg-white text-forest-800 ring-1 ring-line">
        <Icon className="size-4" aria-hidden="true" />
      </span>
      <div>
        <p className="text-sm font-semibold text-ink">{title}</p>
        <p className="mt-1 text-sm text-muted">{children}</p>
      </div>
      {needs && <NeedsModule source={needs} />}
    </div>
  );
}

function NeedsModule({ source }: { source: MetricSource }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 text-xs font-medium text-ink-soft ring-1 ring-line">
      <Clock3 className="size-3.5 text-muted" aria-hidden="true" />
      Starts with {MODULE_NAME[source]}, not available yet
    </span>
  );
}

// ---------------------------------------------------------------------------
// Headline figures
// ---------------------------------------------------------------------------

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
const count = new Intl.NumberFormat("en-IN");

/** One strip of headline figures. A figure without data reads "Not tracked yet", never 0. */
export function MetricStrip({ metrics, scope }: { metrics: Metric[]; scope: string }) {
  const pending = metrics.filter((m) => m.value === null);
  return (
    <section aria-labelledby="metrics-title" className="card overflow-hidden">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 pt-5 sm:px-6">
        <h2 id="metrics-title" className="text-base font-bold text-ink">
          At a glance
        </h2>
        <p className="text-xs text-muted">{scope}</p>
      </div>
      <dl className="mt-3 flex flex-wrap">
        {metrics.map((m) => (
          <div key={m.key} className="-ms-px -mt-px min-w-0 grow basis-1/2 border-s border-t border-line px-5 py-4 sm:basis-1/3 sm:px-6 lg:basis-0">
            <dt className="text-sm text-muted">{m.label}</dt>
            <dd className="mt-1">
              {m.value === null ? (
                <>
                  <span className="block text-2xl font-bold text-ink/25" aria-hidden="true">
                    —
                  </span>
                  <span className="sr-only">Not tracked yet</span>
                </>
              ) : (
                <span className="block text-2xl font-bold text-ink tabular-nums">{m.format === "inr" ? inr.format(m.value) : count.format(m.value)}</span>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {pending.length > 0 && (
        <p className="flex items-start gap-2 border-t border-line bg-mint-50/60 px-5 py-3 text-xs text-ink-soft sm:px-6">
          <Clock3 className="mt-px size-3.5 shrink-0 text-muted" aria-hidden="true" />
          {sourceSentence(pending)}
        </p>
      )}
    </section>
  );
}

function sourceSentence(pending: Metric[]) {
  const sources = [...new Set(pending.map((m) => m.source))].map((s) => MODULE_NAME[s]);
  const list = sources.length > 1 ? `${sources.slice(0, -1).join(", ")} and ${sources.at(-1)}` : sources[0];
  return `These figures start once ${list} ${sources.length > 1 ? "are" : "is"} available. Nothing is estimated in the meantime.`;
}

// ---------------------------------------------------------------------------
// Sales
// ---------------------------------------------------------------------------

/** The chart's frame with real dates and no line: there are no sales to draw yet. */
export function SalesChartEmpty({ days }: { days: string[] }) {
  return (
    <div className="relative flex-1">
      <div className="relative h-48 sm:h-56" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="absolute inset-x-0 border-t border-dashed border-line" style={{ top: `${(i / 3) * 100}%` }} />
        ))}
        <div className="absolute inset-0 flex items-center justify-center px-4">
          <div className="max-w-sm rounded-2xl bg-white/95 p-4 text-center ring-1 ring-line">
            <p className="text-sm font-semibold text-ink">No sales recorded yet</p>
            <p className="mt-1 text-sm text-muted">Daily sales will be drawn here from your bills once Billing / POS is available.</p>
          </div>
        </div>
      </div>
      <ol className="mt-2 grid text-center text-[11px] text-muted" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
        {days.map((d, i) => (
          <li key={d} className={cn(i % 2 === 1 && "max-sm:invisible")}>
            {d}
          </li>
        ))}
      </ol>
      <p className="sr-only">Sales chart for the last {days.length} days. No sales have been recorded yet.</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Quick actions
// ---------------------------------------------------------------------------

const ACTION_ICONS: Record<QuickActionIcon, LucideIcon> = {
  bill: ReceiptText,
  return: RotateCcw,
  product: PackagePlus,
  stock: Search,
  invite: UserPlus,
  branch: Building2,
  team: Users,
  reports: Package,
};

export function QuickActions({ actions }: { actions: QuickAction[] }) {
  return (
    <ul className="grid gap-2">
      {actions.map((a) => {
        const Icon = ACTION_ICONS[a.icon];
        const inner = (
          <>
            <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-xl", a.href ? "bg-forest-900 text-white" : "bg-white text-muted ring-1 ring-line")}>
              <Icon className="size-4" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1 text-sm font-semibold">{a.label}</span>
            {a.href ? (
              <ArrowUpRight className="size-4 text-forest-800" aria-hidden="true" />
            ) : (
              <span className="rounded-md bg-white px-1.5 py-0.5 text-[11px] font-medium text-muted ring-1 ring-line">Soon</span>
            )}
          </>
        );
        return (
          <li key={a.key}>
            {a.href ? (
              <Link
                href={a.href}
                className="flex min-h-12 items-center gap-3 rounded-2xl bg-mint-50 p-2 pe-3 text-ink transition-colors hover:bg-mint-100 focus-visible:outline-2 focus-visible:outline-mint-500"
              >
                {inner}
              </Link>
            ) : (
              <div className="flex min-h-12 items-center gap-3 rounded-2xl p-2 pe-3 text-ink-soft ring-1 ring-line ring-inset" aria-label={`${a.label}: not available yet`} role="group">
                {inner}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Branches
// ---------------------------------------------------------------------------

export function BranchTable({ branches }: { branches: BranchRow[] }) {
  if (branches.length === 0) {
    return (
      <EmptyState icon={Building2} title="No branches to show">
        You are not assigned to an active branch.
      </EmptyState>
    );
  }
  return (
    <div className="relative -mx-5 overflow-x-auto sm:-mx-6">
      <table className="w-full min-w-[34rem] text-sm">
        <caption className="sr-only">Branches with location, team size, status and today&apos;s sales</caption>
        <thead>
          <tr className="border-b border-line text-left text-xs text-muted">
            <th scope="col" className="py-2 ps-5 pe-3 font-medium sm:ps-6">
              Branch
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Location
            </th>
            <th scope="col" className="px-3 py-2 text-right font-medium">
              Team
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Status
            </th>
            <th scope="col" className="py-2 ps-3 pe-5 text-right font-medium sm:pe-6">
              Today&apos;s sales
            </th>
          </tr>
        </thead>
        <tbody>
          {branches.map((b) => (
            <tr key={b.id} className="border-b border-line/70 last:border-0">
              <th scope="row" className="py-3 ps-5 pe-3 text-left font-normal sm:ps-6">
                <span className="block font-semibold text-ink">{b.name}</span>
                <span className="block text-xs text-muted">
                  {b.code}
                  {b.isMain ? ", main branch" : ""}
                </span>
              </th>
              <td className="px-3 py-3 text-ink-soft">{cityLine(b.address.city, b.address.district) || "Not set"}</td>
              <td className="px-3 py-3 text-right text-ink tabular-nums">{b.memberCount}</td>
              <td className="px-3 py-3">
                <StatusBadge status={b.status} />
              </td>
              <td className="py-3 ps-3 pe-5 text-right sm:pe-6">
                <span className="text-ink/30" aria-hidden="true">
                  —
                </span>
                <span className="sr-only">Not tracked yet</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Team and activity
// ---------------------------------------------------------------------------

export function TeamSummaryView({ team }: { team: TeamSummary }) {
  const rows: { label: string; n: number }[] = [
    { label: "Shop owners", n: team.byRole.owner },
    { label: "Branch managers", n: team.byRole.manager },
    { label: "Cashiers / staff", n: team.byRole.staff },
  ];
  return (
    <div>
      <p className="flex items-baseline gap-2">
        <span className="text-3xl font-bold text-ink tabular-nums">{team.active}</span>
        <span className="text-sm text-muted">active {team.active === 1 ? "member" : "members"}</span>
      </p>
      <dl className="mt-3 space-y-1.5 text-sm">
        {rows.map((r) => (
          <div key={r.label} className="flex justify-between gap-4">
            <dt className="text-ink-soft">{r.label}</dt>
            <dd className="font-semibold text-ink tabular-nums">{r.n}</dd>
          </div>
        ))}
        {team.pendingInvitations !== null && (
          <div className="flex justify-between gap-4 border-t border-line pt-1.5">
            <dt className="text-ink-soft">Invitations waiting</dt>
            <dd className="font-semibold text-ink tabular-nums">{team.pendingInvitations}</dd>
          </div>
        )}
        {team.deactivated > 0 && (
          <div className="flex justify-between gap-4">
            <dt className="text-ink-soft">Deactivated</dt>
            <dd className="font-semibold text-ink tabular-nums">{team.deactivated}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}

export function ActivityList({ rows, timeZone, empty }: { rows: AuditRow[]; timeZone: string; empty: string }) {
  if (rows.length === 0) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <ol className="space-y-3">
      {rows.map((a) => (
        <li key={a.id} className="text-sm">
          <p className="text-ink">
            <span className="font-semibold">{a.actor}</span> {describeActivity(a)}
          </p>
          <p className="text-xs text-muted">
            <time dateTime={a.at}>{formatActivityTime(a.at, timeZone)}</time>
          </p>
        </li>
      ))}
    </ol>
  );
}

// ---------------------------------------------------------------------------
// AI insights
// ---------------------------------------------------------------------------

export function InsightsPreview() {
  return (
    <section aria-labelledby="insights-title" className="card flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:p-6">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-forest-900 text-mint-300">
        <Sparkles className="size-5" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 id="insights-title" className="text-base font-bold text-ink">
          AI insights
        </h2>
        <p className="mt-1 max-w-3xl text-sm text-muted">
          Insights such as which sizes to reorder need a few weeks of real sales and stock history. They will appear here after Billing / POS and Inventory have been in use, and
          will be based only on your shop&apos;s own data.
        </p>
      </div>
      <span className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-full bg-mint-50 px-2.5 py-1 text-xs font-medium text-ink-soft ring-1 ring-line sm:self-center">
        <Clock3 className="size-3.5 text-muted" aria-hidden="true" />
        Not available yet
      </span>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

export function PanelSkeleton({ className, lines = 3 }: { className?: string; lines?: number }) {
  return (
    <div className={cn("card p-5 sm:p-6", className)} aria-hidden="true">
      <div className="h-4 w-32 animate-pulse rounded bg-mint-100" />
      <div className="mt-5 space-y-3">
        {Array.from({ length: lines }, (_, i) => (
          <div key={i} className="h-3.5 animate-pulse rounded bg-mint-50" style={{ width: `${90 - i * 14}%` }} />
        ))}
      </div>
    </div>
  );
}
