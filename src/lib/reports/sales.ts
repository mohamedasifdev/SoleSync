import "server-only";
import { compareSizes } from "@/lib/inventory/constants";
import { payLabel } from "@/lib/sales/constants";
import { addTallies, cogsPaise, costKnown, emptyTally, grossProfitPaise, gstPaise, knownRevenuePaise, liveBilled, netPaise, pairsReturned, pairsSold, revenuePaise, tally, tallyAll, type Dimension, type Tally } from "@/lib/sales/tally";
import { CashEntry, Sale } from "@/models/Sales";
import { namesOf } from "./names";
import { stepLabel, stepOf, stepTick, stepsIn, type Range } from "./period";
import { oid, reportHref, salesScope, sizeName, type ReportScope } from "./scope";
import { average, pct, round2, type Column, type Metric, type Report, type Row } from "./types";

export type Body = Omit<Report, "key" | "title">;

/** Comparison is one extra query, made only when asked for. */
export async function withPrevious<T>(s: ReportScope, load: (r: Range) => Promise<T>): Promise<[T, T | null]> {
  return Promise.all([load(s.period), s.previous ? load(s.previous) : null]);
}

const HELP = {
  net: "What customers were charged, GST included, less everything given back.",
  gross: "Goods at the price charged, before discounts.",
  discounts: "Discounts on items and on whole bills.",
  returns: "Value of goods returned, exchanged and on cancelled bills.",
  revenue: "Net sales without GST and rounding. GST is collected for the government and is not income.",
  gst: "GST charged on bills less GST on goods given back.",
  bills: "Bills made, without cancelled ones. An exchange makes one more bill.",
  average: "Billed amount divided by bills, before returns.",
};

export function salesMetrics(t: Tally, p: Tally | null): Metric[] {
  const m = (key: string, label: string, type: Metric["type"], get: (t: Tally) => number | null, help: string, better?: Metric["better"]): Metric => ({ key, label, type, value: get(t), previous: p ? get(p) : undefined, help, better });
  return [
    m("net", "Net sales", "money", netPaise, HELP.net, "up"),
    m("revenue", "Revenue without GST", "money", revenuePaise, HELP.revenue, "up"),
    m("bills", "Bills", "int", (x) => x.bills, HELP.bills, "up"),
    m("average", "Average bill", "money", (x) => average(liveBilled(x), x.bills), HELP.average, "up"),
    m("pairs", "Pairs sold", "int", pairsSold, "Pairs on bills that were not cancelled, before returns.", "up"),
    m("returned", "Pairs returned", "int", pairsReturned, "Pairs brought back for a refund or an exchange in this period, whenever they were bought.", "down"),
  ];
}

/** The columns every sales table shares. Profit is added only for those who may see it. */
function salesColumns(s: ReportScope, first: Column[], bills: boolean): Column[] {
  return [
    ...first,
    ...(bills ? [{ key: "bills", label: "Bills", type: "int", sum: true } as Column] : []),
    { key: "pairs", label: "Pairs sold", type: "int", sum: true },
    { key: "gross", label: "Gross sales", type: "money", sum: true },
    { key: "discount", label: "Discounts", type: "money", sum: true },
    { key: "billed", label: "Billed", type: "money", sum: true },
    { key: "refund", label: "Returns", type: "money", sum: true },
    { key: "net", label: "Net sales", type: "money", sum: true },
    { key: "revenue", label: "Taxable value", type: "money", sum: true },
    { key: "gst", label: "GST", type: "money", sum: true },
    ...(bills ? [{ key: "average", label: "Average bill", type: "money" } as Column] : []),
    ...(s.profit ? [{ key: "profit", label: "Gross profit", type: "money" } as Column] : []),
  ];
}
const salesCells = (s: ReportScope, t: Tally) => ({
  bills: t.bills,
  pairs: pairsSold(t),
  gross: t.gross,
  discount: t.discount,
  billed: t.billed,
  refund: t.refund,
  net: netPaise(t),
  revenue: revenuePaise(t),
  gst: gstPaise(t),
  average: average(liveBilled(t), t.bills),
  ...(s.profit ? { profit: grossProfitPaise(t) } : {}),
});

/** What to say when some goods sold have no recorded cost. */
export function costWarnings(t: Tally): string[] {
  const out: string[] = [];
  const missing = t.pairs - t.knownPairs;
  const value = t.taxable - t.knownTaxable;
  if (missing > 0) out.push(`${missing} of ${t.pairs} pairs billed have no recorded cost, worth ₹${(value / 100).toLocaleString("en-IN")} without GST. They are left out of cost of goods and gross profit.`);
  if (t.productCostPairs > 0) out.push(`${t.productCostPairs} of ${t.pairs} pairs use the purchase price on the product, because no goods receipt was recorded before the sale. Those costs are less certain.`);
  return out;
}

const DIMENSION: Record<string, Dimension> = { time: "date", hour: "hour", product: "product", variant: "variant", category: "category", brand: "brand", size: "size", colour: "colour", branch: "branch", cashier: "cashier", customer: "customer" };

