import "server-only";
import { Types } from "mongoose";
import { cleanScan, lookupKeys, readQr } from "@/lib/barcodes/codes";
import { compareSizes, normalizeKey } from "@/lib/inventory/constants";
import { productsByBarcode } from "@/lib/inventory/products";
import { addDays } from "@/lib/purchases/constants";
import type { Plain } from "@/lib/purchases/queries";
import { branchScope, can, type WorkspaceContext } from "@/lib/rbac/context";
import { Barcode } from "@/models/Barcode";
import { Customer, type CustomerDoc } from "@/models/Customer";
import { Inventory } from "@/models/Inventory";
import { Product, type ProductDoc } from "@/models/Product";
import { ProductVariant } from "@/models/ProductVariant";
import { CashEntry, HeldBill, Sale, SalesReturn, type HeldBillDoc, type SaleDoc, type SalesReturnDoc } from "@/models/Sales";
import { ShopMembership } from "@/models/ShopMembership";
import { User } from "@/models/User";
import { billingSetup, discountLimitBp, mayTakeReturns, oid } from "./common";
import { mobileKey } from "./constants";
import { resumeSalePostings } from "./posting";
import { findSale } from "./returns";

/**
 * Reads for the billing pages. Every query is pinned to the shop and the
 * member's branches; cashiers' lists hold their own bills. Costs are removed
 * here for everyone but owners, so they never reach a browser.
 */

const PAGE = 25;
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const plain = <T,>(doc: T) => JSON.parse(JSON.stringify(doc)) as Plain<T>;
const pageOf = (n: number | undefined) => Math.max(1, Math.min(10_000, Math.floor(Number(n) || 1)));
const isDate = (s: string | undefined): s is string => /^\d{4}-\d{2}-\d{2}$/.test(s ?? "");
const recover = (ctx: WorkspaceContext) => resumeSalePostings(ctx.shop.id).catch((e) => console.error("[sales] recovery", e));

/** Bills this member may list. */
const saleScope = (ctx: WorkspaceContext): Record<string, unknown> => ({ ...branchScope(ctx), ...(can(ctx, "sales.all") ? {} : { cashierId: oid(ctx.userId) }) });

function redact<T extends { lines: { costPaise: number; costSource: string }[] }>(ctx: WorkspaceContext, doc: T): T {
  if (can(ctx, "sales.profit")) return doc;
  return { ...doc, lines: doc.lines.map((l) => ({ ...l, costPaise: 0, costSource: "none" })) };
}
export type SaleView = Plain<Omit<SaleDoc, "lockToken" | "lockedUntil">>;
export type ReturnView = Plain<SalesReturnDoc>;
function saleView(ctx: WorkspaceContext, sale: SaleDoc): SaleView {
  const { lockToken: _t, lockedUntil: _u, ...rest } = redact(ctx, sale);
  void _t;
  void _u;
  return plain(rest);
}
const returnView = (ctx: WorkspaceContext, r: SalesReturnDoc): ReturnView => plain(redact(ctx, r));

// --- The catalogue at the counter ------------------------------------------------------

export type CounterVariant = { id: string; sku: string; itemCode: number; barcode: string; size: string; colour: string; colourHex: string; pricePaise: number; stock: number; image: string | null };
export type CounterProduct = { id: string; name: string; articleNumber: string; sizeSystem: string; mrpPaise: number; gstRate: number; image: string | null; variants: CounterVariant[] };
export type Catalogue = { products: CounterProduct[]; /** The one variant whose barcode, SKU or item code is exactly what was typed or scanned. */ exact: string | null; more: boolean };

const SHOWN = 24;

