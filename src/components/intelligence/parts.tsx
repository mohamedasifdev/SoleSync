import { ArrowRight, CheckCircle2, CircleDashed, FlaskConical, Info, TriangleAlert } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Filters } from "@/components/purchases/Shell";
import { SubNav } from "@/components/inventory/layout";
import { cn } from "@/lib/cn";
import type { State } from "@/lib/intelligence/engine";
import type { AlertView } from "@/lib/intelligence/alerts";
import type { Plan } from "@/lib/intelligence/plan";
import { riskText, type RISK_TEXT, stateLabel } from "@/lib/intelligence/views";
import { formatDate } from "@/lib/purchases/constants";
import { AlertButtons } from "./actions";

/** Server-rendered pieces of the Retail Intelligence pages. */

export function IntelTabs({ slug, current, alerts }: { slug: string; current: string; alerts?: number }) {
  const at = (key: string, label: string) => ({ key, label, href: `/w/${slug}/intelligence${key === "overview" ? "" : `/${key}`}` });
  return (
    <SubNav
      label="Retail intelligence sections"
      current={current}
      items={[at("overview", "Overview"), at("demand", "Demand"), at("restock", "Restock"), at("sizes", "Sizes & colours"), at("slow-stock", "Slow stock"), at("returns", "Returns"), at("branches", "Branches"), at("alerts", alerts ? `Alerts (${alerts})` : "Alerts"), at("accuracy", "Data & accuracy")]}
    />
  );
}

const TONES = { evaluated: { Icon: CheckCircle2, className: "bg-mint-100 text-forest-800" }, forecast: { Icon: FlaskConical, className: "bg-mint-50 text-forest-800 ring-1 ring-line" }, basic: { Icon: CircleDashed, className: "bg-warning-soft text-ink" }, none: { Icon: Info, className: "bg-canvas text-ink-soft ring-1 ring-line" } } as const;
export function StateBadge({ state }: { state: State }) {
  const { Icon, className } = TONES[state];
  return (
    <span className={cn("inline-flex h-6 items-center gap-1 rounded-md px-2 text-xs font-semibold whitespace-nowrap", className)}>
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      {stateLabel(state)}
    </span>
  );
}
export function RiskBadge({ risk, stock = 0 }: { risk: keyof typeof RISK_TEXT; stock?: number }) {
  return (
    <span className={cn("inline-flex h-6 items-center gap-1 rounded-md px-2 text-xs font-semibold whitespace-nowrap", risk === "out" || risk === "high" ? "bg-critical-soft text-critical" : risk === "medium" ? "bg-warning-soft text-ink" : "bg-mint-100 text-forest-800")}>
      {(risk === "out" || risk === "high") && <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />}
      {riskText(risk, stock)}
    </span>
  );
}

export type Figure = { key: string; label: string; value: string; note?: ReactNode; href?: string };
/** Headline figures, each with one line that says how sure or what of. */
export function Figures({ items }: { items: Figure[] }) {
  return (
    <dl className={cn("card grid grid-cols-2 overflow-hidden", items.length >= 6 ? "md:grid-cols-3" : items.length === 3 ? "sm:grid-cols-3" : "md:grid-cols-4", items.length === 5 && "lg:grid-cols-5")}>
      {items.map((m) => (
        <div key={m.key} className="relative -ms-px -mt-px min-w-0 border-s border-t border-line px-4 py-3.5 sm:px-5">
          <dt className="text-sm text-muted">
            {m.href ? (
              <Link href={m.href} className="underline-offset-2 after:absolute after:inset-0 hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-mint-500">
                {m.label}
              </Link>
            ) : (
              m.label
            )}
          </dt>
          <dd className="mt-1 text-lg font-bold break-words text-ink tabular-nums sm:text-xl">{m.value}</dd>
          {m.note && <dd className="mt-0.5 text-xs text-muted">{m.note}</dd>}
        </div>
      ))}
    </dl>
  );
}

