"use client";

import { ArrowRight, Search, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, useTransition } from "react";
import { searchVariantsAction, transferStockAction, type InventoryResult } from "@/app/actions/inventory";
import { Notice, inputClass, primarySmall, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { countFormat } from "@/lib/inventory/constants";
import type { VariantPick } from "@/lib/inventory/products";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { Swatch, Thumb, newRequestKey } from "./kit";

type Line = { variantId: string; quantity: number; label: string; sku: string; available: number; hex: string };

/**
 * New transfer: pick the two branches, find products and enter pairs per
 * size and colour (limited to what the source branch has), then confirm.
 * The server applies the whole transfer or none of it.
 */
export function TransferForm({ slug, branches, initialQuery, defaultFrom }: { slug: string; branches: { id: string; name: string }[]; initialQuery?: string; defaultFrom?: string | null }) {
  const [from, setFrom] = useState(defaultFrom && branches.some((b) => b.id === defaultFrom) ? defaultFrom : branches[0]?.id ?? "");
  const [to, setTo] = useState(branches.find((b) => b.id !== (defaultFrom ?? branches[0]?.id))?.id ?? "");
  const [q, setQ] = useState(initialQuery ?? "");
  // Results are stored with the search they answer, so a stale reply is never shown.
  const [found, setFound] = useState<{ key: string; results: VariantPick[] }>({ key: "", results: [] });
  const [lines, setLines] = useState<Line[]>([]);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [key, setKey] = useState(newRequestKey);
  const [result, setResult] = useState<InventoryResult | null>(null);
  const [pending, start] = useTransition();
  const seq = useRef(0);

  const term = q.trim();
  const searchKey = term && from ? `${from}|${term}` : "";
  const results = searchKey && found.key === searchKey ? found.results : [];
  const searching = Boolean(searchKey) && found.key !== searchKey;

  useEffect(() => {
    if (!searchKey) return;
    const n = ++seq.current;
    const t = setTimeout(async () => {
      const r = await searchVariantsAction(slug, term, from).catch(() => ({ ok: false, results: [] as VariantPick[] }));
      if (n === seq.current) setFound({ key: searchKey, results: r.results });
    }, 250);
    return () => clearTimeout(t);
  }, [searchKey, term, from, slug]);

  function changeFrom(id: string) {
    setFrom(id);
    if (id === to) setTo(branches.find((b) => b.id !== id)?.id ?? "");
    // Quantities were checked against the old source branch.
    setLines([]);
    setDraft({});
  }

  function addProduct(p: VariantPick) {
    const add: Line[] = [];
    for (const v of p.variants) {
      const n = Number(draft[v.id] ?? 0);
      if (n > 0) add.push({ variantId: v.id, quantity: Math.min(n, v.available), label: `${p.articleNumber} ${p.productName}: ${v.colour}, ${v.size}`, sku: v.sku, available: v.available, hex: v.colourHex });
    }
    setLines((prev) => [...prev.filter((l) => !add.some((a) => a.variantId === l.variantId)), ...add]);
    setDraft({});
  }

  const total = lines.reduce((s, l) => s + l.quantity, 0);
  const fromName = branches.find((b) => b.id === from)?.name;
  const toName = branches.find((b) => b.id === to)?.name;

  function submit() {
    start(async () => {
      const r = await transferStockAction(slug, { requestKey: key, fromBranchId: from, toBranchId: to, note, lines: lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity })) }).catch(
        () => ({ ok: false, message: "We couldn't reach the server. Check the transfer list before trying again; a repeated request is never applied twice." }) as InventoryResult,
      );
      setResult(r);
      if (r.ok) {
        setLines([]);
        setNote("");
        setQ("");
        setKey(newRequestKey());
      }
    });
  }

  return (
    <section aria-labelledby="new-transfer" className="card min-w-0 p-5 sm:p-6">
      <h2 id="new-transfer" className="text-base font-bold text-ink">
        New transfer
      </h2>
      <div className="mt-4 grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <div>
          <label htmlFor="tr-from" className="text-sm font-semibold text-ink">
            From
          </label>
          <select id="tr-from" value={from} onChange={(e) => changeFrom(e.target.value)} className={cn(inputClass, "mt-1.5")}>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
        <ArrowRight className="mx-auto mb-3 hidden size-5 text-muted sm:block" aria-hidden="true" />
        <div>
          <label htmlFor="tr-to" className="text-sm font-semibold text-ink">
            To
          </label>
          <select id="tr-to" value={to} onChange={(e) => setTo(e.target.value)} className={cn(inputClass, "mt-1.5")}>
            {branches
              .filter((b) => b.id !== from)
              .map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
          </select>
        </div>
      </div>

      <div className="relative mt-5">
        <label htmlFor="tr-search" className="text-sm font-semibold text-ink">
          Add products
        </label>
        <Search className="pointer-events-none absolute bottom-3.5 left-3.5 size-4 text-muted" aria-hidden="true" />
        <input id="tr-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, article, SKU or barcode" className={cn(inputClass, "mt-1.5 ps-10")} />
      </div>
      <div aria-live="polite" className="mt-3 space-y-3">
        {searching && (
          <p className="flex items-center gap-2 text-sm text-muted">
            <LatticeLoader className="size-4" />
            Searching {fromName}…
          </p>
        )}
        {!searching && q.trim() && results.length === 0 && <p className="text-sm text-muted">No active products match “{q.trim()}”.</p>}
        {results.map((p) => {
          const inStock = p.variants.filter((v) => v.available > 0);
          return (
            <div key={p.productId} className="rounded-2xl p-3 ring-1 ring-line">
              <div className="flex items-center gap-3">
                <Thumb url={p.image} alt="" size={40} />
                <div className="min-w-0">
                  <p className="truncate font-semibold text-ink">{p.productName}</p>
                  <p className="text-xs text-muted">
                    {p.articleNumber}, {countFormat.format(p.variants.reduce((s, v) => s + v.available, 0))} pairs at {fromName}
                  </p>
                </div>
              </div>
              {inStock.length === 0 ? (
                <p className="mt-2 text-sm text-muted">Nothing in stock at {fromName}.</p>
              ) : (
                <>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {inStock.map((v) => {
                      const bad = Number(draft[v.id] ?? 0) > v.available;
                      return (
                        <label key={v.id} className={cn("flex items-center gap-2 rounded-xl bg-mint-50 py-1 ps-2.5 pe-1 text-sm ring-1", bad ? "ring-critical" : "ring-line")}>
                          <Swatch hex={v.colourHex} />
                          <span className="text-ink-soft">
                            {v.colour}, {v.size} <span className="text-xs text-muted">({v.available})</span>
                          </span>
                          <input
                            inputMode="numeric"
                            aria-label={`${v.colour}, size ${v.size}: pairs to transfer, ${v.available} available`}
                            value={draft[v.id] ?? ""}
                            placeholder="0"
                            onChange={(e) => setDraft((d) => ({ ...d, [v.id]: e.target.value.replace(/\D/g, "").slice(0, 5) }))}
                            className="h-9 w-14 rounded-lg bg-white text-center font-semibold tabular-nums ring-1 ring-line focus:ring-2 focus:ring-mint-500 focus:outline-none"
                          />
                        </label>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    className={cn(secondarySmall, "mt-3")}
                    disabled={!inStock.some((v) => Number(draft[v.id] ?? 0) > 0) || inStock.some((v) => Number(draft[v.id] ?? 0) > v.available)}
                    onClick={() => addProduct(p)}
                  >
                    Add to transfer
                  </button>
                </>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-6 border-t border-line pt-4">
        <h3 className="text-sm font-semibold text-ink">
          To send: {countFormat.format(total)} {total === 1 ? "pair" : "pairs"}
          {fromName && toName && (
            <span className="font-normal text-muted">
              {" "}
              from {fromName} to {toName}
            </span>
          )}
        </h3>
        {lines.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Search above and add the sizes you are sending.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line rounded-xl ring-1 ring-line">
            {lines.map((l) => (
              <li key={l.variantId} className="flex items-center gap-3 px-3 py-2 text-sm">
                <Swatch hex={l.hex} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-ink">{l.label}</span>
                  <span className="font-mono text-[11px] text-muted">{l.sku}</span>
                </span>
                <span className="font-semibold text-ink tabular-nums">{l.quantity}</span>
                <button type="button" onClick={() => setLines((p) => p.filter((x) => x.variantId !== l.variantId))} className="inline-flex size-8 items-center justify-center rounded-full text-critical hover:bg-critical-soft" aria-label={`Remove ${l.label}`}>
                  <Trash2 className="size-4" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <label htmlFor="tr-note" className="mt-4 block text-sm font-semibold text-ink">
          Note (optional)
        </label>
        <input id="tr-note" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Sent with Ravi, delivery van" className={cn(inputClass, "mt-1.5")} />
        <div className="mt-4 flex justify-end">
          <button type="button" className={primarySmall} disabled={pending || lines.length === 0 || !to || from === to} onClick={submit}>
            {pending && <LatticeLoader className="size-4" />}
            {pending ? "Transferring…" : `Transfer ${total} ${total === 1 ? "pair" : "pairs"}`}
          </button>
        </div>
        <Notice result={result} className="mt-3" />
      </div>
    </section>
  );
}
