import "server-only";
import type { Types } from "mongoose";
import { compareSizes, sizeSystemLabel } from "@/lib/inventory/constants";
import { addDays } from "@/lib/purchases/constants";
import { CANCEL_CONDITIONS, RETURN_KINDS, RETURN_REASONS, labelIn, payLabel } from "@/lib/sales/constants";
import { grossProfitPaise, liveBilled, netPaise, pairsReturned, pairsSold, revenuePaise, tally, tallyAll, type Tally } from "@/lib/sales/tally";
import { Customer } from "@/models/Customer";
import { Inventory } from "@/models/Inventory";
import { CashEntry, Sale, SalesReturn } from "@/models/Sales";
import { StockCount } from "@/models/StockCount";
import { zonedDayStart } from "@/lib/inventory/stock";
import { productsById } from "./names";
import type { Range } from "./period";
import { breakdown, NOUN, withPrevious, type Body } from "./sales";
import { oid, reportHref, salesScope, sizeName, type ReportScope } from "./scope";
import { stockValue, transferTable } from "./stock";
import { average, pct, round2, type Column, type Metric, type Table } from "./types";

// --- Customers ---------------------------------------------------------------------

type Buyer = { _id: Types.ObjectId; inRange: number; ever: number; first: string; last: string };

/** Named customers who bought in a range, with their first and last bill at these branches. */
const buyers = (s: ReportScope, r: Range) =>
  Sale.aggregate<Buyer>(
    [
      { $match: { shopId: s.ctx.shop.id, branchId: { $in: s.branchIds }, status: { $ne: "cancelled" }, customerId: { $ne: null }, date: { $lte: r.to } } },
      { $group: { _id: "$customerId", inRange: { $sum: { $cond: [{ $gte: ["$date", r.from] }, 1, 0] } }, ever: { $sum: 1 }, first: { $min: "$date" }, last: { $max: "$date" } } },
      { $match: { inRange: { $gt: 0 } } },
    ],
    { allowDiskUse: true },
  );

export async function customerCounts(s: ReportScope, r: Range) {
  const [list, t] = await Promise.all([buyers(s, r), tally({ ...salesScope(s, r), products: null, line: {}, bill: {} }, "customer", s.timeZone)]);
  const walk = t.find((x) => !x.key);
  const known = t.filter((x) => x.key);
  const bills = known.reduce((n, x) => n + x.bills, 0);
  return {
    list,
    tallies: known,
    buyers: list.length,
    fresh: list.filter((b) => b.first >= r.from).length,
    returning: list.filter((b) => b.first < r.from).length,
    repeat: list.filter((b) => b.ever > 1).length,
    bills,
    walkIn: walk?.bills ?? 0,
    billed: known.reduce((n, x) => n + liveBilled(x), 0),
  };
}

/** Enough of a number to tell two people of one name apart, and no more. */
const masked = (mobile: string) => (mobile.length >= 4 ? `ending ${mobile.slice(-4)}` : "");

