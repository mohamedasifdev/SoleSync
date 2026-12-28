import "server-only";
import { Types } from "mongoose";
import { roleSeesAllBranches } from "@/lib/rbac/permissions";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import { addDays, todayIn } from "@/lib/purchases/constants";
import { analyticsOf, type AnalyticsSettings } from "@/lib/reports/settings";
import { billingSetup, unitCosts } from "@/lib/sales/common";
import { Brand } from "@/models/Brand";
import { Category } from "@/models/Category";
import { IntelForecast, type IntelForecastDoc, type IntelRunDoc } from "@/models/Intelligence";
import { Inventory } from "@/models/Inventory";
import { OfflineOperation } from "@/models/Offline";
import { Product } from "@/models/Product";
import { ProductVariant } from "@/models/ProductVariant";
import { GoodsReceipt, PurchaseOrder } from "@/models/Purchasing";
import { SalesReturn } from "@/models/Sales";
import { Shop } from "@/models/Shop";
import { advise, balance, leadTime, paceChange, stockRisk, unusual, type Advice, type Move, type StockRisk } from "./decisions";
import type { Range, Source, State } from "./engine";
import { rangeOf, ROUGH, type Spread } from "./models";
import { lateRecords, latestRun, runningNow } from "./run";
import { intelOf, type IntelSettings } from "./settings";

/**
 * The stored forecast put against the stock, orders and returns of this
 * moment, for one member: only their branches, only this shop. Every page,
 * alert and assistant lookup reads it here, so they cannot disagree. The
 * forecast is not worked out again; the advice always is.
 */

export type PlanQuery = { branch?: string; category?: string; brand?: string; product?: string };
export type LeadFrom = "product" | "supplier" | "shop" | "setting";
export type CellPlan = {
  v: string;
  b: string;
  size: string;
  colour: string;
  hex: string;
  sku: string;
  perDay: number;
  sold91: number;
  /** Share of the last 91 days it could be bought. */
  there: number;
  stock: number;
  held: number;
  waiting: number;
  incoming: number;
  advice: Advice;
};
export type VariantMove = Move & { v: string; size: string; colour: string; sku: string };
export type ProductPlan = {
  id: string;
  name: string;
  article: string;
  image: string | null;
  categoryId: string;
  category: string;
  brand: string;
  sizeSystem: string;
  state: State;
  source: Source;
  missing: string[];
  /** Pairs expected in 7, 15 and 30 days at the branches in view; empty without a forecast. */
  ranges: Range[];
  sold28: number;
  sold91: number;
  sold365: number;
  weekly: number[] | null;
  cells: CellPlan[];
  moves: VariantMove[];
  stock: number;
  incoming: number;
  buy: number;
  lead: { days: number; from: LeadFrom };
  /** Days until the first size has to be ordered; 0 is now. */
  orderIn: number | null;
  shortage: Advice["risk"];
  /** Pairs a day in the last 4 weeks against the 9 before them, where the difference is more than chance: 0.5 is half as many again. */
  change: number | null;
  risk: StockRisk;
  excess: number;
  returns: { back: number; sold: number; rate: number | null; high: boolean };
  /** Cost of the pairs to buy, and of the pairs in stock. Null without the permission or a known cost. */
  buyCost: number | null;
  stockCost: number | null;
  supplierId: string | null;
};
export type Fresh = { run: IntelRunDoc | null; running: boolean; ageHours: number | null; late: number; waiting: number; stale: boolean; why: string[] };
export type Plan = {
  fresh: Fresh;
  today: string;
  timeZone: string;
  settings: IntelSettings;
  limits: AnalyticsSettings;
  branches: { id: string; name: string }[];
  branch: { id: string; name: string } | null;
  branchLabel: string;
  /** Every branch of the shop is in view: shop-wide series may be shown. */
  whole: boolean;
  costs: boolean;
  products: ProductPlan[];
  /** Products known to the shop but not to the forecast yet. */
  unknown: number;
  shopReturnRate: number;
  filtered: boolean;
};

const isId = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{24}$/i.test(v);
const oid = (s: string) => new Types.ObjectId(s);

