import "server-only";
import { z } from "zod";
import { shopTimeZone } from "@/lib/dashboard/data";
import { catalogOptions } from "@/lib/inventory/catalog";
import { zonedDayStart } from "@/lib/inventory/stock";
import { addDays, todayIn } from "@/lib/purchases/constants";
import { allowedReport, buildReport, type Built } from "@/lib/reports/build";
import { change, show } from "@/lib/reports/format";
import { isDay, PERIODS, rangeLabel } from "@/lib/reports/period";
import { cleanQuery, QUERY_KEYS, type RawQuery } from "@/lib/reports/scope";
import type { Chart, Metric, Row, Table } from "@/lib/reports/types";
import { branchScope, can, type WorkspaceContext } from "@/lib/rbac/context";
import type { Permission } from "@/lib/rbac/permissions";
import { OfflineOperation } from "@/models/Offline";
import { Types } from "mongoose";
import { A_LOSS } from "../grounding";
import type { Block } from "../types";

/**
 * How a lookup is made. A tool names what it needs in shop words (a period, a
 * branch's name); this file turns those into the member's own branches and
 * records and runs the same report the screen shows. No tool accepts a shop,
 * branch or user id, and none writes anything.
 */

export type Has = (p: Permission) => boolean;
/** data: for the model, with every figure already written out. blocks: for the screen. call: the same lookup with its dates fixed. */
export type ToolResult = { data: unknown; blocks: Block[]; call?: Record<string, unknown> };
export type Tool = {
  name: string;
  /** Shown while it runs. */
  label: string;
  about: string;
  allowed: (has: Has) => boolean;
  input: z.ZodType;
  run: (ctx: WorkspaceContext, input: never) => Promise<ToolResult>;
};
export const tool = <S extends z.ZodType>(t: Omit<Tool, "input" | "run"> & { input: S; run: (ctx: WorkspaceContext, input: z.output<S>) => Promise<ToolResult> }): Tool => t as unknown as Tool;

/** Something to tell the model in words, so it can ask or correct itself. Never holds what the member may not know. */
export class ToolProblem extends Error {}

// --- Inputs ---------------------------------------------------------------------------

const day = z.string().refine(isDay, "Use a real date as YYYY-MM-DD.");
const words = (max: number) => z.string().trim().min(1).max(max);
export const PERIOD_VALUES = PERIODS.map((p) => p.value).filter((v) => v !== "custom") as [string, ...string[]];
export const periodInput = {
  period: z.enum(PERIOD_VALUES).optional().describe("Named period. Leave out when from and to are given. Default this_month."),
  from: day.optional().describe("First day, YYYY-MM-DD, for any other period."),
  to: day.optional().describe("Last day, YYYY-MM-DD."),
};
export const branchInput = { branch: words(60).optional().describe("One branch, by its name. Leave out for all branches the person may see.") };
export const productInput = {
  product: words(60).optional().describe("Part of a product name, or its article number."),
  category: words(60).optional().describe("A category or subcategory name."),
  brand: words(60).optional().describe("A brand name."),
};
export type PeriodAsk = { period?: string; from?: string; to?: string };
export type Ask = PeriodAsk & { branch?: string; product?: string; category?: string; brand?: string };

const plainKey = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
/** The one entry meant by a name: the same name first, then the only one containing it. */
function named<T extends { name: string }>(list: T[], name: string): T | null {
  const k = plainKey(name);
  if (!k) return null;
  const same = list.filter((x) => plainKey(x.name) === k);
  if (same.length) return same[0];
  const near = list.filter((x) => plainKey(x.name).includes(k) || k.includes(plainKey(x.name)));
  return near.length === 1 ? near[0] : null;
}

/** A branch of this member by its name or code. Others are answered as if they did not exist. */
export function branchByName(ctx: WorkspaceContext, name: string | undefined) {
  if (!name || /^(all|all branches|every branch)$/i.test(name)) return null;
  const hit = ctx.branches.find((b) => b.code.toLowerCase() === name.toLowerCase()) ?? named(ctx.branches, name);
  if (!hit) throw new ToolProblem(`This person has no branch called "${clean(name)}". Their branches: ${ctx.branches.map((b) => clean(b.name)).join(", ") || "none"}.`);
  return hit;
}

