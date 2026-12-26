"use client";

import { Printer, Trash2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, useTransition } from "react";
import { addBarcodeAction, generateBarcodesAction, productBarcodesAction, removeBarcodeAction, type BarcodeResult } from "@/app/actions/barcodes";
import { Dialog } from "@/components/inventory/kit";
import { LatticeLoader } from "@/components/ui/LatticeLoader";
import { Notice, inputClass, primarySmall, secondarySmall } from "@/components/workspace/ui";
import { BARCODE_FORMATS, formatLabel } from "@/lib/barcodes/codes";
import type { BarcodeView } from "@/lib/barcodes/registry";
import { cn } from "@/lib/cn";
import { BarcodeSvg, CopyButton, DownloadBarcode, DownloadQr, ProductQrSvg } from "./codes";
import { CodeCapture } from "./CodeCapture";

export type CodeItem = { id: string; productId: string; productName: string; articleNumber: string; sku: string; size: string; colour: string; internalBarcode: string; conflict?: boolean };

/** Every code of one size and colour: the shop's own barcode, the QR code, and the manufacturers' barcodes linked to it. */
export function ItemCodes({ slug, item, linkCode, can, onClose, onLinked }: { slug: string; item: CodeItem; linkCode?: string; can: { manage: boolean; print: boolean }; onClose: () => void; onLinked?: () => void }) {
  const [codes, setCodes] = useState<BarcodeView[] | null>(null);
  const [internal, setInternal] = useState(item.internalBarcode);
  const [code, setCode] = useState(linkCode ?? "");
  const [scanned, setScanned] = useState<{ code: string; format: string | null } | null>(null);
  const [format, setFormat] = useState("");
  const [whole, setWhole] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [result, setResult] = useState<BarcodeResult | null>(null);
  const [pending, start] = useTransition();
  const name = { sku: item.sku, title: `${item.articleNumber} ${item.productName}`, detail: `${item.colour}, size ${item.size}` };

  const load = useCallback(async () => {
    const r = await productBarcodesAction(slug, item.productId).catch(() => null);
    if (r?.ok) setCodes(r.codes ?? []);
    else setResult({ ok: false, message: r?.message ?? "The barcodes could not be loaded. Check your connection." });
  }, [slug, item.productId]);
  useEffect(() => {
    let live = true;
    productBarcodesAction(slug, item.productId).then(
      (r) => live && (r.ok ? setCodes(r.codes ?? []) : setResult(r)),
      () => live && setResult({ ok: false, message: "The barcodes could not be loaded. Check your connection." }),
    );
    return () => {
      live = false;
    };
  }, [slug, item.productId]);

  const act = (fn: () => Promise<BarcodeResult>, then?: () => void) =>
    start(async () => {
      const r = await fn().catch((): BarcodeResult => ({ ok: false, message: "We couldn't reach the server. Try again." }));
      setResult(r);
      if (!r.ok) return;
      then?.();
      await load();
    });
  const add = () =>
    act(
      () => addBarcodeAction(slug, { productId: item.productId, variantId: whole ? null : item.id, code, format: format || (scanned?.code === code ? scanned.format : null), source: scanned?.code === code ? "scan" : "manual" }),
      () => {
        setCode("");
        setFormat("");
        onLinked?.();
      },
    );
  const manufacturer = codes?.filter((c) => c.kind === "manufacturer" && (c.variantId === item.id || c.variantId === null)) ?? [];

  return (
    <Dialog open onClose={onClose} title={`${item.colour}, size ${item.size}`} description={`${item.articleNumber} ${item.productName}, ${item.sku}`} size="lg">
      <div className="grid gap-5 sm:grid-cols-2">
        <section aria-labelledby="own-code" className="flex flex-col rounded-2xl p-4 ring-1 ring-line">
          <h3 id="own-code" className="text-sm font-bold text-ink">
            Shop barcode
          </h3>
          {internal ? (
            <>
              <BarcodeSvg code={internal} className="mt-3 h-20 w-full" />
              <p className="mt-1 text-center font-mono text-lg font-semibold tracking-widest text-ink">{internal}</p>
              <p className="mt-2 text-xs text-muted">Code 128. The same for every pair of this size and colour.</p>
              <div className="mt-auto flex flex-wrap gap-2 pt-3">
                <CopyButton value={internal} label="Copy" />
                <DownloadBarcode code={internal} item={name} />
              </div>
            </>
          ) : (
            <div className="mt-3 text-sm text-muted">
              <p>This size has no shop barcode yet.</p>
              {can.manage && (
                <button
                  type="button"
                  disabled={pending}
                  className={cn(primarySmall, "mt-3")}
                  onClick={() =>
                    start(async () => {
                      const r = await generateBarcodesAction(slug, { ids: [item.id] }).catch((): BarcodeResult => ({ ok: false, message: "We couldn't reach the server. Try again." }));
                      const list = r.ok ? await productBarcodesAction(slug, item.productId).catch(() => null) : null;
                      if (list?.ok) {
                        setCodes(list.codes ?? []);
                        setInternal(list.codes?.find((c) => c.kind === "internal" && c.variantId === item.id)?.code ?? "");
                      }
                      setResult(r.ok ? { ok: true, message: "Barcode created." } : r);
                      onLinked?.();
                    })
                  }
                >
                  Create barcode
                </button>
              )}
            </div>
          )}
        </section>
        <section aria-labelledby="qr-code" className="flex flex-col rounded-2xl p-4 ring-1 ring-line">
          <h3 id="qr-code" className="text-sm font-bold text-ink">
            Product QR
          </h3>
          <ProductQrSvg variantId={item.id} title={name.detail} className="mx-auto mt-2 size-32" />
          <p className="mt-2 text-xs text-muted">Holds only a product reference. It opens nothing without signing in to SoleSync.</p>
          <div className="mt-auto flex flex-wrap gap-2 pt-3">
            <DownloadQr variantId={item.id} item={name} />
            {can.print && (
              <Link href={`/w/${slug}/barcodes/print?ids=${item.id}`} className={secondarySmall}>
                <Printer className="size-4" aria-hidden="true" />
                Print label
              </Link>
            )}
          </div>
        </section>
      </div>

      <section aria-labelledby="maker-codes" className="mt-5">
        <h3 id="maker-codes" className="text-sm font-bold text-ink">
          Manufacturer barcodes
        </h3>
        {item.conflict && <p className="mt-2 rounded-xl bg-warning-soft px-3 py-2 text-sm text-ink">The barcode typed on this size already belongs to another item, so scanning it does not find this one. Remove it from one of them.</p>}
        {!codes && !result ? (
          <p className="mt-3 flex items-center gap-2 text-sm text-muted" role="status">
            <LatticeLoader className="size-4" />
            Loading
          </p>
        ) : manufacturer.length === 0 ? (
          <p className="mt-2 text-sm text-muted">None linked. A manufacturer barcode works at the counter once it is linked here.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line rounded-xl ring-1 ring-line">
            {manufacturer.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                <span className="font-mono font-semibold text-ink">{c.code}</span>
                <span className="text-muted">
                  {formatLabel(c.format)}
                  {c.variantId === null && ", the whole product"}
                </span>
                {can.manage &&
                  (removing === c.id ? (
                    <span className="ms-auto flex items-center gap-2">
                      <button type="button" className={secondarySmall} onClick={() => setRemoving(null)}>
                        Keep
                      </button>
                      <button type="button" disabled={pending} className={cn(secondarySmall, "text-critical")} onClick={() => act(() => removeBarcodeAction(slug, c.id), () => setRemoving(null))}>
                        Remove link
                      </button>
                    </span>
                  ) : (
                    <button type="button" onClick={() => setRemoving(c.id)} aria-label={`Remove ${c.code}`} className="ms-auto inline-flex size-9 items-center justify-center rounded-full text-muted hover:bg-critical-soft hover:text-critical focus-visible:outline-2 focus-visible:outline-mint-500">
                      <Trash2 className="size-4" aria-hidden="true" />
                    </button>
                  ))}
              </li>
            ))}
          </ul>
        )}

        {can.manage && (
          <form
            className="mt-4 rounded-2xl bg-mint-50/60 p-4 ring-1 ring-line"
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
          >
            <label htmlFor="new-code" className="text-sm font-semibold text-ink">
              Link a barcode
            </label>
            <div className="mt-1.5 flex gap-2">
              <input id="new-code" value={code} onChange={(e) => setCode(e.target.value)} maxLength={48} autoComplete="off" spellCheck={false} placeholder="Scan the box or type the number" className={cn(inputClass, "font-mono")} />
              <button type="submit" disabled={pending || !code.trim()} className={cn(primarySmall, "h-11 shrink-0")}>
                {pending && <LatticeLoader className="size-4" />}
                Link
              </button>
            </div>
            <label className="mt-3 flex flex-wrap items-center gap-2 text-sm text-ink-soft">
              Barcode type
              <select value={format} onChange={(e) => setFormat(e.target.value)} className={cn(inputClass, "h-10 w-auto!")}>
                <option value="">Find by itself</option>
                {BARCODE_FORMATS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>
            <fieldset className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
              <legend className="sr-only">What this barcode stands for</legend>
              {(
                [
                  [false, "This size and colour"],
                  [true, "Every size of this product"],
                ] as const
              ).map(([v, label]) => (
                <label key={label} className="flex min-h-9 items-center gap-2 text-ink-soft">
                  <input type="radio" name="covers" checked={whole === v} onChange={() => setWhole(v)} className="size-4 accent-forest-800" />
                  {label}
                </label>
              ))}
            </fieldset>
            {whole && <p className="mb-2 text-sm text-muted">Scanning it will ask which size, every time.</p>}
            <CodeCapture
              enabled={!pending}
              onCode={(c, format) => {
                setCode(c);
                setScanned({ code: c, format });
                setResult(null);
              }}
              className="mt-1"
            />
          </form>
        )}
        <Notice result={result} className="mt-3" />
      </section>
    </Dialog>
  );
}
