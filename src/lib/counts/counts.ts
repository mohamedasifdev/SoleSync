import "server-only";
import { randomUUID } from "node:crypto";
import { Types } from "mongoose";
import { compareSizes, countFormat } from "@/lib/inventory/constants";
import { applyStock, type StockLineInput } from "@/lib/inventory/engine";
import { audit } from "@/lib/rbac/audit";
import { branchScope, can, type WorkspaceContext } from "@/lib/rbac/context";
import type { Outcome } from "@/lib/rbac/team";
import { Brand } from "@/models/Brand";
import { Category } from "@/models/Category";
import { nextNumbers } from "@/models/Counter";
import { Inventory } from "@/models/Inventory";
import { Product } from "@/models/Product";
import { ProductVariant } from "@/models/ProductVariant";
import { StockCount, StockCountItem, type StockCountDoc, type StockCountItemDoc } from "@/models/StockCount";
import { StockOperation } from "@/models/StockOperation";
import type { CountEntry, NewCountInput } from "./validation";

/**
 * Stock counts: draft → in progress → submitted → approved, or cancelled.
 *
 * What the system held is noted the first time a size is counted, together
 * with how often that stock had changed. If it changes again (a sale while
 * counting), the comparison is no longer true and the size must be checked
 * once more. Only approval touches stock, as count corrections through the
 * stock engine, each refused if the stock is not what the count saw.
 */

const oid = (id: string) => new Types.ObjectId(id);
const isDuplicate = (e: unknown) => (e as { code?: number })?.code === 11000;
/** Differences one approval can correct: the stock engine's limit for one operation. */
const MAX_DIFFERENCES = 2000;
const LOCK_MS = 60_000;
const EVENTS_KEPT = 200;

const OPEN = ["draft", "in_progress"] as const;
const isOpen = (s: string) => (OPEN as readonly string[]).includes(s);

/** This member's count, at one of their active branches when it is to be changed. */
async function find(ctx: WorkspaceContext, id: string, change = true): Promise<StockCountDoc | null> {
  if (!Types.ObjectId.isValid(id)) return null;
  const doc = (await StockCount.findOne({ _id: oid(id), ...branchScope(ctx) }).lean()) as StockCountDoc | null;
  if (doc && change && !ctx.branches.some((b) => b.id === String(doc.branchId) && b.status === "active")) return null;
  return doc;
}
const MISSING: Outcome = { ok: false, message: "This stock count was not found at your branches." };
const event = (byName: string, action: string, note = "") => ({ at: new Date(), byName, action, note });

export async function createCount(ctx: WorkspaceContext, input: NewCountInput, actorName: string): Promise<Outcome & { id?: string }> {
  const branch = ctx.branches.find((b) => b.id === input.branchId && b.status === "active");
  if (!branch) return { ok: false, field: "branchId", message: "Choose one of your active branches." };
  const existing = await StockCount.findOne({ shopId: ctx.shop.id, requestKey: input.requestKey }).select("_id").lean();
  if (existing) return { ok: true, id: String(existing._id) };
  let label = "All products";
  if (input.scope !== "all") {
    const where = { _id: oid(input.scopeId), shopId: ctx.shop.id };
    const found = input.scope === "brand" ? await Brand.findOne(where).select("name").lean() : await Category.findOne(where).select("name").lean();
    if (!found) return { ok: false, field: "scopeId", message: "Choose what to count." };
    label = found.name;
  }
  const number = `SC-${String(await nextNumbers(`count:${ctx.shop.id}`)).padStart(4, "0")}`;
  try {
    const c = await StockCount.create({ shopId: ctx.shop.id, number, requestKey: input.requestKey, branchId: oid(branch.id), branchName: branch.name, scope: { kind: input.scope, id: input.scope === "all" ? null : oid(input.scopeId), label }, note: input.note, createdBy: oid(ctx.userId), createdByName: actorName, history: [event(actorName, "Created")] });
    await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "count.changed", targetType: "stock", targetId: String(c._id), targetLabel: `${number} at ${branch.name}`, details: { change: "started stock count" } });
    return { ok: true, id: String(c._id), message: `${number} created.` };
  } catch (error) {
    if (!isDuplicate(error)) throw error;
    const again = await StockCount.findOne({ shopId: ctx.shop.id, requestKey: input.requestKey }).select("_id").lean();
    return again ? { ok: true, id: String(again._id) } : { ok: false, message: "Try again." };
  }
}

