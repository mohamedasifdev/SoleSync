"use client";

import { Pencil } from "lucide-react";
import Image from "next/image";
import { useState, useTransition } from "react";
import { updateVariantAction, type InventoryResult } from "@/app/actions/inventory";
import { Notice, TextInput, primarySmall, secondarySmall } from "@/components/workspace/ui";
import { cn } from "@/lib/cn";
import { formatPaise, paiseToInput } from "@/lib/inventory/constants";
import { productImageUrl } from "@/lib/inventory/images";
import type { VariantView } from "@/lib/inventory/products";
import { Dialog, Swatch } from "./kit";

/**
 * Every size and colour of a product with its identifiers. Owners can set a
 * manufacturer barcode, price overrides, a variant image and its status.
 */
export function VariantList({
  slug,
  variants,
  images,
  productPrice,
  productCost,
  canEdit,
  showCost,
}: {
  slug: string;
  variants: VariantView[];
  images: { id: string; url: string }[];
  productPrice: number;
  productCost: number | null;
  canEdit: boolean;
  showCost: boolean;
}) {
  const [editing, setEditing] = useState<VariantView | null>(null);
  return (
    <>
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
                <td className="px-3 py-2.5 text-ink-soft">{v.barcode || <span className="text-muted">None</span>}</td>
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
      {editing && <VariantDialog key={editing.id} slug={slug} variant={editing} images={images} showCost={showCost} onClose={() => setEditing(null)} />}
    </>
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
