"use client";

import { Search, Trash2 } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, useId } from "react";
import { searchPurchaseItemsAction } from "@/app/actions/purchasing";
import { Swatch, Thumb } from "@/components/inventory/kit";
import { ScanBar, type ScanFeedback } from "@/components/scanner/ScanBar";
import { inputClass, secondarySmall } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";
import { GST_RATES, compareSizes, countFormat, formatPaise, paiseToInput, rupeesToPaise } from "@/lib/inventory/constants";
import { percentToBp, type PricedLineInput } from "@/lib/purchases/money";
import type { PickProduct } from "@/lib/purchases/queries";
import type { ScanItem } from "@/lib/scanning/contract";
import { LatticeLoader } from "@/components/ui/LatticeLoader";

/**
 * The items of a purchase order or direct purchase: search for a product,
 * then type pairs into its colour × size grid. Cost, discount and GST are set
 * once for the product, with a per-size cost where it differs.
 */
export type Entry = {
  product: PickProduct;
  qty: Record<string, string>;
  cost: string;
  costBy: Record<string, string>;
  discount: string;
  gst: number;
};

export function newEntry(product: PickProduct): Entry {
  const first = product.variants.find((v) => v.lastCost !== null || v.cost !== null);
  const cost = first ? paiseToInput(first.lastCost ?? first.cost) : "";
  // Sizes that usually cost something else start with their own cost.
  const costBy = Object.fromEntries(
    product.variants.filter((v) => (v.lastCost ?? v.cost) !== null && paiseToInput(v.lastCost ?? v.cost) !== cost).map((v) => [v.id, paiseToInput(v.lastCost ?? v.cost)]),
  );
  return { product, qty: {}, cost, costBy, discount: "", gst: product.gstRate };
}

/** The entered cells, as form input for the server. */
export function entryLines(entries: Entry[], costs: boolean) {
  return entries.flatMap((e) =>
    e.product.variants
      .filter((v) => Number(e.qty[v.id]) > 0)
      .map((v) => ({
        variantId: v.id,
        quantity: Number(e.qty[v.id]),
        ...(costs ? { unitCost: e.costBy[v.id] || e.cost, discount: e.discount, gstRate: e.gst } : {}),
      })),
  );
}

export function pricedLines(entries: Entry[]): PricedLineInput[] {
  return entries.flatMap((e) =>
    e.product.variants
      .filter((v) => Number(e.qty[v.id]) > 0)
      .map((v) => ({ quantity: Number(e.qty[v.id]), unitCostPaise: rupeesToPaise(e.costBy[v.id] || e.cost) ?? 0, discountBp: percentToBp(e.discount) ?? 0, gstRate: e.gst })),
  );
}

const small = cn(inputClass, "h-10 tabular-nums");

