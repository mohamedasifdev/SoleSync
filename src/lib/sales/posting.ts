import "server-only";
import mongoose, { Types, type ClientSession, type Model } from "mongoose";
import { applyStock, transactionsSupported } from "@/lib/inventory/engine";
import { audit } from "@/lib/rbac/audit";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { Counter } from "@/models/Counter";
import { Customer } from "@/models/Customer";
import { CashEntry, HeldBill, Sale, SalePosting, SalesReturn, SALES_MODELS, type PostingKind, type SalePayload, type SalePostingDoc } from "@/models/Sales";
import type { Refusal } from "./common";
import { documentNumber, financialYear } from "./constants";

/**
 * Carries out sales, returns, exchanges and cancellations so that the bill,
 * the money and the stock always agree, and each request happens once.
 *
 * On a replica set (MongoDB Atlas) everything is one transaction: bill number,
 * stock, bill, payments and the caches on the original bill. It all commits or
 * none of it does.
 *
 * A standalone server has no transactions, so the operation is written down
 * first as a SalePosting with every id and number already chosen. Stock changes
 * next, through the inventory engine, which is all-or-nothing and refuses to go
 * below zero; if it refuses, the posting is removed and nothing has happened.
 * The records follow, each safe to write again. An operation interrupted part-
 * way stays "pending", and is finished once by a retry of the same request, by
 * the next change to the same bill, or by the next visit to a sales page.
 *
 * Returns, exchanges and cancellations of one bill also hold a short lock on
 * it, so two people cannot give back the same pair twice.
 */

export type SaleOutcome = { ok: true; id: string; number: string; message: string; replayed?: boolean } | Refusal;

export type Built = { payload: SalePayload; result: { id: Types.ObjectId; number: string; message: string }; audit: { change: string; label: string } };
/** What to write. `build` receives the document numbers once they are reserved. */
export type SalePlan = { ok: true; date: string; series: ("INV" | "CRN")[]; build: (numbers: string[]) => Built };

const LEASE_MS = 30_000;
const LOCK_MS = 60_000;
const BUSY: Refusal = { ok: false, message: "This is still being saved. Wait a moment, then try again; nothing will be recorded twice." };
const isDuplicate = (e: unknown) => (e as { code?: number })?.code === 11000;

let prepared: Promise<unknown> | null = null;
/** The unique indexes are what make repeats harmless, so they exist before the first write. */
export function ensureSalesIndexes() {
  prepared ??= Promise.all([Customer, ...SALES_MODELS].map((m) => m.init())).catch((error) => {
    prepared = null;
    throw error;
  });
  return prepared;
}

/** Test hook: lets the integration tests interrupt an operation part-way. */
const fault = (step: string) => (globalThis as { __saleFault?: (step: string) => void }).__saleFault?.(step);

class Refused extends Error {
  constructor(readonly refusal: Refusal) {
    super(refusal.message);
  }
}

// --- Numbers ---------------------------------------------------------------------------

const counterKey = (shopId: Types.ObjectId, series: string, fy: string) => `${series}:${shopId}:${fy}`;

const freeKey = (shopId: Types.ObjectId, series: string, fy: string) => `${counterKey(shopId, series, fy)}:free:`;

/** Creates the year's counters outside any transaction, where doing so twice is harmless. */
async function ensureCounters(shopId: Types.ObjectId, plan: SalePlan) {
  const fy = financialYear(plan.date);
  for (const s of new Set(plan.series)) {
    await Counter.updateOne({ key: counterKey(shopId, s, fy) }, { $setOnInsert: { value: 0 } }, { upsert: true }).catch((e) => {
      if (!isDuplicate(e)) throw e;
    });
  }
}

async function reserve(shopId: Types.ObjectId, plan: SalePlan, session: ClientSession | null) {
  const fy = financialYear(plan.date);
  const out: { series: string; n: number; number: string }[] = [];
  for (const s of plan.series) {
    if (!session) {
      // A number an earlier refused bill could not put back is used before a new one.
      const free = await Counter.findOneAndDelete({ key: { $regex: `^${freeKey(shopId, s, fy)}` } }, { sort: { value: 1 } }).lean();
      if (free) {
        out.push({ series: s, n: free.value, number: documentNumber(s, fy, free.value) });
        continue;
      }
    }
    const doc = await Counter.findOneAndUpdate({ key: counterKey(shopId, s, fy) }, { $inc: { value: 1 } }, { returnDocument: "after", session: session ?? undefined }).lean();
    out.push({ series: s, n: doc!.value, number: documentNumber(s, fy, doc!.value) });
  }
  return out;
}

