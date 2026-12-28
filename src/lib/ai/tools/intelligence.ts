import "server-only";
import { z } from "zod";
import type { WorkspaceContext } from "@/lib/rbac/context";
import { normalizeKey, SIZE_SYSTEMS, sizeSystemLabel } from "@/lib/inventory/constants";
import { STATES } from "@/lib/intelligence/engine";
import { rangeOf, ROUGH } from "@/lib/intelligence/models";
import { groupForecasts, loadPlan, type Plan, type ProductPlan } from "@/lib/intelligence/plan";
import { addRanges, buyRows, cellName, guessText, outlook, rangeText, riskText, sourceLabel, stateHelp, systemText, weeklyChart, whole } from "@/lib/intelligence/views";
import { formatDate } from "@/lib/purchases/constants";
import { show } from "@/lib/reports/format";
import type { Chart, Metric, Table } from "@/lib/reports/types";
import type { Block } from "../types";
import { branchByName, branchInput, clean, clockOf, productInput, tableData, tool, ToolProblem, toQuery, type Tool } from "./common";

/**
 * Forecasts and stock advice for the assistant: read from the stored results
 * that the Retail intelligence pages show, never worked out by the model, and
 * never set off by a question. Costs only for those who may see them.
 */

const ROWS = 8;
const has = (p: { name: string; article: string }, text: string) => text.toLowerCase().split(/\s+/).every((w) => `${p.name} ${p.article}`.toLowerCase().includes(w));
type Ask = { branch?: string; product?: string; category?: string; brand?: string };

async function planFor(ctx: WorkspaceContext, a: Ask) {
  branchByName(ctx, a.branch);
  const q = await toQuery(ctx, { branch: a.branch, category: a.category, brand: a.brand });
  const one = (v: unknown) => (typeof v === "string" ? v : undefined);
  const at = { branch: one(q.branch), category: one(q.category), brand: one(q.brand) };
  const plan = await loadPlan(ctx, at);
  if (!plan.fresh.run) throw new ToolProblem("No forecast has been calculated for this shop yet. The Retail intelligence page does it in a few seconds; offer that page. Do not guess.");
  const products = a.product ? plan.products.filter((p) => has(p, a.product!)) : plan.products;
  if (a.product && !products.length) throw new ToolProblem(`No product matches "${clean(a.product)}". Ask for its name or article number.`);
  const link = new URLSearchParams(Object.entries({ ...at, q: a.product }).filter((e): e is [string, string] => Boolean(e[1]))).toString();
  return { plan: { ...plan, products }, at, link: (path: string) => `/w/${ctx.shop.slug}/intelligence${path}${link ? `?${link}` : ""}` };
}
const aged = (plan: Plan) => [...plan.fresh.why, ...(plan.fresh.waiting ? [`${plan.fresh.waiting} offline ${plan.fresh.waiting === 1 ? "bill is" : "bills are"} waiting and not in the forecast.`] : [])];
const text = (key: string, label: string) => ({ key, label, type: "text" as const });
const count = (key: string, label: string) => ({ key, label, type: "int" as const });
const report = (o: { id: string; title: string; period: string; plan: Plan; asOf: string; metrics: Metric[]; table: Table | null; chart?: Chart | null; warnings: string[]; href: string }): Block => ({ kind: "report", id: o.id, title: o.title, period: o.period, branch: o.plan.branchLabel, compared: "", asOf: o.asOf, metrics: o.metrics, chart: o.chart ?? null, table: o.table, warnings: o.warnings, href: o.href });