export async function customersReport(s: ReportScope): Promise<Body> {
  const [[c, p], registered] = await Promise.all([withPrevious(s, (r) => customerCounts(s, r)), Customer.countDocuments({ shopId: s.ctx.shop.id })]);
  type C = typeof c;
  const m = (key: string, label: string, type: Metric["type"], get: (x: C) => number | null, help: string, better?: Metric["better"]): Metric => ({ key, label, type, value: get(c), previous: p ? get(p) : undefined, help, better });
  const metrics = [
    { key: "registered", label: "Customers on record", type: "int", value: registered, help: "Everyone saved under Customers, whether or not they bought." } as Metric,
    m("buyers", "Customers who bought", "int", (x) => x.buyers, "Different customers with a name on a bill in this period.", "up"),
    m("fresh", "New", "int", (x) => x.fresh, "Their first bill at these branches is in this period.", "up"),
    m("returning", "Came back", "int", (x) => x.returning, "Bought in this period and also before it.", "up"),
    m("repeat", "Repeat rate", "pct", (x) => pct(x.repeat, x.buyers), "Share of this period's named customers who have two or more bills so far.", "up"),
    m("often", "Bills per customer", "decimal", (x) => (x.buyers ? round2(x.bills / x.buyers) : null), "Bills with a name divided by customers who bought.", "up"),
    m("average", "Average named bill", "money", (x) => average(x.billed, x.bills), "Billed amount of bills with a name, before returns.", "up"),
    m("walk", "Walk-in bills", "int", (x) => x.walkIn, "Bills without a customer. Nobody can tell how many people they were."),
  ];
  const by = new Map(c.list.map((b) => [String(b._id), b]));
  const names = new Map((await Customer.find({ shopId: s.ctx.shop.id, _id: { $in: c.tallies.map((t) => oid(t.key)) } }).select("name mobile").lean()).map((x) => [String(x._id), x]));
  const rows = c.tallies
    .map((t) => ({ t, b: by.get(t.key), who: names.get(t.key) }))
    .filter((r) => (s.view === "new" ? r.b && r.b.first >= s.period.from : s.view === "returners" ? r.t.returns + r.t.exchanges > 0 : true))
    .sort((a, b) => (s.view === "returners" ? pairsReturned(b.t) - pairsReturned(a.t) : 0) || netPaise(b.t) - netPaise(a.t));
  return {
    metrics,
    charts: c.bills + c.walkIn ? [{ id: "mix", kind: "share", type: "int", title: "Bills with and without a customer name", items: [{ label: "Named customers", value: c.bills }, { label: "Walk-in", value: c.walkIn }].filter((i) => i.value), wide: true }] : [],
    tables: [
      {
        id: "customers",
        title: { top: "Top customers by net sales", new: "New customers", returners: "Customers with returns or exchanges" }[s.view]!,
        columns: [
          { key: "name", label: "Customer", type: "text" },
          { key: "mobile", label: "Mobile", type: "text" },
          { key: "bills", label: "Bills", type: "int", sum: true },
          { key: "pairs", label: "Pairs sold", type: "int", sum: true },
          { key: "net", label: "Net sales", type: "money", sum: true },
          { key: "average", label: "Average bill", type: "money" },
          { key: "returned", label: "Pairs returned", type: "int", sum: true },
          { key: "exchanges", label: "Exchanges", type: "int", sum: true },
          { key: "first", label: "First bill", type: "date" },
          { key: "last", label: "Last bill", type: "date" },
        ],
        rows: rows.map(({ t, b, who }) => ({ key: t.key, href: `/w/${s.ctx.shop.slug}/customers/${t.key}`, cells: { name: who?.name ?? t.label, mobile: masked(who?.mobile ?? ""), bills: t.bills, pairs: pairsSold(t), net: netPaise(t), average: average(liveBilled(t), t.bills), returned: pairsReturned(t), exchanges: t.exchanges, first: b?.first ?? null, last: b?.last ?? null } })),
        empty: { top: "No bill in this period has a customer name.", new: "No new customers in this period.", returners: "No named customer returned anything in this period." }[s.view],
      },
    ],
    warnings: c.walkIn > c.bills ? ["Most bills have no customer name, so these figures describe only part of your customers."] : [],
    notes: ["Only bills with a customer count towards new, returning and repeat. Walk-in bills are never assumed to be the same person.", "First and last bill look at the branches you chose, up to the end of the period.", "Mobile numbers are shortened here. The full record is on the customer's own page."],
  };
}

// --- Returns and exchanges ----------------------------------------------------------

/** Swaps of one size for another within the same product, read from exchanges. */
export async function sizeSwaps(s: ReportScope) {
  const scope = salesScope(s);
  const backs = await SalesReturn.find({ shopId: scope.shopId, branchId: { $in: scope.branchIds }, kind: "exchange", date: { $gte: scope.from, $lte: scope.to }, ...(scope.products ? { "lines.productId": { $in: scope.products } } : {}) }).select("lines exchange").limit(20_000).lean();
  const ids = backs.map((b) => b.exchange?.saleId).filter(Boolean) as Types.ObjectId[];
  const news = new Map((await Sale.find({ shopId: scope.shopId, _id: { $in: ids } }).select("lines.productId lines.size lines.sizeSystem lines.colour lines.quantity").lean()).map((x) => [String(x._id), x.lines]));
  const swaps = new Map<string, { system: string; from: string; to: string; n: number }>();
  const colours = new Map<string, { from: string; to: string; n: number }>();
  let same = 0;
  let unclear = 0;
  let otherProduct = 0;
  let pairs = 0;
  for (const b of backs) {
    const given = b.exchange ? (news.get(String(b.exchange.saleId)) ?? []) : [];
    for (const productId of new Set(b.lines.map((l) => String(l.productId)))) {
      if (scope.products && !scope.products.some((p) => String(p) === productId)) continue;
      const out = b.lines.filter((l) => String(l.productId) === productId);
      const into = given.filter((l) => String(l.productId) === productId);
      const n = out.reduce((t, l) => t + l.quantity, 0);
      pairs += n;
      if (!into.length) {
        otherProduct += n;
        continue;
      }
      // With several sizes on both sides nobody can say which was swapped for which.
      if (out.length > 1 || into.length > 1 || out[0].quantity !== into[0].quantity) {
        unclear += n;
        continue;
      }
      const [a, z] = [out[0], into[0]];
      if (a.size !== z.size && a.sizeSystem === z.sizeSystem) {
        const k = `${a.sizeSystem}|${a.size}|${z.size}`;
        swaps.set(k, { system: a.sizeSystem, from: a.size, to: z.size, n: (swaps.get(k)?.n ?? 0) + n });
      } else if (a.colour.toLowerCase() !== z.colour.toLowerCase()) {
        const k = `${a.colour}|${z.colour}`.toLowerCase();
        colours.set(k, { from: a.colour, to: z.colour, n: (colours.get(k)?.n ?? 0) + n });
      } else same += n;
    }
  }
  return { swaps: [...swaps.values()].sort((a, b) => b.n - a.n), colours: [...colours.values()].sort((a, b) => b.n - a.n), same, unclear, otherProduct, pairs, exchanges: backs.length };
}

