import { applyRidge, BASELINE, coverage, estimate, features, fitRidge, HORIZONS, rangeOf, rate, score, spreadOf, type Extra, type History, type MethodKey, type Outcome, type Score, type Spread } from "./models";

/**
 * From cleaned daily records of one shop to a forecast with its own test
 * results. Pure: takes a Dataset, returns a Forecast, and knows nothing of
 * databases or people. Everything is learnt from this one shop.
 *
 * How it works
 *  1. Products are forecast as a whole, because one size at one branch sells
 *     too rarely to show a pattern. The shop, its branches and categories are
 *     forecast from their own totals.
 *  2. A product's pairs are then shared out over branches, sizes and colours
 *     from what sold where, leaning on the category's size curve where the
 *     product itself has sold little.
 *  3. Methods are chosen by replaying the past: standing on earlier days,
 *     knowing only what was known then, and comparing with what came next.
 *     The older replays choose; the newest ones, which chose nothing, give
 *     the accuracy that is shown.
 */

// --- Input --------------------------------------------------------------------------------

/** One size and colour at one branch. Days count from 0, the first day of the data. */
export type Cell = {
  variant: string;
  branch: string;
  /** Pairs billed: day, pairs, pairs of them sold below the price before discount. */
  sold: [day: number, pairs: number, discounted: number][];
  /** Pairs that turned out not to be demand (bill cancelled, size exchanged): day of the bill, day it became known, pairs. */
  undone: [day: number, known: number, pairs: number][];
  /** First day it was in stock or sold; null if never. */
  first: number | null;
  /** Days with none in stock: from, up to but not including. */
  out: [from: number, to: number][];
};
export type ProductIn = { id: string; category: string; /** Products whose sizes run alike. */ curve: string; price: number; variants: { id: string; size: string; colour: string }[]; cells: Cell[] };
export type EventIn = { /** Days, from and to included; later than the data when still to come. */ from: number; to: number; name: string };
export type Dataset = { /** Full days of data. Day `days` is the first day forecast. */ days: number; /** The first day forecast, YYYY-MM-DD. */ start: string; products: ProductIn[]; branches: string[]; events: EventIn[] };

// --- Output -------------------------------------------------------------------------------

/** What kind of answer there is for one item. */
export const STATES = {
  evaluated: { label: "Forecast, tested on past sales", short: "Tested forecast" },
  forecast: { label: "Forecast, too new to be tested", short: "Forecast" },
  basic: { label: "Basic estimate", short: "Estimate" },
  none: { label: "Not enough data", short: "No forecast" },
} as const;
export type State = keyof typeof STATES;
export type Range = { guess: number; low: number; high: number };
export type Source = MethodKey | "blend" | "category";
/** Ranges in the order of HORIZONS. */
export type Item = { key: string; state: State; source: Source; ranges: Range[]; /** Pairs sold in the last 28, 91 and 365 days, undone sales left out. */ sold: [number, number, number]; days: number; missing: string[] };
export type CellOut = { v: string; b: string; /** Pairs a day. */ r: number; /** Pairs sold in 91 days. */ n: number; /** Share of the last 91 days it was in stock. */ a: number };
export type ProductOut = Item & { cells: CellOut[]; weekly: number[] };
export type GroupOut = Item & { weekly: number[] };
export type Tested = { method: MethodKey; /** Best simple rule it was compared with. */ baseline: MethodKey; /** By horizon, on the newest replays only. */ score: Score[]; base: Score[]; inside: (number | null)[]; enough: boolean };
export type Level = "shop" | "branch" | "category" | "steady" | "sparse" | "cell";
export type Uplift = { name: string; from: number; to: number; ratio: number | null; pairs: number };
export type Forecast = {
  shop: GroupOut;
  branches: GroupOut[];
  categories: GroupOut[];
  products: ProductOut[];
  tests: Partial<Record<Level, Tested>>;
  spreads: Record<Level, Spread[]>;
  /** All methods tried, on the replays that chose: share of pairs missed, by level. */
  tried: { level: Level; method: MethodKey; wape: number }[];
  events: Uplift[];
  replays: { choose: number; check: number };
  share: "blend" | "own";
};

