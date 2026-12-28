import "server-only";
import { Types } from "mongoose";
import { audit } from "@/lib/rbac/audit";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import type { Outcome } from "@/lib/rbac/team";
import { nextNumbers } from "@/models/Counter";
import { availableTo, Inventory } from "@/models/Inventory";
import { Product } from "@/models/Product";
import { ProductVariant } from "@/models/ProductVariant";
import { Category } from "@/models/Category";
import { StockMovement, type StockMovementDoc } from "@/models/StockMovement";
import { StockOperation } from "@/models/StockOperation";
import { StockTransfer } from "@/models/StockTransfer";
import { User } from "@/models/User";
import { ACTIVE_MOVEMENT_TYPES, MOVEMENT_TYPES, countFormat, type MovementType } from "./constants";
import { applyStock, resumePendingOperations, setLowStockThreshold, type StockLineInput } from "./engine";
import { adjustableBranch, canSeeCosts, stockScope } from "./scope";
import type { AdjustmentInput, ScanAdjustmentInput, TransferInput } from "./validation";

/**
 * Stock changes made by people (adjustments, transfers, alert levels) and
 * the history and overview built from them. Each change goes through the
 * stock engine with the caller's idempotency key.
 */

const oid = (id: string) => new Types.ObjectId(id);

// ---------------------------------------------------------------------------
// Adjustments
// ---------------------------------------------------------------------------

export async function adjustStock(ctx: WorkspaceContext, input: AdjustmentInput, actorName: string): Promise<Outcome> {
  const branch = adjustableBranch(ctx, input.branchId);
  if (!branch) return { ok: false, message: "You cannot change stock at that branch." };
  const product = await Product.findOne({ _id: oid(input.productId), shopId: ctx.shop.id }).select("name articleNumber lowStockThreshold status").lean();
  if (!product) return { ok: false, message: "This product was not found." };
  if (product.status === "archived" && MOVEMENT_TYPES[input.type].direction !== "out") {
    return { ok: false, message: "This product is archived. Restore it before adding stock." };
  }
  const variants = await ProductVariant.find({ shopId: ctx.shop.id, productId: product._id, _id: { $in: input.cells.map((c) => oid(c.variantId)) } }).lean();
  const byId = new Map(variants.map((v) => [String(v._id), v]));
  if (byId.size !== new Set(input.cells.map((c) => c.variantId)).size) return { ok: false, message: "Some sizes are no longer part of this product. Refresh and try again." };

  const direction = MOVEMENT_TYPES[input.type].direction;
  const lines: StockLineInput[] = [];
  for (const cell of input.cells) {
    const v = byId.get(cell.variantId)!;
    let delta: number;
    let expect: number | null = null;
    if (direction === "set") {
      if (cell.expected === null) return { ok: false, message: "Refresh the page and count again." };
      expect = cell.expected;
      delta = cell.quantity - cell.expected;
      if (delta === 0) continue;
    } else {
      if (cell.quantity === 0) continue;
      delta = direction === "in" ? cell.quantity : -cell.quantity;
    }
    if (v.status === "inactive" && delta > 0) return { ok: false, message: `${v.colour} size ${v.size} is inactive. Make it active before adding stock.` };
    lines.push({
      branchId: oid(branch.id),
      variantId: v._id,
      productId: product._id,
      type: input.type as MovementType,
      delta,
      expect,
      lowStockThreshold: product.lowStockThreshold ?? 2,
      snapshot: { productName: product.name, articleNumber: product.articleNumber, sku: v.sku, size: v.size, colour: v.colour, branchName: branch.name },
    });
  }
  if (lines.length === 0) {
    return { ok: false, message: direction === "set" ? "Every count matches the current stock; nothing to correct." : "Enter a quantity for at least one size." };
  }

  const result = await applyStock({
    shopId: ctx.shop.id,
    key: `adjust:${input.requestKey}`,
    kind: input.type === "opening" ? "opening" : "adjustment",
    lines,
    reason: input.reason,
    reference: input.reference,
    actor: { id: ctx.userId, name: actorName },
  });
  if (!result.ok) return { ok: false, message: result.message };
  const net = result.lines.reduce((s, l) => s + l.change, 0);
  const sizes = result.lines.length;
  const what = `${MOVEMENT_TYPES[input.type].label}: ${net > 0 ? "+" : ""}${countFormat.format(net)} ${Math.abs(net) === 1 ? "pair" : "pairs"} across ${sizes} ${sizes === 1 ? "size" : "sizes"} at ${branch.name}.`;
  return { ok: true, message: result.replayed ? `Already saved. ${what}` : what };
}