/** Products a count covers. */
async function scopeProducts(count: StockCountDoc) {
  const filter: Record<string, unknown> = { shopId: count.shopId };
  if (count.scope?.kind === "brand") filter.brandId = count.scope.id;
  if (count.scope?.kind === "category") filter.$or = [{ categoryId: count.scope.id }, { subcategoryId: count.scope.id }];
  return Product.find(filter).select("name articleNumber lowStockThreshold").lean();
}

// ---------------------------------------------------------------------------
// Counting
// ---------------------------------------------------------------------------

export type CountLine = {
  variantId: string;
  productId: string;
  productName: string;
  articleNumber: string;
  sku: string;
  size: string;
  colour: string;
  colourHex: string;
  counted: number;
  system: number;
  difference: number;
  /** Stock moved after this size was counted. */
  stale: boolean;
  /** What the system holds now. */
  now: number;
  by: string;
  at: string;
};
type EntryResult = Outcome & { lines?: CountLine[]; refused?: { variantId: string; message: string }[] };

/** Records scans and typed figures. Repeating a scan event changes nothing, so a retry is safe. */
export async function recordEntries(ctx: WorkspaceContext, id: string, entries: CountEntry[], actorName: string): Promise<EntryResult> {
  const count = await find(ctx, id);
  if (!count) return MISSING as EntryResult;
  if (!isOpen(count.status)) return { ok: false, message: `${count.number} is no longer being counted.`, changed: true };
  const shopId = ctx.shop.id;
  const ids = [...new Set(entries.map((e) => e.variantId))].map(oid);
  const variants = await ProductVariant.find({ shopId, _id: { $in: ids } }).lean();
  const [products, covered] = await Promise.all([
    Product.find({ shopId, _id: { $in: variants.map((v) => v.productId) } }).select("name articleNumber brandId categoryId subcategoryId").lean(),
    Promise.resolve((p: { brandId?: unknown; categoryId?: unknown; subcategoryId?: unknown }) => {
      const s = String(count.scope?.id ?? "");
      return count.scope?.kind === "brand" ? String(p.brandId) === s : count.scope?.kind === "category" ? String(p.categoryId) === s || String(p.subcategoryId) === s : true;
    }),
  ]);
  const refused: { variantId: string; message: string }[] = [];
  for (const e of entries) {
    const v = variants.find((x) => String(x._id) === e.variantId);
    const p = v && products.find((x) => String(x._id) === String(v.productId));
    if (!v || !p) {
      refused.push({ variantId: e.variantId, message: "This item was not found." });
      continue;
    }
    if (!covered(p)) {
      refused.push({ variantId: e.variantId, message: `${p.name} is not part of this count (${count.scope?.label}).` });
      continue;
    }
    const where = { countId: count._id, variantId: v._id };
    const existing = await StockCountItem.exists(where);
    if (!existing) {
      const stock = await Inventory.findOne({ shopId, branchId: count.branchId, variantId: v._id }).select("quantity movementCount").lean();
      try {
        await StockCountItem.create({
          shopId,
          ...where,
          productId: v.productId,
          snapshot: { productName: p.name, articleNumber: p.articleNumber, sku: v.sku, size: v.size, colour: v.colour, colourHex: v.colourHex ?? "" },
          counted: 0,
          systemQuantity: stock?.quantity ?? 0,
          movementCount: stock?.movementCount ?? 0,
          updatedByName: actorName,
        });
      } catch (error) {
        if (!isDuplicate(error)) throw error;
      }
    }
    if (e.how === "set") await StockCountItem.updateOne(where, { $set: { counted: e.quantity, updatedByName: actorName } });
    else await StockCountItem.updateOne({ ...where, events: { $ne: e.eventId } }, { $inc: { counted: 1 }, $push: { events: { $each: [e.eventId], $slice: -EVENTS_KEPT } }, $set: { updatedByName: actorName } });
  }
  // Submitted by someone else in the meantime: what was just added must not change a figure under review unnoticed.
  const after = await StockCount.findOneAndUpdate({ _id: count._id, status: { $in: [...OPEN] } }, { $set: { status: "in_progress" } }, { returnDocument: "after" }).select("status").lean();
  if (!after) return { ok: false, message: `${count.number} was submitted while you were counting. Refresh to see it.`, changed: true };
  const lines = await linesOf(count, { variantId: { $in: ids } });
  return refused.length === entries.length ? { ok: false, message: refused[0].message, refused, lines } : { ok: true, lines, refused };
}

