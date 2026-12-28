import type { Spread } from "./models";

/**
 * What to do about a forecast: buy, move, or stop buying. Plain rules on top
 * of the forecast and the stock as it is now, each returning the numbers it
 * used so that the reason can be shown. Pure. Nothing here changes a record.
 */

// --- Settings -----------------------------------------------------------------------

export type PlanSettings = {
  /** Days from order to delivery, where no delivery has been recorded to learn it from. */
  leadDays: number;
  /** Days of sales an order should cover after it arrives. */
  coverDays: number;
  /** Fewer pairs than this expected over the whole time: not worth holding the size for. */
  minDemand: number;
};
export const DEFAULT_PLAN: PlanSettings = { leadDays: 7, coverDays: 14, minDemand: 0.5 };

// --- Buying ---------------------------------------------------------------------------

export type Need = {
  /** Pairs a day customers are expected to take, before returns. */
  perDay: number;
  /** Share of sold pairs that comes back fit for sale. */
  back: number;
  /** Pairs on the shelf, those set aside for offline counters included: they are sold at this branch too. */
  stock: number;
  /** Pairs on offline bills received but not recorded yet. They are still in `stock` and already gone. */
  waiting: number;
  /** Pairs on confirmed purchase orders, still to arrive. */
  incoming: number;
  /** Fewest pairs the owner wants on the shelf. */
  minimum: number;
  lead: number;
  cover: number;
  spread: Spread;
};
export type Advice = {
  have: number;
  /** Expected sales until the ordered goods have arrived and been sold for `cover` days. */
  demand: number;
  leadDemand: number;
  safety: number;
  /** Pairs to order. */
  buy: number;
  /** Order when stock and incoming pairs together fall to this. */
  reorderPoint: number;
  /** Days until then; 0 means now, null means not in sight. */
  orderIn: number | null;
  /** Days the stock on the shelf lasts; null when nothing is expected to sell. */
  lasts: number | null;
  risk: "out" | "high" | "medium" | "low";
};

/** Expected sales plus a reserve, less what is there and what is on its way. */
export const pairsToBuy = (n: { demand: number; safety: number; available: number; incoming: number }) => Math.max(0, Math.round(n.demand + n.safety - n.available - n.incoming));

export function advise(n: Need, minDemand = DEFAULT_PLAN.minDemand): Advice {
  const have = Math.max(0, n.stock - n.waiting);
  const perDay = n.perDay * (1 - n.back);
  const demand = perDay * (n.lead + n.cover);
  const leadDemand = perDay * n.lead;
  const wanted = perDay * 30 >= minDemand;
  // The reserve covers how far sales have run above the forecast before, and never less than the owner's minimum.
  const reserve = (d: number) => (wanted ? Math.max(n.minimum, Math.round(n.spread.high * Math.sqrt(d + 0.25))) : 0);
  const safety = reserve(demand);
  const reorderPoint = Math.round((leadDemand + reserve(leadDemand)) * 10) / 10;
  const position = have + n.incoming;
  const due = wanted && position <= reorderPoint;
  const buy = due ? pairsToBuy({ demand, safety, available: have, incoming: n.incoming }) : 0;
  const lasts = perDay > 0 ? have / perDay : null;
  return {
    have,
    demand,
    leadDemand,
    safety,
    buy,
    reorderPoint,
    orderIn: !wanted ? null : due ? 0 : Math.floor((position - reorderPoint) / perDay),
    lasts: lasts === null ? null : Math.floor(lasts),
    risk: !wanted ? "low" : have <= 0 ? "out" : lasts! < n.lead && n.incoming < leadDemand ? "high" : due ? "medium" : "low",
  };
}

/** Days between order and delivery, from past deliveries: the middle one, once there are enough. */
export function leadTime(days: number[]): number | null {
  const l = days.filter((d) => d >= 0 && d <= 180).sort((a, b) => a - b);
  return l.length >= 2 ? Math.max(1, l[Math.floor(l.length / 2)]) : null;
}

// --- Moving between branches ---------------------------------------------------------------

export type Spot = { branch: string; /** Pairs that may leave: never those set aside for offline counters. */ free: number; perDay: number; safety: number; buy: number; incoming: number };
export type Move = { from: string; to: string; quantity: number; /** Days the giving branch can still sell for afterwards. */ leaves: number | null };

/** One size and colour over the branches. A branch gives only what it would not sell in `keep` days. */
export function balance(spots: Spot[], keep: number): Move[] {
  const spare = spots.map((s) => ({ ...s, give: s.buy > 0 ? 0 : Math.max(0, Math.floor(s.free - s.perDay * keep - s.safety)) })).filter((s) => s.give > 0);
  const short = spots.filter((s) => s.buy > 0).sort((a, b) => b.buy - a.buy);
  const out: Move[] = [];
  for (const s of short) {
    let left = s.buy;
    for (const g of spare.sort((a, b) => b.give - a.give)) {
      const quantity = Math.min(left, g.give);
      if (!quantity) continue;
      g.give -= quantity;
      g.free -= quantity;
      left -= quantity;
      out.push({ from: g.branch, to: s.branch, quantity, leaves: g.perDay > 0 ? Math.floor(g.free / g.perDay) : null });
    }
  }
  return out;
}

// --- Slow and dead stock ----------------------------------------------------------------------