/** A size pattern in words, only when there is enough behind it. */
export function swapInsight(x: Awaited<ReturnType<typeof sizeSwaps>>, minSample: number): string[] {
  const out: string[] = [];
  for (const system of new Set(x.swaps.map((w) => w.system))) {
    const list = x.swaps.filter((w) => w.system === system);
    const total = list.reduce((n, w) => n + w.n, 0);
    if (total < minSample) continue;
    const up = list.filter((w) => compareSizes(w.to, w.from) > 0).reduce((n, w) => n + w.n, 0);
    const top = list[0];
    if (top.n >= minSample) out.push(`${sizeSystemLabel(system)} ${top.from} was most often swapped for ${sizeSystemLabel(system)} ${top.to}: ${top.n} of ${total} size exchanges.`);
    if (up / total >= 0.7) out.push(`${up} of ${total} ${sizeSystemLabel(system)} size exchanges were for a larger size.`);
    else if (up / total <= 0.3) out.push(`${total - up} of ${total} ${sizeSystemLabel(system)} size exchanges were for a smaller size.`);
  }
  return out;
}

export async function returnsReport(s: ReportScope): Promise<Body> {
  const scope = salesScope(s);
  const [t, p] = await withPrevious(s, (r) => tallyAll(salesScope(s, r)));
  const m = (key: string, label: string, type: Metric["type"], get: (x: Tally) => number | null, help: string, better: Metric["better"] = "down"): Metric => ({ key, label, type, value: get(t), previous: p ? get(p) : undefined, help, better });
  const metrics = [
    m("returned", "Pairs returned", "int", pairsReturned, "Pairs brought back, for a refund or an exchange. Cancelled bills are not included."),
    m("refunded", "Of them refunded", "int", (x) => pairsReturned(x) - x.exchangedPairs, "Pairs given back for money."),
    m("exchanged", "Of them exchanged", "int", (x) => x.exchangedPairs, "Pairs given back for other goods."),
    m("value", "Value given back", "money", (x) => x.refund - x.cancelRefund, "Refunds and exchange value, GST included."),
    m("rate", "Return rate", "pct", (x) => pct(pairsReturned(x), pairsSold(x)), "Pairs brought back for every 100 sold in the same period."),
    m("exchangeRate", "Exchange rate", "pct", (x) => pct(x.exchangedPairs, pairsSold(x)), "Pairs exchanged for every 100 sold in the same period."),
    m("cancelled", "Cancelled bills", "int", (x) => x.cancellations, "Bills cancelled in this period. Counted apart from returns."),
  ];
  const lines = { ...(scope.products ? { "lines.productId": { $in: scope.products } } : {}), ...scope.line };
  const match = { shopId: scope.shopId, branchId: { $in: scope.branchIds }, date: { $gte: scope.from, $lte: scope.to }, ...lines };
  const notes = ["A return counts on the day the goods came back, so it may belong to a bill from an earlier period.", "Rates compare pairs brought back with pairs sold in the same period."];

  if (s.view === "exchanges") {
    const x = await sizeSwaps(s);
    const total = x.swaps.reduce((n, w) => n + w.n, 0);
    const insight = swapInsight(x, s.settings.minSample);
    return {
      metrics,
      charts: x.swaps.length ? [{ id: "swaps", kind: "bars", type: "int", title: "Sizes swapped", note: `${total} pairs`, items: x.swaps.slice(0, 12).map((w) => ({ label: `${sizeName(`${w.system}|${w.from}`)} for ${sizeName(`${w.system}|${w.to}`)}`, value: w.n })), wide: true }] : [],
      tables: [
        {
          id: "swaps",
          title: "Size exchanges within the same product",
          columns: [{ key: "from", label: "Brought back", type: "text" }, { key: "to", label: "Taken instead", type: "text" }, { key: "n", label: "Pairs", type: "int", sum: true }, { key: "share", label: "Share of size exchanges", type: "pct" }],
          rows: x.swaps.map((w) => ({ key: `${w.system}-${w.from}-${w.to}`, cells: { from: sizeName(`${w.system}|${w.from}`), to: sizeName(`${w.system}|${w.to}`), n: w.n, share: pct(w.n, x.swaps.filter((y) => y.system === w.system).reduce((n, y) => n + y.n, 0)) } })),
          empty: "No one swapped a size in this period.",
        },
        ...(x.colours.length ? [{ id: "colours", title: "Colour exchanges within the same product and size", columns: [{ key: "from", label: "Brought back", type: "text" } as Column, { key: "to", label: "Taken instead", type: "text" } as Column, { key: "n", label: "Pairs", type: "int", sum: true } as Column], rows: x.colours.map((w) => ({ key: `${w.from}-${w.to}`, cells: { from: w.from, to: w.to, n: w.n } })) }] : []),
      ],
      warnings: [
        ...insight,
        ...(total && !insight.length ? [total < s.settings.minSample ? `Only ${total} size ${total === 1 ? "exchange" : "exchanges"} in this period: too few to call a pattern (at least ${s.settings.minSample} are needed).` : "No clear pattern: the size exchanges are spread over several sizes."] : []),
        ...(x.unclear ? [`${x.unclear} pairs were exchanged several at a time, so which size was swapped for which is not known. They are left out.`] : []),
      ],
      notes: [`${x.pairs} pairs were exchanged: ${total} for another size, ${x.colours.reduce((n, w) => n + w.n, 0)} for another colour, ${x.same} for the same item and ${x.otherProduct} for a different product.`, ...notes],
    };
  }

  if (s.view === "list") {
    const [total, rows] = await Promise.all([SalesReturn.countDocuments(match), SalesReturn.find(match).sort({ date: -1, createdAt: -1 }).skip(s.skip).limit(s.limit).lean()]);
    return {
      metrics,
      charts: [],
      tables: [
        {
          id: "returns",
          title: "Returns, exchanges and cancelled bills",
          columns: [
            { key: "number", label: "Credit note", type: "code" },
            { key: "date", label: "Date", type: "date" },
            { key: "kind", label: "Type", type: "text" },
            { key: "bill", label: "Original bill", type: "code" },
            { key: "billDate", label: "Bill date", type: "date" },
            { key: "branch", label: "Branch", type: "text" },
            { key: "customer", label: "Customer", type: "text" },
            { key: "pairs", label: "Pairs", type: "int" },
            { key: "reason", label: "Reason", type: "text" },
            { key: "value", label: "Value", type: "money" },
            { key: "by", label: "Taken by", type: "text" },
          ],
          rows: rows.map((r) => ({ key: String(r._id), href: `/w/${s.ctx.shop.slug}/returns/${r._id}`, cells: { number: r.number, date: r.date, kind: labelIn(RETURN_KINDS, r.kind), bill: r.saleNumber, billDate: r.saleDate, branch: r.branchName, customer: r.customerName || "Walk-in", pairs: r.totals.quantity, reason: [...new Set(r.lines.map((l) => (l.reason === "cancelled" ? "Bill cancelled" : labelIn(RETURN_REASONS, l.reason))))].join(", "), value: r.totals.refundPaise, by: r.createdByName } })),
          total,
          totals: null,
          empty: "Nothing came back in this period.",
        },
      ],
      warnings: [],
      notes,
    };
  }

  if (s.view === "reasons") {
    const group = (id: string) => [{ $match: { ...match, kind: { $ne: "cancellation" as const } } }, { $unwind: "$lines" }, ...(Object.keys(lines).length ? [{ $match: lines }] : []), { $group: { _id: id, n: { $sum: "$lines.quantity" }, paise: { $sum: "$lines.refundPaise" }, exchanged: { $sum: { $cond: [{ $eq: ["$kind", "exchange"] }, "$lines.quantity", 0] } }, sellable: { $sum: { $cond: ["$lines.restocked", "$lines.quantity", 0] } } } }, { $sort: { n: -1 as const } }];
    type G = { _id: string; n: number; paise: number; exchanged: number; sellable: number };
    const [reasons, conditions] = await Promise.all([SalesReturn.aggregate<G>(group("$lines.reason")), SalesReturn.aggregate<G>(group("$lines.condition"))]);
    const total = reasons.reduce((n, r) => n + r.n, 0);
    const sellable = reasons.reduce((n, r) => n + r.sellable, 0);
    const cols = (first: string): Column[] => [{ key: "name", label: first, type: "text" }, { key: "n", label: "Pairs", type: "int", sum: true }, { key: "share", label: "Share", type: "pct" }, { key: "exchanged", label: "Of them exchanged", type: "int", sum: true }, { key: "sellable", label: "Back into stock", type: "int", sum: true }, { key: "paise", label: "Value", type: "money", sum: true }];
    const cells = (r: G, name: string) => ({ name, n: r.n, share: pct(r.n, total), exchanged: r.exchanged, sellable: r.sellable, paise: r.paise });
    return {
      metrics: [...metrics, { key: "sellable", label: "Could be sold again", type: "pct", value: pct(sellable, total), help: "Share of returned pairs that went back into stock.", better: "up" }],
      charts: reasons.length ? [{ id: "reasons", kind: "bars", type: "int", title: "Why goods came back", items: reasons.map((r) => ({ label: labelIn(RETURN_REASONS, r._id), value: r.n })) }, { id: "condition", kind: "share", type: "int", title: "Condition of returned goods", items: conditions.map((r) => ({ label: labelIn(CANCEL_CONDITIONS, r._id), value: r.n })) }] : [],
      tables: [
        { id: "reasons", title: "Reasons", columns: cols("Reason"), rows: reasons.map((r) => ({ key: r._id, cells: cells(r, labelIn(RETURN_REASONS, r._id)) })), empty: "Nothing came back in this period." },
        ...(conditions.length ? [{ id: "conditions", title: "Condition", columns: cols("Condition"), rows: conditions.map((r) => ({ key: r._id, cells: cells(r, labelIn(CANCEL_CONDITIONS, r._id)) })) }] : []),
      ],
      warnings: total > 0 && total < s.settings.minSample ? [`Only ${total} pairs came back, too few to read a trend from.`] : [],
      notes,
    };
  }

  const rows = (await breakdown(s, s.view)).filter((r) => pairsReturned(r) > 0);
  if (s.view !== "size") rows.sort((a, b) => pairsReturned(b) - pairsReturned(a));
  const noun = NOUN[s.view];
  return {
    metrics,
    charts: rows.length ? [{ id: "back", kind: "bars", type: "int", title: `Pairs returned by ${noun.toLowerCase()}`, items: rows.slice(0, 12).map((r) => ({ label: r.label, sub: s.view === "product" ? r.sub : undefined, value: pairsReturned(r) })), wide: true }] : [],
    tables: [
      {
        id: "back",
        title: `Returns by ${noun.toLowerCase()}`,
        columns: [
          { key: "name", label: noun, type: "text" },
          ...(s.view === "product" ? [{ key: "article", label: "Article", type: "code" } as Column] : []),
          { key: "sold", label: "Pairs sold", type: "int" },
          { key: "back", label: "Pairs returned", type: "int", sum: true },
          { key: "exchanged", label: "Of them exchanged", type: "int", sum: true },
          { key: "rate", label: "Return rate", type: "pct" },
          { key: "value", label: "Value given back", type: "money", sum: true },
          { key: "sample", label: "Reading", type: "text" },
        ],
        rows: rows.map((r) => ({ key: r.key || "none", href: reportHref(s, "returns", { ...r.drill, view: "list" }), cells: { name: r.label, article: r.sub, sold: pairsSold(r), back: pairsReturned(r), exchanged: r.exchangedPairs, rate: pct(pairsReturned(r), pairsSold(r)), value: r.refund - r.cancelRefund, sample: pairsSold(r) < 20 ? "Few sales" : "" } })),
        empty: "Nothing came back in this period.",
      },
    ],
    warnings: [],
    notes: [...notes, "\"Few sales\" marks rows with fewer than 20 pairs sold, where one return moves the rate a lot."],
  };
}

