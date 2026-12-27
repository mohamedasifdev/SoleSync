import "server-only";
import type { Types } from "mongoose";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { AiUsage } from "@/models/Assistant";
import { RateLimit } from "@/models/RateLimit";
import type { EngineResult } from "./engine";
import { aiProvider } from "./provider";
import type { AiProvider } from "./provider/types";
import type { AiSettings } from "./settings";
import type { AiErrorCode } from "./types";

/**
 * How much the assistant may be used, and how much it was. A question is
 * counted before it is sent, in one step in the database, so many at once
 * cannot slip past a limit. All money here is an estimate from published
 * prices: the AI service's own bill is what is charged.
 */

const positive = (v: string | undefined, fallback: number) => (v !== undefined && v.trim() !== "" && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : fallback);
/** For everybody together, set by whoever runs SoleSync. */
export const platformLimits = () => ({ perDay: positive(process.env.AI_DAILY_LIMIT, 2000), monthlyUsd: positive(process.env.AI_MONTHLY_BUDGET_USD, 5) });

const DAY = 864e5;
const utcDay = () => new Date().toISOString().slice(0, 10);
const monthStart = () => new Date(`${utcDay().slice(0, 7)}-01T00:00:00Z`);

async function take(key: string, limit: number, keepDays: number): Promise<boolean> {
  const add = () => RateLimit.findOneAndUpdate({ key }, { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(Date.now() + keepDays * DAY) } }, { upsert: true, returnDocument: "after" });
  // Two first questions at the same moment both try to create the counter; the second finds it.
  const doc = await add().catch(add);
  if (doc.count <= limit) return true;
  await giveBack([key]);
  return false;
}
const giveBack = (keys: string[]) => RateLimit.updateMany({ key: { $in: keys }, count: { $gt: 0 } }, { $inc: { count: -1 } });

const keysFor = (shopId: Types.ObjectId, userId: string, today: string) => ({ user: `ai:user:${shopId}:${userId}:${today}`, shop: `ai:shop:${shopId}:${today.slice(0, 7)}`, platform: `ai:platform:${utcDay()}` });

export async function spentThisMonthMicros() {
  const [row] = await AiUsage.aggregate<{ n: number }>([{ $match: { createdAt: { $gte: monthStart() } } }, { $group: { _id: null, n: { $sum: "$costMicros" } } }]);
  return row?.n ?? 0;
}

/** Set aside for a question still being answered, whose real use is not known yet. */
const RUNNING_UNITS = 200;
/** Of a free allowance that starts again at 00:00 UTC, by all shops together. */
export async function freeUsedToday() {
  const [row] = await AiUsage.aggregate<{ n: number }>([
    { $match: { createdAt: { $gte: new Date(`${utcDay()}T00:00:00Z`) } } },
    { $group: { _id: null, n: { $sum: { $cond: [{ $and: [{ $eq: ["$outcome", "running"] }, { $gte: ["$createdAt", new Date(Date.now() - 180_000)] }] }, RUNNING_UNITS, "$units"] } } } },
  ]);
  return row?.n ?? 0;
}

/** Counts one question, or says which limit is reached. today: the shop's own date. */
export async function reserve(ctx: WorkspaceContext, settings: AiSettings, provider: AiProvider, today: string): Promise<{ ok: true; release: () => Promise<unknown> } | { ok: false; code: AiErrorCode }> {
  const limits = platformLimits();
  if (provider.free && (await freeUsedToday()) >= provider.free.dailyUnits) return { ok: false, code: "free_limit" };
  if (!provider.free && (await spentThisMonthMicros()) >= limits.monthlyUsd * 1e6) return { ok: false, code: "platform_limit" };
  const k = keysFor(ctx.shop.id, ctx.userId, today);
  if (!(await take(k.user, settings.dailyPerPerson, 3))) return { ok: false, code: "user_limit" };
  if (!(await take(k.shop, settings.monthlyPerShop, 40))) {
    await giveBack([k.user]);
    return { ok: false, code: "shop_limit" };
  }
  if (!(await take(k.platform, limits.perDay, 3))) {
    await giveBack([k.user, k.shop]);
    return { ok: false, code: "platform_limit" };
  }
  return { ok: true, release: () => giveBack([k.user, k.shop, k.platform]) };
}

/** Failures that are nobody's fault here: the question is not counted. */
export const NOT_COUNTED: readonly string[] = ["not_configured", "invalid_key", "unavailable", "rate_limited", "quota", "free_limit", "timeout", "bad_response", "failed"] satisfies AiErrorCode[];

export const startUsage = (ctx: WorkspaceContext, provider: AiProvider, today: string) => AiUsage.create({ shopId: ctx.shop.id, userId: ctx.userId, role: ctx.role, date: today, provider: provider.id, model: provider.model, outcome: "running" });
export const endUsage = (id: Types.ObjectId, outcome: string, u: EngineResult["usage"] | null, ms: number) =>
  AiUsage.updateOne({ _id: id }, { outcome, ms, ...(u ? { inputTokens: u.input, cachedTokens: u.cached, outputTokens: u.output, requests: u.requests, lookups: u.lookups, costMicros: u.costMicros, units: u.units } : {}) });