/** Rows for one view, named and sorted, with the filter that opens each one. */
export async function breakdown(s: ReportScope, view: string, range: Range = s.period): Promise<(Tally & { drill: Record<string, string>; code?: string })[]> {
  const rows = await tally(salesScope(s, range), DIMENSION[view], s.timeZone);
  if (view === "time") {
    const by = new Map<string, Tally[]>();
    for (const r of rows) by.set(stepOf(r.key, s.grain), [...(by.get(stepOf(r.key, s.grain)) ?? []), r]);
    return stepsIn(range, s.grain).map((d, i, all) => {
      const last = i + 1 < all.length ? all[i + 1] : null;
      const to = last ? new Date(Date.parse(`${last}T00:00:00Z`) - 864e5).toISOString().slice(0, 10) : range.to;
      return { ...addTallies(by.get(d) ?? [], d, stepLabel(d, s.grain)), drill: { from: d < range.from ? range.from : d, to, period: "" } };
    });
  }
  if (view === "hour") {
    const by = new Map(rows.map((r) => [r.key, r]));
    const hours = [...by.keys()].map(Number);
    const [a, b] = hours.length ? [Math.min(9, ...hours), Math.max(21, ...hours)] : [9, 21];
    const clock = (h: number) => `${h % 12 || 12} ${h % 24 < 12 ? "am" : "pm"}`;
    return Array.from({ length: b - a + 1 }, (_, i) => {
      const h = a + i;
      return { ...(by.get(String(h).padStart(2, "0")) ?? emptyTally(String(h))), label: `${clock(h)} to ${clock(h + 1)}`, drill: { hour: String(h) } };
    });
  }
  const named = view === "category" || view === "brand" ? await namesOf(s.ctx, view) : null;
  const branch = new Map(s.branches.map((b) => [b.id, b.name]));
  const drill = (t: Tally): Record<string, string> => {
    if (view === "category" || view === "brand" || view === "cashier" || view === "branch" || view === "colour") return t.key ? { [view]: t.key } : {};
    if (view === "customer") return { customer: t.key || "walk-in" };
    if (view === "size") return { size: t.key };
    return {};
  };
  const out = rows.map((t) => ({
    ...t,
    label: named ? named(t.key) : view === "branch" ? (branch.get(t.key) ?? t.label) : view === "size" ? sizeName(t.key) : view === "customer" && !t.key ? "Walk-in customers" : t.label || "Not recorded",
    drill: view === "product" ? { product: t.key } : drill(t),
  }));
  return view === "size" ? out.sort((a, b) => a.sub.localeCompare(b.sub) || compareSizes(a.key.split("|")[1], b.key.split("|")[1])) : out.sort((a, b) => netPaise(b) - netPaise(a) || a.label.localeCompare(b.label));
}

export const NOUN: Record<string, string> = { time: "Period", hour: "Hour", product: "Product", variant: "Product", category: "Category", brand: "Brand", size: "Size", colour: "Colour", branch: "Branch", cashier: "Cashier", customer: "Customer" };
const BILL_VIEWS = new Set(["time", "hour", "branch", "cashier", "customer"]);

const SALES_NOTES = [
  "Net sales are billed amounts less returns, exchanges and cancelled bills. A return counts on the day the goods came back.",
  "An exchange is one return and one new bill, so the replacement is not counted twice.",
  "Taxable value and GST are after returns.",
];

export async function salesReport(s: ReportScope): Promise<Body> {
  if (s.view === "bills") return billList(s);
  if (s.view === "method") return methodReport(s);
  const [[total, before], rows, old] = await Promise.all([withPrevious(s, (r) => tallyAll(salesScope(s, r))), breakdown(s, s.view), s.view === "time" && s.previous ? breakdown(s, "time", s.previous) : null]);
  const bills = BILL_VIEWS.has(s.view);
  const table: Row[] = rows.map((r) => ({ key: r.key || "none", cells: { name: r.label, code: r.sub, ...salesCells(s, r) }, href: Object.values(r.drill).some(Boolean) ? reportHref(s, "sales", { ...r.drill, view: "bills" }) : undefined }));
  const first: Column[] = [{ key: "name", label: NOUN[s.view], type: "text" }, ...(s.view === "product" ? [{ key: "code", label: "Article", type: "code" } as Column] : s.view === "variant" ? [{ key: "code", label: "Size and colour", type: "text" } as Column] : [])];
  const top = rows.slice(0, 10).filter((r) => netPaise(r) > 0);
  const ordered = s.view === "size" ? rows : top;
  return {
    metrics: salesMetrics(total, before),
    charts:
      s.view === "time"
        ? [trendChart(s, rows, old)]
        : s.view === "hour"
          ? [{ id: "hours", kind: "columns", type: "money", title: "Net sales by hour of the day", labels: rows.map((r) => r.label), ticks: rows.map((r) => r.label.split(" to ")[0]), series: [{ name: "Net sales", values: rows.map(netPaise) }], wide: true }]
          : ordered.length
            ? [{ id: "top", kind: "bars", type: "money", title: s.view === "size" ? "Net sales by size" : `Top ${NOUN[s.view].toLowerCase()}${ordered.length > 1 ? "s" : ""} by net sales`.replace("categorys", "categories").replace("branchs", "branches"), items: ordered.slice(0, 24).map((r) => ({ label: r.label, sub: s.view === "product" || s.view === "variant" ? r.sub : undefined, value: netPaise(r) })), wide: true }]
            : [],
    tables: [
      {
        id: "breakdown",
        title: `Sales by ${NOUN[s.view].toLowerCase()}`,
        columns: salesColumns(s, first, bills),
        rows: table,
        totals: rows.length > 1 ? { ...salesCells(s, total) } : null,
        empty: "No sales in this period.",
      },
    ],
    warnings: s.profit ? costWarnings(total) : [],
    notes: [...SALES_NOTES, ...(s.view === "category" || s.view === "brand" ? [`Past sales are grouped by the ${s.view} the product has today.`] : []), ...(s.view === "cashier" ? ["Returns are taken off the person who made the original bill, whoever took the goods back."] : [])],
  };
}

