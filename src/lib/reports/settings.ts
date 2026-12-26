import { z } from "zod";

/** When stock counts as new, slow, dead or too much. Set by the owner; pure, safe on the client. */
export type AnalyticsSettings = {
  /** A product stays "new" this long after it first arrived, whatever it sells. */
  newDays: number;
  /** Fast and slow, in pairs sold in 30 days. */
  fastPairs: number;
  slowPairs: number;
  /** Days without a sale. */
  idleDays: number;
  deadDays: number;
  /** Overstocked: more than this many days of stock at the present rate, and at least this many pairs. */
  overstockDays: number;
  overstockPairs: number;
  /** Fewest exchanges before a size pattern is mentioned. */
  minSample: number;
};

export const DEFAULT_ANALYTICS: AnalyticsSettings = { newDays: 30, fastPairs: 10, slowPairs: 2, idleDays: 60, deadDays: 180, overstockDays: 180, overstockPairs: 10, minSample: 5 };

const days = (label: string, min: number, max: number) => z.number({ error: `${label}: enter a number.` }).int(`${label}: use a whole number.`).min(min, `${label}: at least ${min}.`).max(max, `${label}: at most ${max}.`);
export const analyticsSchema = z
  .object({
    newDays: days("New for", 1, 365),
    fastPairs: days("Fast", 1, 10_000),
    slowPairs: days("Slow", 1, 10_000),
    idleDays: days("Not moving", 7, 730),
    deadDays: days("Dead stock", 14, 1095),
    overstockDays: days("Overstock days", 14, 1095),
    overstockPairs: days("Overstock pairs", 1, 100_000),
    minSample: days("Sample size", 3, 1000),
  })
  .refine((s) => s.slowPairs < s.fastPairs, { path: ["slowPairs"], message: "Slow must be fewer pairs than fast." })
  .refine((s) => s.idleDays < s.deadDays, { path: ["idleDays"], message: "Not moving must be fewer days than dead stock." });

export const analyticsOf = (saved: unknown): AnalyticsSettings => {
  const r = analyticsSchema.safeParse({ ...DEFAULT_ANALYTICS, ...((saved as object | null) ?? {}) });
  return r.success ? r.data : DEFAULT_ANALYTICS;
};