export async function questionsLeft(ctx: WorkspaceContext, settings: AiSettings, today: string) {
  const k = keysFor(ctx.shop.id, ctx.userId, today);
  const docs = await RateLimit.find({ key: { $in: [k.user, k.shop] } }).lean();
  const used = (key: string) => docs.find((d) => d.key === key)?.count ?? 0;
  return Math.max(0, Math.min(settings.dailyPerPerson - used(k.user), settings.monthlyPerShop - used(k.shop)));
}

// --- What was used -------------------------------------------------------------------------

export type UsageSum = { questions: number; answered: number; stopped: number; failed: number; requests: number; lookups: number; inputTokens: number; cachedTokens: number; outputTokens: number; costMicros: number; unpriced: number; averageMs: number };
const SUMS = {
  questions: { $sum: 1 },
  answered: { $sum: { $cond: [{ $eq: ["$outcome", "answered"] }, 1, 0] } },
  stopped: { $sum: { $cond: [{ $eq: ["$outcome", "stopped"] }, 1, 0] } },
  requests: { $sum: "$requests" },
  lookups: { $sum: "$lookups" },
  inputTokens: { $sum: "$inputTokens" },
  cachedTokens: { $sum: "$cachedTokens" },
  outputTokens: { $sum: "$outputTokens" },
  costMicros: { $sum: "$costMicros" },
  unpriced: { $sum: { $cond: [{ $eq: ["$costMicros", null] }, 1, 0] } },
  averageMs: { $avg: "$ms" },
};
const NONE: UsageSum = { questions: 0, answered: 0, stopped: 0, failed: 0, requests: 0, lookups: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0, costMicros: 0, unpriced: 0, averageMs: 0 };
const summed = (r: (Omit<UsageSum, "failed"> & { _id: unknown }) | undefined): UsageSum => {
  if (!r) return NONE;
  const { _id, ...x } = r;
  void _id;
  return { ...x, averageMs: Math.round(x.averageMs), failed: x.questions - x.answered - x.stopped };
};

/** For the owner: this month at the shop, by day and by role. No names and no words of any question. */
export async function shopUsage(ctx: WorkspaceContext, today: string) {
  const match = { shopId: ctx.shop.id, date: { $gte: `${today.slice(0, 7)}-01`, $lte: today }, outcome: { $ne: "running" } };
  const [total, days, roles] = await Promise.all([
    AiUsage.aggregate([{ $match: match }, { $group: { _id: null, ...SUMS } }]),
    AiUsage.aggregate<{ _id: string; n: number }>([{ $match: match }, { $group: { _id: "$date", n: { $sum: 1 } } }]),
    AiUsage.aggregate<{ _id: string; n: number; people: Types.ObjectId[] }>([{ $match: match }, { $group: { _id: "$role", n: { $sum: 1 }, people: { $addToSet: "$userId" } } }, { $sort: { n: -1 } }]),
  ]);
  const dates = Array.from({ length: Number(today.slice(8)) }, (_, i) => `${today.slice(0, 8)}${String(i + 1).padStart(2, "0")}`);
  return { total: summed(total[0]), days: dates.map((d) => ({ date: d, questions: days.find((x) => x._id === d)?.n ?? 0 })), roles: roles.map((r) => ({ role: r._id, questions: r.n, people: r.people.length })) };
}

/** For the super admin: the service as a whole. Counts only: no shop, no person, no conversation. */
export async function platformUsage() {
  const provider = aiProvider();
  const since = monthStart();
  const [total, shops, errors, last, freeUsed] = await Promise.all([
    AiUsage.aggregate([{ $match: { createdAt: { $gte: since }, outcome: { $ne: "running" } } }, { $group: { _id: null, ...SUMS } }]),
    AiUsage.distinct("shopId", { createdAt: { $gte: since } }),
    AiUsage.aggregate<{ _id: string; n: number }>([{ $match: { createdAt: { $gte: new Date(Date.now() - DAY) }, outcome: { $nin: ["running", "answered", "stopped"] } } }, { $group: { _id: "$outcome", n: { $sum: 1 } } }, { $sort: { n: -1 } }]),
    AiUsage.findOne({ outcome: "answered" }).sort({ createdAt: -1 }).select("createdAt").lean(),
    provider?.free ? freeUsedToday() : 0,
  ]);
  return { configured: Boolean(provider), company: provider?.company ?? "", model: provider?.model ?? "", total: summed(total[0]), shops: shops.length, errors: errors.map((e) => ({ code: e._id, n: e.n })), lastAnswer: last?.createdAt.toISOString() ?? null, limits: platformLimits(), free: provider?.free ? { used: freeUsed, daily: provider.free.dailyUnits } : null };
}
