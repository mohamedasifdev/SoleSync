"use client";

import { FilePlus2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Swatch, Thumb } from "@/components/inventory/kit";
import { primarySmall, secondarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";
import { MAX_LINK_ITEMS, orderHref } from "@/lib/intelligence/links";
import { riskText, type RISK_TEXT } from "@/lib/intelligence/views";

export type RestockRow = {
  key: string; href: string; name: string; article: string; image: string | null;
  branchId: string; branch: string; supplierId: string | null; supplier: string;
  risk: keyof typeof RISK_TEXT; buy: number; stock: number; incoming: number; expected: number; lasts: number | null; lead: number; basic: boolean;
  cells: { id: string; name: string; hex: string; buy: number; why: string }[];
};

/** Suggestions to pick from. The chosen ones open as a purchase order that is only filled in; saving it stays with the person. */
export function RestockList({ slug, rows, canOrder, many }: { slug: string; rows: RestockRow[]; canOrder: boolean; many: boolean }) {
  const [picked, setPicked] = useState<string[]>([]);
  const chosen = rows.filter((r) => picked.includes(r.key));
  const lead = chosen[0];
  // One order goes to one supplier and one branch.
  const fits = (r: RestockRow) => !lead || (r.branchId === lead.branchId && (!r.supplierId || chosen.every((c) => !c.supplierId || c.supplierId === r.supplierId)));
  const items = chosen.flatMap((r) => r.cells.map((c) => ({ variantId: c.id, quantity: c.buy })));
  const supplier = chosen.find((r) => r.supplierId);
  if (!rows.length) return <p className="card px-6 py-12 text-center text-sm text-muted">Nothing has to be ordered now. Sizes appear here once their stock would not last until a new delivery.</p>;
  return (
    <section aria-labelledby="order-now" className="card min-w-0">
      <div className="px-5 pt-5 pb-3 sm:px-6">
        <h2 id="order-now" className="text-base font-bold text-ink">
          Order now
        </h2>
        {canOrder && <p className="mt-0.5 text-sm text-muted">Tick products to put them on one purchase order.{many && " An order is for one branch and one supplier."}</p>}
      </div>
      <ul className="divide-y divide-line border-t border-line">
        {rows.map((r) => (
          <li key={r.key} className={cn("flex items-start gap-3 px-5 py-4 sm:gap-4 sm:px-6", picked.includes(r.key) && "bg-mint-50")}>
            {canOrder && (
              <input
                type="checkbox"
                className="mt-3 size-4.5 shrink-0 accent-forest-800 disabled:opacity-35"
                checked={picked.includes(r.key)}
                disabled={!picked.includes(r.key) && (!fits(r) || items.length + r.cells.length > MAX_LINK_ITEMS)}
                title={!picked.includes(r.key) && !fits(r) ? "Goes on another order: a different branch or supplier" : undefined}
                aria-label={`Add ${r.name}${many ? `, ${r.branch}` : ""} to the order`}
                onChange={(e) => setPicked(e.target.checked ? [...picked, r.key] : picked.filter((k) => k !== r.key))}
              />
            )}
            <Thumb url={r.image} alt="" size={44} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1">
                <div className="min-w-0">
                  <Link href={r.href} className="font-semibold text-ink underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-mint-500">
                    {r.name}
                  </Link>
                  <p className="text-sm text-muted">{[r.article, many ? r.branch : "", r.supplier].filter(Boolean).join(", ")}</p>
                </div>
                <div className="text-end">
                  <p className="font-bold text-ink tabular-nums">
                    {r.buy} {r.buy === 1 ? "pair" : "pairs"}
                  </p>
                  <p className={cn("text-sm font-semibold", r.risk === "out" || r.risk === "high" ? "text-critical" : "text-ink-soft")}>{riskText(r.risk, r.stock)}</p>
                </div>
              </div>
              <p className="mt-1 text-sm text-ink-soft">
                {r.expected < 1 ? "Less than 1 pair" : `About ${r.expected} ${r.expected === 1 ? "pair" : "pairs"}`} expected in 30 days, {r.stock} in stock{r.incoming > 0 && `, ${r.incoming} on order`}. A delivery takes about {r.lead} {r.lead === 1 ? "day" : "days"}.{r.basic && " This product is new: the figure comes from similar products."}
              </p>
              <details className="group mt-2">
                <summary className="flex cursor-pointer list-none flex-wrap items-center gap-1.5 rounded-lg focus-visible:outline-2 focus-visible:outline-mint-500 [&::-webkit-details-marker]:hidden">
                  {r.cells.slice(0, 8).map((c) => (
                    <span key={c.id} className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-white px-2 text-xs ring-1 ring-line">
                      <Swatch hex={c.hex} />
                      <span className="text-ink-soft">{c.name}</span>
                      <strong className="font-bold text-ink tabular-nums">{c.buy}</strong>
                    </span>
                  ))}
                  <span className="px-1 text-xs font-semibold text-forest-800 group-open:hidden">{r.cells.length > 8 ? `${r.cells.length - 8} more, and why` : "Why"}</span>
                  <span className="hidden px-1 text-xs font-semibold text-forest-800 group-open:inline">Hide</span>
                </summary>
                <ul className="mt-2 grid gap-1 text-sm text-ink-soft">
                  {r.cells.map((c) => (
                    <li key={c.id}>
                      <strong className="font-semibold text-ink">
                        {c.name}: {c.buy}.
                      </strong>{" "}
                      {c.why}
                    </li>
                  ))}
                </ul>
              </details>
            </div>
          </li>
        ))}
      </ul>
      {chosen.length > 0 && (
        <div className="sticky bottom-3 z-10 mx-3 mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-forest-900 px-4 py-3 text-sm text-white shadow-lift">
          <p>
            <strong className="font-bold tabular-nums">{items.reduce((n, i) => n + i.quantity, 0)} pairs</strong> of {chosen.length} {chosen.length === 1 ? "product" : "products"}
            {many && ` for ${lead.branch}`}
            {supplier && `, ${supplier.supplier}`}
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={() => setPicked([])} className={cn(secondarySmall, "bg-transparent text-white ring-white/30 hover:bg-white/10")}>
              Clear
            </button>
            <Link href={orderHref(slug, { supplierId: supplier?.supplierId, branchId: lead.branchId, items })} className={cn(primarySmall, "bg-white text-forest-950 hover:bg-mint-100")}>
              <FilePlus2 className="size-4" aria-hidden="true" />
              Prepare purchase order
            </Link>
          </div>
        </div>
      )}
    </section>
  );
}