export function Panel({ title, note, action, children, className, id }: { title: string; note?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} aria-labelledby={`${id ?? title.replace(/\W+/g, "-").toLowerCase()}-title`} className={cn("card min-w-0 p-5 sm:p-6", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={`${id ?? title.replace(/\W+/g, "-").toLowerCase()}-title`} className="text-base font-bold text-ink">
          {title}
        </h2>
        {action}
      </div>
      {note && <div className="mt-0.5 text-sm text-muted">{note}</div>}
      <div className="mt-4">{children}</div>
    </section>
  );
}
export function More({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1 rounded-md text-sm font-semibold text-forest-800 hover:underline focus-visible:outline-2 focus-visible:outline-mint-500">
      {children}
      <ArrowRight className="size-4" aria-hidden="true" />
    </Link>
  );
}

/** Which records the forecast rests on, and what it does not know yet. */
export function FreshLine({ plan }: { plan: Plan }) {
  const { run, stale, why, waiting } = plan.fresh;
  if (!run) return null;
  const when = run.startedAt.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: plan.timeZone });
  return (
    <div className="mt-4 text-sm text-muted">
      <p>
        <strong className="font-semibold text-ink">{plan.branchLabel}</strong>. Forecast calculated {when}, from sales up to {formatDate(run.to)}. Stock and orders are as of now.
      </p>
      {(stale || waiting > 0) && (
        <p className="mt-2 flex items-start gap-2 rounded-xl bg-warning-soft px-4 py-2.5 text-ink">
          <Info className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          <span>{[...why, ...(waiting ? [`${waiting} offline ${waiting === 1 ? "bill is" : "bills are"} waiting to be recorded. ${waiting === 1 ? "Its" : "Their"} pairs are taken off the stock here, and join the forecast once recorded.`] : [])].join(" ")}</span>
        </p>
      )}
    </div>
  );
}

export type Choices = { categories: { value: string; label: string }[]; brands: { value: string; label: string }[] };
export function PlanFilters({ action, plan, choices, q, search = true, hidden }: { action: string; plan: Plan; choices: Choices; q: Record<string, string | undefined>; search?: boolean; hidden?: Record<string, string> }) {
  const all = (label: string, list: { value: string; label: string }[]) => [{ value: "", label }, ...list];
  return (
    <Filters
      action={action}
      q={search ? q.q : undefined}
      placeholder="Product name or article"
      hidden={hidden}
      selects={[
        ...(plan.branches.length > 1 ? [{ name: "branch", label: "Branch", value: plan.branch?.id ?? "", options: all(plan.whole || plan.branch ? "All branches" : "Your branches", plan.branches.map((b) => ({ value: b.id, label: b.name }))) }] : []),
        ...(choices.categories.length ? [{ name: "category", label: "Category", value: q.category ?? "", options: all("All categories", choices.categories) }] : []),
        ...(choices.brands.length ? [{ name: "brand", label: "Brand", value: q.brand ?? "", options: all("All brands", choices.brands) }] : []),
      ]}
    />
  );
}

export const SEVERITY = { high: "High", medium: "Medium", low: "Low" } as const;
export function AlertItem({ slug, a, kind, basis, compact }: { slug: string; a: AlertView; kind: string; basis: string; compact?: boolean }) {
  return (
    <li className="px-5 py-4 sm:px-6">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
        <span className={cn("inline-flex h-6 items-center gap-1 rounded-md px-2 font-semibold", a.severity === "high" ? "bg-critical-soft text-critical" : a.severity === "medium" ? "bg-warning-soft text-ink" : "bg-mint-50 text-ink-soft ring-1 ring-line")}>
          {a.severity === "high" && <TriangleAlert className="size-3.5" aria-hidden="true" />}
          {SEVERITY[a.severity]}
        </span>
        <span className="font-semibold text-ink-soft">{kind}</span>
        <span>{a.branch}</span>
        {!compact && <span>{a.period}</span>}
      </div>
      <p className="mt-1.5 font-semibold text-ink">
        {a.productId ? (
          <Link href={`/w/${slug}/intelligence/products/${a.productId}`} className="underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-mint-500">
            {a.title}
          </Link>
        ) : (
          a.title
        )}
      </p>
      <p className="mt-0.5 max-w-3xl text-sm text-ink-soft">{a.why}</p>
      {!compact && (
        <>
          <p className="mt-1 text-sm font-semibold text-forest-800">{a.action}</p>
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
            <p className="text-xs text-muted">
              {basis}. Records up to {new Date(a.dataAsOf).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}, first noticed {new Date(a.firstSeen).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}.
              {a.statusBy && ` ${{ acknowledged: "Seen", dismissed: "Dismissed", resolved: "Done", open: "", cleared: "" }[a.status]} by ${a.statusBy}.`}
            </p>
            <AlertButtons slug={slug} id={a.id} status={a.status} />
          </div>
        </>
      )}
    </li>
  );
}