/** How old the forecast is, and what has happened since. */
export async function freshness(ctx: Pick<WorkspaceContext, "shop">, today: string): Promise<Fresh> {
  const shopId = ctx.shop.id;
  const [run, running, waiting] = await Promise.all([latestRun(shopId), runningNow(shopId), OfflineOperation.countDocuments({ shopId, status: { $in: ["received", "review"] } })]);
  if (!run) return { run: null, running: Boolean(running), ageHours: null, late: 0, waiting, stale: true, why: ["No forecast has been calculated yet."] };
  const late = await lateRecords(shopId, run);
  const behind = Math.round((Date.parse(today) - Date.parse(run.to)) / 864e5) - 1;
  const why = [
    ...(behind >= 1 ? [`It was calculated ${behind === 1 ? "yesterday" : `${behind} days ago`} and does not know the sales since.`] : []),
    ...(late ? [`${late} ${late === 1 ? "bill or return" : "bills or returns"} of earlier days arrived after it was calculated, for example from an offline counter.`] : []),
  ];
  return { run, running: Boolean(running), ageHours: Math.max(0, Math.round((Date.now() - run.startedAt.getTime()) / 36e5)), late, waiting, stale: why.length > 0, why };
}

export async function loadPlan(ctx: WorkspaceContext, q: PlanQuery = {}): Promise<Plan> {
  const shopId = ctx.shop.id;
  const shop = await Shop.findById(shopId).select("preferences.timezone analytics intelligence").lean();
  const timeZone = shop?.preferences?.timezone || "Asia/Kolkata";
  const today = todayIn(timeZone);
  const settings = intelOf(shop?.intelligence);
  const limits = analyticsOf(shop?.analytics);
  const branches = ctx.branches.filter((b) => b.status === "active").map((b) => ({ id: b.id, name: b.name }));
  const branch = branches.find((b) => b.id === q.branch) ?? null;
  const seen = branch ? [branch] : branches;
  const inView = new Set(seen.map((b) => b.id));
  const branchIds = seen.map((b) => oid(b.id));
  const all = roleSeesAllBranches(ctx.role);
  const costs = can(ctx, "purchases.costs") && can(ctx, "inventory.costs");
  const fresh = await freshness(ctx, today);
  const filter: Record<string, unknown> = { shopId, status: { $ne: "archived" } };
  if (isId(q.category)) filter.$or = [{ categoryId: oid(q.category) }, { subcategoryId: oid(q.category) }];
  if (isId(q.brand)) filter.brandId = oid(q.brand);
  if (isId(q.product)) filter._id = oid(q.product);
  const filtered = Boolean(filter.$or || filter.brandId || filter._id);
  const base = { fresh, today, timeZone, settings, limits, branches, branch, branchLabel: branch ? branch.name : all ? "All branches" : branches.length === 1 ? branches[0].name : "Your branches", whole: all && !branch, costs, filtered };
  if (!fresh.run) return { ...base, products: [], unknown: 0, shopReturnRate: 0 };

  const products = await Product.find(filter).select("name articleNumber images categoryId brandId sizeSystem purchasePrice colours").limit(5000).lean();
  const ids = products.map((p) => p._id);
  const only = filtered ? { productId: { $in: ids } } : {};
  const year = addDays(today, -365);
  const [docs, variants, stock, orders, waiting, categories, brands, returns, receipts] = await Promise.all([
    IntelForecast.find({ runId: fresh.run._id, shopId, level: "product", ...(filtered ? { key: { $in: ids.map(String) } } : {}) }).lean(),
    ProductVariant.find({ shopId, status: "active", ...only }).select("productId size colour colourHex sku purchasePrice").lean(),
    Inventory.find({ shopId, branchId: { $in: branchIds }, ...only }).select("branchId variantId quantity lowStockThreshold offlineHolds").lean(),
    PurchaseOrder.find({ shopId, branchId: { $in: branchIds }, status: { $in: ["ordered", "partial"] } }).select("branchId lines.variantId lines.quantity lines.receivedQty lines.rejectedQty").lean(),
    OfflineOperation.find({ shopId, branchId: { $in: branchIds }, status: { $in: ["received", "review"] } }).select("branchId payload.lines.item.variantId payload.lines.quantity").limit(2000).lean(),
    Category.find({ shopId }).select("name").lean(),
    Brand.find({ shopId }).select("name").lean(),
    // Pairs brought back for money; exchanged pairs were never counted as demand.
    SalesReturn.aggregate<{ _id: Types.ObjectId; n: number; fit: number }>([
      { $match: { shopId, kind: "return", branchId: { $in: branchIds }, date: { $gte: year } } },
      { $unwind: "$lines" },
      { $group: { _id: "$lines.productId", n: { $sum: "$lines.quantity" }, fit: { $sum: { $cond: [{ $eq: ["$lines.condition", "resellable"] }, "$lines.quantity", 0] } } } },
    ]),
    GoodsReceipt.aggregate<{ supplierId: Types.ObjectId; date: string; ordered: string[]; products: Types.ObjectId[] }>([
      { $match: { shopId, status: "posted", receivedDate: { $gte: addDays(today, -540) } } },
      { $sort: { receivedDate: -1, _id: -1 } },
      { $limit: 3000 },
      { $lookup: { from: PurchaseOrder.collection.name, localField: "orderId", foreignField: "_id", pipeline: [{ $project: { orderDate: 1 } }], as: "order" } },
      { $project: { supplierId: 1, date: "$receivedDate", ordered: "$order.orderDate", products: { $setUnion: ["$lines.productId", []] } } },
    ]),
  ]);

  // --- Delivery times, from orders that were received ------------------------------------------
  const lead = { shop: [] as number[], supplier: new Map<string, number[]>(), product: new Map<string, number[]>() };
  const supplierOf = new Map<string, string>();
  const push = (m: Map<string, number[]>, k: string, v: number) => m.set(k, [...(m.get(k) ?? []), v]);
  for (const r of receipts) {
    for (const p of r.products) if (!supplierOf.has(String(p))) supplierOf.set(String(p), String(r.supplierId));
    const ordered = r.ordered[0];
    if (!ordered) continue;
    const days = Math.round((Date.parse(r.date) - Date.parse(ordered)) / 864e5);
    lead.shop.push(days);
    push(lead.supplier, String(r.supplierId), days);
    for (const p of r.products) push(lead.product, String(p), days);
  }
  const leadOf = (id: string): ProductPlan["lead"] => {
    const own = leadTime(lead.product.get(id) ?? []);
    if (own !== null) return { days: own, from: "product" };
    const supplier = leadTime(lead.supplier.get(supplierOf.get(id) ?? "") ?? []);
    if (supplier !== null) return { days: supplier, from: "supplier" };
    const usual = leadTime(lead.shop);
    return usual !== null ? { days: usual, from: "shop" } : { days: settings.leadDays, from: "setting" };
  };

  const incoming = new Map<string, number>();
  for (const o of orders) for (const l of o.lines) incoming.set(`${o.branchId}|${l.variantId}`, (incoming.get(`${o.branchId}|${l.variantId}`) ?? 0) + Math.max(0, l.quantity - (l.receivedQty ?? 0) - (l.rejectedQty ?? 0)));
  const gone = new Map<string, number>();
  for (const w of waiting) for (const l of (w.payload as { lines?: { item: { variantId: string }; quantity: number }[] })?.lines ?? []) gone.set(`${w.branchId}|${l.item.variantId}`, (gone.get(`${w.branchId}|${l.item.variantId}`) ?? 0) + l.quantity);
  const stockAt = new Map(stock.map((r) => [`${r.branchId}|${r.variantId}`, r]));
  const variantsOf = new Map<string, typeof variants>();
  for (const v of variants) variantsOf.set(String(v.productId), [...(variantsOf.get(String(v.productId)) ?? []), v]);
  const nameIn = (list: { _id: Types.ObjectId; name: string }[]) => new Map(list.map((x) => [String(x._id), x.name]));
  const [categoryName, brandName] = [nameIn(categories), nameIn(brands)];
  const byKey = new Map(docs.map((d) => [d.key, d]));
  const backOf = new Map(returns.map((r) => [String(r._id), r]));
  const factsOf = (d: IntelForecastDoc | undefined) => (d?.facts ?? []).filter((f) => inView.has(f.b));
  const soldIn = (d: IntelForecastDoc | undefined, k: "s28" | "s91" | "s365" | "ly") => factsOf(d).reduce((n, f) => n + f[k], 0);
  const soldYear = docs.reduce((n, d) => n + soldIn(d, "s365"), 0);
  // Against the whole shop's products even when the page shows a few of them.
  const shopReturnRate = soldYear ? returns.reduce((n, r) => n + (byKey.has(String(r._id)) ? r.n : 0), 0) / soldYear : 0;
  const cellSpread: Spread = fresh.run.spreads?.cell?.[2] ?? ROUGH;

  const plans = products.flatMap((p): ProductPlan[] => {
    const id = String(p._id);
    const d = byKey.get(id);
    if (!d) return [];
    const list = variantsOf.get(id) ?? [];
    const lines = new Map(list.map((v) => [String(v._id), v]));
    const facts = factsOf(d);
    const sold365 = soldIn(d, "s365");
    const r = backOf.get(id);
    // A product's own return rate, leaning on the shop's while it has sold little.
    const back = Math.min(0.5, ((r?.fit ?? 0) + 10 * Math.min(shopReturnRate, 0.3)) / (sold365 + 10));
    const time = leadOf(id);
    const known = d.cells.filter((c) => inView.has(c.b) && lines.has(c.v));
    const spots = new Map(known.map((c) => [`${c.b}|${c.v}`, c]));
    // Sizes on the shelf that the forecast does not know (added since) still count as stock.
    const rows = [...known, ...stock.filter((s) => lines.has(String(s.variantId)) && s.quantity > 0 && !spots.has(`${s.branchId}|${s.variantId}`)).map((s) => ({ v: String(s.variantId), b: String(s.branchId), r: 0, n: 0, a: 0 }))];
    const cells = rows.map((c): CellPlan => {
      const v = lines.get(c.v)!;
      const s = stockAt.get(`${c.b}|${c.v}`);
      const held = (s?.offlineHolds ?? []).reduce((n, h) => n + h.n, 0);
      const quantity = s?.quantity ?? 0;
      const out = Math.min(quantity, gone.get(`${c.b}|${c.v}`) ?? 0);
      const inc = incoming.get(`${c.b}|${c.v}`) ?? 0;
      const advice = advise({ perDay: c.r, back, stock: quantity, waiting: out, incoming: inc, minimum: c.r > 0 ? (s?.lowStockThreshold ?? 0) : 0, lead: time.days, cover: settings.coverDays, spread: cellSpread }, settings.minDemand);
      return { v: c.v, b: c.b, size: v.size, colour: v.colour, hex: v.colourHex ?? "", sku: v.sku, perDay: c.r, sold91: c.n, there: c.a, stock: quantity, held, waiting: out, incoming: inc, advice };
    });
    const perDay = cells.reduce((n, c) => n + c.perDay, 0);
    // The whole product as calculated, or the part of it these branches sell.
    const total = d.cells.reduce((n, c) => n + c.r, 0);
    const part = total > 0 ? perDay / total : 0;
    const spread = fresh.run!.spreads?.[d.group];
    const ranges = d.ranges.map((x, k): Range => {
      if (part > 0.999) return x;
      const guess = x.guess * part;
      return { guess, ...rangeOf(guess, d.state === "basic" ? ROUGH : (spread?.[k] ?? ROUGH)) };
    });
    const pairs = cells.reduce((n, c) => n + c.advice.have, 0);
    const sold91 = facts.reduce((n, f) => n + f.s91, 0);
    const sold28 = facts.reduce((n, f) => n + f.s28, 0);
    const last = facts.map((f) => f.last).filter((x): x is string => Boolean(x)).sort().at(-1);
    const first = facts.map((f) => f.first).filter((x): x is string => Boolean(x)).sort()[0];
    const ago = (day: string | undefined) => (day ? Math.max(0, Math.round((Date.parse(today) - Date.parse(day)) / 864e5)) : null);
    const n = r?.n ?? 0;
    const high = unusual(n, sold365, shopReturnRate);
    const recent = perDay || d.ranges.length ? perDay : null;
    const risk = stockRisk(
      { pairs, age: ago(first), sinceSale: ago(last), sold28, sold91, lastYear: soldIn(d, "ly"), perDay: recent, discounted: sold91 ? facts.reduce((t, f) => t + f.disc * f.s91, 0) / sold91 : 0, returnsHigh: high, sizesIn: new Set(cells.filter((c) => c.advice.have > 0).map((c) => c.size)).size, sizes: new Set(list.map((v) => v.size)).size },
      limits,
    );
    const moves = [...new Set(cells.map((c) => c.v))].flatMap((v) => {
      const at = cells.filter((c) => c.v === v);
      if (at.length < 2) return [];
      const { size, colour, sku } = at[0];
      return balance(at.map((c) => ({ branch: c.b, free: Math.max(0, c.stock - c.held - c.waiting), perDay: c.perDay, safety: c.advice.safety, buy: c.advice.buy, incoming: c.incoming })), Math.max(30, time.days + settings.coverDays)).map((m) => ({ ...m, v, size, colour, sku }));
    });
    // What does not sell is not ordered again, however low it is.
    const stop = risk.level === "dead" || risk.level === "slow";
    if (stop) for (const c of cells) c.advice = { ...c.advice, buy: 0, orderIn: null };
    const soon = cells.map((c) => c.advice.orderIn).filter((x): x is number => x !== null);
    const order = ["low", "medium", "high", "out"] as const;
    const keepFor = limits.overstockDays;
    const excess = Math.max(0, Math.floor(pairs + cells.reduce((t, c) => t + c.incoming, 0) - perDay * keepFor));
    return [
      {
        id,
        name: p.name,
        article: p.articleNumber,
        image: p.images?.[0]?.url ?? null,
        categoryId: p.categoryId ? String(p.categoryId) : "none",
        category: p.categoryId ? (categoryName.get(String(p.categoryId)) ?? "Removed category") : "No category",
        brand: p.brandId ? (brandName.get(String(p.brandId)) ?? "") : "",
        sizeSystem: p.sizeSystem,
        state: d.state,
        source: d.source,
        missing: d.missing,
        ranges,
        sold28,
        sold91,
        sold365,
        weekly: all && !branch ? d.weekly : null,
        cells,
        moves: stop ? [] : moves,
        stock: pairs,
        incoming: cells.reduce((t, c) => t + c.incoming, 0),
        buy: cells.reduce((t, c) => t + c.advice.buy, 0),
        lead: time,
        orderIn: soon.length ? Math.min(...soon) : null,
        shortage: stop ? "low" : cells.reduce<Advice["risk"]>((w, c) => (order.indexOf(c.advice.risk) > order.indexOf(w) ? c.advice.risk : w), "low"),
        change: (ago(first) ?? 0) >= 91 ? paceChange(sold28, sold91 - sold28, sold91 ? cells.reduce((t, c) => t + c.there * c.sold91, 0) / Math.max(1, cells.reduce((t, c) => t + c.sold91, 0)) : 1) : null,
        risk,
        excess: excess >= limits.overstockPairs && (ago(first) ?? 0) >= limits.newDays ? excess : 0,
        returns: { back: n, sold: sold365, rate: sold365 ? n / sold365 : null, high },
        buyCost: null,
        stockCost: null,
        supplierId: supplierOf.get(id) ?? null,
      },
    ];
  });

  if (costs) await addCosts(ctx, plans, products, variants);
  return { ...base, products: plans, unknown: products.length - plans.length, shopReturnRate };
}

