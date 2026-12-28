import { compareSizes, countFormat, sizeSystemLabel } from "@/lib/inventory/constants";
import { addDays } from "@/lib/purchases/constants";
import type { Chart } from "@/lib/reports/types";
import type { IntelForecastDoc } from "@/models/Intelligence";
import { STATES, type Range, type Source, type State } from "./engine";
import { METHODS } from "./models";
import type { CellPlan, Plan, ProductPlan } from "./plan";

/** How plans are worded and drawn. Shared by the pages and the assistant; only formats what the plan holds. */

export const whole = (n: number) => countFormat.format(Math.round(n));
export const pairs = (n: number) => `${whole(n)} ${Math.round(n) === 1 ? "pair" : "pairs"}`;
/** Whole pairs, never narrower than the numbers behind it. */
export const rangeText = (r: Range) => `${whole(Math.floor(r.low))} to ${whole(Math.ceil(r.high))}`;
/** A small expected number is said as "fewer than 1", not as a zero. */
export const guessText = (g: number) => (g > 0 && g < 0.95 ? "Less than 1" : whole(g));
export const sourceLabel = (s: Source) => (s === "category" ? "Typical product of its category" : s === "blend" ? "Its own first sales and its category" : METHODS[s].label);
export const stateHelp: Record<State, string> = {
  evaluated: "The method was tested on this shop's own past weeks before it was used.",
  forecast: "Enough sales to forecast, too few past weeks to have tested the method on this kind of item.",
  basic: "Little or no history of its own. Taken from what similar products of this shop sell.",
  none: "No forecast is shown, because it would be a guess.",
};
export const stateLabel = (s: State) => STATES[s].short;
export const systemText = (system: string) => sizeSystemLabel(system);
export const RISK_TEXT = { out: "Out of stock", high: "Ends before a delivery", medium: "Time to order", low: "Enough" } as const;
/** A product with some sizes left and others finished is not "out of stock". */
export const riskText = (risk: keyof typeof RISK_TEXT, stock: number) => (risk === "out" && stock > 0 ? "Some sizes finished" : RISK_TEXT[risk]);
export const LEAD_TEXT = { product: "from earlier deliveries of this product", supplier: "from earlier deliveries of its supplier", shop: "from the shop's earlier deliveries", setting: "as set, since no delivery has been recorded against an order" } as const;

/** Ranges of items added up. Misses of different items partly cancel out, so the widths add as squares. */
export function addRanges(list: Range[][]): Range[] {
  const with3 = list.filter((r) => r.length === 3);
  if (!with3.length) return [];
  return [0, 1, 2].map((k) => {
    const guess = with3.reduce((n, r) => n + r[k].guess, 0);
    const low = Math.sqrt(with3.reduce((n, r) => n + (r[k].guess - r[k].low) ** 2, 0));
    const high = Math.sqrt(with3.reduce((n, r) => n + (r[k].high - r[k].guess) ** 2, 0));
    return { guess, low: Math.max(0, guess - low), high: guess + high };
  });
}

export type Outlook = { ranges: Range[]; weekly: number[] | null; state: State; source: Source | null; /** Forecast as one series, or put together from its products. */ from: "series" | "products"; missing: string[] };
/** The forecast for what a page shows: the stored series where one fits exactly, else the sum of its products. */
export function outlook(plan: Plan, groups: { shop: IntelForecastDoc[]; branch: IntelForecastDoc[]; category: IntelForecastDoc[] }, q: { category?: string; brand?: string; product?: string }): Outlook {
  const doc = q.brand || q.product ? undefined : q.category ? (plan.whole ? groups.category.find((d) => d.key === q.category) : undefined) : plan.branch || plan.branches.length === 1 ? groups.branch.find((d) => d.key === (plan.branch ?? plan.branches[0]).id) : groups.shop[0];
  if (doc && doc.ranges.length) return { ranges: doc.ranges, weekly: doc.weekly, state: doc.state, source: doc.source, from: "series", missing: doc.missing };
  const sum = addRanges(plan.products.map((p) => p.ranges));
  const weeklies = plan.products.map((p) => p.weekly);
  const weekly = weeklies.length && weeklies.every((w) => w !== null) ? weeklies.reduce<number[]>((t, w) => w!.map((x, i) => x + (t[i] ?? 0)), []) : null;
  return { ranges: sum, weekly, state: sum.length ? (plan.products.some((p) => p.state === "evaluated") ? "evaluated" : plan.products.some((p) => p.state === "forecast") ? "forecast" : "basic") : "none", source: null, from: "products", missing: doc?.missing ?? [] };
}