async function counterProducts(ctx: WorkspaceContext, branchId: string, products: ProductDoc[]): Promise<CounterProduct[]> {
  const ids = products.map((p) => p._id);
  const [variants, stock] = await Promise.all([
    ProductVariant.find({ shopId: ctx.shop.id, productId: { $in: ids }, status: "active" }).lean(),
    Inventory.find({ shopId: ctx.shop.id, branchId: oid(branchId), productId: { $in: ids } }).select("variantId quantity").lean(),
  ]);
  const qty = new Map(stock.map((s) => [String(s.variantId), s.quantity]));
  return products.map((p) => {
    const order = new Map((p.colours ?? []).map((c, i) => [normalizeKey(c.name), i]));
    const imageOf = (assetId: unknown) => (p.images ?? []).find((i) => String(i.assetId) === String(assetId))?.url ?? null;
    return {
      id: String(p._id),
      name: p.name,
      articleNumber: p.articleNumber,
      sizeSystem: p.sizeSystem,
      mrpPaise: p.mrp,
      gstRate: p.gstRate,
      image: p.images?.[0]?.url ?? null,
      variants: variants
        .filter((v) => String(v.productId) === String(p._id))
        .sort((a, b) => (order.get(a.colourKey) ?? 99) - (order.get(b.colourKey) ?? 99) || compareSizes(a.size, b.size))
        .map((v) => ({ id: String(v._id), sku: v.sku, itemCode: v.itemCode, barcode: v.barcode ?? "", size: v.size, colour: v.colour, colourHex: v.colourHex ?? "", pricePaise: v.sellingPrice ?? p.sellingPrice, stock: qty.get(String(v._id)) ?? 0, image: v.imageAssetId ? imageOf(v.imageAssetId) : null })),
    };
  });
}

/**
 * One size and colour by a typed code: any of its barcodes, its product QR
 * code, SKU or item code. Scanners use the scanning service instead
 * (src/lib/scanning/resolve.ts), which also says why a code was not found.
 */
export async function lookupCode(shopId: Types.ObjectId, code: string) {
  const c = cleanScan(code);
  if (!c) return null;
  const qr = readQr(c);
  const rows = qr ? [] : await Barcode.find({ shopId, key: { $in: lookupKeys(c) }, status: "active", variantId: { $ne: null } }).select("variantId").lean();
  const ids = qr?.kind === "product" ? [oid(qr.variantId)] : rows.map((r) => r.variantId!);
  const found = await ProductVariant.find({ shopId, status: "active", $or: [{ _id: { $in: ids } }, { barcode: c }, { sku: c.toUpperCase() }] }).select("productId").limit(2).lean();
  // The same number on two items: show both and let the person choose.
  if (found.length > 1) return null;
  if (found.length) return { variantId: found[0]._id, productId: found[0].productId, by: "code" as const };
  const byItem = /^\d{1,9}$/.test(c) ? await ProductVariant.findOne({ shopId, status: "active", itemCode: Number(c) }).select("productId").lean() : null;
  return byItem && { variantId: byItem._id, productId: byItem.productId, by: "item" as const };
}