/** Puts the numbers of a refused bill back, or sets them aside for the next one if a later number is taken, so the series has no gaps. */
async function giveBack(shopId: Types.ObjectId, plan: SalePlan, numbers: { series: string; n: number }[]) {
  const fy = financialYear(plan.date);
  for (const x of [...numbers].reverse()) {
    const r = await Counter.updateOne({ key: counterKey(shopId, x.series, fy), value: x.n }, { $inc: { value: -1 } });
    if (!r.modifiedCount) await Counter.create({ key: `${freeKey(shopId, x.series, fy)}${x.n}`, value: x.n });
  }
}

// --- Records ---------------------------------------------------------------------------

async function createOnce<T>(model: Model<T>, key: Record<string, unknown>, doc: Record<string, unknown>, session: ClientSession | null) {
  // Inside a transaction nothing can have been written before.
  if (!session && (await model.exists(key))) return;
  await model.create([doc] as never, { session: session ?? undefined });
}

async function writeRecords(posting: Pick<SalePostingDoc, "_id" | "shopId" | "saleId">, p: SalePayload, session: ClientSession | null) {
  if (p.sale) await createOnce(Sale, { _id: p.sale._id }, p.sale as never, session);
  if (p.salesReturn) await createOnce(SalesReturn, { _id: p.salesReturn._id }, p.salesReturn as never, session);
  for (const [line, entry] of p.cash.entries()) await createOnce(CashEntry, { postingId: posting._id, line }, { ...entry, postingId: posting._id, line }, session);
  if (p.heldBillId && p.sale) await HeldBill.updateOne({ _id: p.heldBillId, shopId: posting.shopId }, { status: "billed", saleId: p.sale._id, saleNumber: p.sale.number }, { session: session ?? undefined });
  if (posting.saleId) await refreshSale(posting.shopId, posting.saleId, session);
}

/** Recalculates what has come back on a bill from its return records. */
async function refreshSale(shopId: Types.ObjectId, saleId: Types.ObjectId, session: ClientSession | null) {
  const sale = await Sale.findOne({ _id: saleId, shopId }).session(session).lean();
  if (!sale) throw new Error("The original bill is missing.");
  const returns = await SalesReturn.find({ shopId, saleId }).session(session).lean();
  const returned = sale.lines
    .map((l, line) => ({ line, sold: l.quantity, quantity: returns.flatMap((r) => r.lines).filter((r) => r.line === line).reduce((s, r) => s + r.quantity, 0) }))
    .filter((r) => r.quantity > 0);
  if (returned.some((r) => r.quantity > r.sold)) throw new Error("More pairs returned than were sold.");
  const cancelled = returns.some((r) => r.kind === "cancellation");
  const all = returned.length === sale.lines.length && returned.every((r) => r.quantity === r.sold);
  await Sale.updateOne(
    { _id: saleId, shopId },
    {
      returned: returned.map(({ line, quantity }) => ({ line, quantity })),
      refundedPaise: returns.reduce((s, r) => s + r.totals.refundPaise, 0),
      status: cancelled ? "cancelled" : all ? "returned" : returned.length ? "part_returned" : "completed",
    },
    { session: session ?? undefined },
  );
}

const stockRequest = (posting: Pick<SalePostingDoc, "_id" | "shopId" | "actorId" | "actorName">, stock: NonNullable<SalePayload["stock"]>) => ({
  shopId: posting.shopId,
  key: `sale:${posting._id}`,
  kind: "sale" as const,
  lines: stock.lines,
  reason: stock.reason,
  reference: stock.reference,
  actor: { id: String(posting.actorId), name: posting.actorName },
});

// --- The lock on an original bill --------------------------------------------------------

async function withSaleLock<T>(shopId: Types.ObjectId, saleId: Types.ObjectId, work: (token: string) => Promise<T>, waitMs = 20_000): Promise<T | Refusal> {
  const token = new Types.ObjectId().toString();
  const deadline = Date.now() + waitMs;
  for (;;) {
    const got = await Sale.updateOne(
      { _id: saleId, shopId, $or: [{ lockedUntil: null }, { lockedUntil: { $lt: new Date() } }] },
      { $set: { lockToken: token, lockedUntil: new Date(Date.now() + LOCK_MS) } },
      { timestamps: false },
    );
    if (got.modifiedCount === 1) break;
    if (Date.now() > deadline) return { ok: false, message: "Someone else is changing this bill. Try again in a moment." };
    await new Promise((r) => setTimeout(r, 40 + Math.random() * 80));
  }
  try {
    return await work(token);
  } finally {
    await Sale.updateOne({ _id: saleId, shopId, lockToken: token }, { $set: { lockToken: "", lockedUntil: null } }, { timestamps: false });
  }
}

// --- Running an operation ------------------------------------------------------------------

export type SaleRequest = { kind: PostingKind; key: string; requestKey: string; /** The original bill, for returns and corrections. */ saleId?: Types.ObjectId | null; actorName: string };

