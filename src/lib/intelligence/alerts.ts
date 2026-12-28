import "server-only";
import { Types } from "mongoose";
import { formatDate } from "@/lib/purchases/constants";
import { ROLE_PERMISSIONS, roleSeesAllBranches } from "@/lib/rbac/permissions";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { Branch } from "@/models/Branch";
import { IntelAlert, type AlertStatus, type AlertType, type IntelAlertDoc, type IntelRunDoc } from "@/models/Intelligence";
import { Shop } from "@/models/Shop";
import { loadPlan, type Plan } from "./plan";
import { cellName } from "./views";

/**
 * Points to look at, raised once after each calculation. One product at one
 * branch is one alert however many sizes it concerns, the same point is never
 * raised twice, and what is no longer true disappears by itself. They stay
 * inside SoleSync: nothing is sent to anyone.
 */

export const ALERT_LABELS: Record<AlertType, string> = {
  shortage: "Running out",
  reorder: "Time to order",
  excess: "Too much stock",
  dead: "Not selling",
  rise: "Demand rising",
  fall: "Demand falling",
  returns: "Unusual returns",
  size_gap: "Best sizes missing",
  imbalance: "Move between branches",
};
export const BASIS_LABELS: Record<IntelAlertDoc["basis"], string> = { forecast: "From the forecast", rule: "Fixed rule", count: "Counted from records" };
/** Most of one kind at a time; the pages list everything. */
const PER_TYPE = 40;
/** A dismissed point may come back after this long, or at once when it has become worse. */
const QUIET_DAYS = 45;
const AGAIN_DAYS = 3;

type Draft = Pick<IntelAlertDoc, "key" | "type" | "severity" | "title" | "why" | "action" | "period" | "basis" | "method"> & { productId: string | null; branchId: string | null; weight: number };

export const sizeText = cellName;
const n = (x: number) => Math.round(x).toLocaleString("en-IN");
const listed = (l: string[], max = 3) => (l.length > max ? `${l.slice(0, max).join(", ")} and ${l.length - max} more` : l.join(l.length === 2 ? " and " : ", "));
const pairs = (x: number) => `${n(x)} ${Math.round(x) === 1 ? "pair" : "pairs"}`;