export async function counterCatalogue(ctx: WorkspaceContext, params: { branchId: string; q?: string; brand?: string; category?: string }): Promise<Catalogue> {
  const branch = ctx.branches.find((b) => b.id === params.branchId && b.status === "active");
  if (!branch) return { products: [], exact: null, more: false };
  const shopId = ctx.shop.id;
  const and: Record<string, unknown>[] = [];
  if (params.brand && Types.ObjectId.isValid(params.brand)) and.push({ brandId: oid(params.brand) });
  if (params.category && Types.ObjectId.isValid(params.category)) and.push({ $or: [{ categoryId: oid(params.category) }, { subcategoryId: oid(params.category) }] });

  const q = (params.q ?? "").trim().slice(0, 60);
  const hit = q ? await lookupCode(shopId, q) : null;
  if (q) {
    // "oxford tan 8" finds a product where every word is its name, article, brand, a colour or a size.
    const words = q.split(/\s+/).slice(0, 6).map((word) => {
      const rx = new RegExp(escapeRegex(word), "i");
      return { $or: [{ searchText: rx }, { "colours.name": rx }, { sizes: new RegExp(`^${escapeRegex(word)}$`, "i") }] };
    });
    const bySku = q.length > 2 ? await ProductVariant.find({ shopId, sku: new RegExp(`^${escapeRegex(q.toUpperCase())}`) }).select("productId").limit(100).lean() : [];
    const byBarcode = q.length > 3 ? await productsByBarcode(shopId, q) : [];
    and.push({ $or: [{ $and: words }, { _id: { $in: [...bySku.map((v) => v.productId), ...byBarcode, ...(hit ? [hit.productId] : [])] } }] });
  } else if (!and.length) {
    // Nothing asked for: what this branch has, most recently moved first.
    const recent = await Inventory.aggregate<{ _id: Types.ObjectId }>([
      { $match: { shopId, branchId: oid(branch.id), quantity: { $gt: 0 } } },
      { $group: { _id: "$productId", at: { $max: "$lastMovementAt" } } },
      { $sort: { at: -1 } },
      { $limit: 200 },
    ]);
    const rank = new Map(recent.map((r, i) => [String(r._id), i]));
    const found = await Product.find({ shopId, status: "active", _id: { $in: recent.map((r) => r._id) } }).lean();
    found.sort((a, b) => rank.get(String(a._id))! - rank.get(String(b._id))!);
    return { products: await counterProducts(ctx, branch.id, found.slice(0, SHOWN) as ProductDoc[]), exact: null, more: found.length > SHOWN };
  }
  const found = (await Product.find({ shopId, status: "active", $and: and }).sort({ updatedAt: -1, _id: 1 }).limit(SHOWN + 1).lean()) as ProductDoc[];
  const products = await counterProducts(ctx, branch.id, found.slice(0, SHOWN));
  // A bare number is an item code only when it is not also a size or article someone is searching for.
  const exact = hit && products.some((p) => p.variants.some((v) => v.id === String(hit.variantId))) && (hit.by === "code" || products.length === 1) ? String(hit.variantId) : null;
  return { products, exact, more: found.length > SHOWN };
}

/** Current details of the variants in a saved cart, including ones no longer for sale (absent from the result). */
export async function counterItems(ctx: WorkspaceContext, branchId: string, variantIds: string[]): Promise<CounterProduct[]> {
  const branch = ctx.branches.find((b) => b.id === branchId && b.status === "active");
  const ids = variantIds.filter((v) => Types.ObjectId.isValid(v)).slice(0, 100).map(oid);
  if (!branch || !ids.length) return [];
  const variants = await ProductVariant.find({ shopId: ctx.shop.id, _id: { $in: ids } }).select("productId").lean();
  const products = (await Product.find({ shopId: ctx.shop.id, status: "active", _id: { $in: variants.map((v) => v.productId) } }).lean()) as ProductDoc[];
  return counterProducts(ctx, branch.id, products);
}

/** What the billing screen needs to know about the shop and the member. No costs. */
export async function counterSetup(ctx: WorkspaceContext) {
  const setup = await billingSetup(ctx);
  return {
    taxMode: setup.settings.taxMode,
    roundOff: setup.settings.roundOff,
    chargesGst: setup.chargesGst,
    state: setup.state,
    discountLimitBp: discountLimitBp(ctx, setup.settings),
    canChangePrice: ctx.role === "owner" || (ctx.role === "manager" && setup.settings.managerPriceChange),
  };
}
export type CounterSetup = Awaited<ReturnType<typeof counterSetup>>;

// --- Held bills --------------------------------------------------------------------------

export type HeldView = Plain<HeldBillDoc>;
export async function listHeld(ctx: WorkspaceContext, branchId?: string): Promise<HeldView[]> {
  const branches = ctx.branches.filter((b) => b.status === "active" && (!branchId || b.id === branchId)).map((b) => oid(b.id));
  const rows = await HeldBill.find({ shopId: ctx.shop.id, branchId: { $in: branches }, status: "held", ...(can(ctx, "sales.all") ? {} : { createdBy: oid(ctx.userId) }) })
    .sort({ updatedAt: -1 })
    .limit(200)
    .lean();
  return rows.map(plain);
}
export const waitingApprovals = (ctx: WorkspaceContext) =>
  can(ctx, "sales.all") ? HeldBill.countDocuments({ shopId: ctx.shop.id, branchId: { $in: ctx.branches.map((b) => oid(b.id)) }, status: "held", "approval.status": "requested" }) : Promise.resolve(0);

// --- Sales history ------------------------------------------------------------------------