const outcome = (p: Pick<SalePostingDoc, "result">, replayed = true): SaleOutcome => ({ ok: true, id: p.result!.id, number: p.result!.number, message: p.result!.message, replayed });

/** A repeated request gets the first result. A held bill's key is shared, so a different request for it is told instead. */
function replay(p: SalePostingDoc, request: SaleRequest): SaleOutcome {
  if (p.requestKey !== request.requestKey) return { ok: false, message: `This held bill was already billed as ${p.result!.number}.`, reason: "already_billed" };
  return outcome(p);
}

export async function runSaleOperation(ctx: WorkspaceContext, request: SaleRequest, plan: () => Promise<SalePlan | Refusal>): Promise<SaleOutcome> {
  await ensureSalesIndexes();
  const shopId = ctx.shop.id;
  if (request.saleId) {
    const done = await SalePosting.findOne({ shopId, key: request.key, status: "applied" }).lean();
    if (done) return replay(done as SalePostingDoc, request);
  }

  const work = (token: string) => transactionsSupported().then((yes) => (yes ? inTransaction(ctx, request, plan, token) : stepByStep(ctx, request, plan)));
  if (!request.saleId) return work("");
  const saleId = request.saleId;
  return withSaleLock(shopId, saleId, async (token) => {
    // Something interrupted on this bill is finished before anything new is checked against it.
    for (const p of await SalePosting.find({ shopId, saleId, status: "pending" }).sort({ createdAt: 1 }).lean()) await execute(p as SalePostingDoc);
    return work(token);
  });
}

const record = (ctx: WorkspaceContext, built: Built) =>
  audit({ shopId: ctx.shop.id, actorId: ctx.userId, action: "sale.recorded", targetType: "sale", targetId: String(built.result.id), targetLabel: built.audit.label, details: { change: built.audit.change } });

/** Replica set: one transaction for everything. */
async function inTransaction(ctx: WorkspaceContext, request: SaleRequest, plan: () => Promise<SalePlan | Refusal>, token: string): Promise<SaleOutcome> {
  const shopId = ctx.shop.id;
  // Checked again now that any lock is held: the same request may have finished while this one waited.
  const done = await SalePosting.findOne({ shopId, key: request.key, status: "applied" }).lean();
  if (done) return replay(done as SalePostingDoc, request);
  const planned = await plan();
  if (!planned.ok) return planned;
  await ensureCounters(shopId, planned);
  const base = { _id: new Types.ObjectId(), shopId, saleId: request.saleId ?? null, actorId: new Types.ObjectId(ctx.userId), actorName: request.actorName };
  let built: Built | null = null;
  let seen: SalePostingDoc | null = null;
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      built = null;
      seen = (await SalePosting.findOne({ shopId, key: request.key }).session(session).lean()) as SalePostingDoc | null;
      if (seen) return;
      // The lock may have expired if this request was stalled; the checks would then be out of date.
      if (request.saleId && !(await Sale.exists({ _id: request.saleId, lockToken: token }).session(session))) throw new Refused(BUSY);
      const numbers = await reserve(shopId, planned, session);
      const b = planned.build(numbers.map((n) => n.number));
      await SalePosting.create([{ ...base, key: request.key, requestKey: request.requestKey, kind: request.kind, status: "applied", result: { ...b.result, id: String(b.result.id) } }], { session });
      fault("after-posting");
      if (b.payload.stock?.lines.length) {
        const r = await applyStock(stockRequest(base, b.payload.stock), session);
        if (!r.ok) throw new Refused({ ok: false, message: r.message, reason: "stock" });
      }
      fault("after-stock");
      await writeRecords(base, b.payload, session);
      fault("before-applied");
      built = b;
    });
  } catch (error) {
    if (error instanceof Refused) return error.refusal;
    if (isDuplicate(error)) {
      const other = await SalePosting.findOne({ shopId, key: request.key }).lean();
      if (other?.status === "applied") return replay(other as SalePostingDoc, request);
    }
    throw error;
  } finally {
    await session.endSession();
  }
  if (seen) return (seen as SalePostingDoc).status === "applied" ? replay(seen, request) : BUSY;
  const b = built as unknown as Built;
  await record(ctx, b);
  return outcome({ result: { ...b.result, id: String(b.result.id) } }, false);
}

