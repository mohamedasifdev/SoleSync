/**
 * Ways to estimate how many pairs will be asked for, and how they are tested
 * against what really happened. Pure arithmetic: no database, no network, no
 * outside service, the same on a laptop and on the server.
 *
 * A series is one number of pairs per day, with the share of the item that
 * was in stock that day. A day without stock says nothing about demand, so
 * every method divides by the stock share instead of counting it as a zero.
 */

export const HORIZONS = [7, 15, 30] as const;
export type Horizon = (typeof HORIZONS)[number];

/** Pairs a day and stock share a day (0 to 1), oldest first. Both end the day before the forecast starts. */
export type History = { y: ArrayLike<number>; a: ArrayLike<number>; /** First day that counts, and one past the last. */ from: number; to: number };

export type MethodKey = "last7" | "mean28" | "mean91" | "smooth" | "trend" | "yearly" | "croston" | "tsb" | "ridge";
export const METHODS: Record<MethodKey, { label: string; about: string; kind: "baseline" | "statistical" | "trained" }> = {
  last7: { label: "Same as last week", about: "The last seven days, repeated.", kind: "baseline" },
  mean28: { label: "Average of 4 weeks", about: "Pairs a day over the last 28 days.", kind: "baseline" },
  mean91: { label: "Average of 13 weeks", about: "Pairs a day over the last 91 days.", kind: "statistical" },
  smooth: { label: "Exponential smoothing", about: "Weekly sales, newer weeks counting more.", kind: "statistical" },
  trend: { label: "Smoothing with a fading trend", about: "Weekly sales with a rise or fall that levels off.", kind: "statistical" },
  yearly: { label: "Same weeks last year", about: "The same days a year ago, scaled to how sales run now.", kind: "statistical" },
  croston: { label: "Croston (SBA)", about: "For items that sell now and then: pairs per sale and days between sales.", kind: "statistical" },
  tsb: { label: "Croston (TSB)", about: "As Croston, and lets the estimate fade when an item stops selling.", kind: "statistical" },
  ridge: { label: "Trained regression", about: "Ridge regression trained on all products of this shop: recent rates, season, discounts, age and category movement.", kind: "trained" },
};
export const BASELINE: MethodKey = "mean28";

/** A day with less than this share of an item in stock tells too little to be used alone. */
const ENOUGH_STOCK = 0.3;

/** Pairs a day over the last n days, counting only what could be sold. Null when nothing could. */
export function rate(h: History, n: number, end = h.to): number | null {
  let y = 0;
  let a = 0;
  for (let i = Math.max(h.from, end - n); i < end; i++) {
    if (h.a[i] < ENOUGH_STOCK) continue;
    y += h.y[i];
    a += h.a[i];
  }
  return a > 0 ? y / a : null;
}

/** Whole weeks ending with the last day, oldest first; null for weeks mostly out of stock. */
function weeks(h: History, max = 104) {
  const out: (number | null)[] = [];
  for (let end = h.to; end - 7 >= h.from && out.length < max; end -= 7) {
    let y = 0;
    let a = 0;
    for (let i = end - 7; i < end; i++) {
      y += h.y[i];
      a += h.a[i];
    }
    out.push(a >= 2 ? (y / a) * 7 : null);
  }
  return out.reverse();
}

function smooth(w: (number | null)[], alpha: number) {
  let level: number | null = null;
  let error = 0;
  for (const x of w) {
    if (x === null) continue;
    if (level === null) level = x;
    else {
      error += Math.abs(x - level);
      level += alpha * (x - level);
    }
  }
  return { level, error };
}

function damped(w: (number | null)[], alpha: number, beta: number, phi: number) {
  const known = w.filter((x): x is number => x !== null);
  if (known.length < 6) return null;
  let level = (known[0] + known[1] + known[2]) / 3;
  let slope = 0;
  let error = 0;
  for (const x of known.slice(1)) {
    const guess = level + phi * slope;
    error += Math.abs(x - guess);
    const next = guess + alpha * (x - guess);
    slope = phi * slope * (1 - beta) + beta * (next - level);
    level = next;
  }
  return { level, slope, error };
}

const best = <T extends { error: number }>(list: (T | null)[]) => list.reduce<T | null>((b, x) => (x && (!b || x.error < b.error) ? x : b), null);

