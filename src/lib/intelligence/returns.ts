import "server-only";
import { Types } from "mongoose";
import { compareSizes, normalizeKey } from "@/lib/inventory/constants";
import { addDays, todayIn } from "@/lib/purchases/constants";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { RETURN_REASONS } from "@/lib/sales/constants";
import { Product } from "@/models/Product";
import { Sale, SalesReturn } from "@/models/Sales";
import { Shop } from "@/models/Shop";
import { unusual } from "./decisions";

/**
 * What came back over a year, and why. Counted from the records, never
 * predicted: a shop has far too few returns of one product to train on. Looks
 * at products, sizes and branches only; no customer is read, compared or named.
 */

export type ReturnsQuery = { branch?: string; category?: string; brand?: string; product?: string };
export type ProductReturns = {
  id: string; name: string; article: string; image: string | null; sizeSystem: string;
  sold: number; returned: number; exchanged: number; rate: number;
  high: boolean;
  /** Pairs by reason given, exchanges included. */
  size: number; colour: number; quality: number; other: number;
  /** Size exchanges: how many went up or down. */
  up: number; down: number;
  /** What the exchanges suggest, only when enough of them agree. */
  fit: "small" | "large" | null;
};
export type ReturnsView = {
  from: string; to: string; branchLabel: string;
  sold: number; returned: number; exchanged: number; rate: number | null;
  reasons: { label: string; pairs: number }[];
  branches: { id: string; name: string; sold: number; back: number; rate: number | null; high: boolean }[];
  products: ProductReturns[];
  swaps: { from: string; to: string; system: string; pairs: number }[];
};

const isId = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{24}$/i.test(v);
const oid = (s: string) => new Types.ObjectId(s);
/** Exchanges that must agree before a fit is suggested. */
const FIT_CASES = 4;