type Priced = { _id: Types.ObjectId; purchasePrice?: number | null };
/** Costs by the same rule bills and stock value use: the last goods received, else the product's purchase price. */
async function addCosts(ctx: WorkspaceContext, plans: ProductPlan[], products: Priced[], variants: (Priced & { productId: Types.ObjectId })[]) {
  const price = new Map(products.map((p) => [String(p._id), p.purchasePrice ?? 0]));
  const needed = new Set(plans.flatMap((p) => p.cells.filter((c) => c.advice.have > 0 || c.advice.buy > 0).map((c) => c.v)));
  const list = variants.filter((v) => needed.has(String(v._id)));
  if (!list.length) return;
  const cost = await unitCosts(ctx, list.map((v) => ({ variantId: v._id, purchasePricePaise: v.purchasePrice ?? price.get(String(v.productId)) ?? 0 })), (await billingSetup(ctx)).chargesGst);
  for (const p of plans) {
    const sum = (get: (c: CellPlan) => number) => {
      let t = 0;
      for (const c of p.cells) {
        const n = get(c);
        if (!n) continue;
        const one = cost.get(c.v);
        // One unknown cost makes the sum unknown, not smaller.
        if (!one || one.costSource === "none") return null;
        t += n * one.costPaise;
      }
      return t;
    };
    p.buyCost = p.buy ? sum((c) => c.advice.buy) : 0;
    p.stockCost = sum((c) => c.advice.have);
  }
}

/** Stored series of the shop, its categories or branches, for those who may see them. */
export async function groupForecasts(ctx: WorkspaceContext, runId: Types.ObjectId, level: "shop" | "branch" | "category") {
  const docs = await IntelForecast.find({ shopId: ctx.shop.id, runId, level }).lean();
  if (roleSeesAllBranches(ctx.role)) return docs;
  // A shop or category total holds other branches' sales.
  return level === "branch" ? docs.filter((d) => ctx.branches.some((b) => b.id === d.key)) : [];
}