/**
 * One kind of change to sizes of several products at once: what the scan
 * page records. Same rules and same engine as adjustStock.
 */
export async function adjustScanned(ctx: WorkspaceContext, input: ScanAdjustmentInput, actorName: string): Promise<Outcome> {
  const branch = adjustableBranch(ctx, input.branchId);
  if (!branch) return { ok: false, message: "You cannot change stock at that branch." };
  const variants = await ProductVariant.find({ shopId: ctx.shop.id, _id: { $in: input.lines.map((l) => oid(l.variantId)) } }).lean();
  if (variants.length !== new Set(input.lines.map((l) => l.variantId)).size || variants.length !== input.lines.length) return { ok: false, message: "Some items are no longer available. Refresh and scan them again." };
  const products = await Product.find({ shopId: ctx.shop.id, _id: { $in: variants.map((v) => v.productId) } }).select("name articleNumber lowStockThreshold status").lean();
  const productOf = new Map(products.map((p) => [String(p._id), p]));
  const variantOf = new Map(variants.map((v) => [String(v._id), v]));
  const sign = MOVEMENT_TYPES[input.type].direction === "in" ? 1 : -1;
  const lines: StockLineInput[] = [];
  for (const l of input.lines) {
    const v = variantOf.get(l.variantId)!;
    const p = productOf.get(String(v.productId));
    if (!p) return { ok: false, message: "Some items are no longer available. Refresh and scan them again." };
    if (sign > 0 && p.status === "archived") return { ok: false, message: `${p.name} is archived. Restore it before adding stock.` };
    if (sign > 0 && v.status === "inactive") return { ok: false, message: `${p.name}, ${v.colour} size ${v.size} is inactive. Make it active before adding stock.` };
    lines.push({
      branchId: oid(branch.id),
      variantId: v._id,
      productId: v.productId,
      type: input.type,
      delta: sign * l.quantity,
      lowStockThreshold: p.lowStockThreshold ?? 2,
      snapshot: { productName: p.name, articleNumber: p.articleNumber, sku: v.sku, size: v.size, colour: v.colour, branchName: branch.name },
    });
  }
  const result = await applyStock({ shopId: ctx.shop.id, key: `adjust:${input.requestKey}`, kind: "adjustment", lines, reason: input.reason, reference: input.reference, actor: { id: ctx.userId, name: actorName } });
  if (!result.ok) return { ok: false, message: `${result.message} Nothing was changed.` };
  const pairs = input.lines.reduce((s, l) => s + l.quantity, 0);
  const what = `${MOVEMENT_TYPES[input.type].label}: ${countFormat.format(pairs)} ${pairs === 1 ? "pair" : "pairs"} at ${branch.name}.`;
  return { ok: true, message: result.replayed ? `Already saved. ${what}` : what };
}