export async function removeEntry(ctx: WorkspaceContext, id: string, variantId: string): Promise<Outcome> {
  const count = await find(ctx, id);
  if (!count) return MISSING;
  if (!isOpen(count.status)) return { ok: false, message: "This count is no longer being counted.", changed: true };
  await StockCountItem.deleteOne({ countId: count._id, variantId: oid(variantId) });
  return { ok: true, message: "Taken out of the count." };
}

/** After stock moved: the person counted this size again, and the comparison starts from the stock now. */
export async function recheckEntry(ctx: WorkspaceContext, id: string, variantId: string, quantity: number, actorName: string): Promise<EntryResult> {
  const count = await find(ctx, id);
  if (!count) return MISSING as EntryResult;
  if (!isOpen(count.status)) return { ok: false, message: "Send the count back for recounting first.", changed: true };
  const stock = await Inventory.findOne({ shopId: ctx.shop.id, branchId: count.branchId, variantId: oid(variantId) }).select("quantity movementCount").lean();
  const r = await StockCountItem.updateOne({ countId: count._id, variantId: oid(variantId) }, { $set: { counted: quantity, systemQuantity: stock?.quantity ?? 0, movementCount: stock?.movementCount ?? 0, events: [], updatedByName: actorName } });
  if (!r.matchedCount) return { ok: false, message: "This item is not in the count." };
  return { ok: true, message: "Recount saved.", lines: await linesOf(count, { variantId: oid(variantId) }) };
}

async function linesOf(count: StockCountDoc, match: Record<string, unknown> = {}): Promise<CountLine[]> {
  const items = (await StockCountItem.find({ countId: count._id, ...match }).lean()) as StockCountItemDoc[];
  const stock = await Inventory.find({ shopId: count.shopId, branchId: count.branchId, variantId: { $in: items.map((i) => i.variantId) } }).select("variantId quantity movementCount").lean();
  const now = new Map(stock.map((s) => [String(s.variantId), s]));
  // Once approved, the stock moved because of the count itself.
  const live = isOpen(count.status) || count.status === "submitted";
  return items.map((i) => {
    const s = now.get(String(i.variantId));
    return {
      variantId: String(i.variantId),
      productId: String(i.productId),
      productName: i.snapshot?.productName ?? "",
      articleNumber: i.snapshot?.articleNumber ?? "",
      sku: i.snapshot?.sku ?? "",
      size: i.snapshot?.size ?? "",
      colour: i.snapshot?.colour ?? "",
      colourHex: i.snapshot?.colourHex ?? "",
      counted: i.counted,
      system: i.systemQuantity,
      difference: i.counted - i.systemQuantity,
      stale: live && ((s?.movementCount ?? 0) !== i.movementCount || (s?.quantity ?? 0) !== i.systemQuantity),
      now: s?.quantity ?? 0,
      by: i.updatedByName ?? "",
      at: i.updatedAt.toISOString(),
    };
  });
}

/** Sizes in scope with stock at the branch that nobody counted. */
async function uncountedOf(count: StockCountDoc) {
  const [products, counted] = await Promise.all([scopeProducts(count), StockCountItem.distinct("variantId", { countId: count._id })]);
  const productOf = new Map(products.map((p) => [String(p._id), p]));
  const rows = await Inventory.find({ shopId: count.shopId, branchId: count.branchId, quantity: { $gt: 0 }, variantId: { $nin: counted }, ...(count.scope?.kind === "all" ? {} : { productId: { $in: products.map((p) => p._id) } }) })
    .select("variantId productId quantity movementCount")
    .lean();
  const variants = await ProductVariant.find({ shopId: count.shopId, _id: { $in: rows.map((r) => r.variantId) } }).select("sku size colour colourHex").lean();
  const variantOf = new Map(variants.map((v) => [String(v._id), v]));
  return rows.flatMap((r) => {
    const v = variantOf.get(String(r.variantId));
    const p = productOf.get(String(r.productId));
    return v && p ? [{ variantId: r.variantId, productId: r.productId, quantity: r.quantity, movementCount: r.movementCount ?? 0, snapshot: { productName: p.name, articleNumber: p.articleNumber, sku: v.sku, size: v.size, colour: v.colour, colourHex: v.colourHex ?? "" } }] : [];
  });
}

