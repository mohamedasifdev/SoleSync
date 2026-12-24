import Link from "next/link";
import { cn } from "@/lib/cn";
import { movementLabel } from "@/lib/inventory/constants";
import type { MovementRow } from "@/lib/inventory/stock";

const fmt = (iso: string, timeZone: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone });

/**
 * Stock history rows: what changed, where, by whom, before and after. A list
 * on small screens and in narrow columns (`compact`), a table elsewhere.
 */
export function MovementTable({ rows, timeZone, slug, showProduct = true, compact = false, empty }: { rows: MovementRow[]; timeZone: string; slug: string; showProduct?: boolean; compact?: boolean; empty: string }) {
  if (rows.length === 0) return <p className="px-5 py-8 text-center text-sm text-muted sm:px-6">{empty}</p>;
  return (
    <>
      <ol className={cn("divide-y divide-line", !compact && "md:hidden")}>
        {rows.map((m) => (
          <li key={m.id} className="px-5 py-3 text-sm sm:px-6">
            <div className="flex items-baseline justify-between gap-3">
              <p className="font-semibold text-ink">{movementLabel(m.type)}</p>
              <Change n={m.change} />
            </div>
            {showProduct && (
              <p className="text-ink-soft">
                <Link href={`/w/${slug}/products/${m.productId}`} className="hover:underline">
                  {m.articleNumber} {m.productName}
                </Link>
              </p>
            )}
            <p className="text-ink-soft">
              {m.colour}, size {m.size} at {m.branch}: {m.before} → <span className="font-semibold text-ink">{m.after}</span>
            </p>
            {m.reason && <p className="text-muted">{m.reason}</p>}
            <p className="mt-0.5 text-xs text-muted">
              <time dateTime={m.at}>{fmt(m.at, timeZone)}</time>, {m.by || "Unknown"}
              {m.reference && `, ref ${m.reference}`}
            </p>
          </li>
        ))}
      </ol>
      <div className={cn("relative hidden overflow-x-auto", !compact && "md:block")}>
        <table className="w-full min-w-[56rem] text-sm">
          <caption className="sr-only">Stock movements, newest first</caption>
          <thead>
            <tr className="border-b border-line text-left text-xs text-muted">
              <th scope="col" className="py-2.5 ps-5 pe-3 font-medium sm:ps-6">
                When
              </th>
              <th scope="col" className="px-3 py-2.5 font-medium">
                Type
              </th>
              {showProduct && (
                <th scope="col" className="px-3 py-2.5 font-medium">
                  Product
                </th>
              )}
              <th scope="col" className="px-3 py-2.5 font-medium">
                Colour, size
              </th>
              <th scope="col" className="px-3 py-2.5 font-medium">
                Branch
              </th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">
                Before
              </th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">
                Change
              </th>
              <th scope="col" className="px-3 py-2.5 text-right font-medium">
                After
              </th>
              <th scope="col" className="py-2.5 ps-3 pe-5 font-medium sm:pe-6">
                Reason and by
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.id} className="border-b border-line/70 align-top last:border-0">
                <td className="py-2.5 ps-5 pe-3 whitespace-nowrap text-ink-soft sm:ps-6">
                  <time dateTime={m.at}>{fmt(m.at, timeZone)}</time>
                </td>
                <td className="px-3 py-2.5 font-semibold whitespace-nowrap text-ink">{movementLabel(m.type)}</td>
                {showProduct && (
                  <td className="px-3 py-2.5">
                    <Link href={`/w/${slug}/products/${m.productId}`} className="font-medium text-ink hover:underline">
                      {m.productName}
                    </Link>
                    <span className="block text-xs text-muted">{m.articleNumber}</span>
                  </td>
                )}
                <td className="px-3 py-2.5 text-ink-soft">
                  {m.colour}, {m.size}
                  <span className="block font-mono text-[11px] text-muted">{m.sku}</span>
                </td>
                <td className="px-3 py-2.5 text-ink-soft">{m.branch}</td>
                <td className="px-3 py-2.5 text-right text-ink-soft tabular-nums">{m.before}</td>
                <td className="px-3 py-2.5 text-right">
                  <Change n={m.change} />
                </td>
                <td className="px-3 py-2.5 text-right font-semibold text-ink tabular-nums">{m.after}</td>
                <td className="py-2.5 ps-3 pe-5 sm:pe-6">
                  <span className="text-ink-soft">{m.reason || "—"}</span>
                  <span className="block text-xs text-muted">
                    {m.by || "Unknown"}
                    {m.reference && `, ref ${m.reference}`}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Change({ n }: { n: number }) {
  return (
    <span className={cn("font-semibold tabular-nums", n > 0 ? "text-forest-700" : n < 0 ? "text-critical" : "text-muted")}>
      {n > 0 ? `+${n}` : n === 0 ? "0" : `−${Math.abs(n)}`}
      <span className="sr-only">{n > 0 ? " added" : n < 0 ? " removed" : ""}</span>
    </span>
  );
}
