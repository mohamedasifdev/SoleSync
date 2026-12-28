import "server-only";
import { Types } from "mongoose";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { lookupCode } from "@/lib/sales/queries";
import { availableTo, Inventory } from "@/models/Inventory";
import { Brand } from "@/models/Brand";
import { Category } from "@/models/Category";
import { Product } from "@/models/Product";
import { ProductVariant } from "@/models/ProductVariant";
import { compareSizes, normalizeKey } from "./constants";
import { stockScope } from "./scope";

/**
 * What a customer can be sold, at the branches a member may see: sizes and
 * colours with their price and free pairs. Pairs set aside for offline
 * counters are counted apart, since only their counter can sell them. Never
 * reads or returns costs.
 */

export type AvailabilityQuery = {
  /** Words of a name, article, brand, category or colour, or one exact barcode, SKU or item code. */
  text?: string;
  colour?: string;
  size?: string;
  sizeSystem?: string;
  minPaise?: number;
  maxPaise?: number;
  /** A branch id of the member's own; anything else means all of theirs. */
  branchId?: string;
  onlyInStock?: boolean;
  /** Only these products, such as the ones a picture resembles. */
  productIds?: string[];
  /** A category or subcategory. */
  categoryId?: string;
  brandId?: string;
};
export type AvailableLine = { id: string; size: string; colour: string; hex: string; pricePaise: number; available: number; held: number; branches: { name: string; available: number }[] };
export type AvailableProduct = { id: string; name: string; article: string; brand: string; category: string; image: string | null; sizeSystem: string; mrpPaise: number; fromPaise: number; toPaise: number; available: number; held: number; lines: AvailableLine[] };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Products looked at before price and stock are known. */
const MAX_PRODUCTS = 1500;
/** "slippers" also finds "Slipper". */
const stem = (w: string) => (w.length > 4 ? w.replace(/(es|s)$/i, "") : w);