export type SaleFilters = { q?: string; from?: string; to?: string; branch?: string; cashier?: string; method?: string; status?: string; sort?: string; page?: number };
export const SALE_SORTS = { newest: { createdAt: -1 }, oldest: { createdAt: 1 }, highest: { "totals.totalPaise": -1 }, lowest: { "totals.totalPaise": 1 } } as const;

export async function listSales(ctx: WorkspaceContext, f: SaleFilters) {
  await recover(ctx);
  const filter: Record<string, unknown> = saleScope(ctx);
  const and: Record<string, unknown>[] = [];
  const q = f.q?.trim().slice(0, 60);
  if (q) {
    const rx = new RegExp(escapeRegex(q), "i");
    const digits = mobileKey(q);
    and.push({ $or: [{ number: rx }, { "customer.name": rx }, ...(digits.length >= 4 ? [{ "customer.mobile": new RegExp(digits) }] : [])] });
  }
  if (isDate(f.from) || isDate(f.to)) filter.date = { ...(isDate(f.from) ? { $gte: f.from } : {}), ...(isDate(f.to) ? { $lte: f.to } : {}) };
  // Combined with the scope, so a branch or cashier outside it finds nothing.
  if (f.branch && Types.ObjectId.isValid(f.branch)) and.push({ branchId: oid(f.branch) });
  if (f.cashier && Types.ObjectId.isValid(f.cashier)) and.push({ cashierId: oid(f.cashier) });
  if (f.method) and.push({ "payments.method": f.method });
  if (f.status) and.push({ status: f.status });
  if (and.length) filter.$and = and;
  const page = pageOf(f.page);
  const sort = SALE_SORTS[(f.sort ?? "") as keyof typeof SALE_SORTS] ?? SALE_SORTS.newest;
  const [total, rows] = await Promise.all([
    Sale.countDocuments(filter),
    Sale.find(filter).select("number date createdAt branchName cashierName customer totals payments status exchangeOf refundedPaise").sort({ ...sort, _id: -1 }).skip((page - 1) * PAGE).limit(PAGE).lean(),
  ]);
  return { total, page, pages: Math.max(1, Math.ceil(total / PAGE)), rows: rows.map((r) => plain(r)) as unknown as SaleRow[] };
}
export type SaleRow = Pick<SaleView, "_id" | "number" | "date" | "createdAt" | "branchName" | "cashierName" | "customer" | "totals" | "payments" | "status" | "exchangeOf" | "refundedPaise">;

/** People who can bill at the member's branches, for the cashier filter. */
export async function cashierOptions(ctx: WorkspaceContext) {
  if (!can(ctx, "sales.all")) return [];
  const members = await ShopMembership.find({ shopId: ctx.shop.id, ...(ctx.role === "owner" ? {} : { $or: [{ userId: oid(ctx.userId) }, { branchIds: { $in: ctx.branches.map((b) => oid(b.id)) } }] }) }).select("userId").lean();
  const users = await User.find({ _id: { $in: members.map((m) => m.userId) } }).select("name").sort({ name: 1 }).lean();
  return users.map((u) => ({ value: String(u._id), label: u.name }));
}

/** A bill with what came back on it. Cashiers open their own bills, or any at their branch if they take returns. */
export async function saleDetail(ctx: WorkspaceContext, id: string) {
  await recover(ctx);
  const sale = await findSale(ctx, id);
  if (!sale) return null;
  const { settings } = await billingSetup(ctx);
  const returnsAllowed = mayTakeReturns(ctx, settings);
  if (!can(ctx, "sales.all") && String(sale.cashierId) !== ctx.userId && !returnsAllowed) return null;
  const returns = await SalesReturn.find({ shopId: ctx.shop.id, saleId: sale._id }).sort({ createdAt: 1 }).lean();
  return { sale: saleView(ctx, sale), returns: returns.map((r) => returnView(ctx, r)), returnsAllowed };
}

// --- Returns -------------------------------------------------------------------------------