/** Net sales along the period, with the compared period behind it, step by step. */
export function trendChart(s: ReportScope, rows: Tally[], old: Tally[] | null) {
  return {
    id: "trend",
    kind: rows.length > 45 || old ? ("line" as const) : ("columns" as const),
    type: "money" as const,
    title: "Net sales",
    labels: rows.map((r) => stepLabel(r.key, s.grain)),
    ticks: rows.map((r) => stepTick(r.key, s.grain)),
    series: [{ name: "This period", values: rows.map(netPaise) }, ...(old ? [{ name: "Previous period", previous: true, values: rows.map((_, i) => (old[i] ? netPaise(old[i]) : null)) }] : [])],
    wide: true,
  };
}

/** Money by how it was paid. Split bills count under each method they used. */
async function methodReport(s: ReportScope): Promise<Body> {
  const { bill = {} } = salesScope(s);
  const match = { shopId: s.ctx.shop.id, branchId: { $in: s.branchIds }, date: { $gte: s.period.from, $lte: s.period.to } };
  const [rows, split, [total, before]] = await Promise.all([
    Sale.aggregate<{ _id: string; bills: number; paise: number }>([{ $match: { ...match, ...bill, status: { $ne: "cancelled" } } }, { $unwind: "$payments" }, { $group: { _id: { m: "$payments.method", s: "$_id" }, paise: { $sum: "$payments.amountPaise" } } }, { $group: { _id: "$_id.m", bills: { $sum: 1 }, paise: { $sum: "$paise" } } }, { $sort: { paise: -1 } }]),
    Sale.countDocuments({ ...match, ...bill, status: { $ne: "cancelled" }, "payments.1": { $exists: true } }),
    withPrevious(s, (r) => tallyAll({ ...salesScope(s, r), products: null, line: {} })),
  ]);
  const paid = rows.reduce((t, r) => t + r.paise, 0);
  return {
    metrics: salesMetrics(total, before),
    charts: rows.length ? [{ id: "methods", kind: "share", type: "money", title: "Billed amount by payment method", items: rows.map((r) => ({ label: payLabel(r._id), value: r.paise })), wide: true }] : [],
    tables: [
      {
        id: "methods",
        title: "Sales by payment method",
        columns: [
          { key: "name", label: "Method", type: "text" },
          { key: "bills", label: "Bills using it", type: "int" },
          { key: "paid", label: "Billed amount", type: "money", sum: true },
          { key: "share", label: "Share", type: "pct" },
        ],
        rows: rows.map((r) => ({ key: r._id, cells: { name: payLabel(r._id), bills: r.bills, paid: r.paise, share: pct(r.paise, paid) } })),
        empty: "No bills in this period.",
      },
    ],
    warnings: s.products || s.filters.size || s.filters.colour ? ["A payment covers the whole bill, so product, size and colour filters do not apply to this view."] : [],
    notes: [`${split} ${split === 1 ? "bill was" : "bills were"} paid with more than one method. Each part is counted under its own method.`, "Cancelled bills are left out. Refunds are not taken off here; Payments and daily cash shows money in and out.", "Exchange value is the worth of goods given back towards a new bill. It is not money received."],
  };
}

const BILL_STATUS: Record<string, string> = { completed: "Completed", part_returned: "Partly returned", returned: "Fully returned", cancelled: "Cancelled" };

