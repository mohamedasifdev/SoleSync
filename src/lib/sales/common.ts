import "server-only";
import { Types } from "mongoose";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import { splitTax } from "@/lib/purchases/money";
import { todayIn, type SupplyType } from "@/lib/purchases/constants";
import { Branch } from "@/models/Branch";
import { Customer } from "@/models/Customer";
import { availableTo, Inventory } from "@/models/Inventory";
import { Product } from "@/models/Product";
import { ProductVariant } from "@/models/ProductVariant";
import { GoodsReceipt, PurchaseInvoice, PurchaseOrder } from "@/models/Purchasing";
import type { CostSource, CustomerSnapshot, SaleItem, SellerSnapshot } from "@/models/Sales";
import { Shop } from "@/models/Shop";
import { DEFAULT_BILLING, supplyTypeOf, type BillingSettings, type DocumentType } from "./constants";

export const oid = (id: string) => new Types.ObjectId(id);
export type Refusal = { ok: false; message: string; field?: string; code?: "needs_approval" | "changed"; /** Why, for callers that act on it. */ reason?: "stock" | "already_billed" };
export const refuse = (message: string, extra: Omit<Refusal, "ok" | "message"> = {}): Refusal => ({ ok: false, message, ...extra });

/** What the shop's records say about tax, prices and limits. Read on every operation, never taken from the browser. */
export async function billingSetup(ctx: WorkspaceContext) {
  const shop = await Shop.findById(ctx.shop.id).select("business address preferences billing").lean();
  const settings: BillingSettings = { ...DEFAULT_BILLING, ...((shop?.billing as Partial<BillingSettings> | null) ?? {}) };
  const status = shop?.business?.gstStatus ?? "unregistered";
  const gstin = shop?.business?.gstin ?? "";
  // GST may be charged only by a regular registered business. Composition dealers and unregistered shops bill without it.
  const chargesGst = status === "registered" && gstin !== "";
  const documentType: DocumentType = chargesGst ? "tax_invoice" : status === "composition" ? "bill_of_supply" : "bill";
  const a = shop?.address;
  return {
    settings,
    chargesGst,
    documentType,
    state: a?.state ?? "",
    today: todayIn(shop?.preferences?.timezone || "Asia/Kolkata"),
    seller: {
      name: ctx.shop.displayName,
      address: a ? [a.street, a.city, a.district, a.state, a.pincode].filter(Boolean).join(", ") : "",
      phone: shop?.business?.mobile ?? "",
      gstin,
      gstStatus: status,
      state: a?.state ?? "",
    },
  };
}
export type BillingSetup = Awaited<ReturnType<typeof billingSetup>>;

export async function sellerSnapshot(ctx: WorkspaceContext, setup: BillingSetup, branchId: string): Promise<SellerSnapshot> {
  const b = await Branch.findOne({ _id: oid(branchId), shopId: ctx.shop.id }).select("name code address phone").lean();
  const a = b?.address;
  return { ...setup.seller, branchName: b?.name ?? "", branchCode: b?.code ?? "", branchAddress: a ? [a.street, a.city, a.district, a.state, a.pincode].filter(Boolean).join(", ") : "", branchPhone: b?.phone ?? "" };
}

export const supplyType = (setup: Pick<BillingSetup, "chargesGst" | "state">, placeOfSupply: string): SupplyType => supplyTypeOf(setup.chargesGst, setup.state, placeOfSupply);

/** Largest discount this member may give, in basis points of the selling price. */
export function discountLimitBp(ctx: WorkspaceContext, settings: BillingSettings) {
  return ctx.role === "owner" ? 10_000 : ctx.role === "manager" ? settings.managerDiscountBp : settings.staffDiscountBp;
}
export const mayChangePrice = (ctx: WorkspaceContext, settings: BillingSettings) => ctx.role === "owner" || (ctx.role === "manager" && settings.managerPriceChange);
export const mayTakeReturns = (ctx: WorkspaceContext, settings: BillingSettings) => can(ctx, "returns.operate") && (ctx.role !== "staff" || settings.staffReturns);

export type Sellable = SaleItem & {
  status: "ok" | "inactive";
  hsnCode: string;
  gstRate: number;
  mrpPaise: number;
  pricePaise: number;
  purchasePricePaise: number;
  available: number;
  lowStockThreshold: number;
};