export async function setThresholds(ctx: WorkspaceContext, input: { productId: string; branchId: string; cells: { variantId: string; threshold: number }[] }): Promise<Outcome> {
  const branch = adjustableBranch(ctx, input.branchId);
  if (!branch) return { ok: false, message: "You cannot change stock settings at that branch." };
  const product = await Product.findOne({ _id: oid(input.productId), shopId: ctx.shop.id }).select("_id").lean();
  if (!product) return { ok: false, message: "This product was not found." };
  const variants = await ProductVariant.find({ shopId: ctx.shop.id, productId: product._id, _id: { $in: input.cells.map((c) => oid(c.variantId)) } }).select("_id").lean();
  const valid = new Set(variants.map((v) => String(v._id)));
  for (const cell of input.cells) {
    if (!valid.has(cell.variantId)) continue;
    await setLowStockThreshold({ shopId: ctx.shop.id, branchId: oid(branch.id), variantId: oid(cell.variantId), productId: product._id, threshold: cell.threshold });
  }
  return { ok: true, message: `Low-stock alert levels saved for ${branch.name}.` };
}

// ---------------------------------------------------------------------------
// Transfers
// ---------------------------------------------------------------------------

export async function transferStock(ctx: WorkspaceContext, input: TransferInput, actorName: string): Promise<Outcome & { transferId?: string }> {
  if (!can(ctx, "inventory.transfer")) return { ok: false, message: "You do not have permission to transfer stock." };
  const from = ctx.branches.find((b) => b.id === input.fromBranchId && b.status === "active");
  const to = ctx.branches.find((b) => b.id === input.toBranchId && b.status === "active");
  if (!from || !to) return { ok: false, message: "Both branches must be active branches of this shop." };

  const existing = await StockTransfer.findOne({ shopId: ctx.shop.id, requestKey: input.requestKey }).lean();
  if (existing) return settleTransfer(ctx, existing._id);

  const variants = await ProductVariant.find({ shopId: ctx.shop.id, _id: { $in: input.lines.map((l) => oid(l.variantId)) } }).lean();
  if (variants.length !== input.lines.length) return { ok: false, message: "Some items are no longer available. Refresh and try again." };
  const products = await Product.find({ shopId: ctx.shop.id, _id: { $in: [...new Set(variants.map((v) => String(v.productId)))].map(oid) } }).select("name articleNumber").lean();
  const productOf = new Map(products.map((p) => [String(p._id), p]));
  const variantOf = new Map(variants.map((v) => [String(v._id), v]));

  // Refuse a transfer that is clearly short before it takes a number. The
  // stock engine still guards against a race between this check and the move.
  const onHand = await Inventory.find({ shopId: ctx.shop.id, branchId: oid(from.id), variantId: { $in: variants.map((v) => v._id) } }).select("variantId quantity").lean();
  const have = new Map(onHand.map((s) => [String(s.variantId), s.quantity]));
  const short = input.lines.find((l) => (have.get(l.variantId) ?? 0) < l.quantity);
  if (short) {
    const v = variantOf.get(short.variantId)!;
    const n = have.get(short.variantId) ?? 0;
    return { ok: false, message: `Only ${n} ${n === 1 ? "pair" : "pairs"} of ${v.colour} size ${v.size} at ${from.name}. Nothing was transferred.` };
  }

  const number = `TR-${String(await nextNumbers(`transfer:${ctx.shop.id}`)).padStart(4, "0")}`;
  const lines = input.lines.map((l) => {
    const v = variantOf.get(l.variantId)!;
    const p = productOf.get(String(v.productId));
    return { variantId: v._id, productId: v.productId, quantity: l.quantity, productName: p?.name ?? "", articleNumber: p?.articleNumber ?? "", sku: v.sku, size: v.size, colour: v.colour };
  });
  const operationKey = `transfer:${input.requestKey}`;
  let transferId: Types.ObjectId;
  try {
    const t = await StockTransfer.create({
      shopId: ctx.shop.id,
      number,
      requestKey: input.requestKey,
      fromBranchId: oid(from.id),
      toBranchId: oid(to.id),
      lines,
      totalQuantity: lines.reduce((s, l) => s + l.quantity, 0),
      note: input.note,
      status: "pending",
      operationKey,
      createdBy: oid(ctx.userId),
      createdByName: actorName,
      snapshot: { fromBranchName: from.name, toBranchName: to.name },
    });
    transferId = t._id;
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      const again = await StockTransfer.findOne({ shopId: ctx.shop.id, requestKey: input.requestKey }).lean();
      if (again) return settleTransfer(ctx, again._id);
    }
    throw error;
  }

  const stockLines: StockLineInput[] = lines.flatMap((l) => {
    const snapshot = { productName: l.productName, articleNumber: l.articleNumber, sku: l.sku, size: l.size, colour: l.colour };
    return [
      { branchId: oid(from.id), variantId: l.variantId, productId: l.productId, type: "transfer_out" as const, delta: -l.quantity, snapshot: { ...snapshot, branchName: from.name } },
      { branchId: oid(to.id), variantId: l.variantId, productId: l.productId, type: "transfer_in" as const, delta: l.quantity, snapshot: { ...snapshot, branchName: to.name } },
    ];
  });
  const result = await applyStock({
    shopId: ctx.shop.id,
    key: operationKey,
    kind: "transfer",
    lines: stockLines,
    reason: input.note || `Transfer ${number} from ${from.name} to ${to.name}`,
    reference: number,
    actor: { id: ctx.userId, name: actorName },
  });
  await StockTransfer.updateOne({ _id: transferId, shopId: ctx.shop.id }, result.ok ? { status: "completed" } : { status: "failed", failure: result.message });
  if (!result.ok) return { ok: false, message: `${number} was not made: ${result.message}`, transferId: String(transferId) };
  const pairs = lines.reduce((s, l) => s + l.quantity, 0);
  await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "stock.transferred", targetType: "stock", targetId: String(transferId), targetLabel: `${number}, ${from.name} to ${to.name}`, details: { pairs } });
  return { ok: true, message: `${number}: ${pairs} ${pairs === 1 ? "pair" : "pairs"} moved from ${from.name} to ${to.name}.`, transferId: String(transferId) };
}