const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
/** 26 past weeks and the 4 to come, with the likely range of the latter. */
export function weeklyChart(id: string, title: string, to: string, o: Pick<Outlook, "ranges" | "weekly">, wide = true): Chart | null {
  if (!o.weekly) return null;
  const past = o.weekly.length;
  const first = o.weekly.findIndex((x) => x > 0);
  const skip = first < 0 ? 0 : Math.min(first, past - 8);
  const sold = o.weekly.slice(skip);
  const ahead = o.ranges.length === 3 ? [o.ranges[0].guess, ...[1, 2, 3].map(() => ((o.ranges[2].guess - o.ranges[0].guess) / 23) * 7)] : [];
  const [lo, hi] = o.ranges.length === 3 && o.ranges[0].guess > 0 ? [o.ranges[0].low / o.ranges[0].guess, o.ranges[0].high / o.ranges[0].guess] : [0, 0];
  const starts = [...sold.map((_, i) => addDays(to, -7 * (sold.length - i) + 1)), ...ahead.map((_, i) => addDays(to, 1 + 7 * i))];
  const none = (n: number) => Array.from({ length: n }, () => null);
  const round = (x: number) => Math.round(x * 10) / 10;
  return {
    id, title, wide, kind: "line", type: "int", note: "Pairs a week",
    labels: starts.map((s) => `${dayLabel(s)} to ${dayLabel(addDays(s, 6))}`),
    ticks: starts.map(dayLabel),
    series: [
      { name: "Sold", values: [...sold, ...none(ahead.length)] },
      // Joined to the last known week, so that the line does not start in the air.
      ...(ahead.length ? [{ name: "Expected", values: [...none(sold.length - 1), sold.at(-1)!, ...ahead.map(round)] }] : []),
    ],
    ...(ahead.length ? { band: { name: "Likely range", low: [...none(sold.length - 1), sold.at(-1)!, ...ahead.map((x) => Math.floor(x * lo))], high: [...none(sold.length - 1), sold.at(-1)!, ...ahead.map((x) => Math.ceil(x * hi))] } } : {}),
  };
}

// --- Buying -----------------------------------------------------------------------------------

export type BuyRow = { product: ProductPlan; branch: { id: string; name: string }; cells: CellPlan[]; buy: number; stock: number; incoming: number; expected: number; lasts: number | null; risk: CellPlan["advice"]["risk"]; orderIn: number | null };
const RANK = { out: 0, high: 1, medium: 2, low: 3 } as const;
/** One line per product and branch: a purchase order is made for one branch. */
export function buyRows(plan: Plan): { now: BuyRow[]; soon: BuyRow[] } {
  const rows = plan.products.flatMap((product) =>
    plan.branches.flatMap((branch): BuyRow[] => {
      const all = product.cells.filter((c) => c.b === branch.id);
      if (!all.length) return [];
      const due = all.map((c) => c.advice.orderIn).filter((x): x is number => x !== null);
      const perDay = all.reduce((n, c) => n + c.perDay, 0);
      const have = all.reduce((n, c) => n + c.advice.have, 0);
      return [{ product, branch, cells: all.filter((c) => c.advice.buy > 0).sort((a, b) => a.colour.localeCompare(b.colour) || compareSizes(a.size, b.size)), buy: all.reduce((n, c) => n + c.advice.buy, 0), stock: have, incoming: all.reduce((n, c) => n + c.incoming, 0), expected: perDay * 30, lasts: perDay > 0 ? Math.floor(have / perDay) : null, risk: all.reduce<BuyRow["risk"]>((w, c) => (c.advice.buy > 0 && RANK[c.advice.risk] < RANK[w] ? c.advice.risk : w), "low"), orderIn: due.length ? Math.min(...due) : null }];
    }),
  );
  return {
    now: rows.filter((r) => r.buy > 0).sort((a, b) => RANK[a.risk] - RANK[b.risk] || b.expected - a.expected),
    soon: rows.filter((r) => !r.buy && r.orderIn !== null && r.orderIn > 0 && r.orderIn <= 14).sort((a, b) => a.orderIn! - b.orderIn!),
  };
}
export const cellName = (p: Pick<ProductPlan, "sizeSystem">, c: { size: string; colour: string }) => `${p.sizeSystem === "free" || p.sizeSystem === "custom" ? "" : `${systemText(p.sizeSystem)} `}${c.size} ${c.colour}`.trim();
/** "Expected 18, reserve 5, in stock 12, on its way 3: buy 8." */
export function buyReason(a: CellPlan["advice"], incoming: number, days: number) {
  return `Expected to sell ${Math.round(a.demand * 10) / 10} in ${days} days, plus ${a.safety} in reserve, less ${a.have} in stock${incoming ? ` and ${incoming} on order` : ""}.`;
}

