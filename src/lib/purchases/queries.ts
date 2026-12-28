import "server-only";
import { productsByBarcode } from "@/lib/inventory/products";
import { Types } from "mongoose";
import { compareSizes, normalizeKey } from "@/lib/inventory/constants";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import { Inventory } from "@/models/Inventory";
import { Product } from "@/models/Product";
import { ProductVariant } from "@/models/ProductVariant";
import { Shop } from "@/models/Shop";
import {
  GoodsReceipt,
  PurchaseInvoice,
  PurchaseOrder,
  PurchaseReturn,
  SupplierAllocation,
  SupplierLedgerEntry,
  SupplierPayment,
  type InvoiceDoc,
  type OrderDoc,
  type PaymentDoc,
  type ReceiptDoc,
  type ReturnDoc,
} from "@/models/Purchasing";
import { Supplier, type SupplierDoc } from "@/models/Supplier";
import { canFinance, canSeePurchaseCosts, inBranches, oid, shopToday } from "./common";
import { LEDGER_TYPES, addDays, type OrderStatus } from "./constants";
import { accountDue } from "./payments";
import { resumePurchasePostings } from "./posting";
import { supplierHasHistory } from "./suppliers";

/**
 * Reads for the purchase pages. Every query is pinned to the shop and, for
 * documents that have a branch, to the member's branches. Costs, balances and
 * supplier finances are removed here for members who may not see them, so
 * they never reach the browser.
 */

/** Database documents as plain JSON: ids and dates become strings. */
export type Plain<T> = T extends Types.ObjectId | Date ? string : T extends (infer U)[] ? Plain<U>[] : T extends object ? { [K in keyof T]: Plain<T[K]> } : T;
export const plain = <T>(value: T) => JSON.parse(JSON.stringify(value)) as Plain<T>;

export const PAGE = 25;
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const validId = (s: string | undefined) => (s && Types.ObjectId.isValid(s) ? oid(s) : null);
const pageOf = (n?: number) => Math.max(1, Math.min(10_000, Math.floor(n || 1)));
const paged = <T>(rows: T[], total: number, page: number) => ({ rows, total, page, pages: Math.max(1, Math.ceil(total / PAGE)) });
const search = (q: string | undefined, fields: string[]) => {
  const term = q?.trim().slice(0, 60);
  if (!term) return {};
  const rx = new RegExp(escapeRegex(term), "i");
  return { $or: fields.map((f) => ({ [f]: rx })) };
};

async function recover(ctx: WorkspaceContext) {
  await resumePurchasePostings(ctx.shop.id).catch((e) => console.error("[purchases] resume", e));
}

// --- Redaction ---------------------------------------------------------------------

export function orderView(ctx: WorkspaceContext, doc: OrderDoc) {
  const o = plain(doc);
  const costs = canSeePurchaseCosts(ctx);
  return {
    ...o,
    totals: costs ? o.totals : null,
    quantity: o.totals.quantity,
    received: o.lines.reduce((s, l) => s + l.receivedQty, 0),
    lines: o.lines.map((l) => ({ ...l, unitCostPaise: costs ? l.unitCostPaise : null, discountBp: costs ? l.discountBp : null })),
    invoiceDiscountPaise: costs ? o.invoiceDiscountPaise : null,
    chargesPaise: costs ? o.chargesPaise : null,
  };
}
export type OrderView = ReturnType<typeof orderView>;

export function receiptView(ctx: WorkspaceContext, doc: ReceiptDoc) {
  const r = plain(doc);
  const costs = canSeePurchaseCosts(ctx);
  return {
    ...r,
    invoiceId: costs ? r.invoiceId : null,
    invoiceNumber: costs ? r.invoiceNumber : "",
    lines: r.lines.map((l) => ({ ...l, unitCostPaise: costs ? l.unitCostPaise : null, discountBp: costs ? l.discountBp : null })),
    accepted: r.lines.reduce((s, l) => s + l.acceptedQty, 0),
    rejected: r.lines.reduce((s, l) => s + l.rejectedQty, 0),
    returned: r.lines.reduce((s, l) => s + l.returnedQty, 0),
  };
}
export type ReceiptView = ReturnType<typeof receiptView>;

