import { addDays, formatDate } from "@/lib/purchases/constants";

/**
 * Report periods. Every date is a business date (YYYY-MM-DD) in the shop's
 * time zone; weeks start on Monday and the financial year runs April to March.
 * Pure functions, shared by the pages, exports and tests.
 */

export const PERIODS = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "this_week", label: "This week" },
  { value: "last_week", label: "Last week" },
  { value: "last_7", label: "Last 7 days" },
  { value: "last_30", label: "Last 30 days" },
  { value: "last_60", label: "Last 60 days" },
  { value: "last_90", label: "Last 90 days" },
  { value: "last_180", label: "Last 180 days" },
  { value: "this_month", label: "This month" },
  { value: "last_month", label: "Last month" },
  { value: "this_fy", label: "This financial year" },
  { value: "last_fy", label: "Last financial year" },
  { value: "custom", label: "Custom dates" },
] as const;
export type PeriodKey = (typeof PERIODS)[number]["value"];
export type Range = { from: string; to: string };
export type Period = Range & { key: PeriodKey; label: string; /** Set when a longer range was asked for than a report covers. */ shortened: boolean };

/** Three years: enough to compare financial years, and a bound on every query. */
export const MAX_DAYS = 1096;

export const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
export const isPeriod = (v: unknown): v is PeriodKey => PERIODS.some((p) => p.value === v);

const utc = (d: string) => Date.parse(`${d}T00:00:00Z`);
/** Days in a range, both ends included. */
export const daysIn = (r: Range) => Math.round((utc(r.to) - utc(r.from)) / 864e5) + 1;
export const monthStart = (d: string) => `${d.slice(0, 7)}-01`;
/** Monday of the week. */
export const weekStart = (d: string) => addDays(d, -((new Date(utc(d)).getUTCDay() + 6) % 7));
/** 1 April that starts the financial year of a date. */
export const fyStart = (d: string) => `${Number(d.slice(0, 4)) - (Number(d.slice(5, 7)) >= 4 ? 0 : 1)}-04-01`;
/** The same day some months away, held to the end of a shorter month. */
export function addMonths(d: string, months: number) {
  const [y, m, day] = d.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0));
  return `${last.toISOString().slice(0, 8)}${String(Math.min(day, last.getUTCDate())).padStart(2, "0")}`;
}
const min = (a: string, b: string) => (a < b ? a : b);

/** The dates of a named period. Periods still running end today. */
export function resolvePeriod(key: PeriodKey, today: string, custom?: { from?: string; to?: string }): Period {
  const label = PERIODS.find((p) => p.value === key)!.label;
  const make = (from: string, to: string): Period => ({ key, label, from, to, shortened: false });
  const back = (days: number) => make(addDays(today, 1 - days), today);
  switch (key) {
    case "today":
      return make(today, today);
    case "yesterday":
      return make(addDays(today, -1), addDays(today, -1));
    case "this_week":
      return make(weekStart(today), today);
    case "last_week":
      return make(addDays(weekStart(today), -7), addDays(weekStart(today), -1));
    case "last_7":
      return back(7);
    case "last_30":
      return back(30);
    case "last_60":
      return back(60);
    case "last_90":
      return back(90);
    case "last_180":
      return back(180);
    case "this_month":
      return make(monthStart(today), today);
    case "last_month": {
      const end = addDays(monthStart(today), -1);
      return make(monthStart(end), end);
    }
    case "this_fy":
      return make(fyStart(today), today);
    case "last_fy": {
      const end = addDays(fyStart(today), -1);
      return make(fyStart(end), end);
    }
    case "custom": {
      const asked = [custom?.from, custom?.to].filter(isDay).sort();
      const to = min(asked.at(-1) ?? today, today);
      const from = min(asked[0] ?? to, to);
      const earliest = addDays(to, 1 - MAX_DAYS);
      return { key, label, from: from < earliest ? earliest : from, to, shortened: from < earliest };
    }
  }
}

/**
 * What a period is compared with: the same days of the previous week, month
 * or financial year where the period is one, otherwise the days just before it.
 */
export function previousPeriod(p: Period): Range {
  const shift = (move: (d: string) => string): Range => ({ from: move(p.from), to: move(p.to) });
  switch (p.key) {
    case "this_week":
    case "last_week":
      return shift((d) => addDays(d, -7));
    case "this_month":
      return shift((d) => addMonths(d, -1));
    case "last_month":
      return { from: addMonths(p.from, -1), to: addDays(p.from, -1) };
    case "this_fy":
      return shift((d) => addMonths(d, -12));
    case "last_fy":
      return { from: addMonths(p.from, -12), to: addDays(p.from, -1) };
    default:
      return { from: addDays(p.from, -daysIn(p)), to: addDays(p.from, -1) };
  }
}

export const rangeLabel = (r: Range) => (r.from === r.to ? formatDate(r.from) : `${formatDate(r.from)} to ${formatDate(r.to)}`);

// --- Steps along a time axis ------------------------------------------------------

export const GRAINS = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "year", label: "Financial year" },
] as const;
export type Grain = (typeof GRAINS)[number]["value"];

/** A step fine enough to read: days up to two months, weeks up to nine, then months. */
export const grainFor = (r: Range): Grain => (daysIn(r) <= 62 ? "day" : daysIn(r) <= 190 ? "week" : "month");

/** The first day of the step a date falls in; also the step's key. */
export const stepOf = (d: string, g: Grain) => (g === "day" ? d : g === "week" ? weekStart(d) : g === "month" ? monthStart(d) : fyStart(d));
const next = (d: string, g: Grain) => (g === "day" ? addDays(d, 1) : g === "week" ? addDays(d, 7) : addMonths(d, g === "month" ? 1 : 12));

/** Every step a range touches, in order, so days without sales still show as zero. */
export function stepsIn(r: Range, g: Grain) {
  const out: string[] = [];
  for (let d = stepOf(r.from, g); d <= r.to; d = next(d, g)) out.push(d);
  return out;
}

const part = (d: string, o: Intl.DateTimeFormatOptions) => new Date(utc(d)).toLocaleDateString("en-IN", { timeZone: "UTC", ...o });
export function stepLabel(d: string, g: Grain) {
  if (g === "day") return part(d, { day: "numeric", month: "short", year: "numeric" });
  if (g === "week") return `Week of ${part(d, { day: "numeric", month: "short", year: "numeric" })}`;
  if (g === "month") return part(d, { month: "short", year: "numeric" });
  return `FY ${d.slice(0, 4)}-${String(Number(d.slice(2, 4)) + 1).padStart(2, "0")}`;
}
/** Short form for a chart axis. */
export const stepTick = (d: string, g: Grain) => (g === "year" ? stepLabel(d, g).slice(3) : g === "month" ? part(d, { month: "short", year: "2-digit" }) : part(d, { day: "numeric", month: "short" }));
