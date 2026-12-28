"use client";

import { ArrowRight, Search, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, useTransition } from "react";
import { searchVariantsAction, transferStockAction, type InventoryResult } from "@/app/actions/inventory";
import { ScanBar } from "@/components/scanner/ScanBar";
import { Notice, inputClass, primarySmall, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { countFormat } from "@/lib/inventory/constants";
import type { VariantPick } from "@/lib/inventory/products";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import type { ScanItem } from "@/lib/scanning/contract";
import { Dialog, Swatch, Thumb, newRequestKey } from "./kit";

type Draft = { from: string; to: string; note: string; lines: Line[]; key: string };
type Line = TransferLine;
export type TransferLine = { variantId: string; quantity: number; label: string; sku: string; available: number; hex: string };

/**
 * New transfer: pick the two branches, find products and enter pairs per
 * size and colour (limited to what the source branch has) or scan them, look
 * the list over, then confirm. An unfinished list is kept in this browser.
 * The server applies the whole transfer or none of it.
 */
export function TransferForm({ slug, branches, initialQuery, defaultFrom, suggested }: { slug: string; branches: { id: string; name: string }[]; initialQuery?: string; defaultFrom?: string | null; /** A suggested move, to be checked before it is made. */ suggested?: { from: string; to: string; lines: TransferLine[] } | null }) {
  const [from, setFrom] = useState(suggested?.from ?? (defaultFrom && branches.some((b) => b.id === defaultFrom) ? defaultFrom : (branches[0]?.id ?? "")));
  const [to, setTo] = useState(suggested?.to ?? branches.find((b) => b.id !== (defaultFrom ?? branches[0]?.id))?.id ?? "");
  const [q, setQ] = useState(initialQuery ?? "");
  // Results are stored with the search they answer, so a stale reply is never shown.
  const [found, setFound] = useState<{ key: string; results: VariantPick[] }>({ key: "", results: [] });
  const [lines, setLines] = useState<Line[]>(suggested?.lines ?? []);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [key, setKey] = useState(newRequestKey);
  const [result, setResult] = useState<InventoryResult | null>(null);
  const [pending, start] = useTransition();
  const [review, setReview] = useState(false);
  const [restored, setRestored] = useState(false);
  const loaded = useRef(false);
  const store = `ss_transfer_${slug}`;

  // An unfinished list from earlier, unless its branches are gone. Its request key comes too: if it did go through, sending it again changes nothing.
  useEffect(() => {
    const timer = setTimeout(() => {
      if (loaded.current) return;
      loaded.current = true;
      try {
        const d = JSON.parse(localStorage.getItem(store) ?? "null") as Draft | null;
        const has = (id: string) => branches.some((b) => b.id === id);
        if (!d?.lines?.length || !has(d.from) || !has(d.to) || initialQuery || suggested) return;
        setFrom(d.from);
        setTo(d.to);
        setNote(d.note);
        setLines(d.lines);
        setKey(d.key);
        setRestored(true);
      } catch {}
    }, 0);
    return () => clearTimeout(timer);
  }, [store, branches, initialQuery, suggested]);
  useEffect(() => {
    if (!loaded.current) return;
    try {
      if (lines.length) localStorage.setItem(store, JSON.stringify({ from, to, note, lines, key } satisfies Draft));
      else localStorage.removeItem(store);
    } catch {}
  }, [store, from, to, note, lines, key]);

  const fromName = branches.find((b) => b.id === from)?.name;
  const toName = branches.find((b) => b.id === to)?.name;

  function onScan(i: ScanItem) {
    const have = lines.find((l) => l.variantId === i.variantId)?.quantity ?? 0;
    if (have >= i.stock) return { tone: "bad" as const, text: i.stock ? `${fromName} has only ${i.stock}, all on the list.` : `None in stock at ${fromName}.` };
    setResult(null);
    setLines((prev) =>
      have ? prev.map((l) => (l.variantId === i.variantId ? { ...l, quantity: l.quantity + 1, available: i.stock } : l)) : [...prev, { variantId: i.variantId, quantity: 1, label: `${i.articleNumber} ${i.productName}: ${i.colour}, ${i.size}`, sku: i.sku, available: i.stock, hex: i.colourHex }],
    );
    return { tone: "good" as const, text: `${have + 1} of ${i.stock} on the list.` };
  }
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

  const over = lines.some((l) => l.quantity > l.available || l.quantity < 1);
  const total = lines.reduce((s, l) => s + l.quantity, 0);

  function submit() {
    start(async () => {
      const r = await transferStockAction(slug, { requestKey: key, fromBranchId: from, toBranchId: to, note, lines: lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity })) }).catch(
        () => ({ ok: false, message: "We couldn't reach the server. Check the transfer list before trying again; a repeated request is never applied twice." }) as InventoryResult,
      );
      setResult(r);
      setReview(false);
      if (r.ok) {
        setRestored(false);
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

      {from && <ScanBar slug={slug} branchId={from} workflow="transfer" manual={false} enabled={!review && !pending} hint={`Scan the pairs leaving ${fromName}.`} onItem={onScan} className="mt-5 shadow-none ring-1 ring-line" />}
      {restored && lines.length > 0 && <p className="mt-3 rounded-xl bg-mint-50 px-3 py-2 text-sm text-ink-soft">This is your unfinished transfer. Stock is checked again when you confirm it.</p>}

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
          <p className="mt-2 text-sm text-muted">Scan the pairs, or search above and add the sizes you are sending.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line rounded-xl ring-1 ring-line">
            {lines.map((l) => (
              <li key={l.variantId} className="flex items-center gap-3 px-3 py-2 text-sm">
                <Swatch hex={l.hex} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-ink">{l.label}</span>
                  <span className="font-mono text-[11px] text-muted">{l.sku}</span>
                </span>
                <span className="text-xs text-muted">of {l.available}</span>
                <input
                  inputMode="numeric"
                  aria-label={`Pairs of ${l.label}`}
                  aria-invalid={l.quantity > l.available || l.quantity < 1 || undefined}
                  value={l.quantity || ""}
                  onChange={(e) => setLines((p) => p.map((x) => (x.variantId === l.variantId ? { ...x, quantity: Number(e.target.value.replace(/\D/g, "").slice(0, 5)) } : x)))}
                  className="h-9 w-14 rounded-lg bg-white text-center font-semibold text-ink tabular-nums ring-1 ring-line focus:ring-2 focus:ring-mint-500 focus:outline-none aria-invalid:ring-critical"
                />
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
          <button type="button" className={primarySmall} disabled={pending || lines.length === 0 || over || !to || from === to} onClick={() => (setResult(null), setReview(true))}>
            Review transfer
          </button>
        </div>
        <Notice result={result} className="mt-3" />
      </div>
      <Dialog
        open={review}
        onClose={() => setReview(false)}
        title={`Send ${countFormat.format(total)} ${total === 1 ? "pair" : "pairs"}?`}
        description={`From ${fromName} to ${toName}`}
        footer={
          <>
            <button type="button" className={secondarySmall} onClick={() => setReview(false)}>
              Change list
            </button>
            <button type="button" className={primarySmall} disabled={pending} onClick={submit}>
              {pending && <LatticeLoader className="size-4" />}
              {pending ? "Transferring…" : `Transfer ${total} ${total === 1 ? "pair" : "pairs"}`}
            </button>
          </>
        }
      >
        <ul className="divide-y divide-line text-sm">
          {lines.map((l) => (
            <li key={l.variantId} className="flex items-center gap-3 py-2">
              <Swatch hex={l.hex} />
              <span className="min-w-0 flex-1 text-ink">{l.label}</span>
              <span className="font-semibold text-ink tabular-nums">{l.quantity}</span>
            </li>
          ))}
        </ul>
        {note && <p className="mt-3 text-sm text-ink-soft">Note: {note}</p>}
        <p className="mt-3 text-sm text-muted">The stock of both branches changes together when you confirm.</p>
      </Dialog>
    </section>
  );
}
