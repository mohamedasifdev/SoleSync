import "server-only";
import mongoose, { Types } from "mongoose";
import { applyStock, transactionsSupported, type StockLineInput } from "@/lib/inventory/engine";
import { audit } from "@/lib/rbac/audit";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { PURCHASE_MODELS, PurchasePosting, type PostingDoc, type PostingType } from "@/models/Purchasing";
import { Supplier } from "@/models/Supplier";
import { AUDIT_CHANGE, applyEffects, type Payload } from "./effects";

/**
 * Runs purchase operations so that stock and money stay consistent, with or
 * without database transactions:
 *
 * 1. a short lease on the supplier serialises its operations, so checks such
 *    as "not more than is pending" or "not more than is owed" cannot race;
 * 2. any unfinished operation of that supplier is finished first;
 * 3. the operation is checked, then written down as a posting (one atomic
 *    insert, unique per request key);
 * 4. stock changes first, through the inventory engine (all or nothing, and
 *    exactly once). If it refuses, nothing else happens;
 * 5. documents and ledger entries follow, each safe to repeat. On a replica
 *    set (Atlas) they commit in one transaction. On a standalone server an
 *    interruption leaves the posting "pending", and it is completed by the
 *    next operation on the supplier or the next visit to a purchase page.
 */

export type PostResult = { ok: true; id: string; message: string; replayed?: boolean } | { ok: false; message: string; field?: string };

export type StockPlan = { lines: StockLineInput[]; reason: string; reference: string };

export type Plan = { type: PostingType; payload: Payload; stock?: StockPlan | null; result: { id: Types.ObjectId; message: string }; label: string };

const LEASE_MS = 60_000;

let prepared: Promise<unknown> | null = null;
/** Unique indexes are what make repeats harmless, so they exist before the first write. */
export function ensurePurchaseIndexes() {
  prepared ??= Promise.all([Supplier, ...PURCHASE_MODELS].map((m) => m.init())).catch((error) => {
    prepared = null;
    throw error;
  });
  return prepared;
}

/** Test hook: lets the integration tests interrupt an operation part-way. */
const fault = (step: string) => (globalThis as { __purchaseFault?: (step: string) => void }).__purchaseFault?.(step);

const BUSY: PostResult = { ok: false, message: "Another change for this supplier is being saved. Try again in a moment." };

export async function withSupplierLock<T>(shopId: Types.ObjectId, supplierId: Types.ObjectId, work: () => Promise<T>, waitMs = 10_000): Promise<T | typeof BUSY> {
  const token = new Types.ObjectId().toString();
  const deadline = Date.now() + waitMs;
  for (;;) {
    const got = await Supplier.updateOne(
      { _id: supplierId, shopId, $or: [{ lockedUntil: null }, { lockedUntil: { $lt: new Date() } }] },
      { $set: { lockToken: token, lockedUntil: new Date(Date.now() + LEASE_MS) } },
      { timestamps: false },
    );
    if (got.modifiedCount === 1) break;
    if (Date.now() > deadline) return BUSY;
    await new Promise((r) => setTimeout(r, 40 + Math.random() * 80));
  }
  try {
    return await work();
  } finally {
    await Supplier.updateOne({ _id: supplierId, shopId, lockToken: token }, { $set: { lockToken: "", lockedUntil: null } }, { timestamps: false });
  }
}

