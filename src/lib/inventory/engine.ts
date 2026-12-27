import "server-only";
import mongoose, { Types, type ClientSession } from "mongoose";
import { DEFAULT_LOW_STOCK, MAX_QUANTITY, type MovementType } from "@/lib/inventory/constants";
import { availableTo, Inventory, type OfflineHold } from "@/models/Inventory";
import { StockMovement } from "@/models/StockMovement";
import { StockOperation, type StockOperationDoc } from "@/models/StockOperation";

/**
 * The stock engine: the only code that changes Inventory.quantity.
 *
 * Every change is a StockOperation (one or more lines, each one variant at
 * one branch) identified by an idempotency key, and produces one
 * StockMovement per line. Today it serves manual adjustments, transfers and
 * CSV imports; purchases, billing, returns and SoleScan will call
 * applyStock() the same way.
 *
 * Guarantees, with or without database transactions:
 * - stock never goes below zero: a decrease only matches a row that has
 *   enough (a conditional atomic update), so two cashiers cannot both sell
 *   the last pair;
 * - pairs set aside for an offline counter are taken by nobody else
 *   (Inventory.offlineHolds, docs/offline.md);
 * - all or nothing: if any line is refused, no line of the operation stays
 *   applied;
 * - exactly once: repeating a request with the same key returns the first
 *   result instead of changing stock again;
 * - every change has its movement record.
 *
 * On a replica set (MongoDB Atlas, the production setup) the whole
 * operation runs in one transaction. On a standalone server, which has no
 * transactions, each row update also records the operation's marker in the
 * row (Inventory.journal) in the same atomic write. A row that carries the
 * marker is never changed by that operation again, a refused operation
 * undoes exactly the rows that carry its marker, and an operation
 * interrupted part-way (a crash) stays "pending" and is finished by
 * resumePendingOperations() or by retrying the same request. Inventory is
 * never left silently inconsistent.
 */

export type StockLineInput = {
  branchId: Types.ObjectId;
  variantId: Types.ObjectId;
  productId: Types.ObjectId;
  type: MovementType;
  /** Signed change in pairs. */
  delta: number;
  /** Count corrections: the quantity the person counted against; refused if stock changed since. */
  expect?: number | null;
  /** Threshold for a branch row created by this line. */
  lowStockThreshold?: number;
  /** An offline counter: this decrease may use the pairs set aside for it. */
  holder?: Types.ObjectId | null;
  /** Use those before free pairs: for bills the counter made offline. */
  holdFirst?: boolean;
  snapshot: { productName: string; articleNumber: string; sku: string; size: string; colour: string; branchName: string };
};

export type StockRequest = {
  shopId: Types.ObjectId;
  /** Idempotency key, unique per shop. Callers namespace it ("adjust:<uuid>"). */
  key: string;
  kind: StockOperationDoc["kind"];
  lines: StockLineInput[];
  reason: string;
  reference: string;
  actor: { id: string; name: string };
};

export type AppliedLine = { line: number; before: number; change: number; after: number };

export type StockResult =
  | { ok: true; operationId: string; replayed: boolean; lines: AppliedLine[] }
  | { ok: false; code: "insufficient" | "changed" | "opening_exists" | "busy" | "failed" | "invalid"; message: string; line?: number; available?: number };

const LEASE_MS = 30_000;

// ---------------------------------------------------------------------------
// Transaction support
// ---------------------------------------------------------------------------

let support: Promise<boolean> | null = null;

/**
 * True on a replica set or sharded cluster. INVENTORY_TRANSACTIONS=off
 * forces the journal mode (used to test it against a replica set).
 */
export function transactionsSupported(): Promise<boolean> {
  if (process.env.INVENTORY_TRANSACTIONS === "off") return Promise.resolve(false);
  support ??= (async () => {
    const db = mongoose.connection.db;
    if (!db) throw new Error("Database is not connected.");
    const hello = await db.admin().command({ hello: 1 });
    return Boolean(hello.setName) || hello.msg === "isdbgrid";
  })().catch((error) => {
    support = null;
    throw error;
  });
  return support;
}