// --- Branches ----------------------------------------------------------------------

export async function branchesReport(s: ReportScope): Promise<Body> {
  const { expenseTotal } = await import("./money");
  if (s.view === "transfers") {
    const when = { $gte: zonedDayStart(s.period.from, s.timeZone), $lt: zonedDayStart(addDays(s.period.to, 1), s.timeZone) };
    return { metrics: [], charts: [], ...(await transferTable(s, when)), warnings: [], notes: ["Transfers that left or reached one of your branches."] };
  }
  if (s.view === "products") return acrossBranches(s);

  const idleFrom = addDays(s.today, -s.settings.idleDays);
  const [now, before, mix, spent, stock, recent, counts] = await Promise.all([
    tally(salesScope(s), "branch", s.timeZone),
    s.previous ? tally(salesScope(s, s.previous), "branch", s.timeZone) : null,
    CashEntry.aggregate<{ _id: { b: Types.ObjectId; m: string }; n: number }>([{ $match: { shopId: s.ctx.shop.id, branchId: { $in: s.branchIds }, date: { $gte: s.period.from, $lte: s.period.to }, direction: "in" } }, { $group: { _id: { b: "$branchId", m: "$method" }, n: { $sum: "$amountPaise" } } }]),
    s.profit ? expenseTotal(s, s.period) : null,
    Inventory.aggregate<{ _id: Types.ObjectId; pairs: number; low: number; products: Types.ObjectId[] }>([
      { $match: { shopId: s.ctx.shop.id, branchId: { $in: s.branchIds }, ...(s.products ? { productId: { $in: s.products } } : {}) } },
      { $group: { _id: "$branchId", pairs: { $sum: "$quantity" }, low: { $sum: { $cond: [{ $and: [{ $gt: ["$quantity", 0] }, { $lte: ["$quantity", "$lowStockThreshold"] }] }, 1, 0] } }, products: { $addToSet: { $cond: [{ $gt: ["$quantity", 0] }, "$productId", "$$REMOVE"] } } } },
    ]),
    Sale.aggregate<{ _id: Types.ObjectId; products: Types.ObjectId[] }>([{ $match: { shopId: s.ctx.shop.id, branchId: { $in: s.branchIds }, date: { $gte: idleFrom }, status: { $ne: "cancelled" } } }, { $unwind: "$lines" }, { $group: { _id: "$branchId", products: { $addToSet: "$lines.productId" } } }]),
    StockCount.aggregate<{ _id: Types.ObjectId; missing: number; excess: number }>([{ $match: { shopId: s.ctx.shop.id, branchId: { $in: s.branchIds }, status: "approved", approvedAt: { $gte: zonedDayStart(s.period.from, s.timeZone), $lt: zonedDayStart(addDays(s.period.to, 1), s.timeZone) } } }, { $group: { _id: "$branchId", missing: { $sum: "$totals.missing" }, excess: { $sum: "$totals.excess" } } }]),
  ]);
  const values = s.costs ? new Map(await Promise.all(s.branches.map(async (b) => [b.id, (await stockValue({ ...s, branchIds: [oid(b.id)] })).value] as const))) : null;
  const rows = s.branches.map((b) => {
    const t = now.find((x) => x.key === b.id);
    const old = before?.find((x) => x.key === b.id);
    const st = stock.find((x) => String(x._id) === b.id);
    const sold = new Set((recent.find((x) => String(x._id) === b.id)?.products ?? []).map(String));
    const g = t ? grossProfitPaise(t) : 0;
    const opex = spent?.byBranch.get(b.id) ?? 0;
    const c = counts.find((x) => String(x._id) === b.id);
    const taken = mix.filter((x) => String(x._id.b) === b.id).sort((x, y) => y.n - x.n);
    return { b, t, old, st, g, opex, c, idle: (st?.products ?? []).filter((id) => !sold.has(String(id))).length, top: taken[0], taken: taken.reduce((n, x) => n + x.n, 0), missing: t ? t.pairs - t.knownPairs : 0 };
  });
  rows.sort((a, b) => (b.t ? netPaise(b.t) : 0) - (a.t ? netPaise(a.t) : 0) || a.b.name.localeCompare(b.b.name));
  const metrics: Metric[] = [
    { key: "branches", label: "Branches compared", type: "int", value: rows.length, help: "The branches you may see." },
    ...(rows.length > 1 && rows[0].t ? [{ key: "lead", label: `${rows[0].b.name}'s share of net sales`, type: "pct", value: pct(netPaise(rows[0].t), rows.reduce((n, r) => n + (r.t ? netPaise(r.t) : 0), 0)), help: "Net sales of the leading branch out of all branches here." } as Metric] : []),
  ];
  const quiet = rows.filter((r) => !r.t || r.t.bills === 0);
  const noCost = rows.filter((r) => r.missing > 0);
  return {
    metrics,
    charts: rows.some((r) => r.t) ? [{ id: "net", kind: "bars", type: "money", title: "Net sales by branch", items: rows.filter((r) => r.t).map((r) => ({ label: r.b.name, value: netPaise(r.t!) })), wide: true }] : [],
    tables: [
      {
        id: "branches",
        title: "Branches side by side",
        columns: [
          { key: "name", label: "Branch", type: "text" },
          { key: "net", label: "Net sales", type: "money", sum: true },
          ...(before ? [{ key: "change", label: "Change", type: "pct" } as Column] : []),
          { key: "revenue", label: "Revenue without GST", type: "money", sum: true },
          ...(s.profit ? ([{ key: "profit", label: "Gross profit", type: "money", sum: true }, // Costs of the whole shop stand in no row, so adding the rows up would show a profit the shop did not make.
            { key: "opex", label: "Running costs", type: "money", sum: !spent?.shopWide }, { key: "operating", label: "Operating profit", type: "money", sum: !spent?.shopWide }] as Column[]) : []),
          { key: "bills", label: "Bills", type: "int", sum: true },
          { key: "average", label: "Average bill", type: "money" },
          { key: "pairs", label: "Pairs sold", type: "int", sum: true },
          { key: "rate", label: "Return rate", type: "pct" },
          { key: "paid", label: "Most used payment", type: "text" },
          { key: "stock", label: "Pairs in stock", type: "int", sum: true },
          ...(values ? [{ key: "value", label: "Stock value at cost", type: "money", sum: true } as Column] : []),
          { key: "low", label: "Low sizes", type: "int", sum: true },
          { key: "idle", label: `Products unsold for ${s.settings.idleDays} days`, type: "int" },
          { key: "missing", label: "Missing in counts", type: "int", sum: true },
          { key: "excess", label: "Extra in counts", type: "int", sum: true },
        ],
        rows: rows.map((r) => ({
          key: r.b.id,
          href: reportHref(s, "overview", { branch: r.b.id }, false),
          cells: {
            name: r.b.name,
            net: r.t ? netPaise(r.t) : 0,
            change: r.old && netPaise(r.old) ? round2((((r.t ? netPaise(r.t) : 0) - netPaise(r.old)) / Math.abs(netPaise(r.old))) * 100) : null,
            revenue: r.t ? revenuePaise(r.t) : 0,
            ...(s.profit ? { profit: r.g, opex: r.opex, operating: r.g === null ? null : r.g - r.opex } : {}),
            bills: r.t?.bills ?? 0,
            average: r.t ? average(liveBilled(r.t), r.t.bills) : null,
            pairs: r.t ? pairsSold(r.t) : 0,
            rate: r.t ? pct(pairsReturned(r.t), pairsSold(r.t)) : null,
            paid: r.top ? `${payLabel(r.top._id.m)}, ${Math.round((r.top.n / r.taken) * 100)}%` : null,
            stock: r.st?.pairs ?? 0,
            ...(values ? { value: values.get(r.b.id) ?? 0 } : {}),
            low: r.st?.low ?? 0,
            idle: r.idle,
            missing: r.c?.missing ?? 0,
            excess: r.c?.excess ?? 0,
          },
        })),
        empty: "You are not assigned to a branch.",
      },
    ],
    warnings: [
      ...(quiet.length && rows.length > 1 ? [`${quiet.map((r) => r.b.name).join(", ")} made no bills in this period, so the order says little about ${quiet.length === 1 ? "it" : "them"}.`] : []),
      ...(s.profit && noCost.length ? [`Gross profit leaves out pairs with no recorded cost: ${noCost.map((r) => `${r.b.name} ${r.missing}`).join(", ")}. Compare profits with care.`] : []),
      ...(spent?.shopWide ? [`Expenses of ₹${(spent.shopWide / 100).toLocaleString("en-IN")} belong to the whole shop and are not shared out to branches, so the operating profits here do not add up to the shop's.`] : []),
    ],
    notes: ["Branches are in order of net sales. Returns count at the branch that took the goods back.", "Stock figures are as they are now; the rest covers the period.", "A new branch, or one open for fewer days, cannot be compared fairly with an older one."],
  };
}

