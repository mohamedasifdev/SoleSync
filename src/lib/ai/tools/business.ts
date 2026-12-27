import "server-only";
import { z } from "zod";
import { inventoryOverview } from "@/lib/inventory/stock";
import type { Table } from "@/lib/reports/types";
import { can, type WorkspaceContext } from "@/lib/rbac/context";
import { branchByName, branchInput, clean, clockOf, figure, fixed, periodInput, PERIOD_VALUES, productInput, reportAllowed, ROWS, runReport, simpleReport, tableData, tool, toQuery, type Ask, type Tool, type ToolResult } from "./common";

/** Lookups in the reports. Each one runs the report a person could open, with that person's permissions. */

const by = <const T extends [string, ...string[]]>(values: T, about = "How to split the table.") => z.enum(values).default(values[0]).describe(about);
const staffed = reportAllowed("sales");
const compare = { compare: z.boolean().default(true).describe("Also give the period before, for comparison.") };
const cmp = (on: boolean) => (on ? {} : { compare: "none" });

/** Sizes that are low or finished. Cashiers get the stock page's list, others the report. */
async function shortStock(ctx: WorkspaceContext, input: Ask, view: "low" | "out"): Promise<ToolResult> {
  if (can(ctx, "reports.all") || can(ctx, "reports.branch")) return simpleReport(ctx, "inventory", input, { view }, { metrics: ["low", "out"], table: "items", noCosts: true });
  const branch = branchByName(ctx, input.branch);
  const o = await inventoryOverview(ctx, branch?.id);
  const rows = o.alerts.filter((a) => (view === "low" ? a.quantity > 0 : a.quantity <= 0));
  const total = view === "low" ? o.lowCount : o.outRows;
  const table: Table = {
    id: "items",
    title: view === "low" ? "Low stock" : "Out of stock",
    columns: [{ key: "name", label: "Product", type: "text" }, { key: "article", label: "Article", type: "code" }, { key: "size", label: "Size", type: "text" }, { key: "colour", label: "Colour", type: "text" }, { key: "branch", label: "Branch", type: "text" }, { key: "quantity", label: "Pairs", type: "int" }],
    rows: rows.slice(0, ROWS).map((r, i) => ({ key: String(i), href: `/w/${ctx.shop.slug}/products/${r.productId}`, cells: { name: r.productName, article: r.articleNumber, size: r.size, colour: r.colour, branch: r.branch, quantity: r.quantity } })),
    total: Math.max(total, rows.length),
    totals: null,
    empty: view === "low" ? "No size is running low." : "No size has sold out.",
  };
  const asOf = await clockOf(ctx);
  return {
    data: { period: "now", branch: clean(o.scope.label), sizes: total, table: tableData(table) },
    blocks: [{ kind: "report", id: `stock-${view}`, title: table.title, period: "Now", branch: o.scope.label, compared: "", asOf, metrics: [{ key: view, label: table.title, type: "int", value: total, help: "" }], chart: null, table, warnings: [], href: `/w/${ctx.shop.slug}/products?stock=${view}` }],
    call: input,
  };
}

const speed = (groups: string[]) => (r: { cells: Record<string, unknown> }) => groups.includes(String(r.cells.speed));
const STOCK_METRICS = ["products", "variants", "pairs", "low", "out", "value"];

