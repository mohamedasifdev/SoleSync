"use client";

import { ScanLine, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { scanAdjustAction, type InventoryResult } from "@/app/actions/inventory";
import { ItemCodes } from "@/components/barcodes/ItemCodes";
import { ScanBar } from "@/components/scanner/ScanBar";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { Notice, TextInput, primarySmall, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { countFormat, formatPaise, stockState } from "@/lib/inventory/constants";
import type { ScanItem } from "@/lib/scanning/contract";
import { Dialog, StockBadge, Swatch, Thumb, newRequestKey } from "./kit";

const MODES = [
  { value: "lookup", label: "Look up" },
  { value: "stock_in", label: "Stock in", out: false, verb: "Add to stock", reason: "Goods found, sample returned" },
  { value: "stock_out", label: "Stock out", out: true, verb: "Take out of stock", reason: "Display sample, given to staff" },
  { value: "damaged", label: "Damaged", out: true, verb: "Record as damaged", reason: "Sole came off, water damage" },
  { value: "missing", label: "Missing", out: true, verb: "Record as missing", reason: "Not found on the shelf" },
] as const;
type Mode = (typeof MODES)[number]["value"];
type Line = { item: ScanItem; quantity: number };

/** One page for scanning on the shop floor. Nothing changes in stock until the list is confirmed. */
export function ScanDesk({ slug, branch, can }: { slug: string; branch: { id: string; name: string }; can: { adjust: boolean; manage: boolean; print: boolean } }) {
  const [mode, setMode] = useState<Mode>("lookup");
  const [found, setFound] = useState<ScanItem | null>(null);
  const [codes, setCodes] = useState<ScanItem | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const [review, setReview] = useState(false);
  const [key, setKey] = useState(newRequestKey);
  const [result, setResult] = useState<InventoryResult | null>(null);
  const [pending, start] = useTransition();
  const m = MODES.find((x) => x.value === mode)!;
  const out = "out" in m && m.out;
  const total = lines.reduce((s, l) => s + l.quantity, 0);
  const wrong = lines.some((l) => l.quantity < 1 || (out && l.quantity > l.item.stock));

  const onScan = (i: ScanItem) => {
    if (mode === "lookup") {
      setFound(i);
      return { tone: "good" as const, text: "Found." };
    }
    setResult(null);
    const have = lines.find((l) => l.item.variantId === i.variantId)?.quantity ?? 0;
    if (out && have >= i.stock) return { tone: "bad" as const, text: i.stock ? `Only ${i.stock} in stock, all on the list.` : `None in stock at ${branch.name}.` };
    if (!out && (i.productStatus === "archived" || i.variantStatus === "inactive")) return { tone: "bad" as const, text: "This item is not active. Make it active before adding stock." };
    setLines((list) => (have ? list.map((l) => (l.item.variantId === i.variantId ? { item: i, quantity: l.quantity + 1 } : l)) : [{ item: i, quantity: 1 }, ...list]));
    return { tone: "good" as const, text: `${have + 1} on the list.` };
  };
  const save = () =>
    start(async () => {
      const r = await scanAdjustAction(slug, { requestKey: key, branchId: branch.id, type: mode, reason, reference, lines: lines.map((l) => ({ variantId: l.item.variantId, quantity: l.quantity })) }).catch(
        (): InventoryResult => ({ ok: false, message: "We couldn't reach the server. Try again; the change is never recorded twice." }),
      );
      setResult(r);
      setReview(false);
      if (r.ok) {
        setLines([]);
        setReason("");
        setReference("");
        setKey(newRequestKey());
      }
    });

  return (
    <div className="mt-6 grid grid-cols-1 gap-5">
      {can.adjust && (
        <div role="radiogroup" aria-label="What scanning does" className="flex flex-wrap gap-2">
          {MODES.map((x) => (
            <button
              key={x.value}
              type="button"
              role="radio"
              aria-checked={mode === x.value}
              // A list belongs to one kind of change; it is cleared or saved before another is started.
              disabled={lines.length > 0 && mode !== x.value}
              onClick={() => {
                setMode(x.value);
                setResult(null);
              }}
              className={cn("h-11 rounded-full px-4 text-sm font-semibold ring-1 focus-visible:outline-2 focus-visible:outline-mint-500 disabled:opacity-40", mode === x.value ? "bg-forest-900 text-white ring-forest-900" : "bg-white text-ink-soft ring-line hover:bg-mint-50")}
            >
              {x.label}
            </button>
          ))}
        </div>
      )}
      <ScanBar
        key={mode}
        slug={slug}
        branchId={branch.id}
        workflow={mode === "lookup" ? "lookup" : "stock"}
        enabled={!review && !codes && !pending}
        hint={mode === "lookup" ? "Scan a barcode or product QR." : "Scan each pair. Nothing changes until you confirm the list."}
        onItem={onScan}
        unknownAction={(code) =>
          can.manage && (
            <Link href={`/w/${slug}/barcodes/items?link=${encodeURIComponent(code)}`} className={cn(secondarySmall, "shrink-0")}>
              Link to an item
            </Link>
          )
        }
      />

      {mode === "lookup" ? (
        found ? (
          <section aria-label="Item found" className="card flex flex-col gap-5 p-5 sm:flex-row sm:p-6">
            <Thumb url={found.image} alt="" size={128} />
            <div className="min-w-0 flex-1">
              <h2 className="text-lg font-bold text-ink">{found.productName}</h2>
              <p className="flex flex-wrap items-center gap-x-1.5 text-ink-soft">
                <Swatch hex={found.colourHex} />
                {found.colour}, size {found.size}
                {found.productStatus !== "active" || found.variantStatus !== "active" ? <span className="font-semibold text-warning">, not for sale ({found.productStatus === "active" ? "inactive" : found.productStatus})</span> : null}
              </p>
              <dl className="mt-4 grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
                {(
                  [
                    ["Price", formatPaise(found.pricePaise)],
                    ["MRP", formatPaise(found.mrpPaise)],
                    ["Article", found.articleNumber],
                    ["Barcode", found.internalBarcode || "Not created"],
                  ] as const
                ).map(([k, v]) => (
                  <div key={k}>
                    <dt className="text-xs text-muted">{k}</dt>
                    <dd className="font-semibold text-ink tabular-nums">{v}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-4 flex items-center gap-2 text-sm text-ink-soft">
                <span className="text-2xl font-bold text-ink tabular-nums">{countFormat.format(found.stock)}</span> {found.stock === 1 ? "pair" : "pairs"} at {branch.name}
                {found.stock === 0 && <StockBadge state={stockState(0, 0)} />}
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Link href={`/w/${slug}/products/${found.productId}`} className={secondarySmall}>
                  Open product
                </Link>
                {(can.print || can.manage) && (
                  <button type="button" className={secondarySmall} onClick={() => setCodes(found)}>
                    Codes and label
                  </button>
                )}
              </div>
            </div>
          </section>
        ) : (
          <div className="card flex flex-col items-center px-6 py-14 text-center">
            <ScanLine className="size-8 text-forest-700" aria-hidden="true" />
            <p className="mt-3 font-bold text-ink">Ready to scan</p>
            <p className="mt-1 max-w-sm text-sm text-muted">Price, size and stock of the item show here.</p>
          </div>
        )
      ) : (
        <section aria-labelledby="scan-list" className="card min-w-0 p-5 sm:p-6">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="scan-list" className="text-base font-bold text-ink">
              {m.label}: {countFormat.format(total)} {total === 1 ? "pair" : "pairs"}
            </h2>
            {lines.length > 0 && (
              <button type="button" onClick={() => setLines([])} className="text-sm font-semibold text-muted hover:text-critical">
                Clear list
              </button>
            )}
          </div>
          {lines.length === 0 ? (
            <p className="mt-3 rounded-2xl border border-dashed border-line px-4 py-8 text-center text-sm text-muted">Scan the first pair.</p>
          ) : (
            <>
              <ul className="mt-3 divide-y divide-line">
                {lines.map((l) => (
                  <li key={l.item.variantId} className="flex items-center gap-3 py-2.5 text-sm">
                    <Thumb url={l.item.image} alt="" size={40} className="max-sm:hidden" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold text-ink">
                        {l.item.articleNumber} {l.item.productName}
                      </span>
                      <span className="text-muted">
                        {l.item.colour}, size {l.item.size}, {l.item.stock} in stock
                      </span>
                    </span>
                    <input
                      inputMode="numeric"
                      aria-label={`Pairs of ${l.item.productName}, ${l.item.colour}, size ${l.item.size}`}
                      aria-invalid={l.quantity < 1 || (out && l.quantity > l.item.stock) || undefined}
                      value={l.quantity || ""}
                      onChange={(e) => setLines((list) => list.map((x) => (x.item.variantId === l.item.variantId ? { ...x, quantity: Number(e.target.value.replace(/\D/g, "").slice(0, 5)) } : x)))}
                      className="h-10 w-16 rounded-lg bg-white text-center font-semibold text-ink tabular-nums ring-1 ring-line focus:ring-2 focus:ring-mint-500 focus:outline-none aria-invalid:ring-critical"
                    />
                    <button type="button" onClick={() => setLines((list) => list.filter((x) => x !== l))} aria-label={`Remove ${l.item.productName}, size ${l.item.size}`} className="inline-flex size-9 items-center justify-center rounded-full text-muted hover:bg-critical-soft hover:text-critical">
                      <Trash2 className="size-4" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
              <div className="mt-4 grid gap-3 border-t border-line pt-4 sm:grid-cols-2">
                <TextInput label="Reason" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={"reason" in m ? m.reason : ""} error={result?.fieldErrors?.reason} />
                <TextInput label="Reference (optional)" maxLength={60} value={reference} onChange={(e) => setReference(e.target.value)} />
              </div>
              <div className="mt-4 flex justify-end">
                <button type="button" disabled={wrong || reason.trim().length < 3} onClick={() => (setResult(null), setReview(true))} className={cn(primarySmall, "h-11 px-5")}>
                  Review
                </button>
              </div>
            </>
          )}
          <Notice result={result} className="mt-3" />
        </section>
      )}

      <Dialog
        open={review}
        onClose={() => setReview(false)}
        title={`${"verb" in m ? m.verb : ""}: ${countFormat.format(total)} ${total === 1 ? "pair" : "pairs"}?`}
        description={`At ${branch.name}. Reason: ${reason}`}
        footer={
          <>
            <button type="button" className={secondarySmall} onClick={() => setReview(false)}>
              Change list
            </button>
            <button type="button" className={primarySmall} disabled={pending} onClick={save}>
              {pending && <LatticeLoader className="size-4" />}
              Confirm
            </button>
          </>
        }
      >
        <ul className="divide-y divide-line text-sm">
          {lines.map((l) => (
            <li key={l.item.variantId} className="flex justify-between gap-3 py-2">
              <span className="text-ink">
                {l.item.articleNumber} {l.item.colour}, size {l.item.size}
              </span>
              <span className="font-semibold text-ink tabular-nums">
                {l.item.stock} → {l.item.stock + (out ? -l.quantity : l.quantity)}
              </span>
            </li>
          ))}
        </ul>
      </Dialog>
      {codes && <ItemCodes key={codes.variantId} slug={slug} item={{ ...codes, id: codes.variantId }} can={can} onClose={() => setCodes(null)} />}
    </div>
  );
}