export function draftAlerts(plan: Plan): Draft[] {
  const out: Draft[] = [];
  const nameOf = new Map(plan.branches.map((b) => [b.id, b.name]));
  const next30 = `Next 30 days from ${formatDate(plan.today)}`;
  for (const p of plan.products) {
    const add = (type: AlertType, branchId: string | null, x: Omit<Draft, "key" | "type" | "productId" | "branchId" | "method">) =>
      out.push({ ...x, key: `${type}|${p.id}|${branchId ?? "all"}`, type, productId: p.id, branchId, method: x.basis === "forecast" ? p.source : "" });
    const what = `${p.name} (${p.article})`;
    for (const b of plan.branches) {
      const cells = p.cells.filter((c) => c.b === b.id);
      const wanted = cells.filter((c) => c.perDay * 30 >= plan.settings.minDemand);
      const due = wanted.filter((c) => c.advice.buy > 0);
      if (!due.length) continue;
      const demand = wanted.reduce((t, c) => t + c.perDay, 0);
      const buy = due.reduce((t, c) => t + c.advice.buy, 0);
      const empty = wanted.filter((c) => c.advice.risk === "out");
      const soon = wanted.filter((c) => c.advice.risk === "high");
      const gap = empty.reduce((t, c) => t + c.perDay, 0) / demand;
      const have = cells.reduce((t, c) => t + c.advice.have, 0);
      const weight = demand;
      if (gap >= 0.4 && have >= 5)
        add("size_gap", b.id, { severity: gap >= 0.6 ? "high" : "medium", weight, basis: "forecast", period: next30, title: `${what}: best-selling sizes are finished at ${b.name}`, why: `${listed(empty.map((c) => sizeText(p, c)))} ${empty.length === 1 ? "is" : "are"} out of stock. About ${Math.round(gap * 100)}% of the expected demand is for ${empty.length === 1 ? "it" : "them"}, while ${pairs(have)} of other sizes remain.`, action: `Order ${pairs(buy)}, or move them from another branch.` });
      else if (empty.length || soon.length)
        add("shortage", b.id, { severity: demand * 30 >= 4 && (empty.length > 0 || soon.length > 1) ? "high" : "medium", weight, basis: "forecast", period: next30, title: `${what} is running out at ${b.name}`, why: [empty.length ? `${listed(empty.map((c) => sizeText(p, c)))} finished.` : "", soon.length ? `${listed(soon.map((c) => `${sizeText(p, c)} lasts about ${c.advice.lasts} ${c.advice.lasts === 1 ? "day" : "days"}`))}, and a delivery takes ${p.lead.days}.` : ""].filter(Boolean).join(" "), action: `Order ${pairs(buy)} now.` });
      else add("reorder", b.id, { severity: "low", weight, basis: "forecast", period: next30, title: `Time to order ${what} for ${b.name}`, why: `${listed(due.map((c) => sizeText(p, c)))} ${due.length === 1 ? "has" : "have"} reached the point where an order placed today arrives before the stock ends.`, action: `Order ${pairs(buy)}.` });
    }
    if (p.risk.level === "dead" || p.risk.level === "slow")
      add("dead", null, { severity: p.risk.level === "dead" ? (p.stock >= 10 ? "high" : "medium") : "low", weight: p.stock, basis: "rule", period: `As of ${formatDate(plan.today)}`, title: p.risk.level === "dead" ? `${what} may be dead stock` : `${what} is selling slowly`, why: `${pairs(p.stock)} in stock. ${p.risk.reasons.filter((r) => r.points > 0).slice(0, 2).map((r) => r.text).join(". ")}.`, action: `${p.risk.actions[0]}.` });
    else if (p.excess && p.state !== "none") add("excess", null, { severity: p.excess >= 30 ? "medium" : "low", weight: p.excess, basis: "forecast", period: `Next ${plan.limits.overstockDays} days`, title: `More ${what} than will sell soon`, why: `${pairs(p.stock)} in stock${p.incoming ? ` and ${p.incoming} on order` : ""}; about ${n(p.excess)} more than ${plan.limits.overstockDays} days of expected sales.`, action: "Hold off on reordering." });
    if (p.change !== null && Math.abs(p.change) >= 0.4) {
      const before = Math.round(((p.sold91 - p.sold28) * 28) / 63);
      const facts = { weight: p.sold91, basis: "count" as const, period: "Last 4 weeks against the 9 before", why: `${pairs(p.sold28)} sold in 4 weeks. In the 9 weeks before, about ${before} sold in the same time.` };
      if (p.change > 0) add("rise", null, { ...facts, severity: "medium", title: `More people are buying ${what}`, action: p.buy ? `Order ${pairs(p.buy)}, and look at it again next week.` : "Check that the sizes that sell most stay in stock." });
      else add("fall", null, { ...facts, severity: "low", title: `${what} is losing pace`, action: "Buy fewer pairs next time." });
    }
    if (p.returns.high) add("returns", null, { severity: "medium", weight: p.returns.back, basis: "count", period: "Last 12 months", title: `${what} comes back more often than usual`, why: `${p.returns.back} of ${p.returns.sold} pairs were returned (${Math.round(p.returns.rate! * 100)}%). The shop's usual rate is ${Math.round(plan.shopReturnRate * 100)}%.`, action: "Look at the reasons given, and at size or quality with the supplier." });
    if (p.moves.length) {
      const q = p.moves.reduce((t, m) => t + m.quantity, 0);
      add("imbalance", null, { severity: "medium", weight: q, basis: "forecast", period: next30, title: `${what} is at the wrong branch`, why: `${listed(p.moves.map((m) => `${m.quantity} of ${sizeText(p, m)} at ${nameOf.get(m.from)} for ${nameOf.get(m.to)}`))}.`, action: `Consider moving ${pairs(q)}.` });
    }
  }
  const rank = { high: 0, medium: 1, low: 2 };
  const count = new Map<string, number>();
  return out
    .sort((a, b) => rank[a.severity] - rank[b.severity] || b.weight - a.weight)
    .filter((x) => {
      const c = (count.get(x.type) ?? 0) + 1;
      count.set(x.type, c);
      return c <= PER_TYPE;
    });
}

/** The whole shop as its owner sees it. Only for work the server does by itself; it is never given to a person. */
export async function shopView(shopId: Types.ObjectId): Promise<WorkspaceContext> {
  const [shop, branches] = await Promise.all([Shop.findById(shopId).select("slug shopCode branding").lean(), Branch.find({ shopId }).select("name code isMain status").lean()]);
  return {
    userId: "",
    shop: { id: shopId, slug: shop?.slug ?? "", shopCode: shop?.shopCode ?? "", displayName: shop?.branding?.displayName ?? "", accentColor: "", logoUrl: null },
    membershipId: shopId,
    role: "owner",
    permissions: new Set(ROLE_PERMISSIONS.owner),
    branches: branches.map((b) => ({ id: String(b._id), name: b.name, code: b.code, isMain: Boolean(b.isMain), status: b.status === "inactive" ? "inactive" : "active" })),
    currentBranch: null,
  };
}

