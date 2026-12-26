"use client";

import { AlertTriangle, Barcode, Printer, QrCode } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { generateBarcodesAction, matchingVariantsAction, type BarcodeResult } from "@/app/actions/barcodes";
import { Swatch, Thumb } from "@/components/inventory/kit";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { Notice, primarySmall, secondarySmall } from "@/components/workspace/ui";
import type { BarcodeFilters, VariantRow } from "@/lib/barcodes/overview";
import { cn } from "@/lib/cn";
import { countFormat } from "@/lib/inventory/constants";
import { LABEL_LIMITS } from "@/lib/labels/design";
import { ItemCodes } from "./ItemCodes";
import { useSelection, writeSelection } from "./selection";

export function ItemTable({ slug, rows, total, filters, can, link }: { slug: string; rows: VariantRow[]; total: number; filters: BarcodeFilters; can: { manage: boolean; print: boolean }; link: string }) {
  const router = useRouter();
  const chosen = useSelection(slug);
  const [open, setOpen] = useState<VariantRow | null>(null);
  const [result, setResult] = useState<BarcodeResult | null>(null);
  const [pending, start] = useTransition();
  const picked = new Set(chosen);
  const allHere = rows.every((r) => picked.has(r.id));
  const set = (ids: string[], on: boolean) => {
    const next = on ? [...chosen, ...ids] : chosen.filter((x) => !ids.includes(x));
    if (new Set(next).size > LABEL_LIMITS.items) setResult({ ok: false, message: `Up to ${LABEL_LIMITS.items} items can be chosen at once.` });
    else setResult(null);
    writeSelection(slug, next);
  };
  const work = (fn: () => Promise<BarcodeResult | null>) => start(async () => setResult(await fn().catch((): BarcodeResult => ({ ok: false, message: "We couldn't reach the server. Try again." }))));
  const selecting = can.print && !link;

  return (
    <>
      {selecting && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line px-4 py-2 text-sm sm:px-5">
          <label className="flex min-h-9 items-center gap-2.5 font-semibold text-ink">
            <input type="checkbox" checked={allHere} onChange={(e) => set(rows.map((r) => r.id), e.target.checked)} className="size-4 accent-forest-800" />
            This page
          </label>
          {total > rows.length && (
            <button
              type="button"
              disabled={pending}
              className="font-semibold text-forest-800 hover:underline"
              onClick={() =>
                work(async () => {
                  const r = await matchingVariantsAction(slug, filters);
                  if (!r.ok) return r;
                  writeSelection(slug, r.ids ?? []);
                  return total > LABEL_LIMITS.items ? { ok: true, message: `The first ${LABEL_LIMITS.items} of ${countFormat.format(total)} are chosen. Use the filters to print the rest in parts.` } : null;
                })
              }
            >
              Choose all {countFormat.format(Math.min(total, LABEL_LIMITS.items))} that match
            </button>
          )}
        </div>
      )}
      <ul className="divide-y divide-line">
        {rows.map((r) => {
          const name = `${r.articleNumber}, ${r.colour}, size ${r.size}`;
          return (
            <li key={r.id} className={cn("flex items-center gap-3 px-4 py-2.5 sm:px-5", picked.has(r.id) && selecting && "bg-mint-50/70")}>
              {selecting && <input type="checkbox" checked={picked.has(r.id)} onChange={(e) => set([r.id], e.target.checked)} aria-label={`Choose ${name}`} className="size-4 shrink-0 accent-forest-800" />}
              <Thumb url={r.image} alt="" size={44} className="max-sm:hidden" />
              <div className="grid min-w-0 flex-1 gap-x-4 gap-y-0.5 text-sm md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)] md:items-center">
                <div className="min-w-0">
                  <p className="truncate font-semibold text-ink">
                    {r.articleNumber} {r.productName}
                  </p>
                  <p className="flex flex-wrap items-center gap-x-1.5 text-ink-soft">
                    <Swatch hex={r.colourHex} />
                    {r.colour}, size {r.size},
                    <span className="text-muted">
                      {r.stock} in stock{(r.status === "inactive" || r.productStatus !== "active") && `, ${r.productStatus === "active" ? "inactive" : r.productStatus}`}
                    </span>
                  </p>
                </div>
                <div className="min-w-0">
                  {r.internalBarcode ? <span className="font-mono font-semibold text-ink">{r.internalBarcode}</span> : <span className="font-semibold text-warning">No shop barcode</span>}
                  <span className="block truncate font-mono text-xs text-muted">{r.sku}</span>
                </div>
                <div className="min-w-0 text-ink-soft">
                  {r.manufacturer.length ? (
                    <span className="block truncate">
                      <span className="font-mono">{r.manufacturer[0]}</span>
                      {r.manufacturer.length > 1 && ` and ${r.manufacturer.length - 1} more`}
                    </span>
                  ) : (
                    <span className="text-muted">No manufacturer barcode</span>
                  )}
                  {r.conflict && (
                    <span className="flex items-center gap-1 text-xs font-semibold text-warning">
                      <AlertTriangle className="size-3.5" aria-hidden="true" />
                      Used on another item
                    </span>
                  )}
                </div>
              </div>
              <button type="button" onClick={() => setOpen(r)} aria-label={link ? `Link ${link} to ${name}` : `Codes of ${name}`} className={cn(link ? primarySmall : secondarySmall, "shrink-0")}>
                <QrCode className="size-4" aria-hidden="true" />
                {link ? "Link here" : <span className="max-sm:sr-only">Codes</span>}
              </button>
            </li>
          );
        })}
      </ul>

      {(result || (selecting && chosen.length > 0)) && (
        <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-2 border-t border-line bg-white/95 px-4 py-3 backdrop-blur sm:px-5">
          {selecting && chosen.length > 0 && (
            <>
              <p className="me-auto text-sm font-semibold text-ink" role="status">
                {countFormat.format(chosen.length)} chosen
              </p>
              <button type="button" className={secondarySmall} onClick={() => writeSelection(slug, [])}>
                Clear
              </button>
              {can.manage && (
                <button
                  type="button"
                  disabled={pending}
                  className={secondarySmall}
                  onClick={() =>
                    work(async () => {
                      let done = 0;
                      for (;;) {
                        const r = await generateBarcodesAction(slug, { ids: chosen });
                        if (!r.ok) return r;
                        done += r.done ?? 0;
                        if (!r.remaining) break;
                      }
                      router.refresh();
                      return { ok: true, message: done ? `${countFormat.format(done)} ${done === 1 ? "barcode" : "barcodes"} created.` : "These items already have shop barcodes." };
                    })
                  }
                >
                  {pending ? <LatticeLoader className="size-4" /> : <Barcode className="size-4" aria-hidden="true" />}
                  Create missing barcodes
                </button>
              )}
              <button type="button" className={primarySmall} onClick={() => router.push(`/w/${slug}/barcodes/print?from=selection`)}>
                <Printer className="size-4" aria-hidden="true" />
                Print labels
              </button>
            </>
          )}
          <Notice result={result} className="w-full" />
        </div>
      )}
      {open && <ItemCodes key={open.id} slug={slug} item={open} linkCode={link || undefined} can={can} onClose={() => setOpen(null)} onLinked={() => router.refresh()} />}
    </>
  );
}