/** Reports a transfer that was already requested, and finishes recording an interrupted one. */
async function settleTransfer(ctx: WorkspaceContext, id: Types.ObjectId): Promise<Outcome & { transferId?: string }> {
  await reconcileTransfers(ctx.shop.id, 0, id);
  const t = await StockTransfer.findOne({ _id: id, shopId: ctx.shop.id }).lean();
  if (!t) return { ok: false, message: "This transfer was not found." };
  if (t.status === "completed") return { ok: true, message: `Already done: ${t.number} moved ${t.totalQuantity} pairs.`, transferId: String(t._id) };
  if (t.status === "failed") return { ok: false, message: `${t.number} was not made: ${t.failure}`, transferId: String(t._id) };
  return { ok: false, message: `${t.number} is still being saved. Refresh in a moment.`, transferId: String(t._id) };
}

/** Sets the status of transfers whose stock operation finished but whose record was not updated (an interrupted request). */
export async function reconcileTransfers(shopId: Types.ObjectId, olderThanMs = 60_000, only?: Types.ObjectId) {
  const pending = await StockTransfer.find({ shopId, status: "pending", ...(only ? { _id: only } : { updatedAt: { $lt: new Date(Date.now() - olderThanMs) } }) })
    .limit(20)
    .lean();
  for (const t of pending) {
    const op = await StockOperation.findOne({ shopId, key: t.operationKey }).select("status failure updatedAt").lean();
    if (op?.status === "applied") await StockTransfer.updateOne({ _id: t._id }, { status: "completed" });
    else if (op?.status === "failed") await StockTransfer.updateOne({ _id: t._id }, { status: "failed", failure: op.failure });
    else if (!op && Date.now() - t.updatedAt.getTime() > 60_000) await StockTransfer.updateOne({ _id: t._id, status: "pending" }, { status: "failed", failure: "The request was interrupted before any stock moved." });
  }
}

export type TransferRow = {
  id: string;
  number: string;
  from: string;
  to: string;
  pairs: number;
  items: number;
  status: "pending" | "completed" | "failed";
  failure: string;
  by: string;
  note: string;
  at: string;
  lines: { productName: string; articleNumber: string; size: string; colour: string; quantity: number }[];
};

