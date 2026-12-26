import "server-only";
import { Types } from "mongoose";
import { compareSizes, normalizeKey } from "@/lib/inventory/constants";
import { productsByBarcode } from "@/lib/inventory/products";
import { stockScope } from "@/lib/inventory/scope";
import { audit } from "@/lib/rbac/audit";
import type { WorkspaceContext } from "@/lib/rbac/context";
import type { Outcome } from "@/lib/rbac/team";
import { Barcode } from "@/models/Barcode";
import { Category } from "@/models/Category";
import { Inventory } from "@/models/Inventory";
import { Product } from "@/models/Product";
import { ProductVariant, type VariantDoc } from "@/models/ProductVariant";
import { NEEDS_BARCODE, backfillInternal, registerTyped } from "./backfill";
import { cleanScan, lookupKeys, writtenForms } from "./codes";
import { collections, type Actor } from "./registry";

/** Figures and lists for the Barcode & Labels pages, and giving barcodes to many items at once. */

const oid = (id: string) => new Types.ObjectId(id);
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isId = (s: string | undefined): s is string => Boolean(s && Types.ObjectId.isValid(s));

export type BarcodeFilters = { q?: string; category?: string; brand?: string; size?: string; colour?: string; branch?: string; have?: string; status?: string; page?: number };
export const HAVE_OPTIONS = [
  { value: "", label: "Any barcode" },
  { value: "none", label: "No barcode at all" },
  { value: "no-internal", label: "No shop barcode" },
  { value: "internal", label: "Has shop barcode" },
  { value: "manufacturer", label: "Has manufacturer barcode" },
  { value: "no-manufacturer", label: "No manufacturer barcode" },
  { value: "conflict", label: "Barcode conflicts" },
] as const;
const PAGE = 50;

/** Items linked to a manufacturer's barcode, their own or one for the whole product. */
async function mapped(shopId: Types.ObjectId): Promise<Record<string, unknown>> {
  const [variantIds, productIds] = await Promise.all([Barcode.distinct("variantId", { shopId, kind: "manufacturer", status: "active", variantId: { $ne: null } }), Barcode.distinct("productId", { shopId, kind: "manufacturer", status: "active", variantId: null })]);
  return { $or: [{ _id: { $in: variantIds } }, { productId: { $in: productIds } }, { barcode: { $gt: "" }, barcodeIssue: { $ne: "conflict" } }] };
}

export async function barcodeOverview(ctx: WorkspaceContext) {
  const shopId = ctx.shop.id;
  const active = (await Product.find({ shopId, status: "active" }).select("_id").lean()).map((p) => p._id);
  const sellable = { shopId, status: "active" as const, productId: { $in: active } };
  const linked = await mapped(shopId);
  const [total, internal, manufacturer, neither, codes, conflicts, anyMissing, recent] = await Promise.all([
    ProductVariant.countDocuments(sellable),
    ProductVariant.countDocuments({ ...sellable, internalBarcode: { $gt: "" } }),
    ProductVariant.countDocuments({ ...sellable, ...linked }),
    ProductVariant.countDocuments({ ...sellable, ...NEEDS_BARCODE, $nor: [linked] }),
    Barcode.countDocuments({ shopId, kind: "manufacturer", status: "active" }),
    ProductVariant.countDocuments({ shopId, barcodeIssue: "conflict" }),
    ProductVariant.countDocuments({ shopId, ...NEEDS_BARCODE }),
    Barcode.find({ shopId, kind: "internal", status: "active" }).sort({ createdAt: -1, _id: -1 }).limit(8).lean(),
  ]);
  const [variants, products] = await Promise.all([ProductVariant.find({ shopId, _id: { $in: recent.map((r) => r.variantId!) } }).select("size colour colourHex").lean(), Product.find({ shopId, _id: { $in: recent.map((r) => r.productId) } }).select("name articleNumber").lean()]);
  return {
    total,
    withBarcode: total - neither,
    without: neither,
    internal,
    manufacturer,
    codes,
    conflicts,
    /** Every item without a shop barcode, inactive and archived ones included: what "generate missing" covers. */
    anyMissing,
    recent: recent.flatMap((r) => {
      const v = variants.find((x) => String(x._id) === String(r.variantId));
      const p = products.find((x) => String(x._id) === String(r.productId));
      return v && p ? [{ id: String(r._id), code: r.code, at: r.createdAt.toISOString(), productId: String(p._id), product: `${p.articleNumber} ${p.name}`, size: v.size, colour: v.colour, colourHex: v.colourHex ?? "" }] : [];
    }),
  };
}