export const businessTools: Tool[] = [
  tool({
    name: "business_overview",
    label: "Reading the business overview",
    about: "Headline figures of a period: net sales, returns, revenue, bills, pairs, return rate and stock now; for the owner also gross profit, running costs and estimated operating profit. Use for broad questions about how the shop is doing.",
    allowed: staffed,
    input: z.strictObject({ ...periodInput, ...branchInput, ...compare }),
    run: (ctx, { compare: c, ...a }) => simpleReport(ctx, "overview", a, cmp(c), { sales: true, table: false, metrics: ["net", "gross", "discount", "refund", "revenue", "cogs", "profit", "opex", "operating", "bills", "average", "pairs", "rate", "stock", "value", "owed"], chart: "trend" }),
  }),
  tool({
    name: "sales_summary",
    label: "Adding up sales",
    about: "Sales of a period: net sales, gross sales, discounts, returns, revenue without GST, GST, bills, pairs, average bill, split by time, hour, category, brand, product, size, colour or branch.",
    allowed: staffed,
    input: z.strictObject({ ...periodInput, ...branchInput, ...productInput, split: by(["time", "hour", "category", "brand", "product", "size", "colour", "branch"]), ...compare }),
    run: (ctx, { split, compare: c, ...a }) => simpleReport(ctx, "sales", a, { view: split, ...cmp(c) }, { sales: true, noCosts: true, drop: ["profit"], rows: split === "time" ? 31 : split === "size" ? 20 : undefined }),
  }),
  tool({
    name: "sales_comparison",
    label: "Comparing sales",
    about: "The same sales figures for two periods side by side, with the difference worked out. Without versus_* it compares with the period just before (the day before for a day, the same days of last month for a month).",
    allowed: staffed,
    input: z.strictObject({
      ...periodInput,
      ...branchInput,
      ...productInput,
      versus_period: z.enum(PERIOD_VALUES).optional().describe("Second period, by name."),
      versus_from: periodInput.from,
      versus_to: periodInput.to,
    }),
    run: async (ctx, { versus_period, versus_from, versus_to, ...a }) => {
      const pick = { sales: true, noCosts: true, table: false as const, chart: false as const, title: "Sales compared" };
      if (!versus_period && !versus_from && !versus_to) return simpleReport(ctx, "sales", a, {}, pick);
      const b = { ...a, period: versus_period, from: versus_from, to: versus_to };
      const [one, two] = await Promise.all([runReport(ctx, "sales", { ...(await toQuery(ctx, a)), compare: "none" }, pick), runReport(ctx, "sales", { ...(await toQuery(ctx, b)), compare: "none" }, pick)]);
      const metrics = one.block.metrics.map((m) => ({ ...m, previous: two.block.metrics.find((x) => x.key === m.key)?.value ?? null }));
      return {
        data: { ...one.data, compared_with: two.data.period, figures: Object.fromEntries(metrics.map((m) => [m.label, figure(m)])) },
        blocks: [{ ...one.block, metrics, compared: two.block.period, warnings: [...new Set([...one.block.warnings, ...two.block.warnings])] }],
        call: { ...fixed(a, one.built), versus_from: two.built.scope.period.from, versus_to: two.built.scope.period.to },
      };
    },
  }),
  tool({
    name: "best_sellers",
    label: "Finding best sellers",
    about: "Products that sold the most pairs in a period, with net sales, stock now and sell-through.",
    allowed: reportAllowed("products"),
    input: z.strictObject({ ...periodInput, ...branchInput, ...productInput }),
    run: (ctx, a) => simpleReport(ctx, "products", a, { view: "best" }, { sales: true, title: "Best sellers", drop: ["profit"] }),
  }),
  tool({
    name: "size_demand",
    label: "Looking at sizes",
    about: "Pairs sold, returned and in stock for each size, and which sizes are selling out. Size systems (UK, EU, US, kids) stay apart.",
    allowed: reportAllowed("products"),
    input: z.strictObject({ ...periodInput, ...branchInput, ...productInput }),
    run: (ctx, a) => simpleReport(ctx, "products", a, { view: "sizes" }, { sales: true, title: "Size demand", table: "demand", rows: 25 }),
  }),
  tool({
    name: "colour_demand",
    label: "Looking at colours",
    about: "Pairs sold, returned and in stock for each colour, and which colours are selling out.",
    allowed: reportAllowed("products"),
    input: z.strictObject({ ...periodInput, ...branchInput, ...productInput }),
    run: (ctx, a) => simpleReport(ctx, "products", a, { view: "colours" }, { sales: true, title: "Colour demand", table: "demand", rows: 15 }),
  }),
  tool({
    name: "stock_summary",
    label: "Counting stock",
    about: "Stock now: pairs, low and finished sizes (for the owner also value at cost), split by branch, product, category, brand, size or colour. For whether one shoe is available use find_products.",
    allowed: reportAllowed("inventory"),
    input: z.strictObject({ ...branchInput, ...productInput, split: by(["branch", "product", "category", "brand", "size", "colour"]) }),
    run: (ctx, { split, ...a }) => simpleReport(ctx, "inventory", a, { view: split }, { metrics: STOCK_METRICS, rows: split === "size" ? 25 : undefined }),
  }),
  tool({
    name: "low_stock",
    label: "Checking low stock",
    about: "Sizes that still have pairs but are at or below their alert level.",
    allowed: (has) => has("inventory.view"),
    input: z.strictObject({ ...branchInput }),
    run: (ctx, a) => shortStock(ctx, a, "low"),
  }),
  tool({
    name: "out_of_stock",
    label: "Checking finished stock",
    about: "Sizes that were stocked at a branch and have no pair left there.",
    allowed: (has) => has("inventory.view"),
    input: z.strictObject({ ...branchInput }),
    run: (ctx, a) => shortStock(ctx, a, "out"),
  }),
  tool({
    name: "fast_moving",
    label: "Finding fast sellers",
    about: "Products in the shop's own \"Fast\" group: many pairs sold in 30 days for what is in stock.",
    allowed: reportAllowed("ageing"),
    input: z.strictObject({ ...branchInput, ...productInput, days: z.number().int().min(7).max(365).default(30).describe("Days of sales to look at.") }),
    run: (ctx, { days, ...a }) => simpleReport(ctx, "ageing", a, { days: String(days), view: "speed" }, { title: "Fast-moving products", metrics: ["fast"], chart: false, only: speed(["Fast"]) }),
  }),
  tool({
    name: "slow_moving",
    label: "Finding slow sellers",
    about: "Products that still sell, but only a few pairs in 30 days.",
    allowed: reportAllowed("ageing"),
    input: z.strictObject({ ...branchInput, ...productInput, days: z.number().int().min(7).max(365).default(30).describe("Days of sales to look at.") }),
    run: (ctx, { days, ...a }) => simpleReport(ctx, "ageing", a, { days: String(days), view: "speed" }, { title: "Slow-moving products", metrics: ["slow"], chart: false, only: speed(["Slow"]) }),
  }),
  tool({
    name: "dead_stock",
    label: "Finding unsold stock",
    about: "Products in stock that have not sold. With days: no sale for at least that many days (for \"not sold in 60 days\" give 60). Without: the shop's own groups not moving, never sold and dead stock.",
    allowed: reportAllowed("ageing"),
    input: z.strictObject({ ...branchInput, ...productInput, days: z.number().int().min(7).max(1095).optional().describe("Days without a sale.") }),
    run: (ctx, { days, ...a }) =>
      simpleReport(ctx, "ageing", a, { view: "speed" }, {
        title: days ? `In stock, no sale for ${days} days or more` : "Stock that is not selling",
        metrics: days ? [] : ["idle", "never", "dead", "deadValue"],
        chart: false,
        // Never sold: judged by how long the pairs have been here, so new arrivals are not called unsold.
        only: (r) => Number(r.cells.stock) > 0 && (days ? Number(r.cells.since ?? r.cells.age ?? -1) >= days : speed(["Not moving", "Never sold", "Dead stock"])(r)),
      }),
  }),
  tool({
    name: "gross_profit",
    label: "Working out gross profit",
    about: "Revenue without GST, cost of goods sold, gross profit and margin of a period, split by time, product, category, brand or branch. Uses the cost kept on each bill.",
    allowed: reportAllowed("profit", "sales.profit"),
    input: z.strictObject({ ...periodInput, ...branchInput, ...productInput, split: by(["time", "product", "category", "brand", "branch"]), ...compare }),
    run: (ctx, { split, compare: c, ...a }) => simpleReport(ctx, "profit", a, { view: split, ...cmp(c) }, { sales: true, metrics: ["revenue", "cogs", "profit", "margin", "missing"], table: "breakdown", chart: "profit", rows: split === "time" ? 31 : undefined }),
  }),
  tool({
    name: "operating_profit",
    label: "Estimating operating profit",
    about: "ESTIMATED operating profit of a period: gross profit less approved running costs, with every line of the calculation.",
    allowed: reportAllowed("profit", "sales.profit"),
    input: z.strictObject({ ...periodInput, ...branchInput, ...compare }),
    run: (ctx, { compare: c, ...a }) => simpleReport(ctx, "profit", a, { view: "time", ...cmp(c) }, { sales: true, title: "Estimated operating profit", metrics: ["revenue", "cogs", "profit", "opex", "operating", "opMargin"], table: "statement", rows: 12, chart: "costs", notes: ["Operating profit is a management estimate, not an accountant's profit."] }),
  }),
  tool({
    name: "expense_summary",
    label: "Adding up expenses",
    about: "Expenses of a period by category, month, branch or payment method, biggest first. Running costs and lasting purchases are separate columns. Supplier payments and stock purchases are not expenses.",
    allowed: reportAllowed("expenses"),
    input: z.strictObject({ ...periodInput, ...branchInput, split: by(["category", "month", "branch", "method"]), ...compare }),
    run: (ctx, { split, compare: c, ...a }) => simpleReport(ctx, "expenses", a, { view: split, ...cmp(c) }),
  }),
  tool({
    name: "supplier_dues",
    label: "Reading supplier balances",
    about: "What the shop owes its suppliers now: total, overdue, and each supplier with its next due date.",
    allowed: reportAllowed("suppliers"),
    input: z.strictObject({ supplier: z.string().trim().min(1).max(60).optional().describe("One supplier, by name.") }),
    run: async (ctx, a) => {
      const want = a.supplier?.toLowerCase();
      const r = await runReport(ctx, "suppliers", { view: "ageing" }, { title: "What is owed to suppliers", people: true, chart: want ? false : "due", metrics: want ? [] : undefined, only: want ? (x) => String(x.cells.name).toLowerCase().includes(want) : undefined, peopleNote: (rows) => (!want || !rows ? null : rows === 1 ? " #1 is the supplier asked for: use the name from the question." : ` These ${rows} suppliers all match the name asked for.`) });
      // Balances are as of now, whatever period the report was opened with.
      return { data: { ...r.data, period: "now" }, blocks: [{ ...r.block, period: "Now" }], call: a };
    },
  }),
  tool({
    name: "purchase_history",
    label: "Reading purchases",
    about: "Goods bought in a period: pairs received and orders by time, product, category, brand or branch, or the list of purchase orders. Amounts only for the owner.",
    allowed: reportAllowed("purchases"),
    input: z.strictObject({ ...periodInput, ...branchInput, ...productInput, split: by(["time", "product", "category", "brand", "branch", "orders"]), ...compare }),
    run: (ctx, { split, compare: c, ...a }) => simpleReport(ctx, "purchases", a, { view: split, ...cmp(c) }, { hide: ["supplier"] }),
  }),
  tool({
    name: "customer_analytics",
    label: "Looking at customers",
    about: "New, returning and repeat customers of a period, average named bill, and the top customers. Names and numbers of customers are not given to you.",
    allowed: reportAllowed("customers"),
    input: z.strictObject({ ...periodInput, ...branchInput, list: by(["top", "new", "returners"], "Which customers to list."), ...compare }),
    run: (ctx, { list, compare: c, ...a }) => simpleReport(ctx, "customers", a, { view: list, ...cmp(c) }, { sales: true, people: true, drop: ["mobile"], chart: "mix" }),
  }),
  tool({
    name: "return_analysis",
    label: "Looking at returns",
    about: "Returns and exchanges of a period: pairs, value, return rate, reasons, or split by product, category, brand, size, colour or branch, or which sizes people swap (exchanges).",
    allowed: reportAllowed("returns"),
    input: z.strictObject({ ...periodInput, ...branchInput, ...productInput, split: by(["reasons", "product", "category", "brand", "size", "colour", "branch", "exchanges"]), ...compare }),
    run: (ctx, { split, compare: c, ...a }) => simpleReport(ctx, "returns", a, { view: split, ...cmp(c) }, { sales: true, rows: split === "size" ? 20 : undefined }),
  }),
  tool({
    name: "payment_methods",
    label: "Reading payments",
    about: "Money received and given back by payment method (cash, UPI, card, bank): cash flow, which is not the same as sales or profit.",
    allowed: reportAllowed("payments"),
    input: z.strictObject({ ...periodInput, ...branchInput, ...compare }),
    run: (ctx, { compare: c, ...a }) => simpleReport(ctx, "payments", a, { view: "day", ...cmp(c) }, { sales: true, title: "Payments by method", table: "methods", chart: "methods" }),
  }),
  tool({
    name: "gst_summary",
    label: "Reading recorded GST",
    about: "GST recorded on bills and credit notes of a period, by rate, HSN code or kind of buyer. Records only: not tax advice and not a filing.",
    allowed: reportAllowed("gst"),
    input: z.strictObject({ ...periodInput, ...branchInput, split: by(["rate", "hsn", "b2b"]) }),
    run: (ctx, { split, ...a }) => simpleReport(ctx, "gst", a, { view: split }, { sales: true, notes: ["These are recorded figures, for checking with an accountant."] }),
  }),
  tool({
    name: "branch_comparison",
    label: "Comparing branches",
    about: "Every branch the person may see, side by side: net sales and change, bills, average bill, return rate, stock, low sizes, unsold products.",
    allowed: reportAllowed("branches"),
    input: z.strictObject({ ...periodInput, ...productInput, ...compare }),
    run: (ctx, { compare: c, ...a }) => simpleReport(ctx, "branches", a, { view: "compare", ...cmp(c) }, { sales: true, table: "branches", rows: 20 }),
  }),
  tool({
    name: "staff_activity",
    label: "Reading staff activity",
    about: "Bills, pairs, net sales, discounts and returns recorded by each person at the counter. Names are not given to you.",
    allowed: reportAllowed("staff"),
    input: z.strictObject({ ...periodInput, ...branchInput }),
    run: (ctx, a) => simpleReport(ctx, "staff", a, { view: "people" }, { sales: true, people: true, chart: false }),
  }),
  tool({
    name: "my_sales",
    label: "Reading your sales",
    about: "The person's own bills, pairs, billed amount and payments taken. For a cashier's questions about their own work. It does not show the shop's sales.",
    allowed: reportAllowed("my-sales"),
    input: z.strictObject({ ...periodInput }),
    run: (ctx, a) => simpleReport(ctx, "my-sales", a, {}, { sales: true, table: "taken" }),
  }),
];