/** Lines for a new transfer form from a list of sizes, never more than is free to leave the branch now. */
export async function suggestedLines(ctx: WorkspaceContext, fromBranchId: string, wanted: { variantId: string; quantity: number }[]) {
  if (!ctx.branches.some((b) => b.id === fromBranchId)) return [];
  const ids = wanted.map((w) => oid(w.variantId));
  const [variants, stock] = await Promise.all([
    ProductVariant.find({ shopId: ctx.shop.id, status: "active", _id: { $in: ids } }).select("productId size colour colourHex sku").lean(),
    Inventory.find({ shopId: ctx.shop.id, branchId: oid(fromBranchId), variantId: { $in: ids } }).select("variantId quantity offlineHolds").lean(),
  ]);
  const products = new Map((await Product.find({ shopId: ctx.shop.id, _id: { $in: variants.map((v) => v.productId) } }).select("name articleNumber").lean()).map((p) => [String(p._id), p]));
  return wanted.flatMap((w) => {
    const v = variants.find((x) => String(x._id) === w.variantId);
    const p = v && products.get(String(v.productId));
    const row = stock.find((x) => String(x.variantId) === w.variantId);
    const available = row ? availableTo(row) : 0;
    return v && p && available > 0 ? [{ variantId: w.variantId, quantity: Math.min(w.quantity, available), label: `${p.articleNumber} ${p.name}: ${v.colour}, ${v.size}`, sku: v.sku, available, hex: v.colourHex ?? "" }] : [];
  });
}

export async function listTransfers(ctx: WorkspaceContext, limit = 50): Promise<TransferRow[]> {
  await reconcileTransfers(ctx.shop.id);
  const scope = stockScope(ctx);
  const visible = scope.branchIds;
  const filter = can(ctx, "inventory.transfer") ? { shopId: ctx.shop.id } : { shopId: ctx.shop.id, $or: [{ fromBranchId: { $in: visible } }, { toBranchId: { $in: visible } }] };
  const rows = await StockTransfer.find(filter).sort({ createdAt: -1 }).limit(limit).lean();
  return rows.map((t) => ({
    id: String(t._id),
    number: t.number,
    from: t.snapshot?.fromBranchName ?? "",
    to: t.snapshot?.toBranchName ?? "",
    pairs: t.totalQuantity,
    items: t.lines.length,
    status: t.status,
    failure: t.failure ?? "",
    by: t.createdByName ?? "",
    note: t.note ?? "",
    at: t.createdAt.toISOString(),
    lines: t.lines.map((l) => ({ productName: l.productName, articleNumber: l.articleNumber, size: l.size, colour: l.colour, quantity: l.quantity })),
  }));
}

// ---------------------------------------------------------------------------
// Movement history
// ---------------------------------------------------------------------------

export type MovementFilters = { branch?: string; product?: string; type?: string; user?: string; from?: string; to?: string; page?: number };

export type MovementRow = {
  id: string;
  at: string;
  type: MovementType;
  productId: string;
  productName: string;
  articleNumber: string;
  sku: string;
  size: string;
  colour: string;
  branch: string;
  before: number;
  change: number;
  after: number;
  reason: string;
  reference: string;
  by: string;
};

/** Midnight of a YYYY-MM-DD date in the shop's time zone, as a UTC instant. */
export function zonedDayStart(date: string, timeZone: string) {
  const [y, m, d] = date.split("-").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d));
  const offset = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" }).formatToParts(guess).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  const match = offset.match(/GMT([+-])(\d{2}):(\d{2})/);
  const minutes = match ? (match[1] === "-" ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) : 0;
  return new Date(guess.getTime() - minutes * 60_000);
}

const isDate = (s?: string) => Boolean(s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)));