/** What each branch sold and holds of the same products. */
async function acrossBranches(s: ReportScope): Promise<Body> {
  const LIMIT = 200;
  const per = await Promise.all(s.branches.slice(0, 12).map(async (b) => ({ b, sold: new Map((await tally({ ...salesScope(s), branchIds: [oid(b.id)] }, "product", s.timeZone)).map((t) => [t.key, t.pairs - t.backPairs])) })));
  const stock = await Inventory.aggregate<{ _id: { b: Types.ObjectId; p: Types.ObjectId }; n: number }>([{ $match: { shopId: s.ctx.shop.id, branchId: { $in: s.branchIds }, ...(s.products ? { productId: { $in: s.products } } : {}) } }, { $group: { _id: { b: "$branchId", p: "$productId" }, n: { $sum: "$quantity" } } }]);
  const held = new Map(stock.map((x) => [`${x._id.b}|${x._id.p}`, x.n]));
  const total = new Map<string, number>();
  for (const { sold } of per) for (const [id, n] of sold) total.set(id, (total.get(id) ?? 0) + n);
  for (const x of stock) if (x.n > 0 && !total.has(String(x._id.p))) total.set(String(x._id.p), 0);
  const ids = [...total].sort((a, b) => b[1] - a[1]);
  const products = await productsById(s.ctx, ids.slice(0, LIMIT).map(([id]) => oid(id)));
  const table: Table = {
    id: "products",
    title: "Products across branches",
    note: "Pairs sold after returns in the period, and pairs in stock now.",
    columns: [{ key: "name", label: "Product", type: "text" }, { key: "article", label: "Article", type: "code" }, ...per.flatMap(({ b }) => [{ key: `s${b.id}`, label: `${b.name}: sold`, type: "int", sum: true } as Column, { key: `h${b.id}`, label: `${b.name}: in stock`, type: "int", sum: true } as Column])],
    rows: ids.slice(0, LIMIT).flatMap(([id]) => {
      const p = products.get(id);
      return p ? [{ key: id, image: p.image, href: `/w/${s.ctx.shop.slug}/products/${id}`, cells: { name: p.name, article: p.article, ...Object.fromEntries(per.flatMap(({ b, sold }) => [[`s${b.id}`, sold.get(id) ?? 0], [`h${b.id}`, held.get(`${b.id}|${id}`) ?? 0]])) } }] : [];
    }),
    truncated: ids.length > LIMIT,
    empty: "Nothing was sold and nothing is in stock.",
  };
  const gaps = ids.filter(([id, n]) => n > 0 && per.some(({ b, sold }) => (sold.get(id) ?? 0) > 0 && (held.get(`${b.id}|${id}`) ?? 0) <= 0) && per.some(({ b, sold }) => !(sold.get(id) ?? 0) && (held.get(`${b.id}|${id}`) ?? 0) > 0)).length;
  return { metrics: [{ key: "gaps", label: "Products in the wrong place", type: "int", value: gaps, help: "Sold at a branch that has none left, while another branch holds pairs and sold none." }], charts: [], tables: [table], warnings: s.branches.length > 12 ? ["The first 12 branches are shown side by side."] : [], notes: ["The 200 products sold most are listed. Use the filters to see others."] };
}