export async function listReturns(ctx: WorkspaceContext, f: { q?: string; kind?: string; page?: number }) {
  await recover(ctx);
  const filter: Record<string, unknown> = { ...branchScope(ctx), ...(can(ctx, "sales.all") ? {} : { createdBy: oid(ctx.userId) }) };
  const q = f.q?.trim().slice(0, 60);
  if (q) {
    const rx = new RegExp(escapeRegex(q), "i");
    filter.$or = [{ number: rx }, { saleNumber: rx }, { customerName: rx }];
  }
  if (f.kind) filter.kind = String(f.kind);
  const page = pageOf(f.page);
  const [total, rows] = await Promise.all([SalesReturn.countDocuments(filter), SalesReturn.find(filter).sort({ createdAt: -1 }).skip((page - 1) * PAGE).limit(PAGE).lean()]);
  return { total, page, pages: Math.max(1, Math.ceil(total / PAGE)), rows: rows.map((r) => returnView(ctx, r)) };
}

export async function returnDetail(ctx: WorkspaceContext, id: string) {
  if (!Types.ObjectId.isValid(id)) return null;
  await recover(ctx);
  const r = await SalesReturn.findOne({ ...branchScope(ctx), _id: oid(id), ...(can(ctx, "sales.all") ? {} : { createdBy: oid(ctx.userId) }) }).lean();
  return r && returnView(ctx, r);
}

/** Bills matching an invoice number or customer, to start a return from. Only for members who may take returns. */
export async function findBillsForReturn(ctx: WorkspaceContext, q: string) {
  const { settings } = await billingSetup(ctx);
  const term = q.trim().slice(0, 40);
  if (!mayTakeReturns(ctx, settings) || term.length < 2) return [];
  const digits = mobileKey(term);
  const or: Record<string, unknown>[] = [{ number: new RegExp(`${escapeRegex(term)}$`, "i") }];
  if (digits.length === 10) or.push({ "customer.mobile": digits });
  if (can(ctx, "sales.all")) or.push({ "customer.name": new RegExp(escapeRegex(term), "i") });
  const rows = await Sale.find({ ...branchScope(ctx), $or: or }).select("number date branchName customer totals status").sort({ createdAt: -1 }).limit(10).lean();
  return rows.map((r) => plain(r)) as unknown as Pick<SaleView, "_id" | "number" | "date" | "branchName" | "customer" | "totals" | "status">[];
}

// --- Customers -------------------------------------------------------------------------------

export type CustomerView = Plain<CustomerDoc>;
const customerMatch = (ctx: WorkspaceContext, q?: string) => {
  const term = q?.trim().slice(0, 60) ?? "";
  const digits = mobileKey(term);
  return { shopId: ctx.shop.id, ...(term ? { $or: [{ nameKey: new RegExp(escapeRegex(term.toLowerCase())) }, ...(digits.length >= 3 ? [{ mobile: new RegExp(digits) }] : [])] } : {}) };
};

export async function searchCustomers(ctx: WorkspaceContext, q: string) {
  if (q.trim().length < 2) return [];
  const rows = await Customer.find(customerMatch(ctx, q)).select("name mobile gstin").sort({ updatedAt: -1 }).limit(8).lean();
  return rows.map((c) => ({ id: String(c._id), name: c.name, mobile: c.mobile, gstin: c.gstin }));
}
export type CustomerPick = Awaited<ReturnType<typeof searchCustomers>>[number];

export async function listCustomers(ctx: WorkspaceContext, f: { q?: string; page?: number }) {
  const page = pageOf(f.page);
  const match = customerMatch(ctx, f.q);
  const [total, docs] = await Promise.all([Customer.countDocuments(match), Customer.find(match).sort({ updatedAt: -1 }).skip((page - 1) * PAGE).limit(PAGE).lean()]);
  const bought = can(ctx, "customers.totals") ? await customerTotals(ctx, docs.map((d) => d._id)) : null;
  return { total, page, pages: Math.max(1, Math.ceil(total / PAGE)), rows: docs.map((d) => ({ ...plain(d), bought: bought ? (bought.get(String(d._id)) ?? { bills: 0, netPaise: 0 }) : null })) };
}