export async function findAvailable(ctx: WorkspaceContext, q: AvailabilityQuery, limit: number): Promise<{ items: AvailableProduct[]; total: number; exact: boolean; cut: boolean; branchLabel: string }> {
  const shopId = ctx.shop.id;
  const scope = stockScope(ctx, q.branchId);
  const text = q.text?.trim().slice(0, 80) ?? "";
  const hit = text ? await lookupCode(shopId, text) : null;
  const article = text && !hit ? await Product.findOne({ shopId, status: "active", articleKey: normalizeKey(text) }).select("_id").lean() : null;
  const exact = hit?.by === "code" || Boolean(article);

  const and: Record<string, unknown>[] = [];
  if (hit?.by === "code") and.push({ _id: hit.productId });
  else if (article) and.push({ _id: article._id });
  else if (text) {
    const words = text.split(/\s+/).slice(0, 8);
    const names = await Category.find({ shopId }).select("name").lean();
    and.push(
      ...words.map((w) => {
        const rx = new RegExp(escape(stem(w)), "i");
        const ids = names.filter((c) => rx.test(c.name)).map((c) => c._id);
        return { $or: [{ searchText: rx }, { "colours.name": rx }, { sizes: new RegExp(`^${escape(w)}$`, "i") }, ...(ids.length ? [{ categoryId: { $in: ids } }, { subcategoryId: { $in: ids } }] : [])] };
      }),
    );
  }
  if (q.sizeSystem) and.push({ sizeSystem: q.sizeSystem });
  if (q.productIds) and.push({ _id: { $in: q.productIds.map((i) => new Types.ObjectId(i)) } });
  if (q.categoryId) and.push({ $or: [{ categoryId: new Types.ObjectId(q.categoryId) }, { subcategoryId: new Types.ObjectId(q.categoryId) }] });
  if (q.brandId) and.push({ brandId: new Types.ObjectId(q.brandId) });
  const found = await Product.find({ shopId, status: "active", ...(and.length ? { $and: and } : {}) }).sort({ updatedAt: -1, _id: 1 }).limit(MAX_PRODUCTS + 1).lean();
  const products = found.slice(0, MAX_PRODUCTS);
  const ids = products.map((p) => p._id);

  const [variants, stock, brands, categories] = await Promise.all([
    ProductVariant.find({
      shopId,
      productId: { $in: ids },
      status: "active",
      ...(q.colour ? { colour: new RegExp(escape(q.colour.trim().slice(0, 40)), "i") } : {}),
      ...(q.size ? { sizeKey: normalizeKey(q.size) } : {}),
    }).select("productId size colour colourKey colourHex sellingPrice").lean(),
    Inventory.find({ shopId, branchId: { $in: scope.branchIds }, productId: { $in: ids }, quantity: { $gt: 0 } }).select("variantId branchId quantity offlineHolds").lean(),
    Brand.find({ shopId, _id: { $in: products.map((p) => p.brandId).filter(Boolean) as Types.ObjectId[] } }).select("name").lean(),
    Category.find({ shopId, _id: { $in: products.map((p) => p.categoryId).filter(Boolean) as Types.ObjectId[] } }).select("name").lean(),
  ]);
  const nameIn = (list: { _id: Types.ObjectId; name: string }[], id: unknown) => list.find((x) => String(x._id) === String(id))?.name ?? "";
  const branchName = new Map(scope.branches.map((b) => [b.id, b.name]));
  const rowsOf = new Map<string, typeof stock>();
  for (const r of stock) rowsOf.set(String(r.variantId), [...(rowsOf.get(String(r.variantId)) ?? []), r]);
  const variantsOf = new Map<string, typeof variants>();
  for (const v of variants) variantsOf.set(String(v.productId), [...(variantsOf.get(String(v.productId)) ?? []), v]);

  const items = products.flatMap((p): AvailableProduct[] => {
    const order = new Map((p.colours ?? []).map((c, i) => [normalizeKey(c.name), i]));
    const lines = (variantsOf.get(String(p._id)) ?? [])
      .map((v): AvailableLine & { key: string } => {
        const rows = rowsOf.get(String(v._id)) ?? [];
        const branches = rows.map((r) => ({ name: branchName.get(String(r.branchId)) ?? "", available: availableTo(r) }));
        const available = branches.reduce((n, b) => n + b.available, 0);
        return { id: String(v._id), key: v.colourKey, size: v.size, colour: v.colour, hex: v.colourHex ?? "", pricePaise: v.sellingPrice ?? p.sellingPrice, available, held: rows.reduce((n, r) => n + r.quantity, 0) - available, branches: branches.filter((b) => b.available > 0) };
      })
      .filter((l) => (q.minPaise === undefined || l.pricePaise >= q.minPaise) && (q.maxPaise === undefined || l.pricePaise <= q.maxPaise) && (!q.onlyInStock || l.available > 0))
      .sort((a, b) => (order.get(a.key) ?? 99) - (order.get(b.key) ?? 99) || compareSizes(a.size, b.size));
    if (!lines.length) return [];
    const prices = lines.map((l) => l.pricePaise);
    return [
      {
        id: String(p._id), name: p.name, article: p.articleNumber, brand: nameIn(brands, p.brandId), category: nameIn(categories, p.categoryId), image: p.images?.[0]?.url ?? null, sizeSystem: p.sizeSystem,
        mrpPaise: p.mrp, fromPaise: Math.min(...prices), toPaise: Math.max(...prices), available: lines.reduce((n, l) => n + l.available, 0), held: lines.reduce((n, l) => n + l.held, 0),
        lines: lines.map((l) => ({ id: l.id, size: l.size, colour: l.colour, hex: l.hex, pricePaise: l.pricePaise, available: l.available, held: l.held, branches: l.branches })),
      },
    ];
  });
  items.sort((a, b) => b.available - a.available || a.name.localeCompare(b.name));
  return { items: items.slice(0, limit), total: items.length, exact, cut: found.length > MAX_PRODUCTS, branchLabel: scope.label };
}