/** The bills behind a figure. */
async function billList(s: ReportScope): Promise<Body> {
  const scope = salesScope(s);
  const lines = { ...(scope.products ? { "lines.productId": { $in: scope.products } } : {}), ...scope.line };
  const hour = s.filters.hour && /^\d{1,2}$/.test(s.filters.hour) ? Number(s.filters.hour) : null;
  const match = {
    shopId: scope.shopId,
    branchId: { $in: scope.branchIds },
    date: { $gte: scope.from, $lte: scope.to },
    ...scope.bill,
    ...lines,
    ...(hour === null ? {} : { $expr: { $eq: [{ $hour: { date: { $ifNull: ["$offline.soldAt", "$createdAt"] }, timezone: s.timeZone } }, hour] } }),
  };
  const [total, docs, [sum, before]] = await Promise.all([
    Sale.countDocuments(match),
    Sale.find(match).select("number date branchName customer.name cashierName status totals refundedPaise payments.method exchangeOf").sort({ date: -1, createdAt: -1 }).skip(s.skip).limit(s.limit).lean(),
    withPrevious(s, (r) => tallyAll(salesScope(s, r))),
  ]);
  return {
    metrics: hour === null ? salesMetrics(sum, before) : [],
    charts: [],
    tables: [
      {
        id: "bills",
        title: "Bills",
        note: Object.keys(lines).length ? "Bills with at least one matching item. Amounts are for the whole bill." : undefined,
        columns: [
          { key: "number", label: "Bill", type: "code" },
          { key: "date", label: "Date", type: "date" },
          { key: "branch", label: "Branch", type: "text" },
          { key: "customer", label: "Customer", type: "text" },
          { key: "cashier", label: "Cashier", type: "text" },
          { key: "pairs", label: "Pairs", type: "int" },
          { key: "taxable", label: "Taxable value", type: "money" },
          { key: "gst", label: "GST", type: "money" },
          { key: "total", label: "Bill total", type: "money" },
          { key: "refunded", label: "Given back since", type: "money" },
          { key: "paid", label: "Paid by", type: "text" },
          { key: "status", label: "Status", type: "text" },
        ],
        rows: docs.map((d) => ({
          key: String(d._id),
          href: `/w/${s.ctx.shop.slug}/sales/${d._id}`,
          cells: {
            number: d.number,
            date: d.date,
            branch: d.branchName,
            customer: d.customer?.name ?? "Walk-in",
            cashier: d.cashierName,
            pairs: d.totals.quantity,
            taxable: d.totals.taxablePaise,
            gst: d.totals.cgstPaise + d.totals.sgstPaise + d.totals.igstPaise,
            total: d.totals.totalPaise,
            refunded: d.refundedPaise,
            paid: [...new Set(d.payments.map((p) => payLabel(p.method)))].join(" + "),
            status: BILL_STATUS[d.status] + (d.exchangeOf ? ", exchange" : ""),
          },
        })),
        total,
        totals: null,
        empty: "No bills match these filters.",
      },
    ],
    warnings: [],
    notes: ["\"Given back since\" is everything returned on the bill up to now, which may be after this period. The figures at the top count returns on the day they happened."],
  };
}

// --- Overview --------------------------------------------------------------------