export type VariantRow = {
  id: string;
  productId: string;
  productName: string;
  articleNumber: string;
  image: string | null;
  productStatus: string;
  status: string;
  sku: string;
  size: string;
  colour: string;
  colourHex: string;
  internalBarcode: string;
  manufacturer: string[];
  conflict: boolean;
  stock: number;
};

async function variantFilter(ctx: WorkspaceContext, f: BarcodeFilters): Promise<Record<string, unknown>> {
  const shopId = ctx.shop.id;
  const and: Record<string, unknown>[] = [{ shopId }];
  const product: Record<string, unknown> = { shopId };
  if (isId(f.brand)) product.brandId = oid(f.brand);
  if (isId(f.category)) product.$or = [{ categoryId: oid(f.category) }, { subcategoryId: oid(f.category) }];
  const status = f.status || "active";
  if (["active", "inactive", "archived"].includes(status)) product.status = status;
  const products = (await Product.find(product).select("_id").lean()).map((p) => p._id);
  and.push({ productId: { $in: products } });
  if (status === "active") and.push({ status: "active" });
  if (f.size?.trim()) and.push({ sizeKey: normalizeKey(f.size) });
  if (f.colour?.trim()) and.push({ colourKey: new RegExp(`^${escapeRegex(normalizeKey(f.colour))}`) });
  const q = cleanScan(f.q ?? "").slice(0, 60);
  if (q) {
    const keys = lookupKeys(q);
    const [byName, codes, byProduct] = await Promise.all([
      Product.find({ shopId, searchText: new RegExp(escapeRegex(q.toLowerCase()), "i") }).select("_id").lean(),
      Barcode.find({ shopId, key: { $in: keys }, status: "active", variantId: { $ne: null } }).select("variantId").lean(),
      codeIsWholeProduct(shopId, q),
    ]);
    and.push({ $or: [{ productId: { $in: [...byName.map((p) => p._id), ...byProduct] } }, { _id: { $in: codes.map((c) => c.variantId!) } }, { sku: new RegExp(`^${escapeRegex(q.toUpperCase())}`) }, { barcode: { $in: keys.flatMap(writtenForms) } }] });
  }
  if (f.have === "no-internal") and.push(NEEDS_BARCODE);
  if (f.have === "internal") and.push({ internalBarcode: { $gt: "" } });
  if (f.have === "conflict") and.push({ barcodeIssue: "conflict" });
  if (f.have === "none") and.push(NEEDS_BARCODE, { $nor: [await mapped(shopId)] });
  if (f.have === "manufacturer") and.push(await mapped(shopId));
  if (f.have === "no-manufacturer") and.push({ $nor: [await mapped(shopId)] });
  // A branch filter means what that branch has on the shelf.
  if (f.branch && f.branch !== "all") {
    const scope = stockScope(ctx, f.branch);
    and.push({ _id: { $in: await Inventory.distinct("variantId", { shopId, branchId: { $in: scope.branchIds }, quantity: { $gt: 0 } }) } });
  }
  return { $and: and };
}

/** Products found by a product-wide barcode or a product QR code. */
async function codeIsWholeProduct(shopId: Types.ObjectId, q: string) {
  const whole = await Barcode.find({ shopId, key: { $in: lookupKeys(q) }, variantId: null, status: "active" }).select("productId").lean();
  return /^SSP\d/i.test(q) ? productsByBarcode(shopId, q) : whole.map((w) => w.productId);
}

export async function listBarcodeVariants(ctx: WorkspaceContext, f: BarcodeFilters) {
  const shopId = ctx.shop.id;
  const filter = await variantFilter(ctx, f);
  const page = Math.max(1, Math.min(10_000, Math.floor(Number(f.page) || 1)));
  const scope = stockScope(ctx, f.branch);
  const [total, variants] = await Promise.all([ProductVariant.countDocuments(filter), ProductVariant.find(filter).sort({ productId: -1, colourKey: 1, itemCode: 1 }).skip((page - 1) * PAGE).limit(PAGE).lean()]);
  const ids = variants.map((v) => v._id);
  const [products, codes, stock] = await Promise.all([
    Product.find({ shopId, _id: { $in: variants.map((v) => v.productId) } }).select("name articleNumber images status").lean(),
    Barcode.find({ shopId, kind: "manufacturer", status: "active", $or: [{ variantId: { $in: ids } }, { variantId: null, productId: { $in: variants.map((v) => v.productId) } }] }).select("code variantId productId").lean(),
    Inventory.aggregate<{ _id: Types.ObjectId; n: number }>([{ $match: { shopId, branchId: { $in: scope.branchIds }, variantId: { $in: ids } } }, { $group: { _id: "$variantId", n: { $sum: "$quantity" } } }]),
  ]);
  const productOf = new Map(products.map((p) => [String(p._id), p]));
  const qty = new Map(stock.map((s) => [String(s._id), s.n]));
  const rows = variants.flatMap((v: VariantDoc): VariantRow[] => {
    const p = productOf.get(String(v.productId));
    if (!p) return [];
    const own = codes.filter((c) => (c.variantId ? String(c.variantId) === String(v._id) : String(c.productId) === String(v.productId))).map((c) => c.code);
    return [
      {
        id: String(v._id),
        productId: String(p._id),
        productName: p.name,
        articleNumber: p.articleNumber,
        image: p.images?.[0]?.url ?? null,
        productStatus: p.status,
        status: v.status ?? "active",
        sku: v.sku,
        size: v.size,
        colour: v.colour,
        colourHex: v.colourHex ?? "",
        internalBarcode: v.internalBarcode ?? "",
        manufacturer: [...new Set([...own, ...(v.barcode ? [v.barcode] : [])])],
        conflict: v.barcodeIssue === "conflict",
        stock: qty.get(String(v._id)) ?? 0,
      },
    ];
  });
  // Sizes of one colour in the order people expect: 7, 8, 9, 10.
  rows.sort((a, b) => (a.productId === b.productId && a.colour === b.colour ? compareSizes(a.size, b.size) : 0));
  return { rows, total, page, pages: Math.max(1, Math.ceil(total / PAGE)), scope };
}

