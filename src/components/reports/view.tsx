import { ArrowDown, ArrowDownRight, ArrowUp, ArrowUpRight, Info, Minus, X } from "lucide-react";
import Link from "next/link";
import { FilterForm } from "@/components/inventory/FilterForm";
import { Swatch, Thumb } from "@/components/inventory/kit";
import { inputClass, secondarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";
import { SIZE_SYSTEMS } from "@/lib/inventory/constants";
import { HEATMAP_METRICS, viewsFor } from "@/lib/reports/catalog";
import { change, isNumber, show } from "@/lib/reports/format";
import { GRAINS, PERIODS } from "@/lib/reports/period";
import { QUERY_KEYS, type Filters, type ReportScope } from "@/lib/reports/scope";
import type { Metric, Report, Table } from "@/lib/reports/types";

/** Server-rendered pieces of a report page. */

const query = (f: Filters, more: Record<string, string> = {}) => {
  const q = new URLSearchParams();
  const all: Record<string, string | undefined> = { ...f, ...more };
  for (const k of [...QUERY_KEYS, "page", "saved"]) if (all[k]) q.set(k, all[k]!);
  return q.toString();
};
const url = (base: string, f: Filters, more: Record<string, string> = {}) => {
  const q = query(f, more);
  return q ? `${base}?${q}` : base;
};

export type Options = { categories: { value: string; label: string }[]; brands: { value: string; label: string }[]; suppliers: { value: string; label: string }[] };

const DAYS = [7, 30, 60, 90, 180];

export function ReportFilters({ s, base, options, saved }: { s: ReportScope; base: string; options: Options; saved?: string }) {
  const has = (k: (typeof s.def.filters)[number]) => s.def.filters.includes(k);
  const f = s.filters;
  const shown = new Set(["page", "sort", "dir"]);
  const field = (name: string, label: string, control: React.ReactNode, wide = false) => {
    shown.add(name);
    return (
      <label key={name} className={cn("min-w-0 text-xs text-muted", wide && "col-span-2")}>
        {label}
        {control}
      </label>
    );
  };
  const select = (name: keyof Filters, label: string, value: string, list: readonly { value: string; label: string }[]) =>
    field(
      name,
      label,
      // The key makes the box follow the address when a link changes it.
      <select key={value} name={name} defaultValue={value} className={cn(inputClass, "mt-0.5 h-10 pe-8 text-ink")}>
        {list.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>,
    );
  const date = (name: "from" | "to", label: string) => field(name, label, <input key={s.period[name]} type="date" name={name} defaultValue={s.period[name]} max={s.today} className={cn(inputClass, "mt-0.5 h-10 text-ink")} />);

  const controls = [
    ...(has("period") ? [select("period", "Period", f.period === "custom" ? "custom" : s.period.key, PERIODS)] : []),
    ...(has("period") && (s.period.key === "custom" || f.period === "custom") ? [date("from", "From"), date("to", "To")] : []),
    ...(has("days") ? [select("days", "Sales looked at", String(s.days), (DAYS.includes(s.days) ? DAYS : [...DAYS, s.days].sort((a, b) => a - b)).map((d) => ({ value: String(d), label: `Last ${d} days` })))] : []),
    ...(has("branch") && s.branches.length > 1 ? [select("branch", "Branch", s.branch?.id ?? "", [{ value: "", label: s.wholeShop || s.ctx.role === "owner" ? "All branches" : "Your branches" }, ...s.branches.map((b) => ({ value: b.id, label: b.name }))])] : []),
    ...(has("compare") ? [select("compare", "Compare with", f.compare === "none" ? "none" : "", [{ value: "", label: "Previous period" }, { value: "none", label: "Nothing" }])] : []),
    ...(has("grain") && s.view === "time" ? [select("grain", "Step", s.grain, GRAINS)] : []),
    ...(has("metric") && s.view === "heatmap" ? [select("metric", "Show", s.metric, HEATMAP_METRICS)] : []),
    ...(has("system") && s.view === "heatmap" ? [select("system", "Size system", s.system, [{ value: "", label: "Most sold" }, ...SIZE_SYSTEMS])] : []),
    ...(has("product") && options.categories.length ? [select("category", "Category", f.category ?? "", [{ value: "", label: "All categories" }, ...options.categories])] : []),
    ...(has("product") && options.brands.length ? [select("brand", "Brand", f.brand ?? "", [{ value: "", label: "All brands" }, ...options.brands])] : []),
    ...(has("supplier") && options.suppliers.length ? [select("supplier", "Supplier", f.supplier ?? "", [{ value: "", label: "All suppliers" }, ...options.suppliers])] : []),
    ...(has("product") ? [field("q", "Product or article", <input key={f.q ?? ""} type="search" name="q" defaultValue={f.q} maxLength={60} placeholder="Search" className={cn(inputClass, "mt-0.5 h-10 text-ink")} />)] : []),
  ];
  // Filters that have no box of their own here still travel with the form.
  const kept = QUERY_KEYS.filter((k) => !shown.has(k) && f[k] && !((k === "from" || k === "to") && s.period.key !== "custom"));
  if (!controls.length) return null;
  return (
    <>
      <FilterForm action={base} className="mt-5 grid grid-cols-2 items-end gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
        {kept.map((k) => (
          <input key={k} type="hidden" name={k} value={f[k]} />
        ))}
        {saved && <input type="hidden" name="saved" value={saved} />}
        {controls}
        <button type="submit" className={cn(secondarySmall, "h-10 justify-self-start")}>
          Apply
        </button>
      </FilterForm>
      {s.picked.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2" aria-label="Chosen from a report">
          {s.picked.map((p) => (
            <li key={p.name}>
              <Link href={url(base, { ...f, [p.name]: undefined })} className="inline-flex h-8 items-center gap-1.5 rounded-full bg-forest-900 ps-3 pe-2 text-xs font-semibold text-white hover:bg-forest-700 focus-visible:outline-2 focus-visible:outline-mint-500">
                {p.label}
                <X className="size-3.5" aria-hidden="true" />
                <span className="sr-only">Remove this filter</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function ViewTabs({ s, base }: { s: ReportScope; base: string }) {
  const views = viewsFor(s.def, (p) => s.ctx.permissions.has(p));
  if (views.length < 2) return null;
  return (
    <nav aria-label="Views" className="relative -mx-4 mt-5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
      <ul className="flex w-max gap-5 border-b border-line">
        {views.map((v) => (
          <li key={v.value}>
            <Link
              href={url(base, { ...s.filters, view: v.value, sort: undefined, dir: undefined })}
              aria-current={v.value === s.view ? "page" : undefined}
              className={cn("-mb-px inline-flex h-10 items-center border-b-2 text-sm font-semibold whitespace-nowrap focus-visible:outline-2 focus-visible:outline-mint-500", v.value === s.view ? "border-forest-900 text-ink" : "border-transparent text-muted hover:border-mint-300 hover:text-ink")}
            >
              {v.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** "12.4% more than the previous period", with an arrow; colour only says whether that is good news. */
function Change({ m }: { m: Metric }) {
  if (m.previous === undefined || m.previous === null || m.value === null) return null;
  // The change of a percentage is told in points, not as a percentage of a percentage.
  const points = m.type === "pct";
  const by = points ? Math.round((m.value - m.previous) * 10) / 10 : change(m.value, m.previous);
  const good = by === null || !by || !m.better ? null : by > 0 === (m.better === "up");
  const Icon = !by ? Minus : by > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <dd className="mt-1 text-xs text-muted">
      {by !== null && (
        <span className={cn("me-1.5 inline-flex items-center gap-0.5 font-semibold", good === null ? "text-ink-soft" : good ? "text-forest-700" : "text-critical")}>
          <Icon className="size-3.5" aria-hidden="true" />
          {by === 0 ? "No change" : `${Math.abs(by).toLocaleString("en-IN")}${points ? " points" : "%"} ${by > 0 ? "more" : "less"}`}
        </span>
      )}
      <span className="whitespace-nowrap">was {show(m.previous, m.type)}</span>
    </dd>
  );
}

export function Metrics({ metrics }: { metrics: Metric[] }) {
  if (!metrics.length) return null;
  return (
    <dl className="card grid grid-cols-2 overflow-hidden sm:grid-cols-3 xl:grid-cols-6">
      {metrics.map((m) => (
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
          <dd className={cn("mt-1 text-lg font-bold break-words tabular-nums sm:text-xl", (m.value ?? 0) < 0 ? "text-critical" : "text-ink")}>{m.value === null ? <span className="text-base text-muted">Not known</span> : show(m.value, m.type)}</dd>
          <Change m={m} />
        </div>
      ))}
    </dl>
  );
}

export function Warnings({ items }: { items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="rounded-2xl bg-warning-soft px-5 py-4 text-sm text-ink">
      <p className="flex items-center gap-2 font-bold">
        <Info className="size-4 shrink-0 text-warning" aria-hidden="true" />
        Please note
      </p>
      <ul className="mt-1.5 grid gap-1 ps-6">
        {items.map((w) => (
          <li key={w}>{w}</li>
        ))}
      </ul>
    </div>
  );
}

/** What every figure means, closed until someone wants to know. */
export function Method({ report }: { report: Report }) {
  return (
    <details className="card group px-5 py-4 sm:px-6">
      <summary className="cursor-pointer text-sm font-bold text-ink focus-visible:outline-2 focus-visible:outline-mint-500">How these figures are worked out</summary>
      <ul className="mt-3 grid max-w-3xl gap-1.5 text-sm text-ink-soft">
        {report.notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
      {report.metrics.length > 0 && (
        <dl className="mt-4 grid gap-x-8 gap-y-3 border-t border-line pt-4 text-sm md:grid-cols-2">
          {report.metrics.map((m) => (
            <div key={m.key}>
              <dt className="font-semibold text-ink">{m.label}</dt>
              <dd className="text-muted">{m.help}</dd>
            </div>
          ))}
        </dl>
      )}
    </details>
  );
}

export function ReportTable({ table: t, s, base }: { table: Table; s: ReportScope; base: string }) {
  const swatches = t.id === "breakdown" && s.view === "colour";
  const head = (c: Table["columns"][number]) => {
    if (!t.sortable || !isNumber(c.type)) return c.label;
    const on = s.filters.sort === c.key;
    const up = on && s.filters.dir === "asc";
    return (
      <Link href={url(base, { ...s.filters, sort: c.key, dir: on && !up ? "asc" : undefined })} scroll={false} className="inline-flex items-center gap-0.5 rounded hover:text-ink focus-visible:outline-2 focus-visible:outline-mint-500">
        {c.label}
        {on && (up ? <ArrowUp className="size-3" aria-hidden="true" /> : <ArrowDown className="size-3" aria-hidden="true" />)}
      </Link>
    );
  };
  return (
    <section aria-labelledby={`${t.id}-table`} className="card min-w-0 overflow-hidden">
      <div className="px-5 pt-5 pb-3 sm:px-6">
        <h2 id={`${t.id}-table`} className="text-base font-bold text-ink">
          {t.title}
        </h2>
        {t.note && <p className="mt-0.5 text-sm text-muted">{t.note}</p>}
      </div>
      {t.rows.length === 0 ? (
        <p className="border-t border-line px-6 py-10 text-center text-sm text-muted">{t.empty ?? "Nothing to show."}</p>
      ) : (
        <div className="relative overflow-x-auto border-t border-line" tabIndex={0} role="region" aria-label={t.title}>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-xs text-muted">
                {t.columns.map((c, i) => (
                  <th key={c.key} scope="col" aria-sort={t.sortable && s.filters.sort === c.key ? (s.filters.dir === "asc" ? "ascending" : "descending") : undefined} className={cn("px-3 py-2.5 align-bottom font-medium first:ps-5 last:pe-5 sm:first:ps-6 sm:last:pe-6", isNumber(c.type) && i > 0 ? "min-w-20 text-right" : "text-left", i === 0 && "sticky start-0 z-[1] bg-white")}>
                    {head(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {t.rows.map((r) => (
                <tr key={r.key} className="group border-b border-line/70 last:border-0">
                  {t.columns.map((c, i) => {
                    const v = r.cells[c.key];
                    const text = show(v, c.type);
                    if (i === 0) {
                      const name = r.href ? (
                        <Link href={r.href} className="font-semibold text-ink underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-mint-500">
                          {text}
                        </Link>
                      ) : (
                        <span className="font-semibold text-ink">{text}</span>
                      );
                      return (
                        <th key={c.key} scope="row" className="sticky start-0 z-[1] max-w-56 min-w-32 bg-white px-3 py-2.5 ps-5 text-left font-normal sm:max-w-72 sm:ps-6">
                          <span className="flex items-center gap-2.5">
                            {r.image !== undefined && <Thumb url={r.image} alt="" size={36} />}
                            {swatches && <Swatch hex={String(r.cells.code ?? "")} />}
                            <span className={cn("min-w-0", c.type !== "text" && "whitespace-nowrap")}>{name}</span>
                          </span>
                        </th>
                      );
                    }
                    return (
                      <td key={c.key} className={cn("px-3 py-2.5 text-ink-soft last:pe-5 sm:last:pe-6", isNumber(c.type) ? "text-right whitespace-nowrap tabular-nums" : c.type === "text" ? "min-w-28" : "whitespace-nowrap", typeof v === "number" && v < 0 && "text-critical")}>
                        {text}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
            {t.totals && (
              <tfoot>
                <tr className="border-t-2 border-forest-900/70 font-bold text-ink">
                  {t.columns.map((c, i) =>
                    i === 0 ? (
                      <th key={c.key} scope="row" className="sticky start-0 z-[1] bg-white px-3 py-2.5 ps-5 text-left sm:ps-6">
                        Total
                      </th>
                    ) : (
                      <td key={c.key} className={cn("px-3 py-2.5 whitespace-nowrap last:pe-5 sm:last:pe-6", isNumber(c.type) && "text-right tabular-nums")}>
                        {t.totals![c.key] === undefined ? "" : show(t.totals![c.key], c.type)}
                      </td>
                    ),
                  )}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
    </section>
  );
}