const LEVELS: Level[] = ["shop", "branch", "category", "steady", "sparse", "cell"];
const PLAIN: Exclude<MethodKey, "ridge">[] = ["last7", "mean28", "mean91", "smooth", "trend", "yearly", "croston", "tsb"];
/** Below this many pairs in the test, a percentage would say more about luck than about the method. */
const MIN_PAIRS = 40;
/** Another method has to beat the plain average by this much before it is used. */
const MARGIN = 0.02;

type Track = { key: string; h: History; /** Pairs later undone. */ undone: [number, number, number][]; category?: string; price?: number; disc?: Float64Array };

/** The same history as it looked at the end of day `to` - 1: later days cut, later corrections not yet made. */
function asOf(t: Track, to: number): History {
  if (!t.undone.some(([day, known]) => day < to && known >= to)) return { ...t.h, to };
  const y = Float64Array.from(t.h.y as Float64Array);
  for (const [day, known, q] of t.undone) if (day < to && known >= to) y[day] += q;
  return { y, a: t.h.a, from: t.h.from, to };
}

/** What sold in the n days from `at`, and how much of the item was there to be sold. Null when mostly out of stock. */
function truth(t: Track, at: number, n: number) {
  let y = 0;
  let a = 0;
  for (let i = at; i < at + n; i++) {
    y += t.h.y[i];
    a += t.h.a[i];
  }
  return a >= n * 0.5 ? { y, a } : null;
}