/** Standalone server: written down first, then carried out in steps that are safe to repeat. */
async function stepByStep(ctx: WorkspaceContext, request: SaleRequest, plan: () => Promise<SalePlan | Refusal>): Promise<SaleOutcome> {
  const shopId = ctx.shop.id;
  const claimed = await claim(ctx, request);
  if ("ok" in claimed) return claimed;
  if (claimed.status === "pending") {
    const r = await execute(claimed);
    return r.ok ? replay(claimed, request) : r;
  }
  const release = () => SalePosting.deleteOne({ _id: claimed._id, status: "claimed" });

  let planned: SalePlan | Refusal;
  try {
    planned = await plan();
  } catch (error) {
    await release();
    throw error;
  }
  if (!planned.ok) {
    await release();
    return planned;
  }
  await ensureCounters(shopId, planned);
  const numbers = await reserve(shopId, planned, null);
  const built = planned.build(numbers.map((n) => n.number));
  const posting = (await SalePosting.findOneAndUpdate(
    { _id: claimed._id, status: "claimed" },
    { status: "pending", payload: built.payload, result: { ...built.result, id: String(built.result.id) }, leaseUntil: new Date(Date.now() + LEASE_MS) },
    { returnDocument: "after" },
  ).lean()) as SalePostingDoc | null;
  if (!posting) return BUSY;
  try {
    fault("after-posting");
    const r = await execute(posting);
    if (!r.ok) {
      await giveBack(shopId, planned, numbers);
      return r;
    }
  } catch (error) {
    // Let a retry of the same request pick this up straight away.
    await SalePosting.updateOne({ _id: posting._id, status: "pending" }, { leaseUntil: null }).catch(() => {});
    throw error;
  }
  await record(ctx, built);
  return outcome(posting, false);
}

/** Takes the request key, or reports what the first request with it did. */
async function claim(ctx: WorkspaceContext, request: SaleRequest): Promise<SalePostingDoc | SaleOutcome> {
  const shopId = ctx.shop.id;
  const deadline = Date.now() + 8_000;
  for (;;) {
    try {
      const created = await SalePosting.create({
        shopId,
        key: request.key,
        requestKey: request.requestKey,
        kind: request.kind,
        saleId: request.saleId ?? null,
        status: "claimed",
        actorId: new Types.ObjectId(ctx.userId),
        actorName: request.actorName,
        leaseUntil: new Date(Date.now() + LEASE_MS),
      });
      return created.toObject() as SalePostingDoc;
    } catch (error) {
      if (!isDuplicate(error)) throw error;
    }
    const mine = await SalePosting.findOneAndUpdate(
      { shopId, key: request.key, status: { $ne: "applied" }, $or: [{ leaseUntil: null }, { leaseUntil: { $lt: new Date() } }] },
      { leaseUntil: new Date(Date.now() + LEASE_MS) },
      { returnDocument: "after" },
    ).lean();
    if (mine) return mine as SalePostingDoc;
    const other = await SalePosting.findOne({ shopId, key: request.key }).lean();
    if (other?.status === "applied") return replay(other as SalePostingDoc, request);
    if (Date.now() > deadline) return BUSY;
    await new Promise((r) => setTimeout(r, 120));
  }
}

/** Carries out a posting that has been written down. Safe to run again after any interruption. */
async function execute(posting: SalePostingDoc): Promise<{ ok: true } | Refusal> {
  const p = posting.payload!;
  if (p.stock?.lines.length) {
    const r = await applyStock(stockRequest(posting, p.stock));
    if (!r.ok) {
      if (r.code === "busy") throw new Error("The stock change is still in progress.");
      await SalePosting.deleteOne({ _id: posting._id, status: "pending" });
      return { ok: false, message: r.message, reason: "stock" };
    }
  }
  fault("after-stock");
  await writeRecords(posting, p, null);
  fault("before-applied");
  // The records now hold everything, so the copy in the log is dropped.
  await SalePosting.updateOne({ _id: posting._id }, { status: "applied", payload: null, leaseUntil: null });
  return { ok: true };
}

/** Finishes operations left pending by an interrupted request. Cheap when there is nothing to do. */
export async function resumeSalePostings(shopId: Types.ObjectId) {
  const now = new Date();
  const expired = { shopId, $or: [{ leaseUntil: null }, { leaseUntil: { $lt: now } }] };
  const stuck = await SalePosting.find({ ...expired, status: { $in: ["claimed", "pending"] } }).limit(10).lean();
  for (const p of stuck) {
    if (p.status === "claimed") {
      await SalePosting.deleteOne({ _id: p._id, status: "claimed", $or: expired.$or });
      continue;
    }
    const finish = async () => {
      const mine = await SalePosting.findOneAndUpdate({ _id: p._id, status: "pending", $or: expired.$or }, { leaseUntil: new Date(Date.now() + LEASE_MS) }, { returnDocument: "after" }).lean();
      if (mine) await execute(mine as SalePostingDoc);
    };
    await (p.saleId ? withSaleLock(shopId, p.saleId, finish, 0) : finish()).catch((error) => console.error("[sales] resume failed", String(p._id), error));
  }
}
