import "server-only";
import { Types } from "mongoose";
import { cleanScan, isBarcodeFormat, lookupKeys, MAX_SCAN_LENGTH, readQr, writtenForms } from "@/lib/barcodes/codes";
import { compareSizes, normalizeKey } from "@/lib/inventory/constants";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { Barcode } from "@/models/Barcode";
import { Inventory } from "@/models/Inventory";
import { Product } from "@/models/Product";
import { ProductVariant, type VariantDoc } from "@/models/ProductVariant";
import { WORKFLOWS, type MatchType, type ScanEvent, type ScanItem, type ScanResult } from "./contract";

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

export async function scanItems(ctx: WorkspaceContext, branchId: string, variants: VariantDoc[]): Promise<ScanItem[]> {
  if (!variants.length) return [];
  const shopId = ctx.shop.id;
  const [products, stock] = await Promise.all([
    Product.find({ shopId, _id: { $in: [...new Set(variants.map((v) => String(v.productId)))].map(oid) } }).select("name articleNumber sizeSystem status mrp sellingPrice gstRate images colours").lean(),
    Inventory.find({ shopId, branchId: oid(branchId), variantId: { $in: variants.map((v) => v._id) } }).select("variantId quantity").lean(),
  ]);
  const productOf = new Map(products.map((p) => [String(p._id), p]));
  const qty = new Map(stock.map((s) => [String(s.variantId), s.quantity]));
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

const nameOf = (i: ScanItem) => `${i.productName}, ${i.colour}, size ${i.size}`;

/** The branch must already be checked against the member's own branches. */
export async function resolveScan(ctx: WorkspaceContext, event: Pick<ScanEvent, "eventId" | "value" | "format" | "branchId" | "workflow">): Promise<ScanResult> {
  const shopId = ctx.shop.id;
  const code = cleanScan(event.value);
  const { anyStatus } = WORKFLOWS[event.workflow] as { anyStatus?: true };
  const state = (i: ScanItem) => (anyStatus ? { status: "ok" as const, message: nameOf(i) } : stateOf(i));
  const answer = (status: ScanResult["status"], message: string, rest: Partial<ScanResult> = {}): ScanResult => ({ v: 1, eventId: event.eventId, status, code: code.slice(0, 80), message, matchedBy: null, item: null, choices: [], ...rest });

  if (!code || code.length > MAX_SCAN_LENGTH) return answer("invalid", "This code could not be read. Scan it again.");
  const qr = readQr(code);
  if (qr?.kind === "bill") return answer("invalid", "This is the QR code of a customer's bill, not a product.");
  if (qr?.kind === "link") return answer("invalid", "This QR code is a web link, not a product.");
  if (qr?.kind === "bad-product") return answer("invalid", "This product QR code is damaged or from a newer version. Scan the barcode instead.");

  let matchedBy: MatchType = "product_qr";
  let variants: VariantDoc[] = [];
  if (qr?.kind === "product") {
    variants = await ProductVariant.find({ shopId, _id: oid(qr.variantId) }).lean();
  } else {
    const hint = isBarcodeFormat(event.format) ? event.format : null;
    const keys = lookupKeys(code, hint);
    const [rows, typed] = await Promise.all([
      Barcode.find({ shopId, key: { $in: keys } }).lean(),
      // The field on the variant too: numbers typed before the registry existed, and ones flagged as a conflict.
      ProductVariant.find({ shopId, barcode: { $in: keys.flatMap(writtenForms) } }).lean(),
    ]);
    // An exact reading of the code wins over the expanded form of a possible UPC-E.
    const best = keys.find((k) => rows.some((r) => r.key === k));
    const row = rows.find((r) => r.key === best);
    if (row?.status === "retired" && !typed.length) return answer("retired", `${code} belonged to an item that was deleted. Label it again.`, { matchedBy: "internal_barcode" });
    const mapped = row && row.status === "active" ? await ProductVariant.find(row.variantId ? { shopId, _id: row.variantId } : { shopId, productId: row.productId }).limit(MAX_CHOICES).lean() : [];
    variants = [...new Map([...mapped, ...typed].map((v) => [String(v._id), v])).values()];
    matchedBy = row?.kind === "internal" ? "internal_barcode" : "manufacturer_barcode";
    if (!variants.length) {
      variants = await ProductVariant.find({ shopId, sku: code.toUpperCase() }).lean();
      matchedBy = "sku";
    }
  }

  const items = await scanItems(ctx, event.branchId, variants);
  if (!items.length) return answer("unknown", qr ? "This product QR code is not from your shop, or the item was deleted." : `No product in your shop has the code ${code.slice(0, 40)}.`);
  if (items.length === 1) return { ...answer("ok", nameOf(items[0])), ...state(items[0]), matchedBy, item: items[0] };

  // Only sizes that can be used are offered; if none can, the first says why.
  const usable = items.filter((i) => state(i).status === "ok");
  if (usable.length === 1 && variants.length === items.length && new Set(items.map((i) => i.productId)).size === 1) return { ...answer("ok", nameOf(usable[0])), matchedBy, item: usable[0] };
  if (!usable.length) return { ...answer("unknown", ""), ...state(items[0]), matchedBy, item: items[0] };
  const one = new Set(usable.map((i) => i.productId)).size === 1;
  return answer("ambiguous", one ? `This barcode is on every size of ${usable[0].productName}. Choose the size.` : "Two products share this barcode. Choose the right one.", { matchedBy, choices: usable });
}

function stateOf(i: ScanItem): Pick<ScanResult, "status" | "message"> {
  if (i.productStatus === "archived") return { status: "archived", message: `${nameOf(i)} is archived. Restore the product to use it.` };
  if (i.productStatus === "inactive") return { status: "inactive", message: `${i.productName} is marked inactive.` };
  if (i.variantStatus === "inactive") return { status: "inactive", message: `${nameOf(i)} is marked inactive.` };
  return { status: "ok", message: nameOf(i) };
}