const sum = (a: ArrayLike<number>, from: number, to: number) => {
  let s = 0;
  for (let i = Math.max(0, from); i < to; i++) s += a[i];
  return s;
};
const dayOfYear = (start: string, offset: number) => {
  const d = new Date(Date.parse(`${start}T00:00:00Z`) + offset * 864e5);
  return (d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5 / 365.25;
};

// --- Series --------------------------------------------------------------------------------

function tracks(d: Dataset) {
  const { days: N } = d;
  const blank = (key: string): Track => ({ key, h: { y: new Float64Array(N), a: new Float64Array(N).fill(1), from: N, to: N }, undone: [] });
  const shop = blank("shop");
  const branches = new Map(d.branches.map((b) => [b, blank(b)]));
  const categories = new Map<string, Track>();
  const products = d.products.map((p) => {
    const t: Track = { ...blank(p.id), category: p.category, price: p.price, disc: new Float64Array(N) };
    if (!categories.has(p.category)) categories.set(p.category, blank(p.category));
    const live = p.cells.filter((c) => c.first !== null);
    const all = [shop, categories.get(p.category)!, t];
    for (const c of p.cells) {
      const into = [...all, ...(branches.has(c.branch) ? [branches.get(c.branch)!] : [])];
      for (const [day, q, off] of c.sold) {
        for (const x of into) (x.h.y as Float64Array)[day] += q;
        t.disc![day] += off;
      }
      for (const u of c.undone) {
        for (const x of into) {
          (x.h.y as Float64Array)[u[0]] -= u[2];
          x.undone.push(u);
        }
      }
      if (c.first !== null) for (const x of into) x.h.from = Math.min(x.h.from, c.first);
    }
    // Stock share of each day: what each size had sold up to the day before decides how much its absence matters.
    if (live.length) {
      const a = t.h.a as Float64Array;
      const weight = live.map(() => 1);
      const at = live.map(() => 0);
      const gap = live.map(() => 0);
      for (let i = t.h.from; i < N; i++) {
        let have = 0;
        let total = 0;
        for (let k = 0; k < live.length; k++) {
          const c = live[k];
          if (i < c.first!) continue;
          while (gap[k] < c.out.length && c.out[gap[k]][1] <= i) gap[k]++;
          const missing = gap[k] < c.out.length && c.out[gap[k]][0] <= i;
          total += weight[k];
          let sold = 0;
          while (at[k] < c.sold.length && c.sold[at[k]][0] <= i) sold += c.sold[at[k]++][1];
          if (!missing || sold > 0) have += weight[k];
          weight[k] += sold;
        }
        a[i] = total > 0 ? have / total : 0;
      }
    }
    return t;
  });
  return { shop, branches: [...branches.values()], categories: [...categories.values()], products };
}

function extraFor(d: Dataset, t: Track, h: History, cats: Map<string, { h: History; price: number }>): Extra {
  const at = h.to;
  const share = (n: number) => {
    const y = sum(h.y, Math.max(h.from, at - n), at);
    return y > 0 ? sum(t.disc!, Math.max(h.from, at - n), at) / y : 0;
  };
  const c = cats.get(t.category!)!;
  const ch: History = { ...c.h, to: at };
  const slow = rate(ch, 91);
  return {
    year: dayOfYear(d.start, at - d.days),
    discount: share(28) - share(91),
    age: at - h.from,
    category: slow ? (rate(ch, 28) ?? slow) / slow - 1 : 0,
    price: t.price && c.price ? Math.log(t.price / c.price) : 0,
  };
}

/** Trained on every product at every earlier week whose outcome was already known at `at`. One set of weights per horizon. */
function train(d: Dataset, list: Track[], cats: Map<string, { h: History; price: number }>, at: number): (number[] | null)[] {
  return HORIZONS.map((n) => {
    const rows: { f: number[]; y: number; w: number }[] = [];
    const step = list.length > 400 ? 21 : list.length > 150 ? 14 : 7;
    for (const t of list) {
      for (let o = at - n; o - 56 >= t.h.from && rows.length < 20_000; o -= step) {
        const real = truth(t, o, n);
        if (!real) continue;
        const h = asOf(t, o);
        const f = features(h, n, extraFor(d, t, h, cats));
        if (!f || f[1] + f[2] <= 0) continue;
        rows.push({ f, y: real.y / real.a, w: 1 / ((f[1] + f[2]) / 2 + 0.05) });
      }
    }
    return fitRidge(rows);
  });
}

// --- Sharing out ------------------------------------------------------------------------------

type Shared = { cell: Cell; own: number; blend: number }[];
/** Pairs of an item in the n days before `to`, as known then, and its days in stock. */
function cellSales(c: Cell, to: number, n: number) {
  const from = to - n;
  let q = 0;
  for (let i = c.sold.length - 1; i >= 0 && c.sold[i][0] >= from; i--) if (c.sold[i][0] < to) q += c.sold[i][1];
  for (const u of c.undone) if (u[0] >= from && u[0] < to && u[1] < to) q -= u[2];
  const start = Math.max(from, c.first ?? to);
  let days = Math.max(0, to - start);
  for (const [a, b] of c.out) days -= Math.max(0, Math.min(b, to) - Math.max(a, start));
  return { q: Math.max(0, q), days: Math.max(0, days) };
}

/** How the pairs of each group of alike products divide over sizes, as known at `to`. */
function sizeCurves(d: Dataset, to: number) {
  const curves = new Map<string, Map<string, number>>();
  for (const p of d.products) {
    const curve = curves.get(p.curve) ?? new Map<string, number>();
    curves.set(p.curve, curve);
    const sizes = new Map(p.variants.map((v) => [v.id, v.size]));
    for (const c of p.cells) {
      const s = cellSales(c, to, 365);
      if (!s.q) continue;
      const k = sizes.get(c.variant)!;
      // A size that was often sold out would have sold more; at most three times more is assumed.
      const there = Math.max(1 / 3, s.days / Math.max(1, Math.min(365, to - (c.first ?? to))));
      curve.set(k, (curve.get(k) ?? 0) + s.q / there);
    }
  }
  return curves;
}

function shareOut(p: ProductIn, to: number, curves: Map<string, Map<string, number>>, branchWeight: Map<string, number>): Shared {
  const carried = new Set(p.cells.filter((c) => c.first !== null && c.first < to).map((c) => c.branch));
  const cells = p.cells.filter((c) => carried.has(c.branch));
  if (!cells.length) return [];
  const variant = new Map(p.variants.map((v) => [v.id, v]));
  const seen = cells.map((c) => {
    const s = cellSales(c, to, 182);
    const life = Math.max(1, Math.min(182, to - (c.first ?? to)));
    return s.q ? s.q / Math.max(0.25, s.days / life) : 0;
  });
  const total = seen.reduce((n, x) => n + x, 0);
  const by = (key: (c: Cell) => string) => {
    const m = new Map<string, number>();
    cells.forEach((c, i) => m.set(key(c), (m.get(key(c)) ?? 0) + seen[i]));
    return m;
  };
  const size = (c: Cell) => variant.get(c.variant)!.size;
  const colour = (c: Cell) => variant.get(c.variant)!.colour;
  const [bySize, byColour, byBranch] = [by(size), by(colour), by((c) => c.branch)];
  const curve = curves.get(p.curve) ?? new Map<string, number>();
  const norm = (keys: Iterable<string>, get: (k: string) => number) => {
    const list = [...new Set(keys)];
    const s = list.reduce((n, k) => n + get(k), 0);
    return new Map(list.map((k) => [k, s > 0 ? get(k) / s : 1 / list.length]));
  };
  const typical = norm(bySize.keys(), (k) => (curve.get(k) ?? 0) + 0.5);
  const home = norm(byBranch.keys(), (k) => branchWeight.get(k) ?? 0);
  const ps = norm(bySize.keys(), (k) => bySize.get(k)! + 8 * typical.get(k)!);
  const pc = norm(byColour.keys(), (k) => byColour.get(k)! + 4 / byColour.size);
  const pb = norm(byBranch.keys(), (k) => byBranch.get(k)! + 4 * home.get(k)!);
  const guess = cells.map((c) => ps.get(size(c))! * pc.get(colour(c))! * pb.get(c.branch)!);
  const all = guess.reduce((n, x) => n + x, 0) || 1;
  const K = 10;
  return cells.map((cell, i) => ({ cell, own: total > 0 ? seen[i] / total : 1 / cells.length, blend: (seen[i] + (K * guess[i]) / all) / (total + K) }));
}

// --- The run ------------------------------------------------------------------------------------

export function forecast(d: Dataset): Forecast {
  const N = d.days;
  const t = tracks(d);
  const live = t.products.filter((x) => x.h.from < N);
  const prices = new Map<string, number[]>();
  for (const x of live) if (x.price) prices.set(x.category!, [...(prices.get(x.category!) ?? []), x.price]);
  const median = (l: number[]) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)] ?? 0;
  const cats = new Map(t.categories.map((c) => [c.key, { h: c.h, price: median(prices.get(c.key) ?? []) }]));
  const inputs = new Map(d.products.map((p) => [p.id, p]));

  // Days to stand on: weekly, newest first, each with 30 known days after it and 56 before it.
  const first = Math.min(N, t.shop.h.from);
  const origins: number[] = [];
  for (let o = N - 30; o - 56 >= first && origins.length < 26; o -= 7) origins.push(o);
  const check = origins.slice(0, Math.max(0, Math.round(origins.length * 0.4)));
  const choose = origins.slice(check.length);
  const testing = check.length >= 3 && choose.length >= 4;

  type Log = Map<MethodKey, Outcome[][]>;
  const logs = { choose: new Map<Level, Log>(), check: new Map<Level, Log>() };
  const cellLog = { choose: { own: [] as Outcome[], blend: [] as Outcome[] }, check: { own: [] as Outcome[], blend: [] as Outcome[], plain: [] as Outcome[] } };
  const note = (phase: "choose" | "check", level: Level, m: MethodKey, k: number, o: Outcome) => {
    const log = logs[phase].get(level) ?? new Map<MethodKey, Outcome[][]>();
    logs[phase].set(level, log);
    const list = log.get(m) ?? HORIZONS.map(() => []);
    log.set(m, list);
    list[k].push(o);
  };
  /** Pairs a day over the longest horizon, by method, for each replayed product: what the sizes are shared out from. */
  const totals = new Map<string, { level: Level; by: Map<MethodKey, number> }>();
  const levelOf = (h: History): Level => ((rate(h, 91) ?? 0) >= 0.2 ? "steady" : "sparse");

  const guesses = (x: Track, h: History, betas: (number[] | null)[] | null) =>
    HORIZONS.map((n, k) => {
      const out = new Map<MethodKey, number>();
      for (const m of PLAIN) {
        const v = estimate(m, h, n);
        if (v !== null && Number.isFinite(v)) out.set(m, Math.max(0, v));
      }
      if (betas?.[k]) {
        const f = features(h, n, extraFor(d, x, h, cats));
        if (f) out.set("ridge", applyRidge(betas[k]!, f));
      }
      // A method that cannot be used here is judged by what would be used instead: the plain average.
      const base = out.get(BASELINE);
      if (base !== undefined) for (const m of [...PLAIN, ...(betas ? (["ridge"] as const) : [])]) if (!out.has(m)) out.set(m, base);
      return out;
    });

  if (testing) {
    for (const o of origins) {
      const phase = check.includes(o) ? "check" : "choose";
      for (const [level, list] of [["shop", [t.shop]], ["branch", t.branches], ["category", t.categories]] as [Level, Track[]][]) {
        for (const x of list) {
          if (o - 56 < x.h.from) continue;
          guesses(x, asOf(x, o), null).forEach((g, k) => {
            const real = truth(x, o, HORIZONS[k]);
            if (real) for (const [m, v] of g) note(phase, level, m, k, { guess: v * real.a, real: real.y });
          });
        }
      }
      const betas = train(d, live, cats, o);
      for (const x of live) {
        if (o - 56 < x.h.from) continue;
        const h = asOf(x, o);
        const level = levelOf(h);
        const all = guesses(x, h, betas);
        all.forEach((g, k) => {
          const real = truth(x, o, HORIZONS[k]);
          if (real) for (const [m, v] of g) note(phase, level, m, k, { guess: v * real.a, real: real.y });
        });
        totals.set(`${o}|${x.key}`, { level, by: all[2] });
      }
    }
  }

  const tests: Forecast["tests"] = {};
  const tried: Forecast["tried"] = [];
  const spreads = {} as Forecast["spreads"];
  const chosen = {} as Record<Level, MethodKey>;
  const missed = (log: Log | undefined, m: MethodKey) => {
    const s = (log?.get(m) ?? []).map(score).map((x) => x.wape);
    return s.length && s.every((w) => w !== null) ? s.reduce((n, w) => n + w!, 0) / s.length : null;
  };
  for (const level of LEVELS) {
    if (level === "cell") continue;
    const log = logs.choose.get(level);
    const base = missed(log, BASELINE);
    let pick: MethodKey = BASELINE;
    let least = base === null ? Infinity : base * (1 - MARGIN);
    for (const m of log?.keys() ?? []) {
      const w = missed(log, m);
      if (w === null) continue;
      tried.push({ level, method: m, wape: w });
      const pairs = score(log!.get(m)![2]).pairs;
      if (m !== BASELINE && w < least && pairs >= MIN_PAIRS) {
        least = w;
        pick = m;
      }
    }
    chosen[level] = pick;
    const old = log?.get(pick) ?? HORIZONS.map(() => []);
    const fresh = logs.check.get(level);
    if (fresh?.get(pick)) {
      const real = fresh.get(pick)!;
      const scores = real.map(score);
      tests[level] = { method: pick, baseline: BASELINE, score: scores, base: fresh.get(BASELINE)!.map(score), inside: real.map((l, k) => coverage(l, spreadOf(old[k]))), enough: scores[2].pairs >= MIN_PAIRS && scores[2].windows >= 3 };
    }
    // Every replay, old and new, sets the range used from today on.
    spreads[level] = HORIZONS.map((_, k) => spreadOf([...old[k], ...(fresh?.get(pick)?.[k] ?? [])]));
  }
  // Sizes: both ways of sharing out are judged on the same product total, by the method chosen above.
  for (const o of testing ? origins : []) {
    const phase = check.includes(o) ? "check" : "choose";
    const curves = sizeCurves(d, o);
    const weight = new Map(t.branches.map((b) => [b.key, sum(b.h.y, o - 182, o) + 1]));
    for (const x of live) {
      const was = totals.get(`${o}|${x.key}`);
      const total = was && (was.by.get(chosen[was.level]) ?? was.by.get(BASELINE));
      if (total === undefined || !truth(x, o, 30)) continue;
      for (const s of shareOut(inputs.get(x.key)!, o, curves, weight)) {
        const next = cellSales(s.cell, o + 30, 30);
        if (next.days < 15) continue;
        const { q: real, days: a } = next;
        cellLog[phase].own.push({ guess: total * s.own * a, real });
        cellLog[phase].blend.push({ guess: total * s.blend * a, real });
        if (phase === "check") {
          const past = cellSales(s.cell, o, 28);
          cellLog.check.plain.push({ guess: past.days ? (past.q / past.days) * a : 0, real });
        }
      }
    }
  }
  const [own, blend] = [score(cellLog.choose.own).wape, score(cellLog.choose.blend).wape];
  const share: "own" | "blend" = own !== null && blend !== null && own < blend ? "own" : "blend";
  {
    const s = spreadOf([...cellLog.choose[share], ...cellLog.check[share]]);
    spreads.cell = HORIZONS.map(() => s);
    if (cellLog.check[share].length) {
      const mine = score(cellLog.check[share]);
      tests.cell = { method: chosen.steady, baseline: BASELINE, score: [mine], base: [score(cellLog.check.plain)], inside: [coverage(cellLog.check[share], spreadOf(cellLog.choose[share]))], enough: mine.pairs >= MIN_PAIRS };
    }
  }

  // --- Events the owner named ----------------------------------------------------------------
  const events = uplifts(d, t.shop);
  const boost = (n: number) => {
    let b = 1;
    for (const e of events) {
      if (e.ratio === null || e.to < N || e.from >= N + n) continue;
      const days = Math.min(e.to + 1, N + n) - Math.max(e.from, N);
      b += (days / n) * (e.ratio - 1);
    }
    return b;
  };

  // --- From today on ----------------------------------------------------------------------------
  const betas = live.length && N - first >= 120 ? train(d, live, cats, N) : null;
  const soldIn = (h: History): Item["sold"] => [28, 91, 365].map((n) => Math.round(sum(h.y, Math.max(h.from, N - n), N))) as Item["sold"];
  const weekly = (h: History) => {
    const out: number[] = [];
    for (let e = N; out.length < 26; e -= 7) out.push(Math.round(sum(h.y, e - 7, Math.max(0, e))));
    return out.reverse();
  };
  /** Typical pairs a day of the category's selling products, for products with no sales of their own. */
  const typical = new Map(
    t.categories.map((c) => {
      const rates = live.filter((x) => x.category === c.key && N - x.h.from >= 28).map((x) => rate(x.h, 91)).filter((r): r is number => r !== null && r > 0);
      return [c.key, rates.length >= 3 ? median(rates) : null];
    }),
  );

  function item(x: Track, level: Level): Item {
    const h = x.h;
    const days = Math.max(0, N - h.from);
    const sold = soldIn(h);
    const missing: string[] = [];
    const wrap = (state: State, source: Source, rates: number[]): Item => ({
      key: x.key,
      state,
      source,
      days,
      sold,
      missing,
      ranges: HORIZONS.map((n, k) => {
        const guess = rates[k] * n * boost(n);
        return { guess, ...rangeOf(guess, source === chosen[level] ? spreads[level][k] : { low: -1.28, high: 1.65, from: "rough", n: 0 }) };
      }),
    });
    if (days < 56) missing.push(days === 0 ? "It has not been in stock yet." : `${days} days of history; a forecast needs 56.`);
    if (sold[2] < 8) missing.push(`${sold[2]} pairs sold in a year; a forecast needs 8.`);
    if (!missing.length) {
      const g = guesses(x, h, x.category ? betas : null);
      const m = chosen[level] ?? BASELINE;
      const list = g.map((v) => v.get(m) ?? v.get(BASELINE) ?? v.get("mean91"));
      if (list.every((v): v is number => v !== undefined)) return wrap(tests[level]?.enough && days >= 84 ? "evaluated" : "forecast", m, list);
      missing.push("It was out of stock for most of the last 13 weeks.");
    }
    const near = x.category ? typical.get(x.category) : null;
    const seen = Math.min(days, 182);
    const y = sum(h.y, N - seen, N);
    const there = sum(h.a, N - seen, N);
    if (near && days > 0) {
      // The category's typical product counts as 2 pairs (at most 4 weeks) of evidence, so a
      // product that has long been there without selling is not lifted by its category.
      const lent = Math.min(28, 2 / near);
      const r = (y + lent * near) / (there + lent);
      return wrap("basic", y > 0 ? "blend" : "category", [r, r, r]);
    }
    const late = sum(h.y, N - Math.min(days, 91), N) / Math.max(1, sum(h.a, N - Math.min(days, 91), N));
    if (days >= 14 && late > 0) return wrap("basic", "mean91", [late, late, late]);
    if (x.category) missing.push("Fewer than 3 products of its category sell regularly, so there is nothing to compare it with.");
    return { key: x.key, state: "none", source: "category", days, sold, missing, ranges: [] };
  }

  const curves = sizeCurves(d, N);
  const weight = new Map(t.branches.map((b) => [b.key, sum(b.h.y, N - 182, N) + 1]));
  const products = t.products.map((x): ProductOut => {
    const base = item(x, levelOf(x.h));
    const perDay = base.ranges.length ? base.ranges[2].guess / 30 : 0;
    const cells = base.ranges.length
      ? shareOut(inputs.get(x.key)!, N, curves, weight).map((s) => {
          const last = cellSales(s.cell, N, 91);
          const life = Math.max(1, Math.min(91, N - (s.cell.first ?? N)));
          return { v: s.cell.variant, b: s.cell.branch, r: Math.round(perDay * s[share] * 1e5) / 1e5, n: last.q, a: s.cell.first === null ? 0 : Math.round((last.days / life) * 100) / 100 };
        })
      : [];
    return { ...base, cells, weekly: weekly(x.h) };
  });
  const group = (x: Track, level: Level): GroupOut => ({ ...item(x, level), weekly: weekly(x.h) });
  return { shop: group(t.shop, "shop"), branches: t.branches.map((b) => group(b, "branch")), categories: t.categories.map((c) => group(c, "category")), products, tests, spreads, tried, events, replays: testing ? { choose: choose.length, check: check.length } : { choose: 0, check: 0 }, share };
}