/** Without finance access, only contact details: no PAN, terms, credit, balances or notes. */
export function supplierView(ctx: WorkspaceContext, s: SupplierDoc) {
  const money = canFinance(ctx);
  return {
    id: String(s._id),
    name: s.name,
    contactPerson: s.contactPerson,
    mobile: s.mobile,
    altMobile: s.altMobile,
    email: s.email,
    gstin: s.gstin,
    billingAddress: s.billingAddress,
    shippingAddress: s.shippingAddress,
    status: s.status,
    archived: Boolean(s.archivedAt),
    pan: money ? s.pan : null,
    paymentTermDays: money ? s.paymentTermDays : null,
    creditLimit: money ? s.creditLimit : null,
    openingBalance: money ? s.openingBalance : null,
    notes: money ? s.notes : null,
  };
}
export type SupplierView = ReturnType<typeof supplierView>;

// --- Suppliers ---------------------------------------------------------------------

async function balances(shopId: Types.ObjectId, supplierIds?: Types.ObjectId[]) {
  const rows = await SupplierLedgerEntry.aggregate<{ _id: Types.ObjectId; balance: number }>([
    { $match: { shopId, ...(supplierIds ? { supplierId: { $in: supplierIds } } : {}) } },
    { $group: { _id: "$supplierId", balance: { $sum: "$amountPaise" } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r.balance]));
}

export type SupplierFilters = { q?: string; status?: string; sort?: string; page?: number };

export async function listSuppliers(ctx: WorkspaceContext, f: SupplierFilters) {
  await recover(ctx);
  const filter: Record<string, unknown> = { shopId: ctx.shop.id, ...search(f.q, ["name", "contactPerson", "mobile", "email", "gstin"]) };
  if (f.status === "archived") filter.archivedAt = { $ne: null };
  else {
    filter.archivedAt = null;
    if (f.status === "active" || f.status === "inactive") filter.status = f.status;
  }
  const money = canFinance(ctx);
  const page = pageOf(f.page);
  const total = await Supplier.countDocuments(filter);
  let docs: SupplierDoc[];
  let owed: Map<string, number>;
  if (money && f.sort === "balance") {
    // Balances live in the ledger, so they are sorted before the page is cut.
    const all = await Supplier.find(filter).sort({ name: 1 }).lean();
    owed = await balances(ctx.shop.id);
    all.sort((a, b) => (owed.get(String(b._id)) ?? 0) - (owed.get(String(a._id)) ?? 0));
    docs = all.slice((page - 1) * PAGE, page * PAGE);
  } else {
    docs = await Supplier.find(filter)
      .collation({ locale: "en" })
      .sort(f.sort === "newest" ? { createdAt: -1 } : f.sort === "name-desc" ? { name: -1 } : { name: 1 })
      .skip((page - 1) * PAGE)
      .limit(PAGE)
      .lean();
    owed = money ? await balances(ctx.shop.id, docs.map((d) => d._id)) : new Map();
  }
  return paged(docs.map((d) => ({ ...supplierView(ctx, d), balance: money ? (owed.get(String(d._id)) ?? 0) : null })), total, page);
}

/** Suppliers that can be chosen in a new purchase. */
export async function supplierOptions(ctx: WorkspaceContext, includeClosed = false) {
  const filter = includeClosed ? { shopId: ctx.shop.id } : { shopId: ctx.shop.id, archivedAt: null, status: "active" as const };
  const rows = await Supplier.find(filter).collation({ locale: "en" }).sort({ name: 1 }).select("name gstin paymentTermDays").lean();
  return rows.map((s) => ({ id: String(s._id), name: s.name, gstin: s.gstin, paymentTermDays: canFinance(ctx) ? s.paymentTermDays : 0 }));
}

export async function getSupplier(ctx: WorkspaceContext, supplierId: string) {
  const id = validId(supplierId);
  if (!id) return null;
  await recover(ctx);
  const doc = await Supplier.findOne({ _id: id, shopId: ctx.shop.id }).lean();
  if (!doc) return null;
  return { ...supplierView(ctx, doc), hasHistory: await supplierHasHistory(ctx, id) };
}

/** What is owed, overdue and held in credit for one supplier. */
export async function supplierMoney(ctx: WorkspaceContext, supplierId: string) {
  if (!canFinance(ctx)) return null;
  const own = { shopId: ctx.shop.id, supplierId: oid(supplierId) };
  const today = await shopToday(ctx);
  const [balance, open, payments, returns, account, purchased] = await Promise.all([
    balances(ctx.shop.id, [own.supplierId]),
    PurchaseInvoice.find({ ...own, status: "confirmed", outstandingPaise: { $gt: 0 } }).sort({ dueDate: 1, invoiceDate: 1 }).lean(),
    SupplierPayment.find({ ...own, status: "posted", unallocatedPaise: { $gt: 0 } }).sort({ date: 1 }).lean(),
    PurchaseReturn.find({ ...own, status: "posted", unallocatedPaise: { $gt: 0 } }).sort({ date: 1 }).lean(),
    accountDue(ctx.shop.id, own.supplierId),
    PurchaseInvoice.aggregate<{ total: number; count: number }>([{ $match: { ...own, status: "confirmed" } }, { $group: { _id: null, total: { $sum: "$totalPaise" }, count: { $sum: 1 } } }]),
  ]);
  const credits = [
    ...(account < 0 ? [{ type: "account" as const, id: "", label: "Opening advance and credit notes", amount: -account }] : []),
    ...payments.map((p) => ({ type: "payment" as const, id: String(p._id), label: `Advance ${p.number}`, amount: p.unallocatedPaise })),
    ...returns.map((r) => ({ type: "return" as const, id: String(r._id), label: `Return ${r.number}`, amount: r.unallocatedPaise })),
  ];
  return {
    balance: balance.get(supplierId) ?? 0,
    invoiceOutstanding: open.reduce((s, i) => s + i.outstandingPaise, 0),
    accountDue: Math.max(0, account),
    unusedCredit: credits.reduce((s, c) => s + c.amount, 0),
    overdue: open.filter((i) => i.dueDate < today).reduce((s, i) => s + i.outstandingPaise, 0),
    purchased: purchased[0]?.total ?? 0,
    invoices: purchased[0]?.count ?? 0,
    credits,
    bills: [
      ...(account > 0 ? [{ id: "account", number: "Opening balance", date: "", dueDate: "", outstanding: account, overdue: false }] : []),
      ...open.map((i) => ({ id: String(i._id), number: `${i.number} (${i.supplierInvoiceNo})`, date: i.invoiceDate, dueDate: i.dueDate, outstanding: i.outstandingPaise, overdue: i.dueDate < today })),
    ],
  };
}
export type SupplierMoney = NonNullable<Awaited<ReturnType<typeof supplierMoney>>>;

/** The statement: balance brought forward, then entries oldest first with a running balance. */
export async function statement(ctx: WorkspaceContext, supplierId: string, from?: string, to?: string) {
  if (!canFinance(ctx)) return null;
  const id = validId(supplierId);
  if (!id) return null;
  const isDate = (s?: string) => Boolean(s && /^\d{4}-\d{2}-\d{2}$/.test(s));
  const all = await SupplierLedgerEntry.find({ shopId: ctx.shop.id, supplierId: id }).sort({ date: 1, createdAt: 1, line: 1, _id: 1 }).lean();
  let running = 0;
  let opening = 0;
  const rows = [];
  for (const e of all) {
    if (isDate(from) && e.date < from!) {
      running += e.amountPaise;
      opening = running;
      continue;
    }
    if (isDate(to) && e.date > to!) break;
    running += e.amountPaise;
    rows.push({
      id: String(e._id),
      date: e.date,
      type: e.type,
      label: LEDGER_TYPES[e.type] ?? e.type,
      refId: e.refId ? String(e.refId) : "",
      refNumber: e.refNumber,
      note: e.note,
      by: e.createdByName,
      debit: e.amountPaise < 0 ? -e.amountPaise : 0,
      credit: e.amountPaise > 0 ? e.amountPaise : 0,
      balance: running,
    });
  }
  return { opening, closing: running, rows, debit: rows.reduce((s, r) => s + r.debit, 0), credit: rows.reduce((s, r) => s + r.credit, 0) };
}

// --- Orders and receipts -------------------------------------------------------------

export type DocFilters = { q?: string; status?: string; supplier?: string; branch?: string; page?: number };

/** The member's branch scope, narrowed to one of their branches when asked. */
function scoped(ctx: WorkspaceContext, f: DocFilters) {
  const filter: Record<string, unknown> = { ...inBranches(ctx) };
  if (f.branch && ctx.branches.some((b) => b.id === f.branch)) filter.branchId = oid(f.branch);
  const supplier = validId(f.supplier);
  if (supplier) filter.supplierId = supplier;
  return filter;
}

export async function listOrders(ctx: WorkspaceContext, f: DocFilters) {
  await recover(ctx);
  const filter = { ...scoped(ctx, f), ...search(f.q, ["number", "supplierName", "lines.articleNumber", "lines.productName"]) } as Record<string, unknown>;
  if (f.status === "open") filter.status = { $in: ["ordered", "partial"] };
  else if (f.status) filter.status = f.status as OrderStatus;
  const page = pageOf(f.page);
  const [total, docs] = await Promise.all([PurchaseOrder.countDocuments(filter), PurchaseOrder.find(filter).sort({ orderDate: -1, createdAt: -1 }).skip((page - 1) * PAGE).limit(PAGE).lean()]);
  return paged(docs.map((d) => orderView(ctx, d)), total, page);
}

export async function getOrder(ctx: WorkspaceContext, orderId: string) {
  const id = validId(orderId);
  if (!id) return null;
  await recover(ctx);
  const doc = await PurchaseOrder.findOne({ _id: id, ...inBranches(ctx) }).lean();
  if (!doc) return null;
  const receipts = await GoodsReceipt.find({ ...inBranches(ctx), orderId: id }).sort({ createdAt: -1 }).lean();
  return { order: orderView(ctx, doc), receipts: receipts.map((r) => receiptView(ctx, r)) };
}

export async function listReceipts(ctx: WorkspaceContext, f: DocFilters) {
  await recover(ctx);
  const filter = { ...scoped(ctx, f), ...search(f.q, ["number", "supplierName", "orderNumber", "deliveryRef", "lines.articleNumber"]) } as Record<string, unknown>;
  if (f.status === "unbilled" && canSeePurchaseCosts(ctx)) Object.assign(filter, { status: "posted", invoiceId: null });
  else if (f.status === "posted" || f.status === "reversed") filter.status = f.status;
  const page = pageOf(f.page);
  const [total, docs] = await Promise.all([GoodsReceipt.countDocuments(filter), GoodsReceipt.find(filter).sort({ receivedDate: -1, createdAt: -1 }).skip((page - 1) * PAGE).limit(PAGE).lean()]);
  return paged(docs.map((d) => receiptView(ctx, d)), total, page);
}

export async function getReceipt(ctx: WorkspaceContext, receiptId: string) {
  const id = validId(receiptId);
  if (!id) return null;
  await recover(ctx);
  const doc = await GoodsReceipt.findOne({ _id: id, ...inBranches(ctx) }).lean();
  if (!doc) return null;
  const returns = canFinance(ctx) ? await PurchaseReturn.find({ ...inBranches(ctx), receiptId: id }).sort({ createdAt: -1 }).lean() : [];
  return { receipt: receiptView(ctx, doc), returns: returns.map((r) => plain(r)) };
}

/** Posted receipts of a supplier that no invoice covers yet, with something left to bill. */
export async function unbilledReceipts(ctx: WorkspaceContext, supplierId: string) {
  const id = validId(supplierId);
  if (!id || !canFinance(ctx)) return [];
  const docs = await GoodsReceipt.find({ ...inBranches(ctx), supplierId: id, status: "posted", invoiceId: null }).sort({ receivedDate: 1 }).lean();
  return docs.map((d) => receiptView(ctx, d)).filter((r) => r.lines.some((l) => l.acceptedQty > l.returnedQty));
}

/** Pricing carried over from the orders behind some receipts, as the invoice's starting point. */
export async function orderPricing(ctx: WorkspaceContext, orderIds: string[]) {
  const ids = orderIds.map(validId).filter(Boolean) as Types.ObjectId[];
  if (!ids.length || !canFinance(ctx)) return [];
  const docs = await PurchaseOrder.find({ ...inBranches(ctx), _id: { $in: ids } }).lean();
  return docs.map((d) => orderView(ctx, d));
}

// --- Invoices, payments, returns ---------------------------------------------------

export async function listInvoices(ctx: WorkspaceContext, f: DocFilters) {
  if (!canFinance(ctx)) return paged<Plain<InvoiceDoc>>([], 0, 1);
  await recover(ctx);
  const filter = { ...scoped(ctx, f), ...search(f.q, ["number", "supplierInvoiceNo", "supplierName"]) } as Record<string, unknown>;
  if (f.status === "overdue") Object.assign(filter, { status: "confirmed", outstandingPaise: { $gt: 0 }, dueDate: { $lt: await shopToday(ctx) } });
  else if (f.status === "cancelled") filter.status = "cancelled";
  else if (f.status === "unpaid" || f.status === "partial" || f.status === "paid") Object.assign(filter, { status: "confirmed", paymentStatus: f.status });
  const page = pageOf(f.page);
  const [total, docs] = await Promise.all([PurchaseInvoice.countDocuments(filter), PurchaseInvoice.find(filter).sort({ invoiceDate: -1, createdAt: -1 }).skip((page - 1) * PAGE).limit(PAGE).lean()]);
  return paged(docs.map((d) => plain(d)), total, page);
}

export async function getInvoice(ctx: WorkspaceContext, invoiceId: string) {
  const id = validId(invoiceId);
  if (!id || !canFinance(ctx)) return null;
  await recover(ctx);
  const doc = await PurchaseInvoice.findOne({ _id: id, ...inBranches(ctx) }).lean();
  if (!doc) return null;
  const [rows, returns] = await Promise.all([
    SupplierAllocation.find({ shopId: ctx.shop.id, targetType: "invoice", targetId: id }).lean(),
    PurchaseReturn.find({ shopId: ctx.shop.id, invoiceId: id }).sort({ createdAt: 1 }).lean(),
  ]);
  const payIds = rows.filter((r) => r.sourceType === "payment").map((r) => r.sourceId!);
  const payments = await SupplierPayment.find({ shopId: ctx.shop.id, _id: { $in: payIds } }).sort({ date: 1 }).lean();
  const applied = payments.map((p) => ({ ...plain(p), appliedPaise: rows.filter((r) => String(r.sourceId) === String(p._id)).reduce((s, r) => s + r.amountPaise, 0) }));
  const accountApplied = rows.filter((r) => r.sourceType === "account").reduce((s, r) => s + r.amountPaise, 0);
  return { invoice: plain(doc), payments: applied, accountApplied, returns: returns.map((r) => plain(r)), today: await shopToday(ctx) };
}

export async function listPayments(ctx: WorkspaceContext, f: DocFilters) {
  if (!canFinance(ctx)) return paged<Plain<PaymentDoc>>([], 0, 1);
  await recover(ctx);
  const supplier = validId(f.supplier);
  const filter = { shopId: ctx.shop.id, ...(supplier ? { supplierId: supplier } : {}), ...search(f.q, ["number", "supplierName", "reference"]) } as Record<string, unknown>;
  if (f.status === "posted" || f.status === "void") filter.status = f.status;
  if (f.status === "advance") Object.assign(filter, { status: "posted", unallocatedPaise: { $gt: 0 } });
  const page = pageOf(f.page);
  const [total, docs] = await Promise.all([SupplierPayment.countDocuments(filter), SupplierPayment.find(filter).sort({ date: -1, createdAt: -1 }).skip((page - 1) * PAGE).limit(PAGE).lean()]);
  return paged(docs.map((d) => plain(d)), total, page);
}

export async function getPayment(ctx: WorkspaceContext, paymentId: string) {
  const id = validId(paymentId);
  if (!id || !canFinance(ctx)) return null;
  await recover(ctx);
  const doc = await SupplierPayment.findOne({ _id: id, shopId: ctx.shop.id }).lean();
  if (!doc) return null;
  const rows = await SupplierAllocation.find({ shopId: ctx.shop.id, sourceType: "payment", sourceId: id }).lean();
  const invoices = await PurchaseInvoice.find({ shopId: ctx.shop.id, _id: { $in: rows.map((r) => r.targetId).filter(Boolean) as Types.ObjectId[] } }).lean();
  const net = new Map<string, number>();
  for (const r of rows) net.set(r.targetId ? String(r.targetId) : "account", (net.get(r.targetId ? String(r.targetId) : "account") ?? 0) + r.amountPaise);
  const allocations = [...net]
    .filter(([, amount]) => amount !== 0)
    .map(([key, amount]) => ({ id: key, number: key === "account" ? "Opening balance" : (invoices.find((i) => String(i._id) === key)?.number ?? ""), amount }));
  return { payment: plain(doc), allocations };
}

export async function listReturns(ctx: WorkspaceContext, f: DocFilters) {
  if (!canFinance(ctx)) return paged<Plain<ReturnDoc>>([], 0, 1);
  await recover(ctx);
  const filter = { ...scoped(ctx, f), ...search(f.q, ["number", "supplierName", "receiptNumber", "creditNoteRef"]) } as Record<string, unknown>;
  if (f.status === "posted" || f.status === "reversed") filter.status = f.status;
  if (f.status === "credit") Object.assign(filter, { status: "posted", unallocatedPaise: { $gt: 0 } });
  const page = pageOf(f.page);
  const [total, docs] = await Promise.all([PurchaseReturn.countDocuments(filter), PurchaseReturn.find(filter).sort({ date: -1, createdAt: -1 }).skip((page - 1) * PAGE).limit(PAGE).lean()]);
  return paged(docs.map((d) => plain(d)), total, page);
}

export async function getReturn(ctx: WorkspaceContext, returnId: string) {
  const id = validId(returnId);
  if (!id || !canFinance(ctx)) return null;
  await recover(ctx);
  const doc = await PurchaseReturn.findOne({ _id: id, ...inBranches(ctx) }).lean();
  return doc ? plain(doc) : null;
}

/** Stock at the receipt's branch for its items, to show what can actually go back. */
export async function stockAt(ctx: WorkspaceContext, branchId: string, variantIds: string[]) {
  const rows = await Inventory.find({ shopId: ctx.shop.id, branchId: oid(branchId), variantId: { $in: variantIds.map(oid) } }).select("variantId quantity").lean();
  return Object.fromEntries(rows.map((r) => [String(r.variantId), r.quantity])) as Record<string, number>;
}

// --- Item search for order and purchase forms ----------------------------------------

export type PickVariant = { id: string; sku: string; size: string; colour: string; colourHex: string; stock: number; cost: number | null; lastCost: number | null };
export type PickProduct = { productId: string; productName: string; articleNumber: string; image: string | null; gstRate: number; variants: PickVariant[] };

async function pickProducts(ctx: WorkspaceContext, match: Record<string, unknown>, branchId: string, limit: number): Promise<PickProduct[]> {
  const products = await Product.find({ shopId: ctx.shop.id, ...match }).sort({ updatedAt: -1 }).limit(limit).lean();
  if (!products.length) return [];
  const ids = products.map((p) => p._id);
  const costs = canSeePurchaseCosts(ctx);
  const branch = ctx.branches.find((b) => b.id === branchId);
  const [variants, rows, last] = await Promise.all([
    ProductVariant.find({ shopId: ctx.shop.id, productId: { $in: ids }, status: "active" }).lean(),
    branch ? Inventory.find({ shopId: ctx.shop.id, productId: { $in: ids }, branchId: oid(branch.id) }).select("variantId quantity").lean() : [],
    costs
      ? GoodsReceipt.aggregate<{ _id: Types.ObjectId; cost: number }>([
          { $match: { shopId: ctx.shop.id, status: "posted", "lines.productId": { $in: ids } } },
          { $sort: { receivedDate: -1, createdAt: -1 } },
          { $unwind: "$lines" },
          { $match: { "lines.productId": { $in: ids } } },
          { $group: { _id: "$lines.variantId", cost: { $first: "$lines.unitCostPaise" } } },
        ])
      : [],
  ]);
  const qty = new Map(rows.map((r) => [String(r.variantId), r.quantity]));
  const lastCost = new Map(last.map((l) => [String(l._id), l.cost]));
  return products.map((p) => {
    const order = new Map((p.colours ?? []).map((c, i) => [normalizeKey(c.name), i]));
    return {
      productId: String(p._id),
      productName: p.name,
      articleNumber: p.articleNumber,
      image: p.images?.[0]?.url ?? null,
      gstRate: p.gstRate,
      variants: variants
        .filter((v) => String(v.productId) === String(p._id))
        .sort((a, b) => (order.get(a.colourKey) ?? 99) - (order.get(b.colourKey) ?? 99) || compareSizes(a.size, b.size))
        .map((v) => ({
          id: String(v._id),
          sku: v.sku,
          size: v.size,
          colour: v.colour,
          colourHex: v.colourHex ?? "",
          stock: qty.get(String(v._id)) ?? 0,
          cost: costs ? (v.purchasePrice ?? p.purchasePrice) : null,
          lastCost: costs ? (lastCost.get(String(v._id)) ?? null) : null,
        })),
    };
  });
}

export async function searchItems(ctx: WorkspaceContext, q: string, branchId: string) {
  const term = q.trim().slice(0, 60);
  if (!term) return [];
  const byCode = await ProductVariant.find({ shopId: ctx.shop.id, $or: [{ sku: new RegExp(`^${escapeRegex(term.toUpperCase())}`) }, { barcode: term }] }).select("productId").limit(50).lean();
  return pickProducts(
    ctx,
    { status: { $ne: "archived" }, $or: [{ searchText: new RegExp(escapeRegex(term.toLowerCase()), "i") }, { _id: { $in: [...byCode.map((v) => v.productId), ...(await productsByBarcode(ctx.shop.id, term))] } }] },
    branchId,
    8,
  );
}

/** The products already on a draft order, so it can be edited. */
export async function itemsFor(ctx: WorkspaceContext, productIds: string[], branchId: string) {
  return pickProducts(ctx, { _id: { $in: productIds.map(oid) } }, branchId, 200);
}

/** Products and pairs for a new order form, from a list of sizes. Sizes of other shops, or no longer sold, are left out. */
export async function suggestedEntries(ctx: WorkspaceContext, wanted: { variantId: string; quantity: number }[], branchId: string) {
  const variants = await ProductVariant.find({ shopId: ctx.shop.id, status: "active", _id: { $in: wanted.map((w) => oid(w.variantId)) } }).select("productId").lean();
  const pairs = new Map(wanted.map((w) => [w.variantId, w.quantity]));
  const products = await itemsFor(ctx, [...new Set(variants.map((v) => String(v.productId)))], branchId);
  return products.map((product) => ({ product, qty: Object.fromEntries(product.variants.filter((v) => pairs.has(v.id)).map((v) => [v.id, String(pairs.get(v.id))])) })).filter((e) => Object.keys(e.qty).length > 0);
}

/** Shop details printed at the head of purchase documents. */
export async function shopHeader(ctx: WorkspaceContext) {
  const shop = await Shop.findById(ctx.shop.id).select("business address").lean();
  const a = shop?.address;
  return {
    name: ctx.shop.displayName,
    address: a ? [a.street, a.city, a.district, a.state, a.pincode].filter(Boolean).join(", ") : "",
    phone: shop?.business?.mobile ?? "",
    gstin: shop?.business?.gstin ?? "",
  };
}
export type ShopHeader = Awaited<ReturnType<typeof shopHeader>>;

// --- Overview --------------------------------------------------------------------------

export async function purchaseOverview(ctx: WorkspaceContext) {
  await recover(ctx);
  const shopId = ctx.shop.id;
  const scope = inBranches(ctx);
  const money = canFinance(ctx);
  const [suppliers, activeSuppliers, pending, partial, drafts, recentReceipts, openOrders] = await Promise.all([
    Supplier.countDocuments({ shopId, archivedAt: null }),
    Supplier.countDocuments({ shopId, archivedAt: null, status: "active" }),
    PurchaseOrder.countDocuments({ ...scope, status: "ordered" }),
    PurchaseOrder.countDocuments({ ...scope, status: "partial" }),
    PurchaseOrder.countDocuments({ ...scope, status: "draft" }),
    GoodsReceipt.find({ ...scope, status: "posted" }).sort({ createdAt: -1 }).limit(5).lean(),
    PurchaseOrder.find({ ...scope, status: { $in: ["ordered", "partial"] } }).sort({ expectedDate: 1, orderDate: 1 }).limit(6).lean(),
  ]);
  const base = {
    suppliers,
    activeSuppliers,
    pending,
    partial,
    drafts,
    recentReceipts: recentReceipts.map((r) => receiptView(ctx, r)),
    openOrders: openOrders.map((o) => orderView(ctx, o)),
  };
  if (!money) return { ...base, finance: null };

  const today = await shopToday(ctx);
  // Six calendar months, ending with this one.
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - (5 - i), 1));
    return d.toISOString().slice(0, 7);
  });
  const confirmed = { shopId, status: "confirmed" as const };
  const [total, overdue, recentInvoices, recentPayments, trend, top, owed, dueSoon] = await Promise.all([
    PurchaseInvoice.aggregate<{ total: number; count: number }>([{ $match: confirmed }, { $group: { _id: null, total: { $sum: "$totalPaise" }, count: { $sum: 1 } } }]),
    PurchaseInvoice.aggregate<{ total: number; count: number }>([
      { $match: { ...confirmed, outstandingPaise: { $gt: 0 }, dueDate: { $lt: today } } },
      { $group: { _id: null, total: { $sum: "$outstandingPaise" }, count: { $sum: 1 } } },
    ]),
    PurchaseInvoice.find(confirmed).sort({ createdAt: -1 }).limit(5).lean(),
    SupplierPayment.find({ shopId, status: "posted" }).sort({ createdAt: -1 }).limit(5).lean(),
    PurchaseInvoice.aggregate<{ _id: string; total: number }>([{ $match: { ...confirmed, invoiceDate: { $gte: `${months[0]}-01` } } }, { $group: { _id: { $substrBytes: ["$invoiceDate", 0, 7] }, total: { $sum: "$totalPaise" } } }]),
    PurchaseInvoice.aggregate<{ _id: Types.ObjectId; name: string; total: number }>([
      { $match: { ...confirmed, invoiceDate: { $gte: addDays(today, -365) } } },
      { $group: { _id: "$supplierId", name: { $last: "$supplierName" }, total: { $sum: "$totalPaise" } } },
      { $sort: { total: -1 } },
      { $limit: 5 },
    ]),
    balances(shopId),
    PurchaseInvoice.find({ ...confirmed, outstandingPaise: { $gt: 0 } }).sort({ dueDate: 1 }).limit(6).lean(),
  ]);
  const byMonth = new Map(trend.map((t) => [t._id, t.total]));
  return {
    ...base,
    finance: {
      purchases: total[0]?.total ?? 0,
      invoices: total[0]?.count ?? 0,
      outstanding: [...owed.values()].reduce((s, v) => s + Math.max(0, v), 0),
      advances: [...owed.values()].reduce((s, v) => s + Math.max(0, -v), 0),
      overdueCount: overdue[0]?.count ?? 0,
      overdueTotal: overdue[0]?.total ?? 0,
      recentInvoices: recentInvoices.map((i) => plain(i)),
      recentPayments: recentPayments.map((p) => plain(p)),
      dueSoon: dueSoon.map((i) => plain(i)),
      trend: months.map((m) => ({ month: m, total: byMonth.get(m) ?? 0 })),
      top: top.map((t) => ({ id: String(t._id), name: t.name, total: t.total })),
      today,
    },
  };
}

/** The purchase figures shown on the main dashboard: only what the role may see. */
export async function purchaseHeadline(ctx: WorkspaceContext) {
  if (!can(ctx, "purchases.view")) return null;
  const scope = inBranches(ctx);
  const open = await PurchaseOrder.countDocuments({ ...scope, status: { $in: ["ordered", "partial"] } });
  if (!canFinance(ctx)) return { open, outstanding: null, overdueCount: null, overdueTotal: null };
  const today = await shopToday(ctx);
  const [owed, overdue] = await Promise.all([
    balances(ctx.shop.id),
    PurchaseInvoice.aggregate<{ total: number; count: number }>([
      { $match: { shopId: ctx.shop.id, status: "confirmed", outstandingPaise: { $gt: 0 }, dueDate: { $lt: today } } },
      { $group: { _id: null, total: { $sum: "$outstandingPaise" }, count: { $sum: 1 } } },
    ]),
  ]);
  return { open, outstanding: [...owed.values()].reduce((s, v) => s + Math.max(0, v), 0), overdueCount: overdue[0]?.count ?? 0, overdueTotal: overdue[0]?.total ?? 0 };
}