export function LineEditor({ slug, branchId, costs, entries, onChange }: { slug: string; branchId: string; costs: boolean; entries: Entry[]; onChange: (next: Entry[]) => void }) {
  const searchId = useId();
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ key: string; results: PickProduct[]; failed?: boolean }>({ key: "", results: [] });
  const seq = useRef(0);
  const term = q.trim();
  const key = term ? `${branchId}|${term}` : "";
  const results = key && found.key === key ? found.results : [];
  const searching = Boolean(key) && found.key !== key;

  useEffect(() => {
    if (!key) return;
    const n = ++seq.current;
    const t = setTimeout(async () => {
      const r = await searchPurchaseItemsAction(slug, term, branchId).catch(() => ({ ok: false, results: [] as PickProduct[] }));
      if (n === seq.current) setFound({ key, results: r.results, failed: !r.ok });
    }, 250);
    return () => clearTimeout(t);
  }, [key, term, branchId, slug]);

  const patch = (productId: string, change: Partial<Entry>) => onChange(entries.map((e) => (e.product.productId === productId ? { ...e, ...change } : e)));
  const add = (p: PickProduct) => {
    if (!entries.some((e) => e.product.productId === p.productId)) onChange([...entries, newEntry(p)]);
    setQ("");
  };

  // Looking a new product up takes a moment; what was typed meanwhile must not be lost.
  const now = useRef(entries);
  useLayoutEffect(() => {
    now.current = entries;
  });
  const update = (next: Entry[]) => {
    now.current = next;
    onChange(next);
  };
  const onScan = async (i: ScanItem): Promise<ScanFeedback> => {
    if (!now.current.some((e) => e.product.productId === i.productId)) {
      const r = await searchPurchaseItemsAction(slug, i.sku, branchId).catch(() => ({ ok: false, results: [] as PickProduct[] }));
      const product = r.results.find((p) => p.productId === i.productId);
      if (!product) return { tone: "bad", text: "This product could not be added. Try again." };
      if (!now.current.some((e) => e.product.productId === i.productId)) update([...now.current, newEntry(product)]);
    }
    const entry = now.current.find((e) => e.product.productId === i.productId)!;
    if (!entry.product.variants.some((v) => v.id === i.variantId)) return { tone: "bad", text: "This size cannot be bought. Check that it is active." };
    const n = Math.min(99999, (Number(entry.qty[i.variantId]) || 0) + 1);
    update(now.current.map((e) => (e.product.productId === i.productId ? { ...e, qty: { ...e.qty, [i.variantId]: String(n) } } : e)));
    return { tone: "good", text: `${n} ${n === 1 ? "pair" : "pairs"} of this size entered.` };
  };

  return (
    <div className="grid grid-cols-1 gap-4">
      {branchId && <ScanBar slug={slug} branchId={branchId} workflow="purchase" manual={false} hint="Scan each pair to count it in, or search below." onItem={onScan} className="shadow-none ring-1 ring-line" />}
      <div>
        <label htmlFor={searchId} className="text-sm font-semibold text-ink">
          Add products
        </label>
        <div className="relative mt-1.5">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
          <input
            id={searchId}
            type="search"
            autoComplete="off"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              // Enter picks the first match (a scanned barcode) instead of submitting the form.
              if (e.key === "Enter") {
                e.preventDefault();
                if (results[0]) add(results[0]);
              }
            }}
            placeholder="Name, article number, SKU or barcode"
            className={cn(inputClass, "ps-10")}
          />
        </div>
        <div aria-live="polite">
          {searching && (
            <p className="mt-2 flex items-center gap-2 text-sm text-muted">
              <LatticeLoader className="size-4" />
              Searching…
            </p>
          )}
          {!searching && key && results.length === 0 && <p className="mt-2 text-sm text-muted">{found.failed ? "Search failed. Try again." : `No product matches “${term}”.`}</p>}
          {results.length > 0 && (
            <ul className="mt-2 divide-y divide-line rounded-2xl ring-1 ring-line">
              {results.map((p) => {
                const added = entries.some((e) => e.product.productId === p.productId);
                return (
                  <li key={p.productId}>
                    <button type="button" onClick={() => add(p)} className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-mint-500">
                      <Thumb url={p.image} alt="" size={40} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-ink">{p.productName}</span>
                        <span className="block text-xs text-muted">
                          {p.articleNumber}, {countFormat.format(p.variants.reduce((s, v) => s + v.stock, 0))} pairs in stock here
                        </span>
                      </span>
                      <span className="text-sm font-semibold text-forest-800">{added ? "Added" : "Add"}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {entries.length === 0 && <p className="rounded-2xl border border-dashed border-line px-4 py-8 text-center text-sm text-muted">No products yet. Search above, then enter pairs for each size and colour.</p>}

      {entries.map((e) => (
        <Matrix key={e.product.productId} entry={e} costs={costs} patch={(c) => patch(e.product.productId, c)} remove={() => onChange(entries.filter((x) => x !== e))} />
      ))}
    </div>
  );
}

function Matrix({ entry, costs, patch, remove }: { entry: Entry; costs: boolean; patch: (c: Partial<Entry>) => void; remove: () => void }) {
  const { product: p, qty } = entry;
  const colours = [...new Map(p.variants.map((v) => [v.colour, v.colourHex]))];
  const sizes = [...new Set(p.variants.map((v) => v.size))].sort(compareSizes);
  const at = new Map(p.variants.map((v) => [`${v.colour}|${v.size}`, v]));
  const pairs = p.variants.reduce((s, v) => s + (Number(qty[v.id]) || 0), 0);
  const value = p.variants.reduce((s, v) => s + (Number(qty[v.id]) || 0) * (rupeesToPaise(entry.costBy[v.id] || entry.cost) ?? 0), 0);
  const digits = (s: string) => s.replace(/\D/g, "").slice(0, 5);

  const fillRow = (colour: string, n: string) => patch({ qty: { ...qty, ...Object.fromEntries(p.variants.filter((v) => v.colour === colour).map((v) => [v.id, n])) } });

  return (
    <section aria-label={p.productName} className="rounded-2xl p-3 ring-1 ring-line sm:p-4">
      <div className="flex items-start gap-3">
        <Thumb url={p.image} alt="" size={44} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-semibold text-ink">{p.productName}</h3>
          <p className="text-xs text-muted">
            {p.articleNumber}. {countFormat.format(pairs)} {pairs === 1 ? "pair" : "pairs"}
            {costs && pairs > 0 && ` at ${formatPaise(value)} before discount and GST`}
          </p>
        </div>
        <button type="button" onClick={remove} aria-label={`Remove ${p.productName}`} className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-critical-soft hover:text-critical focus-visible:outline-2 focus-visible:outline-mint-500">
          <Trash2 className="size-4" aria-hidden="true" />
        </button>
      </div>

      {costs && (
        <div className="mt-3 grid grid-cols-3 gap-2 sm:max-w-md">
          <label className="text-xs font-semibold text-ink">
            Cost per pair ₹
            <input inputMode="decimal" value={entry.cost} onChange={(e) => patch({ cost: e.target.value })} className={cn(small, "mt-1")} />
          </label>
          <label className="text-xs font-semibold text-ink">
            Discount %
            <input inputMode="decimal" value={entry.discount} placeholder="0" onChange={(e) => patch({ discount: e.target.value })} className={cn(small, "mt-1")} />
          </label>
          <label className="text-xs font-semibold text-ink">
            GST
            <select value={entry.gst} onChange={(e) => patch({ gst: Number(e.target.value) })} className={cn(small, "mt-1")}>
              {GST_RATES.map((r) => (
                <option key={r} value={r}>
                  {r}%
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      <div className="relative mt-3 overflow-x-auto">
        <table className="text-sm">
          <caption className="sr-only">Pairs of {p.productName} by colour and size</caption>
          <thead>
            <tr className="text-xs text-muted">
              <th scope="col" className="sticky left-0 bg-white pe-3 text-left font-medium">
                Colour
              </th>
              {sizes.map((s) => (
                <th key={s} scope="col" className="min-w-14 px-0.5 pb-1 font-medium">
                  {s}
                </th>
              ))}
              <th scope="col" className="px-1 pb-1 font-medium">
                Every size
              </th>
            </tr>
          </thead>
          <tbody>
            {colours.map(([colour, hex]) => (
              <tr key={colour}>
                <th scope="row" className="sticky left-0 z-10 bg-white pe-3 text-left font-semibold whitespace-nowrap text-ink">
                  <span className="flex items-center gap-1.5">
                    <Swatch hex={hex} />
                    {colour}
                  </span>
                </th>
                {sizes.map((s) => {
                  const v = at.get(`${colour}|${s}`);
                  if (!v)
                    return (
                      <td key={s} className="px-0.5 text-center text-muted">
                        <span aria-hidden="true">–</span>
                      </td>
                    );
                  return (
                    <td key={s} className="px-0.5 py-0.5 text-center align-top">
                      <input
                        inputMode="numeric"
                        value={qty[v.id] ?? ""}
                        placeholder="0"
                        aria-label={`${colour} size ${s}, pairs to buy, ${v.stock} in stock`}
                        onChange={(ev) => patch({ qty: { ...qty, [v.id]: digits(ev.target.value) } })}
                        className="h-11 w-14 rounded-lg bg-white text-center font-semibold text-ink tabular-nums ring-1 ring-line placeholder:text-muted/50 focus:ring-2 focus:ring-mint-500 focus:outline-none"
                      />
                      <span className={cn("block text-[11px] leading-tight tabular-nums", v.stock === 0 ? "font-semibold text-critical" : "text-muted")}>has {v.stock}</span>
                    </td>
                  );
                })}
                <td className="px-1 align-top">
                  <input
                    inputMode="numeric"
                    aria-label={`Same number of pairs for every size of ${colour}`}
                    onChange={(ev) => fillRow(colour, digits(ev.target.value))}
                    className="mt-0.5 h-11 w-16 rounded-lg bg-mint-50 text-center text-ink tabular-nums ring-1 ring-line focus:ring-2 focus:ring-mint-500 focus:outline-none"
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {costs && pairs > 0 && (
        <details className="mt-2">
          <summary className={cn(secondarySmall, "w-max cursor-pointer list-none")}>Different cost for some sizes</summary>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {p.variants
              .filter((v) => Number(qty[v.id]) > 0)
              .map((v) => (
                <label key={v.id} className="text-xs text-muted">
                  {v.colour}, {v.size}
                  <input
                    inputMode="decimal"
                    value={entry.costBy[v.id] ?? ""}
                    placeholder={entry.cost}
                    onChange={(e) => patch({ costBy: { ...entry.costBy, [v.id]: e.target.value } })}
                    className={cn(small, "mt-1")}
                  />
                </label>
              ))}
          </div>
        </details>
      )}
    </section>
  );
}