export const intelligenceTools: Tool[] = [
  tool({
    name: "demand_forecast",
    label: "Reading the forecast",
    about: "Pairs expected to sell in the NEXT 7, 15 or 30 days, with the likely range, for the shop, a branch, category, brand, product, size or colour, and which products are expected to sell most. The only source for anything about future sales.",
    allowed: (h) => h("intelligence.view"),
    input: z.strictObject({
      days: z.union([z.literal(7), z.literal(15), z.literal(30)]).default(30).describe("7 for a week, 30 for a month."),
      ...branchInput,
      ...productInput,
      size: z.string().trim().min(1).max(12).optional().describe("Size as written on the shoe."),
      size_system: z.enum(SIZE_SYSTEMS.map((s) => s.value) as [string, ...string[]]).optional().describe("Only when the person says which system."),
      colour: z.string().trim().min(1).max(40).optional().describe("Colour in English."),
    }),
    run: async (ctx, a) => {
      const { plan, at, link } = await planFor(ctx, a);
      const k = [7, 15, 30].indexOf(a.days) as 0 | 1 | 2;
      const run = plan.fresh.run!;
      const asOf = await clockOf(ctx);
      const parts = Boolean(a.size || a.colour);
      const notes = [...aged(plan)];
      let rows: { p: ProductPlan; guess: number; range: string }[];
      let total: { guess: number; low: number; high: number } | null;
      let state = "";
      let chart: Chart | null = null;
      if (parts) {
        const wanted = (p: ProductPlan) => p.cells.filter((c) => (!a.size || normalizeKey(c.size) === normalizeKey(a.size)) && (!a.colour || c.colour.toLowerCase().includes(a.colour.toLowerCase())) && (!a.size_system || p.sizeSystem === a.size_system));
        const found = plan.products.flatMap((p) => {
          const cells = wanted(p);
          return cells.length ? [{ p, guess: cells.reduce((n, c) => n + c.perDay, 0) * a.days }] : [];
        });
        if (!found.length) throw new ToolProblem("No product has this size or colour. Say so.");
        const systems = [...new Set(found.map((f) => f.p.sizeSystem))];
        if (a.size && systems.length > 1) throw new ToolProblem(`Size ${clean(a.size)} exists in ${systems.map(sizeSystemLabel).join(", ")}. They are different sizes. Ask which system is meant, or look up each with size_system.`);
        rows = found.filter((f) => f.p.state !== "none").map((f) => ({ ...f, range: "" }));
        const guess = rows.reduce((n, r) => n + r.guess, 0);
        const s = run.spreads?.cell?.[k] ?? ROUGH;
        total = rows.length ? { guess, ...rangeOf(guess, s) } : null;
        notes.push("Single sizes and colours sell by ones and twos: the figure is their share of the product's forecast, and only a guide.");
      } else {
        rows = plan.products.filter((p) => p.ranges.length).map((p) => ({ p, guess: p.ranges[k].guess, range: rangeText(p.ranges[k]) }));
        if (a.product) {
          total = addRanges(plan.products.map((p) => p.ranges))[k] ?? null;
          if (plan.products.length === 1) {
            const p = plan.products[0];
            state = `${STATES[p.state].label}. ${stateHelp[p.state]}${total ? ` Method: ${sourceLabel(p.source)}.` : ""}`;
            chart = weeklyChart("weekly", "Pairs sold and expected", run.to, p);
            if (!total) notes.push(`There is no forecast for it. Missing: ${p.missing.join(" ") || "sales history"}`);
          }
        } else {
          const [shop, branch, category] = await Promise.all((["shop", "branch", "category"] as const).map((l) => groupForecasts(ctx, run._id, l)));
          const o = outlook(plan, { shop, branch, category }, at);
          total = o.ranges[k] ?? null;
          state = `${STATES[o.state].label}. ${stateHelp[o.state]}`;
          chart = weeklyChart("weekly", "Pairs sold and expected", run.to, o);
          const test = plan.whole && !plan.filtered ? run.tests.shop : undefined;
          if (test?.enough && test.score[k]?.wape != null) state += ` On past weeks it had not seen, it was off by ${whole(test.score[k].wape! * 100)}% of the pairs sold.`;
          if (!total) notes.push(`There is no forecast. Missing: ${o.missing.join(" ") || "sales history"}`);
        }
      }
      rows.sort((x, y) => y.guess - x.guess);
      const metrics: Metric[] = total ? [{ key: "expected", label: `Pairs expected in ${a.days} days`, type: "int", value: Math.round(total.guess), help: "" }, { key: "low", label: "Likely at least", type: "int", value: Math.floor(total.low), help: "Four times out of five the sales fall between these two." }, { key: "high", label: "Likely at most", type: "int", value: Math.ceil(total.high), help: "" }] : [];
      const table: Table | null = rows.length > 1 || parts ? { id: "forecast", title: "Expected to sell most", columns: [text("name", "Product"), text("article", "Article"), text("expected", "Expected pairs"), ...(parts ? [] : [text("range", "Likely range")]), count("stock", "In stock, all sizes")], rows: rows.slice(0, ROWS).map(({ p, guess, range }) => ({ key: p.id, cells: { name: p.name, article: p.article, expected: guessText(guess), range, stock: p.stock } })), total: rows.length } : null;
      const period = `Next ${a.days} days from ${formatDate(plan.today)}`;
      const asked = [a.product, a.category, a.brand, a.size && `${a.size_system ? `${systemText(a.size_system)} ` : "size "}${a.size}`, a.colour].filter(Boolean).map((x) => clean(String(x))).join(", ");
      return {
        data: {
          read_at: asOf, forecast_for: period, branch: clean(plan.branchLabel), ...(asked ? { filters: asked } : {}), from_sales_up_to: run.to,
          ...(total ? { expected: `${guessText(total.guess)} ${total.guess < 1.5 ? "pair" : "pairs"}`, likely_range: `${rangeText(total)} pairs` } : { result: "No forecast: too little history." }),
          ...(state ? { how_sure: state } : {}),
          ...(table ? { table: tableData(table) } : {}),
          must_mention: [...(total ? ["This is an estimate from past sales, not a promise: give the likely range with it."] : []), ...notes],
        },
        blocks: [report({ id: "forecast", title: asked ? `Forecast: ${asked}` : "Demand forecast", period, plan, asOf, metrics, table, chart: parts ? null : chart, warnings: [...(total ? ["An estimate from past sales, not a promise."] : []), ...notes], href: a.product && plan.products.length === 1 ? `/w/${ctx.shop.slug}/intelligence/products/${plan.products[0].id}` : link("/demand") })],
        call: a,
      };
    },
  }),
  tool({
    name: "stock_advice",
    label: "Working through the stock advice",
    about: "Advice from forecast and stock together. topic order: what to order now, how many pairs of which size, why. topic dead: products at risk of becoming dead stock, with reasons. topic move: which branch needs pairs and which can spare them. Advice only: nothing is ordered or moved.",
    allowed: (h) => h("intelligence.view"),
    input: z.strictObject({ topic: z.enum(["order", "dead", "move"]), ...branchInput, ...productInput }),
    run: async (ctx, a) => {
      const { plan, link } = await planFor(ctx, a);
      const asOf = await clockOf(ctx);
      const notes = aged(plan);
      let title: string;
      let href: string;
      let metrics: Metric[];
      let table: Table;
      let basis: string;
      if (a.topic === "order") {
        const { now, soon } = buyRows(plan);
        [title, href, basis] = ["What to order now", link("/restock"), "Expected sales until the delivery and for the days it should last, plus a reserve, less stock and pairs already on order."];
        const cost = plan.costs && plan.products.every((p) => p.buyCost !== null) ? plan.products.reduce((n, p) => n + p.buyCost!, 0) : null;
        metrics = [{ key: "buy", label: "Pairs to order", type: "int", value: now.reduce((n, r) => n + r.buy, 0), help: "" }, { key: "soon", label: "Products to order within two weeks", type: "int", value: soon.length, help: "" }, ...(cost !== null ? [{ key: "cost", label: "Estimated cost", type: "money", value: cost, help: "At the last cost of each size." } as Metric] : [])];
        table = {
          id: "order", title, columns: [text("name", "Product"), text("branch", "Branch"), count("buy", "Order"), text("sizes", "Sizes"), count("stock", "In stock"), count("incoming", "On order"), text("why", "State")],
          rows: now.slice(0, ROWS).map((r) => ({ key: `${r.product.id}${r.branch.id}`, cells: { name: `${r.product.name} (${r.product.article})`, branch: r.branch.name, buy: r.buy, sizes: r.cells.slice(0, 5).map((c) => `${cellName(r.product, c)}: ${c.advice.buy}`).join(", ") + (r.cells.length > 5 ? ` and ${r.cells.length - 5} more` : ""), stock: r.stock, incoming: r.incoming, why: riskText(r.risk, r.stock) } })),
          total: now.length, empty: "Nothing has reached its reorder point.",
        };
        if (now.some((r) => r.product.moves.some((m) => m.to === r.branch.id))) notes.push("Another branch can spare some of these pairs, so look at moving them before ordering.");
        notes.push("Nothing is ordered by itself. The restock page can prepare a purchase order to check.");
      } else if (a.topic === "dead") {
        const LEVEL = { dead: "Likely dead stock", slow: "Slow", watch: "Keep an eye on it", none: "" } as const;
        const list = plan.products.filter((p) => p.stock > 0 && (p.risk.level !== "none" || a.product)).sort((x, y) => y.risk.points - x.risk.points || y.stock - x.stock);
        [title, href, basis] = ["Risk of dead stock", link("/slow-stock"), "Fixed rules with points, not a trained model."];
        const stuck = list.filter((p) => p.risk.level === "dead" || p.risk.level === "slow");
        const cost = plan.costs && stuck.every((p) => p.stockCost !== null) ? stuck.reduce((n, p) => n + p.stockCost!, 0) : null;
        metrics = [{ key: "dead", label: "Likely dead stock", type: "int", value: list.filter((p) => p.risk.level === "dead").length, help: "Products" }, { key: "slow", label: "Slow", type: "int", value: list.filter((p) => p.risk.level === "slow").length, help: "Products" }, ...(cost !== null ? [{ key: "cost", label: "Cost of these pairs", type: "money", value: cost, help: "" } as Metric] : [])];
        table = {
          id: "dead", title, columns: [text("name", "Product"), text("level", "Risk"), count("stock", "In stock"), text("why", "Why"), text("do", "Worth trying")],
          rows: list.slice(0, ROWS).map((p) => ({ key: p.id, cells: { name: `${p.name} (${p.article})`, level: LEVEL[p.risk.level] || "No sign of it", stock: p.stock, why: p.risk.reasons.map((r) => r.text).join(". "), do: p.risk.actions.slice(0, 2).join(". ") } })),
          total: list.length, empty: "No product shows signs of slow stock.",
        };
        if (list.some((p) => p.risk.seasonal)) notes.push("Some of these may only be out of season.");
      } else {
        if (plan.branches.length < 2) throw new ToolProblem("Moving pairs needs at least two branches, and this person sees one. Say so.");
        const names = new Map(plan.branches.map((b) => [b.id, b.name]));
        const list = plan.products.flatMap((p) => p.moves.map((m) => ({ p, m }))).sort((x, y) => y.m.quantity - x.m.quantity);
        [title, href, basis] = ["Pairs to move between branches", link("/branches"), "The branch giving keeps enough for its own expected sales. Pairs set aside for offline counters are never suggested."];
        const need = new Map<string, number>();
        for (const { m } of list) need.set(m.to, (need.get(m.to) ?? 0) + m.quantity);
        metrics = [...need].sort((x, y) => y[1] - x[1]).slice(0, 4).map(([b, n]) => ({ key: b, label: `${names.get(b)} needs`, type: "int", value: n, help: "Pairs from other branches." }));
        table = {
          id: "move", title, columns: [text("name", "Product"), text("size", "Size"), text("from", "From"), text("to", "To"), count("n", "Pairs")],
          rows: list.slice(0, ROWS).map(({ p, m }) => ({ key: `${m.v}${m.from}${m.to}`, cells: { name: `${p.name} (${p.article})`, size: cellName(p, m), from: names.get(m.from) ?? "", to: names.get(m.to) ?? "", n: m.quantity } })),
          total: list.length, empty: "No branch can spare pairs that another one needs.",
        };
        notes.push("Nothing is moved by itself. The branches page can prepare a transfer to check.");
      }
      return {
        data: { read_at: asOf, title, branch: clean(plan.branchLabel), basis, figures: Object.fromEntries(metrics.map((m) => [clean(m.label), show(m.value, m.type)])), table: tableData(table), must_mention: notes },
        blocks: [report({ id: `advice-${a.topic}`, title, period: `Now, with the forecast from sales up to ${formatDate(plan.fresh.run!.to)}`, plan, asOf, metrics, table, warnings: [basis, ...notes], href })],
        call: a,
      };
    },
  }),
];