// --- Staff -------------------------------------------------------------------------

export async function staffReport(s: ReportScope): Promise<Body> {
  const scope = salesScope(s);
  const match = { shopId: scope.shopId, branchId: { $in: scope.branchIds }, date: { $gte: scope.from, $lte: scope.to } };
  if (s.view === "payments") {
    const rows = await CashEntry.aggregate<{ _id: { u: Types.ObjectId; m: string }; name: string; in: number; out: number }>([{ $match: match }, { $group: { _id: { u: "$recordedBy", m: "$method" }, name: { $last: "$recordedByName" }, in: { $sum: { $cond: [{ $eq: ["$direction", "in"] }, "$amountPaise", 0] } }, out: { $sum: { $cond: [{ $eq: ["$direction", "out"] }, "$amountPaise", 0] } } } }]);
    const people = [...new Set(rows.map((r) => String(r._id.u)))].map((id) => ({ id, rows: rows.filter((r) => String(r._id.u) === id) }));
    const methods = [...new Set(rows.map((r) => r._id.m))].sort();
    return {
      metrics: [],
      charts: [],
      tables: [
        {
          id: "payments",
          title: "Payments taken by each person",
          columns: [{ key: "name", label: "Person", type: "text" }, ...methods.map((m) => ({ key: m, label: payLabel(m), type: "money", sum: true }) as Column), { key: "in", label: "Received", type: "money", sum: true }, { key: "out", label: "Refunded", type: "money", sum: true }],
          rows: people.map((p) => ({ key: p.id, cells: { name: p.rows[0].name || "Not recorded", ...Object.fromEntries(methods.map((m) => [m, p.rows.find((r) => r._id.m === m)?.in ?? 0])), in: p.rows.reduce((n, r) => n + r.in, 0), out: p.rows.reduce((n, r) => n + r.out, 0) } })),
          empty: "No payments were recorded in this period.",
        },
      ],
      warnings: [],
      notes: ["Amounts are what each person recorded as received. UPI, card and bank payments are not checked with the bank."],
    };
  }
  const [sold, took] = await Promise.all([
    tally(scope, "cashier", s.timeZone),
    SalesReturn.aggregate<{ _id: Types.ObjectId; name: string; returns: number; exchanges: number; cancelled: number }>([{ $match: match }, { $group: { _id: "$createdBy", name: { $last: "$createdByName" }, returns: { $sum: { $cond: [{ $eq: ["$kind", "return"] }, 1, 0] } }, exchanges: { $sum: { $cond: [{ $eq: ["$kind", "exchange"] }, 1, 0] } }, cancelled: { $sum: { $cond: [{ $eq: ["$kind", "cancellation"] }, 1, 0] } } } }]),
  ]);
  const ids = new Set([...sold.map((t) => t.key), ...took.map((t) => String(t._id))].filter(Boolean));
  const rows = [...ids].map((id) => ({ id, t: sold.find((x) => x.key === id), r: took.find((x) => String(x._id) === id) })).sort((a, b) => (b.t ? netPaise(b.t) : 0) - (a.t ? netPaise(a.t) : 0));
  return {
    metrics: [
      { key: "people", label: "People who billed", type: "int", value: rows.filter((r) => r.t?.bills).length, help: "Members with at least one bill in this period." },
      { key: "bills", label: "Bills", type: "int", value: sold.reduce((n, t) => n + t.bills, 0), help: "Bills made, without cancelled ones." },
    ],
    charts: rows.some((r) => r.t?.bills) ? [{ id: "bills", kind: "bars", type: "int", title: "Bills made", items: rows.filter((r) => r.t?.bills).slice(0, 12).map((r) => ({ label: r.t!.label || "Not recorded", value: r.t!.bills })), wide: true }] : [],
    tables: [
      {
        id: "staff",
        title: "Activity by person",
        columns: [
          { key: "name", label: "Person", type: "text" },
          { key: "bills", label: "Bills", type: "int", sum: true },
          { key: "pairs", label: "Pairs sold", type: "int", sum: true },
          { key: "net", label: "Net sales", type: "money", sum: true },
          { key: "average", label: "Average bill", type: "money" },
          { key: "discount", label: "Discounts given", type: "money", sum: true },
          { key: "rate", label: "Discount rate", type: "pct" },
          { key: "voided", label: "Own bills cancelled", type: "int", sum: true },
          { key: "returns", label: "Returns taken", type: "int", sum: true },
          { key: "exchanges", label: "Exchanges taken", type: "int", sum: true },
          { key: "cancelled", label: "Cancellations done", type: "int", sum: true },
        ],
        rows: rows.map(({ id, t, r }) => ({ key: id, href: t ? reportHref(s, "sales", { cashier: id, view: "bills" }) : undefined, cells: { name: t?.label || r?.name || "Not recorded", bills: t?.bills ?? 0, pairs: t ? pairsSold(t) : 0, net: t ? netPaise(t) : 0, average: t ? average(liveBilled(t), t.bills) : null, discount: t?.discount ?? 0, rate: t ? pct(t.discount, t.gross) : null, voided: t?.cancelledBills ?? 0, returns: r?.returns ?? 0, exchanges: r?.exchanges ?? 0, cancelled: r?.cancelled ?? 0 } })),
        empty: "No bills or returns in this period.",
      },
    ],
    warnings: [],
    notes: ["This lists recorded work. It is not a score: shifts, counters and duties differ from person to person.", "Returns are taken off the net sales of whoever made the bill. \"Returns taken\" counts the ones a person handled at the counter."],
  };
}