export async function overviewReport(s: ReportScope): Promise<Body> {
  const { stockValue } = await import("./stock");
  const { expenseTotal } = await import("./money");
  const { supplierBalances } = await import("./buying");
  const { customerCounts } = await import("./people");
  const profit = s.profit;
  const [[t, p], rows, old, brands, products, stock, spent, owed, people] = await Promise.all([
    withPrevious(s, (r) => tallyAll(salesScope(s, r))),
    breakdown(s, "time"),
    s.previous ? breakdown(s, "time", s.previous) : null,
    breakdown(s, "category"),
    breakdown(s, "product"),
    stockValue(s),
    profit ? withPrevious(s, (r) => expenseTotal(s, r)) : null,
    s.wholeShop && s.ctx.permissions.has("purchases.finance") ? supplierBalances(s.ctx.shop.id) : null,
    s.ctx.permissions.has("customers.totals") ? withPrevious(s, (r) => customerCounts(s, r)) : null,
  ]);
  const m = (key: string, label: string, type: Metric["type"], get: (t: Tally) => number | null, help: string, better?: Metric["better"], href?: string): Metric => ({ key, label, type, value: get(t), previous: p ? get(p) : undefined, help, better, href });
  const link = (r: string, view?: string) => reportHref(s, r, { view: view ?? "" });
  const operating = (x: Tally, opex: number) => {
    const g = grossProfitPaise(x);
    return g === null ? null : g - opex;
  };
  const metrics: Metric[] = [
    m("net", "Net sales", "money", netPaise, HELP.net, "up", link("sales")),
    m("gross", "Gross sales", "money", (x) => x.gross, HELP.gross, "up"),
    m("discount", "Discounts", "money", (x) => x.discount, HELP.discounts),
    m("refund", "Returns and cancelled bills", "money", (x) => x.refund, HELP.returns, "down", link("returns")),
    m("revenue", "Revenue without GST", "money", revenuePaise, HELP.revenue, "up"),
    m("gst", "GST collected", "money", gstPaise, HELP.gst, undefined, profit ? link("gst") : undefined),
    ...(profit
      ? [
          m("cogs", "Cost of goods sold", "money", (x) => (costKnown(x) ? cogsPaise(x) : null), "The cost kept on each bill line when it was billed, less goods put back into stock.", undefined, link("profit")),
          m("profit", "Gross profit", "money", grossProfitPaise, "Revenue less cost of goods, for goods whose cost is known.", "up", link("profit")),
          { key: "opex", label: "Running costs", type: "money", value: spent![0].operating, previous: spent![1]?.operating, help: "Approved expenses of this period. Goods bought for sale and payments to suppliers are not included.", better: "down", href: link("expenses") } as Metric,
          { key: "operating", label: "Estimated operating profit", type: "money", value: operating(t, spent![0].operating), previous: p ? operating(p, spent![1]!.operating) : undefined, help: "Gross profit less running costs. An estimate for running the shop, not an accountant's profit.", better: "up", href: link("profit") } as Metric,
        ]
      : []),
    m("bills", "Bills", "int", (x) => x.bills, HELP.bills, "up", link("sales", "bills")),
    m("average", "Average bill", "money", (x) => average(liveBilled(x), x.bills), HELP.average, "up"),
    m("pairs", "Pairs sold", "int", pairsSold, "Pairs on bills that were not cancelled, before returns.", "up", link("products")),
    m("perBill", "Pairs per bill", "decimal", (x) => (x.bills ? round2(pairsSold(x) / x.bills) : null), "Pairs sold divided by bills.", "up"),
    m("rate", "Return rate", "pct", (x) => pct(pairsReturned(x), pairsSold(x)), "Pairs brought back in the period for every 100 sold in it. Some were bought earlier.", "down", link("returns")),
    { key: "stock", label: "Pairs in stock now", type: "int", value: stock.pairs, help: "Stock at this moment, not at the end of the period.", href: link("inventory") },
    ...(stock.value === null ? [] : [{ key: "value", label: "Stock value at cost", type: "money", value: stock.value, help: "Pairs in stock now at the last recorded cost of each size.", href: link("inventory") } as Metric]),
    ...(owed ? [{ key: "owed", label: "To pay suppliers", type: "money", value: owed.owed, help: "What the supplier ledger says is owed now, whatever the period.", href: link("suppliers") } as Metric] : []),
    ...(people ? [{ key: "customers", label: "Known customers who bought", type: "int", value: people[0].buyers, previous: people[1]?.buyers, help: "Different customers with a name on their bill. Walk-in bills cannot be counted as people.", better: "up", href: link("customers") } as Metric] : []),
  ];
  return {
    metrics,
    charts: [
      trendChart(s, rows, old),
      ...(profit ? [{ id: "costs", kind: "columns" as const, type: "money" as const, title: "Revenue and running costs", note: "Without GST", labels: rows.map((r) => r.label), ticks: rows.map((r) => stepTick(r.key, s.grain)), series: [{ name: "Revenue", values: rows.map(revenuePaise) }, { name: "Running costs", values: rows.map((r) => spent![0].byDate.filter(([d]) => stepOf(d, s.grain) === r.key).reduce((n, [, v]) => n + v, 0)) }], wide: true }] : []),
      { id: "best", kind: "bars", type: "int", title: "Best sellers", note: "Pairs after returns", items: [...products].sort((a, b) => b.pairs - b.backPairs - (a.pairs - a.backPairs)).slice(0, 6).filter((r) => r.pairs > r.backPairs).map((r) => ({ label: r.label, sub: r.sub, value: r.pairs - r.backPairs })) },
      { id: "categories", kind: "bars", type: "money", title: "Net sales by category", items: brands.slice(0, 6).filter((r) => netPaise(r) > 0).map((r) => ({ label: r.label, value: netPaise(r) })) },
    ],
    tables: [
      {
        id: "summary",
        title: "How net sales become profit",
        columns: [{ key: "name", label: "Line", type: "text" }, { key: "amount", label: "Amount", type: "money" }, ...(p ? [{ key: "before", label: "Previous period", type: "money" } as Column] : [])],
        rows: statement(t, p, spent ? [spent[0].operating, spent[1]?.operating ?? null] : null),
        totals: null,
      },
    ],
    warnings: profit ? costWarnings(t) : [],
    notes: [...SALES_NOTES, "Stock, stock value and supplier balances are as they are now."],
  };
}

/** Each line follows from the ones above it. Costs and profit only when `spent` is given. */
function statement(t: Tally, p: Tally | null, spent: [number, number | null] | null): Row[] {
  const line = (key: string, name: string, get: (x: Tally) => number | null): Row => ({ key, cells: { name, amount: get(t), before: p ? get(p) : null } });
  const missing = t.pairs > t.knownPairs;
  return [
    line("gross", "Gross sales", (x) => x.gross),
    line("discount", "Less discounts", (x) => -x.discount),
    line("added", "GST added on top and rounding", (x) => x.billed - (x.gross - x.discount)),
    line("refund", "Less returns, exchanges and cancelled bills", (x) => -x.refund),
    line("net", "Net sales", netPaise),
    line("gst", "Less GST in net sales, and rounding", (x) => revenuePaise(x) - netPaise(x)),
    line("revenue", "Revenue without GST", revenuePaise),
    ...(spent
      ? [
          ...(missing ? [line("unknown", "Less revenue of goods with no recorded cost", (x) => knownRevenuePaise(x) - revenuePaise(x))] : []),
          line("cogs", "Less cost of goods sold", (x) => (costKnown(x) ? -cogsPaise(x) : null)),
          line("profit", "Gross profit", grossProfitPaise),
          { key: "opex", cells: { name: "Less running costs", amount: -spent[0], before: spent[1] === null ? null : -spent[1] } },
          { key: "operating", cells: { name: "Estimated operating profit", amount: less(grossProfitPaise(t), spent[0]), before: p && spent[1] !== null ? less(grossProfitPaise(p), spent[1]) : null } },
        ]
      : []),
  ];
}
const less = (a: number | null, b: number) => (a === null ? null : a - b);