/** The shop's variants with today's price, tax rate and the pairs that may be sold at one branch: not those set aside for (other) offline counters. */
export async function loadSellables(ctx: WorkspaceContext, branchId: string, variantIds: (string | Types.ObjectId)[], holder?: Types.ObjectId | null) {
  const ids = variantIds.map((v) => oid(String(v)));
  const variants = await ProductVariant.find({ shopId: ctx.shop.id, _id: { $in: ids } }).lean();
  const [products, stock] = await Promise.all([
    Product.find({ shopId: ctx.shop.id, _id: { $in: variants.map((v) => v.productId) } }).lean(),
    Inventory.find({ shopId: ctx.shop.id, branchId: oid(branchId), variantId: { $in: ids } }).select("variantId quantity offlineHolds").lean(),
  ]);
  const productOf = new Map(products.map((p) => [String(p._id), p]));
  const qty = new Map(stock.map((s) => [String(s.variantId), availableTo(s, holder)]));
  const out = new Map<string, Sellable>();
  for (const v of variants) {
    const p = productOf.get(String(v.productId));
    if (!p) continue;
    out.set(String(v._id), {
      variantId: v._id,
      productId: p._id,
      productName: p.name,
      articleNumber: p.articleNumber,
      sku: v.sku,
      size: v.size,
      sizeSystem: p.sizeSystem,
      colour: v.colour,
      colourHex: v.colourHex ?? "",
      status: v.status === "active" && p.status === "active" ? "ok" : "inactive",
      hsnCode: p.hsnCode ?? "",
      gstRate: p.gstRate,
      mrpPaise: p.mrp,
      pricePaise: v.sellingPrice ?? p.sellingPrice,
      purchasePricePaise: v.purchasePrice ?? p.purchasePrice,
      available: qty.get(String(v._id)) ?? 0,
      lowStockThreshold: p.lowStockThreshold ?? 2,
    });
  }
  return out;
}

export const itemOf = (s: SaleItem): SaleItem => ({
  variantId: s.variantId,
  productId: s.productId,
  productName: s.productName,
  articleNumber: s.articleNumber,
  sku: s.sku,
  size: s.size,
  sizeSystem: s.sizeSystem,
  colour: s.colour,
  colourHex: s.colourHex,
});
export const itemLabel = (i: Pick<SaleItem, "articleNumber" | "colour" | "size">) => `${i.articleNumber}, ${i.colour}, size ${i.size}`;

/**
 * What one pair of each variant cost the shop, kept on the bill so later cost
 * changes never alter past profit. The last goods received are used, at their
 * invoiced value when there is an invoice; otherwise the product's purchase
 * price; otherwise unknown, and no profit is calculated for the line.
 * GST paid is left out when the shop can claim it back.
 */
export async function unitCosts(ctx: WorkspaceContext, items: Pick<Sellable, "variantId" | "purchasePricePaise">[], chargesGst: boolean) {
  const shopId = ctx.shop.id;
  const ids = items.map((i) => i.variantId);
  const last = await GoodsReceipt.aggregate<{ _id: Types.ObjectId; receiptId: Types.ObjectId; orderId: Types.ObjectId | null; invoiceId: Types.ObjectId | null; unit: number; bp: number; rate: number }>([
    { $match: { shopId, status: "posted", "lines.variantId": { $in: ids } } },
    { $sort: { receivedDate: -1, createdAt: -1 } },
    { $unwind: "$lines" },
    { $match: { "lines.variantId": { $in: ids }, "lines.acceptedQty": { $gt: 0 } } },
    { $group: { _id: "$lines.variantId", receiptId: { $first: "$_id" }, orderId: { $first: "$orderId" }, invoiceId: { $first: "$invoiceId" }, unit: { $first: "$lines.unitCostPaise" }, bp: { $first: "$lines.discountBp" }, rate: { $first: "$lines.gstRate" } } },
  ]);
  const [invoices, orders] = last.length
    ? await Promise.all([
        PurchaseInvoice.find({ shopId, _id: { $in: last.map((l) => l.invoiceId).filter(Boolean) as Types.ObjectId[] } }).select("lines").lean(),
        PurchaseOrder.find({ shopId, _id: { $in: last.map((l) => l.orderId).filter(Boolean) as Types.ObjectId[] } }).select("taxMode supplyType").lean(),
      ])
    : [[], []];
  const out = new Map<string, { costPaise: number; costSource: CostSource }>();
  for (const i of items) out.set(String(i.variantId), i.purchasePricePaise > 0 ? { costPaise: i.purchasePricePaise, costSource: "product" } : { costPaise: 0, costSource: "none" });
  for (const l of last) {
    const billed = invoices.find((i) => String(i._id) === String(l.invoiceId))?.lines.find((x) => String(x.variantId) === String(l._id) && String(x.receiptId) === String(l.receiptId));
    let cost: number;
    if (billed && billed.quantity > 0) cost = Math.round((chargesGst ? billed.taxablePaise : billed.totalPaise) / billed.quantity);
    else {
      const order = orders.find((o) => String(o._id) === String(l.orderId));
      const t = splitTax(l.unit - Math.round((l.unit * l.bp) / 10_000), l.rate, order?.taxMode ?? "exclusive", order?.supplyType ?? "none");
      cost = chargesGst ? t.taxable : t.total;
    }
    if (cost > 0) out.set(String(l._id), { costPaise: cost, costSource: "receipt" });
  }
  return out;
}

export async function customerSnapshot(ctx: WorkspaceContext, customerId: string): Promise<{ id: Types.ObjectId; snapshot: CustomerSnapshot } | null> {
  const c = await Customer.findOne({ _id: oid(customerId), shopId: ctx.shop.id }).lean();
  return c && { id: c._id, snapshot: { name: c.name, mobile: c.mobile, email: c.email, address: c.address, gstin: c.gstin } };
}
