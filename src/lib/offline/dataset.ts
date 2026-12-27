import "server-only";
import { Types } from "mongoose";
import { loadInventoryHeadline, loadSales, metricsFor } from "@/lib/dashboard/data";
import { compareSizes, normalizeKey } from "@/lib/inventory/constants";
import { catalogOptions } from "@/lib/inventory/catalog";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import { receiptShop } from "@/lib/receipts/documents";
import { billingSetup, discountLimitBp, mayChangePrice, sellerSnapshot } from "@/lib/sales/common";
import { myDay, type SaleView } from "@/lib/sales/queries";
import { Barcode } from "@/models/Barcode";
import { Customer } from "@/models/Customer";
import { Inventory } from "@/models/Inventory";
import type { OfflineDeviceDoc } from "@/models/Offline";
import { Product, type ProductDoc } from "@/models/Product";
import { ProductVariant } from "@/models/ProductVariant";
import { Sale } from "@/models/Sales";
import { issueGrant } from "./devices";
import type { StoredSettings } from "./settings";
import { itemOfVariant, type CatalogueAnswer, type OfflineProduct, type WorkspaceAnswer } from "./shared";
import { itemSigner, signStamp } from "./signing";

/**
 * What a counter downloads. Selling details only: no purchase cost, no
 * supplier, no other member's figures. The caller has already been checked by
 * ownDevice().
 */

const PAGE = 150;
const oid = (id: string) => new Types.ObjectId(id);

/** Everything but products and stock, with a fresh authorization and signed billing rules. */
export async function workspaceData(ctx: WorkspaceContext, device: OfflineDeviceDoc, settings: StoredSettings, branch: { id: string; name: string; code: string }, userName: string): Promise<WorkspaceAnswer> {
  // Taken before anything is read, so data that changes meanwhile counts as newer than the stamp.
  const now = Date.now();
  const setup = await billingSetup(ctx);
  // The figures and bills are those of the counter's branch.
  const here: WorkspaceContext = { ...ctx, currentBranch: ctx.branches.find((b) => b.id === branch.id) ?? null, branches: ctx.branches.filter((b) => b.id === branch.id) };
  const [seller, options, customers, receipts, sales, stock, figures, mine, grant] = await Promise.all([
    sellerSnapshot(ctx, setup, branch.id),
    catalogOptions(ctx),
    can(ctx, "customers.manage") ? Customer.find({ shopId: ctx.shop.id }).select("name mobile gstin").sort({ updatedAt: -1 }).limit(300).lean() : [],
    receiptShop(ctx.shop.id),
    can(ctx, "sales.view") ? Sale.find({ shopId: ctx.shop.id, branchId: oid(branch.id), ...(can(ctx, "sales.all") ? {} : { cashierId: oid(ctx.userId) }) }).select("-lines.costPaise -lines.costSource -lockToken -lockedUntil").sort({ createdAt: -1 }).limit(30).lean() : [],
    loadInventoryHeadline(here),
    // A cashier's counter never receives the shop's figures.
    loadSales(here, setup.today),
    ctx.role === "staff" ? myDay(here, setup.today) : null,
    issueGrant(ctx, device, settings),
  ]);
  const { changedAt: _c, ...publicSettings } = settings;
  void _c;
  return {
    now,
    grant,
    stamp: signStamp({
      v: 1, device: String(device._id), user: ctx.userId, shop: String(ctx.shop.id), branch: branch.id, at: now,
      taxMode: setup.settings.taxMode, roundOff: setup.settings.roundOff, chargesGst: setup.chargesGst, documentType: setup.documentType, state: setup.state,
      timeZone: receipts.timeZone, discountLimitBp: discountLimitBp(ctx, setup.settings), canChangePrice: mayChangePrice(ctx, setup.settings), seller,
    }),
    settings: publicSettings,
    shop: { id: String(ctx.shop.id), slug: ctx.shop.slug, name: ctx.shop.displayName, accent: ctx.shop.accentColor, email: receipts.email, logoUrl: receipts.logoUrl, receipts: receipts.settings },
    branch,
    user: { id: ctx.userId, name: userName, role: ctx.role },
    brands: options.brands.filter((b) => !b.archived).map(({ id, name }) => ({ id, name })),
    categories: options.categories.filter((c) => !c.archived).map(({ id, name }) => ({ id, name })),
    customers: customers.map((c) => ({ id: String(c._id), name: c.name, mobile: c.mobile, gstin: c.gstin })),
    sales: JSON.parse(JSON.stringify(sales)) as SaleView[],
    dashboard: { scope: branch.name, metrics: metricsFor(here, stock, figures, mine) },
  };
}