// ---------------------------------------------------------------------------
// Submitting, approving, sending back, cancelling
// ---------------------------------------------------------------------------

/** One person at a time decides about a count. The lock frees itself if a request dies. */
async function locked<T extends Outcome>(count: StockCountDoc, statuses: readonly string[], work: () => Promise<T>): Promise<T | Outcome> {
  const token = randomUUID();
  const got = await StockCount.findOneAndUpdate(
    { _id: count._id, status: { $in: statuses as never }, $or: [{ lockedUntil: null }, { lockedUntil: { $lt: new Date() } }] },
    { $set: { lockToken: token, lockedUntil: new Date(Date.now() + LOCK_MS) } },
  ).lean();
  if (!got) {
    const now = await StockCount.findById(count._id).select("status approvedByName").lean();
    if (now?.status === "approved") return { ok: false, message: `${count.number} was already approved by ${now.approvedByName || "someone"}.`, changed: true };
    return { ok: false, message: `${count.number} is being changed by someone else, or its status has changed. Refresh and try again.`, changed: true };
  }
  try {
    return await work();
  } finally {
    await StockCount.updateOne({ _id: count._id, lockToken: token }, { $set: { lockToken: "", lockedUntil: null } });
  }
}

const stalePhrase = (n: number) => `Stock of ${n} ${n === 1 ? "size" : "sizes"} changed after counting. Check ${n === 1 ? "it" : "them"} again.`;

export async function submitCount(ctx: WorkspaceContext, input: { id: string; uncounted: "skip" | "zero"; note: string }, actorName: string): Promise<Outcome> {
  const count = await find(ctx, input.id);
  if (!count) return MISSING;
  if (count.status === "submitted") return { ok: true, message: `${count.number} was already submitted.` };
  return locked(count, OPEN, async () => {
    if (input.uncounted === "zero") {
      const rest = await uncountedOf(count);
      const now = new Date();
      for (let i = 0; i < rest.length; i += 500) {
        await StockCountItem.bulkWrite(
          rest.slice(i, i + 500).map((r) => ({
            updateOne: { filter: { countId: count._id, variantId: r.variantId }, update: { $setOnInsert: { shopId: count.shopId, productId: r.productId, snapshot: r.snapshot, counted: 0, systemQuantity: r.quantity, movementCount: r.movementCount, events: [], updatedByName: actorName, createdAt: now } }, upsert: true },
          })) as never,
        );
      }
    }
    const lines = await linesOf(count);
    if (!lines.length) return { ok: false, message: "Nothing has been counted yet." };
    const stale = lines.filter((l) => l.stale).length;
    if (stale) return { ok: false, message: stalePhrase(stale), changed: true };
    const totals = totalsOf(lines);
    if (totals.differences > MAX_DIFFERENCES) return { ok: false, message: `This count has ${countFormat.format(totals.differences)} differences; one count can correct up to ${countFormat.format(MAX_DIFFERENCES)}. Count by category or brand instead.` };
    await StockCount.updateOne(
      { _id: count._id, status: { $in: [...OPEN] } },
      { $set: { status: "submitted", uncounted: input.uncounted, totals, submittedAt: new Date(), submittedByName: actorName }, $inc: { submission: 1 }, $push: { history: event(actorName, "Submitted for approval", input.note) } },
    );
    await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "count.changed", targetType: "stock", targetId: input.id, targetLabel: `${count.number} at ${count.branchName}`, details: { change: "submitted stock count", ...totals } });
    return { ok: true, message: `${count.number} submitted. Stock changes only when it is approved.` };
  });
}

