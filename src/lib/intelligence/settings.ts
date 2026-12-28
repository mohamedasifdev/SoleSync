import { z } from "zod";
import { DEFAULT_PLAN, type PlanSettings } from "./decisions";

/** Buying rules, dated events and picture search of a shop. Set by the owner; pure, safe on the client. */
export type ShopEvent = { id: string; name: string; from: string; to: string };
export type IntelSettings = PlanSettings & {
  /** Special selling days with the dates this shop gave them. SoleSync knows no festival dates of its own. */
  events: ShopEvent[];
  /** The owner has agreed to prepare the product pictures; new ones are then added by themselves. */
  pictures: boolean;
};
export const DEFAULT_INTEL: IntelSettings = { ...DEFAULT_PLAN, events: [], pictures: false };

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date.").refine((d) => new Date(Date.parse(d) || 0).toISOString().startsWith(d), "Choose a real date.");
const whole = (label: string, min: number, max: number) => z.number({ error: `${label}: enter a number.` }).int(`${label}: use a whole number.`).min(min, `${label}: at least ${min}.`).max(max, `${label}: at most ${max}.`);
export const planSchema = z.object({ leadDays: whole("Delivery time", 1, 120), coverDays: whole("Days an order should last", 0, 180) });
export const eventSchema = z
  .object({ name: z.string().trim().min(2, "Give it a name.").max(60), from: day, to: day })
  .refine((e) => e.from <= e.to, { path: ["to"], message: "The last day is before the first." })
  .refine((e) => (Date.parse(e.to) - Date.parse(e.from)) / 864e5 < 60, { path: ["to"], message: "At most 60 days." });
export const MAX_EVENTS = 40;

export function intelOf(saved: unknown): IntelSettings {
  const s = (saved ?? {}) as Partial<IntelSettings>;
  const plan = planSchema.safeParse({ leadDays: s.leadDays ?? DEFAULT_INTEL.leadDays, coverDays: s.coverDays ?? DEFAULT_INTEL.coverDays });
  return {
    ...DEFAULT_INTEL,
    ...(plan.success ? plan.data : {}),
    events: Array.isArray(s.events) ? s.events.filter((e) => eventSchema.safeParse(e).success && typeof e.id === "string").slice(0, MAX_EVENTS) : [],
    pictures: s.pictures === true,
  };
}