// --- Profit and loss --------------------------------------------------------------

export const COST_METHOD =
  "Cost of goods is the cost kept on each bill line at the moment of billing: the last goods received for that size and colour, at their invoiced cost, or the product's purchase price when nothing had been received. It is not FIFO or an average, and later cost changes never alter past profit.";

export async function profitReport(s: ReportScope): Promise<Body> {
  const { expenseTotal } = await import("./money");
  const filtered = Boolean(s.products || s.filters.size || s.filters.colour);
  if (s.view === "missing") return missingCosts(s);
  const [[t, p], rows, [spent, spentBefore]] = await Promise.all([withPrevious(s, (r) => tallyAll(salesScope(s, r))), breakdown(s, s.view), withPrevious(s, (r) => expenseTotal(s, r))]);
  const opexOf = (key: string) => (s.view === "time" ? spent.byDate.filter(([d]) => stepOf(d, s.grain) === key).reduce((n, [, v]) => n + v, 0) : s.view === "branch" ? (spent.byBranch.get(key) ?? 0) : null);
  const withOpex = (s.view === "time" || s.view === "branch") && !filtered;
  const cells = (x: Tally, opex: number | null) => {
    const g = grossProfitPaise(x);
    return {
      pairs: x.pairs - x.backPairs,
      revenue: revenuePaise(x),
      known: knownRevenuePaise(x),
      cogs: costKnown(x) ? cogsPaise(x) : null,
      profit: g,
      margin: g === null ? null : pct(g, knownRevenuePaise(x)),
      missing: x.pairs - x.knownPairs,
      ...(withOpex ? { opex, operating: less(g, opex ?? 0) } : {}),
    };
  };
  const margin = (x: Tally) => {
    const g = grossProfitPaise(x);
    return g === null ? null : pct(g, knownRevenuePaise(x));
  };
  const opMargin = (x: Tally, opex: number) => {
    const g = grossProfitPaise(x);
    return g === null ? null : pct(g - opex, knownRevenuePaise(x));
  };
  const m = (key: string, label: string, type: Metric["type"], value: number | null, previous: number | null | undefined, help: string, better?: Metric["better"]): Metric => ({ key, label, type, value, previous, help, better });
  const metrics = [
    m("revenue", "Revenue without GST", "money", revenuePaise(t), p && revenuePaise(p), HELP.revenue, "up"),
    m("cogs", "Cost of goods sold", "money", costKnown(t) ? cogsPaise(t) : null, p && (costKnown(p) ? cogsPaise(p) : null), "The cost kept on bills when they were made, less goods put back into stock."),
    m("profit", "Gross profit", "money", grossProfitPaise(t), p && grossProfitPaise(p), "Revenue less cost of goods, for goods whose cost is known.", "up"),
    m("margin", "Gross margin", "pct", margin(t), p && margin(p), "Gross profit as a share of the revenue of goods whose cost is known.", "up"),
    ...(filtered
      ? []
      : [
          m("opex", "Running costs", "money", spent.operating, spentBefore?.operating, "Approved expenses. Stock purchases, supplier payments and lasting purchases are not included.", "down"),
          m("operating", "Estimated operating profit", "money", less(grossProfitPaise(t), spent.operating), p && spentBefore ? less(grossProfitPaise(p), spentBefore.operating) : undefined, "Gross profit less running costs.", "up"),
          m("opMargin", "Operating margin", "pct", opMargin(t, spent.operating), p && spentBefore ? opMargin(p, spentBefore.operating) : undefined, "Operating profit as a share of the revenue of goods whose cost is known.", "up"),
        ]),
    m("missing", "Pairs without a cost", "int", t.pairs - t.knownPairs, p && p.pairs - p.knownPairs, "Pairs billed whose cost was not recorded. They are left out of the profit.", "down"),
  ];
  const chartRows = s.view === "time" ? rows : rows.filter((r) => (grossProfitPaise(r) ?? 0) > 0).sort((a, b) => grossProfitPaise(b)! - grossProfitPaise(a)!).slice(0, 10);
  const unassigned = s.view === "branch" ? spent.shopWide : 0;
  return {
    metrics,
    charts:
      s.view === "time"
        ? [
            { id: "profit", kind: "columns", type: "money", title: "Gross profit", labels: rows.map((r) => r.label), ticks: rows.map((r) => stepTick(r.key, s.grain)), series: [{ name: "Gross profit", values: rows.map(grossProfitPaise) }], wide: true },
            ...(filtered ? [] : [{ id: "costs", kind: "columns" as const, type: "money" as const, title: "Revenue and running costs", labels: rows.map((r) => r.label), ticks: rows.map((r) => stepTick(r.key, s.grain)), series: [{ name: "Revenue", values: rows.map(revenuePaise) }, { name: "Running costs", values: rows.map((r) => opexOf(r.key)) }], wide: true }]),
          ]
        : chartRows.length
          ? [{ id: "profit", kind: "bars", type: "money", title: `Gross profit by ${NOUN[s.view].toLowerCase()}`, items: chartRows.map((r) => ({ label: r.label, sub: s.view === "product" ? r.sub : undefined, value: grossProfitPaise(r)! })), wide: true }]
          : [],
    tables: [
      ...(filtered
        ? []
        : [
            {
              id: "statement",
              title: "Profit and loss",
              columns: [{ key: "name", label: "Line", type: "text" } as Column, { key: "amount", label: "Amount", type: "money" } as Column, ...(p ? [{ key: "before", label: "Previous period", type: "money" } as Column] : [])],
              rows: statement(t, p, [spent.operating, spentBefore?.operating ?? null]),
              totals: null,
            },
          ]),
      {
        id: "breakdown",
        title: `Profit by ${NOUN[s.view].toLowerCase()}`,
        columns: [
          { key: "name", label: NOUN[s.view], type: "text" },
          ...(s.view === "product" ? [{ key: "code", label: "Article", type: "code" } as Column] : []),
          { key: "pairs", label: "Pairs after returns", type: "int", sum: true },
          { key: "revenue", label: "Revenue", type: "money", sum: true },
          { key: "known", label: "Revenue with known cost", type: "money", sum: true },
          { key: "cogs", label: "Cost of goods", type: "money", sum: true },
          { key: "profit", label: "Gross profit", type: "money", sum: true },
          { key: "margin", label: "Margin", type: "pct" },
          ...(withOpex ? [{ key: "opex", label: "Running costs", type: "money", sum: true } as Column, { key: "operating", label: "Operating profit", type: "money", sum: true } as Column] : []),
          { key: "missing", label: "Pairs without cost", type: "int", sum: true },
        ],
        rows: [
          ...rows.map((r) => ({ key: r.key || "none", cells: { name: r.label, code: r.sub, ...cells(r, opexOf(r.key)) }, href: Object.values(r.drill).some(Boolean) ? reportHref(s, "sales", { ...r.drill, view: "bills" }) : undefined })),
          ...(unassigned && withOpex ? [{ key: "shop", cells: { name: "Whole shop (not one branch)", code: "", pairs: null, revenue: null, known: null, cogs: null, profit: null, margin: null, missing: null, opex: unassigned, operating: -unassigned } }] : []),
        ],
        totals: rows.length > 1 ? { ...cells(t, spent.operating) } : null,
        empty: "No sales in this period.",
      },
    ],
    warnings: [
      ...costWarnings(t),
      ...(t.lostCost ? [`Goods costing ₹${(t.lostCost / 100).toLocaleString("en-IN")} came back but cannot be sold again. Their cost stays in cost of goods.`] : []),
      ...(filtered ? ["Running costs belong to the shop, not to single products, so operating profit is not shown with these filters."] : []),
      ...(s.branch && !filtered ? ["Only expenses recorded for this branch are taken off. Expenses of the whole shop are not shared out."] : []),
      ...(spent.pending ? [`Expenses of ₹${(spent.pending / 100).toLocaleString("en-IN")} are waiting for approval and are not taken off yet.`] : []),
      ...(!filtered && spent.operating === 0 ? ["No running costs are recorded in this period, so operating profit equals gross profit."] : []),
    ],
    notes: [COST_METHOD, "This is a management estimate from recorded data. It does not include depreciation, interest, income tax or closing stock adjustments, and is not a statutory profit and loss account.", ...(spent.capital ? [`Lasting purchases of ₹${(spent.capital / 100).toLocaleString("en-IN")} are left out of running costs.`] : [])],
  };
}