export function totalsOf(lines: Pick<CountLine, "counted" | "system" | "difference">[]) {
  return {
    sizes: lines.length,
    counted: lines.reduce((s, l) => s + l.counted, 0),
    system: lines.reduce((s, l) => s + l.system, 0),
    missing: lines.reduce((s, l) => s + Math.max(0, -l.difference), 0),
    excess: lines.reduce((s, l) => s + Math.max(0, l.difference), 0),
    differences: lines.filter((l) => l.difference !== 0).length,
  };
}

export async function approveCount(ctx: WorkspaceContext, id: string, reason: string, actorName: string): Promise<Outcome> {
  if (!can(ctx, "counts.approve")) return { ok: false, message: "You do not have permission to approve stock counts." };
  const count = await find(ctx, id);
  if (!count) return MISSING;
  return locked(count, ["submitted"], async () => {
    const fresh = (await StockCount.findById(count._id).lean()) as StockCountDoc;
    const key = `count:${count._id}:${fresh.submission}`;
    const finish = async () => {
      const r = await StockCount.updateOne(
        { _id: count._id, status: "submitted" },
        { $set: { status: "approved", approvedAt: new Date(), approvedByName: actorName, reason }, $push: { history: event(actorName, "Approved", reason) } },
      );
      if (r.modifiedCount) await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "count.changed", targetType: "stock", targetId: id, targetLabel: `${count.number} at ${count.branchName}`, details: { change: "approved stock count", reason, missing: fresh.totals?.missing, excess: fresh.totals?.excess } });
      return { ok: true as const, message: `${count.number} approved. Stock at ${count.branchName} now matches the count.` };
    };
    // A request that stopped after the stock was corrected: only the status is missing.
    if ((await StockOperation.findOne({ shopId: count.shopId, key }).select("status").lean())?.status === "applied") return finish();
    const lines = await linesOf(fresh);
    const stale = lines.filter((l) => l.stale).length;
    if (stale) return { ok: false, message: `${stalePhrase(stale)} Send the count back so ${stale === 1 ? "it" : "they"} can be recounted. Nothing was changed.`, changed: true };
    // A scan that arrived at the very moment of submitting: show the new figures before anyone approves them.
    const totals = totalsOf(lines);
    if (totals.counted !== fresh.totals?.counted || totals.differences !== fresh.totals?.differences) {
      await StockCount.updateOne({ _id: count._id }, { $set: { totals } });
      return { ok: false, message: "The figures changed since this count was submitted. Look at them again, then approve.", changed: true };
    }
    const differences = lines.filter((l) => l.difference !== 0);
    if (differences.length) {
      const thresholds = new Map((await Product.find({ shopId: count.shopId, _id: { $in: differences.map((l) => oid(l.productId)) } }).select("lowStockThreshold").lean()).map((p) => [String(p._id), p.lowStockThreshold ?? 2]));
      const result = await applyStock({
        shopId: ctx.shop.id,
        key,
        kind: "adjustment",
        lines: differences.map((l): StockLineInput => ({ branchId: count.branchId, variantId: oid(l.variantId), productId: oid(l.productId), type: "correction", delta: l.difference, expect: l.system, lowStockThreshold: thresholds.get(l.productId), snapshot: { productName: l.productName, articleNumber: l.articleNumber, sku: l.sku, size: l.size, colour: l.colour, branchName: count.branchName ?? "" } })),
        reason: reason || `Stock count ${count.number}`,
        reference: count.number,
        actor: { id: ctx.userId, name: actorName },
      });
      if (!result.ok) return { ok: false, message: result.code === "changed" ? `${result.message} Send the count back for recounting. Nothing was changed.` : result.message, changed: true };
    }
    return finish();
  });
}

export async function sendBack(ctx: WorkspaceContext, id: string, reason: string, actorName: string): Promise<Outcome> {
  if (!can(ctx, "counts.approve")) return { ok: false, message: "You do not have permission to review stock counts." };
  const count = await find(ctx, id);
  if (!count) return MISSING;
  return locked(count, ["submitted"], async () => {
    await StockCount.updateOne({ _id: count._id, status: "submitted" }, { $set: { status: "in_progress" }, $push: { history: event(actorName, "Sent back for recounting", reason) } });
    await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "count.changed", targetType: "stock", targetId: id, targetLabel: `${count.number} at ${count.branchName}`, details: { change: "sent back stock count", reason } });
    return { ok: true, message: `${count.number} is open for recounting.` };
  });
}

