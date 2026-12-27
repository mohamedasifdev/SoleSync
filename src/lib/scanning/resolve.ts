import "server-only";
import { Types } from "mongoose";
import { writtenForms } from "@/lib/barcodes/codes";
import { compareSizes, normalizeKey } from "@/lib/inventory/constants";
import { deviceHere } from "@/lib/offline/here";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { Barcode } from "@/models/Barcode";
import { availableTo, Inventory } from "@/models/Inventory";
import { Product } from "@/models/Product";
import { ProductVariant, type VariantDoc } from "@/models/ProductVariant";
import type { MatchType, ScanEvent, ScanItem, ScanResult } from "./contract";
import { readScan } from "./decide";

/**
 * The one place a scanned code becomes a product. Billing, receiving, stock,
 * counting, transfers and returns all use it, so a code means the same thing
 * everywhere. It only reads: nothing changes because something was scanned.
 *
 * It never guesses. A code that fits two items comes back as a choice, and
 * a code of another shop is simply unknown here.
 */

const oid = (id: string) => new Types.ObjectId(id);
const MAX_CHOICES = 200;

/** `selling`: count only pairs that may be sold here, leaving out those set aside for other offline counters. */
export async function scanItems(ctx: WorkspaceContext, branchId: string, variants: VariantDoc[], selling = false): Promise<ScanItem[]> {
  if (!variants.length) return [];
  const shopId = ctx.shop.id;
  const [products, stock, holder] = await Promise.all([
    Product.find({ shopId, _id: { $in: [...new Set(variants.map((v) => String(v.productId)))].map(oid) } }).select("name articleNumber sizeSystem status mrp sellingPrice gstRate images colours").lean(),
    Inventory.find({ shopId, branchId: oid(branchId), variantId: { $in: variants.map((v) => v._id) } }).select("variantId quantity offlineHolds").lean(),
    selling ? deviceHere(ctx, branchId) : null,
  ]);
  const productOf = new Map(products.map((p) => [String(p._id), p]));
  const qty = new Map(stock.map((s) => [String(s.variantId), selling ? availableTo(s, holder) : s.quantity]));
  const order = (v: VariantDoc) => (productOf.get(String(v.productId))?.colours ?? []).findIndex((c) => normalizeKey(c.name) === v.colourKey);
  return variants
    .filter((v) => productOf.has(String(v.productId)))
    .sort((a, b) => String(a.productId).localeCompare(String(b.productId)) || order(a) - order(b) || compareSizes(a.size, b.size))
    .map((v) => {
      const p = productOf.get(String(v.productId))!;
      const own = v.imageAssetId ? (p.images ?? []).find((i) => String(i.assetId) === String(v.imageAssetId))?.url : null;
      return {
        variantId: String(v._id),
        productId: String(p._id),
        productName: p.name,
        articleNumber: p.articleNumber,
        sku: v.sku,
        itemCode: v.itemCode,
        internalBarcode: v.internalBarcode ?? "",
        size: v.size,
        sizeSystem: p.sizeSystem,
        colour: v.colour,
        colourHex: v.colourHex ?? "",
        image: own ?? p.images?.[0]?.url ?? null,
        pricePaise: v.sellingPrice ?? p.sellingPrice,
        mrpPaise: p.mrp,
        gstRate: p.gstRate,
        stock: qty.get(String(v._id)) ?? 0,
        productStatus: p.status as ScanItem["productStatus"],
        variantStatus: v.status === "inactive" ? "inactive" : "active",
      };
    });
}

/** The branch must already be checked against the member's own branches. */
export async function resolveScan(ctx: WorkspaceContext, event: Pick<ScanEvent, "eventId" | "value" | "format" | "branchId" | "workflow">): Promise<ScanResult> {
  const shopId = ctx.shop.id;
  const scan = readScan(event);
  if (scan.refused) return scan.refused;

  let matchedBy: MatchType = "product_qr";
  let variants: VariantDoc[] = [];
  if (scan.variantId) {
    variants = await ProductVariant.find({ shopId, _id: oid(scan.variantId) }).lean();
  } else {
    const { keys } = scan;
    const [rows, typed] = await Promise.all([
      Barcode.find({ shopId, key: { $in: keys } }).lean(),
      // The field on the variant too: numbers typed before the registry existed, and ones flagged as a conflict.
      ProductVariant.find({ shopId, barcode: { $in: keys.flatMap(writtenForms) } }).lean(),
    ]);
    // An exact reading of the code wins over the expanded form of a possible UPC-E.
    const best = keys.find((k) => rows.some((r) => r.key === k));
    const row = rows.find((r) => r.key === best);
    if (row?.status === "retired" && !typed.length) return scan.retired();
    const mapped = row && row.status === "active" ? await ProductVariant.find(row.variantId ? { shopId, _id: row.variantId } : { shopId, productId: row.productId }).limit(MAX_CHOICES).lean() : [];
    variants = [...new Map([...mapped, ...typed].map((v) => [String(v._id), v])).values()];
    matchedBy = row?.kind === "internal" ? "internal_barcode" : "manufacturer_barcode";
    if (!variants.length) {
      variants = await ProductVariant.find({ shopId, sku: scan.code.toUpperCase() }).lean();
      matchedBy = "sku";
    }
  }
  return scan.conclude(await scanItems(ctx, event.branchId, variants, event.workflow === "billing"), variants.length, matchedBy);
}