async function missingCosts(s: ReportScope): Promise<Body> {
  const [rows, t] = await Promise.all([tally(salesScope(s), "variant", s.timeZone), tallyAll(salesScope(s))]);
  const missing = rows.filter((r) => r.pairs > r.knownPairs || r.productCostPairs > 0).sort((a, b) => b.taxable - b.knownTaxable - (a.taxable - a.knownTaxable) || b.productCostPairs - a.productCostPairs);
  const none = t.pairs - t.knownPairs;
  const received = t.knownPairs - t.productCostPairs;
  return {
    metrics: [
      { key: "received", label: "Cost from goods received", type: "int", value: received, help: "Pairs billed at the cost of the last delivery. The most reliable." },
      { key: "product", label: "Cost from the product's price", type: "int", value: t.productCostPairs, help: "Pairs billed at the purchase price typed on the product, because no delivery was recorded." },
      { key: "none", label: "No cost at all", type: "int", value: none, help: "Pairs left out of cost of goods and gross profit.", better: "down" },
      { key: "value", label: "Sales without a cost", type: "money", value: t.taxable - t.knownTaxable, help: "Billed value without GST of the pairs with no cost." },
      { key: "covered", label: "Sales with a known cost", type: "pct", value: pct(t.knownTaxable, t.taxable), help: "Share of billed value without GST whose cost is known.", better: "up" },
    ],
    charts: t.pairs ? [{ id: "source", kind: "share", type: "int", title: "Where costs came from, in pairs billed", items: [{ label: "Goods received", value: received }, { label: "Product's purchase price", value: t.productCostPairs }, { label: "No cost", value: none }].filter((i) => i.value > 0), wide: true }] : [],
    tables: [
      {
        id: "missing",
        title: "Items with a missing or less certain cost",
        columns: [
          { key: "name", label: "Product", type: "text" },
          { key: "code", label: "Size and colour", type: "text" },
          { key: "pairs", label: "Pairs billed", type: "int", sum: true },
          { key: "none", label: "No cost", type: "int", sum: true },
          { key: "value", label: "Billed without a cost", type: "money", sum: true },
          { key: "product", label: "Cost from product price", type: "int", sum: true },
        ],
        rows: missing.map((r) => ({ key: r.key, cells: { name: r.label, code: r.sub, pairs: r.pairs, none: r.pairs - r.knownPairs, value: r.taxable - r.knownTaxable, product: r.productCostPairs } })),
        empty: "Every pair billed in this period has a cost from goods received.",
      },
    ],
    warnings: [],
    notes: [COST_METHOD, "Bills already made keep the cost they had. To have a cost on future bills, record goods received, or set the purchase price of the product."],
  };
}

