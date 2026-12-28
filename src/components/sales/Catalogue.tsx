"use client";

import { PackageSearch, Search, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { Swatch, Thumb } from "@/components/inventory/kit";
import { inputClass } from "@/components/workspace/styles";
import { cn } from "@/lib/cn";
import { formatPaise, sizeSystemLabel } from "@/lib/inventory/constants";
import type { Catalogue as CatalogueData, CounterProduct, CounterVariant } from "@/lib/sales/queries";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { fetchCatalogue } from "./cart";

export type CatalogueFilters = { brands: { id: string; name: string }[]; categories: { id: string; name: string }[] };

/**
 * Product search for the counter. Each product shows its whole size run, so
 * choosing a size is one tap. Enter adds the item whose barcode, SKU or item
 * code was typed, which is also how a USB barcode reader types.
 */
export function Catalogue({
  slug,
  branchId,
  filters,
  initial,
  taken,
  onPick,
  version,
  inputRef,
  load,
  find = "",
}: {
  slug: string;
  branchId: string;
  filters: CatalogueFilters;
  initial: CatalogueData | null;
  /** Pairs of each size already on the bill, which are no longer available to add. */
  taken: Record<string, number>;
  onPick: (product: CounterProduct, variant: CounterVariant) => void;
  /** Changes when stock has moved, to load the results again. */
  version: number;
  inputRef?: Ref<HTMLInputElement>;
  /** Where products come from, when not simply from the server. */
  load?: (query: Record<string, string>, signal?: AbortSignal) => Promise<CatalogueData>;
  /** Words to begin with, such as an article found by its picture. */
  find?: string;
}) {
  const ask = useCallback((query: Record<string, string>, signal?: AbortSignal) => (load ? load(query, signal) : fetchCatalogue(slug, { branch: branchId, ...query }, signal)), [load, slug, branchId]);
  const [q, setQ] = useState(find);
  const [brand, setBrand] = useState("");
  const [category, setCategory] = useState("");
  const [data, setData] = useState<CatalogueData | null>(initial);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const [note, setNote] = useState("");
  const [again, setAgain] = useState(0);
  const latest = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    const turn = ++latest.current;
    const timer = setTimeout(async () => {
      setState("loading");
      try {
        const result = await ask({ q, brand, category }, controller.signal);
        if (turn !== latest.current) return;
        setData(result);
        setState("idle");
      } catch {
        if (!controller.signal.aborted) setState("failed");
      }
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [ask, q, brand, category, version, again]);

  const onKeyDown = async (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const code = e.currentTarget.value.trim();
    if (!code) return;
    try {
      const result = await ask({ q: code });
      const product = result.products.find((p) => p.variants.some((v) => v.id === result.exact));
      const variant = product?.variants.find((v) => v.id === result.exact);
      if (!product || !variant) {
        setNote(result.products.length ? "Choose a size below." : `Nothing matches "${code}".`);
        return;
      }
      onPick(product, variant);
      setNote("");
      setQ("");
    } catch {
      setState("failed");
    }
  };

  const products = data?.products ?? [];
  const filtered = Boolean(q || brand || category);
  return (
    <section aria-label="Products" className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 grow basis-72">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            role="searchbox"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setNote("");
            }}
            onKeyDown={onKeyDown}
            aria-label="Search products by name, article number, SKU, item code or barcode"
            placeholder="Name, article number, SKU or barcode"
            className={cn(inputClass, "h-12 ps-12 pe-12 text-base")}
          />
          {state === "loading" ? (
            <LatticeLoader className="absolute top-1/2 right-4 size-5 -translate-y-1/2 text-muted" />
          ) : (
            q && (
              <button type="button" onClick={() => setQ("")} aria-label="Clear search" className="absolute top-1 right-1 inline-flex size-10 items-center justify-center rounded-lg text-muted hover:bg-mint-50 hover:text-ink">
                <X className="size-4" aria-hidden="true" />
              </button>
            )
          )}
        </div>
        {filters.categories.length > 0 && <Choice label="Category" all="All categories" value={category} onChange={setCategory} options={filters.categories} />}
        {filters.brands.length > 0 && <Choice label="Brand" all="All brands" value={brand} onChange={setBrand} options={filters.brands} />}
      </div>
      <p role="status" className={cn("mt-2 text-sm text-ink-soft", !note && "sr-only")}>
        {note}
      </p>

      {state === "failed" && (
        <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-critical-soft px-4 py-3 text-sm text-critical">
          Products could not be loaded. Check your connection.
          <button type="button" onClick={() => setAgain((n) => n + 1)} className="font-semibold underline underline-offset-2">
            Try again
          </button>
        </div>
      )}

      {data === null ? (
        <div aria-busy="true" aria-label="Loading products" className="mt-4 grid grid-cols-1 gap-3 xl:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-44 animate-pulse rounded-3xl bg-white/70" />
          ))}
        </div>
      ) : products.length === 0 ? (
        <div className="card mt-4 flex flex-col items-center px-6 py-14 text-center">
          <PackageSearch className="size-8 text-forest-700" aria-hidden="true" />
          <p className="mt-3 font-bold text-ink">{filtered ? "No product matches" : "Nothing in stock at this branch"}</p>
          <p className="mt-1 max-w-sm text-sm text-muted">{filtered ? "Check the spelling, or search by article number or size." : "Search to see every product, or receive stock for this branch first."}</p>
        </div>
      ) : (
        <ul className="mt-4 grid grid-cols-1 gap-3 xl:grid-cols-2">
          {products.map((p) => (
            <ProductCard key={p.id} product={p} taken={taken} onPick={onPick} />
          ))}
        </ul>
      )}
      {data?.more && <p className="mt-4 text-center text-sm text-muted">Showing the first {products.length}. Search to narrow the list.</p>}
    </section>
  );
}