async function customerTotals(ctx: WorkspaceContext, ids: Types.ObjectId[]) {
  const rows = await Sale.aggregate<{ _id: Types.ObjectId; bills: number; total: number; refunded: number }>([
    { $match: { ...branchScope(ctx), customerId: { $in: ids } } },
    { $group: { _id: "$customerId", bills: { $sum: 1 }, total: { $sum: "$totals.totalPaise" }, refunded: { $sum: "$refundedPaise" } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), { bills: r.bills, netPaise: r.total - r.refunded }]));
}

export async function customerDetail(ctx: WorkspaceContext, id: string) {
  if (!Types.ObjectId.isValid(id)) return null;
  const customer = await Customer.findOne({ _id: oid(id), shopId: ctx.shop.id }).lean();
  if (!customer) return null;
  const [sales, returns, totals] = await Promise.all([
    Sale.find({ ...saleScope(ctx), customerId: customer._id }).sort({ createdAt: -1 }).limit(50).lean(),
    SalesReturn.find({ ...branchScope(ctx), customerId: customer._id, ...(can(ctx, "sales.all") ? {} : { createdBy: oid(ctx.userId) }) }).sort({ createdAt: -1 }).limit(50).lean(),
    can(ctx, "customers.totals") ? customerTotals(ctx, [customer._id]) : null,
  ]);
  return { customer: plain(customer), sales: sales.map((s) => saleView(ctx, s)), returns: returns.map((r) => returnView(ctx, r)), totals: totals ? (totals.get(id) ?? { bills: 0, netPaise: 0 }) : null };
}

// --- Figures ----------------------------------------------------------------------------------

export type Ranked = { key: string; label: string; sub?: string; pairs: number; paise: number };

/**
 * Sales figures for a range of business dates, from the records themselves.
 *
 *   billed        what customers were charged, GST included
 *   net sales     billed less returns and cancellations
 *   revenue       net sales without GST and rounding
 *   gross profit  revenue less cost, only for pairs whose cost is recorded
 *
 * An exchange counts as a return and a new sale. Money by method is what
 * actually came in less what went out, and adds up to net sales.
 */