export function movementFilter(ctx: WorkspaceContext, f: MovementFilters, timeZone: string) {
  const scope = stockScope(ctx, f.branch);
  const filter: Record<string, unknown> = { shopId: ctx.shop.id, branchId: { $in: scope.branchIds } };
  if (f.product && Types.ObjectId.isValid(f.product)) filter.productId = oid(f.product);
  if (f.type && (ACTIVE_MOVEMENT_TYPES as readonly string[]).includes(f.type)) filter.type = f.type;
  if (f.user && Types.ObjectId.isValid(f.user)) filter.performedBy = oid(f.user);
  const range: Record<string, Date> = {};
  if (isDate(f.from)) range.$gte = zonedDayStart(f.from!, timeZone);
  if (isDate(f.to)) range.$lt = new Date(zonedDayStart(f.to!, timeZone).getTime() + 864e5);
  if (Object.keys(range).length) filter.createdAt = range;
  return { filter, scope };
}

export const toMovementRow = (r: StockMovementDoc): MovementRow => ({
  id: String(r._id),
  at: r.createdAt.toISOString(),
  type: r.type,
  productId: String(r.productId),
  productName: r.snapshot?.productName ?? "",
  articleNumber: r.snapshot?.articleNumber ?? "",
  sku: r.snapshot?.sku ?? "",
  size: r.snapshot?.size ?? "",
  colour: r.snapshot?.colour ?? "",
  branch: r.snapshot?.branchName ?? "",
  before: r.quantityBefore,
  change: r.quantityChange,
  after: r.quantityAfter,
  reason: r.reason ?? "",
  reference: r.reference ?? "",
  by: r.snapshot?.performedByName ?? "",
});

export const MOVEMENT_PAGE = 50;

export async function listMovements(ctx: WorkspaceContext, f: MovementFilters, timeZone: string) {
  const { filter, scope } = movementFilter(ctx, f, timeZone);
  const page = Math.max(1, Math.min(10_000, Math.floor(f.page ?? 1)));
  const [total, rows, people] = await Promise.all([
    StockMovement.countDocuments(filter),
    StockMovement.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * MOVEMENT_PAGE)
      .limit(MOVEMENT_PAGE)
      .lean(),
    StockMovement.distinct("performedBy", { shopId: ctx.shop.id, branchId: { $in: scope.branchIds } }),
  ]);
  const users = await User.find({ _id: { $in: people } }).select("name").sort({ name: 1 }).lean();
  return {
    rows: rows.map((r) => toMovementRow(r as StockMovementDoc)),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / MOVEMENT_PAGE)),
    scope,
    users: users.map((u) => ({ id: String(u._id), name: u.name })),
  };
}

export async function recentMovements(ctx: WorkspaceContext, branchIds: Types.ObjectId[], limit = 8, productId?: Types.ObjectId) {
  const rows = await StockMovement.find({ shopId: ctx.shop.id, branchId: { $in: branchIds }, ...(productId ? { productId } : {}) })
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit)
    .lean();
  return rows.map((r) => toMovementRow(r as StockMovementDoc));
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

export type InventoryOverview = Awaited<ReturnType<typeof inventoryOverview>>;

/**
 * Inventory figures from the database, for the branches in scope. Values
 * (cost and retail) are computed only for members who may see them.
 */