/**
 * One page of products, oldest id first. With `since`, only products that
 * changed; archived and inactive ones are included so the counter stops
 * offering them.
 */
export async function cataloguePage(ctx: WorkspaceContext, branchId: string, o: { since: number; after: string }): Promise<CatalogueAnswer> {
  const now = Date.now();
  const shopId = ctx.shop.id;
  const filter: Record<string, unknown> = { shopId };
  if (o.since) {
    const from = { $gte: new Date(o.since - 120_000) };
    const [variants, codes] = await Promise.all([ProductVariant.distinct("productId", { shopId, updatedAt: from }), Barcode.distinct("productId", { shopId, updatedAt: from })]);
    filter.$or = [{ updatedAt: from }, { _id: { $in: [...variants, ...codes] } }];
  }
  const total = await Product.countDocuments(filter);
  if (o.after) filter._id = { $gt: oid(o.after) };
  const found = (await Product.find(filter).sort({ _id: 1 }).limit(PAGE + 1).lean()) as ProductDoc[];
  const products = found.slice(0, PAGE);
  const next = found.length > PAGE ? String(products.at(-1)!._id) : null;
  const ids = products.map((p) => p._id);
  const [variants, codes, moved] = await Promise.all([
    ProductVariant.find({ shopId, productId: { $in: ids } }).lean(),
    Barcode.find({ shopId, productId: { $in: ids } }).select("key code kind variantId productId status").lean(),
    Inventory.aggregate<{ _id: Types.ObjectId; at: Date | null }>([{ $match: { shopId, branchId: oid(branchId), productId: { $in: ids } } }, { $group: { _id: "$productId", at: { $max: "$lastMovementAt" } } }]),
  ]);
  const signer = itemSigner(String(shopId));
  const rows = products.map((p): OfflineProduct => {
    const order = new Map((p.colours ?? []).map((c, i) => [normalizeKey(c.name), i]));
    const imageOf = (id: unknown) => (p.images ?? []).find((i) => String(i.assetId) === String(id))?.url ?? null;
    const base: OfflineProduct = {
      id: String(p._id), name: p.name, articleNumber: p.articleNumber, brandId: String(p.brandId ?? ""), categoryIds: [p.categoryId, p.subcategoryId].filter(Boolean).map(String), sizeSystem: p.sizeSystem,
      mrpPaise: p.mrp, gstRate: p.gstRate, hsnCode: p.hsnCode ?? "", status: p.status as OfflineProduct["status"], image: p.images?.[0]?.url ?? null, searchText: (p.searchText ?? "").toLowerCase(),
      movedAt: moved.find((m) => String(m._id) === String(p._id))?.at?.getTime() ?? 0, variants: [],
      codes: codes.filter((c) => String(c.productId) === String(p._id)).map((c) => ({ key: c.key, code: c.code, kind: c.kind as "internal" | "manufacturer", variantId: c.variantId ? String(c.variantId) : null, retired: c.status === "retired" })),
    };
    base.variants = variants
      .filter((v) => String(v.productId) === base.id)
      .sort((a, b) => (order.get(a.colourKey) ?? 99) - (order.get(b.colourKey) ?? 99) || compareSizes(a.size, b.size))
      .map((v) => {
        const row = { id: String(v._id), sku: v.sku, itemCode: v.itemCode, barcode: v.barcode ?? "", internalBarcode: v.internalBarcode ?? "", size: v.size, colour: v.colour, colourHex: v.colourHex ?? "", pricePaise: v.sellingPrice ?? p.sellingPrice, active: v.status === "active", image: v.imageAssetId ? imageOf(v.imageAssetId) : null, sig: "" };
        return { ...row, sig: signer.sign(itemOfVariant(base, row)) };
      });
    return base;
  });
  // A full download ends with every id, so products deleted meanwhile disappear from the counter.
  const listed = !next && !o.since ? (await Product.find({ shopId }).select("_id").lean()).map((p) => String(p._id)) : undefined;
  return { now, products: rows, next, total, ids: listed };
}