export async function loadReturns(ctx: WorkspaceContext, q: ReturnsQuery = {}): Promise<ReturnsView> {
  const shopId = ctx.shop.id;
  const shop = await Shop.findById(shopId).select("preferences.timezone").lean();
  const to = todayIn(shop?.preferences?.timezone || "Asia/Kolkata");
  const from = addDays(to, -364);
  const mine = ctx.branches.filter((b) => b.status === "active");
  const branch = mine.find((b) => b.id === q.branch);
  const seen = branch ? [branch] : mine;
  const branchIds = seen.map((b) => oid(b.id));
  const filter: Record<string, unknown> = { shopId };
  if (isId(q.category)) filter.$or = [{ categoryId: oid(q.category) }, { subcategoryId: oid(q.category) }];
  if (isId(q.brand)) filter.brandId = oid(q.brand);
  if (isId(q.product)) filter._id = oid(q.product);
  const products = await Product.find(filter).select("name articleNumber images sizeSystem").limit(5000).lean();
  const byId = new Map(products.map((p) => [String(p._id), p]));
  const narrow = Object.keys(filter).length > 1;
  const only = narrow ? [{ $match: { "lines.productId": { $in: products.map((p) => p._id) } } }] : [];
  // A cancelled bill was no sale: neither sold nor brought back.
  const inTime = { shopId, branchId: { $in: branchIds }, date: { $gte: from, $lte: to } };
  type Back = { p: Types.ObjectId; b: Types.ObjectId; kind: "return" | "exchange"; reason: string; condition: string; size: string; q: number; taken: { p: Types.ObjectId; size: string }[] };
  const [sold, back] = await Promise.all([
    Sale.aggregate<{ _id: { p: Types.ObjectId; b: Types.ObjectId }; q: number }>([{ $match: { ...inTime, status: { $ne: "cancelled" } } }, { $unwind: "$lines" }, ...only, { $group: { _id: { p: "$lines.productId", b: "$branchId" }, q: { $sum: "$lines.quantity" } } }]),
    SalesReturn.aggregate<Back>([
      { $match: { ...inTime, kind: { $in: ["return", "exchange"] } } },
      { $lookup: { from: Sale.collection.name, localField: "exchange.saleId", foreignField: "_id", pipeline: [{ $project: { "lines.productId": 1, "lines.size": 1 } }], as: "next" } },
      { $unwind: "$lines" },
      ...only,
      { $project: { p: "$lines.productId", b: "$branchId", kind: 1, reason: "$lines.reason", condition: "$lines.condition", size: "$lines.size", q: "$lines.quantity", taken: { $map: { input: { $ifNull: [{ $first: "$next.lines" }, []] }, as: "l", in: { p: "$$l.productId", size: "$$l.size" } } } } },
    ]),
  ]);

  const rows = new Map<string, ProductReturns>();
  const row = (id: string) => {
    const p = byId.get(id);
    if (!p) return null;
    let r = rows.get(id);
    if (!r) rows.set(id, (r = { id, name: p.name, article: p.articleNumber, image: p.images?.[0]?.url ?? null, sizeSystem: p.sizeSystem, sold: 0, returned: 0, exchanged: 0, rate: 0, high: false, size: 0, colour: 0, quality: 0, other: 0, up: 0, down: 0, fit: null }));
    return r;
  };
  const perBranch = new Map(seen.map((b) => [b.id, { sold: 0, back: 0 }]));
  const total = { sold: 0, returned: 0, exchanged: 0 };
  for (const s of sold) {
    if (narrow && !byId.has(String(s._id.p))) continue;
    total.sold += s.q;
    perBranch.get(String(s._id.b))!.sold += s.q;
    const r = row(String(s._id.p));
    if (r) r.sold += s.q;
  }
  const reasons = new Map<string, number>();
  const swaps = new Map<string, { from: string; to: string; system: string; pairs: number }>();
  for (const b of back) {
    total[b.kind === "return" ? "returned" : "exchanged"] += b.q;
    perBranch.get(String(b.b))!.back += b.q;
    reasons.set(b.reason, (reasons.get(b.reason) ?? 0) + b.q);
    const r = row(String(b.p));
    if (!r) continue;
    r[b.kind === "return" ? "returned" : "exchanged"] += b.q;
    const bad = ["damaged", "defective"];
    if (bad.includes(b.reason) || (b.reason !== "size" && b.reason !== "colour" && bad.includes(b.condition))) r.quality += b.q;
    else if (b.reason === "size" || b.reason === "colour") r[b.reason] += b.q;
    else r.other += b.q;
    // The same shoe taken in one other size tells which way the size was wrong.
    const other = b.taken.filter((t) => String(t.p) === String(b.p));
    if (b.kind === "exchange" && other.length === 1 && normalizeKey(other[0].size) !== normalizeKey(b.size)) {
      if (compareSizes(other[0].size, b.size) > 0) r.up += b.q;
      else r.down += b.q;
      const k = `${r.sizeSystem}|${b.size}|${other[0].size}`;
      const was = swaps.get(k) ?? { from: b.size, to: other[0].size, system: r.sizeSystem, pairs: 0 };
      was.pairs += b.q;
      swaps.set(k, was);
    }
  }
  const rate = (r: { sold: number }, n: number) => (r.sold ? n / r.sold : null);
  const usual = rate(total, total.returned + total.exchanged) ?? 0;
  for (const r of rows.values()) {
    const n = r.returned + r.exchanged;
    r.rate = r.sold ? n / r.sold : 0;
    r.high = unusual(n, r.sold, usual);
    const cases = r.up + r.down;
    if (cases >= FIT_CASES && Math.max(r.up, r.down) / cases >= 0.75) r.fit = r.up > r.down ? "small" : "large";
  }
  return {
    from,
    to,
    branchLabel: branch ? branch.name : seen.length === 1 ? seen[0].name : ctx.role === "owner" ? "All branches" : "Your branches",
    ...total,
    rate: rate(total, total.returned + total.exchanged),
    reasons: RETURN_REASONS.map((r) => ({ label: r.label, pairs: reasons.get(r.value) ?? 0 })).filter((r) => r.pairs).sort((a, b) => b.pairs - a.pairs),
    branches: seen.map((b) => {
      const x = perBranch.get(b.id)!;
      return { id: b.id, name: b.name, ...x, rate: rate(x, x.back), high: unusual(x.back, x.sold, usual) };
    }),
    products: [...rows.values()].filter((r) => r.returned + r.exchanged > 0).sort((a, b) => Number(b.high) - Number(a.high) || b.returned + b.exchanged - a.returned - a.exchanged),
    swaps: [...swaps.values()].sort((a, b) => b.pairs - a.pairs),
  };
}