// --- A cashier's own day ----------------------------------------------------------

export async function mySalesReport(s: ReportScope): Promise<Body> {
  const me = oid(s.ctx.userId);
  const scope = { ...salesScope(s), bill: { cashierId: me } };
  const [t, rows, taken] = await Promise.all([
    tallyAll(scope),
    tally(scope, "date", s.timeZone),
    CashEntry.aggregate<{ _id: string; received: number; refunded: number }>([
      { $match: { shopId: s.ctx.shop.id, branchId: { $in: s.branchIds }, recordedBy: me, date: { $gte: s.period.from, $lte: s.period.to } } },
      { $group: { _id: "$method", received: { $sum: { $cond: [{ $eq: ["$direction", "in"] }, "$amountPaise", 0] } }, refunded: { $sum: { $cond: [{ $eq: ["$direction", "out"] }, "$amountPaise", 0] } } } },
      { $sort: { received: -1 } },
    ]),
  ]);
  const days = stepsIn(s.period, "day");
  const by = new Map(rows.map((r) => [r.key, r]));
  return {
    metrics: [
      { key: "bills", label: "Your bills", type: "int", value: t.bills, help: "Bills you made, without cancelled ones." },
      { key: "pairs", label: "Pairs sold", type: "int", value: pairsSold(t), help: "Pairs on those bills." },
      { key: "billed", label: "Billed", type: "money", value: liveBilled(t), help: "Total of those bills, GST included." },
      { key: "average", label: "Average bill", type: "money", value: average(liveBilled(t), t.bills), help: "Billed amount divided by bills." },
    ],
    charts: days.length > 1 && days.length <= 62 ? [{ id: "days", kind: "columns", type: "int", title: "Your bills by day", labels: days.map((d) => stepLabel(d, "day")), ticks: days.map((d) => stepTick(d, "day")), series: [{ name: "Bills", values: days.map((d) => by.get(d)?.bills ?? 0) }], wide: true }] : [],
    tables: [
      {
        id: "days",
        title: "By day",
        columns: [{ key: "date", label: "Day", type: "date" }, { key: "bills", label: "Bills", type: "int", sum: true }, { key: "pairs", label: "Pairs", type: "int", sum: true }, { key: "billed", label: "Billed", type: "money", sum: true }],
        rows: rows.filter((r) => r.bills).sort((a, b) => b.key.localeCompare(a.key)).map((r) => ({ key: r.key, cells: { date: r.key, bills: r.bills, pairs: pairsSold(r), billed: liveBilled(r) } })),
        empty: "You have no bills in this period.",
      },
      {
        id: "taken",
        title: "Payments you recorded",
        columns: [{ key: "name", label: "Method", type: "text" }, { key: "in", label: "Received", type: "money", sum: true }, { key: "out", label: "Refunded", type: "money", sum: true }],
        rows: taken.map((r) => ({ key: r._id, cells: { name: payLabel(r._id), in: r.received, out: r.refunded } })),
        empty: "You recorded no payments in this period.",
      },
    ],
    warnings: [],
    notes: ["UPI, card and bank payments are marked as received by a person at the counter. SoleSync does not check them with the bank."],
  };
}
