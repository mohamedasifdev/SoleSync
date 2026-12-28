import "server-only";
import { Types } from "mongoose";
import { addDays } from "@/lib/purchases/constants";
import { IntelForecast, IntelRun, type IntelForecastDoc, type IntelRunDoc, type RunCheck } from "@/models/Intelligence";
import { Sale, SalesReturn } from "@/models/Sales";
import { raiseAlerts } from "./alerts";
import { loadDataset } from "./data";
import { forecast, type GroupOut, type Item, type Level, type State } from "./engine";

/**
 * One calculation for one shop: read, test, forecast, store, raise alerts.
 * It runs when someone presses the button, at the first visit of a day, from
 * the daily schedule or from a script, and never while a page is being shown.
 * A failed one leaves the earlier forecast in place, with its date.
 */

/** Raised whenever the arithmetic changes, so that old results can be told apart. */
export const ENGINE = "1";
const LEASE_MS = 10 * 60_000;
/** A forecast from yesterday morning is old by this morning. */
export const FRESH_MS = 20 * 3_600_000;
/** The nightly round also renews one made yesterday afternoon. */
export const NIGHTLY_MS = 6 * 3_600_000;

export type Trigger = IntelRunDoc["trigger"];
export type RunOutcome = { ok: boolean; code: "done" | "busy" | "failed" | "fresh"; message: string; runId?: string };

export const latestRun = (shopId: Types.ObjectId) => IntelRun.findOne({ shopId, status: "done" }).sort({ startedAt: -1 }).lean();
export const runningNow = (shopId: Types.ObjectId) => IntelRun.findOne({ shopId, status: "running", leaseUntil: { $gt: new Date() } }).lean();

export async function runForecast(shopId: Types.ObjectId, trigger: Trigger, who: { id: string; name: string } | null = null): Promise<RunOutcome> {
  const startedAt = new Date();
  // One that stopped half-way (a restart, a time limit) gives up its place.
  await IntelRun.updateMany({ shopId, status: "running", leaseUntil: { $lte: startedAt } }, { $set: { status: "failed", finishedAt: startedAt, error: "stopped" } });
  if (trigger === "visit" || trigger === "schedule") {
    const last = await latestRun(shopId);
    if (last && startedAt.getTime() - last.startedAt.getTime() < (trigger === "visit" ? FRESH_MS : NIGHTLY_MS)) return { ok: true, code: "fresh", message: "The forecast is from today already." };
  }
  let run: { _id: Types.ObjectId };
  try {
    run = await IntelRun.create({ shopId, status: "running", trigger, by: who ? new Types.ObjectId(who.id) : null, byName: who?.name ?? "", engine: ENGINE, startedAt, cutoff: startedAt, leaseUntil: new Date(startedAt.getTime() + LEASE_MS) });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return { ok: false, code: "busy", message: "A calculation is running already. It takes a few seconds." };
    throw error;
  }
  try {
    const { data, facts, counts, from, to, cutoff } = await loadDataset({ id: shopId });
    const f = forecast(data);
    const doc = (level: IntelForecastDoc["level"], x: Item & { weekly: number[] }, more: Partial<IntelForecastDoc> = {}) => ({ ...x, shopId, runId: run._id, level, cells: [], facts: [], group: (level === "product" ? (x.sold[1] / Math.min(91, Math.max(1, x.days)) >= 0.2 ? "steady" : "sparse") : level) as Level, ...more });
    const docs = [
      doc("shop", f.shop),
      ...f.branches.map((b: GroupOut) => doc("branch", b)),
      ...f.categories.map((c) => doc("category", { ...c, key: c.key || "none" })),
      ...f.products.map((p) => doc("product", p, { cells: p.cells, facts: facts.get(p.key) ?? [] })),
    ];
    for (let i = 0; i < docs.length; i += 500) await IntelForecast.insertMany(docs.slice(i, i + 500), { ordered: false, lean: true });
    const states = { evaluated: 0, forecast: 0, basic: 0, none: 0 } as Record<State, number>;
    for (const p of f.products) states[p.state]++;
    const done = {
      status: "done" as const, finishedAt: new Date(), ms: Date.now() - startedAt.getTime(), from, to, cutoff, counts, states,
      tests: f.tests, spreads: f.spreads, tried: f.tried, events: f.events, replays: f.replays, share: f.share, next7: f.shop.ranges[0] ?? null, check: await lookBack(shopId, to),
    };
    // Only a run that still holds its place may finish: a newer one may have taken over.
    const kept = await IntelRun.findOneAndUpdate({ _id: run._id, status: "running" }, { $set: done }, { returnDocument: "after" }).lean();
    if (!kept) {
      await IntelForecast.deleteMany({ runId: run._id });
      return { ok: false, code: "failed", message: "The calculation took too long and was stopped. Try again." };
    }
    await raiseAlerts(kept).catch((error) => console.error("[intelligence] alerts were not updated", error));
    // The newest result and the one before it are kept whole; of older ones only the summary stays.
    const keep = await IntelRun.find({ shopId, status: "done" }).sort({ startedAt: -1 }).limit(2).select("_id").lean();
    await IntelForecast.deleteMany({ shopId, runId: { $nin: keep.map((r) => r._id) } });
    return { ok: true, code: "done", message: "The forecast is up to date.", runId: String(run._id) };
  } catch (error) {
    console.error("[intelligence] calculation failed", error);
    await IntelForecast.deleteMany({ runId: run._id }).catch(() => undefined);
    await IntelRun.updateOne({ _id: run._id }, { $set: { status: "failed", finishedAt: new Date(), ms: Date.now() - startedAt.getTime(), error: "error" } }).catch(() => undefined);
    return { ok: false, code: "failed", message: "The forecast could not be calculated. The earlier one stays in place. Try again later." };
  }
}

/** Takes an earlier forecast whose seven days are over and counts what was really sold in them. */
async function lookBack(shopId: Types.ObjectId, to: string): Promise<RunCheck | null> {
  const old = await IntelRun.findOne({ shopId, status: "done", to: { $lte: addDays(to, -7), $gte: addDays(to, -28) } }).sort({ to: -1 }).lean();
  if (!old?.next7) return null;
  const from = addDays(old.to, 1);
  const end = addDays(old.to, 7);
  return { runAt: old.startedAt, from, to: end, ...old.next7, real: await demandBetween(shopId, from, end) };
}

/** Pairs customers kept asking for between two days: billed, less cancelled and exchanged. */
export async function demandBetween(shopId: Types.ObjectId, from: string, to: string) {
  const add = [{ $unwind: "$lines" }, { $group: { _id: null, n: { $sum: "$lines.quantity" } } }];
  const [sold, undone] = await Promise.all([
    Sale.aggregate<{ n: number }>([{ $match: { shopId, date: { $gte: from, $lte: to } } }, ...add]),
    SalesReturn.aggregate<{ n: number }>([{ $match: { shopId, kind: { $in: ["exchange", "cancellation"] }, saleDate: { $gte: from, $lte: to } } }, ...add]),
  ]);
  return (sold[0]?.n ?? 0) - (undone[0]?.n ?? 0);
}

/** Bills and returns of the days a forecast rests on that were recorded only after it, such as offline bills. */
export async function lateRecords(shopId: Types.ObjectId, run: Pick<IntelRunDoc, "cutoff" | "to">) {
  const late = { shopId, date: { $gte: addDays(run.to, -60), $lte: run.to }, createdAt: { $gt: run.cutoff } };
  const [bills, returns] = await Promise.all([Sale.countDocuments(late), SalesReturn.countDocuments(late)]);
  return bills + returns;
}