/** Pairs a day expected over the next n days by one method; null when it cannot be used on this history. */
export function estimate(method: Exclude<MethodKey, "ridge">, h: History, n: number): number | null {
  switch (method) {
    case "last7":
      return rate(h, 7) ?? rate(h, 28);
    case "mean28":
      return rate(h, 28) ?? rate(h, 91);
    case "mean91":
      return rate(h, 91) ?? rate(h, 365);
    case "smooth": {
      const w = weeks(h);
      if (w.filter((x) => x !== null).length < 6) return null;
      const s = best([0.1, 0.2, 0.3, 0.5].map((a) => smooth(w, a)));
      return s?.level == null ? null : s.level / 7;
    }
    case "trend": {
      const w = weeks(h, 52);
      const phi = 0.85;
      const s = best([0.2, 0.4].flatMap((a) => [0.05, 0.2].map((b) => damped(w, a, b, phi))));
      if (!s) return null;
      let sum = 0;
      let lift = 0;
      const k = n / 7;
      for (let i = 1; i <= Math.ceil(k); i++) {
        lift += phi ** i * s.slope;
        sum += Math.max(0, s.level + lift) * Math.min(1, k - i + 1);
      }
      return sum / n;
    }
    case "yearly": {
      const start = h.to - 364;
      if (start - 56 < h.from) return null;
      const then = rate(h, 56, start);
      const now = rate(h, 56);
      const same = rate(h, n, start + n);
      if (!then || now === null || same === null) return null;
      return same * Math.min(2.5, Math.max(0.4, now / then));
    }
    case "croston":
    case "tsb": {
      const alpha = 0.15;
      const beta = method === "tsb" ? 0.05 : 0.15;
      let size: number | null = null;
      let gap = 0;
      let every = 0;
      let chance = 0;
      let seen = 0;
      let hits = 0;
      for (let i = Math.max(h.from, h.to - 364); i < h.to; i++) {
        if (h.a[i] < ENOUGH_STOCK) continue;
        gap += h.a[i];
        seen++;
        const x = h.y[i];
        if (x > 0) {
          hits++;
          if (size === null) {
            size = x;
            every = gap;
            chance = 1 / Math.max(1, gap);
          } else {
            size += alpha * (x - size);
            every += alpha * (gap - every);
            chance += beta * (1 - chance);
          }
          gap = 0;
        } else if (size !== null) chance += beta * (0 - chance);
      }
      if (size === null || hits < 2 || seen < 28) return seen >= 28 && size === null ? 0 : null;
      return method === "tsb" ? size * chance : ((1 - alpha / 2) * size) / Math.max(1, every);
    }
  }
}

// --- Trained regression ------------------------------------------------------------

/**
 * Every input is a rate multiplied by something known on the day of the
 * forecast, so a product selling 1 pair and one selling 50 follow the same
 * rule. Training starts from "half the 4-week rate, half the 13-week rate"
 * and moves away from it only as far as the shop's own history supports.
 */
export type Extra = {
  /** Day of the year the forecast starts, 0 to 1. */
  year: number;
  /** Share of pairs sold at a discount over 28 days, less the same over 91 days. */
  discount: number;
  /** Days since the item was first in stock. */
  age: number;
  /** Category's 28-day rate over its 91-day rate, less 1. */
  category: number;
  /** Price against its category: log of the ratio. */
  price: number;
};
const PRIOR = [0, 0.5, 0.5, 0, 0, 0, 0, 0, 0];
export function features(h: History, n: number, x: Extra): number[] | null {
  const r28 = rate(h, 28);
  const r91 = rate(h, 91);
  if (r28 === null || r91 === null) return null;
  const r7 = rate(h, 7) ?? r28;
  const mid = 2 * Math.PI * (x.year + n / 730);
  const base = (r28 + r91) / 2;
  return [r7, r28, r91, base * Math.sin(mid), base * Math.cos(mid), base * Math.max(-1, Math.min(1, x.discount)), base * Math.exp(-x.age / 60), base * Math.max(-1, Math.min(1.5, x.category)), base * Math.max(-1, Math.min(1, x.price))];
}

