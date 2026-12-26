import "server-only";
import type { Types } from "mongoose";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { Branch } from "@/models/Branch";
import { Brand } from "@/models/Brand";
import { Category } from "@/models/Category";
import { Inventory } from "@/models/Inventory";
import { Product } from "@/models/Product";
import { ProductVariant } from "@/models/ProductVariant";
import { StockMovement, type StockMovementDoc } from "@/models/StockMovement";
import { compareSizes, movementLabel, normalizeKey, stockState } from "./constants";
import { rupees, toCsv } from "./csv";
import { canSeeCosts, stockScope } from "./scope";
import { movementFilter, type MovementFilters } from "./stock";

/**
 * CSV exports. Each one is built from the caller's own scope: their shop,
 * their branches, and purchase prices or stock value only with
 * inventory.costs.
 */

const MAX_EXPORT_ROWS = 50_000;

async function catalog(ctx: WorkspaceContext) {
  const [products, brands, cats] = await Promise.all([
    Product.find({ shopId: ctx.shop.id }).sort({ articleKey: 1 }).lean(),
    Brand.find({ shopId: ctx.shop.id }).select("name").lean(),
    Category.find({ shopId: ctx.shop.id }).select("name").lean(),
  ]);
  const name = new Map([...brands, ...cats].map((x) => [String(x._id), x.name]));
  const productOf = new Map(products.map((p) => [String(p._id), p]));
  const variants = await ProductVariant.find({ shopId: ctx.shop.id }).lean();
  const order = (v: (typeof variants)[number]) => {
    const p = productOf.get(String(v.productId));
    return [p?.articleKey ?? "", (p?.colours ?? []).findIndex((c) => normalizeKey(c.name) === v.colourKey)] as const;
  };
  variants.sort((a, b) => {
    const [pa, ca] = order(a);
    const [pb, cb] = order(b);
    return pa.localeCompare(pb) || ca - cb || compareSizes(a.size, b.size);
  });
  const n = (id: Types.ObjectId | null | undefined) => (id ? (name.get(String(id)) ?? "") : "");
  return { products, productOf, variants, n };
}

export async function exportProducts(ctx: WorkspaceContext) {
  const costs = canSeeCosts(ctx);
  const { productOf, variants, n } = await catalog(ctx);
  const header = [
    "article_number",
    "product_name",
    "brand",
    "category",
    "subcategory",
    "gender",
    "material",
    "product_status",
    "size_system",
    "size",
    "colour",
    "sku",
    "item_code",
    "barcode",
    "variant_status",
    "mrp",
    "selling_price",
    ...(costs ? ["purchase_price"] : []),
    "gst_rate",
    "hsn_code",
    "internal_barcode",
  ];
  const rows = variants.slice(0, MAX_EXPORT_ROWS).map((v) => {
    const p = productOf.get(String(v.productId))!;
    return [
      p.articleNumber,
      p.name,
      n(p.brandId),
      n(p.categoryId),
      n(p.subcategoryId),
      p.gender,
      p.material ?? "",
      p.status,
      p.sizeSystem,
      v.size,
      v.colour,
      v.sku,
      v.itemCode,
      v.barcode ?? "",
      v.status,
      rupees(p.mrp),
      rupees(v.sellingPrice ?? p.sellingPrice),
      ...(costs ? [rupees(v.purchasePrice ?? p.purchasePrice)] : []),
      p.gstRate,
      p.hsnCode ?? "",
      v.internalBarcode ?? "",
    ];
  });
  return toCsv(header, rows);
}

export async function exportInventory(ctx: WorkspaceContext, branch?: string | null) {
  const costs = canSeeCosts(ctx);
  const scope = stockScope(ctx, branch);
  const { productOf, variants } = await catalog(ctx);
  const branches = await Branch.find({ shopId: ctx.shop.id, _id: { $in: scope.branchIds } }).select("name code").sort({ isMain: -1, name: 1 }).lean();
  const rows = await Inventory.find({ shopId: ctx.shop.id, branchId: { $in: scope.branchIds } }).lean();
  const at = new Map(rows.map((r) => [`${r.branchId}|${r.variantId}`, r]));
  const header = [
    "branch_code",
    "branch",
    "article_number",
    "product_name",
    "sku",
    "size",
    "colour",
    "quantity",
    "low_stock_threshold",
    "stock_status",
    "last_movement",
    "selling_price",
    "stock_value_at_selling_price",
    ...(costs ? ["purchase_price", "stock_value_at_cost"] : []),
  ];
  const out: (string | number | null)[][] = [];
  for (const b of branches) {
    for (const v of variants) {
      const p = productOf.get(String(v.productId));
      if (!p) continue;
      const r = at.get(`${b._id}|${v._id}`);
      if (!r && (v.status !== "active" || p.status === "archived")) continue;
      const qty = r?.quantity ?? 0;
      const threshold = r?.lowStockThreshold ?? p.lowStockThreshold ?? 2;
      const price = v.sellingPrice ?? p.sellingPrice;
      const cost = v.purchasePrice ?? p.purchasePrice;
      out.push([
        b.code,
        b.name,
        p.articleNumber,
        p.name,
        v.sku,
        v.size,
        v.colour,
        qty,
        threshold,
        { out: "out of stock", low: "low", ok: "in stock" }[stockState(qty, threshold)],
        r?.lastMovementAt ? r.lastMovementAt.toISOString() : "",
        rupees(price),
        rupees(price * qty),
        ...(costs ? [rupees(cost), rupees(cost * qty)] : []),
      ]);
      if (out.length >= MAX_EXPORT_ROWS) break;
    }
  }
  return toCsv(header, out);
}

export async function exportMovements(ctx: WorkspaceContext, filters: MovementFilters, timeZone: string) {
  const { filter } = movementFilter(ctx, filters, timeZone);
  const rows = (await StockMovement.find(filter).sort({ createdAt: -1, _id: -1 }).limit(MAX_EXPORT_ROWS).lean()) as StockMovementDoc[];
  const header = ["date_time", "type", "branch", "article_number", "product_name", "sku", "size", "colour", "quantity_before", "quantity_change", "quantity_after", "reason", "reference", "performed_by"];
  return toCsv(
    header,
    rows.map((m) => [
      m.createdAt.toISOString(),
      movementLabel(m.type),
      m.snapshot?.branchName ?? "",
      m.snapshot?.articleNumber ?? "",
      m.snapshot?.productName ?? "",
      m.snapshot?.sku ?? "",
      m.snapshot?.size ?? "",
      m.snapshot?.colour ?? "",
      m.quantityBefore,
      m.quantityChange,
      m.quantityAfter,
      m.reason ?? "",
      m.reference ?? "",
      m.snapshot?.performedByName ?? "",
    ]),
  );
}