export async function toQuery(ctx: WorkspaceContext, a: Ask): Promise<RawQuery> {
  const q: RawQuery = {};
  if (a.from && a.to && a.from > a.to) throw new ToolProblem("The first day is after the last day.");
  if ((a.from ?? a.to ?? "") > todayIn(await shopTimeZone(ctx))) throw new ToolProblem(`That date is in the future, so there are no records for it. ${can(ctx, "intelligence.view") ? "For expected sales use demand_forecast, up to 30 days ahead." : "This person cannot see forecasts; the owner can."}`);
  if (a.from || a.to) Object.assign(q, { from: a.from ?? a.to, to: a.to ?? a.from });
  else q.period = a.period ?? "this_month";
  const branch = branchByName(ctx, a.branch);
  if (branch) q.branch = branch.id;
  if (a.product) q.q = a.product;
  if (a.category || a.brand) {
    const options = await catalogOptions(ctx);
    const pick = (kind: "category" | "brand", name: string, list: { id: string; name: string }[]) => {
      const hit = named(list, name);
      if (!hit) throw new ToolProblem(`This shop has no ${kind} called "${clean(name)}". It has: ${list.slice(0, 30).map((x) => clean(x.name)).join(", ") || "none"}.`);
      q[kind] = hit.id;
    };
    if (a.category) pick("category", a.category, options.categories.flatMap((c) => [c, ...c.subcategories]));
    if (a.brand) pick("brand", a.brand, options.brands);
  }
  return q;
}

// --- Words for the model ----------------------------------------------------------------