function Choice({ label, all, value, onChange, options }: { label: string; all: string; value: string; onChange: (v: string) => void; options: { id: string; name: string }[] }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={cn(inputClass, "h-12 min-w-0 flex-1 basis-36 pe-8 sm:max-w-44")}>
      <option value="">{all}</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  );
}

const COLOURS_SHOWN = 3;

function ProductCard({ product: p, taken, onPick }: { product: CounterProduct; taken: Record<string, number>; onPick: (p: CounterProduct, v: CounterVariant) => void }) {
  const [all, setAll] = useState(false);
  const colours = [...new Set(p.variants.map((v) => v.colour))];
  const shown = all ? colours : colours.slice(0, COLOURS_SHOWN);
  const prices = p.variants.map((v) => v.pricePaise);
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  return (
    <li className="card flex min-w-0 flex-col gap-4 p-4">
      <div className="flex items-start gap-3">
        <Thumb url={p.image} alt="" size={56} />
        <div className="min-w-0 flex-1">
          <p className="leading-snug font-bold text-ink">{p.name}</p>
          <p className="text-sm text-muted">
            {p.articleNumber}, {sizeSystemLabel(p.sizeSystem)}
          </p>
        </div>
        <div className="shrink-0 text-end">
          <p className="font-bold text-ink tabular-nums">{low === high ? formatPaise(low) : `${formatPaise(low)} – ${formatPaise(high)}`}</p>
          {p.mrpPaise > low && <p className="text-xs text-muted tabular-nums">MRP {formatPaise(p.mrpPaise)}</p>}
        </div>
      </div>
      {shown.map((colour) => {
        const run = p.variants.filter((v) => v.colour === colour);
        return (
          <div key={colour} role="group" aria-label={`${p.name}, ${colour}`}>
            <p className="flex items-center gap-1.5 text-sm font-medium text-ink-soft">
              <Swatch hex={run[0].colourHex} />
              {colour}
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {run.map((v) => {
                const inCart = taken[v.id] ?? 0;
                const left = v.stock - inCart;
                return (
                  <button
                    key={v.id}
                    type="button"
                    disabled={left <= 0}
                    onClick={() => onPick(p, v)}
                    aria-label={`Add ${p.name}, ${colour}, size ${v.size}. ${left > 0 ? `${left} left` : v.stock > 0 ? "All on the bill" : "Out of stock"}${low !== high ? `, ${formatPaise(v.pricePaise)}` : ""}`}
                    className={cn(
                      "flex h-12 min-w-12 flex-col items-center justify-center rounded-xl px-2 leading-none ring-1 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint-500",
                      left > 0 ? "bg-white text-ink ring-line hover:bg-forest-900 hover:text-white hover:ring-forest-900 active:bg-forest-700" : "bg-mint-50/60 text-muted/70 ring-line/60",
                      inCart > 0 && left > 0 && "bg-mint-100 ring-mint-300",
                    )}
                  >
                    <span className={cn("text-base font-bold", v.stock <= 0 && "line-through")}>{v.size}</span>
                    <span className="mt-1 text-xs tabular-nums opacity-75">{left > 0 ? left : "0"}</span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
      {colours.length > COLOURS_SHOWN && (
        <button type="button" onClick={() => setAll((x) => !x)} aria-expanded={all} className="self-start text-sm font-semibold text-forest-800 underline-offset-2 hover:underline">
          {all ? "Show fewer colours" : `${colours.length - COLOURS_SHOWN} more colours`}
        </button>
      )}
    </li>
  );
}