export async function inventoryOverview(ctx: WorkspaceContext, branch?: string | null) {
  await resumePendingOperations(ctx.shop.id).catch((e) => console.error("[stock] resume", e));
  const scope = stockScope(ctx, branch);
  const shopId = ctx.shop.id;
  const variantCol = ProductVariant.collection.name;
  const productCol = Product.collection.name;
  const liveProducts = await Product.find({ shopId, status: { $ne: "archived" } }).select("_id").lean();
  const liveIds = liveProducts.map((p) => p._id);
  const costs = canSeeCosts(ctx);

  const [activeVariants, perVariant, lowRows, byBranch, byCategory, values] = await Promise.all([
    ProductVariant.countDocuments({ shopId, status: "active", productId: { $in: liveIds } }),
    Inventory.aggregate<{ _id: Types.ObjectId; total: number }>([
      { $match: { shopId, branchId: { $in: scope.branchIds } } },
      { $group: { _id: "$variantId", total: { $sum: "$quantity" } } },
    ]),
    Inventory.aggregate<{ _id: Types.ObjectId; branchId: Types.ObjectId; productId: Types.ObjectId; variantId: Types.ObjectId; quantity: number; lowStockThreshold: number; v: { size: string; colour: string; status: string }[]; p: { name: string; articleNumber: string; status: string }[] }>([
      { $match: { shopId, branchId: { $in: scope.branchIds }, productId: { $in: liveIds }, $expr: { $lte: ["$quantity", "$lowStockThreshold"] }, movementCount: { $gt: 0 } } },
      { $lookup: { from: variantCol, localField: "variantId", foreignField: "_id", as: "v", pipeline: [{ $project: { size: 1, colour: 1, status: 1 } }] } },
      { $match: { "v.status": "active" } },
      { $lookup: { from: productCol, localField: "productId", foreignField: "_id", as: "p", pipeline: [{ $project: { name: 1, articleNumber: 1, status: 1 } }] } },
      { $sort: { quantity: 1, updatedAt: -1 } },
    ]),
    Inventory.aggregate<{ _id: Types.ObjectId; pairs: number }>([{ $match: { shopId, branchId: { $in: scope.branchIds } } }, { $group: { _id: "$branchId", pairs: { $sum: "$quantity" } } }]),
    Inventory.aggregate<{ _id: Types.ObjectId | null; pairs: number }>([
      { $match: { shopId, branchId: { $in: scope.branchIds }, quantity: { $gt: 0 } } },
      { $lookup: { from: productCol, localField: "productId", foreignField: "_id", as: "p", pipeline: [{ $project: { categoryId: 1 } }] } },
      { $group: { _id: { $first: "$p.categoryId" }, pairs: { $sum: "$quantity" } } },
      { $sort: { pairs: -1 } },
    ]),
    costs
      ? Inventory.aggregate<{ cost: number; retail: number }>([
          { $match: { shopId, branchId: { $in: scope.branchIds }, quantity: { $gt: 0 } } },
          { $lookup: { from: variantCol, localField: "variantId", foreignField: "_id", as: "v", pipeline: [{ $project: { purchasePrice: 1, sellingPrice: 1 } }] } },
          { $lookup: { from: productCol, localField: "productId", foreignField: "_id", as: "p", pipeline: [{ $project: { purchasePrice: 1, sellingPrice: 1 } }] } },
          {
            $project: {
              cost: { $multiply: ["$quantity", { $ifNull: [{ $first: "$v.purchasePrice" }, { $first: "$p.purchasePrice" }, 0] }] },
              retail: { $multiply: ["$quantity", { $ifNull: [{ $first: "$v.sellingPrice" }, { $first: "$p.sellingPrice" }, 0] }] },
            },
          },
          { $group: { _id: null, cost: { $sum: "$cost" }, retail: { $sum: "$retail" } } },
        ])
      : Promise.resolve(null),
  ]);

  const totalOf = new Map(perVariant.map((v) => [String(v._id), v.total]));
  const activeVariantIds = await ProductVariant.find({ shopId, status: "active", productId: { $in: liveIds } }).select("_id").lean();
  const outVariants = activeVariantIds.filter((v) => (totalOf.get(String(v._id)) ?? 0) <= 0).length;
  const pairs = perVariant.reduce((s, v) => s + v.total, 0);

  const catIds = byCategory.map((c) => c._id).filter(Boolean) as Types.ObjectId[];
  const cats = await Category.find({ shopId, _id: { $in: catIds } }).select("name").lean();
  const catName = new Map(cats.map((c) => [String(c._id), c.name]));
  const branchName = new Map(scope.branches.map((b) => [b.id, b.name]));
  const branchPairs = new Map(byBranch.map((b) => [String(b._id), b.pairs]));

  const low = lowRows.filter((r) => r.quantity > 0);
  const out = lowRows.filter((r) => r.quantity <= 0);
  const alert = (r: (typeof lowRows)[number]) => ({
    productId: String(r.productId),
    productName: r.p[0]?.name ?? "",
    articleNumber: r.p[0]?.articleNumber ?? "",
    size: r.v[0]?.size ?? "",
    colour: r.v[0]?.colour ?? "",
    branch: branchName.get(String(r.branchId)) ?? "",
    quantity: r.quantity,
    threshold: r.lowStockThreshold,
  });

  return {
    scope,
    products: liveIds.length,
    activeVariants,
    pairs,
    lowCount: low.length,
    outVariants,
    /** Branch rows at zero after having stock: "sold out here". */
    outRows: out.length,
    alerts: [...out, ...low].slice(0, 12).map(alert),
    value: values ? { cost: values[0]?.cost ?? 0, retail: values[0]?.retail ?? 0 } : null,
    byBranch: scope.branchIds.map((id) => ({ id: String(id), name: branchName.get(String(id)) ?? "", pairs: branchPairs.get(String(id)) ?? 0 })).sort((a, b) => b.pairs - a.pairs),
    byCategory: byCategory.map((c) => ({ name: c._id ? (catName.get(String(c._id)) ?? "Archived category") : "No category", pairs: c.pairs })),
  };
}