export async function cancelCount(ctx: WorkspaceContext, id: string, reason: string, actorName: string): Promise<Outcome> {
  const count = await find(ctx, id);
  if (!count) return MISSING;
  if (count.status === "submitted" && !can(ctx, "counts.approve")) return { ok: false, message: "A submitted count can be cancelled only by someone who approves counts." };
  return locked(count, [...OPEN, "submitted"], async () => {
    if ((await StockOperation.findOne({ shopId: count.shopId, key: `count:${count._id}:${count.submission}` }).select("status").lean())?.status === "applied") return { ok: false, message: "The stock was already corrected by this count. Approve it again to finish." };
    await StockCount.updateOne({ _id: count._id }, { $set: { status: "cancelled", reason }, $push: { history: event(actorName, "Cancelled", reason) } });
    await audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "count.changed", targetType: "stock", targetId: id, targetLabel: `${count.number} at ${count.branchName}`, details: { change: "cancelled stock count", reason } });
    return { ok: true, message: `${count.number} cancelled. Stock was not changed.` };
  });
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export type CountRow = { id: string; number: string; branch: string; scope: string; status: StockCountDoc["status"]; by: string; at: string; updatedAt: string; totals: ReturnType<typeof totalsOf>; approvedBy: string };

export async function listCounts(ctx: WorkspaceContext, f: { status?: string; branch?: string; page?: number }) {
  const filter: Record<string, unknown> = { ...branchScope(ctx) };
  if (["draft", "in_progress", "submitted", "approved", "cancelled"].includes(f.status ?? "")) filter.status = f.status;
  if (f.branch && ctx.branches.some((b) => b.id === f.branch)) filter.branchId = oid(f.branch);
  const page = Math.max(1, Math.min(10_000, Math.floor(Number(f.page) || 1)));
  const [total, rows] = await Promise.all([StockCount.countDocuments(filter), StockCount.find(filter).select("-history").sort({ createdAt: -1 }).skip((page - 1) * 25).limit(25).lean()]);
  return {
    total,
    page,
    pages: Math.max(1, Math.ceil(total / 25)),
    rows: rows.map((c): CountRow => ({ id: String(c._id), number: c.number, branch: c.branchName ?? "", scope: c.scope?.label ?? "", status: c.status, by: c.createdByName ?? "", at: c.createdAt.toISOString(), updatedAt: c.updatedAt.toISOString(), totals: { sizes: 0, counted: 0, system: 0, missing: 0, excess: 0, differences: 0, ...(c.totals as object) }, approvedBy: c.approvedByName ?? "" })),
  };
}

export async function countDetail(ctx: WorkspaceContext, id: string) {
  const count = await find(ctx, id, false);
  if (!count) return null;
  const [lines, uncounted] = await Promise.all([linesOf(count), isOpen(count.status) || count.status === "submitted" ? uncountedOf(count) : []]);
  lines.sort((a, b) => a.articleNumber.localeCompare(b.articleNumber) || a.colour.localeCompare(b.colour) || compareSizes(a.size, b.size));
  uncounted.sort((a, b) => a.snapshot.articleNumber.localeCompare(b.snapshot.articleNumber) || a.snapshot.colour.localeCompare(b.snapshot.colour) || compareSizes(a.snapshot.size, b.snapshot.size));
  return {
    id: String(count._id),
    number: count.number,
    branchId: String(count.branchId),
    branch: count.branchName ?? "",
    scope: count.scope?.label ?? "",
    status: count.status,
    note: count.note ?? "",
    reason: count.reason ?? "",
    by: count.createdByName ?? "",
    at: count.createdAt.toISOString(),
    uncountedAs: count.uncounted ?? "",
    history: (count.history ?? []).map((h) => ({ at: (h.at ?? count.createdAt).toISOString(), by: h.byName ?? "", action: h.action ?? "", note: h.note ?? "" })),
    lines,
    totals: totalsOf(lines),
    uncounted: { sizes: uncounted.length, pairs: uncounted.reduce((s, u) => s + u.quantity, 0), rows: uncounted.slice(0, 200).map((u) => ({ variantId: String(u.variantId), quantity: u.quantity, ...u.snapshot })) },
  };
}
export type CountDetail = NonNullable<Awaited<ReturnType<typeof countDetail>>>;