class Refused extends Error {
  constructor(readonly result: Extract<StockResult, { ok: false }>) {
    super(result.message);
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * With a session, the change joins the caller's transaction, so a bill and its
 * stock commit together. The caller must abort the transaction when the result
 * is not ok.
 */
export async function applyStock(request: StockRequest, session?: ClientSession): Promise<StockResult> {
  const invalid = validate(request);
  if (invalid) return invalid;
  if (session) return run(request, session);

  if (await transactionsSupported()) {
    const session = await mongoose.startSession();
    try {
      let result: StockResult | undefined;
      await session.withTransaction(async () => {
        result = await run(request, session);
        // Abort: nothing this attempt wrote is kept.
        if (!result.ok) throw new Refused(result);
      });
      return result!;
    } catch (error) {
      if (error instanceof Refused) return error.result;
      throw error;
    } finally {
      await session.endSession();
    }
  }
  return run(request, null);
}

function validate(request: StockRequest): Extract<StockResult, { ok: false }> | null {
  if (!request.key || request.key.length > 120) return { ok: false, code: "invalid", message: "This request is missing its reference. Refresh and try again." };
  if (request.lines.length === 0) return { ok: false, code: "invalid", message: "Enter at least one quantity." };
  if (request.lines.length > 2000) return { ok: false, code: "invalid", message: "Too many lines in one change." };
  const seen = new Set<string>();
  for (const [i, l] of request.lines.entries()) {
    if (!Number.isInteger(l.delta) || Math.abs(l.delta) > MAX_QUANTITY) return { ok: false, code: "invalid", message: "Quantities must be whole numbers.", line: i };
    if (l.delta === 0 && l.expect == null) return { ok: false, code: "invalid", message: "A quantity of 0 changes nothing.", line: i };
    if (l.expect != null && (!Number.isInteger(l.expect) || l.expect < 0 || l.expect + l.delta < 0)) return { ok: false, code: "invalid", message: "Counted stock cannot be negative.", line: i };
    const k = `${l.branchId}:${l.variantId}`;
    if (seen.has(k)) return { ok: false, code: "invalid", message: "The same size and colour appears twice at one branch.", line: i };
    seen.add(k);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Running an operation
// ---------------------------------------------------------------------------

const isDuplicate = (e: unknown) => (e as { code?: number })?.code === 11000;

async function run(request: StockRequest, session: ClientSession | null): Promise<StockResult> {
  const { shopId, key } = request;

  // 1. Claim the key. (Read first: inside a transaction a duplicate-key error would abort it.)
  const existing = await StockOperation.findOne({ shopId, key }).session(session).lean();
  if (existing) return settleExisting(existing, session);

  let op: StockOperationDoc;
  try {
    const [created] = await StockOperation.create(
      [
        {
          shopId,
          key,
          kind: request.kind,
          status: "pending",
          lines: request.lines.map((l) => ({
            branchId: l.branchId,
            variantId: l.variantId,
            productId: l.productId,
            type: l.type,
            delta: l.delta,
            expect: l.expect ?? null,
            ...(l.holder ? { holder: l.holder, holdFirst: Boolean(l.holdFirst) } : {}),
            snapshot: { ...l.snapshot, threshold: String(l.lowStockThreshold ?? DEFAULT_LOW_STOCK) },
          })),
          reason: request.reason,
          reference: request.reference,
          performedBy: new Types.ObjectId(request.actor.id),
          performedByName: request.actor.name,
          lockedUntil: new Date(Date.now() + LEASE_MS),
        },
      ],
      { session },
    );
    op = created.toObject() as StockOperationDoc;
  } catch (error) {
    if (!session && isDuplicate(error)) {
      const again = await StockOperation.findOne({ shopId, key }).lean();
      if (again) return settleExisting(again, null);
    }
    throw error;
  }
  return applyLines(op, session);
}

/** A request whose key was seen before: report the first outcome, or finish it if it was interrupted. */
async function settleExisting(op: StockOperationDoc, session: ClientSession | null): Promise<StockResult> {
  if (op.status === "applied") return replay(op, session);
  if (op.status === "failed") return { ok: false, code: "failed", message: op.failure || "This change was not applied." };
  // Pending: only possible without transactions. Take the lease, or report that it is in progress.
  const leased = await StockOperation.findOneAndUpdate(
    { _id: op._id, status: "pending", $or: [{ lockedUntil: null }, { lockedUntil: { $lt: new Date() } }] },
    { $set: { lockedUntil: new Date(Date.now() + LEASE_MS) } },
    { returnDocument: "after", session },
  ).lean();
  if (!leased) {
    // The same request (a double submit) is being applied right now: wait briefly and report its outcome.
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 150));
      const now = await StockOperation.findOne({ _id: op._id }).session(session).lean();
      if (now && now.status !== "pending") return settleExisting(now, session);
    }
    return { ok: false, code: "busy", message: "This change is still being saved. Refresh the page in a moment to see it." };
  }
  return applyLines(leased as StockOperationDoc, session);
}

async function replay(op: StockOperationDoc, session: ClientSession | null): Promise<StockResult> {
  const movements = await StockMovement.find({ operationId: op._id }).sort({ line: 1 }).session(session).lean();
  return {
    ok: true,
    operationId: String(op._id),
    replayed: true,
    lines: movements.map((m) => ({ line: m.line, before: m.quantityBefore, change: m.quantityChange, after: m.quantityAfter })),
  };
}

type Line = StockOperationDoc["lines"][number];
type RowResult = { ok: true; before: number; after: number; rowId: Types.ObjectId } | Extract<StockResult, { ok: false }>;

/** Lines that can be refused go first, so a refusal has as little as possible to undo. */
const risky = (l: Line) => l.delta < 0 || l.expect != null || l.type === "opening";

async function applyLines(op: StockOperationDoc, session: ClientSession | null): Promise<StockResult> {
  const order = op.lines.map((_, i) => i).sort((a, b) => Number(risky(op.lines[b])) - Number(risky(op.lines[a])) || a - b);
  const applied = new Map<number, { before: number; after: number; rowId: Types.ObjectId }>();

  for (const i of order) {
    const result = await applyLine(op, i, session);
    if (!result.ok) {
      if (session) return { ...result, line: i }; // the transaction is aborted by the caller
      const undone = await undo(op, [...applied.keys()]);
      const failure = undone ? result.message : `${result.message} Part of this change could not be undone automatically; check this product's stock.`;
      if (!undone) console.error(`[stock] operation ${op._id} could not be fully undone after a refusal`);
      await StockOperation.updateOne({ _id: op._id, status: "pending" }, { $set: { status: "failed", failure, lockedUntil: null } });
      return { ...result, line: i, message: failure };
    }
    applied.set(i, result);
  }

  // Every row is changed: record the movements (idempotent on operationId + line).
  const docs = op.lines.map((l, i) => {
    const r = applied.get(i)!;
    return {
      shopId: op.shopId,
      branchId: l.branchId,
      productId: l.productId,
      variantId: l.variantId,
      operationId: op._id,
      line: i,
      type: l.type,
      quantityBefore: r.before,
      quantityChange: r.after - r.before,
      quantityAfter: r.after,
      reason: op.reason,
      reference: op.reference,
      performedBy: op.performedBy,
      snapshot: { ...stripThreshold(l.snapshot), performedByName: op.performedByName },
    };
  });
  try {
    await StockMovement.insertMany(docs, { session, ordered: false });
  } catch (error) {
    const writeErrors = (error as { writeErrors?: { code?: number; err?: { code?: number } }[] }).writeErrors;
    const onlyDuplicates = !session && Array.isArray(writeErrors) && writeErrors.length > 0 && writeErrors.every((w) => (w.code ?? w.err?.code) === 11000);
    if (!onlyDuplicates) throw error;
  }

  await StockOperation.updateOne({ _id: op._id }, { $set: { status: "applied", appliedAt: new Date(), lockedUntil: null } }, { session: session ?? undefined });
  const markers = op.lines.map((_, i) => marker(op, i));
  await Inventory.collection.updateMany(
    { _id: { $in: [...new Set([...applied.values()].map((r) => String(r.rowId)))].map((id) => new Types.ObjectId(id)) } },
    { $pull: { journal: { m: { $in: markers } } } } as never,
    { session: session ?? undefined },
  );

  return {
    ok: true,
    operationId: String(op._id),
    replayed: false,
    lines: docs.map((d) => ({ line: d.line, before: d.quantityBefore, change: d.quantityChange, after: d.quantityAfter })),
  };
}

const marker = (op: Pick<StockOperationDoc, "_id">, i: number) => `${op._id}:${i}`;

function stripThreshold(snapshot: Record<string, string>) {
  const { threshold: _threshold, ...rest } = snapshot ?? {};
  void _threshold;
  return rest;
}

type Row = { _id: Types.ObjectId; quantity: number; movementCount?: number; journal?: { m: string; before: number; after: number; h?: number }[]; offlineHolds?: OfflineHold[] };

const HOLDS = { $ifNull: ["$offlineHolds", []] };
const heldPairs = (cond: unknown) => ({ $sum: { $map: { input: { $filter: { input: HOLDS, as: "x", cond } }, as: "x", in: "$$x.n" } } });
/** Pairs set aside for counters other than this one. */
export const heldByOthers = (holder: Types.ObjectId | null | undefined) => (holder ? heldPairs({ $ne: ["$$x.d", holder] }) : heldPairs(true));
export const heldBy = (holder: Types.ObjectId) => heldPairs({ $eq: ["$$x.d", holder] });
/** The row's holds with this counter's replaced by `pairs`. */
export const withHold = (holder: Types.ObjectId, pairs: unknown) => ({
  $filter: { input: { $concatArrays: [{ $filter: { input: HOLDS, as: "x", cond: { $ne: ["$$x.d", holder] } } }, [{ d: holder, n: pairs }]] }, as: "x", cond: { $gt: ["$$x.n", 0] } },
});

/** Applies one line to its branch row in a single atomic write. Safe to repeat. */
async function applyLine(op: StockOperationDoc, i: number, session: ClientSession | null, retried = false): Promise<RowResult> {
  const line = op.lines[i];
  const m = marker(op, i);
  const col = Inventory.collection;
  const opts = { session: session ?? undefined };
  const where = { shopId: op.shopId, branchId: line.branchId, variantId: line.variantId };

  const current = (await col.findOne(where, opts)) as Row | null;
  const mine = current?.journal?.find((j) => j.m === m);
  if (mine) return { ok: true, before: mine.before, after: mine.after, rowId: current!._id };

  const refusal = refuse(line, current);
  if (refusal) return refusal;

  const guard: Record<string, unknown> = { "journal.m": { $ne: m } };
  if (line.expect != null) guard.quantity = line.expect;
  else if (line.delta < 0) guard.quantity = { $gte: -line.delta };
  if (line.delta < 0) guard.$expr = { $gte: [{ $subtract: ["$quantity", heldByOthers(line.holder)] }, -line.delta] };
  if (line.type === "opening") guard.movementCount = current ? 0 : { $in: [0, null] };

  const now = new Date();
  const threshold = Number(line.snapshot?.threshold ?? DEFAULT_LOW_STOCK);
  const quantity = { $ifNull: ["$quantity", 0] };
  const after = { $add: [quantity, line.delta] };
  const takes = line.delta < 0 && line.holder ? line.holder : null;
  // Every $set below reads the row as it was, so the quantity and the pairs set aside change together.
  const taken = takes && (line.holdFirst ? { $min: [heldBy(takes), -line.delta] } : { $max: [0, { $subtract: [-line.delta, { $subtract: [quantity, heldPairs(true)] }] }] });
  const pipeline = [
    {
      $set: {
        ...(takes ? { offlineHolds: withHold(takes, { $subtract: [heldBy(takes), taken] }) } : {}),
        productId: line.productId,
        quantity: after,
        lowStockThreshold: { $ifNull: ["$lowStockThreshold", Number.isFinite(threshold) ? threshold : DEFAULT_LOW_STOCK] },
        movementCount: { $add: [{ $ifNull: ["$movementCount", 0] }, 1] },
        lastMovementAt: now,
        journal: { $concatArrays: [{ $ifNull: ["$journal", []] }, [{ m, before: quantity, after, ...(taken ? { h: taken } : {}) }]] },
        createdAt: { $ifNull: ["$createdAt", now] },
        updatedAt: now,
      },
    },
  ];

  let row: Row | null = null;
  try {
    row = (await col.findOneAndUpdate(current ? { _id: current._id, ...guard } : { ...where, ...guard }, pipeline, {
      ...opts,
      upsert: !current,
      returnDocument: "after",
    })) as Row | null;
  } catch (error) {
    // Two requests created the same row at once; read it again and retry once.
    if (!session && isDuplicate(error) && !retried) return applyLine(op, i, session, true);
    throw error;
  }

  if (row) {
    const entry = row.journal?.find((j) => j.m === m);
    if (entry) return { ok: true, before: entry.before, after: entry.after, rowId: row._id };
  }
  // The guard did not match: the row changed between the read and the write. Re-evaluate once.
  if (!retried) return applyLine(op, i, session, true);
  const latest = (await col.findOne(where, opts)) as Row | null;
  return refuse(line, latest) ?? { ok: false, code: "busy", message: "Stock for this item is changing right now. Try again." };
}

function refuse(line: Line, row: Row | null): Extract<StockResult, { ok: false }> | null {
  const inBranch = row?.quantity ?? 0;
  const available = line.expect != null || !row ? inBranch : availableTo(row, line.holder);
  const label = describe(line);
  if (line.type === "opening" && row && (row.movementCount ?? 0) > 0) {
    return { ok: false, code: "opening_exists", message: `${label} already has stock history at this branch. Use Stock in instead of Opening stock.` };
  }
  if (line.expect != null && available !== line.expect) {
    return { ok: false, code: "changed", available, message: `Stock of ${label} changed to ${available} while you were counting. Check the count and try again.` };
  }
  const aside = row ? inBranch - availableTo(row, line.holder) : 0;
  if (line.delta < 0 && aside > 0 && inBranch >= -line.delta && inBranch - aside < -line.delta) {
    return { ok: false, code: "insufficient", available: inBranch - aside, message: `${aside} ${aside === 1 ? "pair" : "pairs"} of ${label} ${aside === 1 ? "is" : "are"} set aside for offline billing, so only ${inBranch - aside} can be taken. Sync that counter, or release its pairs under Offline billing.` };
  }
  if (line.expect == null && line.delta < 0 && available < -line.delta) {
    return { ok: false, code: "insufficient", available, message: `Only ${available} in stock for ${label}; cannot remove ${-line.delta}.` };
  }
  return null;
}

function describe(line: Line) {
  const s = line.snapshot ?? {};
  const name = [s.articleNumber || s.productName, s.colour, s.size && `size ${s.size}`].filter(Boolean).join(", ");
  return name || "this item";
}

/** Undoes the given lines of a refused operation (journal mode only). Returns false if any could not be undone. */
async function undo(op: StockOperationDoc, lines: number[]): Promise<boolean> {
  let ok = true;
  for (const i of lines) {
    const line = op.lines[i];
    const m = marker(op, i);
    const given = { $ifNull: [{ $first: { $map: { input: { $filter: { input: "$journal", as: "j", cond: { $eq: ["$$j.m", m] } } }, as: "j", in: "$$j.h" } } }, 0] };
    const res = await Inventory.collection.findOneAndUpdate(
      { shopId: op.shopId, branchId: line.branchId, variantId: line.variantId, "journal.m": m, ...(line.delta > 0 ? { $expr: { $gte: [{ $subtract: ["$quantity", heldByOthers(null)] }, line.delta] } } : {}) },
      [
        {
          $set: {
            ...(line.delta < 0 && line.holder ? { offlineHolds: withHold(line.holder, { $add: [heldBy(line.holder), given] }) } : {}),
            quantity: { $subtract: ["$quantity", line.delta] },
            movementCount: { $subtract: ["$movementCount", 1] },
            journal: { $filter: { input: "$journal", cond: { $ne: ["$$this.m", m] } } },
            updatedAt: new Date(),
          },
        },
      ],
    );
    if (!res) {
      const still = await Inventory.collection.findOne({ branchId: line.branchId, variantId: line.variantId, "journal.m": m });
      if (still) ok = false;
    }
  }
  return ok;
}

// ---------------------------------------------------------------------------
// Recovery (journal mode)
// ---------------------------------------------------------------------------

/**
 * Finishes operations left pending by an interrupted request (journal mode)
 * and removes markers of finished operations. Cheap when there is nothing
 * to do; called when stock pages load.
 */
export async function resumePendingOperations(shopId: Types.ObjectId, olderThanMs = LEASE_MS) {
  const cutoff = new Date(Date.now() - olderThanMs);
  const stuck = await StockOperation.find({ shopId, status: "pending", updatedAt: { $lt: cutoff } }).select("_id").limit(20).lean();
  for (const { _id } of stuck) {
    const op = await StockOperation.findById(_id).lean();
    if (op) await settleExisting(op as StockOperationDoc, null).catch((e) => console.error("[stock] resume failed", String(_id), e));
  }

  const rows = await Inventory.find({ shopId, "journal.0": { $exists: true }, updatedAt: { $lt: cutoff } }).select("journal").limit(200).lean();
  if (rows.length === 0) return;
  const opIds = [...new Set(rows.flatMap((r) => r.journal.map((j) => j.m.split(":")[0])))].filter((id) => Types.ObjectId.isValid(id));
  const done = await StockOperation.find({ _id: { $in: opIds.map((id) => new Types.ObjectId(id)) }, status: "applied" }).select("_id").lean();
  const doneIds = new Set(done.map((d) => String(d._id)));
  for (const r of rows) {
    const stale = r.journal.filter((j) => doneIds.has(j.m.split(":")[0])).map((j) => j.m);
    if (stale.length) await Inventory.collection.updateOne({ _id: r._id }, { $pull: { journal: { m: { $in: stale } } } } as never);
  }
}

/**
 * Sets the low-stock alert level of a branch row. Not a stock change, so no
 * movement; creates the row (with 0 pairs) if the variant has none there yet.
 */
export async function setLowStockThreshold(input: { shopId: Types.ObjectId; branchId: Types.ObjectId; variantId: Types.ObjectId; productId: Types.ObjectId; threshold: number }) {
  const now = new Date();
  try {
    await Inventory.collection.updateOne(
      { shopId: input.shopId, branchId: input.branchId, variantId: input.variantId },
      {
        $set: { lowStockThreshold: input.threshold, updatedAt: now },
        $setOnInsert: { productId: input.productId, quantity: 0, movementCount: 0, lastMovementAt: null, journal: [], createdAt: now },
      },
      { upsert: true },
    );
  } catch (error) {
    if (!isDuplicate(error)) throw error;
    await Inventory.collection.updateOne({ shopId: input.shopId, branchId: input.branchId, variantId: input.variantId }, { $set: { lowStockThreshold: input.threshold, updatedAt: now } });
  }
}