/** Names typed by people: one short line without marks a model could take for structure. */
export const clean = (s: string) => s.replace(/[\p{Cc}\p{Cf}<>{}`|]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 100);
const cell = (v: Row["cells"][string] | undefined, type: Table["columns"][number]["type"], ...labels: unknown[]) => (typeof v === "string" && type !== "date" ? clean(v) || "–" : written(v, type, ...labels));

/** A profit below zero is called a loss in words: a minus sign alone gets dropped when an answer is written. */
const written = (v: Row["cells"][string] | undefined, type: Table["columns"][number]["type"], ...labels: unknown[]) => show(v, type) + (type === "money" && typeof v === "number" && v < 0 && labels.some((l) => /profit/i.test(String(l))) ? ` ${A_LOSS}` : "");

export function figure(m: Metric) {
  const out: Record<string, string> = { value: m.value === null ? "not known" : written(m.value, m.type, m.label) };
  if (m.previous !== undefined && m.previous !== null && m.value !== null) {
    out.before = written(m.previous, m.type, m.label);
    out.difference = show(m.type === "pct" ? Math.round((m.value - m.previous) * 100) / 100 : m.value - m.previous, m.type) + (m.type === "pct" ? " points" : "");
    const by = m.type === "pct" ? null : change(m.value, m.previous);
    if (by !== null) out.change = `${Math.abs(by)}% ${by < 0 ? "less" : "more"}`;
  }
  return out;
}

export function tableData(t: Table) {
  return {
    title: t.title,
    columns: t.columns.map((c) => c.label),
    rows: t.rows.map((r) => t.columns.map((c) => cell(r.cells[c.key], c.type, c.label, r.cells[t.columns[0].key]))),
    ...(t.totals ? { total_of_all_rows: Object.fromEntries(t.columns.filter((c) => t.totals![c.key] !== undefined).map((c) => [c.label, written(t.totals![c.key], c.type, c.label)])) } : {}),
    ...((t.total ?? t.rows.length) > t.rows.length ? { rows_shown: `${t.rows.length} of ${t.total}` } : {}),
    ...(t.rows.length ? {} : { empty: t.empty ?? "Nothing to show." }),
  };
}

// --- Reports ------------------------------------------------------------------------------

export const ROWS = 10;
export type ReportPick = {
  title?: string;
  metrics?: string[];
  /** Table id; the first one when left out, none when false. */
  table?: string | false;
  chart?: string | false;
  rows?: number;
  /** Keeps only some rows; totals are then added up from those. */
  only?: (r: Row, b: Built) => boolean;
  /** The first column names people: the model gets "#1", the screen "#1 Kumar". */
  people?: boolean;
  /** Said with those numbers, for example whose balance #1 is. Never a name the person did not type. */
  peopleNote?: (rows: number) => string | null;
  drop?: string[];
  /** Columns the person sees and the model does not get. */
  hide?: string[];
  /** The answer has nothing to do with costs, so remarks about missing ones are left out. */
  noCosts?: boolean;
  /** Dated sales figures leave out offline bills that are not recorded yet, and say so. */
  sales?: boolean;
  notes?: string[];
};

export const reportAllowed = (key: string, more?: Permission) => (has: Has) => Boolean(allowedReportFor(key, has)) && (!more || has(more));
const allowedReportFor = (key: string, has: Has) => allowedReport({ permissions: { has } } as unknown as WorkspaceContext, key);

export async function runReport(ctx: WorkspaceContext, key: string, query: RawQuery, pick: ReportPick = {}): Promise<{ built: Built; data: Record<string, unknown>; block: Extract<Block, { kind: "report" }> }> {
  // Every row, so that a filter or a total never works on one page of them.
  const built = await buildReport(ctx, key, query, "export");
  if (!built) throw new ToolProblem("This person's role cannot open this information. Only the shop owner can decide that.");
  const { report, head, scope } = built;
  const metrics = pick.metrics ? pick.metrics.flatMap((k) => report.metrics.filter((m) => m.key === k)) : report.metrics;
  const source = pick.table === false ? null : ((pick.table ? report.tables.find((t) => t.id === pick.table) : report.tables[0]) ?? null);
  let table: Table | null = null;
  if (source) {
    const kept = pick.only ? source.rows.filter((r) => pick.only!(r, built)) : source.rows;
    const columns = source.columns.filter((c) => !pick.drop?.includes(c.key));
    const sums = columns.filter((c) => c.sum);
    const totals = !pick.only ? source.totals : kept.length > 1 && sums.length ? Object.fromEntries(sums.map((c) => [c.key, kept.reduce((n, r) => n + (Number(r.cells[c.key]) || 0), 0)])) : null;
    table = { ...source, ...(pick.only ? { title: pick.title ?? source.title, empty: "None found." } : {}), columns, totals: totals && Object.fromEntries(Object.entries(totals).filter(([k]) => columns.some((c) => c.key === k))), rows: kept.slice(0, pick.rows ?? ROWS), total: pick.only ? kept.length : (source.total ?? kept.length), sortable: false };
  }
  const warnings = [...report.warnings.filter((w) => !pick.noCosts || !/recorded cost|purchase price/i.test(w)), ...(pick.notes ?? [])];
  if (scope.products && !scope.products.length) warnings.unshift("No product matches that name, so nothing is included.");
  if (pick.sales) warnings.push(...(await offlineNote(ctx, scope.period, scope.branch?.id)));

  const first = table?.columns[0]?.key ?? "";
  const shown = table && pick.people ? { ...table, rows: table.rows.map((r, i) => ({ ...r, cells: { ...r.cells, [first]: `#${i + 1} ${r.cells[first] ?? ""}`.trim() } })) } : table;
  const numbered = table && pick.people ? { ...table, rows: table.rows.map((r, i) => ({ ...r, cells: { ...r.cells, [first]: `#${i + 1}` } })) } : table;
  const forModel = numbered && pick.hide ? { ...numbered, columns: numbered.columns.filter((c) => !pick.hide!.includes(c.key)) } : numbered;
  const drawn: Chart | null = pick.chart === false ? null : ((pick.chart ? report.charts.find((c) => c.id === pick.chart) : report.charts.find((c) => c.kind !== "heatmap" && !(pick.people && c.kind === "bars"))) ?? null);
  // One point is not a chart.
  const chart = drawn && ("labels" in drawn ? drawn.labels.length > 1 : drawn.kind === "heatmap" || drawn.items.length > 1) ? drawn : null;
  const title = pick.title ?? report.title;
  const dates = built.def.filters.includes("period") ? { period: rangeLabel(scope.period), ...(scope.previous ? { compared_with: rangeLabel(scope.previous) } : {}) } : { period: `now (${head.period})` };
  const href = `/w/${ctx.shop.slug}/reports/${key}?${new URLSearchParams(QUERY_KEYS.flatMap((k) => (scope.filters[k] ? [[k, scope.filters[k]!]] : [])))}`.replace(/\?$/, "");
  return {
    built,
    block: { kind: "report", id: `${key}-${scope.view}`, title, period: head.period, branch: head.branch, compared: head.compared, asOf: head.generated, metrics, chart, table: shown, warnings, href },
    data: {
      title,
      ...dates,
      branch: clean(head.branch),
      read_at: head.generated,
      ...(scope.filterLabels.length ? { filters: scope.filterLabels.map(clean) } : {}),
      ...(metrics.length ? { figures: Object.fromEntries(metrics.map((m) => [m.label, figure(m)])) } : {}),
      ...(forModel ? { table: { ...tableData(forModel), ...(pick.people ? { note: `Names are withheld and shown as #1, #2. Refer to them by that number; the person sees the names in the card.${pick.peopleNote?.(table?.total ?? 0) ?? ""}` } : {}) } } : {}),
      ...(warnings.length ? { must_mention: warnings } : {}),
    },
  };
}

/** The same question with its dates written out, so it can be looked up again later. */
export const fixed = <T extends Ask>(input: T, b: Built): T => ({ ...input, ...(b.def.filters.includes("period") ? { period: undefined, from: b.scope.period.from, to: b.scope.period.to } : {}) });

/** Runs one report and hands it on as a card and as words. */
export async function simpleReport(ctx: WorkspaceContext, key: string, ask: Ask, more: RawQuery, pick: ReportPick = {}): Promise<ToolResult> {
  const r = await runReport(ctx, key, cleanQuery({ ...(await toQuery(ctx, ask)), ...more }), pick);
  return { data: r.data, blocks: [r.block], call: fixed(ask, r.built) };
}

/** The time now at the shop, for figures that are "as of now". */
export const clockOf = async (ctx: WorkspaceContext) => new Date().toLocaleString("en-IN", { timeZone: await shopTimeZone(ctx), day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

/** Bills made offline that have reached the server but are not sales yet. */
export async function offlineWaiting(ctx: WorkspaceContext, range?: { from: string; to: string }, branchId?: string) {
  const all = can(ctx, "sales.all");
  const zone = await shopTimeZone(ctx);
  const [row] = await OfflineOperation.aggregate<{ n: number; paise: number; pairs: number }>([
    { $match: { ...branchScope(ctx), ...(branchId ? { branchId: new Types.ObjectId(branchId) } : {}), ...(all ? {} : { userId: new Types.ObjectId(ctx.userId) }), status: { $in: ["received", "review"] }, ...(range ? { soldAt: { $gte: zonedDayStart(range.from, zone), $lt: zonedDayStart(addDays(range.to, 1), zone) } } : {}) } },
    { $group: { _id: null, n: { $sum: 1 }, paise: { $sum: "$totalPaise" }, pairs: { $sum: "$pairs" } } },
  ]);
  return { bills: row?.n ?? 0, paise: row?.paise ?? 0, pairs: row?.pairs ?? 0 };
}
async function offlineNote(ctx: WorkspaceContext, range: { from: string; to: string }, branchId?: string): Promise<string[]> {
  const w = await offlineWaiting(ctx, range, branchId);
  return w.bills ? [`${w.bills} offline ${w.bills === 1 ? "bill" : "bills"} made in this period, worth ${show(w.paise, "money")}, ${w.bills === 1 ? "is" : "are"} waiting and not counted in these figures.`] : [];
}