/** Carries out a posting that has been written. Safe to run again after any interruption. */
async function execute(posting: PostingDoc): Promise<PostResult> {
  const stock = (posting.payload as { stock?: StockPlan | null }).stock;
  if (stock?.lines.length) {
    const result = await applyStock({
      shopId: posting.shopId,
      key: `purchase:${posting._id}`,
      kind: "purchase",
      lines: stock.lines,
      reason: stock.reason,
      reference: stock.reference,
      actor: { id: String(posting.actorId), name: posting.actorName },
    });
    if (!result.ok) {
      if (result.code === "busy") throw new Error("Stock operation is still in progress.");
      await PurchasePosting.updateOne({ _id: posting._id }, { status: "failed", failure: result.message });
      return { ok: false, message: result.message };
    }
  }
  fault("after-stock");

  const finish = async (session: mongoose.ClientSession | null) => {
    await applyEffects(posting, session);
    fault("before-applied");
    await PurchasePosting.updateOne({ _id: posting._id }, { status: "applied" }, { session: session ?? undefined });
  };
  if (await transactionsSupported()) {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(() => finish(session));
    } finally {
      await session.endSession();
    }
  } else await finish(null);

  return { ok: true, id: posting.result.id, message: posting.result.message };
}

/** Finishes this supplier's unfinished operations. Call only while holding the lock. */
async function finishPending(shopId: Types.ObjectId, supplierId: Types.ObjectId) {
  const pending = await PurchasePosting.find({ shopId, supplierId, status: "pending" }).sort({ createdAt: 1 }).lean();
  for (const posting of pending) await execute(posting as PostingDoc);
}

const replayOf = (posting: PostingDoc): PostResult => ({ ok: true, id: posting.result.id, message: `Already saved. ${posting.result.message}`, replayed: true });

/**
 * One purchase operation. `plan` runs under the supplier's lock: it checks the
 * request against the current records and says what to write. requestKey is
 * the form's idempotency key.
 */
export async function post(
  ctx: WorkspaceContext,
  input: { supplierId: Types.ObjectId; type: PostingType; requestKey: string; actorName: string },
  plan: () => Promise<Plan | { ok: false; message: string; field?: string }>,
): Promise<PostResult> {
  await ensurePurchaseIndexes();
  const shopId = ctx.shop.id;
  const key = `${input.type}:${input.requestKey}`;
  const before = await PurchasePosting.findOne({ shopId, key }).lean();
  if (before?.status === "applied") return replayOf(before as PostingDoc);

  return withSupplierLock(shopId, input.supplierId, async (): Promise<PostResult> => {
    await finishPending(shopId, input.supplierId);
    const again = await PurchasePosting.findOne({ shopId, key }).lean();
    if (again?.status === "applied") return replayOf(again as PostingDoc);
    if (again?.status === "pending") return BUSY;
    // A refused attempt changed nothing, so the same form may be submitted again.
    if (again) await PurchasePosting.deleteOne({ _id: again._id, status: "failed" });

    const planned = await plan();
    if (!("type" in planned)) return planned;
    const created = await PurchasePosting.create({
      shopId,
      supplierId: input.supplierId,
      key,
      type: planned.type,
      payload: { ...planned.payload, stock: planned.stock ?? null },
      result: { id: String(planned.result.id), message: planned.result.message },
      actorId: new Types.ObjectId(ctx.userId),
      actorName: input.actorName,
    });
    fault("after-posting");
    const result = await execute(created.toObject() as PostingDoc);
    if (result.ok) {
      await audit({
        shopId,
        actorId: ctx.userId,
        action: "purchase.recorded",
        targetType: "purchase",
        targetId: String(planned.result.id),
        targetLabel: planned.label,
        details: { change: AUDIT_CHANGE[planned.type] },
      });
    }
    return result;
  });
}

/** Finishes operations left pending by an interrupted request. Cheap when there is nothing to do. */
export async function resumePurchasePostings(shopId: Types.ObjectId, olderThanMs = LEASE_MS) {
  const stuck = await PurchasePosting.distinct("supplierId", { shopId, status: "pending", updatedAt: { $lt: new Date(Date.now() - olderThanMs) } });
  for (const supplierId of stuck.slice(0, 10)) {
    await withSupplierLock(shopId, supplierId, () => finishPending(shopId, supplierId), 0).catch((error) => console.error("[purchases] resume failed", String(supplierId), error));
  }
}
