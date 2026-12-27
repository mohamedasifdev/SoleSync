import { ArrowDownRight, ArrowUpRight, Info, Minus } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Swatch, Thumb } from "@/components/inventory/kit";
import { cn } from "@/lib/cn";
import { change, isNumber, show } from "@/lib/reports/format";
import type { Metric, Table } from "@/lib/reports/types";

/** Parts of a report that need only its figures: used by the report pages and by the assistant's cards. */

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

/** narrow: sized by the space it stands in (an @container) instead of the window. */
export function Metrics({ metrics, narrow }: { metrics: Metric[]; narrow?: boolean }) {
  if (!metrics.length) return null;
  return (
    <dl className={cn("card grid grid-cols-2 overflow-hidden", narrow ? "@xl:grid-cols-3" : "sm:grid-cols-3 xl:grid-cols-6")}>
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

/** head and sorted: how a column's name is shown and sorted, where the page can sort. */
export function TableView({ table: t, id = `${t.id}-table`, swatches, head, sorted }: { table: Table; id?: string; swatches?: boolean; head?: (c: Table["columns"][number]) => ReactNode; sorted?: (c: Table["columns"][number]) => "ascending" | "descending" | undefined }) {
  return (
    <section aria-labelledby={id} className="card min-w-0 overflow-hidden">
      <div className="px-5 pt-5 pb-3 sm:px-6">
        <h2 id={id} className="text-base font-bold text-ink">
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
                  <th key={c.key} scope="col" aria-sort={sorted?.(c)} className={cn("px-3 py-2.5 align-bottom font-medium first:ps-5 last:pe-5 sm:first:ps-6 sm:last:pe-6", isNumber(c.type) && i > 0 ? "min-w-20 text-right" : "text-left", i === 0 && "sticky start-0 z-[1] bg-white")}>
                    {head ? head(c) : c.label}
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
