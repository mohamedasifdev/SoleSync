"use client";

import { Pencil, Printer, QrCode, ScanBarcode } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useState, useTransition } from "react";
import { saveBarcodeGridAction, type BarcodeResult } from "@/app/actions/barcodes";
import { updateVariantAction, type InventoryResult } from "@/app/actions/inventory";
import { BarcodeGrid } from "@/components/barcodes/BarcodeGrid";
import { ItemCodes } from "@/components/barcodes/ItemCodes";
import { Notice, TextInput, primarySmall, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { formatPaise, paiseToInput } from "@/lib/inventory/constants";
import { productImageUrl } from "@/lib/inventory/images";
import type { VariantView } from "@/lib/inventory/products";
import { Dialog, Swatch } from "./kit";

/**
 * Every size and colour of a product with its identifiers. The codes of each
 * open in a dialog; owners can also set prices, an image and the status.
 */
export function VariantList({
  slug,
  product,
  codes,
  variants,
  images,
  productPrice,
  productCost,
  canEdit,
  showCost,
}: {
  slug: string;
  product: { id: string; name: string; articleNumber: string };
  /** What the member may do with barcodes and labels. */
  codes: { manage: boolean; print: boolean };
  variants: VariantView[];
  images: { id: string; url: string }[];
  productPrice: number;
  productCost: number | null;
  canEdit: boolean;
  showCost: boolean;
}) {
  const [editing, setEditing] = useState<VariantView | null>(null);
  const [open, setOpen] = useState<VariantView | null>(null);
  const [grid, setGrid] = useState(false);
  return (
    <>
      {(codes.manage || codes.print) && (
        <div className="mb-3 flex flex-wrap gap-2">
          {codes.print && (
            <Link href={`/w/${slug}/barcodes/print?from=product&id=${product.id}`} className={secondarySmall}>
              <Printer className="size-4" aria-hidden="true" />
              Print labels
            </Link>
          )}
          {codes.manage && (
            <button type="button" onClick={() => setGrid(true)} className={secondarySmall}>
              <ScanBarcode className="size-4" aria-hidden="true" />
              Link box barcodes
            </button>
          )}
        </div>
      )}
      <div className="relative -mx-5 overflow-x-auto sm:-mx-6">
        <table className="w-full min-w-[44rem] text-sm">
          <caption className="sr-only">Sizes and colours with SKU, item code, barcode, price and status</caption>
          <thead>
            <tr className="border-b border-line text-left text-xs text-muted">
              <th scope="col" className="py-2 ps-5 pe-3 font-medium sm:ps-6">
                Colour, size
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                SKU
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Item code
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Barcode
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Price
              </th>
              {showCost && (
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Cost
                </th>
              )}
              <th scope="col" className="px-3 py-2 font-medium">
                Status
              </th>
              {canEdit && (
                <th scope="col" className="py-2 ps-3 pe-5 sm:pe-6">
                  <span className="sr-only">Edit</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {variants.map((v) => (
              <tr key={v.id} className={cn("border-b border-line/70 last:border-0", v.status === "inactive" && "text-muted")}>
                <th scope="row" className="py-2.5 ps-5 pe-3 text-left font-normal sm:ps-6">
                  <span className="inline-flex items-center gap-2 font-semibold text-ink">
                    <Swatch hex={v.colourHex} />
                    {v.colour}, {v.size}
                  </span>
                </th>
                <td className="px-3 py-2.5 font-mono text-xs text-ink-soft">{v.sku}</td>
                <td className="px-3 py-2.5 text-ink-soft tabular-nums">{v.itemCode}</td>
                <td className="px-3 py-2.5 text-ink-soft">
                  <button type="button" onClick={() => setOpen(v)} aria-label={`Barcodes and QR of ${v.colour}, size ${v.size}`} className="-mx-1.5 inline-flex items-center gap-2 rounded-lg px-1.5 py-1 text-left hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-mint-500">
                    <QrCode className="size-4 shrink-0 text-forest-700" aria-hidden="true" />
                    <span className="font-mono">
                      {v.internalBarcode || <span className="font-sans text-warning">Not created</span>}
                      {v.barcode && <span className={cn("block text-xs", v.barcodeIssue === "conflict" ? "text-warning" : "text-muted")}>{v.barcode}</span>}
                    </span>
                  </button>
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  {formatPaise(v.sellingPrice ?? productPrice)}
                  {v.sellingPrice !== null && <span className="block text-[11px] text-muted">own price</span>}
                </td>
                {showCost && (
                  <td className="px-3 py-2.5 text-right text-ink-soft tabular-nums">
                    {formatPaise(v.purchasePrice ?? productCost)}
                    {v.purchasePrice !== null && <span className="block text-[11px] text-muted">own cost</span>}
                  </td>
                )}
                <td className="px-3 py-2.5">
                  <span className={cn("text-xs font-semibold", v.status === "active" ? "text-forest-800" : "text-warning")}>{v.status === "active" ? "Active" : "Inactive"}</span>
                </td>
                {canEdit && (
                  <td className="py-2.5 ps-3 pe-5 text-right sm:pe-6">
                    <button type="button" onClick={() => setEditing(v)} className="inline-flex size-9 items-center justify-center rounded-full text-ink-soft hover:bg-mint-50 focus-visible:outline-2 focus-visible:outline-mint-500" aria-label={`Edit ${v.colour}, size ${v.size}`}>
                      <Pencil className="size-4" aria-hidden="true" />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open && <ItemCodes key={open.id} slug={slug} item={{ ...open, productId: product.id, productName: product.name, articleNumber: product.articleNumber, conflict: open.barcodeIssue === "conflict" }} can={codes} onClose={() => setOpen(null)} />}
      {grid && <GridDialog slug={slug} productId={product.id} variants={variants} onClose={() => setGrid(false)} />}
      {editing && <VariantDialog key={editing.id} slug={slug} variant={editing} images={images} showCost={showCost} onClose={() => setEditing(null)} />}
    </>
  );
}

/** Manufacturer barcodes of every size and colour in one go. */
function GridDialog({ slug, productId, variants, onClose }: { slug: string; productId: string; variants: VariantView[]; onClose: () => void }) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(variants.map((v) => [v.id, v.barcode])));
  const [result, setResult] = useState<BarcodeResult | null>(null);
  const [pending, start] = useTransition();
  const colours = [...new Map(variants.map((v) => [v.colour, { name: v.colour, hex: v.colourHex }])).values()];
  const sizes = [...new Set(variants.map((v) => v.size))];
  return (
    <Dialog
      open
      onClose={onClose}
      title="Link box barcodes"
      description="The barcodes printed by the manufacturer. Empty a box to remove its link."
      size="xl"
      footer={
        <>
          <button type="button" className={secondarySmall} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={primarySmall}
            disabled={pending}
            onClick={() =>
              start(async () => {
                const cells = variants.filter((v) => (values[v.id] ?? "").trim() !== v.barcode).map((v) => ({ variantId: v.id, code: values[v.id] ?? "" }));
                if (!cells.length) return onClose();
                const r = await saveBarcodeGridAction(slug, productId, cells).catch((): BarcodeResult => ({ ok: false, message: "We couldn't reach the server. Try again." }));
                setResult(r);
                if (r.ok) onClose();
              })
            }
          >
            {pending ? "Saving…" : "Save barcodes"}
          </button>
        </>
      }
    >
      <BarcodeGrid sizes={sizes} colours={colours} cellId={(size, colour) => variants.find((v) => v.size === size && v.colour === colour)?.id ?? null} values={values} onChange={setValues} errors={result?.errors} enabled={!pending} />
      {result && !result.ok && <Notice result={result} className="mt-3" />}
    </Dialog>
  );
}

function VariantDialog({ slug, variant, images, showCost, onClose }: { slug: string; variant: VariantView; images: { id: string; url: string }[]; showCost: boolean; onClose: () => void }) {
  const [v, setV] = useState({
    barcode: variant.barcode,
    sellingPrice: paiseToInput(variant.sellingPrice),
    purchasePrice: paiseToInput(variant.purchasePrice),
    imageAssetId: variant.imageAssetId ?? "",
    status: variant.status,
  });
  const [result, setResult] = useState<InventoryResult | null>(null);
  const [pending, start] = useTransition();
  const e = result?.fieldErrors ?? {};
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${variant.colour}, size ${variant.size}`}
      description={<span className="font-mono text-xs">{variant.sku}</span>}
      footer={
        <>
          <button type="button" className={secondarySmall} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={primarySmall}
            disabled={pending}
            onClick={() =>
              start(async () => {
                const payload = showCost ? v : { ...v, purchasePrice: paiseToInput(variant.purchasePrice) };
                const r = await updateVariantAction(slug, variant.id, payload).catch(() => ({ ok: false, message: "We couldn't reach the server." }) as InventoryResult);
                setResult(r);
                if (r.ok) onClose();
              })
            }
          >
            {pending ? "Saving…" : "Save"}
          </button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextInput label="Manufacturer barcode (optional)" className="sm:col-span-2" value={v.barcode} error={e.barcode} hint="The barcode printed on the box, if any. Must be unique in your shop." onChange={(x) => setV({ ...v, barcode: x.target.value })} />
        <TextInput label="Own selling price (₹, optional)" inputMode="decimal" value={v.sellingPrice} error={e.sellingPrice} hint="Leave empty to use the product price." onChange={(x) => setV({ ...v, sellingPrice: x.target.value })} />
        {showCost && <TextInput label="Own purchase price (₹, optional)" inputMode="decimal" value={v.purchasePrice} error={e.purchasePrice} hint="Leave empty to use the product cost." onChange={(x) => setV({ ...v, purchasePrice: x.target.value })} />}
        <fieldset className="sm:col-span-2">
          <legend className="text-sm font-semibold text-ink">Status</legend>
          <div className="mt-1.5 flex gap-2">
            {(["active", "inactive"] as const).map((s) => (
              <label key={s} className={cn("inline-flex h-9 cursor-pointer items-center rounded-full px-3.5 text-sm font-semibold ring-1 has-focus-visible:ring-2 has-focus-visible:ring-mint-500", v.status === s ? "bg-forest-900 text-white ring-forest-900" : "bg-white text-ink-soft ring-line")}>
                <input type="radio" className="sr-only" checked={v.status === s} onChange={() => setV({ ...v, status: s })} />
                {s === "active" ? "Active" : "Inactive"}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="sm:col-span-2">
          <legend className="text-sm font-semibold text-ink">Image for this size and colour</legend>
          {images.length === 0 ? (
            <p className="mt-1 text-sm text-muted">Add images to the product first; then pick one here.</p>
          ) : (
            <div className="mt-1.5 flex flex-wrap gap-2">
              <label className={cn("flex size-16 cursor-pointer items-center justify-center rounded-xl text-xs font-semibold ring-1 has-focus-visible:ring-2 has-focus-visible:ring-mint-500", !v.imageAssetId ? "bg-forest-900 text-white ring-forest-900" : "bg-white text-ink-soft ring-line")}>
                <input type="radio" className="sr-only" checked={!v.imageAssetId} onChange={() => setV({ ...v, imageAssetId: "" })} />
                Product
              </label>
              {images.map((img, i) => (
                <label key={img.id} className={cn("relative size-16 cursor-pointer overflow-hidden rounded-xl ring-1 has-focus-visible:ring-2 has-focus-visible:ring-mint-500", v.imageAssetId === img.id ? "ring-3 ring-forest-700" : "ring-line")}>
                  <input type="radio" className="sr-only" checked={v.imageAssetId === img.id} onChange={() => setV({ ...v, imageAssetId: img.id })} aria-label={`Image ${i + 1}`} />
                  <Image src={productImageUrl(img.url, 128)!} alt="" fill unoptimized className="object-cover" />
                </label>
              ))}
            </div>
          )}
          {e.imageAssetId && <p className="mt-1.5 text-sm font-medium text-critical">{e.imageAssetId}</p>}
        </fieldset>
        {result && !result.ok && !result.fieldErrors && <Notice result={result} className="sm:col-span-2" />}
      </div>
    </Dialog>
  );
}