// --- Sizes and colours ----------------------------------------------------------------------

export type SizeRow = { size: string; sold: number; expected: number; stock: number; buy: number; empty: number; /** Weighted share of the last 13 weeks it was in stock. */ there: number; byBranch: Map<string, number> };
export type SizeView = { system: string; systems: { key: string; label: string; sold: number }[]; sizes: SizeRow[]; colours: { colour: string; hex: string; sold: number; expected: number; stock: number }[]; combos: { size: string; colour: string; hex: string; expected: number; stock: number; sold: number }[]; gaps: { product: ProductPlan; branch: string; sizes: string[]; share: number; others: number }[]; spare: { product: ProductPlan; cell: CellPlan; branch: string; over: number }[] };
/** UK, EU, US and children's sizes are never added together: 8 is a different shoe in each. */
export function sizeView(plan: Plan, wanted: string | undefined): SizeView {
  const sold = new Map<string, number>();
  for (const p of plan.products) sold.set(p.sizeSystem, (sold.get(p.sizeSystem) ?? 0) + p.sold91 + 0.001);
  const systems = [...sold].sort((a, b) => b[1] - a[1]).map(([key, n]) => ({ key, label: systemText(key), sold: Math.round(n) }));
  const system = systems.find((s) => s.key === wanted)?.key ?? systems[0]?.key ?? "uk";
  const names = new Map(plan.branches.map((b) => [b.id, b.name]));
  const sizes = new Map<string, SizeRow & { weight: number }>();
  const colours = new Map<string, SizeView["colours"][number]>();
  const combos = new Map<string, SizeView["combos"][number]>();
  const gaps: SizeView["gaps"] = [];
  const spare: SizeView["spare"] = [];
  for (const p of plan.products) {
    if (p.sizeSystem !== system) continue;
    for (const c of p.cells) {
      const e = c.perDay * 30;
      const s = sizes.get(c.size) ?? { size: c.size, sold: 0, expected: 0, stock: 0, buy: 0, empty: 0, there: 0, weight: 0, byBranch: new Map() };
      sizes.set(c.size, s);
      s.sold += c.sold91;
      s.expected += e;
      s.stock += c.advice.have;
      s.buy += c.advice.buy;
      if (c.advice.risk === "out") s.empty++;
      s.there += c.there * (c.perDay + 0.001);
      s.weight += c.perDay + 0.001;
      s.byBranch.set(c.b, (s.byBranch.get(c.b) ?? 0) + e);
      const key = c.colour.trim().toLowerCase();
      const col = colours.get(key) ?? { colour: c.colour, hex: c.hex, sold: 0, expected: 0, stock: 0 };
      colours.set(key, col);
      const both = combos.get(`${c.size}|${key}`) ?? { size: c.size, colour: c.colour, hex: c.hex, sold: 0, expected: 0, stock: 0 };
      combos.set(`${c.size}|${key}`, both);
      for (const x of [col, both]) {
        x.sold += c.sold91;
        x.expected += e;
        x.stock += c.advice.have;
      }
      const over = c.advice.have - Math.ceil(c.perDay * plan.limits.overstockDays);
      if (over >= 3 && p.state !== "none" && c.there > 0) spare.push({ product: p, cell: c, branch: names.get(c.b) ?? "", over });
    }
    for (const b of plan.branches) {
      const cells = p.cells.filter((c) => c.b === b.id && c.perDay > 0);
      const out = cells.filter((c) => c.advice.risk === "out");
      const others = cells.reduce((n, c) => n + c.advice.have, 0);
      const all = cells.reduce((n, c) => n + c.perDay, 0);
      if (out.length && others > 0) gaps.push({ product: p, branch: b.name, sizes: out.sort((x, y) => y.perDay - x.perDay).map((c) => cellName(p, c)), share: out.reduce((n, c) => n + c.perDay, 0) / all, others });
    }
  }
  const byDemand = <T extends { expected: number; sold: number }>(l: Iterable<T>) => [...l].sort((a, b) => b.expected - a.expected || b.sold - a.sold);
  return {
    system,
    systems,
    sizes: [...sizes.values()].map(({ weight, ...s }) => ({ ...s, there: s.there / weight })).sort((a, b) => compareSizes(a.size, b.size)),
    colours: byDemand(colours.values()),
    combos: byDemand(combos.values()),
    gaps: gaps.sort((a, b) => b.share * b.product.sold91 - a.share * a.product.sold91),
    spare: spare.sort((a, b) => b.over - a.over),
  };
}
