import "server-only";
import { Types } from "mongoose";
import { connectDB } from "@/lib/db";
import { VISION } from "@/lib/visual/model";
import { IntelRun, VisualEmbedding } from "@/models/Intelligence";
import { Shop } from "@/models/Shop";
import { ENGINE, NIGHTLY_MS, runForecast, type Trigger } from "./run";

/** The daily round over all shops, and what the platform owner may know of it: numbers only, no shop. */

export type Round = { due: number; done: number; failed: number; left: number };
/**
 * Calculates shops whose forecast is not from tonight, oldest first, until the time
 * is up; the rest wait for the next round or for their next visitor. Shops
 * that never opened Retail intelligence are left alone.
 */
export async function runDue(budgetMs: number, trigger: Extract<Trigger, "schedule" | "script"> = "schedule"): Promise<Round> {
  await connectDB();
  const end = Date.now() + budgetMs;
  const last = await IntelRun.aggregate<{ _id: Types.ObjectId; at: Date }>([{ $match: { status: { $in: ["done", "failed"] } } }, { $group: { _id: "$shopId", at: { $max: "$startedAt" } } }, { $match: { at: { $lt: new Date(Date.now() - NIGHTLY_MS) } } }, { $sort: { at: 1 } }]);
  const open = new Set((await Shop.find({ _id: { $in: last.map((r) => r._id) }, status: "active" }).select("_id").lean()).map((s) => String(s._id)));
  const due = last.filter((r) => open.has(String(r._id)));
  const round: Round = { due: due.length, done: 0, failed: 0, left: due.length };
  for (const { _id } of due) {
    if (Date.now() > end) break;
    const r = await runForecast(_id, trigger).catch(() => ({ ok: false }));
    if (r.ok) round.done++;
    else round.failed++;
    round.left--;
  }
  return round;
}

export async function platformIntel() {
  const since = (days: number) => new Date(Date.now() - days * 864e5);
  const [shops, week, last, pictures, other] = await Promise.all([
    IntelRun.distinct("shopId", { status: "done" }),
    IntelRun.aggregate<{ _id: string; n: number; avg: number; max: number }>([{ $match: { startedAt: { $gte: since(7) }, status: { $in: ["done", "failed"] } } }, { $group: { _id: "$status", n: { $sum: 1 }, avg: { $avg: "$ms" }, max: { $max: "$ms" } } }]),
    IntelRun.findOne({ status: "done" }).sort({ startedAt: -1 }).select("startedAt").lean(),
    VisualEmbedding.countDocuments({ model: VISION.id, status: "ready" }),
    VisualEmbedding.countDocuments({ model: { $ne: VISION.id } }),
  ]);
  const done = week.find((w) => w._id === "done");
  return { engine: ENGINE, shops: shops.length, done: done?.n ?? 0, failed: week.find((w) => w._id === "failed")?.n ?? 0, avgMs: Math.round(done?.avg ?? 0), maxMs: done?.max ?? 0, last: last?.startedAt ?? null, pictures, other };
}
