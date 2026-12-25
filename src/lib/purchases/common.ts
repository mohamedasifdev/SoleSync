import "server-only";
import { Types } from "mongoose";
import { can, branchScope, type WorkspaceContext } from "@/lib/rbac/context";
import { nextNumbers } from "@/models/Counter";
import { Product } from "@/models/Product";
import { ProductVariant } from "@/models/ProductVariant";
import type { Item, ReceiptLine } from "@/models/Purchasing";
import { Supplier } from "@/models/Supplier";
import { Shop } from "@/models/Shop";
import { User } from "@/models/User";
import { todayIn } from "./constants";

export const oid = (id: string) => new Types.ObjectId(id);
export const canSeePurchaseCosts = (ctx: WorkspaceContext) => can(ctx, "purchases.costs");
export const canFinance = (ctx: WorkspaceContext) => can(ctx, "purchases.finance");

/** Shop-wide for owners, assigned branches for everyone else. */
export const inBranches = (ctx: WorkspaceContext) => branchScope(ctx);

/** An active branch the member may act on, or null. */
export function actingBranch(ctx: WorkspaceContext, branchId: string) {
  return ctx.branches.find((b) => b.id === branchId && b.status === "active") ?? null;
}

export async function actorName(ctx: WorkspaceContext) {
  return (await User.findById(ctx.userId).select("name").lean())?.name ?? "";
}

export async function shopToday(ctx: WorkspaceContext) {
  const shop = await Shop.findById(ctx.shop.id).select("preferences.timezone").lean();
  return todayIn(shop?.preferences?.timezone || "Asia/Kolkata");
}

export async function documentNumber(ctx: WorkspaceContext, prefix: "PO" | "GRN" | "PUR" | "PAY" | "PRN") {
  return `${prefix}-${String(await nextNumbers(`${prefix}:${ctx.shop.id}`)).padStart(4, "0")}`;
}

/** This shop's supplier, or null. */
export function findSupplier(ctx: WorkspaceContext, supplierId: string) {
  if (!Types.ObjectId.isValid(supplierId)) return Promise.resolve(null);
  return Supplier.findOne({ _id: oid(supplierId), shopId: ctx.shop.id }).lean();
}

/** Why new purchases cannot be made from this supplier, or null. */
export function supplierClosed(s: { status: string; archivedAt: Date | null; name: string }) {
  if (s.archivedAt) return `${s.name} is archived. Restore the supplier first.`;
  if (s.status !== "active") return `${s.name} is inactive. Make the supplier active first.`;
  return null;
}

export type VariantInfo = Item & {
  /** The product's (or variant's) own cost price, the default for a new purchase line. */
  defaultCost: number;
  gstRate: number;
  lowStockThreshold: number;
  sellable: boolean;
};

/** The shop's variants by id, with their product. Missing ids are absent from the map. */
export async function loadVariants(ctx: WorkspaceContext, variantIds: (string | Types.ObjectId)[]) {
  const variants = await ProductVariant.find({ shopId: ctx.shop.id, _id: { $in: variantIds.map((v) => oid(String(v))) } }).lean();
  const products = await Product.find({ shopId: ctx.shop.id, _id: { $in: variants.map((v) => v.productId) } })
    .select("name articleNumber purchasePrice gstRate lowStockThreshold status")
    .lean();
  const byProduct = new Map(products.map((p) => [String(p._id), p]));
  const out = new Map<string, VariantInfo>();
  for (const v of variants) {
    const p = byProduct.get(String(v.productId));
    if (!p) continue;
    out.set(String(v._id), {
      variantId: v._id,
      productId: p._id,
      productName: p.name,
      articleNumber: p.articleNumber,
      sku: v.sku,
      size: v.size,
      colour: v.colour,
      colourHex: v.colourHex ?? "",
      defaultCost: v.purchasePrice ?? p.purchasePrice,
      gstRate: p.gstRate,
      lowStockThreshold: p.lowStockThreshold ?? 2,
      sellable: v.status === "active" && p.status !== "archived",
    });
  }
  return out;
}

export const itemOf = (v: Item): Item => ({
  variantId: v.variantId,
  productId: v.productId,
  productName: v.productName,
  articleNumber: v.articleNumber,
  sku: v.sku,
  size: v.size,
  colour: v.colour,
  colourHex: v.colourHex,
});

export const itemLabel = (i: Pick<Item, "articleNumber" | "colour" | "size">) => `${i.articleNumber}, ${i.colour}, size ${i.size}`;

/** Stock lines for the inventory engine from receipt or return lines. */
export function stockLines(
  lines: (Item & { quantity: number })[],
  branch: { id: string; name: string },
  type: "purchase" | "purchase_return" | "purchase_reversal" | "purchase_return_reversal",
  thresholds?: Map<string, VariantInfo>,
) {
  const sign = type === "purchase" || type === "purchase_return_reversal" ? 1 : -1;
  return lines
    .filter((l) => l.quantity > 0)
    .map((l) => ({
      branchId: oid(branch.id),
      variantId: l.variantId,
      productId: l.productId,
      type,
      delta: sign * l.quantity,
      lowStockThreshold: thresholds?.get(String(l.variantId))?.lowStockThreshold,
      snapshot: { productName: l.productName, articleNumber: l.articleNumber, sku: l.sku, size: l.size, colour: l.colour, branchName: branch.name },
    }));
}

export const acceptedLines = (lines: ReceiptLine[]) => lines.map((l) => ({ ...itemOf(l), quantity: l.acceptedQty }));