export type StockFacts = {
  pairs: number;
  /** Days since the first arrival and since the last sale; null when not known or never sold. */
  age: number | null;
  sinceSale: number | null;
  sold28: number;
  sold91: number;
  /** Pairs sold in the coming four weeks of last year. */
  lastYear: number;
  /** Pairs a day expected; null without a forecast. */
  perDay: number | null;
  /** Share of the last 91 days' pairs sold at a discount. */
  discounted: number;
  /** Return rate stands out against the shop's. */
  returnsHigh: boolean;
  /** Sizes with stock, of all sizes carried. */
  sizesIn: number;
  sizes: number;
};
export type Limits = { newDays: number; idleDays: number; deadDays: number; overstockDays: number; overstockPairs: number };
export type StockRisk = { level: "dead" | "slow" | "watch" | "none"; points: number; reasons: { text: string; points: number }[]; seasonal: boolean; actions: string[] };

/**
 * Points for signs that stock is not moving. Fixed rules, not a trained model
 * and not a chance: a shop has too few cases of truly dead stock to train on.
 */
export function stockRisk(f: StockFacts, r: Limits): StockRisk {
  const none: StockRisk = { level: "none", points: 0, reasons: [], seasonal: false, actions: [] };
  if (f.pairs <= 0 || (f.age !== null && f.age < r.newDays)) return none;
  const reasons: StockRisk["reasons"] = [];
  const add = (points: number, text: string) => reasons.push({ points, text });
  const quiet = f.sinceSale ?? f.age;
  if (quiet !== null) {
    const said = f.sinceSale === null ? `Not one pair sold in the ${quiet} days it has been here` : `No sale for ${quiet} days`;
    if (quiet >= r.deadDays) add(50, said);
    else if (quiet >= r.idleDays) add(30, said);
    else if (quiet >= 30) add(10, said);
  }
  const lasts = f.perDay ? f.pairs / f.perDay : null;
  if (f.perDay !== null && f.pairs >= 3) {
    if (lasts === null || lasts > r.overstockDays * 2) add(20, lasts === null ? "No sales are expected" : `At the expected pace the stock lasts ${Math.min(9999, Math.round(lasts))} days`);
    else if (lasts > r.overstockDays && f.pairs >= r.overstockPairs) add(12, `At the expected pace the stock lasts ${Math.round(lasts)} days`);
  }
  const before = (f.sold91 - f.sold28) / 63;
  if (f.sold91 - f.sold28 >= 8 && f.sold28 / 28 < before / 2) add(15, `Sales fell from ${Math.round(before * 28)} pairs in 4 weeks to ${f.sold28}`);
  // From here on only what adds to a sign above: old shoes that sell are not a problem.
  if (f.age !== null && f.age > 180 && reasons.length) add(10, `First arrived ${f.age} days ago`);
  if (f.discounted >= 0.5 && f.sold91 >= 3 && reasons.length) add(5, `${Math.round(f.discounted * 100)}% of recent pairs needed a discount`);
  if (f.returnsHigh && reasons.length) add(5, "It comes back more often than other products");
  if (f.sizes >= 4 && f.sizesIn / f.sizes < 0.5 && reasons.length) add(5, `Only ${f.sizesIn} of ${f.sizes} sizes are left`);
  const seasonal = quiet !== null && quiet >= 30 && f.lastYear >= 3;
  if (seasonal) add(-25, `${f.lastYear} pairs sold in the coming weeks of last year, so it may be seasonal`);
  const points = Math.max(0, Math.min(100, reasons.reduce((n, x) => n + x.points, 0)));
  const level = points >= 50 ? "dead" : points >= 30 ? "slow" : points >= 15 ? "watch" : "none";
  if (level === "none") return { ...none, points, reasons };
  const actions = level === "watch" ? ["Hold off on reordering"] : ["Do not reorder", ...(seasonal ? ["Wait for its season before clearing it"] : level === "dead" ? ["Consider a clearance price", "Show it at the front of the shop"] : ["Review its price", "Buy fewer pairs next time"])];
  return { level, points, reasons, seasonal, actions };
}

/**
 * Pace of the last 4 weeks against the 9 before them, or null when the two
 * differ no more than chance would make them. A size that was out of stock
 * sells less without being wanted less, so a fall needs the shelves full.
 */
export function paceChange(last28: number, before63: number, inStock: number): number | null {
  if (before63 < 6 && last28 < 8) return null;
  const usual = (before63 * 28) / 63;
  const chance = 2 * Math.sqrt((last28 + before63 || 1) * (28 / 91) * (63 / 91)) * (91 / 63);
  const diff = last28 - usual;
  if (Math.abs(diff) < chance || inStock < (diff < 0 ? 0.85 : 0.6)) return null;
  return usual > 0 ? diff / usual : null;
}

// --- Returns ------------------------------------------------------------------------------------

/** The lowest share this many cases can stand for with 90% certainty (Wilson). Keeps two returns out of three sales from looking alarming. */
export function atLeast(hits: number, of: number) {
  if (!of) return 0;
  const z = 1.2816;
  const p = hits / of;
  return Math.max(0, (p + (z * z) / (2 * of) - z * Math.sqrt((p * (1 - p)) / of + (z * z) / (4 * of * of))) / (1 + (z * z) / of));
}
/** Comes back clearly more often than the shop's products do: at least 3 returns, and well above the usual rate even on a cautious count. */
export const unusual = (back: number, sold: number, shopRate: number) => back >= 3 && sold >= 5 && atLeast(back, sold) > Math.max(shopRate * 1.5, shopRate + 0.03);