export async function salesFigures(ctx: WorkspaceContext, range: { from: string; to: string }, branchIds: string[]) {
  const visible = new Set(ctx.branches.map((b) => b.id));
  const ids = branchIds.filter((b) => visible.has(b)).map(oid);
  const match = { shopId: ctx.shop.id, branchId: { $in: ids }, date: { $gte: range.from, $lte: range.to } };
  const lineCost = { $multiply: ["$lines.costPaise", "$lines.quantity"] };
  const known = { $ne: ["$lines.costSource", "none"] };
  const rank = (id: unknown, extra: Record<string, unknown> = {}) => [
    { $match: match },
    { $unwind: "$lines" },
    { $group: { _id: id, pairs: { $sum: "$lines.quantity" }, paise: { $sum: { $ifNull: ["$lines.payablePaise", "$lines.refundPaise"] } }, ...extra } },
  ];
  const named = { name: { $last: "$lines.productName" }, article: { $last: "$lines.articleNumber" } };
  const [sold, soldLines, back, backLines, cash, byBranch, backByBranch, byDay, backByDay, products, backProducts, sizes, backSizes, colours, backColours] = await Promise.all([
    Sale.aggregate<{ bills: number; billed: number; gross: number; discount: number; tax: number; round: number; cancelled: number; cancelledPaise: number }>([
      { $match: match },
      {
        $group: {
          _id: null,
          bills: { $sum: 1 },
          billed: { $sum: "$totals.totalPaise" },
          gross: { $sum: "$totals.grossPaise" },
          discount: { $sum: { $add: ["$totals.discountPaise", "$totals.billDiscountPaise"] } },
          tax: { $sum: { $add: ["$totals.cgstPaise", "$totals.sgstPaise", "$totals.igstPaise"] } },
          round: { $sum: "$totals.roundOffPaise" },
          cancelled: { $sum: { $cond: [{ $eq: ["$status", "cancelled"] }, 1, 0] } },
          cancelledPaise: { $sum: { $cond: [{ $eq: ["$status", "cancelled"] }, "$totals.totalPaise", 0] } },
        },
      },
    ]),
    Sale.aggregate<{ pairs: number; known: number; fromProduct: number; margin: number }>([
      { $match: match },
      { $unwind: "$lines" },
      {
        $group: {
          _id: null,
          pairs: { $sum: "$lines.quantity" },
          known: { $sum: { $cond: [known, "$lines.quantity", 0] } },
          fromProduct: { $sum: { $cond: [{ $eq: ["$lines.costSource", "product"] }, "$lines.quantity", 0] } },
          margin: { $sum: { $cond: [known, { $subtract: ["$lines.taxablePaise", lineCost] }, 0] } },
        },
      },
    ]),
    SalesReturn.aggregate<{ count: number; refund: number; taxable: number; tax: number }>([
      { $match: match },
      { $group: { _id: null, count: { $sum: 1 }, refund: { $sum: "$totals.refundPaise" }, taxable: { $sum: "$totals.taxablePaise" }, tax: { $sum: { $add: ["$totals.cgstPaise", "$totals.sgstPaise", "$totals.igstPaise"] } } } },
    ]),
    SalesReturn.aggregate<{ pairs: number; margin: number }>([
      { $match: match },
      { $unwind: "$lines" },
      // Goods that cannot be sold again are lost, so their cost stays a cost.
      { $group: { _id: null, pairs: { $sum: "$lines.quantity" }, margin: { $sum: { $cond: [known, { $subtract: ["$lines.taxablePaise", { $cond: ["$lines.restocked", lineCost, 0] }] }, 0] } } } },
    ]),
    CashEntry.aggregate<{ _id: string; received: number; refunded: number; count: number }>([
      { $match: match },
      { $group: { _id: "$method", received: { $sum: { $cond: [{ $eq: ["$direction", "in"] }, "$amountPaise", 0] } }, refunded: { $sum: { $cond: [{ $eq: ["$direction", "out"] }, "$amountPaise", 0] } }, count: { $sum: { $cond: [{ $eq: ["$direction", "in"] }, 1, 0] } } } },
      { $sort: { received: -1 } },
    ]),
    Sale.aggregate<{ _id: Types.ObjectId; bills: number; billed: number }>([{ $match: match }, { $group: { _id: "$branchId", bills: { $sum: { $cond: [{ $eq: ["$status", "cancelled"] }, 0, 1] } }, billed: { $sum: "$totals.totalPaise" } } }]),
    SalesReturn.aggregate<{ _id: Types.ObjectId; refund: number }>([{ $match: match }, { $group: { _id: "$branchId", refund: { $sum: "$totals.refundPaise" } } }]),
    Sale.aggregate<{ _id: string; billed: number }>([{ $match: match }, { $group: { _id: "$date", billed: { $sum: "$totals.totalPaise" } } }]),
    SalesReturn.aggregate<{ _id: string; refund: number }>([{ $match: match }, { $group: { _id: "$date", refund: { $sum: "$totals.refundPaise" } } }]),
    Sale.aggregate(rank("$lines.productId", named)),
    SalesReturn.aggregate(rank("$lines.productId", named)),
    Sale.aggregate(rank({ size: "$lines.size", system: "$lines.sizeSystem" })),
    SalesReturn.aggregate(rank({ size: "$lines.size", system: "$lines.sizeSystem" })),
    Sale.aggregate(rank({ $toLower: "$lines.colour" }, { name: { $last: "$lines.colour" } })),
    SalesReturn.aggregate(rank({ $toLower: "$lines.colour" }, { name: { $last: "$lines.colour" } })),
  ]);
  const s = sold[0] ?? { bills: 0, billed: 0, gross: 0, discount: 0, tax: 0, round: 0, cancelled: 0, cancelledPaise: 0 };
  const b = back[0] ?? { count: 0, refund: 0, taxable: 0, tax: 0 };
  const sl = soldLines[0] ?? { pairs: 0, known: 0, fromProduct: 0, margin: 0 };
  const bl = backLines[0] ?? { pairs: 0, margin: 0 };
  const bills = s.bills - s.cancelled;

  type Row = { _id: unknown; pairs: number; paise: number; name?: string; article?: string };
  const net = (out: Row[], returned: Row[], label: (r: Row) => { label: string; sub?: string }): Ranked[] => {
    const minus = new Map(returned.map((r) => [JSON.stringify(r._id), r]));
    return out
      .map((r) => {
        const m = minus.get(JSON.stringify(r._id));
        return { key: JSON.stringify(r._id), ...label(r), pairs: r.pairs - (m?.pairs ?? 0), paise: r.paise - (m?.paise ?? 0) };
      })
      .filter((r) => r.pairs > 0)
      .sort((x, y) => y.pairs - x.pairs || y.paise - x.paise)
      .slice(0, 6);
  };
  const days = new Map<string, number>();
  for (const d of byDay) days.set(d._id, d.billed);
  for (const d of backByDay) days.set(d._id, (days.get(d._id) ?? 0) - d.refund);
  const series: { date: string; netPaise: number }[] = [];
  for (let d = range.from; d <= range.to && series.length < 92; d = addDays(d, 1)) series.push({ date: d, netPaise: days.get(d) ?? 0 });

  return {
    bills,
    cancelled: s.cancelled,
    grossPaise: s.gross,
    discountPaise: s.discount,
    billedPaise: s.billed,
    /** GST added on top of prices, and rounding: what takes gross less discounts to billed. */
    addedPaise: s.billed - (s.gross - s.discount),
    returns: b.count,
    returnsPaise: b.refund,
    netPaise: s.billed - b.refund,
    gstPaise: s.tax - b.tax,
    revenuePaise: s.billed - s.tax - s.round - b.taxable,
    averagePaise: bills ? Math.round((s.billed - s.cancelledPaise) / bills) : 0,
    pairsSold: sl.pairs,
    pairsReturned: bl.pairs,
    profit: can(ctx, "sales.profit") ? { grossProfitPaise: sl.known ? sl.margin - bl.margin : null, pairsKnown: sl.known, pairsFromProductPrice: sl.fromProduct, pairs: sl.pairs } : null,
    methods: cash.map((c) => ({ method: c._id, receivedPaise: c.received, refundedPaise: c.refunded, count: c.count })),
    branches: ctx.branches
      .filter((x) => ids.some((i) => String(i) === x.id))
      .map((x) => {
        const o = byBranch.find((r) => String(r._id) === x.id);
        const r = backByBranch.find((r) => String(r._id) === x.id);
        return { id: x.id, name: x.name, bills: o?.bills ?? 0, netPaise: (o?.billed ?? 0) - (r?.refund ?? 0) };
      }),
    days: series,
    topProducts: net(products, backProducts, (r) => ({ label: r.name ?? "", sub: r.article })),
    topSizes: net(sizes, backSizes, (r) => {
      const id = r._id as { size: string; system: string };
      return { label: id.size, sub: id.system };
    }),
    topColours: net(colours, backColours, (r) => ({ label: r.name ?? "" })),
  };
}
export type SalesFigures = Awaited<ReturnType<typeof salesFigures>>;

export async function recentSales(ctx: WorkspaceContext, branchIds: string[], limit = 6) {
  const rows = await Sale.find({ ...saleScope(ctx), $and: [{ branchId: { $in: branchIds.map(oid) } }] }).select("number createdAt branchName customer totals payments status exchangeOf").sort({ createdAt: -1 }).limit(limit).lean();
  return rows.map((r) => plain(r)) as unknown as Pick<SaleView, "_id" | "number" | "createdAt" | "branchName" | "customer" | "totals" | "payments" | "status" | "exchangeOf">[];
}

/** A cashier's own day: counts only, no takings. */
export async function myDay(ctx: WorkspaceContext, today: string) {
  const mine = { ...branchScope(ctx), date: today };
  const [bills, returns] = await Promise.all([Sale.countDocuments({ ...mine, cashierId: oid(ctx.userId), status: { $ne: "cancelled" } }), SalesReturn.countDocuments({ ...mine, createdBy: oid(ctx.userId) })]);
  return { bills, returns };
}