/**
 * How sales ran in an event the owner dated, against the eight weeks around
 * it. Used for the next one of the same name; without a past one with enough
 * sales, nothing is assumed.
 */
function uplifts(d: Dataset, shop: Track): Uplift[] {
  const N = d.days;
  return d.events.map((e) => {
    if (e.to < N) return { name: e.name, from: e.from, to: e.to, ratio: null, pairs: 0 };
    let seen = 0;
    let usual = 0;
    for (const p of d.events) {
      if (p === e || p.name.trim().toLowerCase() !== e.name.trim().toLowerCase() || p.to >= N || p.from - 28 < shop.h.from) continue;
      const around = sum(shop.h.y, p.from - 28, p.from) + sum(shop.h.y, p.to + 1, Math.min(N, p.to + 29));
      const days = 28 + Math.max(0, Math.min(N, p.to + 29) - p.to - 1);
      seen += sum(shop.h.y, p.from, p.to + 1);
      usual += (around / days) * (p.to - p.from + 1);
    }
    // Pulled towards "no difference" when few pairs were sold.
    return { name: e.name, from: e.from, to: e.to, ratio: usual >= 10 ? Math.min(3, Math.max(0.3, (seen + 10) / (usual + 10))) : null, pairs: Math.round(seen) };
  });
}