/** Ids of everything that matches, for "select all"; capped at one label job. */
export async function matchingIds(ctx: WorkspaceContext, f: BarcodeFilters, limit: number) {
  const rows = await ProductVariant.find(await variantFilter(ctx, f)).select("_id").sort({ productId: -1, colourKey: 1, itemCode: 1 }).limit(limit).lean();
  return rows.map((r) => String(r._id));
}

// ---------------------------------------------------------------------------
// Giving barcodes to many items
// ---------------------------------------------------------------------------

export type GenerateScope = { ids?: string[]; category?: string; brand?: string };
const BATCH = 400;

async function generateMatch(ctx: WorkspaceContext, s: GenerateScope): Promise<Record<string, unknown>> {
  const shopId = ctx.shop.id;
  if (s.ids?.length) return { shopId, _id: { $in: s.ids.map(oid) } };
  if (!s.category && !s.brand) return { shopId };
  const products = await Product.find({ shopId, ...(s.brand ? { brandId: oid(s.brand) } : {}), ...(s.category ? { $or: [{ categoryId: oid(s.category) }, { subcategoryId: oid(s.category) }] } : {}) }).select("_id").lean();
  return { shopId, productId: { $in: products.map((p) => p._id) } };
}

/**
 * One batch of "generate missing barcodes". The page calls it until nothing
 * remains, so a catalogue of any size works within a request's time limit and
 * can be stopped and continued. Items that have a barcode are never changed.
 */
export async function generateBatch(ctx: WorkspaceContext, s: GenerateScope, actor: Actor): Promise<Outcome & { done?: number; remaining?: number }> {
  const match = await generateMatch(ctx, s);
  const who = { id: oid(actor.id), name: actor.name };
  const { done } = await backfillInternal(collections(), match, BATCH, who, "backfill");
  const remaining = await ProductVariant.countDocuments({ $and: [match, NEEDS_BARCODE] });
  if (done) {
    const label = s.ids?.length ? "chosen items" : s.category || s.brand ? "a category or brand" : "items without one";
    await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "barcode.changed", targetType: "product", targetId: String(ctx.shop.id), targetLabel: label, details: { change: `generated ${done} ${done === 1 ? "barcode" : "barcodes"} for`, count: done } });
  }
  return { ok: true, done, remaining };
}

/** Enters manufacturer barcodes typed before the registry existed. Runs with the bulk action, a batch at a time. */
export async function registerTypedBatch(ctx: WorkspaceContext, after: string | null, actor: Actor) {
  const r = await registerTyped(collections(), { shopId: ctx.shop.id }, BATCH, after ? (oid(after) as never) : null, { id: oid(actor.id) as never, name: actor.name });
  return { checked: r.checked, registered: r.registered, conflicts: r.conflicts.length, after: r.checked === BATCH && r.lastId ? String(r.lastId) : null };
}

export async function categoryAndBrandNames(ctx: WorkspaceContext) {
  const cats = await Category.find({ shopId: ctx.shop.id }).select("name parentId").sort({ name: 1 }).lean();
  const top = cats.filter((c) => !c.parentId);
  return top.flatMap((c) => [{ value: String(c._id), label: c.name }, ...cats.filter((s) => String(s.parentId) === String(c._id)).map((s) => ({ value: String(s._id), label: `${c.name} / ${s.name}` }))]);
}