const severity = { low: 0, medium: 1, high: 2 };
export async function raiseAlerts(run: IntelRunDoc) {
  const plan = await loadPlan(await shopView(run.shopId));
  const drafts = draftAlerts(plan);
  const now = new Date();
  const old = new Map((await IntelAlert.find({ shopId: run.shopId }).lean()).map((a) => [a.key, a]));
  const ago = (d: Date | null) => (d ? (now.getTime() - d.getTime()) / 864e5 : Infinity);
  await IntelAlert.bulkWrite(
    drafts.map(({ weight, productId, branchId, ...d }) => {
      void weight; // Only for the order and the cut above.
      const was = old.get(d.key);
      const worse = was && severity[d.severity] > severity[was.severity];
      const reopen = !was || was.status === "cleared" || (was.status === "resolved" && ago(was.statusAt) >= AGAIN_DAYS) || (was.status === "dismissed" && (worse || ago(was.statusAt) >= QUIET_DAYS));
      const refs = { productId: productId ? new Types.ObjectId(productId) : null, branchId: branchId ? new Types.ObjectId(branchId) : null };
      return { updateOne: { filter: { shopId: run.shopId, key: d.key }, update: { $set: { ...d, ...refs, dataAsOf: run.cutoff, lastSeen: now, ...(reopen ? { status: "open" as const, statusBy: "", statusAt: null, firstSeen: now } : {}) } }, upsert: true } };
    }),
    { ordered: false },
  );
  await IntelAlert.updateMany({ shopId: run.shopId, status: { $in: ["open", "acknowledged"] }, key: { $nin: drafts.map((d) => d.key) } }, { $set: { status: "cleared", statusBy: "", statusAt: now } });
}

// --- For people ---------------------------------------------------------------------------

/** Alerts of the member's branches. Those about the whole shop hold every branch's figures, so only who sees them all gets them. */
const visible = (ctx: WorkspaceContext) => (roleSeesAllBranches(ctx.role) ? { shopId: ctx.shop.id } : { shopId: ctx.shop.id, branchId: { $in: ctx.branches.map((b) => new Types.ObjectId(b.id)) } });

export type AlertView = { id: string; type: AlertType; severity: "high" | "medium" | "low"; title: string; why: string; action: string; period: string; basis: IntelAlertDoc["basis"]; method: string; status: AlertStatus; statusBy: string; branch: string; productId: string | null; dataAsOf: string; firstSeen: string };
export const ALERTS_PAGE = 30;
export async function listAlerts(ctx: WorkspaceContext, f: { type?: string; status?: string; branch?: string; page?: number; limit?: number } = {}) {
  const limit = f.limit ?? ALERTS_PAGE;
  const status: AlertStatus = f.status === "acknowledged" || f.status === "dismissed" || f.status === "resolved" ? f.status : "open";
  const branch = ctx.branches.find((b) => b.id === f.branch);
  const match = { ...visible(ctx), ...(branch ? { branchId: new Types.ObjectId(branch.id) } : {}) };
  const where = { ...match, status, ...(f.type && f.type in ALERT_LABELS ? { type: f.type as AlertType } : {}) };
  const [rows, total, counts] = await Promise.all([
    IntelAlert.aggregate<IntelAlertDoc>([{ $match: where }, { $addFields: { rank: { $indexOfArray: [["high", "medium", "low"], "$severity"] } } }, { $sort: { rank: 1, firstSeen: -1, _id: 1 } }, { $skip: Math.max(0, (f.page ?? 1) - 1) * limit }, { $limit: limit }]),
    IntelAlert.countDocuments(where),
    IntelAlert.aggregate<{ _id: AlertType; n: number; high: number }>([{ $match: { ...match, status: "open" } }, { $group: { _id: "$type", n: { $sum: 1 }, high: { $sum: { $cond: [{ $eq: ["$severity", "high"] }, 1, 0] } } } }]),
  ]);
  const names = new Map(ctx.branches.map((b) => [b.id, b.name]));
  return {
    status,
    total,
    pages: Math.max(1, Math.ceil(total / limit)),
    open: counts.reduce((t, c) => t + c.n, 0),
    high: counts.reduce((t, c) => t + c.high, 0),
    counts: Object.fromEntries(counts.map((c) => [c._id, c.n])) as Partial<Record<AlertType, number>>,
    items: rows.map((a): AlertView => ({ id: String(a._id), type: a.type, severity: a.severity, title: a.title, why: a.why, action: a.action, period: a.period, basis: a.basis, method: a.method, status: a.status, statusBy: a.statusBy, branch: a.branchId ? (names.get(String(a.branchId)) ?? "") : "All branches", productId: a.productId ? String(a.productId) : null, dataAsOf: a.dataAsOf.toISOString(), firstSeen: a.firstSeen.toISOString() })),
  };
}

export async function setAlert(ctx: WorkspaceContext, id: string, status: "open" | "acknowledged" | "dismissed" | "resolved", by: string) {
  const r = await IntelAlert.updateOne({ ...visible(ctx), _id: new Types.ObjectId(id), status: { $ne: "cleared" } }, { $set: { status, statusBy: status === "open" ? "" : by, statusAt: status === "open" ? null : new Date() } });
  return r.matchedCount ? { ok: true, message: { open: "The alert is open again.", acknowledged: "Marked as seen.", dismissed: "Dismissed. It comes back only if it gets worse.", resolved: "Marked as done." }[status] } : { ok: false, message: "This alert is no longer there." };
}