/** Headline figures for the main dashboard; the same rules as the inventory overview. */
export async function inventoryHeadline(ctx: WorkspaceContext, branchIds: Types.ObjectId[]) {
  const shopId = ctx.shop.id;
  const live = await Product.find({ shopId, status: { $ne: "archived" } }).select("_id").lean();
  const ids = live.map((p) => p._id);
  const [pairs, low] = await Promise.all([
    Inventory.aggregate<{ n: number }>([{ $match: { shopId, branchId: { $in: branchIds } } }, { $group: { _id: null, n: { $sum: "$quantity" } } }]),
    lowStockRows(shopId, branchIds, ids, 6),
  ]);
  return { products: ids.length, pairs: pairs[0]?.n ?? 0, low: low.count, alerts: low.rows };
}

/** Sizes at or below their alert level (but not empty), active items only. */
export async function lowStockRows(shopId: Types.ObjectId, branchIds: Types.ObjectId[], productIds: Types.ObjectId[], limit: number) {
  const [result] = await Inventory.aggregate<{ count: { n: number }[]; rows: { productId: Types.ObjectId; branchId: Types.ObjectId; quantity: number; lowStockThreshold: number; v: { size: string; colour: string }[]; p: { name: string; articleNumber: string }[] }[] }>([
    { $match: { shopId, branchId: { $in: branchIds }, productId: { $in: productIds }, quantity: { $gt: 0 }, $expr: { $lte: ["$quantity", "$lowStockThreshold"] } } },
    { $lookup: { from: ProductVariant.collection.name, localField: "variantId", foreignField: "_id", as: "v", pipeline: [{ $project: { size: 1, colour: 1, status: 1 } }] } },
    { $match: { "v.status": "active" } },
    { $sort: { quantity: 1, updatedAt: -1 } },
    {
      $facet: {
        count: [{ $count: "n" }],
        rows: [
          { $limit: limit },
          { $lookup: { from: Product.collection.name, localField: "productId", foreignField: "_id", as: "p", pipeline: [{ $project: { name: 1, articleNumber: 1 } }] } },
        ],
      },
    },
  ]);
  return {
    count: result?.count[0]?.n ?? 0,
    rows: (result?.rows ?? []).map((r) => ({
      productId: String(r.productId),
      branchId: String(r.branchId),
      productName: r.p[0]?.name ?? "",
      articleNumber: r.p[0]?.articleNumber ?? "",
      size: r.v[0]?.size ?? "",
      colour: r.v[0]?.colour ?? "",
      quantity: r.quantity,
      threshold: r.lowStockThreshold,
    })),
  };
}