/** Weighted ridge regression, solved directly. rows: inputs, target rate and weight. */
export function fitRidge(rows: { f: number[]; y: number; w: number }[], lambda = 1): number[] | null {
  const k = PRIOR.length;
  if (rows.length < 120) return null;
  const A = Array.from({ length: k }, () => new Float64Array(k + 1));
  let total = 0;
  for (const { f, y, w } of rows) {
    let r = y;
    for (let i = 0; i < k; i++) r -= PRIOR[i] * f[i];
    for (let i = 0; i < k; i++) {
      for (let j = i; j < k; j++) A[i][j] += w * f[i] * f[j];
      A[i][k] += w * f[i] * r;
    }
    total += w * f[1] * f[1];
  }
  // The pull towards the starting rule fades as evidence grows.
  const pull = lambda * (total / rows.length) * 40;
  for (let i = 0; i < k; i++) {
    for (let j = 0; j < i; j++) A[i][j] = A[j][i];
    A[i][i] += pull + 1e-9;
  }
  for (let i = 0; i < k; i++) {
    let p = i;
    for (let r = i + 1; r < k; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    if (Math.abs(A[p][i]) < 1e-12) return null;
    [A[i], A[p]] = [A[p], A[i]];
    for (let r = 0; r < k; r++) {
      if (r === i) continue;
      const m = A[r][i] / A[i][i];
      for (let c = i; c <= k; c++) A[r][c] -= m * A[i][c];
    }
  }
  return PRIOR.map((b, i) => b + A[i][k] / A[i][i]);
}

export const applyRidge = (beta: number[], f: number[]) => {
  const v = Math.max(
    0,
    f.reduce((s, x, i) => s + x * beta[i], 0),
  );
  // Never further from what was seen than three times the busier of the two rates.
  return Math.min(v, 3 * Math.max(f[1], f[2], f[0] / 2));
};

// --- How wrong a method was ----------------------------------------------------------

export type Outcome = { /** Pairs expected and pairs sold in one tested window. */ guess: number; real: number };
export type Score = { windows: number; pairs: number; mae: number; rmse: number; wape: number | null; bias: number | null };

export function score(list: Outcome[]): Score {
  let abs = 0;
  let sq = 0;
  let real = 0;
  let diff = 0;
  for (const o of list) {
    const e = o.guess - o.real;
    abs += Math.abs(e);
    sq += e * e;
    diff += e;
    real += o.real;
  }
  const n = list.length || 1;
  return { windows: list.length, pairs: real, mae: abs / n, rmse: Math.sqrt(sq / n), wape: real > 0 ? abs / real : null, bias: real > 0 ? diff / real : null };
}

// --- Ranges ----------------------------------------------------------------------------

/** How far real sales fell below and above the estimate, in steps of the estimate's square root. */
export type Spread = { low: number; high: number; /** measured: from this shop's own misses. rough: a textbook spread, widened if the few known misses were wider. */ from: "measured" | "rough"; n: number };
export const ROUGH: Spread = { low: -1.28, high: 1.65, from: "rough", n: 0 };
const step = (guess: number) => Math.sqrt(Math.max(0, guess) + 0.5);

/**
 * The middle 80% of past misses. Never narrower than chance alone makes it:
 * people buying one by one already vary this much, so anything tighter was luck.
 */
export function spreadOf(list: Outcome[]): Spread {
  const z = list.map((o) => (o.real - o.guess) / step(o.guess)).sort((a, b) => a - b);
  if (z.length < 30) {
    const wide = z.length >= 6 ? Math.max(1, Math.sqrt(z.reduce((n, x) => n + x * x, 0) / z.length)) : 1;
    return { low: ROUGH.low * wide, high: ROUGH.high * wide, from: "rough", n: z.length };
  }
  const q = (p: number) => z[Math.min(z.length - 1, Math.max(0, Math.round(p * (z.length + 1)) - 1))];
  return { low: Math.min(-1.28, q(0.1)), high: Math.max(1.28, q(0.9)), from: "measured", n: list.length };
}
export const rangeOf = (guess: number, s: Spread) => ({ low: Math.max(0, guess + s.low * step(guess)), high: guess + s.high * step(guess) });
/** Share of windows whose sales fell inside the range. 80% is the aim. */
export const coverage = (list: Outcome[], s: Spread) => (list.length ? list.filter((o) => { const r = rangeOf(o.guess, s); return o.real >= Math.floor(r.low) && o.real <= Math.ceil(r.high); }).length / list.length : null);
